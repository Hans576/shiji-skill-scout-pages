import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {readCatalog} from '../scripts/read-catalog.mjs';

const site=new URL('../site/',import.meta.url);
const read = path=>readFileSync(new URL(path,site),'utf8');
const api = vm.runInNewContext(read('live-github.js')+';ScoutLiveGithub;');
const {enrichedSkillCards:cards,isSpecificSkillPrompt:valid} =
  vm.runInNewContext(read('skill-card-copy.js')+';({enrichedSkillCards,isSpecificSkillPrompt});');
test('every public catalog entry carries input, result and a task-specific example',()=>{
  const entries=readCatalog(new URL('catalog-data.js',site)).skills.filter(s=>/^https?:/.test(s.sourceUrl));
  const distinct=new Set();
  for(const entry of entries){
    const c=cards[entry.id];
    assert.ok(c?.input && c.output && valid(c.prompt),entry.id);
    assert.ok(!/用途待核实|根据原文|任务目标、所需材料|完成相关任务|原文示例/.test(c.input+c.output+c.prompt),entry.id);
    distinct.add(c.prompt);
  }
  assert.ok(distinct.size>entries.length*.98);
});
test('true first paint examples stay in sync with authored copy and use no external CSS',()=>{
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/first-screen.mjs',import.meta.url)),'--check']);
  assert.equal((read('index.html').match(/class="card early-card"/g)||[]).length,6);
  assert.doesNotMatch(read('index.html'),/<link rel="stylesheet"(?![^>]*media="print")/);
});
test('new paths get prompts without fees or user input, and repository-only results never do',()=>{
  const args={name:'clip-captions',summaryClean:'Build captions for a tutorial video',entryPath:'skills/clip/SKILL.md'};
  const example=api.suggestCopy(args);
  assert.equal(example.method,'scenario');
  assert.match(example.prompt,/时间码/);
  for(const patch of [{unverified:true},{_private:true},{entryPath:'readme.md'}])assert.equal(api.suggestCopy({...args,...patch}),null);
  assert.equal(api.suggestCopy({...args,name:'example',summaryClean:'把发票整理成费用清单。'}).method,'fields');
  const weak=api.suggestCopy({...args,name:'unseen-x',summaryClean:'unfamiliar concept without documented results'});
  assert.equal(weak.method,'trial');
  assert.match(weak.prompt,/未实测/);
  for (const s of JSON.parse(read('data/radar.json')).items) {
    const result=cards[s.id] || api.suggestCopy(s);
    assert.ok(result?.input && result?.output && valid(result?.prompt),s.id);
  }
});
const app=read('app.js');
const functions = ['usableSample','readLatestRadar'].map(name=>{
  const start=app.indexOf((name==='readLatestRadar'?'async ':'')+'function '+name+'(');
  assert.ok(start>=0);
  return app.slice(start,app.indexOf('\n}',start)+2);
}).join('\n');
test('radar uses Pages first, recovers from errors, ignores older mirrors and preserves errors when offline',async()=>{
  const now=Date.now(),fresh={sampledAt:new Date(now).toISOString(),items:[{stars:1,sourceUrl:'https://github.com/demo/test/blob/main/SKILL.md'}]};
  const old={...fresh,sampledAt:new Date(now-7200000).toISOString()};
  for(const [primary,mirror,expected,count] of [
    [fresh,old,fresh,1],[old,fresh,fresh,2],[old,{...old,sampledAt:new Date(now-8000000).toISOString()},old,2],
    [null,fresh,fresh,2],[{...fresh,items:[]},fresh,fresh,2],[null,null,null,2]
  ]){
    const calls=[];
    const fetch=async(url,options)=>{
      assert.equal(options.credentials,'omit');assert.ok(!options.headers);
      calls.push(url);
      const body=calls.length===1?primary:mirror;
      if(!body)throw Error('offline');
      return {ok:true,json:async()=>body};
    };
    const load=vm.runInNewContext(functions+';readLatestRadar',{fetch,AbortController,setTimeout,clearTimeout,RADAR_STALE_MS:5400000});
    if(expected)assert.equal(await load('local'),expected);
    else await assert.rejects(load('local'));
    assert.equal(calls.length,count);
    if(count===2)assert.match(calls[1],/^https:\/\/raw\.githubusercontent\.com\/Hans576\/shiji-skill-scout-pages\/main\//);
  }
});
