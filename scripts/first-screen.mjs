// Keep working examples available in the first HTML response, before any catalog download.
import {readFileSync,writeFileSync} from 'node:fs';
import vm from 'node:vm';
import { readCatalog } from './read-catalog.mjs';

const site = new URL('../site/',import.meta.url);
const read = path => readFileSync(new URL(path,site),'utf8');
const file = read('index.html');
const notes = JSON.parse(file.match(/<script id="priority-skill-notes" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const catalog = readCatalog(new URL('catalog-data.js',site));
const copy = vm.runInNewContext(read('skill-card-copy.js')+';enrichedSkillCards');
const initial = [
  ['gh-radar-95e8b52add53b2af82f13a59','并行 分工 任务'],
  ['frontend-design','前端 网页 页面 网站'],
  ['humanizer-zh','写作 改稿 去ai味 润色'],
  ['ppt-master','ppt 汇报 幻灯片 演示文稿'],
  ['gh-scout-game-design','游戏 玩法 游戏策划'],
  ['chengfeng-videocut','剪辑 口播 字幕 视频']
];
const escape = text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const cards = initial.map(([id,words])=>{
  const skill = catalog.skills.find(item=>item.id===id);
  const item = copy[id];
  const href = notes[id]?.sourceUrl || skill.sourceUrl;
  if (!item?.prompt || !/^https:\/\/github\.com\//i.test(href)) throw Error(id+' needs a reviewed source and example');
  return `<article class="card early-card" data-words="${words}">
  <div class="card-heading"><h3 class="card-title">${escape(item.title)}</h3><span class="skill-original">${escape(skill.name)}</span></div>
  <dl class="skill-io"><div><dt>给它</dt><dd>${escape(item.input)}</dd></div><div><dt>产出</dt><dd>${escape(item.output)}</dd></div></dl>
  <p class="skill-prompt">用 ${escape(skill.name)}，${escape(item.prompt)}</p>
  <div class="card-actions"><button type="button" class="btn btn-secondary btn-xs" data-open-preview>复制给 AI</button><a class="btn btn-ghost btn-xs" href="${escape(href)}" target="_blank" rel="noopener">GitHub ↗</a></div>
</article>`;
}).join('\n');
const result = file.replace(/(<style id="first-screen-css">)[\s\S]*?(<\/style>)/,(_,a,b)=>a+'\n'+read('discovery-hero.css')+b)
  .replace(/(<style id="home-css">)[\s\S]*?(<\/style>)/,(_,a,b)=>a+'\n'+read('home.css')+b)
  .replace(/(<div id="early-picks"[^>]*>)[\s\S]*?(<\/div>\s*<script>)/,(_,a,b)=>a+'\n'+cards+'\n'+b);
if(!result.includes(read('home.css')) || !result.includes(cards) || !result.includes(read('discovery-hero.css'))) throw Error('First screen anchors missing');
if(process.argv.includes('--check')) {
  if(file!==result) throw Error('Refresh previews with node scripts/first-screen.mjs');
} else writeFileSync(new URL('index.html',site),result);
