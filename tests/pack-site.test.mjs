import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {gzipSync} from 'node:zlib';
import {packSite} from '../scripts/pack-site.mjs';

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
