import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readCatalog } from './scripts/read-catalog.mjs';
import {acceptanceFor, automaticSlotFor, fallbackAction, nextDueAt, observePublication, recordAttempt, replayAction, scheduledAttempt, scheduleForStart} from './collector-ops.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HISTORY_REQUESTS = 25;
const QUALITY_SCHEMA = 3;
const SKILL_PATH_WINDOW = 500;
const LARGE_PATHS = 100;
const CHECK_SLOTS = {first:12, regular:10, large:6, refresh:7};
const TRACK_SLOTS = {first:24, regular:24, large:14, refresh:18};
const LIMITS = { requests: 430, catalogRepos: 180, trackedRepos: 80, newRepos: 42, checksPerRun: 35, visible: 58 };
const IDENTITY = /^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i;
const GIT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const SKILL_PATH = /^(?:(?:\.?(?:[a-z0-9_][a-z0-9_. -]*))\/)*SKILL\.md$/i;
const SKIP_PATH = /(?:^|\/)(?:node_modules|vendor|test|tests|fixtures|examples|templates|archive|archived|deprecated)(?:\/|$)/i;
const EXCLUDE_PURPOSE = /\b(?:certificate.abuse|web[23].recon\b|malware|ransomware|phishing|red teaming|pentest|penetration testing|exploit development|weaponization|shellcode|privilege escalation|vulnerability exploitation|offensive cyber|unauthorized access|pathogens?|bioweapons?|virology|toxin|gene synthesis|viral vector|firearms?|bombmaking|missile guidance|attack drones?)\b|渗透测试|漏洞利用|攻击复现|绕过检测|武器制造|病原体|基因合成/i;
const LICENSES = new Set(['MIT','Apache-2.0','BSD-2-Clause','BSD-3-Clause','ISC','0BSD','Unlicense','CC0-1.0','CC-BY-4.0','MPL-2.0','GPL-3.0','GPL-3.0-only','AGPL-3.0','AGPL-3.0-only']);
const QUERIES = [
  ['community-high','topic:agent-skills stars:>=30','stars'],
  ['community-active','topic:claude-skills stars:>=5','updated'],
  ['community-niche','topic:agent-skills stars:5..500','updated'],
  ['codex-active','topic:codex-skills stars:>=3','updated'],
  ['skills-readme','agent skills in:description stars:>=40','stars'],
  ['skills-work','topic:skill-md stars:>=3','updated']
];

function pause(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

export function makeGitHub(token, fetcher = fetch, now = Date.now) {
  let attempts = 0;
  let cooldownUntil = 0;
  const errors = new Map();
  function fail(code) {
    errors.set(code, (errors.get(code) || 0) + 1);
    return { ok:false, cause:code };
  }
  async function json(route, { maxAttempts = 2 } = {}) {
    if (cooldownUntil - now() > 20_000) return fail('github_rate_limited');
    for (let retry = 0; retry < maxAttempts; retry++) {
      const cooldown = cooldownUntil - now();
      if (cooldown > 20_000) return fail('github_rate_limited');
      if (cooldown > 0) await pause(cooldown);
      if (attempts++ >= LIMITS.requests) return fail('request_budget');
      let response;
      try {
        response = await fetcher(new URL(route, 'https://api.github.com/'), {
          redirect: 'manual',
          signal: AbortSignal.timeout(12_000),
          headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': route.includes('/stargazers/history?') ? '2026-03-10' : '2022-11-28', 'User-Agent': 'Skill-Scout-Metadata', ...(token ? { Authorization: 'Bearer ' + token } : {}) }
        });
        if (response.ok) return { ok:true, data: await response.json() };
      } catch {
        if (retry + 1 < maxAttempts) { await pause(250); continue; }
        return fail('github_unavailable');
      }
      const reset = Number(response.headers.get('x-ratelimit-reset') || 0) * 1000;
      const retryAfter = Number(response.headers.get('retry-after') || 0) * 1000;
      const body = response.status === 403 ? (await response.json().catch(() => null)) : null;
      if (response.status === 429 || (response.status === 403 &&
          (response.headers.get('x-ratelimit-remaining') === '0' || retryAfter || /rate limit/i.test(body?.message || '')))) {
        const primary = response.headers.get('x-ratelimit-remaining') === '0';
        const wait = retryAfter || (primary && reset > now() ? reset - now() + 1000 : 60_000);
        cooldownUntil = Math.max(cooldownUntil, now() + wait);
        if (retry + 1 < maxAttempts && wait <= 20_000) continue;
        return fail('github_rate_limited');
      }
      if ([408, 500, 502, 503, 504].includes(response.status) && retry + 1 < maxAttempts) { await pause(400); continue; }
      return fail('github_' + response.status);
    }
    return fail('github_unavailable');
  }
  // Optional lookahead for large collections. Do not send API credentials, advance a
  // checkpoint without verifying its Git blob, or hold a scheduled publication open.
  let rawRequests=0, extraVerified=0, rawPaused=false, rawDeadline=0;
  async function extraFile(slug,commit,entry) {
    if (!rawDeadline) rawDeadline=now()+45_000;
    if (rawPaused || now()>=rawDeadline || rawRequests>=144 || cooldownUntil>now() ||
        !IDENTITY.test(slug) || !GIT_ID.test(commit) ||
        !GIT_ID.test(entry.sha) || !SKILL_PATH.test(entry.path) || SKIP_PATH.test(entry.path)) return null;
    const url = 'https://raw.githubusercontent.com/'+slug+'/'+commit+'/'+entry.path.split('/').map(encodeURIComponent).join('/');
    rawRequests++;
    try {
      const res=await fetcher(new URL(url),{redirect:'error',signal:AbortSignal.timeout(4500)});
      if (!res.ok || Number(res.headers.get('content-length'))>70_000) {
        await res.body?.cancel();
        if (![404,410].includes(res.status)) rawPaused=true;
        return null;
      }
      const bytes=Buffer.from(await res.arrayBuffer());
      if (bytes.length>70_000 || createHash(entry.sha.length===64?'sha256':'sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==entry.sha) return null;
      extraVerified++;
      return bytes.toString('utf8');
    } catch { rawPaused=true; return null; }
  }
  return { json, extraFile, stats: () => ({ requests:Math.min(attempts,LIMITS.requests),rawRequests,extraVerified,rawPaused,errors:Object.fromEntries(errors) }) };
}

function repoSlug(value) {
  if (typeof value !== 'string') return '';
  if (IDENTITY.test(value)) return value.toLowerCase();
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') return '';
    const slug = url.pathname.split('/').slice(1,3).join('/').replace(/\.git$/,'');
    return IDENTITY.test(slug) ? slug.toLowerCase() : '';
  } catch { return ''; }
}

function canonicalRepo(r, expected = '') {
  const slug = repoSlug(r?.full_name);
  if (!slug || (expected && slug !== expected) || !Number.isSafeInteger(r.id) || !Number.isSafeInteger(r.stargazers_count) ||
      r.stargazers_count < 0 || r.private || r.fork || r.archived || r.disabled) return null;
  if (typeof r.default_branch !== 'string' || !r.default_branch) return null;
  return { id:r.id, slug, name:r.name, defaultBranch:r.default_branch,
    stars:r.stargazers_count, pushedAt:r.pushed_at || '', description:r.description || '',
    license:r.license?.spdx_id || '', topics:Array.isArray(r.topics) ? r.topics : [] };
}

function cleanText(value, max = 180) {
  return String(value || '').replace(/<[^>]*>/g, '').replace(/https?:\/\/\S+/g, '')
    .replace(/\x60/g,'').replace(/\s+/g, ' ').trim().slice(0,max);
}

function field(lines, key) {
  const match = lines.findIndex(line => line.startsWith(key + ':'));
  if (match < 0) return '';
  let raw = lines[match].slice(key.length + 1).trim();
  if (/^[|>][+-]?$/.test(raw) || !raw) {
    const block = [];
    for (let i = match + 1; i < lines.length && (/^\s/.test(lines[i]) || !lines[i]); i++) block.push(lines[i].trim());
    raw = block.join(' ');
  }
  return raw.replace(/^(["'])([\s\S]*)\1$/, '$2');
}

const DOCUMENT_LABELS = {
  input:/^(?:required inputs?|inputs?(?: files?| parameters?)?|what you(?:'ll| will) need|输入(?:资料|文件|参数)?|所需(?:资料|材料))$/i,
  output:/^(?:expected outputs?|outputs?(?: files?| format)?|deliverables?|输出(?:文件|结果|格式)?|交付物|产物)$/i,
  install:/^(?:install(?:ation)?(?: instructions)?|安装(?:方式|步骤|方法|说明)?)$/i,
  dependencies:/^(?:dependencies|prerequisites?|(?:system )?requirements?|依赖(?:项|说明)?|前置条件|运行环境|运行条件)$/i
};

function documentDetails(markdown) {
  const sections = Object.fromEntries(Object.keys(DOCUMENT_LABELS).map(key=>[key,[]]));
  let current;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.+?)(?:\s+#+)?$/.exec(line.trim());
    const label = /^\s*(?:[-*]\s*)?(?:\*\*)?([^:：]{1,45})[:：](?:\*\*)?\s*(.*)$/.exec(line);
    const title = (heading?.[1] || label?.[1] || '').replace(/\*\*/g,'').trim();
    const key = Object.keys(DOCUMENT_LABELS).find(name=>DOCUMENT_LABELS[name].test(title));
    if (heading || key) current = key;
    const excerpt = cleanText(heading ? '' : key ? label?.[2] : line.replace(/^\s*(?:[-*]|\d+[.)])\s+/,''),170);
    if (current && excerpt.length >= 3 && sections[current].length < 3) sections[current].push(excerpt);
  }
  return Object.fromEntries(Object.entries(sections).filter(([,lines])=>lines.length).map(([key,lines])=>[key,lines.join(' · ')]));
}

export function inspectSkill(text, repo, entry, info = {}) {
  const { license = '', readme = false } = info;
  if (typeof text !== 'string' || text.length > 70_000) return null;
  const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!header) return null;
  const lines = header[1].split(/\r?\n/);
  const name = cleanText(field(lines,'name'),100), summary = cleanText(field(lines,'description'),230);
  const documented = text.slice(header[0].length);
  if (!/^[a-z0-9](?:[a-z0-9 -]{0,94}[a-z0-9])?$/i.test(name) || summary.length < 18 || documented.trim().length < 120) return null;
  if (EXCLUDE_PURPOSE.test([name, entry, summary, repo.description, documented].join(' '))) return null;
  const hasUsage = /^#{1,5}\s+.*\b(?:use|usage|example|inputs?|workflow|outputs?|setup|quick start|prerequisites|requirements)\b|^#{1,5}\s+.*(?:使用|示例|输入|输出|工作流|适用|依赖|要求|环境|步骤)/im.test(documented);
  const plainDocumentation = documented.replace(/^\s*[~\x60]{3,}[\s\S]*?^\s*[~\x60]{3,}.*$/gm, '');
  const headers = plainDocumentation.split(/\r?\n/).filter(line => /^#{1,5}\s+/.test(line)).join('\n');
  const hasInputs = /^#{1,5}\s+.*(?:\binputs?\b|输入|所需资料|所需材料)/im.test(headers) ||
    /^\s*(?:[-*]\s*)?(?:required input|input files?|输入资料|输入文件)\s*[:：]/im.test(plainDocumentation);
  const hasOutputs = /^#{1,5}\s+.*(?:\boutputs?\b|\bdeliverables?\b|输出|交付物|产物)/im.test(headers) ||
    /^\s*(?:[-*]\s*)?(?:expected outputs?|output files?|输出文件|输出结果|交付物)\s*[:：]/im.test(plainDocumentation);
  const hasSteps = /^#{1,5}\s+.*(?:\bworkflow\b|\bstep\s+\d|\bprocedures?\b|步骤|流程)/im.test(headers) ||
    (plainDocumentation.match(/^\s*\d+[.)]\s+\S.{10,}$/gm)?.length || 0) >= 2;
  const hasExample = /^#{1,5}\s+.*(?:\bexamples?\b|示例|用例|例子)/im.test(headers);
  const dependenciesMentioned = /^#{1,5}\s+.*(?:\bdependencies\b|\bprerequisites?\b|\brequirements?\b|\bsetup\b|依赖|前置条件|运行环境|安装环境)/im.test(headers) ||
    /^\s*(?:[-*]\s*)?(?:dependencies|prerequisites|运行条件|前置条件)\s*[:：]/im.test(plainDocumentation);
  // Repository openness does not certify this Skill. Text evidence qualifies a candidate for evaluation only.
  const recognizedLicense = LICENSES.has(license);
  const details = documentDetails(plainDocumentation);
  const verification = { frontmatter:true, usageSection:hasUsage, repositoryReadme:readme, repositoryLicense:license || null,
    hasInputs, hasOutputs, hasSteps, hasExample, dependenciesMentioned, schema:QUALITY_SCHEMA };
  const quality = 2 + Number(hasUsage) + Number(readme) + Number(recognizedLicense);
  if (!hasUsage || quality < 4) return null;
  return { name, summary, quality, verification, recognizedLicense, details };
}

function catalogIdentity(item) {
  const repo = repoSlug(item.repo || item.sourceUrl);
  let file = item.entryPath || item.path || '';
  if (!file && item.sourceUrl) {
    try {
      const parts = new URL(item.sourceUrl).pathname.split('/');
      if (parts[3] === 'blob') file = parts.slice(5).map(decodeURIComponent).join('/');
    } catch {}
  }
  if (repo && file && SKILL_PATH.test(file)) return [repo,file];
  return null;
}

function readJson(filename, missing) {
  return fs.readFile(filename, 'utf8').then(JSON.parse, error => {
    if (error.code === 'ENOENT') return missing;
    throw error;
  });
}
async function atomicJson(filename, value) {
  await fs.mkdir(path.dirname(filename), { recursive:true });
  const temporary = filename + '.next-' + process.pid;
  await fs.writeFile(temporary, JSON.stringify(value) + '\n');
  await fs.rename(temporary,filename);
}

async function mapBounded(list, parallel, callback) {
  const jobs = list.entries();
  const results = new Array(list.length);
  async function process() {
    for (const [i, value] of jobs) results[i] = await callback(value);
  }
  await Promise.all(Array.from({ length:Math.min(parallel, list.length) },process));
  return results;
}

function timeline(previous, count, time) {
  if (!Array.isArray(previous)) return [[time,count]];
  const observations = previous.filter(entry => Array.isArray(entry) && Number.isFinite(entry[0]) && entry[0] < time && entry[0] > time - 10*DAY && Number.isInteger(entry[1]));
  const last = observations.at(-1);
  if (last && Math.floor(last[0]/(2*HOUR)) === Math.floor(time/(2*HOUR))) observations.pop();
  return [...observations,[time,count]].slice(-130);
}

export function growthFor(observations, now, period = DAY) {
  if (!Array.isArray(observations) || observations.at(-1)?.[0] !== now) return null;
  const current = observations.at(-1)[1];
  const target = now - period, tolerance = period === DAY ? 4 * HOUR : DAY;
  const base = observations.slice(0,-1).filter(([t]) => Math.abs(t - target) <= tolerance)
    .sort((a,b)=>Math.abs(a[0]-target)-Math.abs(b[0]-target))[0];
  if (!base) return null;
  const [from, previous] = base;
  const threshold = period === DAY ? Math.max(5, Math.ceil(Math.sqrt(previous)/4)) : Math.max(18, Math.ceil(Math.sqrt(previous)));
  const growth = current - previous;
  return { growth, baseStars:previous, threshold, aboveThreshold:growth >= threshold, hours:(now-from)/HOUR,
    growthWindow: period === DAY ? ('实测约 ' + Math.round((now-from)/HOUR) + ' 小时') : ('实测约 ' + Math.round((now-from)/DAY) + ' 天') };
}

export function nicheCandidates(cards) {
  const niche = cards.filter(card=>card.stars <= 500);
  const growing = niche.filter(card=>card.delta24h?.aboveThreshold && card.delta24h.baseStars > 0);
  const score = ({delta24h:{growth,baseStars}})=>growth * Math.sqrt(growth / baseStars);
  growing.sort((a,b)=>score(b)-score(a) || b.delta24h.growth-a.delta24h.growth || a.repo.localeCompare(b.repo));
  for (const [index,card] of growing.entries()) card.nicheRank = index + 1;
  const rankedIds = new Set(growing.map(card=>card.repo));
  return [...growing,...niche.filter(card=>!rankedIds.has(card.repo))
    .sort((a,b)=>(b.starHistory?.added || 0)-(a.starHistory?.added || 0))];
}

function calendarDate(t) {
  return new Date(t).toISOString().slice(0,10);
}

function historyEnd(now) {
  // GitHub does not guarantee UTC boundaries for day bins. Leave a complete extra
  // calendar day before the current UTC date so a boundary shift cannot count today.
  return Math.floor(now / DAY) * DAY - 2 * DAY;
}

export function summarizeStarHistory(weeks, now, repoStars) {
  if (!Array.isArray(weeks) || !Number.isSafeInteger(repoStars) || repoStars < 0) return null;
  const end = historyEnd(now), start = end - 6 * DAY;
  const byDate = new Map();
  for (const row of weeks) {
    if (!Number.isSafeInteger(row?.week) || row.week < 0 || row.week > Math.floor((now + 2 * DAY)/1000) ||
        !Array.isArray(row.days) || row.days.length !== 7 ||
        row.days.some(value=>!Number.isSafeInteger(value) || value < 0)) continue;
    if (row.total !== undefined && row.total !== row.days.reduce((a,b)=>a+b,0)) continue;
    for (const [i, added] of row.days.entries()) {
      const date = calendarDate(row.week * 1000 + i * DAY);
      if (byDate.has(date) && byDate.get(date) !== added) return null;
      byDate.set(date,added);
    }
  }
  const days = [];
  for (let i=0; i<7; i++) {
    const date = calendarDate(start+i*DAY), added = byDate.get(date);
    if (!Number.isSafeInteger(added)) return null;
    days.push({date,added});
  }
  const added = days.reduce((sum,day)=>sum+day.added,0);
  if (!Number.isSafeInteger(added) || added > repoStars) return null;
  const threshold = Math.max(12,Math.ceil(Math.sqrt(repoStars)));
  return { source:'github_stargazers_history', checkedAt:new Date(now).toISOString(), completeDays:7,
    fromDate:days[0].date, toDate:days.at(-1).date, days, added, threshold, aboveThreshold:added >= threshold };
}

function qualityTier(verification) {
  if (verification?.schema !== QUALITY_SCHEMA) return 'needsValidation';
  const {hasSteps,hasExample,hasInputs,hasOutputs} = verification;
  return (hasSteps || hasExample) && hasInputs && hasOutputs ? 'practical' : 'documented';
}

function compareEntries(a, b) {
  const detail = entry => {
    const evidence = entry.verification || {};
    return Object.keys(entry.details || {}).length * 8 + Number(qualityTier(evidence) === 'practical') * 6 +
      ['hasInputs','hasOutputs','hasSteps','hasExample','dependenciesMentioned'].filter(key=>evidence[key]).length;
  };
  const complete = entry => ['input','output','install','dependencies'].every(key => entry.details?.[key]);
  return Number(complete(b))-Number(complete(a)) || detail(b)-detail(a) || b.quality-a.quality || a.path.localeCompare(b.path);
}

async function attachStarHistory(api, entries, state, now) {
  const endDate = calendarDate(historyEnd(now));
  const coverage = { checked:0, cached:0, available:0, failed:0, requests:0, through:endDate };
  const withState = entries.map(card=>({card,state:state[card._repoId]}));
  const queued = withState.filter(({state:row})=>row.starHistory?.toDate !== endDate &&
    (!row.historyAttemptAt || now - row.historyAttemptAt >= 3 * HOUR));
  const niche = queued.filter(({card})=>card.stars <= 500).slice(0,7);
  const priority = [...new Set([...niche, ...queued])].slice(0,HISTORY_REQUESTS);
  const attempted = new Set(priority);
  // Use one small page of weeks per repository. API pages are newest-first and three weeks span seven full days.
  // Each failed lookup consumes one slot and we keep serving the current non-history recommendation.
  await mapBounded(priority,3,async item=>{
    const row = item.state;
    row.historyAttemptAt = now;
    const response = await api.json('/repos/' + row.repo.slug + '/stargazers/history?per_page=3&page=1',{maxAttempts:1});
    coverage.requests++;
    const result = response.ok && summarizeStarHistory(response.data,now,row.repo.stars);
    if (!result) { coverage.failed++; return; }
    coverage.checked++;
    row.starHistory = result;
  });
  for (const item of withState) {
    const {card,state:row} = item;
    delete card._repoId;
    if (row.starHistory?.toDate !== endDate) continue;
    if (!attempted.has(item)) coverage.cached++;
    coverage.available++;
    card.starHistory = row.starHistory;
  }
  return coverage;
}


function preferEntries(tree, preferredPaths) {
  return tree
    .filter(node => node.type === 'blob' && /^100(?:644|755)$/.test(node.mode) && node.size <= 70_000 && node.size > 130 &&
      GIT_ID.test(node.sha || '') && SKILL_PATH.test(node.path || '') && !SKIP_PATH.test(node.path))
    .sort((a,b) => Number(preferredPaths.has(b.path)) - Number(preferredPaths.has(a.path)) ||
      Number(b.path === 'SKILL.md') - Number(a.path === 'SKILL.md') || a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
}

function catalogPathsFor(repo, catalogSkillPaths) {
  const prefix = repo.slug + ':';
  return [...catalogSkillPaths.keys()].filter(key=>key.startsWith(prefix)).map(key=>key.slice(prefix.length))
    .filter(path=>SKILL_PATH.test(path) && !SKIP_PATH.test(path));
}

// Repository ids survive renames. Paths are case-sensitive. Do not include commit, stars or title.
function entryId(repo, entryPath) {
  return 'gh-radar-' + createHash('sha256').update(repo.id + ':' + entryPath).digest('hex').slice(0,24);
}

function originalDate(value, now) {
  const date = typeof value === 'string' && Date.parse(value);
  return Number.isFinite(date) && date > 0 && date <= now ? new Date(date).toISOString() : null;
}

function recentDate(item, now) {
  const time = Date.parse(item.firstDiscoveredAt);
  return time <= now && time > now - 7*DAY ? time : 0;
}

function priorityEntry(a,b,now) {
  return recentDate(b,now)-recentDate(a,now) || compareEntries(a,b);
}

// This small ledger outlives both the 12-entry shortlist and the 10-day repository cache.
// Null is an existing path of unknown age. Never infer a first discovery from checked or pushedAt.
function discoveryLedger(state,previous,now) {
  const ledger = {...state.firstSeenBySkill};
  if (!state.firstSeenBySkill) {
    for (const row of Object.values(previous)) {
      if (!row.repo) continue;
      for (const entry of [...(row.entries || []),...(row.checkpoint?.accepted || [])]) {
        const id = entryId(row.repo,entry.path);
        ledger[id] = ledger[id] || originalDate(entry.firstDiscoveredAt,now);
      }
    }
  }
  return ledger;
}

function cacheValid(row,now) {
  if (row.checkpoint || row.checkedPush !== row.repo.pushedAt || row.queueSchema !== QUALITY_SCHEMA) return false;
  return row.incomplete ? Boolean(row.coverageExhausted) : Boolean(row.checked && now-row.checked < 3*DAY);
}

// Keep the pending window bounded and the ordering fixed for the pinned commit.
export async function checkEntries(api, repo, previous, now, catalogSkillPaths, ledger = {}) {
  const old = previous.checkpoint;
  if (old?.retryAt > now) return { ...previous, waiting:true };
  const sameRevision = previous.checkedPush === repo.pushedAt && previous.queueSchema === QUALITY_SCHEMA;
  if (cacheValid({...previous,repo},now)) return {...previous,cached:true};
  const tracking = previous.discoveryTracked ?? !(previous.checked || old?.commit);
  let checkpoint = old || null;
  if (checkpoint?.commit) checkpoint = {...checkpoint, pending:[...checkpoint.pending], accepted:[...checkpoint.accepted]};
  if (!checkpoint && sameRevision && previous.incomplete && previous.entries?.[0]?.commit) {
    checkpoint = {commit:previous.entries[0].commit,pushedAt:previous.checkedPush,pending:[],accepted:previous.entries.slice(),incomplete:true};
  }
  const retry = (from, extra={}) => {
    const attempt = (from?.attempt || 0)+1;
    return {...extra, failed:true, checkpoint:{ ...(from||{}), pushedAt:from?.pushedAt || repo.pushedAt, attempt,
      retryAt:now + Math.min(4*HOUR, 20*60_000 * 2**(attempt-1)) }};
  };
  const hasUnloadedPaths = () => checkpoint?.totalPaths > checkpoint?.nextPath ||
    Boolean(checkpoint?.incomplete && !Number.isSafeInteger(checkpoint?.nextPath));
  if (!checkpoint?.commit || (!checkpoint.pending.length && hasUnloadedPaths())) {
    const pinnedCommit = checkpoint?.commit;
    const offset = pinnedCommit ? checkpoint.nextPath ?? SKILL_PATH_WINDOW : 0;
    let commit = pinnedCommit, treeSha = checkpoint?.treeSha;
    if (!treeSha) {
      const revision = await api.json('/repos/' + repo.slug + '/commits/' + encodeURIComponent(pinnedCommit || repo.defaultBranch));
      commit = revision.data?.sha;
      treeSha = revision.data?.commit?.tree?.sha;
      if (!revision.ok || !GIT_ID.test(commit || '') || (pinnedCommit && commit !== pinnedCommit) ||
          !GIT_ID.test(treeSha || '')) return retry(checkpoint);
    }
    const treeResponse = await api.json('/repos/' + repo.slug + '/git/trees/' + treeSha + '?recursive=1');
    if (!treeResponse.ok || !Array.isArray(treeResponse.data?.tree)) return retry(checkpoint);
    const tree = treeResponse.data.tree;
    const preferred = checkpoint?.preferred || catalogPathsFor(repo,catalogSkillPaths);
    const listed = preferEntries(tree,new Set(preferred));
    const listedPaths = new Set(listed.map(node=>node.path));
    const knownMissing = treeResponse.data.truncated ? preferred.filter(path=>!listedPaths.has(path))
      .map(path=>({path,sha:null})) : [];
    const all = [...knownMissing,...listed];
    const pending = all.slice(offset,offset+SKILL_PATH_WINDOW).map(e=>({path:e.path,sha:e.sha}));
    checkpoint = {...checkpoint,commit,treeSha,pushedAt:pinnedCommit ? checkpoint.pushedAt : repo.pushedAt,
      readme:tree.some(v => v.type === 'blob' && /^readme(?:\.[a-z0-9]+)?$/i.test(v.path)), preferred,pending,
      accepted:checkpoint?.accepted || [],nextPath:offset+pending.length,totalPaths:all.length,
      fullScan:!offset || Boolean(checkpoint?.fullScan),
      attempt:0,retryAt:0,incomplete:treeResponse.data.truncated === true};
  }
  const pending = checkpoint.pending;
  let failed = false;
  const deferred = [];
  function accept(entry, text, blob) {
    const evidence = inspectSkill(text,repo,entry.path,{license:repo.license,readme:checkpoint.readme});
    if (!evidence) return;
    const id = entryId(repo,entry.path);
    const verifiedAt = new Date(now).toISOString();
    if (!Object.hasOwn(ledger,id)) {
      const known = catalogSkillPaths.get(repo.slug + ':' + entry.path) ||
        previous.entries?.find(item=>item.path === entry.path);
      ledger[id] = known ? originalDate(known.firstDiscoveredAt,now) : tracking ? verifiedAt : null;
    }
    checkpoint.accepted.push({...evidence,path:entry.path,commit:checkpoint.commit,blob,
      verifiedAt,firstDiscoveredAt:originalDate(ledger[id],now)});
  }
  for (const entry of pending.splice(0,3)) {
    const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/');
    const source = await api.json(entry.sha ? '/repos/' + repo.slug + '/git/blobs/' + entry.sha :
      '/repos/' + repo.slug + '/contents/' + encodedPath + '?ref=' + checkpoint.commit);
    if (!source.ok || source.data?.encoding !== 'base64' || typeof source.data?.content !== 'string') {
      if (!['github_404','github_410'].includes(source.cause)) {failed=true;deferred.push(entry);}
      continue;
    }
    accept(entry, Buffer.from(source.data.content, 'base64').toString('utf8'), entry.sha || source.data.sha);
  }
  // Keep the ordinary three reads as a guaranteed path. Optional failures leave
  // the next file first in line for the next authenticated API check.
  if (!failed && api.extraFile) {
    for (let i=0; i<9 && pending.length; i++) {
      const text=await api.extraFile(repo.slug,checkpoint.commit,pending[0]);
      if (text===null) break;
      const entry=pending.shift();
      accept(entry,text,entry.sha);
    }
  }
  checkpoint.pending.push(...deferred);
  // Reserve a place for a genuinely new path even in a large repository of higher-scoring old files.
  const newest = checkpoint.accepted.filter(entry=>entry.recognizedLicense && recentDate(entry,now))
    .sort((a,b)=>priorityEntry(a,b,now))[0];
  const best = checkpoint.accepted.sort(compareEntries).slice(0,12);
  if (newest && !best.includes(newest)) best[best.length-1]=newest;
  checkpoint.accepted = best;
  const checked = checkpoint.accepted.length || !checkpoint.pending.length ? now : previous.checked;
  const entries = checkpoint.accepted.length || !checkpoint.pending.length ? checkpoint.accepted : previous.entries || [];
  const hasPending = checkpoint.pending.length > 0 || hasUnloadedPaths();
  const result = {checked,checkedPush:checkpoint.pushedAt,entries,queueSchema:QUALITY_SCHEMA,
    discoveryTracked:Boolean(tracking || (checkpoint.fullScan && !hasPending && !checkpoint.incomplete)),
    incomplete:checkpoint.incomplete,coverageExhausted:Boolean(checkpoint.incomplete && !hasPending),checkpoint:hasPending ? checkpoint : null};
  if (failed) return retry(checkpoint,result);
  if (result.checkpoint) {checkpoint.attempt=0;checkpoint.retryAt=0;}
  return result;
}

function rowFrom(repo, entry, checked, observed, matchByPath, catalog) {
  const known = matchByPath.get(repo.slug + ':' + entry.path);
  const stableId = entryId(repo,entry.path);
  const validCategory = known?.categoryV2 && catalog.categories?.includes(known.categoryV2);
  const category = validCategory ? known.categoryV2 : '待分类';
  const subcategories = catalog.subcategories?.[category] || [];
  const summary = cleanText(known?.summaryClean,230);
  const safeKnown = summary && !EXCLUDE_PURPOSE.test(summary) && !/待核实/.test(summary);
  const sourceUrl = 'https://github.com/' + repo.slug + '/blob/' + entry.commit + '/' + entry.path.split('/').map(encodeURIComponent).join('/');
  return { id:known?.id || stableId, name:entry.name,
    titleZh:safeKnown && known?.titleZh ? cleanText(known.titleZh,100) : '原文已定位 · ' + entry.name,
    usageTip: safeKnown && known?.usageTip ? cleanText(known.usageTip, 200) : '',
    summaryClean:safeKnown ? summary : entry.summary,
    sourceUrl, entryPath:entry.path, repo:repo.slug, stars:repo.stars,
    starsSampledAt:new Date(observed).toISOString(), updatedAt:repo.pushedAt,
    verifiedAt:originalDate(entry.verifiedAt,checked) || new Date(checked).toISOString(),
    firstDiscoveredAt:originalDate(entry.firstDiscoveredAt,checked), qualityScore:entry.quality, evidence:entry.verification,
    details:{purpose:entry.summary,...entry.details},
    qualityTier:qualityTier(entry.verification), _repoId:repo.id,
    trustTier:'github', trustRank:2, trustLabel:'资料已核对 · 未实测',
    categoryV2:category, subcategoryV2:subcategories.includes(known?.subcategoryV2) ? known.subcategoryV2 : (subcategories[0] || ''),
    variants:[], tags:[] };
}

function queueFor(row) {
  const job = row.checkpoint;
  if (!job) return row.checked || row.verifyWanted===false ? 'refresh' : 'first';
  const size = job.totalPaths ?? (job.incomplete ? SKILL_PATH_WINDOW : job.pending?.length || 0);
  return size >= LARGE_PATHS ? 'large' : 'regular';
}

function oldest(a,b) {
  return (a.lastCheckedAttempt || 0)-(b.lastCheckedAttempt || 0) ||
    (a.queuedAt || a.observe)-(b.queuedAt || b.observe) || (b.nowInterest || 0)-(a.nowInterest || 0) ||
    b.repo.stars-a.repo.stars || a.repo.id-b.repo.id;
}

// Allocate distinct slots, then lend unused slots round-robin. A large checkpoint stays
// eligible but cannot take an ordinary or first-check slot while that queue is busy.
function allocate(rows,slots,limit,now) {
  const lanes = Object.fromEntries(Object.keys(slots).map(lane=>[lane,[]]));
  for (const row of rows) {
    if (row.checkpoint?.retryAt > now) continue;
    lanes[queueFor(row)].push(row);
  }
  for (const list of Object.values(lanes)) list.sort(oldest);
  lanes.refresh.sort((a,b)=>Number(!!cacheValid(a,now))-Number(!!cacheValid(b,now)) || oldest(a,b));
  // Expired retries must not wait another full rotation through hundreds of repos.
  // Keep the remaining capacity available for ordinary, oldest-first continuations.
  for (const lane of ['regular','large']) {
    const list=lanes[lane];
    const due=list.filter(r=>r.checkpoint.attempt>0).slice(0,2);
    lanes[lane]=[...due,...list.filter(row=>!due.includes(row))];
  }
  const first = lanes.first;
  const reserve = Math.floor(slots.first / 3);
  const small = first.filter(row=>row.repo.stars <= 500).slice(0,reserve);
  const popular = first.filter(row=>row.repo.stars > 500).slice(0,reserve);
  lanes.first = [...new Set([...small,...popular,...first])];
  const picked = [], used = {first:0,regular:0,large:0,refresh:0};
  for (let pass=0;pass<2;pass++) {
    let moved = true;
    while (picked.length<limit && moved) {
      moved = false;
      for (const [lane,list] of Object.entries(lanes)) {
        if (picked.length===limit || !list.length || (!pass && used[lane]>=slots[lane])) continue;
        picked.push(list.shift());
        used[lane]++;
        moved=true;
      }
    }
  }
  return {picked,used};
}

export function planChecks(rows,now) {
  return allocate(rows.filter(row=>!cacheValid(row,now)),CHECK_SLOTS,LIMITS.checksPerRun,now);
}

// The UI ranks measured gains per hour. A 28-hour observation cannot be compared
// directly with a 20-hour observation by counting stars alone.
function growthRate(card) {
  return (card.growth || 0) / (card.delta24h?.hours || 24);
}

// Cached entries can outlive a change in recommendation rules.
function eligibleEntry(entry) {
  return entry.recognizedLicense && !EXCLUDE_PURPOSE.test([entry.name,entry.path,entry.summary].join(' '));
}

function recommendationEligible(row, now) {
  return row.checked && now-row.checked <= 10*DAY && now-row.observe <= 3*DAY &&
    LICENSES.has(row.repo.license) && row.entries?.some(eligibleEntry);
}

// Spend the existing 80 anchor slots on current high stars and recent breakouts.
// A past gain earns a recheck, never a fresh ranking without a new observation.
function heatPriority(previous,knownRepos,now) {
  const measured = new Map(), candidates = new Map(knownRepos), rising = [];
  for (const row of Object.values(previous)) {
    if (!row.repo || !(row.observe > now-10*DAY)) continue;
    const {slug,stars} = row.repo;
    measured.set(slug,row.observe);
    const eligible = recommendationEligible(row,now);
    if (eligible || knownRepos.has(slug)) candidates.set(slug,stars);
    if (!eligible || now-row.observe > DAY) continue;
    const day = growthFor(row.points,row.observe);
    if (day?.aboveThreshold) rising.push({slug,rate:day.growth/day.hours});
  }
  const high = [...candidates.keys()].sort((a,b)=>candidates.get(b)-candidates.get(a) || a.localeCompare(b));
  const anchors = new Set(high.slice(0,50));
  for (const {slug} of rising.sort((a,b)=>b.rate-a.rate || a.slug.localeCompare(b.slug))) {
    if (anchors.size >= 80) break;
    anchors.add(slug);
  }
  for (const slug of high) {
    if (anchors.size >= 80) break;
    anchors.add(slug);
  }
  // The old six-hour offset repeatedly fetched the same subset. Rotate on
  // successful observations instead, including irregular or skipped runs.
  const rotation = [...knownRepos.keys()].filter(slug=>!anchors.has(slug))
    .sort((a,b)=>(measured.get(a)||0)-(measured.get(b)||0) || a.localeCompare(b));
  return {anchors,rotation};
}

export function pickRadarCards(ranked,now,shown = {}) {
  const picked = new Map();
  const take = (list,limit)=>{
    for (const card of list.slice(0,limit)) if (picked.size<LIMITS.visible) picked.set(card.repo,card);
  };
  const latest = ranked.filter(card=>recentDate(card,now))
    .sort((a,b)=>recentDate(b,now)-recentDate(a,now) ||
      (shown[a.id] || 0)-(shown[b.id] || 0) || a.repo.localeCompare(b.repo));
  const high = [...ranked].sort((a,b)=>b.stars-a.stars);
  const history = ranked.filter(card=>card.starHistory?.added > 0).sort((a,b)=>b.starHistory.added-a.starHistory.added);
  const rising = ranked.filter(card=>card.growth > 0).sort((a,b)=>growthRate(b)-growthRate(a) || b.stars-a.stars);
  const niche = nicheCandidates(ranked);
  take(rising,18);
  take(history,8);
  take(niche,10);
  take(high,10);
  // Preserve a fresh front row and give previously unseen paths in the past week a turn.
  take(latest,8);
  const unseen = latest.filter(item=>!shown[item.id] && !picked.has(item.repo));
  take(unseen,4);
  take(latest,12);
  // Overlap and empty lists free capacity, never send a second card from the same repository.
  take(rising,30);
  take(history,15);
  take(niche,12);
  take(ranked,ranked.length);
  return [...picked.values()];
}

export async function collectRadar({ token, catalog, state, old, now = Date.now(), api = makeGitHub(token) }) {
  const repositories = new Map(), sampled = new Set(), paths = new Map(), knownRepos = new Map();
  const lanes = new Map(), lanesSucceeded = [], incompleteLanes = [];
  const previous = state.repositories && typeof state.repositories === 'object' ? state.repositories : {};
  const firstSeenBySkill = discoveryLedger(state,previous,now);
  const searchPages = {...state.searchPages};
  for (const item of catalog.skills) {
    const key = catalogIdentity(item);
    if (key) paths.set(key.join(':'),item);
    const slug = repoSlug(item.repo || item.sourceUrl);
    if (slug) knownRepos.set(slug, Math.max(Number(item.stars) || 0, knownRepos.get(slug) || 0));
  }
  // Sequential Search requests respect GitHub's separate, smaller search allowance.
  const cutoff = new Date(now - 90 * DAY).toISOString().slice(0,10);
  for (const [lane, query, sort] of QUERIES) {
    // One query per lane, cycling the first four result pages while retaining the top-star anchor.
    const page = lane==='community-high' ? 1 : searchPages[lane] || 1;
    const result = await api.json('/search/repositories?' + new URLSearchParams({
      q:query + ' is:public archived:false fork:false pushed:>=' + cutoff,
      sort, order:'desc', per_page:'25',page:String(page)
    }));
    if (!result.ok || !Array.isArray(result.data?.items)) continue;
    // A timed-out search can still contain useful rows. Keep those, but
    // retry this page next round rather than silently skipping its remainder.
    if (result.data.incomplete_results === true) {
      incompleteLanes.push(lane);
      searchPages[lane] = page;
    } else {
      searchPages[lane] = lane!=='community-high' && page < 4 && result.data.total_count > page*25 ? page+1 : 1;
      lanesSucceeded.push(lane);
    }
    lanes.set(lane,result.data.items.map(r=>canonicalRepo(r)).filter(Boolean));
  }
  // Interleave lanes to avoid spending the full discovery budget on a single collection/topic.
  const discovered = new Set();
  for (let i=0; i<25 && discovered.size<LIMITS.newRepos; i++) {
    for (const list of lanes.values()) {
      const r = list[i];
      if (!r) continue;
      if (!repositories.has(r.id)) { repositories.set(r.id,r); sampled.add(r.id); }
      if (!previous[r.id]?.repo) discovered.add(r.id);
      if (discovered.size >= LIMITS.newRepos) break;
    }
  }
  const tracked = allocate(Object.values(previous).filter(row=>row.repo && row.observe > now-10*DAY &&
    !repositories.has(row.repo.id)),TRACK_SLOTS,LIMITS.trackedRepos,now).picked;
  const trackedRepoIds = new Set(tracked.map(x=>x.repo.id));
  const reposWithSkillPaths = new Set([...paths.keys()].map(key=>key.split(":")[0]));
  // A search result may already cover a renamed repository by its stable ID.
  const searched = new Set([...repositories.values()].map(repo=>repo.slug));
  const renamed = new Map();
  for (const repo of repositories.values()) {
    const oldSlug = previous[repo.id]?.repo?.slug;
    if (oldSlug && oldSlug !== repo.slug) {
      searched.add(oldSlug);
      renamed.set(oldSlug,repo.slug);
    }
  }
  const catalogMissAt = Object.fromEntries(Object.entries(state.catalogMissAt || {})
    .filter(([slug,at])=>knownRepos.has(slug) && !searched.has(slug) && at > now-DAY && at <= now));
  const available = new Map([...knownRepos].filter(([slug])=>!catalogMissAt[slug]));
  const {anchors,rotation} = heatPriority(previous,available,now);
  const targets = new Set([...anchors].map(slug=>renamed.get(slug) || slug));
  const priority = [...targets,...rotation].filter(slug=>!searched.has(slug));
  const metadataRetry = Object.fromEntries(Object.entries(state.metadataRetry || {})
    .filter(([,entry])=>entry?.lastAt > now - 7*DAY));
  let metadataRecovered = 0;
  for (const repo of repositories.values()) if (metadataRetry[repo.slug]) metadataRecovered++;
  for (const repo of repositories.values()) delete metadataRetry[repo.slug];
  const due = Object.entries(metadataRetry).filter(([,entry])=>entry.nextAt <= now)
    .sort(([,a],[,b])=>a.nextAt-b.nextAt).slice(0,24).map(([slug])=>slug);
  // Leave enough headroom for up to two tree requests and three blobs per initial check.
  const metadataLimit = Math.max(0,LIMITS.requests - (api.stats().requests || 0) - HISTORY_REQUESTS - 5*LIMITS.checksPerRun);
  const lookup = [...new Set([...due,...tracked.map(x=>x.repo.slug),...priority.slice(0,LIMITS.catalogRepos)])]
    .filter(slug=>!metadataRetry[slug] || metadataRetry[slug].nextAt <= now)
    .filter(slug=>!searched.has(slug)).slice(0,metadataLimit);
  const unavailable = new Set();
  await mapBounded(lookup,4,async slug => {
    const raw = await api.json('/repos/' + slug);
    if (!raw.ok) {
      if (['github_404','github_410','github_301'].includes(raw.cause)) {
        unavailable.add(slug); delete metadataRetry[slug];
      } else {
        const attempts=(metadataRetry[slug]?.attempts || 0)+1;
        metadataRetry[slug]={attempts,lastAt:now,nextAt:now+Math.min(6*HOUR,20*60_000*2**(attempts-1))};
      }
      return;
    }
    const repo = canonicalRepo(raw.data,slug);
    if (repo && metadataRetry[slug]) metadataRecovered++;
    delete metadataRetry[slug];
    if (repo) { repositories.set(repo.id,repo); sampled.add(repo.id); }
    else unavailable.add(slug);
  });

  // Give missing, renamed or archived catalog slugs a day off. Transient
  // failures still go through the existing, much shorter retry schedule.
  for (const slug of unavailable) if (knownRepos.has(slug)) catalogMissAt[slug]=now;
  // A recovered published snapshot is also evidence that a path was already known.
  const repoBySlug = new Map([...repositories.values()].map(repo=>[repo.slug,repo]));
  for (const card of old?.items || []) {
    const repo = repoBySlug.get(card.repo);
    if (!repo || !card.entryPath) continue;
    const key = entryId(repo,card.entryPath);
    if (!Object.hasOwn(firstSeenBySkill,key)) firstSeenBySkill[key]=originalDate(card.firstDiscoveredAt,now);
  }
  const currentState = {};
  for (const [id, prev] of Object.entries(previous)) {
    if (prev.observe > now - 10 * DAY && !unavailable.has(prev.repo?.slug)) currentState[id] = prev;
  }
  for (const [id, repo] of repositories) {
    const prev = previous[id] || {};
    const points = timeline(prev.points,repo.stars,now);
    const compare = growthFor(points,now);
    currentState[id] = { ...prev, repo, observe:now, points,queuedAt:prev.queuedAt || prev.observe || now,
      verifyWanted:Boolean(prev.verifyWanted || discovered.has(id)),
      nowInterest:compare?.aboveThreshold ? compare.growth : 0 };
  }
  const eligible = [...repositories.values()].filter(r=>{
    const row=currentState[r.id];
    return (discovered.has(r.id) || trackedRepoIds.has(r.id) || reposWithSkillPaths.has(r.slug) || row.checkpoint || row.verifyWanted) &&
      !(row.checkpoint?.retryAt > now);
  });
  const plan = planChecks(eligible.map(repo=>currentState[repo.id]),now);
  const newAndOld = plan.picked.map(row=>row.repo);
  let checksFailed=0, cacheHits=0, checksLimited=0, resumedChecks=0, recoveredChecks=0;
  await mapBounded(newAndOld,3,async repo=>{
    const row = currentState[repo.id];
    const result = await checkEntries(api,repo,row,now,paths,firstSeenBySkill);
    if (row.checkpoint && !result.failed && !result.waiting) {
      resumedChecks++;
      if (row.checkpoint.attempt > 0) recoveredChecks++;
    }
    if (result.failed) checksFailed++;
    if (result.cached) cacheHits++;
    if (result.incomplete) checksLimited++;
    const {failed,cached,waiting,...changes}=result;
    currentState[repo.id] = { ...row,...changes,lastCheckedAttempt:now };

  });

  const entries = [], stars = {}, starTimes = {};
  let baselines24h = 0, baselines7d = 0;
  for (const row of Object.values(currentState)) {
    const {repo,checked,points,observe} = row;
    if (now - observe <= 3 * DAY) {
      stars[repo.slug] = repo.stars;
      starTimes[repo.slug] = new Date(observe).toISOString();
    }
    // Avoid presenting data for archived/missing projects and label prior samples as such.
    if (!recommendationEligible(row,now)) continue;
    const day1 = growthFor(points,now), days7 = growthFor(points,now,7*DAY);
    const entry = row.entries?.filter(eligibleEntry).sort((a,b)=>priorityEntry(a,b,now))[0];
    // Confirmed licensing is a recommendation gate. Missing licenses never imply permission.
    if (!entry) continue;
    if (sampled.has(repo.id)) {
      if (day1) baselines24h++;
      if (days7) baselines7d++;
    }
    const card = rowFrom(repo,entry,checked,observe,paths,catalog);
    if (day1 && sampled.has(repo.id)) {
      card.delta24h = {growth:day1.growth, baseStars:day1.baseStars, hours:day1.hours, aboveThreshold:day1.aboveThreshold};
      if (day1.aboveThreshold) card.growth = day1.growth;
      card.growthWindow = day1.growthWindow;
    }
    if (days7?.aboveThreshold && sampled.has(repo.id)) {
      card.growth7d = days7.growth;
      card.growth7dWindow = days7.growthWindow;
    }
    entries.push(card);
  }
  const quality = { documented:0, practical:0, needsValidation:0 };
  for (const item of entries) quality[item.qualityTier]++;
  const ranked = entries.sort((a,b)=>growthRate(b)-growthRate(a) ||
    Number(b.qualityTier === 'practical') - Number(a.qualityTier === 'practical') || b.stars-a.stars);
  const history = await attachStarHistory(api,ranked,currentState,now);
  const shown = Object.fromEntries(Object.entries(state.shown || {}).filter(([,time])=>time>now-7*DAY && time<=now));
  const picked = pickRadarCards(ranked,now,shown);
  for (const card of picked) if (recentDate(card,now)) shown[card.id]=now;
  const stats = api.stats();
  const importantFailures = Object.entries(stats.errors).filter(([reason])=>!['github_404','github_410','github_301'].includes(reason));
  const status = !sampled.size ? 'stale' : (lanesSucceeded.length !== QUERIES.length || importantFailures.length || checksFailed ? 'partial' : 'ok');
  const backlog=Object.values(currentState).filter(r=>r.checkpoint);
  const coverage = { ...stats, checkAllocation:plan.used,largePathThreshold:LARGE_PATHS,
    pendingLarge:backlog.filter(row=>queueFor(row)==='large').length,
    visibleFirstDiscoveries7d:picked.filter(card=>recentDate(card,now)).length,
    pendingVerification:backlog.length, metadataRecovered, resumedChecks, recoveredChecks,
    retryPending:backlog.filter(r=>r.checkpoint.attempt>0).length+Object.keys(metadataRetry).length,
    pendingSkillPaths:backlog.reduce((n,r)=>n+(r.checkpoint.pending?.length || 0)+
      Math.max(0,(r.checkpoint.totalPaths || 0)-(r.checkpoint.nextPath || 0)),0), discoveryLanes:lanesSucceeded.length, totalLanes:QUERIES.length, repositoriesSampled:sampled.size,
    incompleteLanes, heatTargets:targets.size, heatResampled:[...targets].filter(slug=>repoBySlug.has(slug)).length,
    catalogRepositories:knownRepos.size, repositoriesInspected:newAndOld.length-cacheHits, cachedChecks:cacheHits,
    limitedPathChecks:checksLimited, failedChecks:checksFailed, checkedEntries:entries.length, baselines24h, baselines7d,
    risingMode:'repository_net_stars', minimumGrowth:'24h±4h, max(5,ceil(sqrt(priorStars)/4))', history, quality };
  const output = { items:picked, sampledAt:new Date(now).toISOString(), stars, starTimes, status,
    risingAvailable:baselines24h > 0, coverage };
  if (status === 'stale' && old?.sampledAt) {
    return { state:{...state,metadataRetry}, output:{ ...old, status:'stale', attemptedAt:output.sampledAt, coverage } };
  }
  const nextState = {...state,version:1,repositories:currentState,metadataRetry,catalogMissAt,firstSeenBySkill,searchPages,shown};
  if (!picked.length && old?.items?.length) {
    return {state:nextState,
      output:{...old,status:'stale',attemptedAt:output.sampledAt,coverage}};
  }
  return {state:nextState,output};
}

async function main() {
  const { values } = parseArgs({ options:{ catalog:{type:'string', default:'index.html'}, state:{type:'string', default:'data/radar-state.json'},
    output:{type:'string', default:'data/radar.json'}, 'verify-published':{type:'string'} } });
  const publicUrl = process.env.RADAR_PUBLIC_URL;
  const snapshotToVerify = values['verify-published'];
  if (snapshotToVerify !== undefined) {
    if (!publicUrl || !snapshotToVerify) throw new Error('No Pages URL or snapshot to verify');
    for (let tries = 0; tries < 8; tries++) {
      if ((await readLiveSnapshot(publicUrl))?.snapshotId === snapshotToVerify) {
        const state = await readJson(values.state,{});
        if (state.ops?.schema === 2) {
          const ops = observePublication(state.ops,snapshotToVerify,Date.now());
          if (JSON.stringify(state.ops) !== JSON.stringify(ops)) await atomicJson(values.state,{...state,ops});
        }
        console.log('Pages confirmed snapshot ' + snapshotToVerify);
        return;
      }
      if (tries < 7) await pause(5000);
    }
    throw new Error('Pages still does not serve snapshot ' + snapshotToVerify);
  }
  const event = process.env.GITHUB_EVENT_NAME || 'manual';
  if (event === 'push') {
    const saved = await readJson(values.output,null);
    await workflowOutput(saved?.snapshotId || '',true);
    console.log('Using saved radar data for site release.');
    return;
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is required for a scheduled run');
  const [catalog,state,old] = await Promise.all([readCatalog(values.catalog),readJson(values.state,{}),readJson(values.output,null)]);
  const live = await readLiveSnapshot(publicUrl);
  const now=Date.now(), schedule=process.env.RADAR_SCHEDULE || '';
  const currentOps = observePublication(state.ops?.schema === 2 ? state.ops : {schema:2},live?.snapshotId,now);
  const replay = event === 'workflow_dispatch' && process.env.RADAR_REPLAY_SNAPSHOT;
  const original = scheduledAttempt({ now, event, schedule, createdAt:Date.parse(process.env.RADAR_RUN_CREATED_AT || ''),
    externalSlot:process.env.RADAR_EXTERNAL_SLOT });
  if (event === 'workflow_dispatch' && process.env.RADAR_EXTERNAL_SLOT && (!original || replay)) throw new Error('Invalid independent scheduler slot');
  const attempt = event === 'schedule' ? scheduleForStart(original,now,old,currentOps,live) : original;
  if (attempt?.delayedFrom !== undefined) console.log('Delayed schedule. Checking current slot ' + new Date(attempt.slot).toISOString());
  const action = replay ? replayAction(replay,now,old,currentOps,live) : fallbackAction(attempt,now,old,currentOps,live);
  if (action !== 'sample') {
    const nextId = action === 'publish' ? old.snapshotId : '';
    if (action === 'publish') console.log('Republishing saved snapshot ' + nextId);
    else if (action === 'expired') console.warn('::warning::Original sampling slot expired before the task started.');
    else if (action === 'skip') console.log('Pages already serves this automatic slot.');
    else console.warn('::warning::Skipped snapshot replay: ' + action);
    if (JSON.stringify(state.ops) !== JSON.stringify(currentOps)) await atomicJson(values.state,{...state,ops:currentOps});
    await workflowOutput(nextId);
    return;
  }
  const result = await collectRadar({ token,catalog,state,old,now });
  const output = result.output;
  const snapshotId = [process.env.GITHUB_RUN_ID || 'local', process.env.GITHUB_RUN_ATTEMPT || '1', now].join('-');
  const fresh = output.status !== 'stale' && output.items.length > 0;
  const ops = recordAttempt(currentOps,{now,attempt,runId:process.env.GITHUB_RUN_ID,status:fresh ? output.status : 'stale',
    sampled:output.coverage.repositoriesSampled,retryPending:output.coverage.retryPending,
    recovered:output.coverage.metadataRecovered + output.coverage.recoveredChecks,snapshotId,hadPublishedData:fresh});
  result.state.ops=ops;
  await atomicJson(values.state,result.state);
  if (!fresh) {
    await workflowOutput('');
    console.warn('::warning::No fresh snapshot. Saved retry state and kept the existing published data.');
    console.log(JSON.stringify({status:'stale',sampledAt:old?.sampledAt || null,...output.coverage}));
    return;
  }
  output.snapshotId=snapshotId;
  output.attemptedAt=new Date(now).toISOString();
  output.automaticSlot=automaticSlotFor(ops,snapshotId,{fresh,attempt,now});
  output.nextDueAt=nextDueAt(now);
  output.coverage.lastFullVerifiedAt=ops.lastFullVerifiedAt ? new Date(ops.lastFullVerifiedAt).toISOString():null;
  output.coverage.scheduledAcceptance=acceptanceFor(ops,now);
  const previousGaps = old?.coverage?.scheduledAcceptance?.missing || [];
  for (const gap of output.coverage.scheduledAcceptance.missing) {
    if (!previousGaps.some(oldGap=>oldGap.slot === gap.slot)) {
      console.warn('::warning title=采集时段缺口::' + gap.slot + ' UTC ' + gap.reason);
    }
  }
  await atomicJson(values.output,output);
  await workflowOutput(snapshotId);
  console.log(JSON.stringify({ status:output.status, cards:output.items.length, sampledAt:output.sampledAt, ...output.coverage }));
}

async function readLiveSnapshot(publicUrl) {
  if (!publicUrl) return null;
  try {
    const url = new URL(publicUrl);
    url.searchParams.set('check',Date.now());
    const response = await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4500)});
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data.snapshotId === 'string' ? {snapshotId:data.snapshotId, sampledAt:Date.parse(data.sampledAt || '')} : null;
  } catch { return null; }
}

async function workflowOutput(snapshotId, publish = Boolean(snapshotId)) {
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT,
    'publish=' + publish + '\nsnapshot_id=' + snapshotId + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error=>{ console.error(error.message); process.exitCode = 1; });
}
