// Publication is opt-in. A backup copied into site/ must never become a
// downloadable asset, even when no part of the UI links to it.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const assets = new Set([
  '.nojekyll', 'index.html', 'app.js', 'catalog-data.js', 'catalog-search-data.js',
  'data/radar.json', 'discovery-compass.webp', 'discovery-hero.css', 'discovery-particles.js',
  'discovery.js', 'home.css', 'live-github.js', 'ocr.js', 'scout-mark-coral.png',
  'scout-mark.svg', 'scout-worker.js', 'search.js', 'skill-card-copy.js', 'skill-labels.js',
  'workflow-audit.js', 'workflow-presets.js', 'workflows.css', 'workflows.js',
  'samples/ppt-master/one-slide.pptx', 'samples/ppt-master/one-slide.svg',
  'ocr/LICENSE-tesseract-core.txt', 'ocr/LICENSE-tesseract-js.txt', 'ocr/THIRD-PARTY-NOTICES.txt',
  'ocr/chi_sim.traineddata.gz', 'ocr/eng.traineddata.gz', 'ocr/tesseract-core-lstm.wasm.js',
  'ocr/worker.min.js', 'ocr/worker.min.js.LICENSE.txt'
]);
const folders = new Set(['data', 'samples', 'samples/ppt-master', 'ocr']);
const privateText = /(?:^|[\s"'(=])(?:file:\/\/\/[^\s]|\/(?:Users|home)\/[\w.-]+\/|[a-z]:\\+Users\\+)|gh[pousr]_[a-z0-9]{30,}|github_pat_[\w]{38,}|\bsk-[a-z0-9_-]{32,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i;
const privateField = /^(?:savedIds|favorites?|bookmarks?|collections?|groups|uploads?|privateSkills|manualOverrides|liveCrawled|notes?|workflows?|personal|_?private|userState|localPath|installedPath|token|githubToken|apiKey|accessToken|password|secret)$/i;

export function checkAssets(site, folder = '') {
  for (const entry of readdirSync(join(site, folder), {withFileTypes:true})) {
    const file = folder ? folder + '/' + entry.name : entry.name;
    if (entry.isDirectory() && folders.has(file)) {
      checkAssets(site, file);
      continue;
    }
    assert.ok(entry.isFile() && assets.has(file), 'Unexpected file or symlink in site/');
    if (!/\.(?:png|webp|pptx|gz)$/.test(file)) {
      const text = readFileSync(join(site, file), 'utf8');
      // Do not echo matching text to the public Actions log.
      assert.ok(!privateText.test(text), 'Local path or possible credential in ' + file);
    }
  }
}

function checkFields(value) {
  if (typeof value === 'string') {
    assert.ok(!privateText.test(value) && !/本机盘点|local-installed/.test(value), 'Private source in public data');
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      assert.ok(!privateField.test(key), 'Personal field in public data');
      checkFields(value[key]);
    }
  }
}

function publicUrl(value, github = true) {
  const url = typeof value === 'string' && URL.canParse(value) && new URL(value);
  assert.ok(url && url.protocol === 'https:' && !url.username && !url.password &&
    !url.search && !url.hash && !url.port &&
    (github ? ['github.com','raw.githubusercontent.com'].includes(url.hostname) &&
      /^\/[\w.-]+\/[\w.-]+(?:\/|$)/.test(url.pathname) : /\.[a-z]{2,}$/.test(url.hostname)),
    'Expected public HTTPS source without credentials or query parameters');
}

function checkSource(skill) {
  // Some publicly sourced skills retain historical IDs used in saved
  // workflows. Validate the source itself rather than the spelling of an ID.
  for (const entry of [skill, ...(skill.variants || [])]) {
    assert.ok(['verified','github','community','candidate'].includes(entry.trustTier), 'Non-public trust tier');
    publicUrl(entry.sourceUrl);
    for (const url of entry.sourceAliases || []) publicUrl(url);
    if (entry.skillNotes?.sourceUrl) publicUrl(entry.skillNotes.sourceUrl);
  }
}

export function checkCatalog(catalog) {
  checkFields(catalog);
  const ids = new Set(catalog.skills.map(s => s.id));
  assert.ok(ids.size && ids.size === catalog.skills.length && [...ids].every(id => typeof id === 'string' && id.length),
    'Missing or duplicate public skills');
  const checkIds = list => assert.ok(list.every(id => ids.has(id)), 'Unknown public skill reference');
  catalog.skills.forEach(checkSource);
  for (const book of catalog.playbooks) for (const stage of book.steps) {
    checkIds(stage.skillIds);
    checkIds(stage.bestPickIds);
  }
  for (const group of catalog.overlapGroups) checkIds([...group.memberIds, group.recommendedId]);
  for (const resource of catalog.resources) {
    publicUrl(resource.url, false);
    checkIds(resource.memberIds || []);
  }
  return ids;
}

export function checkSupplementaryData(site, ids) {
  const read = file => readFileSync(join(site, file), 'utf8');
  const descriptions = /^ScoutSearch\.setOriginalDescriptions\(([\s\S]+)\);\s*$/.exec(read('catalog-search-data.js'));
  assert.ok(descriptions, 'Missing public search data');
  const originals = JSON.parse(descriptions[1]);
  checkFields(originals);
  assert.ok(Object.keys(originals).every(id => ids.has(id)), 'Unknown public search entry');
  const radar = JSON.parse(read('data/radar.json'));
  checkFields(radar);
  radar.items.forEach(checkSource);
}

export function checkCardCopy(cards, ids) {
  checkFields(cards);
  // Reviewed text for public radar items survives their rotation off the board.
  assert.ok(Object.keys(cards).every(id => ids.has(id) || /^gh-radar-[a-f0-9]{24}$/.test(id)),
    'Unknown public card entry');
}
