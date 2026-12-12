import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {readCatalog} from '../scripts/read-catalog.mjs';

const site = new URL('../site/', import.meta.url);
const read = file => readFileSync(new URL(file,site),'utf8');
const context = vm.createContext({URL,githubEntry(url) {
  if (url?.startsWith('https://github.com/')) return {repo:new URL(url).pathname.split('/').slice(1,3).join('/').toLowerCase()};
}});
vm.runInContext(read('skill-card-copy.js'),context);
const {skillWorkflowProfile:profile, getSkillCardCopy:copy, isSpecificSkillPrompt:specific} = context;
const catalog = readCatalog(new URL('catalog-data.js',site)).skills.filter(s=>/^https?:/.test(s.sourceUrl));
const radar = JSON.parse(read('data/radar.json')).items;
const prompt = skill => copy(skill)?.prompt ?? skill.usageTip;

test('a category or tool name alone cannot supply materials or workflow connections', () => {
  const p = profile({categoryV2:'视频与剪辑',summaryClean:'用代码生成动画'});
  assert.equal(p.input,'');
  assert.equal(p.output,'');
  assert.equal(p.inputTags.length + p.outputTags.length,0);
  assert.equal(p.estimated,true);
  const fromSummary = profile({summaryClean:'把采访录音转成带时间码的字幕。'});
  assert.equal(fromSummary.input,'采访录音');
  assert.equal(fromSummary.output,'带时间码的字幕');
  assert.equal(fromSummary.estimated,true);
  const incomplete = profile({summaryClean:'把熟手做法写成新手能照着一次做成的操作说明。'});
  assert.equal(incomplete.input,'');
  assert.equal(incomplete.output,'');
});

test('use concise evidence per field and reject placeholders or mismatched public identities', () => {
  const p = profile({skillNotes:{input:'待核实'},details:{input:'录音',output:'字幕'}});
  assert.equal(p.input,'录音');
  assert.equal(p.output,'字幕');
  assert.equal(profile({details:{input:'**Use this command**',output:'详见说明'}}).input,'');
  for (const text of ['未知','以原文为准','请先确认需要我提供哪些材料','Skill 原文：true','我的输入是[补充材料]']) {
    assert.equal(specific(text),false,text);
  }
  for (const flag of ['_private','_githubUnverified']) {
    assert.equal(copy({id:'ppt-master',[flag]:true}),null);
  }
});

test('public curated entries and reviewed snapshots have usable examples and explicit handoffs', t => {
  const reviewed = catalog.filter(s=>s.trustTier !== 'candidate');
  // The radar refreshes independently. Check the fixed reviewed identifiers,
  // and report fresh or unknown entries without requiring invented examples.
  const pinned = ['gh-radar-5aaa3ee4e96a443aafa206ed','gh-radar-895e8fa25beff58b7aa39dee',
    'gh-radar-ec16c11a7d0982353997fb9e','history-86624595caf3b47fa6fa'].map(id=>({id}));
  for (const skill of [...reviewed,...pinned]) {
    const p = profile(skill);
    assert.ok(p.input && p.output && !p.estimated,skill.name || skill.id);
    assert.ok(specific(prompt(skill)),skill.name || skill.id);
    assert.doesNotMatch(p.input+p.output,/以原文为准/);
  }
  for (const [name,items] of Object.entries({catalog,radar})) {
    t.diagnostic(name+' with a concrete example and explicit inputs and outputs '+
      items.filter(s=>specific(prompt(s)) && !profile(s).estimated).length+'/'+items.length);
  }
});

test('similar tasks distinguish planning, implementation, editing and language-specific copy', () => {
  const get = name => catalog.find(s=>s.name===name);
  assert.equal(profile(get('level-design')).role,'plan');
  assert.equal(profile(get('guizang-game-skill')).role,'code');
  assert.ok(profile(get('motion-template-to-video')).outputTags.includes('video'));
  assert.match(copy(get('motion-template-to-video')).input,/模板/);
  assert.match(copy(get('writers-room')).output,/脚本/);
  assert.match(copy(get('humanize-scan')).title,/韩文/);
  assert.match(copy(get('epoint-presentation')).output,/可编辑/);
  assert.match(copy(get('codex-ppt')).output,/图片/);
});
