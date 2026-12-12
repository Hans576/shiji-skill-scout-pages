// node scripts/pack-site.mjs <new directory>. Source files stay readable by
// the crawler and copy editor. Each published script still works on its own.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {basename, dirname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {gzipSync} from 'node:zlib';
import {checkAssets, checkCatalog, checkSupplementaryData, checkCardCopy} from './public-site.mjs';

// Keep similar values close together for HTTP compression. The per-row shape
// preserves the distinction between a missing property and an explicit null.
function columns(rows) {
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const positions = new Map(keys.map((key, i) => [key, i]));
  const shapes = [], seen = new Map();
  const indices = rows.map(row => {
    const shape = Object.keys(row).map(key => positions.get(key));
    const signature = shape.join(',');
    if (!seen.has(signature)) {
      seen.set(signature, shapes.length);
      shapes.push(shape);
    }
    return seen.get(signature);
  });
  return [keys, shapes, indices, keys.map(key => rows.map(row => row[key]))];
}

// The following two functions are also inlined in the static assets. They
// must remain self-contained and must never evaluate data as source code.
function restoreRows([keys, shapes, indices, values]) {
  return indices.map((shape, row) =>
    Object.fromEntries(shapes[shape].map(i => [keys[i], values[i][row]])));
}

function restoreSkill(row) {
  if (Array.isArray(row.sourceUrl)) row.sourceUrl = row.sourceUrl[0] + '/' + row.name + '/SKILL.md';
  if (typeof row.entryPath === 'number') row.entryPath = row.sourceUrl.slice(-row.entryPath);
  if (row.repo === true) row.repo = row.sourceUrl.split('/').slice(3, 5).join('/').toLowerCase();
  if (typeof row.titleZh === 'number') {
    const n = row.titleZh;
    row.titleZh = n < 0 ? row.summaryClean.slice(0, -n - 1) + '…' : row.summaryClean.slice(0, n);
  }
  return row;
}

// Only replace text when it can be recovered exactly. Keep custom labels,
// external URLs, unusual branch names and alternate paths verbatim.
function compactSkill(skill) {
  const row = {...skill};
  const {titleZh, summaryClean, sourceUrl, entryPath, repo, name} = skill;
  if (titleZh && summaryClean?.startsWith(titleZh)) row.titleZh = titleZh.length;
  else if (titleZh?.endsWith('…') && summaryClean?.startsWith(titleZh.slice(0, -1))) {
    row.titleZh = -titleZh.length;
  }
  if (sourceUrl) {
    if (entryPath && sourceUrl.endsWith(entryPath)) row.entryPath = entryPath.length;
    if (repo && sourceUrl.toLowerCase().startsWith('https://github.com/' + repo + '/')) row.repo = true;
    const suffix = '/' + name + '/SKILL.md';
    if (name && sourceUrl.endsWith(suffix)) row.sourceUrl = [sourceUrl.slice(0, -suffix.length)];
  }
  return row;
}

function readCatalogJSON(source) {
  const match = /^globalThis\.ScoutCatalog\s*=\s*([\s\S]+);\s*$/.exec(source);
  assert.ok(match, 'Missing ScoutCatalog JSON');
  return JSON.parse(match[1]);
}

function packCatalog(catalog) {
  const packed = {...catalog, skills: columns(catalog.skills.map(compactSkill))};
  return `globalThis.ScoutCatalog = (() => {
    ${restoreRows}
    ${restoreSkill}
    const catalog = ${JSON.stringify(packed)};
    catalog.skills = restoreRows(catalog.skills).map(restoreSkill);
    return catalog;
  })();\n`;
}

function packCards(source, ids) {
  const block = /const enrichedSkillCards = (\{[\s\S]*?\n\});(?=\s*\/\/ END ENRICHED SKILL CARDS)/;
  const match = block.exec(source);
  assert.ok(match, 'Missing enrichedSkillCards JSON');
  const cards = JSON.parse(match[1]);
  checkCardCopy(cards, ids);
  // Keep IDs explicit. Mixing cached releases must never remap card text to
  // another skill, even if a catalog update reorders its rows.
  return source.replace(block, () => `const enrichedSkillCards = (() => {
    ${restoreRows}
    const ids = ${JSON.stringify(Object.keys(cards))};
    const rows = restoreRows(${JSON.stringify(columns(Object.values(cards)))});
    return Object.fromEntries(ids.map((id, i) => [id, rows[i]]));
  })();`);
}

function evaluate(script, expression) {
  return structuredClone(runInNewContext(script + '\n;' + expression, {}, {timeout: 5000}));
}

export function packSite(source, output) {
  const site = realpathSync(source);
  const dest = join(realpathSync(dirname(resolve(output))), basename(resolve(output)));
  assert.ok(dest !== site && !dest.startsWith(site + sep), 'Output must be outside site/');
  checkAssets(site);
  const data = readFileSync(join(site, 'catalog-data.js'), 'utf8');
  const copy = readFileSync(join(site, 'skill-card-copy.js'), 'utf8');
  const catalog = readCatalogJSON(data);
  const ids = checkCatalog(catalog);
  checkSupplementaryData(site, ids);
  const assets = [
    ['catalog-data.js', data, packCatalog(catalog), 'ScoutCatalog'],
    ['skill-card-copy.js', copy, packCards(copy, ids), '({enrichedSkillCards,skillCardCopy})']
  ];
  mkdirSync(dest); // Reject existing directories, including stale releases.
  cpSync(site, dest, {recursive: true, filter(file) {
    // Pages archives can dereference links. Never include paths outside site/.
    assert.ok(!lstatSync(file).isSymbolicLink(), 'Unexpected symlink in site/: ' + file);
    return !assets.some(([name]) => file === join(site, name));
  }});
  for (const [name, original, packed, expression] of assets) {
    const file = join(dest, name);
    writeFileSync(file, packed);
    const published = readFileSync(file, 'utf8');
    // Prevent the upload if a field, nested object or card ever changes.
    assert.deepStrictEqual(evaluate(published, expression), evaluate(original, expression));
    console.log(name + ' verified, gzip bytes:', gzipSync(original).length, '→', gzipSync(published).length);
  }
  // Version the finished bytes, not the deployment time. Radar-only releases
  // leave the shell untouched. Never reuse an old cache key for a changed file.
  const entry = join(dest, 'index.html');
  const html = readFileSync(entry, 'utf8').replace(
    /((?:src|href)="\.\/)([\w.-]+\.(?:js|css|png))(?:(?:\?v=)[\w.-]+)?"/g,
    (_, prefix, name) => {
      const hash = createHash('sha256').update(readFileSync(join(dest, name))).digest('hex').slice(0,16);
      return prefix + name + '?v=' + hash + '"';
    }
  );
  writeFileSync(entry, html);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error('Usage: node scripts/pack-site.mjs <new directory>');
  packSite(fileURLToPath(new URL('../site/', import.meta.url)), process.argv[2]);
}
