import {appendFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import vm from 'node:vm';
import { readCatalog } from './read-catalog.mjs';

const site = new URL('../site/', import.meta.url);
const file = new URL('skill-card-copy.js', site);
const html = readFileSync(new URL('index.html', site), 'utf8');
const notesMatch = html.match(/<script id="priority-skill-notes" type="application\/json">([\s\S]*?)<\/script>/);
const notes = notesMatch ? JSON.parse(notesMatch[1]) : {};
const catalog = readCatalog(new URL('catalog-data.js', site)).skills.map(skill=>({...skill,skillNotes:notes[skill.id]}));
const byId = new Map(catalog.map(skill=>[skill.id,skill]));
const radar = JSON.parse(readFileSync(new URL('data/radar.json', site), 'utf8'));
const source = readFileSync(file, 'utf8');
const block = /(\/\/ BEGIN ENRICHED SKILL CARDS\n)[\s\S]*?(\n\/\/ END ENRICHED SKILL CARDS)/;
if (!block.test(source)) throw new Error('Enriched data block is missing');
const {enrichedSkillCards, isSpecificSkillPrompt, inferSkillProfile, skillTagLabels, skillRoles} = vm.runInNewContext(source + '\n({enrichedSkillCards, isSpecificSkillPrompt, inferSkillProfile, skillTagLabels, skillRoles});');

// Radar entries are keyed by the same IDs the application puts on cards.
const allowed = new Set(catalog.map(skill=>skill.id));
function collectIds(value) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.id === 'string' && value.id.startsWith('gh-radar-')) { allowed.add(value.id); byId.set(value.id,value); }
  for (const child of Object.values(value)) collectIds(child);
}
collectIds(radar);

const fields = {title:12, input:15, output:15, prompt:125};
function validate(id, entry) {
  if (typeof id !== 'string' || !id || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('Each row needs a Skill id and a copy object');
  }
  const row = Object.fromEntries(Object.entries(fields).map(([key,max]) => {
    if (key === "prompt" && entry.prompt === null) return [key,null];
    const value = typeof entry[key] === 'string' ? entry[key].trim() : '';
    if (!value || [...value].length > max || /[\r\n]/.test(value)) throw new Error(id + ' has an invalid ' + key);
    return [key,value];
  }));
  const validPrompt = row.prompt === null || ([...row.prompt].length >= 12 &&
    isSpecificSkillPrompt(row.prompt) && !/^发给\s*AI\b/i.test(row.prompt));
  if ([...row.title].length < 8 || !/\p{Script=Han}/u.test(row.title) || !validPrompt) {
    throw new Error(id + ' needs a Chinese title and a concrete unlabelled or explicitly null prompt');
  }
  if ([row.input,row.output].some(value=>/^(?:输入|输出|产出)?(?:待核实|待补充|未知)$/.test(value))) {
    throw new Error(id + ' needs supported materials and a result');
  }
  for (const key of ['inputTags','outputTags']) {
    if (entry[key] !== undefined && (!Array.isArray(entry[key]) || !entry[key].length ||
      !entry[key].every(tag=>Object.hasOwn(skillTagLabels,tag)))) throw new Error(id+' has invalid '+key);
  }
  if (entry.role !== undefined && !skillRoles.includes(entry.role)) throw new Error(id+' has an invalid role');
  const profile = inferSkillProfile(byId.get(id) || {}, {...row,inputTags:entry.inputTags,outputTags:entry.outputTags,role:entry.role});
  return {...row,inputTags:profile.inputTags,outputTags:profile.outputTags,role:profile.role};
}

const [command, input, flag] = process.argv.slice(2);
function prepareRadar() {
  // Only execute the local client code. Untrusted repository text is data, never code.
  const {suggestCopy,allowedText} = vm.runInNewContext(readFileSync(new URL('live-github.js',site),'utf8') + '\nScoutLiveGithub;');
  // A release can reuse an older sample. Apply the same eligibility check
  // as the live client without rewriting measurements or discovery times.
  const visible = radar.items.filter(row=>allowedText(row.name,row.entryPath,row.titleZh,row.summaryClean));
  if (visible.length !== radar.items.length) {
    if (!visible.length) throw Error('本轮没有可核对的公开卡片，暂停发布。');
    if (radar.coverage) {
      const t=Date.parse(radar.sampledAt);
      radar.coverage.visibleFirstDiscoveries7d=visible.filter(row=>{
        const found=Date.parse(row.firstDiscoveredAt);
        return found<=t && found>t-7*86400000;
      }).length;
    }
    radar.items=visible;
  }
  const counts = {authored:0,scenario:0,fields:0,trial:0,missing:0};
  for (const row of radar.items) {
    const authored = enrichedSkillCards[row.id];
    const copy = authored?.prompt ? {...authored,method:'authored'} : suggestCopy(row);
    if (!copy || !isSpecificSkillPrompt(copy.prompt)) { counts.missing++; continue; }
    row.titleZh=copy.title;
    row.usageTip=copy.prompt;
    row.copyMethod=copy.method;
    row.cardInput=copy.input;
    row.cardOutput=copy.output;
    counts[copy.method]++;
  }
  // An out-of-cycle recheck can finish before the next half-hour sample.
  // Report its queue separately, preserving the original sample, status and timestamps.
  const stateFile = new URL('../data/radar-state.json',site);
  if (radar.status === 'partial' && radar.coverage?.retryPending && existsSync(stateFile)) {
    const state = JSON.parse(readFileSync(stateFile,'utf8'));
    const repos = Object.values(state.repositories || {});
    const pending = repos.filter(r=>r.checkpoint?.attempt>0).length + Object.keys(state.metadataRetry || {}).length;
    const checked = repos.filter(r=>r.checked>Date.parse(radar.sampledAt) && r.checked===r.lastCheckedAttempt && !r.checkpoint?.attempt);
    if (checked.length >= radar.coverage.retryPending && pending === 0) {
      radar.coverage.retryUpdate = {pending,checkedAt:new Date(Math.max(...checked.map(r=>r.checked))).toISOString()};
    }
  }
  console.log('Radar copy',JSON.stringify(counts));
  writeFileSync(new URL('data/radar.json',site),JSON.stringify(radar)+'\n');
}
if (!command || command === '--report') {
  const missing = catalog.filter(skill=>!Object.hasOwn(enrichedSkillCards,skill.id));
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(missing.map(({id,name,sourceUrl,titleZh,summaryClean,usageTip})=>
      ({id,name,sourceUrl,titleZh,summaryClean,usageTip})), null, 2));
  } else console.log(`${catalog.length-missing.length}/${catalog.length} catalog Skill cards have reviewed copy.`);
} else if (command === '--publish-radar') {
  prepareRadar();
} else if (command === '--radar') {
  // Check the sampled file IDs before publication, even when the main catalog has a similar name.
  // Never send external titles or file content to the Actions log as workflow commands.
  const missing = radar.items.filter(skill => !skill.cardInput || !skill.cardOutput ||
    !isSpecificSkillPrompt(skill.usageTip) || !skill.titleZh || skill.copyMethod === 'trial');
  const auto = radar.items.filter(item=>['fields','scenario'].includes(item.copyMethod)).length;
  const total = radar.items.length;
  const ids = missing.map(s=>s.id).filter(id=>/^gh-radar-[a-f0-9]+$/.test(id));
  const status = '榜单具体用法 ' + (total-missing.length) + '/' + total + '，含自动示例 ' + auto + ' 项';
  console.log(status);
  const detail = missing.length ? '待核对 ' + missing.length + ' 项 ' + ids.join(' ') : '';
  if (detail) console.log(process.env.GITHUB_ACTIONS ? '::warning title=新卡片待补说明::' + detail : detail);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- ' + status + '\n' + (detail ? '- ' + detail + '\n' : ''));
  }
} else if (command === '--infer') {
  console.log(JSON.stringify(catalog.map(skill=>({id:skill.id,...inferSkillProfile(skill,enrichedSkillCards[skill.id])})),null,2));
} else if (command === '--tag') {
  writeEntries(Object.entries(enrichedSkillCards).map(([id,row])=>[id,validate(id,row)]));
} else if (command === '--check') {
  for (const [id,entry] of Object.entries(enrichedSkillCards)) validate(id,entry);
  console.log(`${Object.keys(enrichedSkillCards).length} enriched rows passed validation.`);
} else if (command === '--import' && input) {
  const rows = JSON.parse(readFileSync(resolve(input), 'utf8'));
  if (!Array.isArray(rows)) throw new Error('Import expects an array of {id,title,input,output,prompt}');
  const merged = new Map(Object.entries(enrichedSkillCards));
  const seen = new Set();
  for (const row of rows) {
    const {id} = row;
    if (seen.has(id)) throw new Error('Duplicate input id ' + id);
    seen.add(id);
    if (!allowed.has(id) && !merged.has(id)) throw new Error('Unknown Skill ' + id);
    if (merged.has(id) && flag !== '--replace') continue;
    merged.set(id,validate(id,row));
  }
  writeEntries([...merged]);
} else {
  throw new Error('Usage: node scripts/enrich-card-copy.mjs --report [--json] | --publish-radar | --radar | --check | --infer | --tag | --import copy.json [--replace]');
}


function writeEntries(entries) {
  const body = entries.sort(([a],[b])=>a.localeCompare(b)).map(([id,row])=>'  '+JSON.stringify(id)+': '+JSON.stringify(row)).join(',\n');
  writeFileSync(file, source.replace(block,(_,before,after)=>before+'const enrichedSkillCards = {\n'+body+'\n};'+after));
  console.log(`${entries.length} rows saved.`);
}
