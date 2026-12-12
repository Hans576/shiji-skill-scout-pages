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
  assert.equal(needsClarification('帮我做点东西'),true);
  assert.equal(needsClarification('帮我做点视频字幕'),false);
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

test('matches the requested stage for slides, video production, captions and editing', () => {
  const cases = [
    ['ppt-master', ['做一份可编辑的 PPT','做一份能改的幻灯片','帮我做个汇报PPT','把提案做成汇报幻灯片']],
    ['pptx', ['修改已有 PPT','改一下现有幻灯片的演讲者备注']],
    ['phaser-game-agent', ['帮我做一个网页小游戏','我想做一款在线小游戏','线上小游戏']],
    ['game-design', ['游戏策划','给我想个游戏玩法','没想好游戏玩法','玩法设计']],
    ['level-design', ['设计游戏关卡','游戏关卡设计']],
    ['remotion-captions', ['给视频自动加字幕']],
    ['video-use', ['口播剪辑','剪口播加字幕','口播字幕剪辑','把口播的停顿剪掉，再加字幕导出成片']],
    ['chengfeng-cut', ['帮我把口播里的停顿和口误剪掉','口播去掉口头禅']],
    ['hyperframes', ['把文案做成视频','按分镜生成视频成片','文案生成视频']],
    ['humanizer-zh', ['去AI味','去 AI 味','去掉ＡＩ腔','把这篇文章改得像人写的']]
  ];
  for (const [name,queries] of cases) for (const q of queries) {
    const first=rank(catalog,q)[0];
    assert.equal(first?.name,name,q);
    assert.equal(first.trustTier,['game-design','level-design'].includes(name) ? 'github' : 'verified',q);
  }
  assert.deepEqual(rank(catalog,'去 AI 味'),rank(catalog,'去AI味'));
  assert.match(rank(catalog,'分镜脚本')[0]?.name,/storyboard/);
  assert.match(rank(catalog,'反推视频分镜提示词')[0]?.name,/video-prompt-reverse|video-to-prompt/);
});

test('game planning beats engine configuration, including when more specialized skills are added', () => {
  const entries = [
    {name:'game-design',titleZh:'设计游戏玩法和核心循环'},
    {name:'game-design-document',titleZh:'编写游戏设计文档'},
    {name:'level-design',titleZh:'设计游戏关卡的难度和节奏'}
  ];
  for (const [q,expected] of [['游戏策划','game-design'],['给我想个游戏玩法','game-design'],
    ['玩法设计','game-design'],['设计游戏关卡','level-design'],['写游戏设计文档','game-design-document']]) {
    const matches=rank(catalog,q);
    assert.ok(!matches.some(skill=>/unreal-engine-official|awesome-gamedev-agent-skills|game-art-direction/.test(skill.name)),q);
    assert.equal(rank([...catalog,...entries],q)[0]?.name,expected,q);
  }
  assert.equal(rank(catalog,'用 Godot 设计游戏玩法')[0]?.name,'godot-skills');
  assert.match(rank(catalog,'3D 网页游戏')[0]?.name,/threejs-game-skills|guizang-game-skill/);
});

test('separates table extraction from workbook creation and prefers a direct converter when available', () => {
  for (const q of ['把 PDF 转成 Excel','PDF转Excel','PDF 到 Excel','把 PDF 账单里的数据整理成工作簿']) {
    const matches=rank(catalog,q);
    assert.deepEqual(Array.from(matches.slice(0,2),s=>[s.name,s.trustTier]),[['pdf','verified'],['xlsx','verified']],q);
    const converter={name:'convert-tables',titleZh:'将 PDF 表格直接转换成 Excel 工作簿'};
    const input=[...catalog,converter];
    assert.equal(rank(input,q)[0],converter,q);
  }
  assert.notEqual(context.ScoutSearch.taskId('Excel 转成 PDF'),'pdf-to-sheet');
});

test('broad searches offer stage filters with matching counts', () => {
  for(const [q,labels] of [['游戏',['玩法策划','关卡设计','网页游戏']],['视频',['分镜脚本','文案转视频','视频剪辑']],
    ['PPT',['新建可编辑演示稿','修改已有幻灯片']]]) {
    const results=rank(catalog,q);
    const choices=directions(results,q);
    for (const label of labels){
      const choice=choices.find(row=>row.label===label);
      assert.ok(choice?.count,label);
      assert.equal(results.filter(skill=>inDirection(skill,choice.id)).length,choice.count,label);
    }
  }
});

// Same catalog and scorer as the discovery page and workflow picker.
// A correct result buried below generic matches does not pass.
const spokenRequests = [
  [/^lark-workflow-meeting-summary$/, ['把开会说的重点捋捋，标清楚谁来跟进','会上大家拍板的事给我列一下','大伙开完会能不能把分工和截止日整理出来']],
  [/^(?:transcribe|azure-speech-to-text)$/, ['把这段采访一字不漏打出来','音频里的话帮我变成逐字稿']],
  [/^humanizer-zh$/, ['这段文案一眼就是AI写的，润得自然点','我的稿子太像机器写的了，改改','帮我把套话空话捋掉']],
  [/^(?:frontend-design|design-taste-frontend|ui-ux-pro-max)$/, ['这个网页丑得很能帮我换个样子不']],
  [/^(?:frontend-design|image-to-code)$/, ['照着这个截图做个网站','把这个图还原成网页']],
  [/^smart-charts$/, ['把这堆数据画个折线图','把最近一年的销量做成柱状图']],
  [/^(?:video-prompt-reverse|video-to-prompt)$/, ['把这个短片的咒语倒出来','能照这个片子拆一下它是咋生成的吗']],
  [/^xlsx$/, ['把表里重复的行清一清','预算表去重','有几个订单表，每个订单编号只想留一次','客户表按手机号只保留一条']]
];
const misspelledNames = [
  [/^remotion/,['remotoin']], [/blender/,['blener']], [/^humanizer-zh$/,['humanzier-zh']],
  [/^ppt-master$/,['ppr-master','ppt-mster']], [/^frontend-design$/,['frontedn-desgin','fronend design']],
  [/^figma$/,['figam']], [/^playwright/,['playwirght']], [/^unreal-engine/,['unreal engnie']]
];
test('spoken requests and misspellings work with and without deferred catalog descriptions', () => {
  try {
    for (const full of [false,true]) {
      if (full) vm.runInContext(readSite('catalog-search-data.js'),context);
      for (const [expected,queries] of [...spokenRequests,...misspelledNames]) for (const q of queries) {
        assert.match(rank(catalog,q)[0]?.name || '',expected,q);
      }
    }
  } finally {
    context.ScoutSearch.setOriginalDescriptions({});
  }
});

test('does not correct exact names, links, ambiguous spellings or unrelated text', () => {
  const known={name:'figam',titleZh:'用户自定义名称'};
  assert.equal(rank([known,...catalog],'figam')[0],known);
  assert.equal(rank(catalog,'PPTMaster')[0]?.name,'ppt-master');
  assert.equal(rank(catalog,'humanizerzh')[0]?.name,'humanizer-zh');
  assert.equal(rank([{name:'plank'},{name:'plant'}],'planx').length,0);
  for (const q of ['https://github.com/not-present/ppt-mster','zzzttt','今晚上想吃面','今天火星北极的降雪量']) {
    assert.equal(rank(catalog,q).length,0,q);
    assert.equal(needsClarification(q),false,q);
  }
  for (const q of ['你帮我想想做啥好','做点好看的','能帮我处理一下吗']) {
    assert.equal(rank(catalog,q).length,0,q);
    assert.equal(needsClarification(q),true,q);
  }
});

test('similar wording distinguishes different deliverables and broad topics', () => {
  for (const [query,task] of [
    ['想去掉网页上的 AI 味','web-visual'],['把网页里的文案去掉 AI 味','natural-writing'],
    ['给视屏加字幕','video-captions'],['游戏策话','game-design'],['成片反推提示词','reference-video'],
    ['想把手机拍的图里文字扒下来','scan-text'],['照着网页截图还原成网站','web-from-image'],
    ['开会录音做成文字版','audio-transcript'],['开会录音整理成决定和待办','meeting-actions']
  ]) assert.equal(context.ScoutSearch.taskId(query),task,query);
  assert.notEqual(context.ScoutSearch.taskId('识别柱状图并提取数据'),'chart-data');
  assert.notEqual(context.ScoutSearch.taskId('做个网页截图工具'),'web-from-image');
  const broad='想做点视频';
  assert.ok(directions(rank(catalog,broad),broad).some(row=>row.label==='视频剪辑'));
  const charts=rank(catalog,'销量做张趋势图');
  assert.ok(!charts.some(row=>/^(?:charter|mermaid|drawio-skill)$/.test(row.name)));
});
