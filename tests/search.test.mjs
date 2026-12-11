import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { readCatalog } from '../scripts/read-catalog.mjs';

const readSite = name => readFileSync(new URL('../site/' + name, import.meta.url), 'utf8');
const html = readSite('index.html');
const data = id => JSON.parse(html.split(`<script id="${id}" type="application/json">`)[1].split('</script>')[0]);
const notes = data('priority-skill-notes');
const catalog = readCatalog(new URL('../site/catalog-data.js', import.meta.url)).skills.filter(skill => /^https?:/.test(skill.sourceUrl || ''))
  .map(skill => notes[skill.id] ? {...skill, skillNotes:notes[skill.id]} : skill);
const context = vm.createContext({URL,githubEntry(value) {
  try {
    const url = new URL(value);
    if (url.hostname === 'github.com') return {repo:url.pathname.split('/').slice(1,3).join('/').toLowerCase()};
  } catch {}
  return null;
}});
for (const path of ['skill-card-copy.js','skill-labels.js']) vm.runInContext(readSite(path),context,{filename:path});
vm.runInContext(readSite('search.js'),context,{filename:'search.js'});
const {rank,directions,inDirection,needsClarification} = context.ScoutSearch;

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

test('ranks the same capability first across colloquial paraphrases', () => {
  const examples = [
    [/^pdf$/, ['纸质资料扫成电子版以后，想要能选中字还能查找里面内容','相机拍的纸质合同想做成能全文检索的文件，能把字抽出来吗']],
    [/^xlsx$/, ['三个店各发了一份订单表，帮我拼成一张表，订单号重复的只留一条','一堆 CSV 叠到一起，同个编号不保留第二次，最后做个工作簿']],
    [/^docx$/, ['改完这份文档要让同事逐条接受或拒绝修改，最后还得是可编辑的 Word','Word 用审阅模式把我的改动标红，方便对方核对']],
    [/^(?:text-to-speech|azure-text-to-speech)$/, ['我已经写好了台词，想自动读出来给短片做解说，不需要自己录','给现成脚本文字做个语音版，导出之后我自己发']],
    [/^changelog-generator$/, ['把最近提交的代码改动理一理，告诉用户这个版本新增了啥、修了啥','有没有按代码提交自动写每周发布公告的']]
  ];
  for (const [expected,queries] of examples) for (const query of queries) {
    assert.match(rank(catalog,query)[0]?.name || '',expected,query);
  }
});

test('recognizes broad video, document and spreadsheet requests before choosing a direction', () => {
  for (const [query,expected] of [['我想处理下文档','Word 编辑与修订'],['我想搞点视频方面的东西','视频剪辑'],['我想弄个表','清理与合并表格']]) {
    const results = rank(catalog,query);
    const choices = directions(results,query);
    const choice = choices.find(item=>item.label===expected);
    assert.ok(choice?.count && choices.length >= 2,query);
    assert.equal(results.filter(skill=>inDirection(skill,choice.id)).length,choice.count);
  }
  assert.equal(needsClarification('我想找个工具帮个忙！'),true);
  assert.equal(needsClarification('pkvz049tz782不存在'),false);
});

test('includes original descriptions loaded after the first search', () => {
  const skill = {id:'lazy-description-example',name:'sample',titleZh:'通用示例'};
  const query = 'stereoscopic calibration';
  const {score, setOriginalDescriptions} = context.ScoutSearch;
  assert.equal(score(skill,query),0);
  setOriginalDescriptions({[skill.id]:'Supports stereoscopic calibration for an image pair.'});
  try {
    assert.ok(score(skill,query) > 0);
  } finally {
    setOriginalDescriptions({});
  }
});
