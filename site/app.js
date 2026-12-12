const STORAGE_KEY = 'skill-scout.workbench.v3';
const THEME_KEY = 'skill-scout.theme';
const FIRST_PAGE_SIZE = 24;
const LOAD_MORE_SIZE = 60;
const RAW_DATA = globalThis.ScoutCatalog;
if (!Array.isArray(RAW_DATA?.skills) || !globalThis.ScoutSearch) {
  document.getElementById('scout-loading').textContent = '技能目录暂时未能加载，请刷新页面重试。';
  throw new Error('Skill Scout startup resources are unavailable');
}
const PRIORITY_SKILL_NOTES = JSON.parse(document.getElementById('priority-skill-notes').textContent);
for (const skill of RAW_DATA.skills) {
  const note = PRIORITY_SKILL_NOTES[skill.id];
  if (!note) continue;
  skill.skillNotes = note;
  if (!skill.summaryClean?.trim() || skill.summaryClean.includes('用途待核实')) {
    skill.summaryClean = note.purpose;
    if (skill.titleZh === '用途待核实') skill.titleZh = note.purpose.replace(/。$/, '');
  }
}
const SUBCATEGORIES = RAW_DATA.subcategories || {};
const PLAYBOOKS = RAW_DATA.playbooks || [];
const DISCOVERY_PURPOSES = buildDiscoveryPurposes(PLAYBOOKS);
const OVERLAPS = RAW_DATA.overlapGroups || [];
const RESOURCES = RAW_DATA.resources || [];
const OVERLAP_MAP = new Map(OVERLAPS.map(o => [o.id, o]));
const OVERLAP_BY_SKILL = new Map(OVERLAPS.flatMap(group => group.memberIds.map(id => [id, group.id])));
const COL_COLORS = ['#4338CA', '#0D9488', '#D97706', '#7C3AED', '#E11D48', '#0284C7'];

const ICONS = {
  compass: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  radar: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>',
  target: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>',
  layers: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/></svg>',
  palette: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.12-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.56-2.5 5.56-5.55C21.97 6.01 17.46 2 12 2Z"/></svg>',
  bookmark: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>',
  bookmarkFill: '<svg class="ic" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>',
  grid: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  list: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  refresh: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>'
};

// Only an explicit backup restore can populate a new browser's personal library.
function defaultUserState() {
  return {
    savedIds: [], privateSkills: [], workflows: [], collections: [],
    liveCrawled: [], manualOverrides: {}, notes: {}
  };
}

const RADAR_CACHE = 'skill-scout.radar.cache.v2';
let persistedState = null;
let storageWarning = '';
let protectSavedState = false;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => typeof value === 'string' && value.length > 0 && !Object.hasOwn(Object.prototype, value);
const isIdList = v => Array.isArray(v) && v.every(isId);
function validateBackup(data) {
  const records = (rows, check) => Array.isArray(rows) && rows.every(check) &&
    new Set(rows.map(row => row.id)).size === rows.length;
  const validSkill = s => isRecord(s) && isId(s.id) && typeof s.name === 'string' &&
    (s.variants == null || (Array.isArray(s.variants) && s.variants.every(isRecord))) &&
    (s.tags == null || (Array.isArray(s.tags) && s.tags.every(v => typeof v === 'string'))) &&
    (s.scenarios == null || isIdList(s.scenarios));
  const validCollection = c => isRecord(c) && isId(c.id) && typeof c.name === 'string' &&
    Array.isArray(c.items) && c.items.every(i => isRecord(i) && isId(i.id) && ['catalog','private'].includes(i.kind));
  const isMap = (object,check) => isRecord(object) && Object.entries(object).every(([k,val]) => isId(k) && check(val));
  if (!isRecord(data) || !isIdList(data.savedIds) || !records(data.privateSkills,validSkill) ||
    !records(data.liveCrawled ?? [],validSkill) || !records(data.collections,validCollection) ||
    !isMap(data.notes ?? {},v=>typeof v === 'string') ||
    !isMap(data.manualOverrides ?? {}, v=>isRecord(v) && typeof v.category === 'string' && typeof v.subcategory === 'string')) {
    throw Error('invalid backup');
  }
  const catalogIds = new Set(RAW_DATA.skills.map(s=>s.id));
  // A fresh radar row may overlay its own public catalog ID.
  for (const live of data.liveCrawled || []) catalogIds.add(live.id);
  if (data.privateSkills.some(s=>catalogIds.has(s.id))) throw Error('duplicate skill id');
  return {
    savedIds:[...new Set(data.savedIds)], privateSkills:data.privateSkills, liveCrawled:data.liveCrawled || [],
    notes:data.notes || {}, manualOverrides:data.manualOverrides || {},
    workflows:globalThis.ScoutWorkshop ? ScoutWorkshop.validateWorkflows(data.workflows ?? []) :
      (Array.isArray(data.workflows ?? []) ? (data.workflows ?? []) : (()=>{ throw Error('invalid workflows'); })()),
    collections:data.collections.map((c,i)=>({...c,color:/^#[a-f0-9]{6}$/i.test(c.color) ? c.color : COL_COLORS[i % COL_COLORS.length]}))
  };
}
function loadUserState() {
  try {
    persistedState = localStorage.getItem(STORAGE_KEY);
    if (persistedState === null) return defaultUserState();
    const original = JSON.parse(persistedState);
    const migrated = validateBackup(original);
    if (globalThis.ScoutWorkshop && original.workflows?.some(row => !Array.isArray(row?.stages))) {
      try {
        const next = JSON.stringify(migrated);
        if (localStorage.getItem(STORAGE_KEY) === persistedState) {
          localStorage.setItem(STORAGE_KEY,next);
          persistedState = next;
        }
      } catch {
        storageWarning = '工作流已在本页转换，浏览器暂时无法保存';
      }
    }
    return migrated;
  } catch {
    protectSavedState = true;
    storageWarning = '暂时无法读取原存档，已保护原数据。可在个人库导出原始存档';
    return defaultUserState();
  }
}
let userState = loadUserState();
// Keep the public feed outside the personal backup. Retain referenced files even after rotation.
function commitPersonal(edit) {
  const previous = userState;
  const draft = structuredClone(previous);
  if (edit(draft) === false) return false;
  userState = draft;
  if (saveUserState()) return true;
  userState = previous;
  return false;
}

function personalSnapshot(state) {
  const ids = referencedRadarIds(state);
  return {...state,liveCrawled:state.liveCrawled.filter(row=>ids.has(row.id) || row._liveManualAt)};
}
function withRadar(state) {
  const active = radarActiveItems();
  const ids = new Set(active.map(row=>row.id));
  return {...state,liveCrawled:[...active, ...state.liveCrawled.filter(row=>!ids.has(row.id))]};
}

function saveUserState() {
  try {
    const disk = localStorage.getItem(STORAGE_KEY);
    if (protectSavedState || disk !== persistedState) {
      storageWarning = '其他页面已更改资料，当前修改未保存。请重新打开后重试';
      if (protectSavedState) storageWarning = '原存档无法读取，已保护原数据。请先导出备份';
      toast(storageWarning);
      return false;
    }
    const serialized = JSON.stringify(personalSnapshot(userState));
    localStorage.setItem(STORAGE_KEY, serialized);
    persistedState = serialized;
    storageWarning = '';
    return true;
  } catch {
    storageWarning = '浏览器未保存更改，请检查剩余空间或导出备份';
    toast(storageWarning);
    return false;
  }
}

// Rebase a bookmark change on the latest saved library. Never apply a stale workflow
// edit on top of another tab's workflow. A conflicting tab is notified instead.
function changeBookmarks(ids, add) {
  const before = userState;
  const oldDisk = persistedState;
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current !== persistedState && !protectSavedState) {
      const other = current === null ? defaultUserState() : validateBackup(JSON.parse(current));
      userState = withRadar(other);
      persistedState = current;
    }
    const saved = new Set(userState.savedIds);
    for (const id of ids) add ? saved.add(id) : saved.delete(id);
    userState = {...userState,savedIds:[...saved]};
    if (saveUserState()) return true;
  } catch { toast('收藏未保存，请检查浏览器存储后重试'); }
  userState = before;
  persistedState = oldDisk;
  return false;
}

let pendingExternal = false;
window.addEventListener('storage',event=>{
  if ((event.key && event.key !== STORAGE_KEY) || protectSavedState || persistedState === event.newValue) return;
  pendingExternal = true;
  syncPersonal();
});
function syncPersonal() {
  if (!pendingExternal || protectSavedState) return;
  if (ui.view === 'workshop' || ui.inspectorId || document.querySelector('dialog[open]')) return;
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    pendingExternal = false;
    if (current === persistedState) return;
    const next = current === null ? defaultUserState() : validateBackup(JSON.parse(current));
    userState = withRadar(next);
    persistedState = current;
    storageWarning = '';
    render();
  } catch { toast('其他页面有修改，暂时无法同步，请刷新后重试'); }
}
window.addEventListener('focus',syncPersonal);
document.addEventListener('close',()=>queueMicrotask(syncPersonal),true);

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY,next); } catch { toast('主题仅在当前页面生效'); return; }
  // The switch itself shows the next available mode.
}
async function copyGroupText(value,success) {
  try { await navigator.clipboard.writeText(value); toast(success); }
  catch { toast('复制失败，请检查剪贴板权限后重试'); }
}
function downloadJson(value,filename) {
  const url = URL.createObjectURL(new Blob([typeof value === 'string' ? value : JSON.stringify(value,null,2)],{type:'application/json'}));
  const anchor = document.createElement('a');
  anchor.href=url; anchor.download=filename; anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function routeFromHash() {
  const hash = location.hash;
  if (hash === '#workshop') return {view:'workshop'};
  if (hash === '#library') return {view:'library'};
  if (hash === '#analytics') return {view:'analytics'};
  if (hash.startsWith('#suite/')) {
    try {
      const suiteFocus = decodeURIComponent(hash.slice(7));
      if (Object.hasOwn(RAW_DATA.suites, suiteFocus)) return {view:'suites', suiteFocus};
    } catch { /* Treat an invalid address as the discovery page. */ }
  }
  const radarTab = {'#radar':'top', '#explore-top':'top', '#explore-fresh':'fresh', '#explore-niche':'niche', '#explore-rising':'rising'}[hash] || 'all';
  return {view:'explore', radarTab};
}

const ui = {
  view: 'explore',
  discoveryScope: 'auto',
  discoveryFiltersOpen: false,
  foldSuites: true,
  suiteBack: 'workshop',
  industry: '',
  purpose: '',
  step: '',
  radarTab: 'all',
  radarNiche: false,
  radarManualOpen: false,
  searchFromRanking: '',
  libTab: 'all',           // all | saved | private
  layout: 'grid',
  sort: 'recommend',
  category: '',
  subcategory: '',
  suiteFocus: '',
  query: '',
  searchDirection: '',
  trust: '',
  eco: '',
  pageLimit: FIRST_PAGE_SIZE,
  batchMode: false,
  selectedIds: new Set(),
  inspectorId: null,
  crawling: false,
  ...routeFromHash()
};

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safeWebUrl(value) {
  try { const url = new URL(value); return ['https:','http:'].includes(url.protocol) && !url.username && !url.password; }
  catch { return false; }
}
const STAR_CACHE_KEY = 'skill-scout.gh.stars.cache';
const githubLiveClient = globalThis.ScoutLiveGithub?.create();
const STAR_TTL = 90 * 60 * 1000;
const RADAR_STALE_MS = STAR_TTL;
const UTC_DAY_MS = 24 * 60 * 60 * 1000;
let starCache = {};
try {
  const cached = JSON.parse(localStorage.getItem(STAR_CACHE_KEY) || localStorage.getItem('skill-scout.gh.stars.v2') || '{}');
  if (cached && typeof cached === 'object' && !Array.isArray(cached)) starCache = cached;
} catch {}
let starTimer, starInFlight = false, starRetryAfter = 0;
const starAttemptedAt = new Map();
const githubEntries = new Map();

function githubEntry(url) {
  if (typeof url !== 'string') return null;
  if (githubEntries.has(url)) return githubEntries.get(url);
  const result = readGithubEntry(url);
  if (githubEntries.size < 5000) githubEntries.set(url, result);
  return result;
}

function readGithubEntry(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.username || u.password) return null;
    const [owner, rawRepo, mode, ref, ...parts] = u.pathname.split('/').filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/i, '');
    if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(owner || '') || !/^[a-z\d_.-]{1,100}$/i.test(repo || '')) return null;
    return { repo: (owner + '/' + repo).toLowerCase(), path: mode === 'blob' && ref ? decodeURIComponent(parts.join('/')) : '' };
  } catch { return null; }
}

function usableSample(at) {
  const n = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(n) && n < Date.now() + 300000 ? n : 0;
}

function localDate(at) {
  return usableSample(at) ? new Date(at).toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit'}) : '';
}

function starRecord(s, repo) {
  const cached = repo && starCache[repo];
  const fromCard = s._starSampledAt;
  if (Number.isSafeInteger(cached?.count) && cached.count >= 0 && usableSample(cached.at) && usableSample(cached.at) >= usableSample(fromCard)) {
    return cached;
  }
  return Number.isSafeInteger(s.stars) && s.stars >= 0 ? {count:s.stars, at:fromCard || ''} : null;
}

function getEffectiveStars(s) {
  const repo = githubEntry(s.sourceUrl)?.repo;
  return repo ? starRecord(s, repo)?.count ?? null : null;
}

function fmtGhStars(n) {
  if (typeof n !== 'number') return '';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return n.toLocaleString('en-US');
}

function renderGhStarPill(s) {
  const repo = githubEntry(s.sourceUrl)?.repo;
  if (!repo) return '';
  const record = starRecord(s, repo);
  // Private uploads must not opt into automatic GitHub lookups.
  if (s._private && !record) return '';
  const n = record?.count;
  const detail = record ? `GitHub Stars: ${n.toLocaleString('en-US')} · 整个仓库累计${record.at ? ' · ' + localDate(record.at) : ''}` : 'GitHub 星数待读取';
  const icon = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.75.75 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>';
  return `<span class="gh-star-pill${!record ? ' muted' : n >= 1000 ? ' high' : ''}" ${s._private ? '' : `data-gh-repo="${esc(repo)}"`} data-gh-value="${Number.isSafeInteger(s.stars) ? s.stars : ''}" data-gh-sampled="${esc(s._starSampledAt || '')}" title="${esc(detail)}">${icon}<span>${record ? fmtGhStars(n) : '—'}</span></span>`;
}

let radarRead, radarReadCache, radarSnapshot, radarReadAt = 0, radarPollAt = 0, automaticRadarTimer;
const radarUrl = location.protocol === 'file:' ? 'https://hans576.github.io/shiji-skill-scout-pages/data/radar.json' : './data/radar.json';
const canReadRadar = ['https:','file:'].includes(location.protocol) || ['localhost','127.0.0.1'].includes(location.hostname);
const radarIsDue = () => ui.view === 'explore' && !document.hidden && Date.now() - radarPollAt >= 5 * 60 * 1000;

function scheduleRadarRefresh() {
  clearTimeout(automaticRadarTimer);
  if (!canReadRadar || !radarIsDue()) return;
  automaticRadarTimer = setTimeout(() => {
    if (radarIsDue()) fetchLiveGithubRadar(true);
  }, 0);
}

// Pages caches and transient connection failures are independent of the sampler.
async function readLatestRadar(url,previous) {
  const fetchWithDeadline = async source => {
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),8000);
    try {
      const result = await fetch(source,{cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
      if (!result.ok) throw new Error('榜单读取失败');
      const data = await result.json();
      const time = usableSample(data?.sampledAt);
      if (!time || !Array.isArray(data?.items) || !data.items.length || !data.items.some(item=>
          item && typeof item.sourceUrl==='string' && /^https:\/\/github\.com\//i.test(item.sourceUrl) &&
          /SKILL\.md$/i.test(item.sourceUrl) && Number.isSafeInteger(item.stars))) throw new Error('榜单不完整');
      return data;
    } finally { clearTimeout(timer); }
  };
  const pages = await fetchWithDeadline(url).catch(()=>null);
  const sampled = usableSample(pages?.sampledAt);
  // A cached Pages response may lag behind a successful half-hourly run.
  // Check the saved copy after one missed cycle plus a 15 min grace period.
  if (pages && pages.status !== 'stale' && Date.now()-sampled < Math.min(RADAR_STALE_MS,45*60*1000) &&
      sampled >= usableSample(previous?.sampledAt)) return pages;
  const mirror = await fetchWithDeadline('https://raw.githubusercontent.com/Hans576/shiji-skill-scout-pages/main/site/data/radar.json').catch(()=>null);
  if (mirror && (!pages || usableSample(mirror.sampledAt)>sampled)) return mirror;
  if (pages) return pages;
  throw new Error('暂时没能读取云端榜单');
}

async function readRadarSnapshot({refresh = false} = {}) {
  if (radarRead) return radarRead;
  if (!refresh && radarReadCache && Date.now() - radarReadAt < 5 * 60 * 1000) return radarReadCache;
  radarRead = (async () => {
    const data = await readLatestRadar(radarUrl,radarSnapshot);
    if (radarSnapshot && usableSample(data.sampledAt)<usableSample(radarSnapshot.sampledAt)) {
      throw new Error('榜单仍在同步');
    }
    rememberStars(Object.entries(data.stars || {}).map(([repo,count])=>[repo,count,data.starTimes?.[repo] || data.sampledAt]));
    radarReadCache = data;
    radarReadAt = Date.now();
    return data;
  })();
  updateRadarClock();
  try { return await radarRead; } finally { radarRead = null; }
}

function scheduleStars() {
  clearTimeout(starTimer);
  starTimer = setTimeout(hydrateVisibleStars, 300);
}

function rememberStars(samples) {
  let changed = false;
  for (const [repo,count,at] of samples) {
    if (!/^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i.test(repo) ||
        !Number.isSafeInteger(count) || count < 0 || !usableSample(at) ||
        usableSample(at) <= usableSample(starCache[repo]?.at)) continue;
    starCache[repo] = {count,at};
    changed = true;
  }
  if (changed) {
    starCache = Object.fromEntries(Object.entries(starCache).sort((a,b)=>usableSample(b[1].at)-usableSample(a[1].at)).slice(0,900));
    try { localStorage.setItem(STAR_CACHE_KEY, JSON.stringify(starCache)); } catch {}
  }
  return changed;
}

async function hydrateVisibleStars() {
  if (starInFlight || githubCollecting || githubPickerRequests || document.hidden || Date.now() < starRetryAfter) return;
  const missing = new Set();
  const now = Date.now();
  for (const el of document.querySelectorAll('[data-gh-repo]')) {
    const bounds = el.getBoundingClientRect();
    if (!bounds.width || !bounds.height || bounds.bottom < 0 || bounds.top > innerHeight + 80) continue;
    const repo = el.dataset.ghRepo;
    if (el.dataset.ghValue !== '') continue;
    const known = starCache[repo];
    if (known) {
      el.outerHTML = renderGhStarPill({sourceUrl:'https://github.com/' + repo, stars:known.count, _starSampledAt:known.at});
      continue;
    }
    if (now - (starAttemptedAt.get(repo) || 0) < 10 * 60 * 1000) continue;
    missing.add(repo);
    if (missing.size >= 3) break;
  }
  if (!missing.size) return;
  for (const repo of missing) starAttemptedAt.set(repo, now);
  starInFlight = true;
  try {
    await readRadarSnapshot().catch(() => null);
    for (const repo of missing) {
      if (githubCollecting || githubPickerRequests || document.hidden) break;
      if (starCache[repo] || !githubLiveClient) continue;
      try {
        const count = await githubLiveClient.readStars(repo);
        rememberStars([[repo,count,new Date().toISOString()]]);
      } catch (error) {
        if (error?.limited) {
          starRetryAfter = Math.max(Date.now() + 60 * 1000, Number(error.retryAt || githubLiveClient.retryAt()) || 0);
          break;
        }
      }
    }
    for (const el of document.querySelectorAll('[data-gh-repo]')) {
      const repo = el.dataset.ghRepo;
      const record = starCache[repo];
      if (!missing.has(repo) || !record || usableSample(record.at) <= usableSample(el.dataset.ghSampled)) continue;
      el.outerHTML = renderGhStarPill({sourceUrl:'https://github.com/' + repo, stars:record.count, _starSampledAt:record.at});
    }
  } finally {
    starInFlight = false;
  }
}

const fmtStars = n => (typeof n === 'number' && n > 0) ? (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n)) : '';
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = storageWarning && msg !== storageWarning ? msg + ' · ' + storageWarning : msg; el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function predictSkillMeta(name, desc, url = '') {
  const nk = (name || '').toLowerCase();
  // Owner names, revision hashes and links are not signals of the task.
  const clean = value => value.toLowerCase().replace(/https?:\/\/\S+|\b[0-9a-f]{7,64}\b/gi,' ').replace(/_/g,'-');
  const txt = clean(nk + ' ' + (desc || ''));
  let suiteId = null, suiteName = null, eco = '通用独立';
  if (/^lark-|feishu|飞书/.test(txt)) { suiteId = 'lark'; suiteName = '飞书办公套件'; eco = '飞书'; }
  else if (/^dbs(?:-|$)/.test(nk)) { suiteId = 'dbs'; suiteName = 'DBS 商业诊断套件'; eco = 'DBS'; }
  else if (/gstack/.test(txt)) { suiteId = 'gstack'; suiteName = 'gstack 研发流程套件'; eco = 'gstack'; }
  else if (/vercel/.test(txt)) { suiteId = 'vercel'; suiteName = 'Vercel 全栈云套件'; eco = 'Vercel'; }
  else if (/gsap/.test(txt)) { suiteId = 'gsap'; suiteName = 'GSAP 前端动效套件'; eco = 'GSAP'; }
  else if (/figma/.test(txt)) { suiteId = 'figma'; suiteName = 'Figma 设计协作套件'; eco = 'Figma'; }
  else if (/obsidian/.test(txt)) { suiteId = 'obsidian'; suiteName = 'Obsidian 知识库套件'; eco = 'Obsidian'; }
  else if (/remotion/.test(txt)) { suiteId = 'remotion'; suiteName = 'Remotion 视频工程套件'; eco = 'Remotion'; }
  else if (/github\.com/.test(url)) eco = 'GitHub 采集';
  else eco = '个人收录';

  const rules = [
    ['AI漫剧与短视频','音频制作与音乐生成',/^audio-to-midi$/],
    ['游戏与3D创作','Unity / Godot / 多引擎',/^godot-headless\b/],
    ['游戏与3D创作','Unreal Engine (UE5)',/^ue-async-threading$/],
    ['自媒体图文与写作','文章配图、插画与封面',/^gpt-image-(?:2-)?skill$/],
    ['产品、商业与增长','竞品调研、SEO与营销',/^muse-xkit$/],
    ['产品、商业与增长','电商选品、店铺与定价',/^1688-api$/],
    ['网站与代码开发','后端架构、API与MCP',/^architect\b.*(?:system|architecture)/],
    ['AI漫剧与短视频','视频转录与内容提取',/^wechat-article-video-download$/],
    ['游戏与3D创作','网页 2D/3D 游戏开发',/^threejs-aaa-graphics-builder$/],
    ['AI自动化与助手','Agent配置、连接与运行',/^hylo-setup$/],
    ['行业与专业应用','医学文献与健康研究',/^clinical-evidence-reviewer$/],
    ['AI自动化与助手','找技能与封装新Skill',/^skill-optimization$/],
    ['UI与品牌视觉设计','交互动效与页面过渡',/\bux-animation\b/],
    ['网站与代码开发','Git版本管理与协作',/^deerflow-maintainer-orchestrator$/],
    ['游戏与3D创作','Unity / Godot / 多引擎',/\bebitengine\b/],
    ['PPT与办公','文字文档与协同编辑',/\bhwpx\b/],
    ['网站与代码开发','命令行工具与开发环境',/\b(?:mochi\.nvim|neovim)\b/],
    ['产品、商业与增长','产品运营、指标与增长实验',/^platform-picker.*(?:game|游戏)/],
    ['AI自动化与助手','多Agent协作与质检',/agent-architecture-audit|approval-boundaries|orchestrator|多助手分工/],
    ['AI自动化与助手','定时任务与自动流',/^afk$|while you.re away/],
    ['网站与代码开发','前端框架与网页动效',/clone-website|website-clone|网页还原/],
    ['自媒体图文与写作','文章配图、插画与封面',/illustrations?\b|文章配图|正文配图/],
    ['自媒体图文与写作','内容策划与编辑运营',/content-factory|content operations|内容运营/],
    ['行业与专业应用','硬件、电子与工业控制',/global-flasher|fastboot firmware/],
    ['PPT与办公','云盘、文件与媒体整理',/storage-analy[sz]er|disk-usage|磁盘占用|存储分析/],
    ['网站与代码开发','命令行工具与开发环境',/^(?:pynecore-ide|dependency-versions)$/],
    ['AI漫剧与短视频','角色与分镜美术设定',/^novel-art$|美术设定集/],
    ['数据分析与科学研究','网页资料检索与引用',/^anysearch$/],
    ['AI自动化与助手','第三方服务连接与自动化',/^agentready-navigator$/],
    ['AI自动化与助手','任务拆解与项目跟进',/^daily-dashboard$/],
    ['AI自动化与助手','记忆留存与会话交接',/^catch-up$/],
    ['AI自动化与助手','多Agent协作与质检',/^adk-expert$/],
    ['AI自动化与助手','Agent配置、连接与运行',/^cli-anything-ccswitch$|coding tool configurations/],
    ['网站与代码开发','程序语言与代码重构',/^deslop-shared-libs$|shared-code extractions/],
    ['产品、商业与增长','需求洞察与PRD文档',/^interview-me$/],
    ['行业与专业应用','财务、市场与投资研究',/^evm$/],
    ['UI与品牌视觉设计','组件库与设计系统',/^contact-widget$|floating chat widget/],
    ['数据分析与科学研究','网页资料检索与引用',/^database-lookup$|public database apis/],
    ['AI漫剧与短视频','口播剪辑与视频动效',/^2d-generalist$|explainer motion graphics/],
    ['PPT与办公','云盘、文件与媒体整理',/^artifact-storage-policy$/],
    ['行业与专业应用','生活服务与旅行信息',/^amap-cli-skill$|高德地图/],
    ['游戏与3D创作','游戏美术与角色动画',/\bpixel[- ]art\b|像素画/],
    ['网站与代码开发','移动端与桌面应用',/android-to-kmp|kotlin multiplatform/],
    ['自媒体图文与写作','长文共创与去AI味润色',/^plain-language-editor$/],
    ['UI与品牌视觉设计','无障碍与界面可用性',/^accessibility-normative-listening$|hearing accessibility/],
    ['游戏与3D创作','游戏玩法与关卡设计',/玩法|关卡|游戏策划|\b(?:game|level)[- ]design\b/],
    ['网站与代码开发','前端框架与网页动效',/\b(?:vite|vue|react|svelte|frontend|tailwind|gsap|nextjs)\b/],
    ['网站与代码开发','程序语言与代码重构',/\b(?:typescript|javascript|ts|refactor|rust|python)\b|代码重构/],
    ['游戏与3D创作', 'Unreal Engine (UE5)', /(\bunreal\b|\bue5\b|虚幻引擎)/],
    ['游戏与3D创作','Unity / Godot / 多引擎',/\bgame[- ]dev(?:elopment)?\b/],
    ['产品、商业与增长','竞品调研、SEO与营销',/last30days|舆情|社媒调研/],
    ['AI自动化与助手','任务拆解与项目跟进',/breakdown-plan|step-by-step construction plan|任务拆解/],
    ['UI与品牌视觉设计','品牌规范与视觉风格',/brand (?:identity|design)|comprehensive design skill|品牌设计/],
    ['网站与代码开发','后端架构、API与MCP',/\b(?:backend|api|mcp|graphql|server)\b/],
    ['网站与代码开发','身份认证、安全与合规',/\bsecurity\b|sec-check|合规/],
    ['网站与代码开发','移动端与桌面应用',/\bmobile-native\b|桌面应用/],
    ['AI自动化与助手','浏览器操作与桌面自动化',/computer-use|form-filling/],
    ['游戏与3D创作', 'Blender 3D与资产管线', /(blender|\b3d\b|shader|建模|材质|fbx|glb)/],
    ['游戏与3D创作', 'Unity / Godot / 多引擎', /(\bunity\b|godot|gamedev|游戏引擎)/],
    ['游戏与3D创作', '网页 2D/3D 游戏开发', /(three\.?js|phaser|webgl|游戏)/],
    ['AI漫剧与短视频', '漫剧剧本与开头钩子', /(漫剧|剧本|分镜|钩子|\bhook\b|screenwriter)/],
    ['AI漫剧与短视频', 'AI视频提示词与生成', /(seedance|sora|kling|runway|视频提示词|即梦)/],
    ['AI漫剧与短视频', '口播剪辑与视频动效', /(remotion|hyperframes|video|剪辑|口播|短片|成片)/],
    ['AI漫剧与短视频', 'AI配音与自动字幕', /(elevenlabs|\b(?:tts|voice)\b|配音|旁白|字幕|音频)/],
    ['自媒体图文与写作', '小红书/爆款标题与文案', /(小红书|抖音|公众号|标题|爆款|文案|copywriting)/],
    ['自媒体图文与写作', '长文共创与去AI味润色', /(humanizer|writing|润色|去ai|长文|写作)/],
    ['自媒体图文与写作', '文章配图、插画与封面', /(illustration|imagegen|插画|配图|生图|封面)/],
    ['PPT与办公', '做PPT与数据图表', /(ppt|slide|chart|图表|幻灯片|演示文稿)/],
    ['PPT与办公', '飞书高效办公套件', /(lark|feishu|飞书)/],
    ['PPT与办公', '知识库与笔记整理', /(obsidian|notion|notebooklm|笔记|知识库)/],
    ['PPT与办公', 'Word/Excel/PDF批处理', /(docx|xlsx|\b(?:pdf|word|excel)\b|表格|文档)/],
    ['UI与品牌视觉设计', 'Figma设计与代码还原', /(figma|设计系统|组件库)/],
    ['UI与品牌视觉设计', '网页/App界面与UX评审', /(\b(?:ui|ux)\b|界面设计|前端设计)/],
    ['产品、商业与增长', '需求洞察与PRD文档', /(prd|brd|mrd|需求|用户故事)/],
    ['产品、商业与增长', '竞品调研、SEO与营销', /(seo|竞品|营销|增长|analytics)/],
    ['产品、商业与增长', '商业模式诊断与决策', /(dbs|商业|诊断|战略|决策)/],
    ['AI工程与模型评测', '模型评测与数据集', /(braintrust|\beval\b|benchmark-model|\brag\b|评测|数据集)/],
    ['AI工程与模型评测', 'AI应用SDK与网关', /(langgraph|ai-sdk|gateway|llm|openai|claude)/],
    ['AI自动化与助手', '找技能与封装新Skill', /(skill-creator|find-skills|技能封装)/],
    ['AI自动化与助手', '定时任务与自动流', /(schedule|cron|automation|定时|自动化)/],
    ['AI自动化与助手', '多Agent协作与质检', /(agent|orchestrat|workflow|工作流|多智能体)/],
    ['网站与代码开发', '调试排错与代码审计', /(debug|\btests?\b|playwright|audit|\bqa\b|\breview\b|调试|测试|审计)/],
    ['网站与代码开发', '云部署、发布与运维', /(deploy|vercel|docker|cicd|cloud|部署|运维)/],
    ['网站与代码开发', '网页抓取与逆向分析', /(scrape|crawl|reverse|爬虫|抓取|逆向)/],
    ['网站与代码开发', '前端框架与网页动效', /(react|next|vue|tailwind|css|gsap|前端|动效)/]
  ];
  for (const text of [clean(nk),txt]) for (const [cat, sub, re] of rules) {
    if (re.test(text)) return { category: cat, subcategory: sub, suiteId, suiteName, ecosystem: eco };
  }
  return { category: '其他用途', subcategory: '', suiteId, suiteName, ecosystem: eco };
}

const publicCards = RAW_DATA.skills.map(skill => ({...skill, _kind:'catalog', _private:false, _note:''}));
// Keep canonical shared fields separate from overrides, uploads and imports.
let publicRadar = [];
function getPublicSkills() {
  return publicCards.concat(publicRadar);
}

function shareableCollection(members) {
  const wanted = new Set(members.filter(s=>!s._private).map(s=>s.id));
  const publicSkills = [];
  for (const {id,name,categoryV2,sourceUrl} of getPublicSkills()) {
    if (wanted.delete(id) && safeWebUrl(sourceUrl)) publicSkills.push({id,name,category:categoryV2,sourceUrl});
  }
  return {app:'skill-scout',collection:'分享分组',exportedAt:new Date().toISOString(),publicSkills};
}

const publicCardIds = new Set(publicCards.map(skill => skill.id));
function allSkills() {
  const pub = publicCards.map(skill => {
    const override = userState.manualOverrides[skill.id], note = userState.notes[skill.id];
    if (!override && !note) return skill;
    return { ...skill, categoryV2:override?.category || skill.categoryV2,
      subcategoryV2:override?.subcategory || skill.subcategoryV2, _manual:Boolean(override), _note:note || '' };
  });
  const live = (userState.liveCrawled || []).map(s => {
    const ov = userState.manualOverrides[s.id];
    return { ...s, categoryV2: ov ? ov.category : s.categoryV2, subcategoryV2: ov ? ov.subcategory : s.subcategoryV2, _manual: Boolean(ov), _kind: 'catalog', _private: false, _note: userState.notes[s.id] || '' };
  });
  const priv = userState.privateSkills.map(s => {
    const ov = userState.manualOverrides[s.id];
    const trustLabel = s.ingestStatus === 'draft' ? '待核实草稿' : s.ingestStatus === 'source-confirmed' ? '个人收录 · 已核对入口' : '我上传的';
    return { ...s, categoryV2: ov ? ov.category : s.categoryV2, subcategoryV2: ov ? ov.subcategory : s.subcategoryV2, trustTier: 'private', trustLabel, trustRank: 5, _manual: Boolean(ov), _kind: 'private', _private: true, _note: userState.notes[s.id] || '' };
  });
  const seen = new Set();
  const merged = [];
  for (const item of [...priv, ...live, ...pub]) {
    if (!seen.has(item.id)) { seen.add(item.id); merged.push(item); }
  }
  return merged;
}

const isSaved = id => userState.savedIds.includes(id);

function getScopedSkills(full) {
  if (ui.view === 'explore') return full.filter(s => !s._private && !s._githubUnverified && safeWebUrl(s.sourceUrl));
  if (ui.view === 'suites') return full.filter(s => s.suiteId === ui.suiteFocus);
  if (ui.view === 'library') {
    if (ui.libTab === 'saved') return full.filter(s => isSaved(s.id));
    if (ui.libTab === 'private') return full.filter(s => s._private);
    return full.filter(s => s._private || isSaved(s.id));
  }
  if (ui.view.startsWith('col:')) {
    const col = userState.collections.find(c => c.id === ui.view.slice(4));
    if (!col) return [];
    const set = new Set(col.items.map(x => x.id));
    return full.filter(s => set.has(s.id));
  }
  return full;
}

function sortSkills(list) {
  const copy = [...list];
  if (ui.sort === 'stars') copy.sort((a, b) => (getEffectiveStars(b) || 0) - (getEffectiveStars(a) || 0) || (b.trustRank - a.trustRank));
  else if (ui.sort === 'variants') copy.sort((a, b) => (b.variantCount || 1) - (a.variantCount || 1) || (b.trustRank - a.trustRank));
  else if (ui.sort === 'name') copy.sort((a, b) => a.name.localeCompare(b.name));
  else copy.sort((a, b) => (b.trustRank - a.trustRank) || ((getEffectiveStars(b) || 0) - (getEffectiveStars(a) || 0)) || a.name.localeCompare(b.name));
  return copy;
}

// ============================================================
// Live GitHub Collector & Quick-Add by Name or URL
// ============================================================
function parseIngestGitHub(input) {
  const value = String(input || '').trim();
  if (!value) return null;
  const shorthand = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value);
  const token = shorthand ? 'https://github.com/' + value :
    value.match(/(?:^|[\s([<（【])((?:https?:\/\/)?(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)\/[^\s<>"'，。；、）】]+)/i)?.[1];
  if (!token) return null;
  try {
    const cleaned = token.replace(/[)\]}.,!?]+$/, '');
    const url = new URL(/^https?:\/\//i.test(cleaned) ? cleaned : 'https://' + cleaned);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (url.username || url.password || url.port || !['github.com', 'raw.githubusercontent.com'].includes(host)) return null;
    const segments = url.pathname.split('/').filter(Boolean).map(p => decodeURIComponent(p));
    const isRaw = host === 'raw.githubusercontent.com';
    if (segments.some((p, i) => p.includes('\\') || (p.includes('/') && i !== (isRaw ? 2 : 3)) ||
        p.split('/').some(part => !part || part === '.' || part === '..'))) return null;
    const [owner, rawRepo, kind, ref, ...tail] = segments;
    if (!owner || !rawRepo || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(rawRepo)) return null;
    const repo = owner + '/' + rawRepo.replace(/\.git$/i,'');
    const path = isRaw ? segments.slice(3).join('/') : tail.join('/');
    if ((isRaw && !path) || (!isRaw && segments.length > 2 &&
        (!['blob', 'tree', 'raw'].includes(kind) || !ref || (!path && kind !== 'tree')))) return null;
    const suffix = isRaw ? ['blob', kind, ...segments.slice(3)] : segments.slice(2);
    const href = 'https://github.com/' + repo + (suffix.length ? '/' + suffix.map(encodeURIComponent).join('/') : '');
    const entry = kind === 'tree' && path ? path.replace(/\/$/,'') + '/SKILL.md' : path;
    return { repo: repo.toLowerCase(), name: rawRepo.replace(/\.git$/i,''), path: entry, ref: isRaw ? kind : ref, href };
  } catch { return null; }
}

function findIngestMatches(catalog, text, target = parseIngestGitHub(text)) {
  const normalized = String(text || '').normalize('NFKC').toLowerCase().trim();
  if (target) {
    const matches = [];
    for (const skill of catalog) {
      if (target.ref) {
        // A moving branch and a pinned revision can name the same file.
        const samePath = [skill,skill.skillNotes,...(Array.isArray(skill.variants) ? skill.variants : [])]
          .some(item => [item?.sourceUrl,item?.fileUrl,item?.sourceSnapshotUrl].some(url=>{
            const ref = parseIngestGitHub(url);
            return ref && ref.repo === target.repo && ref.path === target.path;
          }));
        if (skill.ingestStatus !== 'draft' && samePath) matches.push(skill);
        continue;
      }
      const entries = [skill, ...(Array.isArray(skill.variants) ? skill.variants : [])];
      const sameRepo = entries.some(entry => {
        const sources = [entry.sourceUrl, entry.fileUrl, entry.sourceSnapshotUrl, entry.repo,
          ...(Array.isArray(entry.sourceAliases) ? entry.sourceAliases : [])];
        return sources.some(source => {
          const candidate = parseIngestGitHub(source);
          return candidate?.repo === target.repo;
        });
      });
      if (sameRepo) matches.push(skill);
    }
    return { matches, kind: target.path ? 'entry' : 'repo' };
  }
  const exact = catalog.filter(s => [s.name, s.titleZh, s.id,
    ...(Array.isArray(s.variants) ? s.variants.map(v => v.name) : [])]
    .some(value => typeof value === 'string' && value.normalize('NFKC').toLowerCase().trim() === normalized));
  if (exact.length) return { matches: exact, kind: 'exact' };
  // Literal names embedded in recommendations are stronger evidence than task resemblance.
  const words = text.normalize('NFKC').toLowerCase().match(/[a-z0-9]+(?:[-_.][a-z0-9]+)+/g) || [];
  const names = new Set(words);
  const mentioned = catalog.filter(s => names.has(String(s.name).toLowerCase()));
  if (mentioned.length) return { matches: mentioned, kind: 'mentioned' };
  return { matches: globalThis.ScoutSearch?.rank(catalog, text).slice(0, 5) || [], kind: 'suggested' };
}

function clipIngestText(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function ingestDraft(text, target, verified) {
  const concise = clipIngestText(text, 160);
  const name = clipIngestText(verified?.name, 90) || (target
    ? (target.path.replace(/\/?SKILL\.md$/i, '').split('/').filter(Boolean).at(-1) || target.name)
    : (concise.split(/[，。,.！!；;\n]/,1)[0].slice(0,38) || '个人收录'));
  const verifiedDescription = clipIngestText(verified?.description, 300);
  const description = verifiedDescription || (target ? '待核实用途。可以在个人库补充备注并调整分类。' : concise);
  const meta = predictSkillMeta(name, target ? verifiedDescription : concise, target?.href || '');
  const hasUsageEvidence = verifiedDescription || (!target && concise.length >= 5);
  const category = hasUsageEvidence && RAW_DATA.categories.includes(meta.category) ? meta.category : '待分类';
  const subcategory = SUBCATEGORIES[category]?.includes(meta.subcategory) ? meta.subcategory :
    (SUBCATEGORIES[category]?.[0] || '用途待核实');
  const titleZh = clipIngestText(verified?.titleZh, 45) ||
    (verifiedDescription && /\p{Script=Han}/u.test(verifiedDescription) ? verifiedDescription.split(/[，。；！？]/, 1)[0].slice(0, 40) : name);
  const prompt = normalizeSkillPrompt(clipIngestText(verified?.usageTip, 300));
  return {
    id: 'priv_' + (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2)),
    name, titleZh, summaryClean: description,
    usageTip: isSpecificSkillPrompt(prompt) ? prompt : '',
    sourceUrl: target?.href || null,
    stars: Number.isFinite(verified?.stars) && verified.stars >= 0 ? verified.stars : null,
    categoryV2: category, subcategoryV2: subcategory, suiteId: meta.suiteId, suiteName: meta.suiteName, ecosystem: meta.ecosystem,
    variantCount: 1, variants: [],
    tags: [verified ? '已核对入口' : '收录草稿'], ingestStatus: verified ? 'source-confirmed' : 'draft'
  };
}

function parseIngestFrontmatter(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 2) return null;
  const fields = {};
  for (let i = 1; i < end; i++) {
    const m = /^(name|description):\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    let [, key, value] = m;
    if (/^[>|][+-]?$/.test(value)) {
      const block = [];
      while (i+1 < end && /^\s+\S/.test(lines[i+1])) block.push(lines[++i].trim());
      value = block.join(' ');
    }
    fields[key] = clipIngestText(value.trim().replace(/^(['"])(.*)\1$/, '$2'), key === 'name' ? 90 : 300);
  }
  return fields.name && fields.description ? fields : null;
}

async function lookupIngestSkill(target, signal) {
  const parts = (target.path || 'SKILL.md').split('/');
  if (!/^SKILL\.md$/i.test(parts.at(-1))) return null;
  // GitHub can represent a branch containing slashes without URL-encoding the ref.
  const attempts = target.ref && !target.ref.includes('/') ? Math.min(parts.length, 5) : 1;
  // Read public files directly. Only fall back to the contents API for ambiguous refs or blocked hosts.
  const branch = target.ref || 'HEAD';
  const rawUrl = 'https://raw.githubusercontent.com/' + target.repo + '/' +
    [...branch.split('/'),...parts].map(encodeURIComponent).join('/');
  try {
    const response = await fetch(rawUrl,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
    if (response.ok && Number(response.headers.get('content-length') || 0) <= 132000) {
      const raw = await response.text();
      if (raw.length > 132000) return null;
      const info = globalThis.ScoutLiveGithub?.metadata ? ScoutLiveGithub.metadata(raw,parts.join('/')) : parseIngestFrontmatter(raw);
      const source = parseIngestGitHub(rawUrl);
      return info && source ? {...info,source} : null;
    }
    if (response.status===404 || response.status===429) return null;
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  for (let offset = 0; offset < attempts; offset++) {
    const path = parts.slice(offset).join('/');
    const ref = target.ref && [target.ref, ...parts.slice(0, offset)].join('/');
    const endpoint = new URL('https://api.github.com/repos/' + target.repo + '/contents/' + parts.slice(offset).map(encodeURIComponent).join('/'));
    if (ref) endpoint.searchParams.set('ref', ref);
    const response = await fetch(endpoint.href, { signal, credentials:'omit', headers: { Accept: 'application/vnd.github+json' } });
    if (response.status === 404) continue;
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
    const payload = await response.json();
    if (payload.type !== 'file' || payload.path !== path || payload.encoding !== 'base64' ||
        typeof payload.content !== 'string' || payload.content.length > 176000) return null;
    const canonical = parseIngestGitHub(payload.html_url);
    if (!canonical || canonical.repo !== target.repo || (!ref && canonical.path !== path)) return null;
    const source = ref ? { ...canonical, ref, path } : canonical;
    const raw = new TextDecoder().decode(Uint8Array.from(atob(payload.content), char => char.charCodeAt(0)));
    const metadata = globalThis.ScoutLiveGithub?.metadata ? ScoutLiveGithub.metadata(raw,path) : parseIngestFrontmatter(raw);
    return metadata ? { ...metadata, source } : null;
  }
  return null;
}

function quickIngestInput(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) return toast('请输入 Skill 名称、用途或 GitHub 链接');
  showIngestModal('text', input);
}

function radarEntryKey(skill) {
  const gh = githubEntry(skill.sourceUrl);
  if (!gh) return '';
  const path = radarFilePath(skill,gh) || skill.path;
  return typeof path === 'string' && path ? gh.repo + '/' + path.replace(/^\/+/, '') : '';
}

function radarFilePath(skill, source) {
  const explicit = typeof skill.entryPath === 'string' ? skill.entryPath.replace(/^\/+/, '') : '';
  if (explicit && (!source.path || source.path === explicit || source.path.endsWith('/'+explicit))) return explicit;
  return source.path;
}

function radarActiveItems() {
  return (userState.liveCrawled || []).filter(s => s._radarVisible === true);
}

function fixedSkillSource(url) {
  const source = parseIngestGitHub(url);
  return source && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(source.ref || '') && /(?:^|\/)SKILL\.md$/i.test(source.path) ? source : null;
}

function sameSkillRevision(first, second) {
  const a = fixedSkillSource(first), b = fixedSkillSource(second);
  return a && b && a.repo === b.repo && a.ref.toLowerCase() === b.ref.toLowerCase() && a.path === b.path;
}

function radarMatch(raw, entry) {
  const known = RAW_DATA.skills;
  const path = radarEntryKey(raw);
  const exact = known.find(card => radarEntryKey(card) === path);
  if (exact) return exact;
  const name = raw.name.toLowerCase();
  const alike = known.filter(card => !radarEntryKey(card) && githubEntry(card.sourceUrl)?.repo === entry.repo && card.name.toLowerCase() === name);
  return alike.length === 1 ? alike[0] : null;
}

function utcDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value ? time : null;
}

function checkedDailyHistory(history) {
  if (!history || history.source !== 'github_stargazers_history' || history.completeDays !== 7 ||
      !usableSample(history.checkedAt) || !Array.isArray(history.days) || history.days.length !== 7) return null;
  const start = utcDay(history.fromDate);
  const end = utcDay(history.toDate);
  const today = Math.floor(usableSample(history.checkedAt)/UTC_DAY_MS)*UTC_DAY_MS;
  if (start === null || end === null || end - start !== 6*UTC_DAY_MS || end >= today) return null;
  const days = [...history.days].sort((a,b) => String(a?.date || '').localeCompare(String(b?.date || '')));
  let added = 0;
  for (const [i, day] of days.entries()) {
    if (utcDay(day?.date) !== start + i*UTC_DAY_MS || !Number.isSafeInteger(day.added) || day.added < 0) return null;
    added += day.added;
  }
  if (!Number.isSafeInteger(added) || added !== history.added) return null;
  return {source:history.source, completeDays:7, checkedAt:history.checkedAt, fromDate:history.fromDate,
    toDate:history.toDate, days:days.map(({date,added}) => ({date,added})), added, threshold:Number.isSafeInteger(history.threshold) && history.threshold > 0 ? history.threshold : null,
    aboveThreshold:history.aboveThreshold === true};
}

const SKILL_USAGE_FIELDS = [['purpose','用途'],['input','输入'],['output','产出'],['install','安装'],['dependencies','依赖']];

function skillUsage(card) {
  const attached = card.skillNotes;
  const curated = !card.verifiedAt || sameSkillRevision(attached?.sourceUrl, card.sourceUrl) ? attached : null;
  const values = Object.fromEntries(SKILL_USAGE_FIELDS.map(([key]) => [key,curated?.[key] || card.details?.[key]]));
  const reference = curated?.sourceUrl || card.sourceUrl;
  const fixedSource = fixedSkillSource(reference);
  const complete = Boolean((curated || card.verifiedAt) && fixedSource && fixedSource.repo === githubEntry(card.sourceUrl)?.repo &&
    SKILL_USAGE_FIELDS.every(([key]) => {
      const value = typeof values[key] === 'string' ? values[key].trim() : '';
      return value.length >= 3 && !/^(?:[-–—]+|tbd|n\/?a|unknown|todo|待补充|待核对|待核实|未知|see\s+(?:above|below|readme|docs)|详见原文)[.。!！]?$/.test(value.toLowerCase());
    }));
  const testedNote = PRIORITY_SKILL_NOTES[card.id];
  const smokeTest = complete && sameSkillRevision(reference,testedNote?.sourceUrl) ? testedNote.smokeTest : null;
  return {curated,values,reference,complete,smokeTest};
}

function skillDisplayTitle(skill) {
  const copy = !skill._private && getSkillCardCopy(skill);
  const title = typeof skill.titleZh === 'string' ? skill.titleZh.trim() : '';
  const plain = copy?.title || (/\p{Script=Han}/u.test(title) && !/^(?:原文已定位\s*·|用途待核实$)/.test(title) ? title : '');
  return plain || (skill._private ? '个人新增 Skill' : (skill.categoryV2 && skill.categoryV2 !== '其他用途' ? skill.categoryV2 + ' · 待核实' : '用途待核实'));
}

function catalogSkillPurpose(skill) {
  const purpose = typeof skill.summaryClean === 'string' ? skill.summaryClean.trim() : '';
  if (skill._private) return purpose;
  const copy = getLegacySkillCardCopy(skill);
  const overview = Array.isArray(copy) ? copy[1] : copy?.summary;
  if (overview) return overview;
  return /\p{Script=Han}/u.test(purpose) && !/^(?:用途待核实|已定位 SKILL\.md，详细用途待核实|暂无简介)/.test(purpose) ? purpose : '';
}

function skillDisplayPurpose(skill) {
  const copy = !skill._private && getSkillCardCopy(skill);
  return copy?.input && copy?.output ? `给它 ${copy.input}，产出 ${copy.output}。` : catalogSkillPurpose(skill);
}

function normalizeSkillPrompt(value) {
  let prompt = typeof value === 'string' ? value.trim() : '';
  const prefix = /^发给\s*AI\s*[:：]\s*/i;
  const closingQuote = {'「':'」', '『':'』', '“':'”', '"':'"'};
  while (prefix.test(prompt)) {
    prompt = prompt.replace(prefix, '').trim();
    if (prompt.length > 1 && closingQuote[prompt[0]] === prompt.at(-1)) {
      prompt = prompt.slice(1, -1).trim();
    }
  }
  return prompt;
}

function skillPromptText(skill, forCopy = false) {
  if (skill._githubUnverified) {
    return forCopy ? `请先核实这个项目是否有可用的 SKILL.md，再说明用途、所需材料和交付物。\n${sourceForPrompt(skill)}` : '';
  }
  const copy = !skill._private && getSkillCardCopy(skill);
  const prompts = copy?.prompt === null ? [] : [copy?.prompt, skill.usageTip];
  for (const value of prompts) {
    const prompt = normalizeSkillPrompt(value);
    if (isSpecificSkillPrompt(prompt)) {
      if (!forCopy) return prompt;
      const task = skill.name && !prompt.toLowerCase().includes(skill.name.toLowerCase()) ? `用 ${skill.name}：${prompt}` : prompt;
      const {input,output} = skillCardIO(skill);
      const delivery = input && output ? '我会提供：' + input + '\n请交付：' + output : '';
      return [task,delivery,sourceForPrompt(skill),'若没有对应工具或需要额外授权，请先告诉我。'].filter(Boolean).join('\n');
    }
  }
  if (!forCopy) return '';
  const {input, output} = skillCardIO(skill);
  const source = sourceForPrompt(skill);
  if (!source) return '请先向我索取「' + skill.name + '」的使用说明，确认用途、适用平台和依赖，再与我核对目标。';
  const materials = input && output && !/以原文为准|待核实/.test(input+output)
    ? '我会提供' + input + '，预期得到' + output + '。请先核对原文能否支持这项要求。'
    : '请列出需要的材料和能交付的具体文件或结果，再问我需要哪一种。';
  return '请先核对「' + skill.name + '」的说明。' + materials + '如缺安装、授权或付费条件请先告知。\n' + source;
}

function sourceForPrompt(skill) {
  const reference = skillUsage(skill).reference;
  const url = safeWebUrl(reference) ? reference : safeWebUrl(skill.sourceUrl) ? skill.sourceUrl : '';
  if (!url) return '';
  const original = /\/SKILL\.md(?:$|[?#])/i.test(url);
  return (original ? 'Skill 原文：' : '项目来源：') + url;
}

function renderSkillPrompt(skill) {
  const prompt = skillPromptText(skill);
  const label = skill.suggestedCopy?.method === 'trial' ? '试用示例' : skill.suggestedCopy ? '自动示例' : '发给 AI';
  return prompt ? `<p class="skill-prompt" title="${esc(prompt)}"><span class="skill-prompt-copy"><strong>${label}</strong>${esc(prompt)}</span></p>` : '';
}

function renderSkillIO(skill) {
  if (skill._githubUnverified) return '<p class="card-desc">GitHub 相关项目 · 待核实 SKILL.md</p>';
  const {input, output} = skillCardIO(skill);
  return `<dl class="skill-io"><div><dt>给它</dt><dd>${esc(input || '输入待核实')}</dd></div>
    <div><dt>产出</dt><dd>${esc(output || '产出待核实')}</dd></div></dl>`;
}

function skillSourceLink(skill) {
  return safeWebUrl(skill.sourceUrl) ? `<a class="btn btn-ghost btn-xs" href="${esc(skill.sourceUrl)}" target="_blank" rel="noopener">${githubEntry(skill.sourceUrl) ? 'GitHub' : '来源'} ↗</a>` : '';
}

const preferredSkills = new Set(OVERLAPS.map(group => group.recommendedId));
function preferredSkillMark(skill,compact = false) {
  const best = preferredSkills.has(skill.id) ? '<span class="badge b-best">同类首选</span>' : '';
  if (skill._private) return best;
  const {smokeTest,complete,reference} = skillUsage(skill);
  const file = /\/SKILL\.md(?:$|[?#])/i.test(reference || '');
  const label = smokeTest ? '有实测样例' : complete ? '资料齐全' : file ? '有说明文件' : '待核实';
  const hint = smokeTest ? '详情中可看实测记录' : '仅供判断资料完整度，未验证运行效果。星数属于整个项目。';
  if (compact && label !== '待核实') return best;
  return best + '<span class="source-state" title="' + hint + '">' + label + '</span>';
}

function renderSkillTags(skill) {
  const tags = skillPurposeTags(skill);
  return tags.length ? '<div class="badges skill-tags">' +
    tags.map(tag => '<span class="badge b-cat">' + esc(tag) + '</span>').join('') + '</div>' : '';
}

function discoveryRankingEvidence({rank, week, growth, candidate, discovered} = {}) {
  if (discovered) return '<span class="badge b-cat">首次发现 ' + esc(localDate(discovered)) + '</span>';
  if (rank) return `<span class="rank-num${rank <= 3 ? ` rank-${rank}` : ''}" aria-label="第 ${rank} 名">${rank}</span>`;
  if (growth) return `<span class="weekly-growth">${esc(growth.label)} +${growth.count.toLocaleString('zh-CN')}</span>`;
  if (week) return `<span class="weekly-growth" title="${esc(week.fromDate)} 至 ${esc(week.toDate)}（UTC）">近 7 日新增 +${week.added.toLocaleString('zh-CN')}</span>`;
  return candidate ? '<span class="badge b-cat">待核实</span>' : '';
}

function renderRelatedSkills(related, label = '同仓库另有') {
  if (!related?.length) return '';
  return `<details class="rank-related"><summary>${label} ${related.length} 个 Skill</summary><ul>
    ${related.map(skill=>`<li><button type="button" class="btn btn-ghost btn-xs" data-open-inspector="${esc(skill.id)}">${esc(skillDisplayTitle(skill))}</button></li>`).join('')}
  </ul></details>`;
}

function renderSkillCard(skill, {batch = false, discovery = false} = {}) {
  const id = esc(skill.id), name = esc(skill.name), title = esc(skillDisplayTitle(skill));
  const saved = isSaved(skill.id), selected = batch && ui.selectedIds.has(skill.id);
  return `<article class="card skill-card discovery-card${discovery ? '' : ' anim-in'}${selected ? ' selected-card' : ''}${skill._private ? ' private-card' : ''}" data-skill-card="${id}">
    <div class="card-head">
      ${batch ? `<input type="checkbox" class="batch-cb" data-batch-id="${id}" aria-label="选择 ${name}" ${selected ? 'checked' : ''}>` : ''}
      <div class="card-heading">
        <h3 class="card-title"><button class="discovery-card-title-link" data-open-inspector="${id}">${title}</button></h3>
        <span class="skill-original" title="${name}">${name}</span>
      </div>
      <div class="discovery-card-meta">
        <div class="discovery-card-top-actions">
          ${renderGhStarPill(skill)}
          <button class="star-btn ${saved ? 'saved' : ''}" data-save="${id}" aria-label="${saved ? '取消收藏' : '收藏'}" aria-pressed="${saved}">${saved ? ICONS.bookmarkFill : ICONS.bookmark}</button>
        </div>
        ${preferredSkillMark(skill,discovery)}
      </div>
    </div>
    ${renderSkillIO(skill)}
    ${renderSkillPrompt(skill)}
    <div class="card-actions">
      <div class="card-actions-left">
        <button class="btn btn-xs discovery-card-copy" data-copy-prompt="${id}"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><rect width="11" height="13" x="9" y="8" rx="2"/><path d="M6 16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2"/></svg>${skillPromptText(skill) ? '复制给 AI' : '复制核对说明'}</button>
        <button class="btn btn-ghost btn-xs" data-quick-workflow="${id}">＋ 工作流</button>
        <button class="btn btn-ghost btn-xs" data-open-inspector="${id}">查看详情</button>
      </div>
      ${skillSourceLink(skill)}
    </div>
  </article>`;
}

function renderSkillNotes(card) {
  const {curated,values,reference,smokeTest} = skillUsage(card);
  if (!curated && !card.verifiedAt) return '';
  const fields = SKILL_USAGE_FIELDS.filter(([key]) => key !== 'purpose' &&
    typeof values[key] === 'string' && values[key].trim() && !/^(?:[-–—]+|待补充|待核对|待核实|未知|详见原文)[。.]?$/.test(values[key].trim()));
  if (!fields.length && !smokeTest) return '';
  return `<div class="drawer-section">
    <div class="drawer-section-title">使用信息</div>
    ${fields.map(([key,label])=>`<div class="radar-evidence"><strong>${label}</strong>　${esc(values[key])}</div>`).join('')}
    ${smokeTest ? `<div class="radar-evidence"><strong>样例</strong>　${esc(smokeTest.date)} · ${esc(smokeTest.scope)}</div>
      <div class="card-actions-left">
        <a class="btn btn-ghost btn-xs" href="${esc(smokeTest.input)}" download>下载样例 SVG</a>
        <a class="btn btn-ghost btn-xs" href="${esc(smokeTest.output)}" download>下载样例 PPTX</a>
      </div>` : ''}
    <div class="card-actions-left">
      ${safeWebUrl(reference) && reference !== card.sourceUrl ? `<a class="btn btn-ghost btn-xs" href="${esc(reference)}" target="_blank" rel="noopener">Skill 原文 ↗</a>` : ''}
      ${safeWebUrl(curated?.setupUrl) ? `<a class="btn btn-ghost btn-xs" href="${esc(curated.setupUrl)}" target="_blank" rel="noopener">安装与依赖来源 ↗</a>` : ''}
    </div>
  </div>`;
}

function checkedDelta(raw, stars) {
  if (!raw || !Number.isSafeInteger(raw.growth) || !Number.isSafeInteger(raw.baseStars) ||
      raw.baseStars < 0 || raw.baseStars + raw.growth !== stars ||
      !Number.isFinite(raw.hours) || raw.hours < 20 || raw.hours > 28) return null;
  const threshold = Math.max(5, Math.ceil(Math.sqrt(raw.baseStars)/4));
  return {growth:raw.growth, baseStars:raw.baseStars, hours:raw.hours, aboveThreshold:raw.aboveThreshold === true && raw.growth >= threshold};
}

function renderDailyStars(history, expanded = false) {
  const week = checkedDailyHistory(history);
  if (!week) return '';
  return `<details class="radar-daily"${expanded ? ' open' : ''}>
    <summary>近 7 日新增 Star +${week.added.toLocaleString('zh-CN')}</summary>
    <div>${esc(week.fromDate)} 至 ${esc(week.toDate)}（UTC）</div>
    <ul aria-label="GitHub 仓库每日新增且仍有效的 Star">
    ${week.days.map(day => `<li><time datetime="${esc(day.date)}">${esc(day.date.slice(5))}</time><strong>+${day.added.toLocaleString('zh-CN')}</strong></li>`).join('')}
    </ul>
  </details>`;
}

function partialStatus(data,sampledAt) {
  const c = data.coverage || {};
  const later = usableSample(c.retryUpdate?.checkedAt);
  const checked = later && later > sampledAt && c.retryUpdate?.pending === 0;
  if (checked && c.failedChecks === c.retryPending && c.failedChecks > 0 &&
      c.discoveryLanes === c.totalLanes && Object.keys(c.errors || {}).every(k=>['github_301','github_404','github_410'].includes(k))) {
    return '<span class="radar-checked" title="上次未读到的仓库已复查 · ' + esc(localDate(c.retryUpdate.checkedAt)) + ' 无待重试项">已复查</span>';
  }
  return '<strong class="radar-stale">部分来源待核对</strong>';
}

function radarStatusMarkup(data, localLast) {
  const at = data?.sampledAt || localLast;
  const sampledAt = usableSample(at);
  const late = data?.status === 'stale' || (sampledAt && Date.now() - sampledAt >= RADAR_STALE_MS);
  return [
    sampledAt ? `<span title="云端定时榜单更新于 ${esc(localDate(at))}">更新于 <time datetime="${esc(at)}">${esc(late ? localDate(at) : localDate(at).slice(-5))}</time></span>` :
      `<span>${radarRead ? '读取榜单中…' : '等待读取榜单'}</span>`,
    late ? '<strong class="radar-stale">榜单更新延迟</strong>' : '',
    data?.status === 'partial' ? partialStatus(data,sampledAt) : '',
  ].filter(Boolean).join('');
}

function updateRadarClock() {
  const status = document.getElementById('radar-crawl-clock');
  if (status) status.innerHTML = radarStatusMarkup(radarSnapshot, radarActiveItems()[0]?._radarSampledAt);
}

function normalizeRadarItem(raw, at, growthEnabled) {
  if (globalThis.ScoutLiveGithub?.allowedText(raw?.name,raw?.entryPath,raw?.titleZh,raw?.summaryClean) === false) return null;
  if (!raw || typeof raw.id !== 'string' || !/^[-.a-z\d_:%]{1,300}$/i.test(raw.id) ||
      typeof raw.name !== 'string' || !raw.name.trim()) return null;
  const entry = githubEntry(raw.sourceUrl);
  const path = entry && radarFilePath(raw,entry);
  if (!entry?.path || !/^(?:[^/]+\/)*SKILL\.md$/i.test(path)) return null;
  if (!Number.isSafeInteger(raw.stars) || raw.stars < 0) return null;
  const known = radarMatch(raw, entry);
  const p = known ? {category:known.categoryV2, subcategory:known.subcategoryV2, suiteId:known.suiteId, suiteName:known.suiteName, ecosystem:known.ecosystem}
    : predictSkillMeta(raw.name, typeof raw.summaryClean === 'string' ? raw.summaryClean : '', raw.sourceUrl);
  const category = /^(?:vite|setup-ts-deep-modules)$/i.test(raw.name) ? predictSkillMeta(raw.name,'').category :
    RAW_DATA.categories.includes(raw.categoryV2) ? raw.categoryV2 : RAW_DATA.categories.includes(p.category) ? p.category : '其他用途';
  const subcategories = SUBCATEGORIES[category] || [];
  const subcategory = subcategories.includes(raw.subcategoryV2) ? raw.subcategoryV2 : subcategories.includes(p.subcategory) ? p.subcategory : '';
  const baseNote = PRIORITY_SKILL_NOTES[raw.id] || PRIORITY_SKILL_NOTES[known?.id];
  const skillNotes = sameSkillRevision(baseNote?.sourceUrl,raw.sourceUrl) ? baseNote : null;
  const reviewed = getSkillCardCopy(known || raw);
  const generated = reviewed?.prompt ? null : globalThis.ScoutLiveGithub?.suggestCopy?.({...raw,entryPath:path});
  const knownSummary = known?.summaryClean;
  const rawSummary = typeof raw.summaryClean === 'string' ? raw.summaryClean.trim().slice(0,350) : '';
  const measuredAt = usableSample(raw.starsSampledAt);
  const delta24h = growthEnabled && measuredAt && measuredAt === usableSample(at)
    ? checkedDelta(raw.delta24h,raw.stars) : null;
  const details = Object.fromEntries(SKILL_USAGE_FIELDS.map(([key])=>key)
    .filter(key=>typeof raw.details?.[key] === 'string').map(key=>[key,raw.details[key].trim().slice(0,520)]));
  const prompt = [known?.usageTip,raw.usageTip].map(value=>normalizeSkillPrompt(value).slice(0,350)).find(isSpecificSkillPrompt) || '';
  return {
    ...known,
    id: known?.id || raw.id,
    name: known?.name || raw.name.trim().slice(0, 150),
    titleZh: reviewed?.title || generated?.title || (known?.titleZh !== '用途待核实' && known?.titleZh) ||
      (typeof raw.titleZh === 'string' ? raw.titleZh.trim().slice(0, 100) : ''),
    usageTip: reviewed?.prompt || generated?.prompt || prompt,
    ...(generated && {suggestedCopy:generated}),
    summaryClean: skillNotes?.purpose || (knownSummary && !known?.skillNotes && !knownSummary.includes('待核实') ? knownSummary : '') ||
      rawSummary || '已定位 SKILL.md，详细用途待核实。',
    categoryV2: category,
    subcategoryV2: subcategory,
    suiteId: p.suiteId || null,
    suiteName: p.suiteName || '',
    ecosystem: p.ecosystem || 'GitHub',
    trustTier: known?.trustTier || 'github',
    trustLabel: known?.trustLabel || 'GitHub 源文件',
    trustRank: known?.trustRank || 3,
    variantCount: known?.variantCount || 1,
    variants: known?.variants || [],
    sourceUrl: raw.sourceUrl,
    entryPath: path,
    tags: known?.tags || ['GitHub 采集'],
    stars: raw.stars,
    _starSampledAt: usableSample(raw.starsSampledAt) ? raw.starsSampledAt : at,
    _radarVisible: true,
    _radarSampledAt: at,
    firstDiscoveredAt: usableSample(raw.firstDiscoveredAt) && usableSample(raw.firstDiscoveredAt) <= usableSample(at) ? raw.firstDiscoveredAt : null,
    _liveDelta: true,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 10) : '',
    verifiedAt: usableSample(raw.verifiedAt) ? raw.verifiedAt : '',
    skillNotes,
    details,
    qualityTier: ['practical','documented'].includes(raw.qualityTier) ? raw.qualityTier : '',
    evidence: Object.fromEntries(Object.entries(raw.evidence && typeof raw.evidence === 'object' ? raw.evidence : {}).filter(([k,v])=>
      v===true || (k==='repositoryLicense' && typeof v === 'string' && /^[a-z\d.-]{1,40}$/i.test(v)))),
    starHistory: checkedDailyHistory(raw.starHistory),
    delta24h,
    nicheRank: delta24h?.aboveThreshold && delta24h.growth > 0 && delta24h.baseStars > 0 && raw.stars <= 500 &&
      Number.isSafeInteger(raw.nicheRank) && raw.nicheRank > 0 ? raw.nicheRank : null,
    growth7d: Number.isSafeInteger(raw.growth7d) ? raw.growth7d : null,
    growth7dWindow: typeof raw.growth7dWindow === 'string' ? raw.growth7dWindow.slice(0, 32) : ''
  };
}

let githubCollecting = false, manualStartedAt = 0, manualRadarNotice = '', manualRadarUrl = '';
const githubSearches = new Map();
let githubSearchRequest = null;

let githubPickerRequests = 0;

function githubFailureText(error) {
  const message = /[\u3400-\u9fff]/.test(error?.message || '') ? error.message : '暂时连不上 GitHub，请稍后重试。';
  const retryAt = Number(error?.retryAt);
  if (!Number.isFinite(retryAt) || retryAt <= Date.now()) return message;
  const seconds = Math.ceil((retryAt-Date.now())/1000);
  return message + ' 预计约 ' + (seconds < 60 ? `${seconds} 秒` : `${Math.ceil(seconds/60)} 分钟`) + '后恢复。';
}

function githubExternalLink(url, label) {
  try {
    const target = new URL(url);
    if (target.origin !== 'https://github.com' || target.username || target.password) return '';
    return `<a class="btn btn-ghost btn-xs" href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
  } catch { return ''; }
}

function manualRadarItems() {
  return (userState.liveCrawled || []).filter(card => usableSample(card._liveManualAt));
}

function referencedRadarIds(state = userState) {
  return new Set([
    ...state.savedIds,
    ...state.collections.flatMap(collection=>collection.items.map(item=>item.id)),
    ...state.workflows.flatMap(w=>{
      const steps = w?.stages || w?.steps;
      return (Array.isArray(steps) ? steps.flatMap(step=>step?.skillIds || [step?.skillId]) : []).concat(w?.skillIds || []);
    }),
    ...Object.keys(state.notes), ...Object.keys(state.manualOverrides)
  ]);
}

async function collectGithubNow() {
  if (githubCollecting) return;
  if (githubPickerRequests) { toast('GitHub 搜索正在进行，结束后可查找新 Skill。'); return; }
  if (!githubLiveClient) {
    toast('采集功能暂时无法读取，请重开页面再试。');
    return;
  }
  const previousAt = Math.max(manualStartedAt, ...manualRadarItems().map(card=>usableSample(card._liveManualAt)));
  githubCollecting = true;
  ui.radarManualOpen = true;
  manualRadarNotice = '';
  manualRadarUrl = '';
  render();
  try {
    const data = await githubLiveClient.collect(previousAt,{catalog:allSkills()});
    if (!data.retryAt) manualStartedAt = Date.now();
    if (!data.cards.length) {
      manualRadarNotice = data.retryAt ? githubFailureText({message:data.warning || 'GitHub 本次限制了采集请求。',retryAt:data.retryAt}) + ' 已保留上次结果。' :
        data.partial ? (data.warning || '部分仓库未能读取。') + ' 已保留上次结果。' : '本轮没有可核对的新路径，已保留上次结果。';
      manualRadarUrl = data.webUrl || githubLiveClient.discoveryWebUrl?.();
      return;
    }
    const prior = new Map((userState.liveCrawled || []).map(card=>[card.id, card]));
    const selected = new Map();
    for (const row of data.cards) {
      const card = normalizeRadarItem(row, data.sampledAt, false);
      if (!card) continue;
      const previous = prior.get(card.id);
      const source = previous?._radarVisible ? previous : {...card, _radarVisible:false, _manualCandidate:true};
      selected.set(card.id, {...source, _liveManualAt:data.sampledAt});
    }
    if (!selected.size) {
      manualRadarNotice = '这次没有找到可核对的 Skill。已保留上次结果。';
      return;
    }
    const found = selected.size;
    rememberStars(data.cards.map(card=>[githubEntry(card.sourceUrl)?.repo || '', card.stars, data.sampledAt]));
    const retained = referencedRadarIds();
    let historyCount = found;
    for (const card of prior.values()) {
      if (selected.has(card.id)) continue;
      if (card._radarVisible || retained.has(card.id) || (card._liveManualAt && historyCount < 48)) {
        selected.set(card.id,card);
        if (card._liveManualAt) historyCount++;
      }
    }
    userState.liveCrawled = [...selected.values()];
    const saved = saveUserState();
    manualRadarNotice = (data.partial ? '部分来源暂时不可读 · ' : '') +
      '本次核对到 ' + found + ' 个新 Skill' + (saved === false ? ' · 浏览器未能保存结果' : '');
    if (data.retryAt) manualRadarNotice += ' ' + githubFailureText({message:data.warning || 'GitHub 限制了余下请求。',retryAt:data.retryAt});
    if (data.partial) manualRadarUrl = data.webUrl || githubLiveClient.discoveryWebUrl?.();
  } catch (error) {
    manualRadarNotice = githubFailureText(error) + ' 已保留上次结果。';
    manualRadarUrl = error?.webUrl || githubLiveClient.discoveryWebUrl?.();
  } finally {
    githubCollecting = false;
    if (ui.view === 'explore') render();
  }
}

function applyRadarSnapshot(data) {
  if (!Array.isArray(data?.items) || !usableSample(data.sampledAt)) throw Error('榜单数据暂时不可用');
  const verified = new Map();
  const seenEntry = new Set(); // one per file
  for (const raw of data.items) {
    const skill = normalizeRadarItem(raw, data.sampledAt, data.risingAvailable === true);
    if (!skill || verified.has(skill.id) || seenEntry.has(radarEntryKey(skill))) continue;
    seenEntry.add(radarEntryKey(skill));
    verified.set(skill.id, skill);
  }
  if (data.items.length && !verified.size) throw new Error('没有可核对的采集结果，保留原榜单。');
  const previous = userState.liveCrawled || [];
  const previousTime = Math.max(0, ...previous.filter(s => s._radarVisible).map(s => usableSample(s._radarSampledAt)));
  if (usableSample(data.sampledAt) < previousTime) throw new Error('服务只返回了较旧的快照，保留当前榜单。');
  if (!verified.size && radarActiveItems().length) throw new Error('本次没有符合条件的新增项目，保留上次榜单。');

  publicRadar = [...verified.values()].filter(s=>!publicCardIds.has(s.id)).map(s=>({...s}));
  const retained = referencedRadarIds();
  for (const card of previous) {
    const replacement = verified.get(card.id);
    if (replacement && card._liveManualAt) replacement._liveManualAt = card._liveManualAt;
  }
  // Keep entries referenced by the library and those from an explicit collection.
  const kept = previous.filter(card => (retained.has(card.id) || card._liveManualAt) && !verified.has(card.id))
    .map(card => ({...card, _radarVisible:false}));
  userState.liveCrawled = [...verified.values(), ...kept];
  radarSnapshot = data;
  return verified;
}

async function fetchLiveGithubRadar(silent = false) {
  if (ui.crawling) return;
  ui.crawling = true;
  radarPollAt = Date.now();
  let renderNeeded = !silent;
  if (!silent) {
    ui.radarNotice = '';
    render();
  }
  try {
    const data = await readRadarSnapshot({refresh:true});
    if (silent && radarSnapshot && data.sampledAt === radarSnapshot.sampledAt && data.snapshotId === radarSnapshot.snapshotId &&
        data.coverage?.retryUpdate?.checkedAt === radarSnapshot.coverage?.retryUpdate?.checkedAt) {
      if (ui.radarNotice && ui.radarNotice !== '榜单已读取，本页未写入本地存档。') {
        ui.radarNotice = '';
        renderNeeded = true;
      }
      return;
    }
    const verified = applyRadarSnapshot(data);
    let saved = true;
    try { localStorage.setItem(RADAR_CACHE, JSON.stringify(data)); } catch { saved = false; }
    ui.radarNotice = saved === false ? '榜单已读取，本页未写入本地存档。' : '';
    renderNeeded = true;
    if (!silent) toast(ui.radarNotice || '已刷新共享榜单 · ' + verified.size + ' 项');
  } catch (err) {
    const msg = radarSnapshot ? '暂时没能读取更新，正在显示上一次的榜单。' : '暂时没能读取云端榜单，本地搜索仍可用。';
    renderNeeded ||= ui.radarNotice !== msg;
    ui.radarNotice = msg;
    if (!silent) toast(msg);
  } finally {
    ui.crawling = false;
    updateRadarClock();
    if (renderNeeded && ui.view === 'explore') render();
  }
}

// ============================================================
// Clean 2-Pillar Sidebar Renderer
// ============================================================
const mobileRail = matchMedia('(max-width:820px)');
const rail = document.getElementById('sidebar');
const moreTools = document.getElementById('more-tools');
const moreButton = document.getElementById('btn-more-tools');
const railToggle = document.getElementById('btn-sidebar-toggle');
const mobileMenu = document.getElementById('btn-mobile-menu');
const groupToggle = document.getElementById('btn-group-toggle');
const groupList = document.getElementById('nav-library');

function setToolsOpen(open) {
  moreTools.hidden = !open;
  moreButton.setAttribute('aria-expanded', String(open));
}
function setNavigationOpen(open, focus = true) {
  open &&= mobileRail.matches;
  setToolsOpen(false);
  document.body.toggleAttribute('data-nav-open', open);
  document.getElementById('rail-shade').hidden = !open;
  mobileMenu.setAttribute('aria-expanded', String(open));
  rail.inert = mobileRail.matches && !open;
  document.querySelector('main.main').inert = open;
  document.querySelector('.mobile-bar').inert = open;
  if (focus && mobileRail.matches) (open ? document.getElementById('btn-sidebar-close') : mobileMenu).focus({preventScroll:true});
}
function updateRailPreference(key,value,save = true) {
  document.documentElement.dataset[key] = value;
  if (save) {
    try { localStorage.setItem('skill-scout.' + key, value); } catch { /* In-session only */ }
  }
  const compact = document.documentElement.dataset.rail === 'compact' && !mobileRail.matches;
  railToggle.title = compact ? '展开侧栏' : '收起侧栏';
  railToggle.setAttribute('aria-label',railToggle.title);
  railToggle.setAttribute('aria-expanded',String(!compact));
  groupList.hidden = document.documentElement.dataset.groups === 'closed' && !compact;
  groupToggle.setAttribute('aria-expanded',String(!groupList.hidden));
}
function syncNavigation() {
  setNavigationOpen(false, false);
  updateRailPreference('rail', document.documentElement.dataset.rail || 'wide',false);
}
mobileRail.addEventListener('change',syncNavigation);
syncNavigation();
function renderSidebar() {
  const active = ui.view === 'suites' ? ui.suiteBack : ui.view;
  for (const item of rail.querySelectorAll('#nav-discover [data-view]')) {
    item.classList.toggle('active',active === item.dataset.view);
    if (active === item.dataset.view) item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  const groups = userState.collections.map(c => {
    const selected = active === 'col:' + c.id;
    const color = /^#[a-f0-9]{6}$/i.test(c.color) ? c.color : 'var(--primary)';
    return `<button class="nav-item nav-sub-col${selected?' active':''}" data-view="col:${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}" ${selected?'aria-current="page"':''}>
      <svg class="ic" style="color:${color}" viewBox="0 0 24 24" stroke="currentColor" fill="currentColor" fill-opacity=".09" aria-hidden="true"><path d="M2.5 7V6a2 2 0 0 1 2-2h5l2.5 3h7.5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2Z"/></svg>
      <span>${esc(c.name)}</span></button>`;
  }).join('');
  if (groupList._content !== groups) {
    groupList.innerHTML = groups || '<p class="group-hint">按项目整理常用 Skill</p>';
    groupList._content = groups;
  }
}

// ============================================================
// Dedicated Views: Radar / Suites / Resources / Analytics
// ============================================================
function uniqueRadarRepos(items) {
  const seen = new Set();
  return items.filter(card => {
    const repo = githubEntry(card.sourceUrl)?.repo;
    if (!repo || seen.has(repo)) return false;
    seen.add(repo);
    return true;
  });
}

function rankableRadarSkill(card) {
  return !card._private && !card._githubUnverified && (globalThis.ScoutLiveGithub?.allowedText(card.name, card.titleZh, card.summaryClean) ?? true);
}

function isManualRadarCandidate(card) {
  return Boolean((card._manualCandidate || card._liveManualAt) && !card._radarVisible && !publicCardIds.has(card.id));
}

function radarHighStarItems(full) {
  const quality = card => Number(card.qualityTier === 'practical') * 2 + Number(card.trustTier === 'verified');
  const eligible = full.filter(card => {
    if (!rankableRadarSkill(card) || isManualRadarCandidate(card) || !(getEffectiveStars(card) > 0) || !githubEntry(card.sourceUrl)) return false;
    const source = githubEntry(card.sourceUrl);
    const documented = ['practical','documented'].includes(card.qualityTier) && card.verifiedAt;
    const curated = ['verified','github','community'].includes(card.trustTier) && /(?:^|\/)SKILL\.md$/i.test(source.path);
    return documented || curated || skillUsage(card).complete;
  });
  const byRepo = new Map();
  for (const card of eligible.sort((a,b)=>getEffectiveStars(b) - getEffectiveStars(a) || quality(b) - quality(a))) {
    const repo = githubEntry(card.sourceUrl).repo;
    const group = byRepo.get(repo);
    if (group) group.push(card);
    else byRepo.set(repo,[card]);
  }
  return Array.from(byRepo.values(), ([card, ...related], index)=>({card, rank:index + 1, related}));
}

function discoveryPicks(tab) {
  const fresh = tab === 'fresh';
  const candidates = radarActiveItems().filter(card=>rankableRadarSkill(card) &&
    (fresh ? usableSample(card.firstDiscoveredAt) > 0 :
      card.stars <= 500 && card.verifiedAt && skillPromptText(card) && !skillCardIO(card).estimated));
  candidates.sort((a,b)=>fresh ? usableSample(b.firstDiscoveredAt)-usableSample(a.firstDiscoveredAt) :
    Number(b.qualityTier==='practical')-Number(a.qualityTier==='practical') || b.stars-a.stars);
  return (fresh ? candidates : uniqueRadarRepos(candidates)).map(card=>({card,discovered:fresh ? card.firstDiscoveredAt : null}));
}

function risingRadarRows() {
  const now = Date.now();
  const rows = radarActiveItems().filter(rankableRadarSkill).flatMap(card => {
    const then = usableSample(card._radarSampledAt);
    const day = then && usableSample(card._starSampledAt) === then && checkedDelta(card.delta24h,card.stars);
    const week = checkedDailyHistory(card.starHistory);
    if (day?.aboveThreshold && day.growth > 0 && then && now - then <= 48 * 60 * 60 * 1000) {
      return [{card, growth:{label: Number(day.hours.toFixed(1)) + ' 小时净增', count:day.growth},
        rate:day.growth / day.hours, daily:true}];
    }
    if (week?.aboveThreshold && week.added > 0 && now - utcDay(week.toDate) <= 9 * UTC_DAY_MS) {
      return [{card, week, rate:week.added / (7 * 24), daily:false}];
    }
    return [];
  }).sort((a,b)=>Number(b.daily) - Number(a.daily) || b.rate - a.rate || b.card.stars - a.card.stars);
  const unique = new Set(uniqueRadarRepos(rows.map(row => row.card)));
  return rows.filter(row => unique.has(row.card) && (!ui.radarNiche || getEffectiveStars(row.card) <= 500));
}

function renderDiscoveryNavigation() {
  const tabs = [['all','发现推荐'],['rising','近期涨星'],['fresh','最新发现'],['niche','小众精选'],['top','GitHub 高星']];
  const manual = manualRadarItems().filter(rankableRadarSkill);
  const lastManualAt = manual.map(card=>card._liveManualAt).sort().at(-1);
  const manualCards = ui.radarManualOpen ? interleaveDiscoveryRepositories(manual.sort((a,b)=>
    usableSample(b._liveManualAt) - usableSample(a._liveManualAt) || getEffectiveStars(b) - getEffectiveStars(a))) : [];
  const title = ui.radarTab === 'fresh' ? '按首次核对到这个 Skill 的时间排序。缺少首次记录的旧文件不参与。' :
    ui.radarTab === 'niche' ? '500 星以内、有使用说明和具体示例的项目，每个仓库选一项。' :
    ui.radarTab === 'rising' ? '按实测涨星速度排列，近一天数据优先。' :
    ui.radarTab === 'top' ? '按仓库累计星数排列，每个仓库只展示一个 Skill。' : '';
  const nav = document.getElementById('discovery-nav');
  const tabOffset = nav.querySelector('.discovery-nav-row .seg-group')?.scrollLeft || 0;
  const focused = nav.contains(document.activeElement) ? document.activeElement : null;
  document.getElementById('btn-discovery-manual').setAttribute('aria-expanded',String(ui.radarManualOpen));
  nav.innerHTML = `
    <div class="discovery-nav-row">
      <div class="seg-group" role="group" aria-label="发现视图">
        ${tabs.map(([id,label])=>`<button type="button" class="seg-btn ${ui.radarTab===id ? 'active' : ''}" data-radartab="${id}" aria-pressed="${ui.radarTab===id}">${label}</button>`).join('')}
      </div>
      <div class="discovery-nav-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="btn-trigger-radar" ${githubCollecting ? 'disabled' : ''}>${ICONS.refresh} ${githubCollecting ? '正在查找…' : '查找新 Skill'}</button>
        <div id="radar-crawl-clock" class="radar-status" role="status">${radarStatusMarkup(radarSnapshot, radarActiveItems()[0]?._radarSampledAt)}</div>
      </div>
    </div>
    ${ui.searchFromRanking && ui.query ? '<div class="discovery-search-context"><span>正在搜索站内全部 Skill</span><button type="button" class="btn btn-ghost btn-xs" id="btn-return-ranking">返回原榜单</button></div>' : ''}
    ${title ? `<div class="discovery-rank-context">
      <span>${title}</span>
      ${ui.radarTab === 'rising' ? `<label class="switch-label"><input type="checkbox" id="filter-radar-niche" ${ui.radarNiche ? 'checked' : ''}>只看小众（500 星以内）</label>` : ''}
    </div>` : ''}
    ${ui.radarNotice ? `<p class="discovery-feedback" role="status">${esc(ui.radarNotice)} <button type="button" id="btn-radar-retry" class="mini-link-btn">重新读取</button></p>` : ''}
    <section id="discovery-manual" aria-label="手动发现记录" ${ui.radarManualOpen ? '' : 'hidden'}>
      ${ui.radarManualOpen ? `<div class="discovery-manual-status" role="status">
        <strong>本机实时发现 · 候选</strong><button type="button" class="mini-link-btn" id="btn-close-manual">收起记录</button>
        ${lastManualAt ? `<span>上次取得结果 ${esc(localDate(lastManualAt))}</span>` : ''}
        <span>${esc(githubCollecting ? '正在核对 GitHub 项目…' : manualRadarNotice || (manualCards.length ? '已定位 Skill 文件，可打开原文确认用途。' : '暂无手动结果。'))}</span>
        ${!githubCollecting ? githubExternalLink(manualRadarUrl,'去 GitHub 网页直接查看该搜索结果') : ''}
      </div>
      ${manualCards.length ? `<div class="grid">${manualCards.map(card => renderSkillCard(card,{discovery:true})).join('')}</div>` : ''}` : ''}
    </section>`;
  nav.querySelector('.discovery-nav-row .seg-group').scrollLeft = tabOffset;
  if (focused?.id) document.getElementById(focused.id)?.focus({preventScroll:true});
  else if (focused?.dataset.radartab) nav.querySelector(`[data-radartab="${focused.dataset.radartab}"]`)?.focus({preventScroll:true});
}

function renderSuitesGallery(full) {
  const bySuite = new Map();
  for (const s of full) {
    if (!s.suiteId) continue;
    if (!bySuite.has(s.suiteId)) bySuite.set(s.suiteId, []);
    bySuite.get(s.suiteId).push(s);
  }
  const suitesSorted = Object.values(RAW_DATA.suites)
    .map(su => ({ su, members: bySuite.get(su.id) || [] }))
    .filter(x => x.members.length > 0)
    .sort((a, b) => b.members.length - a.members.length);

  document.getElementById('content-host').innerHTML = `<div class="suites-grid">${suitesSorted.map(({ su, members }, idx) => {
    const pills = members.slice(0, 6).map(m => `<span class="suite-pill-item">${esc(m.name)}</span>`).join('');
    const more = members.length > 6 ? `<span class="suite-pill-item">+${members.length - 6}</span>` : '';
    return `<article class="card suite-card anim-in" style="animation-delay:${Math.min(idx * 25, 280)}ms">
      <div class="card-top">
        <span class="badge b-suite">${members.length} 个 Skill</span>
        <span class="badge b-cat">${esc(su.category)}</span>
      </div>
      <div class="card-head"><h3 class="card-title" data-open-suite="${esc(su.id)}">${esc(su.name)}</h3></div>
      <p class="card-desc">${esc(su.description)}</p>
      <div class="suite-pills">${pills}${more}</div>
      <div class="card-actions">
        <div class="card-actions-left">
          <button class="btn btn-primary btn-xs" data-open-suite="${esc(su.id)}">查看全部 ${members.length} 项 →</button>
          <button class="btn btn-secondary btn-xs" data-suite-to-col="${esc(su.id)}">整套加入分组</button>
        </div>
      </div>
    </article>`;
  }).join('')}</div>`;
}

function renderAnalytics(full) {
  const byId = new Map(full.map(s => [s.id, s]));
  const catCounts = {}, trustCounts = {};
  for (const s of full) {
    catCounts[s.categoryV2] = (catCounts[s.categoryV2] || 0) + 1;
    trustCounts[s.trustTier] = (trustCounts[s.trustTier] || 0) + 1;
  }
  const maxCat = Math.max(...Object.values(catCounts), 1);
  const catBars = RAW_DATA.categories.filter(c => (catCounts[c] || 0) > 0).map(c => {
    const n = catCounts[c] || 0, pct = ((n / full.length) * 100).toFixed(1), w = Math.round((n / maxCat) * 100);
    return `<div class="bar-row" data-jump-cat="${esc(c)}">
      <div class="bar-head"><span><strong>${esc(c)}</strong></span><span style="font-family:var(--mono);color:var(--text-secondary);">${n} (${pct}%)</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${w}%"></div></div>
    </div>`;
  }).join('');

  const trustDefs = [
    ['verified', '精选已核验', 'var(--emerald)'],
    ['community', '社区精选', 'var(--amber)'],
    ['github', 'GitHub 采集', 'var(--primary)'],
    ['candidate', '历史候选', '#94A3B8'],
    ['private', '我上传的', 'var(--violet)']
  ];
  const trustBars = trustDefs.filter(([code]) => (trustCounts[code] || 0) > 0).map(([code, label, color]) => {
    const n = trustCounts[code] || 0, pct = ((n / full.length) * 100).toFixed(1);
    return `<div class="bar-row" data-jump-trust="${code}">
      <div class="bar-head"><span>${label}</span><span style="font-family:var(--mono);color:var(--text-secondary);">${n} (${pct}%)</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${color};"></div></div>
    </div>`;
  }).join('');

  const overlapCards = OVERLAPS.map(og => {
    const pills = og.memberIds.map(mid => {
      const sk = byId.get(mid); if (!sk) return '';
      return `<button class="badge b-cat" style="border:0;cursor:pointer;" data-open-inspector="${esc(mid)}">${esc(sk.name)}</button>`;
    }).join('');
    return `<div class="overlap-card">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong style="font-size:13.5px;">${esc(og.title)}</strong>
        <span style="font-family:var(--mono);font-size:11px;color:var(--text-muted);">${og.memberIds.length} 项</span>
      </div>
      <div class="badges">${pills}</div>
    </div>`;
  }).join('');

  const dups = full.filter(s => s.variantCount > 1);
  const dupRows = dups.map(s => `
    <tr style="cursor:pointer" data-open-inspector="${esc(s.id)}">
      <td><strong>${esc(s.name)}</strong></td>
      <td><span class="trust-indicator"><span class="trust-dot dot-${esc(s.trustTier)}"></span>${esc(s.trustLabel)}</span></td>
      <td>${esc(s.categoryV2)} / ${esc(s.subcategoryV2)}</td>
      <td style="font-family:var(--mono);">${s.variantCount} 个版本</td>
      <td style="color:var(--text-secondary);font-size:12px;">${(s.variants || []).map(v => esc(v.name)).join(' · ')}</td>
    </tr>
  `).join('');

  document.getElementById('content-host').innerHTML = `
    <div class="analytics-grid anim-in">
      <div class="panel"><h3>分类分布</h3><div class="bar-list">${catBars}</div></div>
      <div class="panel"><h3>来源分布</h3><div class="bar-list">${trustBars}</div></div>
    </div>
    <div class="panel anim-in" style="margin-bottom:18px;">
      <h3>功能相近的 Skill（${OVERLAPS.length} 组）</h3>
      <div class="overlap-grid">${overlapCards}</div>
    </div>
    <div class="panel anim-in">
      <h3>已合并的同名与副本（共 ${dups.length} 组）</h3>
      <div style="overflow-x:auto;"><table class="dup-table"><thead><tr><th>主版本</th><th>来源</th><th>分类</th><th>版本数</th><th>已折叠镜像</th></tr></thead><tbody>${dupRows}</tbody></table></div>
    </div>
  `;
}

// ============================================================
// Main Render Orchestrator
// ============================================================
function filterDiscovery(skills, ranking = false) {
  const industry = discoveryIndustries.find(item => item.id === ui.industry);
  const purpose = DISCOVERY_PURPOSES.find(item => item.id === ui.purpose);
  const steps = purpose?.steps || [];
  const step = steps.find(item => item.id === ui.step);
  const showAll = ui.discoveryScope === 'all' || (ui.discoveryScope === 'auto' && Boolean(ui.query));
  const source = skills.filter(skill =>
    (ranking || showAll || ui.trust || ['verified','community','github'].includes(skill.trustTier)) &&
    (!ui.category || skill.categoryV2 === ui.category) && (!ui.trust || skill.trustTier === ui.trust)
  );
  let pool = ui.query ? ScoutSearch.rank(source, ui.query) : source;
  // For an end-to-end brief, show the tools in the proposed recipe ahead of
  // incidental matches such as a game character in a short film brief.
  const plan = ui.query && !ranking && workshopReady && suggestPlan(ui.query);
  if (plan?.id === 'wf_video' && ui.sort==='recommend') {
    const base = ScoutWorkflowPresets.find(t=>t.id===plan.id);
    if (base) {
      const recipe = plan.hasScript ? ScoutWorkflowRecipes.fromScript(base) : base;
      const ids = recipe.stages.flatMap(s=>s.skillIds);
      const preferred = ids.map(id=>source.find(s=>s.id===id)).filter(Boolean);
      pool = [...preferred,...pool.filter(s=>!ids.includes(s.id) && s.categoryV2!=='游戏与3D创作')];
    }
  }
  const industryMatch = (skill, item) => !item || item.names.includes(skill.name);
  const purposeMatch = (skill, item) => !item || item.steps.some(part => matchesDiscoveryStep(skill, part));
  const commonPurposeIds = ['frontend', 'office', 'video', 'game', 'content', 'agent'];
  const advanced = ui.discoveryFiltersOpen;
  const availableIndustries = advanced ? discoveryIndustries.filter(item => pool.some(skill =>
    industryMatch(skill, item) && purposeMatch(skill, purpose) && (!step || matchesDiscoveryStep(skill, step)))) : [];
  const availablePurposes = DISCOVERY_PURPOSES.filter(item => (advanced || commonPurposeIds.includes(item.id)) &&
    pool.some(skill => industryMatch(skill, industry) && purposeMatch(skill, item)));
  const availableSteps = advanced ? steps.filter(part => pool.some(skill =>
    industryMatch(skill, industry) && matchesDiscoveryStep(skill, part))) : [];
  const commonPurposes = commonPurposeIds.map(id => availablePurposes.find(item => item.id === id)).filter(Boolean);
  const otherPurposes = availablePurposes.filter(item => !commonPurposeIds.includes(item.id));
  const options = (key, items) => items.map(item => {
    const active = ui[key] === item.id;
    return `<button type="button" class="cat-pill ${active ? 'active' : ''}" data-${key}="${esc(item.id)}" aria-pressed="${active}">${esc(item.label)}</button>`;
  }).join('');
  const choices = (label, key, items, allLabel) => `
    <div class="discovery-row">
      <span class="discovery-label" id="discovery-${key}">${label}</span>
      <div class="discovery-choices" role="group" aria-labelledby="discovery-${key}">
        ${options(key, allLabel ? [{id:'', label:allLabel}, ...items] : items)}
      </div>
    </div>`;

  const sourceLabel = document.getElementById('filter-trust').querySelector(`option[value="${CSS.escape(ui.trust)}"]`)?.textContent;
  const scope = ui.discoveryScope === 'all' ? '含未核验项目' : ui.discoveryScope === 'curated' ? '只看精选与 GitHub 已定位' : '';
  const activeFilters = [purpose?.label, industry?.label, step?.label, ui.category, ui.trust && sourceLabel,
    !ranking && scope, !ranking && !ui.foldSuites && '不合并系列工具'].filter(Boolean);
  const host = document.getElementById('discovery-filters');
  const quickChoices = host.querySelector('.discovery-quick-choices');
  const quickScroll = quickChoices?.scrollLeft || 0;
  host.innerHTML = `<div class="discovery-quick-row">
    <div class="discovery-quick-choices" role="group" aria-label="常用用途">
      ${options('purpose', [{id:'', label:'全部用途'}, ...commonPurposes])}
    </div>
    <button type="button" class="discovery-filter-toggle" id="discovery-filter-toggle" title="更多筛选、排序与批量管理" aria-label="更多筛选、排序与批量管理" aria-expanded="${ui.discoveryFiltersOpen}" aria-controls="discovery-advanced discovery-results">
      <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 6h18M6 12h12M9 18h6"/></svg>
      ${activeFilters.length ? ` <span>${activeFilters.length}</span>` : ''}
    </button>
  </div>
  ${activeFilters.length ? `<p class="discovery-active">已选 ${activeFilters.map(esc).join(' · ')}</p>` : ''}
  <div class="discovery-advanced" id="discovery-advanced" ${ui.discoveryFiltersOpen ? '' : 'hidden'}>
    ${otherPurposes.length ? choices('用途', 'purpose', otherPurposes) : ''}
    ${availableIndustries.length || industry ? choices('行业', 'industry', availableIndustries, '全部行业') : ''}
    ${availableSteps.length || step ? choices('任务', 'step', availableSteps, '全部任务') : ''}
    ${ranking ? '' : `<div class="discovery-controls">
      <label><input type="checkbox" id="discovery-curated" ${!showAll && !ui.trust ? 'checked' : ''}>只看精选与 GitHub 已定位</label>
      <label><input type="checkbox" id="discovery-fold" ${ui.foldSuites ? 'checked' : ''}>合并同系列工具</label>
    </div>`}
  </div>`;
  host.querySelector('.discovery-quick-choices').scrollLeft = quickScroll;

  const matchedSteps = step ? [step] : steps;
  const matched = pool.filter(skill => industryMatch(skill, industry) &&
    (!purpose || matchedSteps.some(item => matchesDiscoveryStep(skill, item))));
  if (ui.query || ranking) return matched;

  const workflowIds = new Set([...matchedSteps.flatMap(item => [...item.ids]), ...featuredDiscoverySkills(matched).map(skill => skill.id)]);
  const rewritten = new Set(matched.filter(getLegacySkillCardCopy).map(skill => skill.id));
  const summaries = new Set(matched.filter(catalogSkillPurpose).map(skill => skill.id));
  const taggedIds = new Set(matched.filter(skill => skillPurposeTags(skill).length).map(skill => skill.id));
  return matched.sort((a, b) => Number(workflowIds.has(b.id)) - Number(workflowIds.has(a.id)) ||
    Number(rewritten.has(b.id)) - Number(rewritten.has(a.id)) ||
    Number(summaries.has(b.id)) - Number(summaries.has(a.id)) ||
    Number(taggedIds.has(b.id)) - Number(taggedIds.has(a.id)) || a.name.localeCompare(b.name));
}

function filterSearchDirection(skills, host) {
  const directions = ui.query ? ScoutSearch.directions(skills, ui.query) : [];
  if (!directions.some(direction => direction.id === ui.searchDirection)) ui.searchDirection = '';
  host.hidden = directions.length < 2;
  host.innerHTML = host.hidden ? '' : '<div class="context-banner"><strong>你想做哪一种？</strong><div class="col-pill-grid">' +
    [{id:'',label:'全部方向'}, ...directions].map(direction =>
      `<button class="cat-pill ${direction.id === ui.searchDirection ? 'active' : ''}" data-direction="${esc(direction.id)}" aria-pressed="${direction.id === ui.searchDirection}">${esc(direction.label)}${direction.count ? `（${direction.count}）` : ''}</button>`).join('') +
    '</div></div>';
  return ui.searchDirection ? skills.filter(skill => ScoutSearch.inDirection(skill, ui.searchDirection)) : skills;
}

function discoveryEntries(skills) {
  if (!ui.foldSuites) return skills;
  const groups = new Map();
  for (const skill of skills) {
    if (!RAW_DATA.suites[skill.suiteId]) continue;
    if (!groups.has(skill.suiteId)) groups.set(skill.suiteId, []);
    groups.get(skill.suiteId).push(skill);
  }
  const seen = new Set();
  return skills.flatMap(skill => {
    const group = groups.get(skill.suiteId);
    if (!group || group.length < 2) return [skill];
    if (seen.has(skill.suiteId)) return [];
    seen.add(skill.suiteId);
    if (ui.query) return [{...skill, _searchRelated:group.slice(1)}];
    return [{series:RAW_DATA.suites[skill.suiteId], members:group}];
  });
}

function renderDiscoverySeries(entry, list = false) {
  const {series, members} = entry;
  const action = `<button class="btn btn-secondary btn-xs" data-open-suite="${esc(series.id)}">查看系列 →</button>`;
  const title = `<strong>${esc(series.name)}</strong> <span class="badge b-suite">匹配 ${members.length} 项</span>`;
  if (list) return `<div class="list-row suite-result">${title}${action}</div>`;
  const examples = members.slice(0,3).map(skill => `<span class="badge b-cat">${esc(skillDisplayTitle(skill))}</span>`).join('');
  return `<article class="card suite-card suite-result"><div>${title}</div><p class="card-desc">${esc(series.description)}</p>
    <div class="badges">${examples}</div><div class="card-actions">${action}</div></article>`;
}

const discoveryDetails = new Map();
let searchDescriptionsReady = false;
let searchDescriptionsLoading = false;

function loadSearchDescriptions() {
  if (searchDescriptionsReady || searchDescriptionsLoading) return;
  searchDescriptionsLoading = true;
  const script = document.createElement('script');
  script.src = './catalog-search-data.js?v=1';
  script.fetchPriority = 'low';
  script.addEventListener('load', () => {
    searchDescriptionsReady = true;
    searchDescriptionsLoading = false;
    if (ui.query) render(true);
  }, {once:true});
  script.addEventListener('error', () => {
    searchDescriptionsLoading = false;
    script.remove();
  }, {once:true});
  document.head.append(script);
}

// All goal matching runs locally. The draft is saved only after the user opts in.
function suggestPlan(query) {
  const text = query.replace(/\s/g,'').toLowerCase();
  if (!text || /https?:|不想做|不需要工作流|只要|只需要|只想|不要做/.test(text)) return null;
  // A finished clip can be the input of a single task. Do not inject a
  // production workflow ahead of the matching tool, even after lazy loading.
  const task = globalThis.ScoutSearch?.taskId(query);
  if (task === 'reference-video' || /(?:反推|倒推|逆推|拆解).{0,16}(?:提示词|镜头|拍法)/.test(text)) return null;
  if (['video-edit','video-cleanup','video-captions','video-storyboard','script-to-speech','audio-transcript'].includes(task) &&
      !/整套|全流程|从.{1,12}到.{0,10}(?:成片|出片|发布)|一条龙/.test(text)) return null;
  let id, result, prepare;
  if (/漫剧|短剧|成片|出片|做.{0,6}短视频|剧本.{0,10}视频/.test(text) &&
      (!/剪口误|去停顿|加字幕|只做分镜|反推/.test(text) && (!/分镜|剧本创作/.test(text) || /成片|出片|流程/.test(text)))) {
    id='wf_video'; result='带旁白和字幕的视频';
    prepare='需提供原视频，或用视频工具生成镜头。配音和视频服务可能收费。';
  } else if (/路演|可编辑.*ppt|ppt.*能改|做.*ppt|大纲.*幻灯片|汇报.*ppt/.test(text) && !/美化|改现有|转pdf|重排/.test(text)) {
    id='wf_office'; result='可编辑的 PPTX';
    prepare='请准备提案大纲和真实数据，使用支持导出演示文稿的工具。';
  } else if (/(做|建|开发|设计|上线|改版|重做).*(网站|官网|网页|落地页)|前端美化|网页设计/.test(text) && !/游戏|抓取|爬虫/.test(text)) {
    id='wf_web'; result='网页源码和测试记录';
    prepare='请准备页面文案和视觉参考，交付前需在浏览器中实测。';
  } else if (/虚幻引擎|ue5|3d游戏|游戏原型/.test(text) && !/unity|godot|网页|关卡|玩法策划/.test(text)) {
    id='wf_game'; result='UE5 可试玩原型和复测记录';
    prepare='这套方案使用 UE5，需准备项目环境和可用的模型素材。';
  } else return null;
  const hasScript = id === 'wf_video' && /(?:有|已有|提供|现成|写好|用|给你)(?:了|一份|现成的?|个|的)?剧本|剧本(?:已|写好|现成)/.test(text) &&
    !/(?:没|还没|尚未|暂时没)(?:有|写好)?剧本/.test(text);
  return {id,result,prepare,hasScript};
}

function renderGoalPlan(skills) {
  const host = document.getElementById('goal-plan');
  const plan = ui.view==='explore' && ui.radarTab==='all' && workshopReady && suggestPlan(ui.query);
  const base = plan && ScoutWorkflowPresets.find(item=>item.id===plan.id);
  host.hidden = !base;
  if (!base) { host.replaceChildren(); return; }
  const template = plan.hasScript ? ScoutWorkflowRecipes.fromScript(base) : base;
  const cards = new Map([...skills,...ScoutWorkflowManual].map(row=>[row.id,row]));
  const isOpen = host.querySelector('details')?.open && host.dataset.goal===ui.query;
  host.dataset.goal = ui.query;
  host.innerHTML = '<div class="goal-line"><strong>' +
    (plan.hasScript ? '从现有剧本开始' : '推荐方案') + ' · ' + esc(plan.result) + '</strong>' +
    '<button id="build-goal" type="button" class="btn btn-primary btn-sm">生成工作流</button></div>' +
    '<details' + (isOpen ? ' open' : '') + '><summary>查看 ' + template.stages.length + ' 步和所需工具</summary><ol>' +
    template.stages.map(step=>'<li><b>' + esc(step.title)+'</b><span>' + step.skillIds.map(id=>{
      const card = cards.get(id);
      return esc(card?.manual ? card.name : card?.name || id);
    }).join(' ＋ ') + '</span></li>').join('') +
    '</ol><p>' + esc(plan.prepare) + ' 生成后可修改并复制给 AI，本站不会自动调用外部工具。</p></details>';
  host.querySelector('button').onclick = () => {
    const id = ScoutWorkshop.createFromGoal(plan.id,ui.query,{hasScript:plan.hasScript});
    if (id) openWorkflow(id);
  };
}

function render(skipStarRefresh = false) {
  // Deleted groups can still be in the tab's history, or in a different tab.
  if (ui.view.startsWith('col:') && !userState.collections.some(c=>'col:'+c.id===ui.view)) {
    ui.view = 'library';
    ui.libTab = 'all';
  }
  document.getElementById('task-hint')?.remove();
  discoveryDetails.clear();
  if (ui.query) loadSearchDescriptions();
  if (!skipStarRefresh) scheduleStars();
  const full = allSkills();
  renderSidebar();
  document.body.toggleAttribute('data-searching',ui.view === 'explore' && !!ui.query);
  renderGoalPlan(full);

  const title = document.getElementById('view-title');
  const filterRegion = document.getElementById('filter-region');
  const headerControls = document.getElementById('header-controls');
  const bannerHost = document.getElementById('banner-host');
  const discoveryNav = document.getElementById('discovery-nav');
  const isDiscovery = ui.view === 'explore';
  const isWorkshop = ui.view === 'workshop';
  document.body.toggleAttribute('data-workshop', isWorkshop);
  document.body.toggleAttribute('data-discovery',isDiscovery);
  document.getElementById('discovery-backdrop').hidden = !isDiscovery;
  discoveryNav.hidden = !isDiscovery;
  document.getElementById('btn-connection').hidden = !githubLiveClient;
  if (!isDiscovery || ui.radarTab !== 'all') renderGithubSearch();
  const suite = ui.view === 'suites' ? RAW_DATA.suites[ui.suiteFocus] : null;
  const dedicated = {
    workshop: ['工作流工坊', renderWorkshopView],
    suites: ['系列工具', renderSuitesGallery],
    analytics: ['分类与重复项', renderAnalytics]
  };

  if (dedicated[ui.view] && !suite) {
    const [label, draw] = dedicated[ui.view];
    title.textContent = label;
    headerControls.innerHTML = '';
    bannerHost.innerHTML = '';
    filterRegion.style.display = 'none';
    draw(full);
    updateBatchBar();
    return;
  }

  filterRegion.style.display = 'block';
  const isRanking = isDiscovery && ui.radarTab !== 'all';
  filterRegion.classList.toggle('is-discovery', isDiscovery);
  const isCollectionView = ui.view.startsWith('col:');
  const isLibraryView = ui.view === 'library';
  const scoped = getScopedSkills(full);
  const emptyShelf = (isLibraryView || isCollectionView) && !scoped.length;
  if (emptyShelf) filterRegion.style.display = 'none';
  const layoutSwitcher = emptyShelf ? '' : `
    <div class="seg-group" aria-label="显示方式">
      <button class="seg-btn ${ui.layout === 'grid' ? 'active' : ''}" data-layout="grid" title="卡片" aria-label="卡片" aria-pressed="${ui.layout === 'grid'}">${ICONS.grid} <span>卡片</span></button>
      <button class="seg-btn ${ui.layout === 'list' ? 'active' : ''}" data-layout="list" title="列表" aria-label="列表" aria-pressed="${ui.layout === 'list'}">${ICONS.list} <span>列表</span></button>
    </div>`;

  headerControls.innerHTML = isDiscovery ? '' : layoutSwitcher;
  bannerHost.innerHTML = '';
  if (isCollectionView) {
    const col = userState.collections.find(c => c.id === ui.view.slice(4));
    title.textContent = col?.name || '个人分组';
    if (col) bannerHost.innerHTML = `<div class="context-banner collection-banner anim-in">
      <strong>${scoped.length} 个 Skill</strong>
      <div class="banner-actions">
        <button class="btn btn-primary btn-xs" ${emptyShelf?'hidden':''} id="btn-col-copy-prompt" data-id="${esc(col.id)}">复制整套给 AI</button>
        <button class="btn btn-secondary btn-xs" ${emptyShelf?'hidden':''} id="btn-col-share" data-id="${esc(col.id)}" title="只分享公共目录和榜单里的 Skill，不含分组名或笔记">导出公开 Skill</button>
        <button class="btn btn-secondary btn-xs" id="btn-col-rename" data-id="${esc(col.id)}">重命名</button>
        <button class="btn btn-danger btn-xs" id="btn-col-delete" data-id="${esc(col.id)}">删除</button>
      </div>
    </div>`;
  } else if (isLibraryView) {
    title.textContent = '我的 Skill 库';
    const savedN = full.filter(s => isSaved(s.id)).length;
    const privN = userState.privateSkills.length;
    headerControls.innerHTML = `
      <div class="seg-group">
        <button class="seg-btn ${ui.libTab === 'all' ? 'active' : ''}" data-libtab="all">全部 (${full.filter(s => s._private || isSaved(s.id)).length})</button>
        <button class="seg-btn ${ui.libTab === 'saved' ? 'active' : ''}" data-libtab="saved">已收藏 (${savedN})</button>
        <button class="seg-btn ${ui.libTab === 'private' ? 'active' : ''}" data-libtab="private">我上传的 (${privN})</button>
      </div>
      ${layoutSwitcher}`;
    bannerHost.innerHTML = `<div class="library-storage">
      <p>个人库和工作流保存在当前浏览器。换设备或清理数据前，请先导出备份。</p>
      <div class="banner-actions">
        <button class="btn btn-secondary btn-xs" id="btn-export">导出备份</button>
        <button class="btn btn-secondary btn-xs" id="btn-import">导入文件</button>
      </div>
    </div><div class="quick-ingest-bar anim-in">
      <input id="quick-ingest-input" aria-label="收录 Skill" placeholder="GitHub 链接、名称或用途">
      <button class="btn btn-primary btn-sm" id="btn-quick-ingest-go">智能收录</button>
      <button class="btn btn-secondary btn-sm" id="btn-ingest-img">截图识别</button>
    </div>`;
    const input = document.getElementById('quick-ingest-input');
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); quickIngestInput(input.value); } };
  } else if (suite) {
    title.textContent = suite.name;
    bannerHost.innerHTML = `<div class="context-banner anim-in">
      <span>${esc(suite.description)}</span>
      <div class="banner-actions">
        <button class="btn btn-primary btn-xs" data-suite-to-col="${esc(suite.id)}">整套加入分组</button>
        <button class="btn btn-secondary btn-xs" id="btn-exit-suite">返回</button>
      </div>
    </div>`;
  } else {
    title.textContent = '发现 Skill';
  }

  const legacyToolbar = document.getElementById('filter-toolbar');
  const sortSelect = document.getElementById('sort-select');
  const discoveryHost = document.getElementById('discovery-filters');
  const discoveryResults = document.getElementById('discovery-results');
  const sortHost = isDiscovery ? discoveryResults.querySelector('.banner-actions') : filterRegion.querySelector('.search-bar-wrap');
  const directionsHost = document.getElementById('search-directions');
  const catStrip = document.getElementById('cat-strip');
  const subStrip = document.getElementById('subcat-strip');
  discoveryHost.hidden = !isDiscovery;
  discoveryResults.hidden = !isDiscovery;
  legacyToolbar.style.display = isDiscovery || isCollectionView ? 'none' : 'flex';
  if (sortSelect.parentElement !== sortHost) {
    if (isDiscovery) sortHost.prepend(sortSelect);
    else sortHost.append(sortSelect);
  }
  sortSelect.value = ui.sort;
  sortSelect.hidden = isRanking;
  searchInput.placeholder = isDiscovery ? '试试：做一份可编辑的 PPT' : '搜索 Skill';
  searchInput.setAttribute('aria-label', isDiscovery ? '按用途、Skill、工作流、分组或笔记搜索' : '搜索此处的 Skill');
  directionsHost.hidden = true;
  catStrip.innerHTML = '';
  subStrip.innerHTML = '';

  let filtered;
  const rankingRows = ui.radarTab === 'rising' && isRanking ? risingRadarRows() :
    isRanking ? (ui.radarTab==='top' ? radarHighStarItems(scoped) : discoveryPicks(ui.radarTab)) : [];
  for (const row of rankingRows) discoveryDetails.set(row.card.id, row);
  if (isDiscovery) {
    renderDiscoveryNavigation();
    filtered = filterSearchDirection(filterDiscovery(isRanking ? rankingRows.map(row=>row.card) : scoped, isRanking), directionsHost);
    discoveryHost.querySelector('.discovery-quick-row').insertAdjacentHTML('beforeend',layoutSwitcher);
    if (!isRanking && ui.sort !== 'recommend') filtered = sortSkills(filtered);
  } else {
    filtered = isCollectionView ? scoped : scoped.filter(s => (!ui.trust || s.trustTier === ui.trust) && (!ui.eco || s.ecosystem === ui.eco));
    if (ui.query) filtered = ScoutSearch.rank(filtered, ui.query);
    filtered = filterSearchDirection(filtered, directionsHost);

    const catCounts = new Map();
    for (const skill of filtered) catCounts.set(skill.categoryV2, (catCounts.get(skill.categoryV2) || 0) + 1);
    const categories = RAW_DATA.categories.filter(c => catCounts.has(c));
    if (!catCounts.has(ui.category)) ui.category = '';
    if (categories.length > 1) {
      catStrip.innerHTML = `<button class="cat-pill ${!ui.category ? 'active' : ''}" data-cat="">全部 <span class="n">${filtered.length}</span></button>` +
        categories.map(c => `<button class="cat-pill ${ui.category === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)} <span class="n">${catCounts.get(c)}</span></button>`).join('');
    }
    if (ui.category) filtered = filtered.filter(s => s.categoryV2 === ui.category);

    const subs = new Set(filtered.map(s => s.subcategoryV2));
    if (!ui.category || !subs.has(ui.subcategory)) ui.subcategory = '';
    if (ui.category && subs.size > 1) {
      subStrip.innerHTML = `<button class="sub-pill ${!ui.subcategory ? 'active' : ''}" data-sub="">全部工序</button>` +
        (SUBCATEGORIES[ui.category] || []).filter(sc => subs.has(sc))
          .map(sc => `<button class="sub-pill ${ui.subcategory === sc ? 'active' : ''}" data-sub="${esc(sc)}">${esc(sc)}</button>`).join('');
    }
    if (ui.subcategory) filtered = filtered.filter(s => s.subcategoryV2 === ui.subcategory);
    if (!ui.query || ui.sort !== 'recommend') filtered = sortSkills(filtered);

    const ecoSelect = document.getElementById('filter-eco');
    if (ecoSelect.options.length <= 1) {
      const ecos = [...new Set(full.map(s => s.ecosystem).filter(Boolean))].sort();
      ecoSelect.innerHTML = '<option value="">全部生态工具</option>' + ecos.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join('');
    }
    ecoSelect.value = ui.eco;
    document.getElementById('filter-trust').value = ui.trust;
    const batchBtn = document.getElementById('btn-batch-mode');
    batchBtn.classList.toggle('active-toggle', ui.batchMode);
    batchBtn.textContent = ui.batchMode ? '退出批量管理' : '批量管理';
  }

  renderSearchMatches(full, isDiscovery && !isRanking ? ui.query : '');
  const host = document.getElementById('content-host');
  const entries = isDiscovery && !isRanking ? discoveryEntries(filtered) : filtered;
  const separate = isDiscovery && ui.query && !isRanking && !ui.trust && ui.sort==='recommend' && !ui.batchMode;
  const candidates = separate ? entries.filter(card=>!card.series && !skillPromptText(card)) : [];
  const deferred = new Set(candidates);
  const complete = candidates.length ? entries.filter(card=>!deferred.has(card)) : entries;
  // A direct name or URL match must stay visible even if its evidence is incomplete.
  const split = complete.length && candidates.length && !deferred.has(entries[0]);
  const display = split ? complete : entries;
  if (isDiscovery) {
    const count = document.getElementById('discovery-count');
    const total = filtered.length.toLocaleString('zh-CN');
    const resultText = (ui.query && !isRanking ? '本地匹配 · ' : '') + (entries.length === filtered.length
      ? `${total} 个 Skill`
      : `${total} 个 Skill · 合并后 ${entries.length.toLocaleString('zh-CN')} 项`);
    const scopeText = !isRanking && !ui.query && ui.discoveryScope !== 'all' && !ui.trust ? '精选与 GitHub 已定位 · ' : '';
    if (count.textContent !== scopeText + resultText) count.textContent = scopeText + resultText;
    document.getElementById('btn-discovery-reset').hidden =
      !(ui.industry || ui.purpose || ui.category || ui.trust || ui.query || (!isRanking && (ui.discoveryScope !== 'auto' || !ui.foldSuites)));
    const batchButton = document.getElementById('btn-discovery-batch');
    discoveryResults.hidden = !ui.discoveryFiltersOpen && !ui.batchMode && !ui.query &&
      document.getElementById('btn-discovery-reset').hidden && (isRanking || ui.sort === 'recommend');
    batchButton.setAttribute('aria-pressed', ui.batchMode);
    batchButton.textContent = ui.batchMode ? '退出批量管理' : '批量管理';
    if (!isRanking) {
      renderGithubSearch(filtered.length);
      const task = ui.query && ScoutSearch.taskId(ui.query);
      const hints = {
        'pdf-to-sheet':'分两步完成，先从 PDF 提取表格，再由 Excel 工具生成工作簿。',
        'game-design':'优先找写玩法规则和胜负条件的工具。', 'level-design':'优先找能安排关卡路线、检查卡关的工具。',
        'web-game':'优先找能在浏览器里试玩的游戏工具。',
        'reference-video':'优先找能按镜头拆解参考视频、还原提示词的工具。',
        'scan-text':'如果手里是照片，先存成 PDF，再识别文字。手写内容请对照原图核对。',
        'video-storyboard':'优先找能把剧本拆成镜头的工具。',
        'video-cleanup':'优先找会处理口误和停顿的工具。', 'video-captions':'优先找能对齐时间并生成字幕的工具。',
        'editable-slides':'优先找能交付可编辑演示文稿的工具。', 'natural-writing':'优先找能保留原意、去掉套话的中文改稿工具。'
      };
      if (filtered.length && hints[task] && ui.sort==='recommend') {
        const note = document.createElement('p');
        note.className = 'match-note';
        note.id = 'task-hint';
        note.textContent = hints[task];
        document.getElementById('github-search-entry').after(note);
      }
    }
  }
  if (!filtered.length) {
    const hasOtherMatches = isDiscovery && !isRanking && ui.query &&
      (ui.industry || ui.purpose || ui.step || ui.category || ui.trust || ui.discoveryScope === 'curated' || ui.searchDirection) &&
      ScoutSearch.rank(scoped, ui.query).length;
    const empty = isRanking && !rankingRows.length
      ? (ui.radarTab==='fresh' ? '本期还没有带首次发现记录的新 Skill' : ui.radarTab==='niche' ? '本期没有符合条件的小众项目' : ui.radarTab === 'rising' ? '暂无达到涨星标准的 Skill' : '暂无可核对星数的 Skill')
      : hasOtherMatches ? '当前筛选无匹配' : '没有匹配的 Skill';
    const needsDirection = isDiscovery && !isRanking && !hasOtherMatches && ScoutSearch.needsClarification(ui.query);
    const clarifyChoices = needsDirection ? [['文档','整理文档'],['表格','处理表格'],['视频','制作视频'],['设计','做设计'],['自动化','做自动化']]
      .map(([query,label])=>`<button type="button" class="cat-pill" data-search-clarify="${query}">${label}</button>`).join(' ') : '';
    const discoveryEmptyHelp = hasOtherMatches
      ? `<p>全部用途里有 ${hasOtherMatches.toLocaleString('zh-CN')} 个相关 Skill。</p><button class="btn btn-secondary" id="btn-discovery-widen">查看全部匹配</button>`
      : needsDirection ? `<p>先选一个方向，或者补充你想做什么。</p><div class="col-pill-grid" role="group" aria-label="选择任务方向">${clarifyChoices}</div>`
      : ui.query ? '<p>可以补充要处理的材料、想要的成品或使用的平台。</p>' : '<p>试试调整筛选条件。</p>';
    if (emptyShelf) {
      const upload = isLibraryView && ui.libTab === 'private';
      const headline = isCollectionView ? '把相关 Skill 放进这个分组' : upload ? '收录你的第一个 Skill' :
        ui.libTab === 'saved' ? '还没有收藏' : '从第一个收藏开始';
      const help = isCollectionView ? '在卡片详情里选择这个分组，也可以批量加入。' :
        upload ? '粘贴链接、说明或截图，确认后就能在这里找到它。' : '在发现页点卡片右上角的书签，就能在这里找到它。';
      host.innerHTML = `<div class="empty-state personal-empty anim-in">
        ${isCollectionView ? ICONS.layers : upload ? ICONS.grid : ICONS.bookmark}
        <h3>${headline}</h3><p>${help}</p>
        ${upload ? '<button class="btn btn-primary btn-sm" id="btn-empty-ingest">收录 Skill</button>' :
          '<button class="btn btn-primary btn-sm" data-view="explore">去发现 Skill</button>'}
      </div>`;
      updateBatchBar();
      return;
    }
    host.innerHTML = `<div class="empty-state anim-in">
      <h3>${needsDirection ? '你想解决什么？' : empty}</h3>
      ${isDiscovery ? (!isRanking || rankingRows.length ? discoveryEmptyHelp : '') : `<button class="btn btn-secondary" id="btn-empty-reset">清除筛选</button>`}
    </div>`;
    updateBatchBar();
    return;
  }

  if (isDiscovery) for (const entry of entries) { // Includes alternate sources of a folded series.
    if (entry._searchRelated) discoveryDetails.set(entry.id, {related:entry._searchRelated, label:'同系列也匹配'});
  }
  const visible = display.slice(0, ui.pageLimit);
  const remaining = display.length - visible.length;
  host.innerHTML = '';

  if (ui.layout === 'list') {
    host.insertAdjacentHTML('beforeend', `<div class="list-view anim-in${isDiscovery ? ' discovery-list' : ''}">${visible.map(s => {
      if (s.series) return renderDiscoverySeries(s, true);
      const saved = isSaved(s.id), selected = ui.selectedIds.has(s.id);
      return `<div class="list-row${isDiscovery ? ' discovery-card-row' : ''}${selected ? ' selected-card' : ''}" data-row-id="${esc(s.id)}">
        <div class="list-name">
          ${ui.batchMode ? `<input type="checkbox" class="batch-cb" data-batch-id="${esc(s.id)}" aria-label="选择 ${esc(s.name)}" ${selected ? 'checked' : ''}>` : ''}
          <div class="card-heading"><strong>${esc(skillDisplayTitle(s))}</strong><span class="skill-original" title="${esc(s.name)}">${esc(s.name)}</span></div>
          ${renderGhStarPill(s)}
        </div>
        <div class="list-desc">${renderSkillIO(s)}${renderSkillPrompt(s)}</div>
        <div class="list-badges">${preferredSkillMark(s)}</div>
        <div class="list-ops">
          <button class="star-btn ${saved ? 'saved' : ''}" data-save="${esc(s.id)}" aria-label="${saved ? '取消收藏' : '收藏'}" aria-pressed="${saved}">${saved ? ICONS.bookmarkFill : ICONS.bookmark}</button>
          <button class="btn btn-ghost btn-xs" data-open-inspector="${esc(s.id)}">查看详情</button>
          <button class="btn btn-xs ${isDiscovery ? 'discovery-card-copy' : 'btn-ghost'}" data-copy-prompt="${esc(s.id)}">${skillPromptText(s) ? '复制给 AI' : '复制核对说明'}</button>
          <button class="btn btn-ghost btn-xs" data-quick-workflow="${esc(s.id)}">＋ 工作流</button>
          ${skillSourceLink(s)}
        </div>
      </div>`;
    }).join('')}</div>`);
  } else {
    host.insertAdjacentHTML('beforeend', `<div class="grid">${visible.map(skill =>
      skill.series ? renderDiscoverySeries(skill) : renderSkillCard(skill, {batch:ui.batchMode, discovery:isDiscovery})).join('')}</div>`);
  }

  if (remaining > 0) {
    host.insertAdjacentHTML('beforeend', `<div class="load-more-wrap"><button class="btn btn-secondary" id="btn-load-more">加载更多（剩余 ${remaining} 项）</button></div>`);
  }
  if (split) {
    const more = document.createElement('details');
    more.className = 'unverified-group';
    more.innerHTML = '<summary>另有 ' + candidates.length + ' 个候选，使用说明待核实</summary>' +
      '<p class="match-note">这些项目还缺少具体示例，使用前请先核对原文。</p><div class="grid"></div>';
    let index = 0;
    const button = document.createElement('button');
    button.className = 'btn btn-secondary btn-sm';
    button.textContent = '查看更多候选';
    function append() {
      const batch = candidates.slice(index,index+FIRST_PAGE_SIZE);
      index += batch.length;
      more.querySelector('.grid').insertAdjacentHTML('beforeend',batch.map(card=>renderSkillCard(card,{discovery:true})).join(''));
      button.hidden = index>=candidates.length;
      scheduleStars();
    }
    button.onclick = append;
    more.append(button);
    more.ontoggle = () => { if (more.open && !index) append(); };
    host.append(more);
  }
  updateBatchBar();
}

function updateBatchBar() {
  const bar = document.getElementById('batch-bar');
  const n = ui.selectedIds.size;
  document.getElementById('batch-count').textContent = `已选 ${n} 个 Skill`;
  bar.classList.toggle('show', ui.batchMode && n > 0);
}

// Cursor Spotlight Effect on Cards
document.addEventListener('pointermove', e => {
  const card = e.target.closest?.('.card:not(.discovery-card)');
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
  card.style.setProperty('--my', (e.clientY - r.top) + 'px');
});

// Inspector Drawer
let inspectorTrigger;
function openInspector(id) {
  scheduleStars();
  const full = allSkills();
  const byId = new Map(full.map(x => [x.id, x]));
  const s = byId.get(id); if (!s) return;
  const opening = ui.inspectorId === null;
  if (opening) inspectorTrigger = document.activeElement;
  ui.inspectorId = id;
  const drawer = document.getElementById('inspector-drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  const saved = isSaved(s.id);

  const catOptions = RAW_DATA.categories.map(c => `<option value="${esc(c)}" ${c === s.categoryV2 ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const subOptions = (SUBCATEGORIES[s.categoryV2] || [s.subcategoryV2]).map(sc => `<option value="${esc(sc)}" ${sc === s.subcategoryV2 ? 'selected' : ''}>${esc(sc)}</option>`).join('');

  const colPills = userState.collections.map(c => {
    const active = c.items.some(x => x.id === s.id);
    return `<button class="col-toggle-pill ${active ? 'active' : ''}" data-drawer-col="${esc(c.id)}">
      <span class="col-dot" style="background:${esc(c.color)}"></span>
      <span>${esc(c.name)}</span>
      <span>${active ? '✓' : '＋'}</span>
    </button>`;
  }).join('');

  const og = s.overlapGroupId ? OVERLAP_MAP.get(s.overlapGroupId) : null;
  const overlapHtml = og ? `
    <div class="drawer-section">
      <div class="drawer-section-title">功能相近的 Skill</div>
      <div class="compare-box">
        <div class="badges">
          ${og.memberIds.filter(mid => mid !== s.id).map(mid => {
            const m = byId.get(mid); if (!m) return '';
            return `<button class="badge b-cat" style="border:0;cursor:pointer;" data-open-inspector="${esc(mid)}">${esc(m.name)}</button>`;
          }).join('')}
        </div>
      </div>
    </div>
  ` : '';

  const variantsHtml = (s.variants && s.variants.length) ? `
    <div class="drawer-section">
      <div class="drawer-section-title">同名与副本（共 ${s.variantCount} 个）</div>
      <div class="variant-item">
        <div><strong>当前主版本：</strong><code>${esc(s.name)}</code></div>
        ${safeWebUrl(s.sourceUrl) ? `<a href="${esc(s.sourceUrl)}" target="_blank" rel="noopener">原文 ↗</a>` : ''}
      </div>
      ${s.variants.map(v => `<div class="variant-item">
        <div><code>${esc(v.name)}</code></div>
        ${safeWebUrl(v.sourceUrl) ? `<a href="${esc(v.sourceUrl)}" target="_blank" rel="noopener">查看 ↗</a>` : '<span style="color:var(--text-muted);font-size:11.5px;">未提供公开链接</span>'}
      </div>`).join('')}
    </div>
  ` : '';

  const title = skillDisplayTitle(s);
  const purpose = catalogSkillPurpose(s);
  const context = discoveryDetails.get(id);
  const evidence = discoveryRankingEvidence({...context, candidate:isManualRadarCandidate(s)});
  const suiteMembers = s.suiteId ? full.filter(other=>other.id !== s.id && other.suiteId === s.suiteId) : [];
  const related = context?.related?.length ? renderRelatedSkills(context.related, context.label)
    : renderRelatedSkills(suiteMembers, '同系列另有');
  drawer.innerHTML = `
    <div class="drawer-head">
      <div>
        <div class="badges" style="margin-bottom:7px;">
          ${renderGhStarPill(s)}
          ${preferredSkillMark(s)}
          ${s._private && s.ingestStatus === 'draft' ? '<span class="badge b-cat">草稿</span>' : ''}
        </div>
        <h3 id="inspector-title">${esc(title)}</h3>${title !== s.name ? `<div style="font-family:var(--mono);font-size:12px;color:var(--text-muted);margin-top:3px;">${esc(s.name)}</div>` : ''}
      </div>
      <button class="icon-btn" id="btn-close-drawer" aria-label="关闭">✕</button>
    </div>
    <div class="drawer-body">
      <div class="drawer-section">
        ${purpose ? `<p style="margin:0;font-size:14px;line-height:1.68;color:var(--text);">${esc(purpose)}</p>` : ''}
        ${renderSkillIO(s)}
        ${renderSkillTags(s)}
        ${renderSkillPrompt(s)}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn btn-primary btn-sm" data-copy-prompt="${esc(s.id)}">${skillPromptText(s) ? '复制给 AI' : '复制核对说明'}</button>
          <button class="btn btn-secondary btn-sm" id="btn-drawer-star" aria-pressed="${saved}">${saved ? ICONS.bookmarkFill : ICONS.bookmark} ${saved ? '已在个人库' : '收入个人库'}</button>
          <button class="btn btn-secondary btn-sm" id="btn-drawer-workflow">${ICONS.layers} 加入工作流</button>
          ${safeWebUrl(s.sourceUrl) ? `<a class="btn btn-secondary btn-sm" href="${esc(s.sourceUrl)}" target="_blank" rel="noopener">${githubEntry(s.sourceUrl) ? 'GitHub' : '来源'} ↗</a>` : ''}
          ${s._private && s.ingestStatus === 'draft' ? '<button class="btn btn-secondary btn-sm" id="btn-drawer-verify-draft">补充 GitHub 链接并核对</button>' : ''}
        </div>
      </div>

      ${evidence || related ? `<div class="drawer-section" data-drawer-discovery-context>
        <div class="drawer-section-title">榜单与相关 Skill</div>${evidence}${related}</div>` : ''}
      ${renderSkillNotes(s)}
      ${renderDailyStars(s.starHistory, true)}
      ${overlapHtml}

      <div class="drawer-section">
        <div class="drawer-section-title">个人分组</div>
        <div class="col-pill-grid">${colPills}<button type="button" class="col-toggle-pill" id="drawer-new-col">＋ 新建分组并加入</button></div>
      </div>

      ${variantsHtml}

      <div class="drawer-section">
        <div class="drawer-section-title">个人笔记</div>
        <div class="field"><textarea id="drawer-note" aria-label="个人笔记" placeholder="添加笔记">${esc(s._note)}</textarea></div>
      </div>

      <div class="drawer-section">
        <div class="drawer-section-title">用途分类</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="field"><label>大类</label><select id="drawer-cat">${catOptions}</select></div>
          <div class="field"><label>细分用途</label><select id="drawer-sub">${subOptions}</select></div>
        </div>
        <div style="display:flex;gap:8px;margin-top:4px;">
          <button class="btn btn-secondary btn-xs" id="btn-drawer-save-cat">保存分类</button>
          ${s._manual ? `<button class="btn btn-ghost btn-xs" id="btn-drawer-reset-cat">恢复自动分类</button>` : ''}
        </div>
      </div>
    </div>
    <div class="drawer-foot">
      ${s._private ? '<button class="btn btn-danger btn-sm" id="btn-drawer-del-priv">删除此上传</button>' : ''}
      <button class="btn btn-secondary btn-sm" id="btn-close-drawer-foot">完成</button>
    </div>
  `;

  backdrop.classList.add('open');
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');

  drawer.querySelector('#btn-close-drawer').onclick = closeInspector;
  drawer.querySelector('#btn-close-drawer-foot').onclick = closeInspector;
  drawer.querySelector('#btn-drawer-workflow').onclick = event => ScoutWorkshop.openSkillAttach(s.id, event.currentTarget);
  drawer.querySelector('#btn-drawer-star').onclick = () => { toggleSave(s.id); openInspector(s.id); };
  if (opening) drawer.querySelector('#btn-close-drawer').focus({preventScroll:true});
  const verifyDraft = drawer.querySelector('#btn-drawer-verify-draft');
  if (verifyDraft) verifyDraft.onclick = () => {
    closeInspector();
    showIngestModal('text', s.sourceUrl || '', s.id);
  };
  drawer.querySelector('#drawer-new-col').onclick = () => {
    if (!createCollection([s.id])) return;
    render(); openInspector(s.id);
  };
  drawer.querySelectorAll('[data-drawer-col]').forEach(btn => {
    btn.onclick = () => {
      let message;
      if (!commitPersonal(state=>{
        const col = state.collections.find(c => c.id === btn.dataset.drawerCol);
        if (!col) return false;
        if (col.items.some(x=>x.id===s.id)) {
          col.items = col.items.filter(x=>x.id!==s.id);
          message = '已从「' + col.name + '」移出';
        } else {
          col.items.push({kind:s._private ? 'private' : 'catalog',id:s.id});
          message = '已加入「' + col.name + '」';
        }
      })) return;
      render(); openInspector(s.id); toast(message);
    };
  });
  drawer.querySelector('#drawer-note').oninput = e => {
    const val = e.target.value.trim();
    const previous = userState.notes;
    userState.notes = {...previous};
    if (val) userState.notes[s.id] = val; else delete userState.notes[s.id];
    const saved = saveUserState();
    if (!saved) userState.notes = previous;
    e.target.setAttribute('aria-invalid',String(!saved));
    e.target.title = saved ? '笔记已保存' : '未保存，请先复制这段笔记';
  };
  drawer.querySelector('#drawer-cat').onchange = e => {
    const subs = SUBCATEGORIES[e.target.value] || ['其他'];
    drawer.querySelector('#drawer-sub').innerHTML = subs.map(sc => `<option value="${esc(sc)}">${esc(sc)}</option>`).join('');
  };
  drawer.querySelector('#btn-drawer-save-cat').onclick = () => {
    if (!commitPersonal(state=>{ state.manualOverrides[s.id] = { category: drawer.querySelector('#drawer-cat').value, subcategory: drawer.querySelector('#drawer-sub').value }; })) return;
    render(); openInspector(s.id); toast('已保存手动分类');
  };
  const resetBtn = drawer.querySelector('#btn-drawer-reset-cat');
  if (resetBtn) resetBtn.onclick = () => { if (!commitPersonal(state=>{delete state.manualOverrides[s.id];})) return; render(); openInspector(s.id); toast('已恢复自动分类'); };
  const delBtn = drawer.querySelector('#btn-drawer-del-priv');
  if (delBtn) delBtn.onclick = () => {
    if (!confirm(`确定删除「${s.name}」吗？`)) return;
    if (!commitPersonal(state=>{
      state.privateSkills = state.privateSkills.filter(x=>x.id!==s.id);
      state.collections.forEach(c=>{ c.items = c.items.filter(x=>x.id!==s.id); });
      state.savedIds = state.savedIds.filter(id=>id!==s.id);
      delete state.notes[s.id];
      delete state.manualOverrides[s.id];
    })) return;
    closeInspector(); render(); toast('已删除');
  };
}

function closeInspector() {
  if (ui.inspectorId === null) return;
  ui.inspectorId = null;
  document.getElementById('drawer-backdrop').classList.remove('open');
  const drawer = document.getElementById('inspector-drawer');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  if (inspectorTrigger?.isConnected) inspectorTrigger.focus({preventScroll:true});
  else if (ui.view === 'explore') searchInput.focus({preventScroll:true});
  inspectorTrigger = null;
  queueMicrotask(syncPersonal);
}
document.getElementById('drawer-backdrop').onclick = closeInspector;

// Modals
const modal = document.getElementById('modal');
function openModal(title, bodyHtml, footHtml = '') {
  modal.innerHTML = `<div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" onclick="document.getElementById('modal').close()">✕</button></div><div class="modal-body">${bodyHtml}</div>${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ''}`;
  modal.showModal();
}

function showIngestModal(defaultMode = 'text', initialInput = '', draftId = '') {
  let mode = defaultMode; // 'text' | 'image'
  let analyzed = null;

  openModal(draftId ? '核对 Skill 草稿' : '智能收录 Skill', `
    <div class="ing-tabs">
      <button class="ing-tab ${mode === 'text' ? 'active' : ''}" id="tab-ing-text">
        <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
        识别文字 / 链接
      </button>
      <button class="ing-tab ${mode === 'image' ? 'active' : ''}" id="tab-ing-image" ${draftId ? 'style="display:none"' : ''}>
        <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
        截图自动识别
      </button>
    </div>

    <div id="pane-ing-text" style="display:${mode === 'text' ? 'flex' : 'none'};flex-direction:column;gap:10px;">
      <div class="field">
        <textarea id="ing-raw-text" style="min-height:92px;" placeholder="直接粘贴 GitHub 链接、推荐文案或 Skill 名称，系统会自动找出它并生成中文标题、用途和分类…"></textarea>
      </div>
      <button class="btn btn-primary" id="btn-ing-analyze-text">自动识别并查找</button>
    </div>

    <div id="pane-ing-image" style="display:${mode === 'image' ? 'flex' : 'none'};flex-direction:column;gap:10px;">
      <label class="drop-zone" id="ing-drop-zone">
        <input type="file" id="ing-img-file" accept="image/*" hidden>
        <svg class="ic" style="width:26px;height:26px;color:var(--primary);" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
        <img class="preview-img" id="ing-image-preview" alt="待识别截图" hidden>
        <strong id="ing-image-caption" style="font-size:13.5px;">点击上传截图、拖拽图片，或直接 ⌘V 粘贴截图</strong>
        <span style="font-size:12px;color:var(--text-muted);">自动识别图中的 Skill 名称与 GitHub 链接，并匹配用途与分类</span>
      </label>
    </div>

    <div id="ing-result-host" aria-live="polite"></div>
  `, `
    <button class="btn btn-secondary" onclick="document.getElementById('modal').close()">取消</button>
    <button class="btn btn-primary" id="btn-ing-confirm" disabled>确认收入我的库</button>
  `);

  const tabText = modal.querySelector('#tab-ing-text');
  const tabImg = modal.querySelector('#tab-ing-image');
  const paneText = modal.querySelector('#pane-ing-text');
  const paneImg = modal.querySelector('#pane-ing-image');
  const rawInput = modal.querySelector('#ing-raw-text');
  const resultHost = modal.querySelector('#ing-result-host');
  const confirmBtn = modal.querySelector('#btn-ing-confirm');
  const dropZone = modal.querySelector('#ing-drop-zone');
  const imgFileInput = modal.querySelector('#ing-img-file');

  const caption = modal.querySelector('#ing-image-caption');
  const preview = modal.querySelector('#ing-image-preview');
  let imageUrl = '';
  let generation = 0;
  let activeController = null;
  function stopWork() {
    generation++;
    activeController?.abort();
    activeController = null;
    analyzed = null;
    confirmBtn.disabled = true;
    return generation;
  }

  function setStatus(message) {
    const status = document.createElement('p');
    status.className = 'ing-status';
    status.textContent = message;
    resultHost.replaceChildren(status);
  }

  const switchMode = next => {
    if (next === mode) return;
    stopWork();
    resultHost.replaceChildren();
    mode = next;
    tabText.classList.toggle('active', mode === 'text');
    tabImg.classList.toggle('active', mode === 'image');
    paneText.style.display = mode === 'text' ? 'flex' : 'none';
    paneImg.style.display = mode === 'image' ? 'flex' : 'none';
  };
  tabText.onclick = () => switchMode('text');
  tabImg.onclick = () => switchMode('image');

  function showSelection(item, matchedExisting, message, choices = [], selected = true, draft = null) {
    analyzed = selected ? { item, matchedExisting } : null;
    confirmBtn.disabled = !selected;
    confirmBtn.textContent = !selected ? '先选择一个 Skill' : draftId ? '更新草稿' : (matchedExisting ? '加入我的库' :
      (item.ingestStatus === 'draft' ? '保存为草稿' : '确认收入我的库'));
    resultHost.innerHTML = `
      <div class="ing-result-card">
        <div class="badges">
          <span class="badge ${item.ingestStatus === 'draft' ? 'b-cat' : 'b-github'}">${esc(message)}</span>
          <span class="badge b-cat">${esc(item.categoryV2)} / ${esc(item.subcategoryV2)}</span>
        </div>
        <h4>${esc(item.titleZh || item.name)}</h4>
        <p>${esc(item.summaryClean || '暂无用途说明')}</p>
        <div style="font-size:12px;color:var(--primary);">${esc(item.usageTip || '')}</div>
        ${safeWebUrl(item.sourceUrl) ? `<a href="${esc(item.sourceUrl)}" target="_blank" rel="noopener">查看来源 ↗</a>` : ''}
        ${choices.length > 1 ? '<div class="col-pill-grid" aria-label="可选匹配"></div>' : ''}
        ${draft ? '<button type="button" class="btn btn-ghost btn-xs" data-ingest-draft>都不合适，存为草稿</button>' : ''}
      </div>`;
    const chooser = resultHost.querySelector('.col-pill-grid');
    for (const choice of choices.length > 1 ? choices : []) {
      const pressed = selected && choice.id === item.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = pressed ? 'btn btn-primary btn-xs' : 'btn btn-secondary btn-xs';
      button.setAttribute('aria-pressed', String(pressed));
      button.textContent = choice.name + (parseIngestGitHub(choice.sourceUrl)?.repo
        ? ' · ' + parseIngestGitHub(choice.sourceUrl).repo : ' · ' + choice.categoryV2);
      button.onclick = () => {
        showSelection(choice, true, message, choices, true, draft);
        resultHost.querySelector('[aria-pressed="true"]')?.focus();
      };
      chooser.append(button);
    }
    if (draft) {
      resultHost.querySelector('[data-ingest-draft]').onclick = () => {
        showSelection(draft, false, '待核实 · 个人草稿');
        confirmBtn.focus();
      };
    }
  }

  async function analyzeRawText(raw, existingGeneration) {
    const text = String(raw || '').trim().slice(0, 4000);
    const run = existingGeneration ?? stopWork();
    if (generation !== run) return;
    if (!text) return setStatus('先粘贴名称、用途或 GitHub 链接。');
    setStatus('正在识别并查询目录…');
    const target = parseIngestGitHub(text);
    const containsExplicitHost = /(?:^|[\s(<（【])(?:https?:\/\/)?(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)\//i.test(text);
    const explicitLink = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)\/\S+$/i.test(text);
    if (draftId && (!target || !explicitLink || existingGeneration !== undefined)) {
      return setStatus('请粘贴一个 GitHub Skill 链接。');
    }
    const catalog = allSkills();
    let {matches, kind} = draftId ? {matches:[], kind:''} : findIngestMatches(catalog, text, target);
    if (target && !containsExplicitHost && !matches.length) {
      ({matches, kind} = findIngestMatches(catalog, text.replace('/', ' '), null));
    }
    if (matches.length) {
      let message = kind === 'entry' ? '已找到同一 Skill 入口' : kind === 'exact' ? '目录名称匹配' :
        kind === 'repo' ? '同仓库的 Skill' : kind === 'mentioned' ? '识别到 Skill 名称' : '按用途推荐，确认后收藏';
      if (matches.length > 1) message += ' · 可选具体条目';
      const draft = matches.length > 1 || kind === 'suggested'
        ? ingestDraft(text, containsExplicitHost || kind === 'repo' ? target : null, null) : null;
      showSelection(matches[0], true, message, matches.slice(0, 30), matches.length === 1, draft);
      return;
    }
    let verified = null;
    // Image content and prose stay local. Only standalone GitHub links may use the public content endpoint.
    if (target && explicitLink && existingGeneration === undefined) {
      const controller = new AbortController();
      activeController = controller;
      const timer = setTimeout(() => controller.abort(), 8000);
      try { verified = await lookupIngestSkill(target, controller.signal); }
      catch {} finally {
        clearTimeout(timer);
        if (activeController === controller) activeController = null;
      }
    }
    if (!modal.open || generation !== run) return;
    if (draftId && !verified) return setStatus('暂未核对到 SKILL.md。请检查链接后再试。');
    const item = ingestDraft(text, verified?.source || (containsExplicitHost ? target : null), verified);
    showSelection(item, false, verified ? '已找到 SKILL.md' : '待核实 · 个人草稿');
  }

  // Recognition stays in this browser. The worker and models load on demand.
  async function handleImageFile(file) {
    const run = stopWork();
    if (!file || !file.type.startsWith('image/')) return setStatus('请选择图片文件。');
    if (file.size > 12 * 1024 * 1024) return setStatus('请将截图缩小至 12 MB 以内后再识别。');
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = URL.createObjectURL(file);
    preview.src = imageUrl;
    preview.hidden = false;
    caption.textContent = '点击、拖拽或粘贴可更换截图';
    setStatus('正在识别截图中的文字与链接…');
    let timer;
    const controller = activeController = new AbortController();
    const fallback = message => {
      setStatus(message);
      const row = document.createElement('form');
      row.className = 'ocr-recovery';
      row.innerHTML = '<input aria-label="截图上的名称或链接" placeholder="直接输入截图上的名称或链接" required><button class="btn btn-secondary" type="submit">查找</button><button class="btn btn-ghost" type="button">重试识别</button>';
      row.onsubmit = event => { event.preventDefault(); analyzeRawText(row.querySelector('input').value); };
      row.lastElementChild.onclick = () => handleImageFile(file);
      resultHost.append(row);
    };
    try {
      const recognize = ScoutOCR.recognize(file,{signal:controller.signal,onProgress:message=>{
        if (modal.open && generation === run) setStatus(message);
      }});
      const text = await Promise.race([recognize, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR timeout')), 45000);
      })]);
      if (!modal.open || generation !== run) return;
      if (text.trim().length < 3) return fallback('没读出清晰文字，换张截图或直接查找。');
      await analyzeRawText(text, run);
    } catch {
      if (!modal.open || generation !== run) return;
      stopWork();
      fallback('本机识别未完成。截图已保留，可以直接查找或重试。');
    } finally {
      if (activeController === controller) activeController = null;
      clearTimeout(timer);
    }
  }

  modal.querySelector('#btn-ing-analyze-text').onclick = () => analyzeRawText(rawInput.value);
  rawInput.oninput = () => { stopWork(); resultHost.replaceChildren(); };
  rawInput.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
      e.preventDefault();
      analyzeRawText(rawInput.value);
    }
  };
  imgFileInput.onchange = e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleImageFile(file);
  };
  dropZone.ondragover = e => { e.preventDefault(); dropZone.classList.add('dragover'); };
  dropZone.ondragleave = () => dropZone.classList.remove('dragover');
  dropZone.ondrop = e => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    handleImageFile(e.dataTransfer?.files?.[0]);
  };
  const onPaste = e => {
    if (!modal.open || draftId) return;
    const image = Array.from(e.clipboardData?.items || []).find(it => it.type.startsWith('image/'));
    if (!image) return;
    e.preventDefault();
    switchMode('image');
    handleImageFile(image.getAsFile());
  };
  document.addEventListener('paste', onPaste);
  modal.addEventListener('close', () => {
    stopWork();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    document.removeEventListener('paste', onPaste);
  }, { once: true });

  confirmBtn.onclick = () => {
    if (!analyzed) return;
    const { item, matchedExisting } = analyzed;
    if (!commitPersonal(state=>{
      if (draftId) {
        const original = state.privateSkills.find(s => s.id === draftId && s.ingestStatus === 'draft');
        if (!original || item.ingestStatus !== 'source-confirmed') return false;
        Object.assign(original, { ...item, id: draftId });
      } else if (matchedExisting) {
        if (!isSaved(item.id)) state.savedIds.push(item.id);
      } else {
        const sameSource = item.sourceUrl && state.privateSkills.find(s => s.sourceUrl === item.sourceUrl);
        if (!sameSource) state.privateSkills.unshift(item);
        else if (sameSource.ingestStatus === 'draft' && item.ingestStatus === 'source-confirmed') {
          Object.assign(sameSource, { ...item, id: sameSource.id });
        }
      }
    })) return;
    modal.close();
    navigateView('library',{libTab:'all'});
    toast(`${item.ingestStatus === 'draft' ? '已保存草稿' : '已收录'}「${item.titleZh || item.name}」`);
  };

  if (initialInput) {
    rawInput.value = initialInput;
    analyzeRawText(initialInput);
  }
}

function createCollection(ids = []) {
  const name = prompt('分组名称，例如「动画短片」')?.trim();
  if (!name) return;
  const id = 'col_' + crypto.randomUUID();
  const privateIds = new Set(userState.privateSkills.map(skill=>skill.id));
  const items = [...new Set(ids)].map(id=>({id,kind:privateIds.has(id)?'private':'catalog'}));
  if (!commitPersonal(state=>state.collections.push({
    id,name,color:COL_COLORS[state.collections.length % COL_COLORS.length],items
  }))) return;
  updateRailPreference('groups','open');
  toast(items.length ? `已新建分组并加入 ${items.length} 项` : '已新建个人分组');
  return id;
}

function showAddToCollectionModal(skillIds, label) {
  if (!userState.collections.length) {
    if (createCollection(skillIds)) {
      if (ui.batchMode) { ui.selectedIds.clear(); ui.batchMode = false; }
      render();
    }
    return;
  }
  const rows = userState.collections.map(c =>
    `<label class="switch-label" style="padding:10px 12px;border:1px solid var(--border);border-radius:9px;justify-content:space-between;">
      <span style="display:flex;align-items:center;gap:8px;"><span class="col-dot" style="background:${esc(c.color)}"></span><strong>${esc(c.name)}</strong> <small style="color:var(--text-muted);">(${c.items.length})</small></span>
      <input type="checkbox" class="mass-col-cb" value="${esc(c.id)}">
    </label>`
  ).join('');
  openModal(`将 ${label} 加入分组`, `<div style="display:flex;flex-direction:column;gap:8px;">${rows}</div>`,
    `<button class="btn btn-secondary" onclick="document.getElementById('modal').close()">取消</button><button class="btn btn-primary" id="btn-mass-col-ok">确认加入</button>`);
  modal.querySelector('#btn-mass-col-ok').onclick = () => {
    const map = new Map(allSkills().map(s => [s.id, s]));
    let added = 0;
    if (!commitPersonal(state=>{
      modal.querySelectorAll('.mass-col-cb:checked').forEach(cb => {
        const col = state.collections.find(c => c.id === cb.value); if (!col) return;
        added++;
        const existing = new Set(col.items.map(x => x.id));
        skillIds.forEach(sid => { if (!existing.has(sid)) col.items.push({ kind: map.get(sid)?._private ? 'private' : 'catalog', id: sid }); });
      });
    })) return;
    modal.close();
    if (ui.batchMode) { ui.selectedIds.clear(); ui.batchMode = false; }
    render(); toast(added ? `已加入 ${added} 个分组` : '未选择合集');
  };
}

function openDiscovery(purpose = '', category = '', trust = '') {
  navigateView('explore', {purpose, category, trust, radarTab:'all'});
}
function openSuite(id) {
  if (!Object.hasOwn(RAW_DATA.suites,id)) return;
  navigateView('suites', {suiteBack:ui.view === 'explore' ? 'explore' : 'workshop', suiteFocus:id, suiteBackKey:currentRouteKey});
}
function openWorkflow(id) {
  if (id) ScoutWorkshop.open(id);
  if (ui.view === 'workshop') render();
  else navigateView('workshop');
}

function localGithubHit(row, full) {
  const key = radarEntryKey(row);
  const exact = full.find(skill => skill.id === row.id);
  if (exact) return exact;
  const covered = full.find(skill => skill.id === row.coveredId);
  if (row.unverified) return covered && !radarEntryKey(covered) ? covered : null;
  if (covered) return covered;
  if (!key) return null;
  const knownId = radarMatch(row,githubEntry(row.sourceUrl))?.id;
  return full.find(skill => skill.id === knownId || radarEntryKey(skill) === key);
}

function githubHitCard(row, sampledAt) {
  const source = githubEntry(row.sourceUrl);
  if (!source || !isId(row.id) || typeof row.name !== 'string' || !row.name.trim()) return null;
  if (!row.unverified) {
    const card = normalizeRadarItem(row,sampledAt,false);
    return card && {...card,_radarVisible:false,_starSampledAt:sampledAt,
      ...(Array.isArray(row.inputTags) && {inputTags:row.inputTags}),
      ...(Array.isArray(row.outputTags) && {outputTags:row.outputTags}),
      ...(typeof row.role === 'string' && {role:row.role}),
      ...(typeof row.estimated === 'boolean' && {estimated:row.estimated})};
  }
  const meta = predictSkillMeta(row.name,row.summaryClean,row.sourceUrl);
  return {
    id:row.id, name:row.name, titleZh:'查看 GitHub 相关项目', sourceUrl:row.sourceUrl, stars:row.stars,
    summaryClean:typeof row.summaryClean === 'string' ? row.summaryClean.slice(0,240) : '',
    categoryV2:meta.category, subcategoryV2:meta.subcategory, ecosystem:'GitHub', tags:[], variants:[],
    trustTier:'candidate', trustLabel:'GitHub 相关项目 · 待核实 SKILL.md', trustRank:1,
    _githubUnverified:true, _radarVisible:false, _starSampledAt:sampledAt
  };
}

async function queryGithubSkills(query, signal) {
  if (!githubLiveClient) throw new Error('GitHub 搜索暂时不可用。');
  if (githubCollecting) throw new Error('正在查找新 Skill，请稍后再搜索。');
  githubPickerRequests++;
  try { return await githubLiveClient.searchByQuery(query,{catalog:allSkills(),signal}); }
  finally { githubPickerRequests--; }
}

function resolveGithubSkill(row, sampledAt) {
  return localGithubHit(row,allSkills()) || githubHitCard(row,sampledAt);
}

function attachGithubSkill(row, sampledAt, commit) {
  const existing = localGithubHit(row,allSkills());
  const card = existing || githubHitCard(row,sampledAt);
  if (!card) return false;
  const {liveCrawled,savedIds} = userState;
  if (!existing) userState.liveCrawled = [...liveCrawled,card];
  if (!savedIds.includes(card.id)) userState.savedIds = [...savedIds,card.id];
  let done = false;
  try { done = commit(card) === true; return done; }
  finally {
    if (!done) { userState.liveCrawled = liveCrawled; userState.savedIds = savedIds; }
    else renderSidebar();
  }
}

function renderGithubSearch(localCount) {
  const launcher = document.getElementById('github-search-entry');
  const results = document.getElementById('github-search-results');
  const query = ui.view === 'explore' && ui.radarTab === 'all' ? ui.query : '';
  if (githubSearchRequest && githubSearchRequest.query !== query) {
    const request = githubSearchRequest;
    githubSearchRequest = null;
    request.record.loading = false;
    request.controller.abort();
  }
  launcher.hidden = !query || !githubLiveClient;
  if (launcher.hidden) {
    results.hidden = true;
    results.replaceChildren();
    launcher.replaceChildren();
    return;
  }
  const previousCount = Number(launcher.dataset.localCount || 0);
  const few = (localCount ?? previousCount) < 5;
  if (localCount !== undefined) launcher.dataset.localCount = localCount;
  const record = githubSearches.get(query);
  // Only an explicit click may send search terms to GitHub.
  const hits = record?.cards || [];
  const active = document.activeElement;
  const action = active?.dataset.githubAction, activeId = active?.dataset.githubHit;
  const link = githubExternalLink(record?.webUrl,'去 GitHub 网页直接查看该搜索结果');
  const label = query.length > 64 ? query.slice(0,63)+'…' : query;
  const caption = few ? `在 GitHub 实时搜索「${label}」相关 Skill` : `去 GitHub 找更多「${label}」 ↗`;
  launcher.classList.toggle('is-emphasized',few);
  launcher.innerHTML = `<div class="github-search-actions">
    <button id="btn-github-search" type="button" class="btn ${few ? 'btn-primary' : 'btn-ghost'} btn-sm" ${record?.loading || githubCollecting ? 'disabled' : ''}>${esc(record?.loading ? '正在搜索 GitHub…' : caption)}</button>
    ${hits.length ? `<button id="btn-github-results" type="button" class="btn btn-ghost btn-xs">查看联网结果（${hits.length}）↓</button>` : ''}
    ${link}
  </div><p role="status" ${few || record?.notice || record?.loading ? '' : 'hidden'}>${esc(record?.notice || (record?.loading ? '本地结果可继续使用。' :
    few ? '仅点击联网搜索时才发送关键词。请勿输入私人信息。' : ''))}</p>`;
  results.hidden = !hits.length;
  if (results.hidden) results.replaceChildren();
  else {
    const local = allSkills();
    const rendered = hits.map(row => {
      const existing = localGithubHit(row,local);
      const card = existing || githubHitCard(row,record.sampledAt);
      if (!card) return '';
      const saved = isSaved(card.id);
      const catalogBadge = existing && !existing._githubUnverified ? '<span class="badge b-cat">已在库中</span>' :
        row.unverified && row.coveredId ? '<span class="badge b-cat">同仓已有收录</span>' : '';
      const sourceBadge = row.unverified ? '<span class="badge b-suite">GitHub 相关项目（待核实 SKILL.md）</span>' :
        existing ? '' : '<span class="badge b-cat">GitHub 实时发现</span>';
      return `<article class="card skill-card discovery-card github-result-card" data-github-result="${esc(row.id)}">
        <div class="card-head"><div class="card-heading"><h3 class="card-title">${esc(skillDisplayTitle(card))}</h3>
          <span class="skill-original">${esc(row.repo || card.name)}</span></div>${renderGhStarPill(card)}</div>
        <div class="github-result-badges">${[catalogBadge,sourceBadge].join('')}</div>
        ${card._githubUnverified ? `<p class="card-desc">${esc(card.summaryClean || '打开项目主页核对说明和 Skill 文件。')}</p>` : renderSkillIO(card)+renderSkillPrompt(card)}
        <div class="card-actions"><div class="card-actions-left">
          ${[['copy','复制给 AI'],['save',saved ? '已收入个人库' : '收入我的 Skill 库'],['workflow','＋ 工作流']].map(([key,label])=>
            `<button type="button" class="btn btn-secondary btn-xs" data-github-hit="${esc(row.id)}" data-github-action="${key}" ${key==='save' && saved ? 'disabled' : ''}>${label}</button>`).join('')}
        </div>${skillSourceLink(card)}</div></article>`;
    }).join('');
    results.innerHTML = `<h3>本机实时搜索 · GitHub</h3><div class="grid">${rendered}</div>`;
  }
  if (active?.id === 'btn-github-search') document.getElementById(active.id)?.focus({preventScroll:true});
  if (action && activeId) results.querySelector(`[data-github-action="${CSS.escape(action)}"][data-github-hit="${CSS.escape(activeId)}"]`)?.focus({preventScroll:true});
}

async function searchGithubNow(restoreFocus = true) {
  const query = ui.query;
  if (!query || githubSearchRequest || githubCollecting || !githubLiveClient) return;
  const record = githubSearches.get(query) || {cards:[]};
  const controller = new AbortController();
  const request = {query,record,controller};
  githubSearchRequest = request;
  githubSearches.delete(query);
  githubSearches.set(query,record);
  if (githubSearches.size > 12) githubSearches.delete(githubSearches.keys().next().value);
  record.loading = true;
  record.notice = '';
  renderGithubSearch();
  try {
    const response = await queryGithubSkills(query,controller.signal);
    if (githubSearchRequest !== request) return;
    record.webUrl = response.webUrl;
    if (response.cards.length || !response.partial) {
      record.cards = response.cards;
      record.sampledAt = response.sampledAt || new Date().toISOString();
    }
    record.notice = response.cards.length ? `${response.cached ? '已显示缓存 · ' : ''}找到 ${response.cards.length} 个 GitHub 匹配。` :
      response.partial ? '部分 GitHub 来源暂时不可读，已保留上次结果。' : 'GitHub 本轮没有返回相关项目。';
    if (response.retryAt) record.notice += ' ' + githubFailureText({message:response.warning || 'GitHub 限制了余下请求。',retryAt:response.retryAt});
  } catch (error) {
    if (githubSearchRequest !== request) return;
    record.webUrl = error?.webUrl || githubLiveClient.webSearchUrl?.(query);
    record.notice = githubFailureText(error) + (record.cards.length ? ' 已保留上次结果。' : ' 本地结果可继续使用。');
  } finally {
    if (githubSearchRequest === request) {
      record.loading = false;
      githubSearchRequest = null;
      renderGithubSearch();
      if (restoreFocus && document.activeElement === document.body) document.getElementById('btn-github-search')?.focus({preventScroll:true});
    }
  }
}

function useGithubHit(id, action) {
  const record = githubSearches.get(ui.query);
  const hit = record?.cards.find(row=>row.id===id);
  if (!hit) return;
  const existing = localGithubHit(hit,allSkills());
  const card = existing || githubHitCard(hit,record.sampledAt);
  if (!card) return;
  if (action === 'copy') { copyGroupText(skillPromptText(card,true),'已复制'); return; }
  if (action === 'workflow') {
    if (attachGithubSkill(hit,record.sampledAt,skill=>ScoutWorkshop.quickAddSkill(skill.id))) openWorkflow();
    return;
  }
  const previous = userState.liveCrawled;
  if (!existing) userState.liveCrawled = [...previous,card];
  if (isSaved(card.id)) return;
  const saved = userState.savedIds;
  userState.savedIds = [...saved,card.id];
  if (!saveUserState()) {
    userState.savedIds = saved;
    userState.liveCrawled = previous;
    return;
  }
  toast('已收入我的 Skill 库');
  render();
}

function renderSearchMatches(full, text) {
  const host = document.getElementById('search-matches');
  const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const query = normalize(text);
  if (!query) { host.hidden = true; host.replaceChildren(); return; }
  const matches = (...values) => values.some(value => normalize(value).includes(query));
  const uploaded = full.filter(skill => skill._private);
  const notes = full.filter(skill => matches(skill._note)).map(skill => {
    const note = skill._note.normalize('NFKC').trim().replace(/\s+/g, ' ');
    const from = Math.max(0, note.toLowerCase().indexOf(query) - 12);
    const snippet = (from ? '…' : '') + note.slice(from, from + 42) + (from + 42 < note.length ? '…' : '');
    return {id:skill.id, title:skillDisplayTitle(skill) + ' · ' + snippet};
  });
  const groups = [
    ['工作流', 'data-search-workflow', workshopReady ? ScoutWorkshop.search(query) : []],
    ['个人分组', 'data-view', userState.collections.filter(group => matches(group.name)).map(group=>({id:'col:' + group.id,title:group.name}))],
    ['个人笔记', 'data-open-inspector', notes],
    ['我上传的', 'data-open-inspector', ScoutSearch.rank(uploaded, text).map(skill=>({id:skill.id,title:skillDisplayTitle(skill)}))],
    ['系列工具', 'data-open-suite', Object.values(RAW_DATA.suites).filter(suite=>matches(suite.name,suite.id,suite.description)).map(suite=>({id:suite.id,title:suite.name}))],
    ['用途', 'data-search-purpose', DISCOVERY_PURPOSES.filter(purpose=>matches(purpose.label, ...purpose.steps.map(step=>step.label)))
      .map(purpose=>({id:purpose.id,title:purpose.label}))]
  ];
  host.innerHTML = groups.filter(([, , rows])=>rows.length).map(([label, attribute, rows])=>
    `<div class="search-match-group"><strong>${label}</strong><div class="search-match-items" role="group" aria-label="${label}">` +
    rows.map(item=>`<button type="button" class="btn btn-secondary btn-xs" ${attribute}="${esc(item.id)}" title="${esc(item.title)}"><span>${esc(item.title)}</span></button>`).join('') +
    '</div></div>').join('');
  host.hidden = !host.childElementCount;
}

function toggleSave(id, btnEl) {
  const add = btnEl ? btnEl.getAttribute('aria-pressed') !== 'true' : !isSaved(id);
  if (!changeBookmarks([id],add)) { render(); return false; }
  toast(add ? '已收入我的 Skill 库' : '已移出个人库');
  render();
  if (btnEl) {
    const btn = document.querySelector('[data-save="'+CSS.escape(id)+'"]');
    btn?.classList.add('star-pop');
    btn?.focus({preventScroll:true});
  }
  return true;
}

async function copySkillPrompt(id) {
  const skill = allSkills().find(item => item.id === id);
  if (!skill) return;
  const text = skillPromptText(skill, true);
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  } catch {
    window.prompt('手动复制以下内容', text);
  }
}

// The public URL is independent of the current route, query and personal data.
const shareSite = document.getElementById('site-share');
const publicHome = document.querySelector('meta[property="og:url"]').content + '#explore';
const shareUrl = document.getElementById('share-site-url');
const shareStatus = document.getElementById('share-site-status');
shareUrl.addEventListener('click',()=>shareUrl.select());
document.getElementById('copy-site-link').addEventListener('click',async ()=>{
  try {
    await navigator.clipboard.writeText(publicHome);
    shareStatus.textContent = '链接已复制';
  } catch {
    shareUrl.focus();
    shareUrl.select();
    shareStatus.textContent = '请手动复制已选中的链接';
  }
});

// Global Click Delegation
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#btn-more-tools')) { setToolsOpen(moreTools.hidden); return; }
  if (!moreTools.hidden) setToolsOpen(false);
  if (t.closest('#btn-mobile-menu')) { setNavigationOpen(true); return; }
  if (t.closest('#btn-sidebar-close,#rail-shade')) { setNavigationOpen(false); return; }
  if (t.closest('#btn-sidebar-toggle')) {
    updateRailPreference('rail',railToggle.getAttribute('aria-expanded') === 'true' ? 'compact' : 'wide');
    return;
  }
  if (t.closest('#btn-group-toggle')) {
    updateRailPreference('groups',groupList.hidden ? 'open' : 'closed');
    return;
  }
  if (mobileRail.matches && t.closest('#more-tools button,#btn-ingest,#btn-share-site,[data-view]')) setNavigationOpen(false);
  if (t.closest('#btn-share-site')) {
    shareUrl.value = publicHome;
    shareStatus.textContent = '';
    shareSite.showModal();
    shareUrl.style.height = 'auto';
    shareUrl.style.height = (shareUrl.scrollHeight + 2) + 'px';
    return;
  }
  if (t.closest('#btn-connection')) { document.getElementById('github-settings').showModal(); return; }
  if (t.closest('#btn-settings-close')) { document.getElementById('github-settings').close(); return; }
  if (t.id === 'btn-theme' || t.closest('#btn-theme')) { toggleTheme(); return; }
  if (t.id === 'btn-ingest-img') { showIngestModal('image'); return; }
  if (t.id === 'btn-ingest' || t.closest('#btn-ingest,#btn-mobile-add') || t.id === 'btn-empty-ingest') { showIngestModal('text'); return; }
  if (t.id === 'btn-quick-ingest-go') { const el = document.getElementById('quick-ingest-input'); quickIngestInput(el?.value); return; }
  if (t.id === 'btn-trigger-radar' || t.closest('#btn-trigger-radar')) { collectGithubNow(); return; }
  if (t.id === 'btn-github-search') { searchGithubNow(); return; }
  if (t.id === 'btn-github-results') { document.getElementById('github-search-results').focus(); return; }
  const githubHit = t.closest('[data-github-hit]');
  if (githubHit) { useGithubHit(githubHit.dataset.githubHit,githubHit.dataset.githubAction); return; }
  if (t.id === 'btn-load-more') { ui.pageLimit += LOAD_MORE_SIZE; render(); return; }


  const radarTab = t.closest('[data-radartab]');
  if (radarTab) {
    const tab = radarTab.dataset.radartab;
    if (ui.radarTab !== tab) navigateView('explore', {radarTab:tab}, {restore:discoveryTabs.get(tab), holdScroll:true});
    document.querySelector('[data-radartab][aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  if (t.closest('#btn-return-ranking')) {
    const tab = ui.searchFromRanking;
    navigateView('explore', {radarTab:tab}, {restore:discoveryTabs.get(tab)});
    document.querySelector('[data-radartab][aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  if (t.closest('#btn-discovery-manual,#btn-close-manual')) {
    const open = !!t.closest('#btn-discovery-manual');
    if (ui.view !== 'explore') navigateView('explore',{radarManualOpen:open});
    else { ui.radarManualOpen = open; render(); }
    document.getElementById(open ? 'btn-close-manual' : 'btn-trigger-radar')?.focus();
    return;
  }
  const libTab = t.closest('[data-libtab]'); if (libTab) { ui.libTab = libTab.dataset.libtab; ui.category = ''; ui.subcategory = ''; render(); return; }

  const discoveryToggle = t.closest('#discovery-filter-toggle');
  if (discoveryToggle) {
    ui.discoveryFiltersOpen = !ui.discoveryFiltersOpen;
    // Extra categories and steps are computed only on demand. Refresh both
    // the choices and the sorting / batch controls on the very first click.
    render(true);
    document.getElementById('discovery-filter-toggle')?.focus({preventScroll:true});
    return;
  }
  const discoveryChoice = t.closest('#discovery-filters :is([data-purpose], [data-industry], [data-step])');
  if (discoveryChoice) {
    const key = Object.keys(discoveryChoice.dataset)[0];
    const choiceGroup = discoveryChoice.closest('.discovery-advanced') ? '#discovery-advanced' : '.discovery-quick-choices';
    ui[key] = discoveryChoice.dataset[key];
    if (key === 'purpose') ui.step = '';
    ui.pageLimit = FIRST_PAGE_SIZE;
    render();
    const selected = document.querySelector(`${choiceGroup} [data-${key}][aria-pressed="true"]`);
    (selected || document.getElementById('discovery-filter-toggle')).focus({preventScroll:true});
    return;
  }

  const clarify = t.closest('[data-search-clarify]');
  if (clarify) {
    resetFilters();
    searchInput.value = clarify.dataset.searchClarify;
    applySearchInput();
    searchInput.focus();
    return;
  }
  const direction=t.closest('[data-direction]');
  if(direction) {
    ui.searchDirection=direction.dataset.direction; ui.category=''; ui.subcategory=''; ui.pageLimit=FIRST_PAGE_SIZE;
    render(); document.querySelector('#search-directions [aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  const workflow = t.closest('[data-search-workflow]');
  if (workflow) { openWorkflow(workflow.dataset.searchWorkflow); return; }
  const purpose = t.closest('[data-search-purpose]');
  if (purpose) { openDiscovery(purpose.dataset.searchPurpose); return; }
  const viewBtn = t.closest('[data-view]');
  if (viewBtn) {
    if (viewBtn.matches('a') && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
    e.preventDefault();
    const view = viewBtn.dataset.view;
    if (view !== ui.view) navigateView(view, {}, {restore:view === 'explore' ? lastDiscoveryPage : null});
    return;
  }
  const layoutBtn = t.closest('[data-layout]');
  if (layoutBtn) {
    ui.layout = layoutBtn.dataset.layout;
    render();
    document.querySelector('[data-layout][aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  const catBtn = t.closest('[data-cat]'); if (catBtn) { ui.category = catBtn.dataset.cat; ui.subcategory = ''; ui.suiteFocus = ''; ui.pageLimit = FIRST_PAGE_SIZE; render(); return; }
  const subBtn = t.closest('[data-sub]'); if (subBtn) { ui.subcategory = subBtn.dataset.sub; ui.pageLimit = FIRST_PAGE_SIZE; render(); return; }
  const jumpCat = t.closest('[data-jump-cat]'); if (jumpCat) { openDiscovery('', jumpCat.dataset.jumpCat); return; }
  const jumpTrust = t.closest('[data-jump-trust]');
  if (jumpTrust) {
    const trust = jumpTrust.dataset.jumpTrust;
    if (trust === 'private') navigateView('library', {libTab:'private'});
    else openDiscovery('', '', trust);
    return;
  }
  const suite = t.closest('[data-open-suite]'); if (suite) { openSuite(suite.dataset.openSuite); return; }
  const suiteToCol = t.closest('[data-suite-to-col]');
  if (suiteToCol) {
    const sid = suiteToCol.dataset.suiteToCol;
    const ids = allSkills().filter(s => s.suiteId === sid).map(s => s.id);
    showAddToCollectionModal(ids, `套件「${RAW_DATA.suites[sid]?.name}」（${ids.length} 项）`); return;
  }
  if (t.id === 'btn-exit-suite') {
    if (ui.suiteBackKey && scoutRoutes.has(ui.suiteBackKey)) history.back();
    else navigateView(ui.suiteBack, {}, {restore:ui.suiteBack === 'explore' ? lastDiscoveryPage : null});
    return;
  }
  if (t.closest('#btn-discovery-widen')) {
    const query = ui.query;
    resetFilters();
    ui.query = query;
    ui.sort = 'recommend';
    searchInput.value = query;
    searchClear.classList.add('show');
    render();
    searchInput.focus({preventScroll:true});
    return;
  }
  if (t.id === 'btn-reset' || t.id === 'btn-empty-reset' || t.id === 'btn-discovery-reset') {
    if (t.id === 'btn-discovery-reset') ui.foldSuites = true;
    resetFilters(); render(); searchInput.focus({preventScroll:true}); return;
  }
  if (t.id === 'btn-batch-mode' || t.id === 'btn-discovery-batch') {
    ui.batchMode = !ui.batchMode;
    if (!ui.batchMode) ui.selectedIds.clear();
    render(); document.getElementById(t.id)?.focus({preventScroll:true}); return;
  }
  const batchCb = t.closest('[data-batch-id]');
  if (batchCb) { const id = batchCb.dataset.batchId; if (ui.selectedIds.has(id)) ui.selectedIds.delete(id); else ui.selectedIds.add(id); render(); return; }
  if (t.id === 'batch-clear') { ui.batchMode = false; ui.selectedIds.clear(); render(); return; }
  if (t.id === 'batch-star') {
    if (!changeBookmarks(ui.selectedIds,true)) return; toast(`已批量收入个人库 ${ui.selectedIds.size} 项`);
    ui.selectedIds.clear(); ui.batchMode = false; render(); return;
  }
  if (t.id === 'batch-add-col') { showAddToCollectionModal([...ui.selectedIds], `选中的 ${ui.selectedIds.size} 个 Skill`); return; }

  const saveBtn = t.closest('[data-save]'); if (saveBtn) { e.stopPropagation(); toggleSave(saveBtn.dataset.save, saveBtn); return; }
  const copyBtn = t.closest('[data-copy-prompt]'); if (copyBtn) { e.stopPropagation(); copySkillPrompt(copyBtn.dataset.copyPrompt); return; }
  const workflowBtn = t.closest('[data-quick-workflow]');
  if (workflowBtn) {
    if (ScoutWorkshop.quickAddSkill(workflowBtn.dataset.quickWorkflow)) openWorkflow();
    return;
  }
  const inspBtn = t.closest('[data-open-inspector]'); if (inspBtn) { openInspector(inspBtn.dataset.openInspector); return; }
  const listRow = t.closest('[data-row-id]'); if (listRow && !t.closest('button,input,details')) { openInspector(listRow.dataset.rowId); return; }

  if (t.closest('#btn-new-col')) {
    const id = createCollection();
    if (id) { setNavigationOpen(false); navigateView('col:' + id); }
    return;
  }
  if (t.id === 'btn-col-rename') {
    const col = userState.collections.find(c => c.id === t.dataset.id);
    const next = col && prompt('修改分组名称：', col.name);
    if (next && next.trim()) { if (!commitPersonal(state=>{ state.collections.find(c=>c.id===col.id).name = next.trim(); })) return; render(); toast('已重命名分组'); }
    return;
  }
  if (t.id === 'btn-col-delete') {
    if (t.dataset.id && confirm('确定删除这个分组吗？（里面的 Skill 不会被删除）')) {
      if (!commitPersonal(state=>{ state.collections = state.collections.filter(c => c.id !== t.dataset.id); })) return;
      navigateView('library',{libTab:'all'}); toast('已删除分组');
    }
    return;
  }
  if (t.id === 'btn-col-copy-prompt') {
    const col = userState.collections.find(c => c.id === t.dataset.id); if (!col) return;
    const members = getScopedSkills(allSkills());
    const lines = members.map((m, i) => `${i + 1}. ${m.name}（${m.categoryV2} / ${m.subcategoryV2}）：${m.summaryClean}`).join('\n');
    copyGroupText(`以下是我的「${col.name}」Skill 清单（共 ${members.length} 项）：\n${lines}`,'已复制分组指令');
    return;
  }
  if (t.id === 'btn-col-share') {
    const col = userState.collections.find(c => c.id === t.dataset.id); if (!col) return;
    const members = getScopedSkills(allSkills());
    const file = shareableCollection(members);
    const skipped = members.length - file.publicSkills.length;
    if (!file.publicSkills.length) { toast('分组里暂无可分享的公开 Skill'); return; }
    downloadJson(file,'拾技-公开技能分组.json');
    toast(skipped ? `已导出公开 Skill，跳过 ${skipped} 项个人或未公开内容` : '已导出公开 Skill，未包含分组名和笔记');
    return;
  }
  if (t.closest('#btn-export,#btn-backup')) {
    if (protectSavedState) {
      if (persistedState === null) { toast('浏览器未允许读取存档，请检查存储权限'); return; }
      downloadJson(persistedState,'拾技-原始存档.json');
      toast('已下载原始存档，未覆盖原数据'); return;
    }
    downloadJson({ app:'skill-scout-v5', exportedAt:new Date().toISOString(), ...personalSnapshot(userState) },'拾技-个人库和工作流备份.json');
    toast('已导出完整备份 JSON'); return;
  }
  if (t.id === 'btn-radar-retry') fetchLiveGithubRadar();
  if (t.closest('#btn-import,#btn-restore')) document.getElementById('input-import').click();
});

document.getElementById('github-settings').addEventListener('close',()=>{
  document.getElementById('github-token').value = '';
  if (!mobileRail.matches) moreButton.focus({preventScroll:true});
});
document.addEventListener('focusin', event => {
  if (!moreTools.hidden && !event.target.closest('#more-tools,#btn-more-tools')) setToolsOpen(false);
});
if (!/Mac|iPhone|iPad/.test(navigator.platform)) document.querySelector('.search-input-box kbd').textContent = 'Ctrl K';
const searchInput = document.getElementById('search-input'), searchClear = document.getElementById('search-clear');
const routeFields = ['view','radarTab','radarNiche','radarManualOpen','searchFromRanking','industry','purpose','step',
  'discoveryScope','discoveryFiltersOpen','foldSuites','layout','sort','category','subcategory','trust','eco',
  'query','searchDirection','pageLimit','libTab','suiteFocus','suiteBack','suiteBackKey'];
const scoutRoutes = new Map(), discoveryTabs = new Map();
let currentRouteKey = 1, nextRouteKey = 1, lastDiscoveryPage;
history.scrollRestoration = 'manual';
history.replaceState({...history.state, scoutRouteKey:currentRouteKey}, '');

function routeHash() {
  if (ui.view === 'explore') return ui.radarTab === 'all' ? 'explore' : 'explore-' + ui.radarTab;
  if (ui.view === 'suites' && ui.suiteFocus) return 'suite/' + encodeURIComponent(ui.suiteFocus);
  return ui.view.startsWith('col:') ? 'library' : ui.view;
}

function captureRoute() {
  const state = {values:Object.fromEntries(routeFields.map(key=>[key,ui[key]])), scrollY:window.scrollY};
  scoutRoutes.set(currentRouteKey, state);
  if (ui.view === 'explore') {
    lastDiscoveryPage = state;
    discoveryTabs.set(ui.radarTab, state);
  }
}

function renderRoute(scrollY = 0) {
  queueMicrotask(syncPersonal);
  searchInput.value = ui.query;
  searchClear.classList.toggle('show', Boolean(ui.query));
  render();
  scheduleRadarRefresh();
  window.scrollTo(0, scrollY);
}

function navigateView(view, fields = {}, {restore, holdScroll} = {}) {
  if (document.body.hasAttribute('data-nav-open')) setNavigationOpen(false);
  captureRoute();
  const currentScroll = window.scrollY;
  if (ui.inspectorId) closeInspector();
  resetFilters();
  Object.assign(ui, {view, radarTab:'all', radarNiche:false, radarManualOpen:false, searchFromRanking:'', suiteFocus:'', suiteBackKey:null,
    batchMode:false, selectedIds:new Set()}, restore?.values || {}, fields);
  currentRouteKey = ++nextRouteKey;
  const url = new URL(location.href);
  url.hash = routeHash();
  history.pushState({...history.state, scoutRouteKey:currentRouteKey}, '', url);
  renderRoute(holdScroll ? currentScroll : restore?.scrollY);
}

window.addEventListener('popstate', event => {
  setNavigationOpen(false,false);
  const key = event.state?.scoutRouteKey;
  if (key === currentRouteKey) return;
  captureRoute();
  if (ui.inspectorId) closeInspector();
  const previous = scoutRoutes.get(key);
  currentRouteKey = key || ++nextRouteKey;
  if (!key) history.replaceState({...history.state, scoutRouteKey:currentRouteKey}, '');
  resetFilters();
  Object.assign(ui, {radarTab:'all', radarNiche:false, radarManualOpen:false, searchFromRanking:'', suiteFocus:'', suiteBackKey:null,
    batchMode:false, selectedIds:new Set()}, previous?.values || routeFromHash());
  renderRoute(previous?.scrollY);
});

function resetFilters() {
  Object.assign(ui, { discoveryScope:'auto', industry:'', purpose:'', step:'', category:'', subcategory:'', query:'', searchDirection:'', trust:'', eco:'', pageLimit:FIRST_PAGE_SIZE });
  searchInput.value = '';
  searchClear.classList.remove('show');
}
function applySearchInput() {
  const query = searchInput.value.trim();
  if (query && ui.view === 'explore' && ui.radarTab !== 'all') {
    navigateView('explore', {radarTab:'all', query, searchFromRanking:ui.radarTab, sort:'recommend'}, {holdScroll:true});
    searchInput.focus({preventScroll:true});
    return;
  }
  if (ui.query === query) return;
  ui.query = query;
  if (ui.view === 'explore') ui.sort = 'recommend';
  ui.searchDirection = '';
  ui.pageLimit = FIRST_PAGE_SIZE;
  searchClear.classList.toggle('show', Boolean(query));
  render();
}
searchInput.addEventListener('focus', loadSearchDescriptions, {passive:true});

searchInput.addEventListener('input', event => { if (!event.isComposing) applySearchInput(); });
searchInput.addEventListener('compositionend', applySearchInput);
searchClear.addEventListener('click', () => {
  searchInput.value = ''; ui.searchDirection = ''; ui.query = ''; ui.pageLimit = FIRST_PAGE_SIZE;
  searchClear.classList.remove('show');
  render();
  if (ui.view === 'explore') searchInput.focus({preventScroll:true});
});
document.getElementById('discovery-filters').addEventListener('change', event => {
  const {id, checked} = event.target;
  if (id === 'discovery-curated') {
    ui.discoveryScope = checked ? (ui.query ? 'curated' : 'auto') : (ui.query ? 'auto' : 'all');
    ui.trust = '';
  } else if (id === 'discovery-fold') {
    ui.foldSuites = checked;
  } else return;
  ui.pageLimit = FIRST_PAGE_SIZE;
  render();
  document.getElementById(id)?.focus({preventScroll:true});
});
document.getElementById('discovery-nav').addEventListener('change', event => {
  if (event.target.id !== 'filter-radar-niche') return;
  ui.radarNiche = event.target.checked;
  ui.pageLimit = FIRST_PAGE_SIZE;
  render();
  document.getElementById('filter-radar-niche')?.focus({preventScroll:true});
});
document.getElementById('sort-select').addEventListener('change', e => { ui.sort = e.target.value; render(); });
document.getElementById('filter-trust').addEventListener('change', e => { ui.trust = e.target.value; ui.pageLimit = FIRST_PAGE_SIZE; render(); });
document.getElementById('filter-eco').addEventListener('change', e => { ui.eco = e.target.value; ui.pageLimit = FIRST_PAGE_SIZE; render(); });
document.getElementById('input-import').addEventListener('change', async event => {
  const input = event.target;
  const file = input.files?.[0];
  if (!file) return;
  const priorVersion = persistedState;
  try {
    const data = JSON.parse(await file.text());
    if (!workshopReady && (data?.workflows?.length || data?.app==='skill-scout-workflow')) { toast('请等工坊加载完成后再导入工作流'); return; }
    if (data?.app === globalThis.ScoutWorkshop?.shareApp && data?.app) {
      if (ScoutWorkshop.importTemplate(data)) openWorkflow();
      return;
    }
    if (data?.app === 'skill-scout' && Array.isArray(data.publicSkills) && typeof data.collection === 'string') {
      const publicIds = new Set(getPublicSkills().map(s=>s.id));
      const ids = [...new Set(data.publicSkills.map(s=>s?.id).filter(id=>publicIds.has(id)))];
      if (!ids.length) { toast('分享文件里没有可识别的公开 Skill'); return; }
      const id = 'col_' + crypto.randomUUID();
      const over = data.publicSkills.length - ids.length;
      const name = data.collection.trim() || '分享分组';
      if (!commitPersonal(state=>state.collections.push({id,name,color:COL_COLORS[userState.collections.length % COL_COLORS.length],items:ids.map(id=>({id,kind:'catalog'}))}))) return;

      updateRailPreference('groups','open');
      navigateView('col:' + id);
      toast(over ? `已导入 ${ids.length} 项，${over} 项在当前库未找到` : `已新建「${name}」分组`);
      return;
    }
    if (!['skill-scout-v3','skill-scout-v5'].includes(data?.app)) throw Error('unexpected file');
    const next = validateBackup(data);
    if (!confirm('恢复完整备份会替换当前收藏、上传、分组、备注和工作流，确定恢复？')) return;
    const serialized = JSON.stringify(personalSnapshot(next));
    try {
      if (localStorage.getItem(STORAGE_KEY) !== priorVersion) {
        toast('其他页面更新了个人库，请刷新后重新选择备份'); return;
      }
      localStorage.setItem(STORAGE_KEY,serialized);
    }
    catch { toast('恢复失败，浏览器无法保存数据'); return; }
    userState=withRadar(next); persistedState=serialized; protectSavedState=false; storageWarning='';
    navigateView('library',{libTab:'all'});
    toast('已恢复完整备份');
  } catch { toast('无法识别此文件，个人库已保留'); }
  finally { input.value=''; }
});
document.addEventListener('keydown', e => {
  if (e.isComposing || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (!moreTools.hidden) { setToolsOpen(false); moreButton.focus(); return; }
    if (document.body.hasAttribute('data-nav-open')) { setNavigationOpen(false); return; }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    setNavigationOpen(false,false);
    e.preventDefault();
    if (ui.view !== 'explore') navigateView('explore', {radarTab:'all'}, {restore:discoveryTabs.get('all')});
    else if (ui.inspectorId) closeInspector();
    searchInput.scrollIntoView({block:'nearest'});
    searchInput.focus({preventScroll:true});
    searchInput.select();
  } else if (e.key === 'Escape' && ui.inspectorId) closeInspector();
});

document.getElementById('btn-discovery-search').addEventListener('click', () => {
  applySearchInput();
  searchInput.focus({preventScroll:true});
});

const githubTokenForm = document.getElementById('github-token-form');
const githubTokenInput = document.getElementById('github-token');
const githubTokenFeedback = document.getElementById('github-token-feedback');
function updateGithubTokenIndicator() {
  const configured = Boolean(githubLiveClient?.getToken?.());
  document.getElementById('github-token-indicator').textContent = configured ? ' · 已配置' : '';
  document.getElementById('github-token-clear').disabled = !configured;
}
function configureGithubToken(value) {
  let message;
  try {
    const saved = value === null ? githubLiveClient.clearToken() : githubLiveClient.setToken(value.trim());
    message = value === null ? (saved === false ? '浏览器暂时无法清除 Token。' : '已清除 Token，后续使用匿名请求。') :
      saved === false ? '浏览器无法持久保存，Token 仅在本页生效。' : '已保存在此浏览器。GitHub 会在下一次请求时验证。';
  } catch (error) {
    message = /[\u3400-\u9fff]/.test(error?.message || '') ? error.message : '浏览器暂时无法修改 Token。';
  }
  updateGithubTokenIndicator();
  return message;
}
githubTokenForm.addEventListener('submit',event => {
  event.preventDefault();
  githubTokenFeedback.textContent = configureGithubToken(githubTokenInput.value);
  githubTokenInput.value = '';
});
document.getElementById('github-token-clear').addEventListener('click', () => {
  githubTokenFeedback.textContent = configureGithubToken(null);
  githubTokenInput.value = '';
});
updateGithubTokenIndicator();

searchInput.addEventListener('keydown', event => {
  if (ui.view !== 'explore' || event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  applySearchInput();
});

let workshopReady = false;
let workshopFailed = false;
function renderWorkshopView() {
  const host = document.getElementById('content-host');
  if (workshopReady) return ScoutWorkshop.render(host);
  host.innerHTML = '<div class="workshop-wait" role="status">' +
    (workshopFailed ? '工坊暂时无法打开，原工作流未改动。<button class="btn btn-secondary" id="retry-workshop">重新加载</button>' : '正在准备工作流…') +
    '<a href="#explore">返回发现页</a></div>';
  host.querySelector('#retry-workshop')?.addEventListener('click',()=>location.reload());
}
document.addEventListener('click',event=>{
  if (!workshopReady && event.target.closest('[data-quick-workflow],#btn-drawer-workflow,[data-github-action="workflow"],[data-search-workflow],#build-goal')) {
    event.stopImmediatePropagation();
    event.preventDefault();
    toast(workshopFailed ? '工坊暂时不可用，请刷新重试。搜索和收藏仍可使用。' : '正在加载工坊，请稍后再试');
  }
},true);
function startWorkshop() {
  if (workshopReady) return;
  try {
    if (!globalThis.ScoutWorkshop || !globalThis.ScoutWorkflowAudit || !globalThis.ScoutWorkflowRecipes) throw Error('workflow scripts');
    userState.workflows = ScoutWorkshop.validateWorkflows(userState.workflows);
    ScoutWorkshop.init({
  getSkills: allSkills, getPublicSkills, skillTitle: skillDisplayTitle, skillPurpose: skillDisplayPurpose,
  skillProfile(skill) {
    if (skill._githubUnverified) return {input:'待核实',output:'待核实',inputTags:[],outputTags:[],role:'research',estimated:true};
    const profile = skillWorkflowProfile(skill);
    const tags = list => Array.isArray(list) && list.filter(tag=>Object.hasOwn(skillTagLabels,tag));
    const inputTags = tags(skill.inputTags), outputTags = tags(skill.outputTags);
    return {...profile,
      ...(inputTags?.length && {inputTags}), ...(outputTags?.length && {outputTags}),
      ...(skill.role && {role:skill.role}), ...(typeof skill.estimated === 'boolean' && {estimated:skill.estimated})};
  },
  skillPrompt: skillPromptText, tagLabel: tag => skillTagLabels[tag] || tag,
  github:githubLiveClient && {search:queryGithubSkills,resolve:resolveGithubSkill,attach:attachGithubSkill,
    errorText:githubFailureText,webUrl:githubLiveClient.webSearchUrl,
    tokenConfigured:()=>Boolean(githubLiveClient.getToken()),configureToken:configureGithubToken},
  isPersonal: skill => Boolean(skill._private || isSaved(skill.id)),
  overlapGroup: skill => skill.overlapGroupId || OVERLAP_BY_SKILL.get(skill.id),
  getResources: () => RESOURCES, openImport: () => document.getElementById('input-import').click(),
  openSkill: openInspector, stars: renderGhStarPill, notify: toast, copy: copyGroupText, download: downloadJson,
  getWorkflows: () => userState.workflows || [],
  saveWorkflows(workflows) {
    const previous = userState.workflows;
    userState.workflows = workflows;
    if (saveUserState()) return true;
    userState.workflows = previous;
    return false;
  },
  onCountChange: () => renderSidebar()
    });
    workshopReady = true;
  } catch {
    workshopFailed = true;
    if (globalThis.ScoutWorkshop && globalThis.ScoutWorkflowRecipes && globalThis.ScoutWorkflowAudit) {
      protectSavedState = true;
      storageWarning = '工作流格式异常，已保护原数据。请导出备份。';
    }
  }
  if (ui.view === 'workshop' || ui.query) render();
  if (protectSavedState) toast(storageWarning);
}
window.addEventListener('DOMContentLoaded',startWorkshop,{once:true});

window.addEventListener('scroll', scheduleStars, {passive:true,capture:true});
window.addEventListener('focus', scheduleStars);
try {
  const data = JSON.parse(localStorage.getItem(RADAR_CACHE));
  if (data) applyRadarSnapshot(data);
  // The timestamp is still validated against the network on every visit.
} catch { /* A damaged cache never invalidates personal data. */ }
window.finishPreview?.();
delete document.documentElement.dataset.scoutLoading;
delete document.documentElement.dataset.scoutStart;
if (ui.view === 'explore' && searchInput.value.trim()) applySearchInput();
else render();
scheduleRadarRefresh();
if (canReadRadar) {
  const refreshVisibleRadar = () => {
    if (document.hidden) return;
    updateRadarClock();
    scheduleRadarRefresh();
  };
  window.addEventListener('focus', refreshVisibleRadar);
  document.addEventListener('visibilitychange', refreshVisibleRadar);
  setInterval(refreshVisibleRadar, 60 * 1000);
}

// Reuse the public shell on a slow return visit. Always read live data separately.
if ('serviceWorker' in navigator && (
  (location.origin === 'https://hans576.github.io' && location.pathname.startsWith('/shiji-skill-scout-pages/')) ||
  ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
)) {
  navigator.serviceWorker.addEventListener('message',event=>{
    if (event.data?.type === 'scout:update-ready') toast('新版已就绪，刷新即可使用');
  });
  const prepareReturnVisit = () => {
    navigator.serviceWorker.register('./scout-worker.js',{scope:'./',updateViaCache:'none'}).catch(()=>{});
  };
  if (document.readyState === 'complete') prepareReturnVisit();
  else window.addEventListener('load',prepareReturnVisit,{once:true});
}
