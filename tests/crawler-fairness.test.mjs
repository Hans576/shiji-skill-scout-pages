import assert from 'node:assert/strict';
import test from 'node:test';
import {checkEntries,collectRadar,makeGitHub,pickRadarCards,planChecks} from '../crawler.mjs';

const now = Date.parse('2026-12-12T04:00:00Z');
const iso = time => new Date(time).toISOString();
const DAY = 86400000;
const many = (count,fn)=>Array.from({length:count},(_,index)=>fn(index));
const row = (id,changes={})=>({repo:{id,slug:'team/r'+id,stars:id%2 ? 3000 : 5,pushedAt:'p'},observe:now-id,...changes});
const checkpoint = (id,paths)=>row(id,{checkpoint:{totalPaths:paths,pending:[],retryAt:0},lastCheckedAttempt:now-id});

test('separate early/ordinary/large/refresh slots, respect retries, lend spare capacity and rotate by age',()=>{
  const ordinary = many(60,i=>checkpoint(100+i,99));
  const large = many(70,i=>checkpoint(200+i,1000));
  const fresh = many(30,i=>row(300+i));
  const refresh = many(30,i=>row(400+i,{checked:now-4*DAY}));
  const later = row(888,{checkpoint:{totalPaths:800,retryAt:now+1}});
  const cached = row(999,{checkedPush:'p',queueSchema:3,checked:now-5000});
  const candidates = [...large,...ordinary,...refresh,...fresh,later,cached];
  const first = planChecks(candidates,now);
  assert.deepEqual(first.used,{first:12,regular:10,large:6,refresh:7});
  assert.equal(new Set(first.picked).size,35);
  assert(!first.picked.includes(cached) && !first.picked.includes(later));
  for (const small of [true,false]) assert(first.picked.filter(item=>fresh.includes(item) && (item.repo.stars<=500)===small).length>=4);
  assert(first.picked.includes(large.at(-1)));
  assert.equal(planChecks(large,now).used.large,35);
  const selected=new Set(first.picked);
  const next = planChecks(candidates.map(item=>selected.has(item)?{...item,lastCheckedAttempt:now}:item),now);
  assert(!next.picked.some(item=>first.picked.some(other=>other.repo.id===item.repo.id)));
});

test('a saturated 58-place radar still includes recent paths, growth, niche and top stars without duplicate repos',()=>{
  const group=(name,n,extra)=>many(n,i=>({id:name+i,repo:'team/'+name+i,stars:2000,...extra(i)}));
  const rising=group('rising',40,i=>({growth:100-i}));
  const history=group('history',18,i=>({starHistory:{added:50-i}}));
  const niche=group('niche',13,i=>({stars:100+i}));
  const high=group('high',20,i=>({stars:70000-i}));
  const fresh=group('new',18,()=>({firstDiscoveredAt:iso(now),stars:700}));
  const ranked=[...rising,...history,...high,...niche,...fresh];
  const first=pickRadarCards(ranked,now);
  assert.equal(first.length,58);
  assert.equal(new Set(first.map(card=>card.repo)).size,58);
  for(const [group,amount] of [[fresh,12],[high,10],[niche,10],[history,8],[rising,18]]) {
    assert.equal(first.filter(card=>group.includes(card)).length,amount);
  }
  const rotation=pickRadarCards(ranked,now+100,Object.fromEntries(first.map(card=>[card.id,now])));
  assert(fresh.every(card=>first.includes(card)||rotation.includes(card)));
  const duplicates=pickRadarCards([...ranked,...ranked],now);
  assert.equal(new Set(duplicates.map(card=>card.repo)).size,duplicates.length);
});

const sha = n=>n.toString(16).padStart(40,'0');
function apiFor({slug='team/tools',paths=['a'],revision=1,count=1}={}) {
  const calls = [];
  const repository={id:99,full_name:slug,default_branch:'main',stargazers_count:20,
    license:{spdx_id:'MIT'},name:'tools',pushed_at:iso(now+revision)};
  const ok = data=>({ok:true,data});
  return {calls,stats:()=>({requests:calls.length,errors:{}}),json:async route=>{
    calls.push(route);
    if(route.startsWith('/search/repositories?'))return ok({items:[repository],total_count:count});
    if(route==='/repos/'+slug)return ok(repository);
    if(route.includes('/commits/'))return ok({sha:sha(revision),commit:{tree:{sha:sha(30)}}});
    if(route.includes('/git/trees/'))return ok({tree:[{type:'blob',path:'README.md'},
      ...paths.map((name,index)=>({mode:'100644',type:'blob',size:350,path:name+'/SKILL.md',sha:sha(index+100)}))]});
    if(route.includes('/git/blobs/')) {
      const name = paths[parseInt(route.split('/').at(-1),16)-100];
      const text = '---\nname: '+name+'\ndescription: Turn a small list of facts into a concise summary for readers.\n---\n## Usage\n'+
        'Read supplied notes, keep dates and names as written, and check each summary against the source. '.repeat(3);
      return ok({encoding:'base64',content:Buffer.from(text).toString('base64')});
    }
    if(route.includes('/stargazers/history'))return ok([]);
    assert.fail(route);
  }};
}
const run=(api,time=now,state={},old=null,catalog={skills:[]})=>collectRadar({catalog,api,now:time,state,old});

test('an incomplete GitHub response keeps valid hits but retries the page and reports partial coverage',async()=>{
  const api=apiFor({count:100});
  const fetch=api.json;
  api.json=async route=>{
    const result=await fetch(route);
    if (route.startsWith('/search') && route.includes('claude-skills')) result.data.incomplete_results=true;
    return result;
  };
  const first=await run(api,now,{searchPages:{'community-active':2}});
  assert.equal(first.output.status,'partial');
  assert.equal(first.output.coverage.discoveryLanes,5);
  assert.deepEqual(first.output.coverage.incompleteLanes,['community-active']);
  assert.equal(first.output.items[0].repo,'team/tools');
  assert.equal(first.state.searchPages['community-active'],2);
  const next=await run(apiFor({count:100}),now+1800000,first.state,first.output);
  assert.equal(next.state.searchPages['community-active'],3);
  assert.equal(next.output.coverage.discoveryLanes,6);
});

test('discovery is per repo id and path, survives push, rename and repo cache eviction, and ignores re-check times',async()=>{
  const first = await run(apiFor({count:100}));
  assert.equal(first.output.items[0].firstDiscoveredAt,iso(now));
  const api = apiFor({revision:2,slug:'renamed/tools',count:100});
  const again=await run(api,now+DAY,first.state,first.output);
  assert.equal(again.output.items[0].firstDiscoveredAt,iso(now));
  assert.equal(again.output.items[0].verifiedAt,iso(now+DAY));
  const pages=api.calls.filter(route=>route.startsWith('/search')).map(route=>new URL(route,'https://example.org').searchParams.get('page'));
  assert.deepEqual(pages,['1','2','2','2','2','2']);
  const added=await run(apiFor({revision:3,paths:['a','b']}),now+2*DAY,again.state,again.output);
  assert.equal(added.output.items[0].entryPath,'b/SKILL.md');
  assert.equal(added.output.items[0].firstDiscoveredAt,iso(now+2*DAY));
  const evicted = await run(apiFor({revision:4}),now+20*DAY,{...added.state,repositories:{}});
  assert.equal(evicted.output.items[0].firstDiscoveredAt,iso(now));
  assert.equal(evicted.output.coverage.visibleFirstDiscoveries7d,0);
});

test('legacy entries, existing catalog paths and restored old publications never acquire a new date',async()=>{
  const first=await run(apiFor());
  const legacy=structuredClone(first.state.repositories);
  delete legacy[99].discoveryTracked;
  delete legacy[99].entries[0].firstDiscoveredAt;
  const again=await run(apiFor({revision:2}),now+DAY,{repositories:legacy});
  assert.equal(again.output.items[0].firstDiscoveredAt,null);
  const fromCatalog=await run(apiFor(),now,{},null,{skills:[{repo:'team/tools',entryPath:'a/SKILL.md',id:'a'}]});
  assert.equal(fromCatalog.output.items[0].firstDiscoveredAt,null);
  const snapshot={items:[{repo:'team/tools',entryPath:'a/SKILL.md',verifiedAt:iso(now-DAY)}]};
  const recovered=await run(apiFor(),now,{},snapshot);
  assert.equal(recovered.output.items[0].firstDiscoveredAt,null);
});

test('new paths survive the 12-item cutoff and the ledger remembers every verified path',async()=>{
  const repo={id:99,slug:'team/tools',pushedAt:'p',defaultBranch:'main',license:'MIT'};
  const paths=many(16,i=>'item'+String(i).padStart(2,'0'));
  const api=apiFor({paths});
  const ledger={};
  let prev={};
  for(let run=0;run<6;run++)prev=await checkEntries(api,repo,prev,now+run,new Map(),ledger);
  assert.equal(Object.keys(ledger).length,16);
  assert.equal(prev.entries.length,12);
  assert(prev.entries.some(entry=>entry.path==='item15/SKILL.md' && entry.firstDiscoveredAt===iso(now+5)));
  assert.equal(prev.entries[0].verifiedAt,iso(now));
});

test('GitHub client enforces the unchanged 430 actual request ceiling',async()=>{
  let requests=0;
  const api=makeGitHub('',async()=>{ requests++; return {ok:true,json:async()=>({})}; });
  for(let n=0;n<450;n++)await api.json('/repos/team/project');
  assert.equal(requests,430);
  assert.equal(api.stats().errors.request_budget,20);
});

test('pinned supplemental reads verify Git contents and never expose credentials or discard a pending file', async()=>{
  const {createHash}=await import('node:crypto');
  const body=Buffer.from('Example body');
  const blob=createHash('sha1').update('blob '+body.length+'\0').update(body).digest('hex');
  const commit='a'.repeat(40);
  let status=200,rawCount=0;
  const api=makeGitHub('private-sample',async (u,opts)=>{
    if (u.hostname==='api.github.com') return Response.json({encoding:'base64',content:body.toString('base64')});
    rawCount++;
    assert.equal(u.hostname,'raw.githubusercontent.com');
    assert(u.pathname.includes('/'+commit+'/'));
    assert.equal(opts.headers?.Authorization,undefined);
    assert.equal(opts.redirect,'error');
    return new Response(body,{status});
  });
  const pending=many(16,i=>({sha:blob,path:'tool '+i+'/SKILL.md'}));
  const prev={checkpoint:{pending,accepted:[],commit,attempt:0,preferred:[]}};
  const next=await checkEntries(api,row(1).repo,prev,now,new Map());
  assert.equal(next.checkpoint.pending.length,4);
  assert.equal(next.checkpoint.pending[0].path,'tool 12/SKILL.md');
  assert.equal(api.stats().requests,3);
  assert.equal(api.stats().extraVerified,9);
  assert.equal(pending.length,16);
  assert.equal(await api.extraFile('team/test',commit,{sha:'b'.repeat(40),path:'SKILL.md'}),null);
  status=429;
  const paused=await checkEntries(api,row(1).repo,prev,now,new Map());
  assert.equal(paused.checkpoint.pending.length,13);
  assert.equal(api.stats().rawPaused,true);
  await checkEntries(api,row(1).repo,prev,now,new Map());
  assert.equal(rawCount,11);
});

test('a due retry has a turn despite long queues, without crowding out normal collections',()=>{
  const repos=many(70,i=>checkpoint(i+1,20));
  const first=repos.slice(0,5);
  for (const item of first) Object.assign(item.checkpoint,{retryAt:now-100,attempt:1});
  repos[1].checkpoint.retryAt=now+500;
  const picked=planChecks(repos,now).picked;
  assert.equal(picked.filter(x=>first.includes(x)).length,2);
  assert.ok(!picked.includes(repos[1]));
  assert.equal(picked.length,35);
});
