import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const site = new URL('../site/', import.meta.url);
const runtime = vm.createContext({URL});
for (const file of ['workflow-presets.js', 'workflow-audit.js', 'workflows.js']) {
  vm.runInContext(readFileSync(new URL(file, site), 'utf8'), runtime);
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

test('all four presets use catalog Skill IDs and at least three include parallel work', () => {
  const html = readFileSync(new URL('index.html',site), 'utf8');
  const catalog = JSON.parse(html.match(/<script id="catalog-data"[^>]*>([\s\S]*?)<\/script>/)[1]);
  const ids = new Set(catalog.skills.map(skill=>skill.id));
  assert.equal(presets.length,4);
  assert(presets.filter(preset=>preset.stages.some(stage=>stage.skillIds.length > 1)).length >= 3);
  assert(presets.every(preset=>preset.stages.every(stage=>stage.skillIds.every(id=>ids.has(id)))));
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

test('saved canvas offsets follow only matching cards and reject malformed positions', () => {
  const source = {id:'layout',name:'节点摆放',stages:[{
    id:'stage',title:'整理',skillIds:['a','b','c'],
    nodeOffsets:{a:{x:34.4,y:-123.6},b:{x:0,y:0},c:{x:'18',y:20},unused:{x:200,y:100}}
  }]};
  const [validated] = plain(workshop.validateWorkflows([source]));
  assert.deepEqual(validated.stages[0].nodeOffsets,{a:{x:34,y:-124}});
  assert.deepEqual(plain(workshop.validateWorkflows([validated]))[0],validated);
});
