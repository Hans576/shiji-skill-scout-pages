import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const readSite = name => readFileSync(new URL('../site/' + name, import.meta.url), 'utf8');
const html = readSite('index.html');
const data = id => JSON.parse(html.split(`<script id="${id}" type="application/json">`)[1].split('</script>')[0]);
const notes = data('priority-skill-notes');
const catalog = data('catalog-data').skills.filter(skill => /^https?:/.test(skill.sourceUrl || ''))
  .map(skill => notes[skill.id] ? {...skill, skillNotes:notes[skill.id]} : skill);
const context = vm.createContext({URL,githubEntry(value) {
  try {
    const url = new URL(value);
    if (url.hostname === 'github.com') return {repo:url.pathname.split('/').slice(1,3).join('/').toLowerCase()};
  } catch {}
  return null;
}});
for (const path of ['skill-card-copy.js','skill-labels.js']) vm.runInContext(readSite(path),context,{filename:path});
const start = html.indexOf('// Offline search for the local catalog.');
assert.ok(start >= 0, 'Find the search script used by the discovery page');
vm.runInContext(html.slice(start,html.indexOf('</script>',start)),context,{filename:'index.html'});
const {rank,directions,inDirection} = context.ScoutSearch;

test('ranks skills by requested task and output in everyday Chinese', () => {
  const examples = [
    ['我手上有份产品方案，想给老板讲，做成一份演示，后续还得改内容', /^(?:ppt-master|pptx)$/],
    ['把一段开会录音整理出来，顺便列出大家决定了什么和接下来谁做什么', /^lark-workflow-meeting-summary$/],
    ['我写了个公众号稿子，读起来总是很生硬，帮我改得自然一些', /^humanizer-zh$/],
    ['根据数据或文字内容在飞书画板中自动生成流程图、架构图或思维导图', /^(?:lark-whiteboard|design-lark-chart|beautiful-feishu-whiteboard)$/],
    ['有没有那种能分析视频怎么生成的提示词的 skill', /^(?:video-prompt-reverse|video-to-prompt)$/]
  ];
  for (const [query,expected] of examples) assert.match(rank(catalog,query)[0]?.name || '',expected,query);
});

test('aliases and GitHub entry links identify the original skill', () => {
  assert.equal(rank(catalog,'逆向一切')[0]?.name,'reverse-engineer-anything');
  assert.equal(rank(catalog,'https://github.com/anthropics/skills/blob/main/skills/pdf/SKILL.md')[0]?.name,'pdf');
});

test('ambiguous searches offer directions with real matches', () => {
  const query = '建模';
  const results = rank(catalog,query);
  const choices = directions(results,query);
  for (const label of ['三维模型','领域模型','数据与数据库模型']) {
    const choice = choices.find(direction => direction.label === label);
    assert.ok(choice?.count,label);
    assert.equal(results.filter(skill => inDirection(skill,choice.id)).length,choice.count);
  }
  assert.equal(rank(catalog,'我这个东西想弄得更好').length,0);
  assert.equal(rank(catalog,'此技能名不存在xyzzzzq').length,0);
});
