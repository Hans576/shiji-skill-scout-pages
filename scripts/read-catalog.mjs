import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function readCatalog(file) {
  const url = file instanceof URL ? file : pathToFileURL(resolve(file));
  const raw = readFileSync(url, 'utf8');
  let text = raw;
  if (url.pathname.endsWith('.html')) {
    const script = /<script\b([^>]*\bid=["']catalog-data["'][^>]*)>([\s\S]*?)<\/script>/i.exec(raw);
    const source = /\bsrc=["'](\.\/[\w.-]+\.js)(?:\?[^"'<>]*)?["']/i.exec(script?.[1] ?? '');
    if (source) return readCatalog(new URL(source[1], url));
    text = script?.[2];
  } else if (url.pathname.endsWith('.js')) {
    text = /^globalThis\.ScoutCatalog\s*=\s*([\s\S]+);\s*$/.exec(raw)?.[1];
  }
  if (!text?.trim()) throw new Error('Catalog JSON not found');
  const data = JSON.parse(text);
  if (!Array.isArray(data.skills)) throw new Error('Catalog has no skills');
  if (url.pathname.endsWith('/catalog-data.js')) {
    const originals = readFileSync(new URL('catalog-search-data.js', url), 'utf8');
    const payload = /^ScoutSearch\.setOriginalDescriptions\(([\s\S]+)\);\s*$/.exec(originals)?.[1];
    if (!payload) throw new Error('Original catalog descriptions not found');
    const descriptions = JSON.parse(payload);
    for (const skill of data.skills) {
      if (Object.hasOwn(descriptions, skill.id)) skill.descriptionOriginal = descriptions[skill.id];
    }
  }
  return data;
}
