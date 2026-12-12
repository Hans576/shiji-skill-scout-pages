import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {readCatalog} from '../scripts/read-catalog.mjs';

const site = new URL('../site/',import.meta.url);
const read = path => readFileSync(new URL(path,site),'utf8');
const app = read('app.js');
const data = readCatalog(new URL('catalog-data.js',site));
const notes = JSON.parse(read('index.html').split('<script id="priority-skill-notes" type="application/json">')[1].split('</script>')[0]);
const skills = data.skills.map(s=>notes[s.id] ? {...s,skillNotes:notes[s.id]} : s);
const radar = JSON.parse(read('data/radar.json')).items;

// Run the shipping functions with isolated storage, without a browser or network.
function runtime() {
  const store = new Map();
  const ctx = vm.createContext({URL,structuredClone,PRIORITY_SKILL_NOTES:notes,
    RAW_DATA:data, githubEntries:new Map(), STORAGE_KEY:'library',
    persistedState:null,storageWarning:'',protectSavedState:false,toast(){},
    localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}
  });
  vm.runInContext(read('skill-card-copy.js'),ctx);
  vm.runInContext(app.match(/^const SKILL_USAGE_FIELDS = .*$/m)[0],ctx);
  for (const name of ['safeWebUrl','githubEntry','readGithubEntry','parseIngestGitHub','fixedSkillSource','sameSkillRevision',
    'findIngestMatches','skillUsage','normalizeSkillPrompt','skillPromptText','sourceForPrompt','suggestPlan','predictSkillMeta',
    'starterLibrary','defaultUserState','validateBackup','radarActiveItems','referencedRadarIds','withRadar',
    'personalSnapshot','saveUserState','changeBookmarks','commitPersonal']) {
    const start = app.indexOf('function '+name+'(');
    assert.ok(start>=0,name);
    vm.runInContext(app.slice(start,app.indexOf('\n}',start)+2),ctx);
  }
  vm.runInContext(app.slice(app.indexOf('const isRecord ='),app.indexOf('function validateBackup(')),ctx);
  ctx.userState=ctx.defaultUserState();
  return ctx;
}

test('copy always carries a real source and never a boolean, including the current public feed',()=>{
  const ctx=runtime();
  for(const s of [...skills,...radar]){
    if(!ctx.safeWebUrl(s.sourceUrl)) continue;
    const prompt=ctx.skillPromptText(s,true);
    assert.match(prompt,/https?:\/\//,s.id);
    assert.doesNotMatch(prompt,/：(?:true|false|null|undefined)(?:\s|$)/,s.id);
  }
  assert.equal(ctx.sourceForPrompt({sourceUrl:'invalid'}),'');
  const card=skills.find(s=>s.id==='frontend-design');
  const source=ctx.skillUsage(card).reference;
  assert.ok(ctx.skillPromptText(card,true).includes(source));
  const linked=ctx.findIngestMatches(skills,source.replace(/blob\/[a-f0-9]{40}/,'blob/main'));
  assert.ok(linked.matches.some(s=>s.id===card.id));
});
test('goals keep an existing script, and single tasks do not open an unrelated workflow',()=>{
  const {suggestPlan}=runtime();
  assert.ok(suggestPlan('三分钟悬疑漫剧，有剧本，没有角色图').hasScript);
  assert.ok(!suggestPlan('短剧，还没有剧本').hasScript);
  assert.equal(suggestPlan('给视频自动加字幕'),null);
  assert.equal(suggestPlan('做一个网页小游戏'),null);
  for (const [brief,id] of [['制作路演 PPT','wf_office'],['设计网站','wf_web'],['做个UE5原型','wf_game']])
    assert.equal(suggestPlan(brief).id,id);
});
test('path revisions, ui in build and 3d in hashes cannot pick a category',()=>{
  const {predictSkillMeta:predict}=runtime();
  const url='https://github.com/demo/community/blob/fe3d89ace/SKILL.md';
  assert.equal(predict('setup-ts-deep-modules','build',url).category,'网站与代码开发');
  assert.equal(predict('vite','build',url).subcategory,'前端框架与网页动效');
  assert.equal(predict('blueprint','step-by-step construction plan',url).category,'AI自动化与助手');
  assert.equal(predict('example','build a guide',url).category,'其他用途');
});
test('a stale tab preserves bookmarks, excludes the shared feed and rolls back failed writes',()=>{
  const ctx=runtime();
  assert.equal(ctx.userState.savedIds.length,0);
  const external=ctx.defaultUserState();
  external.savedIds.push('ppt-master');
  ctx.localStorage.setItem('library',JSON.stringify(external));
  ctx.userState.liveCrawled=[{id:'public',name:'public',_radarVisible:true}];
  assert.ok(ctx.changeBookmarks(['humanizer-zh'],true));
  const stored=JSON.parse(ctx.localStorage.getItem('library'));
  assert.deepEqual(stored.savedIds,['ppt-master','humanizer-zh']);
  assert.deepEqual(stored.liveCrawled,[]);
  ctx.localStorage.setItem=()=>{throw Error('quota')};
  assert.equal(ctx.changeBookmarks(['ppt-master'],false),false);
  assert.equal(ctx.commitPersonal(state=>state.collections.pop()),false);
  assert.equal(ctx.userState.collections.length,4);
  assert.ok(ctx.userState.savedIds.includes('ppt-master'));
});
