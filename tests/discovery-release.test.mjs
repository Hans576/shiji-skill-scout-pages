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
    [{...fresh,status:'stale',sampledAt:new Date(now-600000).toISOString()},fresh,fresh,2],
    [{...fresh,sampledAt:new Date(now-3000000).toISOString()},fresh,fresh,2],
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

test('new real-world task families override incidental words in the description',()=>{
  const titles={
    'agent-architecture-audit':'检查智能助手的运行问题','approval-boundaries':'列出需先确认的操作',
    'clone-website':'按原页面还原网站','content-factory-operator':'安排内容制作与发布',
    'gimi-illustration':'按文章段落设计配图','ian-xiaohei-illustrations':'制作手绘风文章插图',
    'orquer-orchestrator':'协调多个助手分工','moto-global-flasher':'核对设备与固件版本',
    'afk':'整理离开期间的项目改动'
  };
  for(const [name,title] of Object.entries(titles)){
    const item=api.suggestCopy({name,entryPath:'SKILL.md',summaryClean:'Notes about memory and project plans'});
    assert.equal(item.method,'scenario');
    assert.equal(item.title,title);
    assert.ok(valid(item.prompt));
  }
});

test('published and browser examples cover illustrated, game and office tasks without guessing by ambiguous names',()=>{
  const suggest=(name,summaryClean)=>api.suggestCopy({name,summaryClean,entryPath:'skills/current/SKILL.md'});
  const cases=[
    ['3d-inflate','Turn PNG images into low-poly, game-ready 3D models.',/低多边形/],
    ['mochi','Builds interfaces inside Neovim with mochi.nvim, including popups.',/Neovim/],
    ['ebitengine-game','Creates 2D games in Go with Ebitengine v2.',/Ebitengine/],
    ['hwpx-editing','Read and edit HWPX files with Python.',/HWPX/],
    ['platform-picker','Recommends where to release a game first.',/首发顺序/],
    ['oil-visual','制作统一漫画墨线风格的解释图与透明插画素材。',/墨线漫画/],
    ['directing-stickman-videos','Turn notes into stick figure animated videos.',/火柴人.*MP4/],
    ['wechat-article-video-download','Save an embedded video from a public article.',/第 2 个视频.*MP4/],
    ['threejs-aaa-graphics-builder','Improve browser game lighting and shadows.',/Three\.js.*阴影/],
    ['architect',"Map a system's current architecture with diagrams and a staged scaling roadmap.",/架构图.*扩容/],
    ['audio-to-midi','Convert recordings into MIDI.',/录音.*MIDI.*MusicXML/],
    ['muse-xkit','Read trending public posts.',/公开讨论.*链接/],
    ['smart-charts','Turn XLSX data into offline interactive charts.',/HTML.*折线图/],
    ['godot-headless-workflow','Test Godot without an editor.',/Godot.*脚本/],
    ['gpt-image-2-skill','Create and edit images.',/透明背景.*PNG/],
    ['1688-api','1688.com API for bulk offers',/单价.*库存/],
    ['3d-asset-production','Clean up an asset before handoff.',/扫描模型.*尺寸/],
    ['agents','Build voice AI agents with ElevenLabs.',/语音助手.*转人工/],
    ['chisle','Enable Chisle mode for concise coding.',/最少的代码/],
    ['eval-creator-ci','Automated regressions for assistant replies.',/复测.*失败/],
    ['ue-async-threading','Move calculations off the game thread.',/UE5.*主线程/],
    ['release','正式发布：候选矩阵 → beta/main 同步 → annotated tag → 稳定 GitHub Release',/发布前.*先不改动/],
    ['hylo-setup','Walk through setup in chat.',/继续设置 Hylo/],
    ['clinical-evidence-reviewer','Compare evidence about a dental treatment.',/牙线.*证据局限/],
    ['skill-optimization','Optimizes skill file quality.',/SKILL\.md.*修改稿/],
    ['charles-ux-animation','Decides how an interface moves.',/按下.*过渡时长/],
    ['deerflow-maintainer-orchestrator','Comment-only GitHub issue or PR handling.',/问题单.*回复.*不发布/],
    ['5km-littlebox-illustrations','Create hand-drawn Littlebox article illustrations.',/小盒.*手绘/]
  ];
  for(const [name,summary,expected] of cases){
    const copy=suggest(name,summary);
    assert.equal(copy.method,'scenario',name);
    assert.match(copy.prompt,expected);
    assert.ok(valid(copy.prompt) && copy.input && copy.output,name);
    assert.ok(copy.title.length<=12 && copy.input.length<=15 && copy.output.length<=15,name);
  }
  for(const name of ['mochi','platform-picker','oil-visual','clinical-evidence-reviewer','agents','release']){
    assert.equal(suggest(name,'Unrelated service without documented examples.').method,'trial',name);
  }
});

test('show a later empty retry queue separately without masking other sources or changing sample time',()=>{
  const src=app.slice(app.indexOf('function partialStatus('),app.indexOf('function radarStatusMarkup('));
  const status=vm.runInNewContext(src+';partialStatus',{usableSample:Date.parse,esc:String,localDate:String});
  const checkedAt='2026-12-12T09:40:42.977Z';
  const failed={failedChecks:1,retryPending:1,discoveryLanes:6,totalLanes:6,errors:{github_404:1},retryUpdate:{pending:0,checkedAt}};
  const sample=Date.parse('2026-12-12T09:33:25.478Z');
  assert.match(status({coverage:failed},sample),/无待重试项/);
  for(const change of [{discoveryLanes:5},{errors:{github_rate_limited:1}},{retryUpdate:null},{retryUpdate:{pending:1,checkedAt}}]){
    assert.match(status({coverage:{...failed,...change}},sample),/部分来源待核对/);
  }
  assert.match(status({coverage:failed},Date.parse(checkedAt)),/部分来源待核对/);
});

test('the first filter click builds on-demand categories and reveals sorting and batch actions together',()=>{
  const from = app.indexOf('  const discoveryToggle =');
  const body = app.slice(from,app.indexOf('  const discoveryChoice =',from));
  const ui = {discoveryFiltersOpen:false};
  let refreshed, focused;
  const button = {focus:()=>{focused=true}};
  const click = vm.runInNewContext('()=>{'+body+'}', {
    ui, t:{closest:()=>button}, render:()=>{refreshed=ui.discoveryFiltersOpen},
    document:{getElementById:id=>id==='discovery-filter-toggle'?button:null}
  });
  click();
  assert.equal(refreshed,true);
  assert.equal(focused,true);
  click();
  assert.equal(refreshed,false);
});
