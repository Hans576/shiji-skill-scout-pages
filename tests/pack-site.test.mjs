import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {gzipSync} from 'node:zlib';
import {packSite} from '../scripts/pack-site.mjs';
import {checkAssets, checkCatalog, checkCardCopy, checkSupplementaryData} from '../scripts/public-site.mjs';

const publicSkill = {id:'example', trustTier:'github', sourceUrl:'https://github.com/example/demo/blob/main/SKILL.md'};
const sample = {skills:[publicSkill], playbooks:[], overlapGroups:[], resources:[]};

test('reject non-public sources, hidden mirrors and personal data even when the UI filters them out', () => {
  const ids = checkCatalog(sample);
  for (const patch of [
    {sourceUrl:null}, {sourceUrl:'https://github.com/example/demo?key=value'},
    {sourceUrl:'https://user@example.com/demo'}, {trustTier:'local'}, {trustTier:'private'},
    {sourceAliases:['file:///example']}, {variants:[{...publicSkill,sourceUrl:null}]},
    {variants:[{...publicSkill,sourceType:'local-installed'}]}, {skillNotes:{notes:'test'}},
    {summaryClean:'Input /Users/example/local.md'}
  ]) assert.throws(() => checkCatalog({...sample, skills:[{...publicSkill,...patch}]}));
  assert.throws(() => checkCatalog({...sample, savedIds:['example']}), /Personal field/);
  assert.throws(() => checkCatalog({...sample, resources:[{url:null}]}), /HTTPS/);
  assert.throws(() => checkCatalog({...sample, playbooks:[{steps:[{skillIds:['missing']}]}]}), /reference/);
  assert.throws(() => checkCardCopy({missing:{}},ids), /Unknown/);
  assert.doesNotThrow(() => checkCardCopy({example:{title:'示例'}},ids));
});

test('extra files, links, credentials and stale search or radar data stop a release', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'scout-release-'));
  t.after(() => rmSync(tmp, {recursive:true, force:true}));
  const site = join(tmp,'site'), output = join(tmp,'pages');
  mkdirSync(join(site,'data'), {recursive:true});
  writeFileSync(join(site,'data','backup.json'),'{}');
  assert.throws(() => packSite(site, output), /Unexpected file/);
  assert.ok(!existsSync(output));
  rmSync(join(site,'data','backup.json'));
  const file = join(site,'app.js');
  symlinkSync(join(site,'data'),file);
  assert.throws(() => checkAssets(site), /symlink/);
  rmSync(file);
  const marker = 'ghp_' + 'x'.repeat(36);
  writeFileSync(file,marker);
  assert.throws(() => checkAssets(site), e => e.message.includes('credential') && !e.message.includes(marker));
  const search = join(site,'catalog-search-data.js');
  const ids = checkCatalog(sample);
  writeFileSync(search,'ScoutSearch.setOriginalDescriptions({"missing":"test"});');
  assert.throws(() => checkSupplementaryData(site,ids), /search entry/);
  writeFileSync(search,'ScoutSearch.setOriginalDescriptions({});');
  writeFileSync(join(site,'data','radar.json'), JSON.stringify({items:[{...publicSkill,sourceUrl:null}]}));
  assert.throws(() => checkSupplementaryData(site,ids), /HTTPS/);
});

test('Pages keeps every public asset and restores the full catalog and copy independently', t => {
  const site = fileURLToPath(new URL('../site/', import.meta.url));
  const temp = mkdtempSync(join(tmpdir(), 'scout-package-'));
  t.after(() => rmSync(temp, {recursive:true, force:true}));
  const output = join(temp, 'pages');
  const catalog = 'catalog-data.js', cards = 'skill-card-copy.js';
  const source = readFileSync(join(site, catalog), 'utf8');
  const copy = readFileSync(join(site, cards), 'utf8');
  packSite(site, output);
  assert.throws(() => packSite(site, output), {code:'EEXIST'});
  assert.throws(() => packSite(site, site), /outside site/);
  const list = dir => readdirSync(dir, {recursive:true}).sort();
  assert.deepEqual(list(output), list(site));
  for (const entry of readdirSync(site, {recursive:true, withFileTypes:true})) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const relative = file.slice(site.length);
    if (relative === 'index.html') {
      const normalize = html => html.replace(/\?v=[\w.-]+"/g, '"');
      const html = readFileSync(join(output,relative), 'utf8');
      assert.equal(normalize(html), normalize(readFileSync(file, 'utf8')));
      const urls = [...html.matchAll(/(?:src|href)="\.\/([\w.-]+\.(?:js|css|png))([^"]*)"/g)];
      assert.ok(urls.length >= 12);
      for (const [, name, version] of urls) {
        const hash = createHash('sha256').update(readFileSync(join(output,name))).digest('hex');
        assert.equal(version,'?v=' + hash.slice(0,16));
      }
    } else if (relative !== catalog && relative !== cards) {
      assert.deepEqual(readFileSync(join(output,relative)), readFileSync(file), relative);
    }
  }
  const packed = readFileSync(join(output, catalog), 'utf8');
  const packedCopy = readFileSync(join(output, cards), 'utf8');
  const unpack = script => structuredClone(runInNewContext(script));
  assert.deepEqual(unpack(packed), unpack(source));
  const cardData = script => unpack(script + '\n;({skillCardCopy, enrichedSkillCards})');
  assert.deepEqual(cardData(packedCopy), cardData(copy));
  assert.equal(readFileSync(join(site, catalog), 'utf8'), source);
  assert.equal(readFileSync(join(site, cards), 'utf8'), copy);
  for (const [before, after] of [[source, packed], [copy, packedCopy]]) {
    assert.ok(Buffer.byteLength(after) < Buffer.byteLength(before));
    assert.ok(gzipSync(after).length < gzipSync(before).length);
  }
});
