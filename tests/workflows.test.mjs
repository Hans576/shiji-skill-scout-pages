import { readCatalog } from '../scripts/read-catalog.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const site = new URL('../site/', import.meta.url);
const runtime = vm.createContext({URL,structuredClone,githubEntry:()=>null});
for (const file of ['skill-card-copy.js','workflow-presets.js', 'workflow-audit.js', 'workflows.js']) {
  const code = readFileSync(new URL(file, site), 'utf8');
  // Exercise the actual handlers without adding debug hooks to the public site.
  vm.runInContext(code.replace('globalThis.ScoutWorkshop =', 'globalThis.handlers = {textSteps,markdownFor,sharePreview,share,applyAuditFix,current}; globalThis.ScoutWorkshop ='), runtime);
}
const {ScoutWorkflowAudit: audit, ScoutWorkshop: workshop, ScoutWorkflowPresets: presets} = runtime;
const plain = value => JSON.parse(JSON.stringify(value));

test('old flattened and step-based workflows retain their data and become serial stages', () => {
  const legacy = [{
    id:'legacy', name:'原工作流', description:'保留说明', steps:[
      {id:'old', title:'片头', skillIds:['a','b','c','d'], note:'保留备注', resourceUrls:['https://example.org/']},
      {id:'old_part1', title:'修改字幕', skillId:'e'}
    ]
  }, {id:'flat',name:'早期版本',skillIds:['a','b']}];
  const [first, second] = plain(workshop.validateWorkflows(legacy));
  assert.deepEqual(first.stages.map(stage => stage.skillIds), [['a'],['b'],['c'],['d'],['e']]);
  assert.equal(new Set(first.stages.map(stage=>stage.id)).size, 5);
  assert.deepEqual(first.stages[0], {...legacy[0].steps[0], skillIds:['a']});
  assert.equal(first.stages.at(-1).id, 'old_part1');
  assert.deepEqual(second.stages.map(stage => stage.skillIds), [['a'],['b']]);
  assert.deepEqual(plain(workshop.validateWorkflows([first,second])), [first,second]);
});

test('stage-based imports preserve parallel nodes and cap the group size at three', () => {
  const workflow = {id:'modern',name:'并行模板',stages:[{id:'st1',title:'过程',skillIds:['a','b','c']}]};
  assert.deepEqual(plain(workshop.validateWorkflows([workflow])[0].stages[0].skillIds), ['a','b','c']);
  workflow.stages[0].skillIds.push('d');
  assert.throws(() => workshop.validateWorkflows([workflow]), /up to three/);
});

test('canvas node titles are optional and belong only to their stage Skills', () => {
  const source = {id:'personal',name:'纸面流程',stages:[{
    id:'stage',title:'整理',skillIds:['a','b'],nodeTitles:{a:' 整理脚本 ',b:'分镜备稿',unused:'不应留下'}
  }]};
  const [validated] = plain(workshop.validateWorkflows([source]));
  assert.deepEqual(validated.stages[0].nodeTitles,{a:'整理脚本',b:'分镜备稿'});
  const [old] = plain(workshop.validateWorkflows([{...source,stages:[{id:'stage',title:'整理',skillIds:['a']}]}]));
  assert.equal(old.stages[0].nodeTitles,undefined);
});

test('all four presets use catalog Skills or explicit manual steps and at least three include parallel work', () => {
  const catalog = readCatalog(new URL('catalog-data.js',site));
  const ids = new Set(catalog.skills.map(skill=>skill.id));
  assert.equal(presets.length,4);
  assert(presets.filter(preset=>preset.stages.some(stage=>stage.skillIds.length > 1)).length >= 3);
  const manual = plain(runtime.ScoutWorkflowManual);
  assert.deepEqual(manual.map(item=>item.id),['wf_manual_script','wf_manual_footage','wf_manual_ue']);
  assert(manual.every(item=>item.manual && !ids.has(item.id)));
  assert(presets.every(preset=>preset.stages.every(stage=>stage.skillIds.every(id=>ids.has(id) || manual.some(item=>item.id===id)))));
});

test('workflow audit validates typed handoffs and keeps uncertain matches provisional', () => {
  const samples = {
    create:{id:'create',title:'做演示文稿',group:'slides',input:'大纲',output:'可编辑PPTX',inputTags:['outline'],outputTags:['pptx'],role:'generate'},
    review:{id:'review',title:'核对演示文稿',input:'PPTX',output:'已校对PPTX',inputTags:['pptx'],outputTags:['pptx'],role:'review'},
    dev:{id:'dev',title:'修改代码',input:'代码仓库',output:'补丁',inputTags:['code'],outputTags:['code'],role:'code'},
    similar:{id:'similar',title:'排演示文稿',group:'slides',input:'大纲',output:'可编辑PPTX',inputTags:['outline'],outputTags:['pptx'],role:'generate'},
    draft:{id:'draft',title:'按简介估算',input:'选题',output:'文本',inputTags:['topic'],outputTags:['text'],role:'generate',estimated:true}
  };
  const run = (...lists) => plain(audit.analyze(lists.map((skillIds,i)=>({title:'阶段'+i,skillIds})),id=>samples[id],tag=>tag));
  const green = run(['create'], ['review']);
  assert.equal(green.status,'ok');
  assert.deepEqual(green.input,['大纲']);
  assert.deepEqual(green.output,['已校对PPTX']);
  assert.equal(run(['create'], ['dev']).status,'error');
  assert.equal(run(['draft'], ['dev']).status,'warn');
  const warnings = run(['create','similar','review'],['create']).issues;
  for (const type of ['overlap','parallel','duplicate']) assert(warnings.some(issue=>issue.type===type));
  const reversed = run(['review','create'],['create']);
  assert.deepEqual(reversed.issues.find(issue=>issue.type==='parallel').fix,{stepIndex:0,skillId:'review'});
  assert.deepEqual(reversed.issues.find(issue=>issue.type==='duplicate').fix,{stepIndex:1,skillId:'create'});
  assert.equal(warnings.find(issue=>issue.type==='overlap').fix,undefined);
  const pending = run(['create']);
  assert(pending.reviewNeeded);
  assert(pending.issues.some(issue=>issue.type==='short'));
});

test('manual connections retain forward routes and reject stale, duplicate or reverse endpoints', () => {
  const stage = (id,skillId)=>({id,title:id,skillIds:[skillId]});
  const start = {stageId:'start',skillId:'writer'};
  const end = {stageId:'end',skillId:'checker'};
  const source = {id:'personal',name:'跳过中间阶段',stages:[stage('start','writer'),stage('middle','slides'),stage('end','checker')],
    links:[{from:start,to:end},{from:end,to:null},{from:start,to:end},{from:end,to:start},{from:{...start,skillId:'missing'},to:end}]};
  const [validated] = plain(workshop.validateWorkflows([source]));
  assert.deepEqual(validated.links,source.links.slice(0,2));
  const [empty] = plain(workshop.validateWorkflows([{...source,links:[]}]));
  assert.deepEqual(empty.links,[]);
});

test('manual connection audit uses linked sources and the selected delivery endpoints', () => {
  const stage = (id)=>({id,title:id,skillIds:[id]});
  const make = (id,input,inputTags,output,outputTags,role)=>({id,title:id,input,inputTags,output,outputTags,role});
  const samples = {
    first:make('first','原网页',['web'],'网页',['web'],'generate'),
    middle:make('middle','文稿',['doc'],'演示稿',['pptx'],'generate'),
    last:make('last','浏览器页面',['web'],'检查记录',['doc'],'review')
  };
  const analyze = links=>plain(audit.analyze(['first','middle','last'].map(stage),id=>samples[id],tag=>tag,links));
  const from = id=>({stageId:id,skillId:id});
  assert(analyze().issues.some(issue=>issue.type==='bridge'));
  const linked = analyze([{from:from('first'),to:from('last')},{from:from('first'),to:null}]);
  assert(!linked.issues.some(issue=>issue.type==='bridge'));
  assert(linked.issues.some(issue=>issue.type==='unlinked'));
  assert.deepEqual(linked.input,['原网页','文稿']);
  assert.deepEqual(linked.output,['网页']);
});

const outcomeSkill = (id,input,inputTags,output,outputTags,extra={})=>
  ({id,title:id,input,inputTags,output,outputTags,...extra});
const outcomeStage = (id,title,skillIds=[id])=>({id,title,skillIds});
const endpoint = (stageId,skillId=stageId)=>({stageId,skillId});
const wire = (from,to)=>({from:typeof from === 'string' ? endpoint(from) : from,
  to:typeof to === 'string' ? endpoint(to) : to});
const outcomeOf = (stages,samples,links)=>plain(audit.analyze(stages,id=>samples[id],tag=>tag,links).outcome);

test('outcome previews real input, parallel work, and audited terminal deliverables', () => {
  const samples = {
    story:outcomeSkill('story','故事构想',['topic'],'分集大纲与剧本',['outline'],{role:'generate'}),
    image:outcomeSkill('image','剧本',['outline'],'分镜设定稿',['image'],{role:'design'}),
    audio:outcomeSkill('audio','台词',['outline'],'旁白音频',['audio']),
    edit:outcomeSkill('edit','分镜和音频',['image','audio'],'字幕成片',['video'],{role:'generate'}),
    check:outcomeSkill('check','成片',['video'],'已审校 MP4',['video'],{role:'review'})
  };
  const stages = [outcomeStage('story','整理剧本'),outcomeStage('assets','准备素材',['image','audio']),
    outcomeStage('edit','剪辑成片'),outcomeStage('check','检查字幕和画面')];
  const result = outcomeOf(stages,samples);
  assert.equal(result.status,'ok');
  assert.equal(result.count,4);
  assert.equal(result.parallel,1);
  assert.deepEqual(result.input,['故事构想']);
  assert.deepEqual(result.rows[1].inputs,['分集大纲与剧本']);
  assert.deepEqual(result.rows[1].outputs,['分镜设定稿','旁白音频']);
  assert.deepEqual(result.output,['已审校 MP4']);
  assert.deepEqual(result.outputTags,['video']);
  assert.equal(result.reviewNeeded,false);
  assert.equal(result.rows[3].final,true);
});

test('an isolated terminal after a broken link cannot become a new workflow start', () => {
  const samples = Object.fromEntries([
    outcomeSkill('first','素材',['source'],'剧本',['script']),
    outcomeSkill('middle','剧本',['script'],'分镜',['storyboard']),
    outcomeSkill('last','分镜',['storyboard'],'视频',['video'])
  ].map(card=>[card.id,card]));
  const stages = [outcomeStage('first','写剧本'),outcomeStage('middle','画分镜'),outcomeStage('last','输出视频')];
  const broken = [wire('first','middle'),wire('last',null)];
  const before = outcomeOf(stages,samples,broken);
  assert.equal(before.status,'warn');
  assert.equal(before.count,2);
  assert.deepEqual(before.input,['素材']);
  assert.deepEqual(before.output,[]);
  assert.deepEqual(before.lastOutput,['分镜']);
  assert.match(before.message,/第 3 步/);

  const fixed = [...broken,wire('middle','last')];
  const after = outcomeOf(stages,samples,fixed);
  assert.equal(after.status,'ok');
  assert.equal(after.count,3);
  assert.deepEqual(after.output,['视频']);
  assert.notEqual(after.signature,before.signature);
  assert.equal(outcomeOf(stages,samples,fixed.toReversed()).signature,after.signature);

  const deleted = outcomeOf([stages[0],stages[2]],samples,[wire('first','last'),wire('last',null)]);
  assert.equal(deleted.status,'error');
  assert.match(deleted.message,/第 1 步与第 2 步/);
  assert.deepEqual(deleted.output,[]);
  assert.equal(deleted.count,1);
  assert.equal(deleted.rows.length,2);
  assert.match(deleted.rows[1].summary,/需要「分镜」.*上游目前能提供「剧本」/);
});

test('outcome skips empty automatic stages but leaves incomplete and provisional deliveries visible', () => {
  const samples = {
    start:outcomeSkill('start','原文',['source'],'大纲',['outline']),
    end:outcomeSkill('end','大纲',['outline'],'可编辑 PPTX',['pptx']),
    repo:outcomeSkill('repo','待核实',[],'待核实',[],{unverified:true,estimated:true})
  };
  assert.equal(outcomeOf([],samples).status,'empty');
  assert.equal(outcomeOf([outcomeStage('empty','空位',[])],samples,[]).status,'empty');
  const stages = [outcomeStage('start','整理'),outcomeStage('gap','待选',[]),outcomeStage('end','演示')];
  const spaced = outcomeOf(stages,samples);
  assert.equal(spaced.status,'warn');
  assert.equal(spaced.count,2);
  assert.deepEqual(spaced.output,['可编辑 PPTX']);
  assert.deepEqual(spaced.steps.map(step=>step.firstStep),[1,3]);
  const noFinish = outcomeOf(stages,samples,[wire('start','end')]);
  assert.match(noFinish.message,/待连接终点|第 2 步仍需接上/);
  assert.deepEqual(noFinish.output,[]);
  assert.deepEqual(noFinish.lastOutput,['可编辑 PPTX']);

  const pending = outcomeOf([stages[0],outcomeStage('repo','候选工具'),stages[2]],samples);
  assert.equal(pending.status,'warn');
  assert.equal(pending.count,3);
  assert.match(pending.message,/待核实/);
  assert.deepEqual(pending.output,[]);
  assert.deepEqual(pending.lastOutput,['大纲']);
  assert.doesNotMatch(pending.rows[1].summary,/得到「待核实」/);
});

test('outcome keeps a full long workflow and compacts its presentation into four rows', () => {
  const stages = Array.from({length:6},(_,i)=>outcomeStage('step'+i,'流程 '+(i+1)));
  const samples = Object.fromEntries(stages.map(({id},i)=>[id,outcomeSkill(id,'材料 '+i,
    ['input'+i],'阶段 '+(i+1)+' 成果',['input'+(i+1)])]));
  const result = outcomeOf(stages,samples);
  assert.equal(result.status,'ok');
  assert.equal(result.count,6);
  assert.equal(result.steps.length,6);
  assert.equal(result.rows.length,4);
  assert.equal(result.rows[2].firstStep,3);
  assert.equal(result.rows[2].lastStep,5);
  assert.match(result.rows[2].summary,/流程 3.*流程 4.*流程 5/);
  assert.deepEqual(result.output,['阶段 6 成果']);
});

test('saved canvas offsets follow only matching cards and reject malformed positions', () => {
  const source = {id:'layout',name:'节点摆放',stages:[{
    id:'stage',title:'整理',skillIds:['a','b','c'],
    nodeOffsets:{a:{x:34.4,y:-123.6},b:{x:0,y:0},c:{x:'18',y:20},unused:{x:200,y:100}}
  }]};
  const [validated] = plain(workshop.validateWorkflows([source]));
  assert.deepEqual(validated.stages[0].nodeOffsets,{a:{x:34,y:-124}});
  assert.deepEqual(plain(workshop.validateWorkflows([validated]))[0],validated);
});

const skills = readCatalog(new URL('catalog-data.js',site)).skills;
const cards = new Map(skills.map(skill=>[skill.id,skill]));
function fixture(localSkills = skills) {
  let workflows = [], packet, filename;
  workshop.init({getWorkflows:()=>workflows,saveWorkflows:data=>{ workflows=data; },
    getResources:()=>[],getSkills:()=>localSkills,getPublicSkills:()=>skills,
    skillProfile:runtime.skillWorkflowProfile,skillPrompt:()=>'',isPersonal:()=>false,
    tagLabel:tag=>tag,overlapGroup:()=>'',notify:()=>{},download:(data,name)=>{packet=plain(data);filename=name;}});
  return {download:(workflow,options={})=>{
    runtime.handlers.share(runtime.handlers.sharePreview(workflow),options);
    return packet;
  },filename:()=>filename,latest:()=>workflows.at(-1)};
}
function report(workflow) {
  return plain(audit.analyze(workflow.stages,id=>{
    const skill = cards.get(id);
    return skill && {id,title:skill.titleZh,...runtime.skillWorkflowProfile(skill)};
  },tag=>tag,workflow.links));
}

test('official templates name preparation, intended deliverables and separate review reports',()=>{
  const expected = {
    wf_video:[/MP4/,/视觉参考.*音色.*原视频.*Remotion/],
    wf_game:[/可试玩.*UE5/,/玩法.*尺寸.*UE5/,/回归/],
    wf_web:[/可运行网页.*源码/,/页面需求.*交互要求.*文案.*验收/,/截图/],
    wf_office:[/可编辑 PPTX/,/销售表.*大纲.*素材.*校对/]
  };
  for (const workflow of presets) {
    const [product,preparation,attachment] = expected[workflow.id];
    const result = report(workflow);
    assert.deepEqual(result.issues.filter(issue=>issue.type!=='review'),[]);
    assert.match(result.outcome.input.join(),preparation);
    assert.match(result.output.join(),product);
    if (attachment) assert.match(result.supplements.join(),attachment);
    else assert.deepEqual(result.supplements,[]);
  }
});

test('one-click media review preserves the video and includes the attachment in export and re-import',()=>{
  const {latest,download} = fixture();
  runtime.handlers.applyAuditFix(presets[0],'review-add','generative-media-skills');
  const edited = latest();
  assert.equal(edited.stages.length,6);
  const packet = download(edited);
  assert.match(packet.checklist.deliverables.join(),/MP4/);
  assert.match(packet.checklist.supplements.join(),/清单/);
  assert(workshop.importTemplate(packet));
  assert.equal(report(latest()).reviewNeeded,false);
  assert.deepEqual(report(latest()).output,report(presets[0]).output);
  assert.match(runtime.handlers.textSteps(latest(),false),/主成品.*MP4.*\n审校附件.*清单/);
});

test('goal and private notes stay local by default while mandatory instructions survive round trips',()=>{
  const {latest,download} = fixture();
  assert.equal(workshop.createFromGoal('unknown','做短片'),false);
  assert.equal(workshop.createFromGoal('wf_video',' '),false);
  const id = workshop.createFromGoal('wf_video','自备剧本，做一部私人短片',{hasScript:true});
  const draft = latest();
  assert.equal(draft.id,id);
  assert.equal(draft.isPreset,false);
  assert.equal(draft.stages[0].skillIds[0],'wf_manual_script');
  draft.stages[1].note='私人备注';
  assert.match(runtime.handlers.textSteps(draft,false),/自备剧本.*私人短片/);
  assert.match(runtime.handlers.markdownFor(draft),/自备剧本.*私人短片/);
  assert.deepEqual(report(draft).output,report(presets[0]).output);
  const packet = download(draft);
  assert.doesNotMatch(JSON.stringify(packet),/私人/);
  assert.match(JSON.stringify(packet),/缺少视频文件时暂停合成/);
  assert(workshop.importTemplate(packet));
  assert.match(runtime.handlers.textSteps(latest(),false),/缺少视频文件时暂停合成/);
  assert.equal(download(draft,{notes:true}).workflow.goal,draft.goal);
  assert.equal(download(draft,{notes:true}).workflow.stages[1].note,draft.stages[1].note);
  assert.deepEqual(report(latest()).output,report(presets[0]).output);
});

test('shared templates default to public titles and profiles, remap links and leave the personal workflow intact',()=>{
  const privateSkill = {id:'private_upload',name:'私人上传',_private:true};
  const localOnly = {id:'private_live',name:'私人试用'};
  const localOverride = {...cards.get('frontend-design'),titleZh:'私人改名',_note:'私人笔记'};
  const {download,filename,latest} = fixture([...skills,privateSkill,localOnly,localOverride]);
  const workflow = {id:'private_workflow',name:'私人上传工作流',description:'私人说明',goal:'私人目标',
    stages:[
      {id:'private_stage',title:'私人上传',skillIds:['private_upload','frontend-design','private_live'],
        nodeTitles:{private_upload:'不公开的别名','frontend-design':'私人节点'},
        nodeOffsets:{private_upload:{x:10,y:5},'frontend-design':{x:5,y:-5}},
        note:'私人补充',resourceUrls:['https://example.org/?item=private_link']},
      {id:'private_end',title:'私人收尾',skillIds:['webapp-testing'],note:'',resourceUrls:[]}
    ],
    links:[
      {from:{stageId:'private_stage',skillId:'private_upload'},to:{stageId:'private_end',skillId:'webapp-testing'}},
      {from:{stageId:'private_stage',skillId:'frontend-design'},to:{stageId:'private_end',skillId:'webapp-testing'}},
      {from:{stageId:'private_end',skillId:'webapp-testing'},to:null}
    ]};
  const original = structuredClone(workflow);
  const packet = download(workflow);
  assert.doesNotMatch(JSON.stringify(packet),/私人|private_|不公开的别名/);
  assert.equal(filename(),'拾技-分享模板.json');
  assert.equal(packet.workflow.stages[0].title,cards.get('frontend-design').titleZh);
  assert.deepEqual(packet.workflow.stages[0].nodeOffsets,{'frontend-design':{x:5,y:-5}});
  assert.equal(packet.workflow.links.length,2);
  assert.equal(packet.workflow.links[0].from.stageId,packet.workflow.stages[0].id);
  assert.equal(packet.workflow.links[0].to.stageId,packet.workflow.stages[1].id);
  assert.equal(packet.workflow.links[1].to,null);
  assert(workshop.importTemplate(packet));
  assert.deepEqual(plain(latest().links),packet.workflow.links);
  const named = download(workflow,{labels:true});
  assert.equal(named.workflow.name,workflow.name);
  assert.equal(named.workflow.description,workflow.description);
  assert.equal(named.workflow.stages[0].title,'私人上传');
  assert.deepEqual(named.workflow.stages[0].nodeTitles,{'frontend-design':'私人节点'});
  assert.doesNotMatch(JSON.stringify(named),/private_|不公开的别名|私人目标|私人补充/);
  assert.equal(filename(),'拾技-分享模板.json');
  const withUrls = download(workflow,{resources:true});
  assert.deepEqual(withUrls.workflow.stages[0].resourceUrls,workflow.stages[0].resourceUrls);
  assert.doesNotMatch(JSON.stringify(withUrls),/私人/);
  assert.deepEqual(workflow,original);
});

test('a private first step becomes a neutral placeholder and incoming templates cannot bind to local uploads',()=>{
  const {download,latest} = fixture([...skills,{id:'private_one',trustTier:'private',name:'私人上传'}]);
  const draft = {id:'private_id',name:'私人上传工作流',description:'',stages:[
    {id:'private_step',title:'私人上传',skillIds:['private_one'],resourceUrls:[],note:''}
  ]};
  const packet = download(draft);
  assert.doesNotMatch(JSON.stringify(packet),/私人|private_/);
  assert.deepEqual(packet.workflow.stages[0].skillIds,[]);
  assert.equal(packet.workflow.stages[0].title,'待选择 Skill');
  assert.equal(workshop.importTemplate({...packet,workflow:draft}),false);
  assert.equal(latest(),undefined);
});

test('video and narration are both mandatory and broken routes reach copy, markdown and shared checklist',()=>{
  const {download} = fixture();
  const video = presets[0];
  assert(video.links.some(link=>link.from.skillId==='elevenlabs-tts' && link.to?.skillId==='remotion-captions'));
  assert(!video.links.some(link=>link.from.skillId==='elevenlabs-tts' && link.to?.skillId==='seedance2-prompt'));
  for (const [id,missing] of [['wf_manual_footage',/缺少必需输入.*原视频/],['elevenlabs-tts',/缺少必需输入.*旁白/]]) {
    const broken = {...video,links:video.links.filter(link=>link.from.skillId!==id)};
    assert.equal(report(broken).status,'error');
    assert.deepEqual(report(broken).output,[]);
    assert.match(runtime.handlers.textSteps(broken,false),missing);
    assert.match(runtime.handlers.markdownFor(broken),missing);
    assert.match(download(broken).checklist.issues.join(),missing);
  }
});

test('later terminal with no incoming link is not promoted to a valid entry in copy',()=>{
  fixture();
  const video=presets[0];
  const broken={...video,links:video.links.filter(link=>link.to?.skillId!=='remotion-captions')};
  const instructions=runtime.handlers.textSteps(broken,false);
  assert.match(instructions,/缺少上游/);
  assert.match(instructions,/主成品待确认/);
  assert.doesNotMatch(instructions,/主成品（预计交付）/);
});
