import assert from 'node:assert/strict';
import test from 'node:test';
import {collectRadar, pickRadarCards} from '../crawler.mjs';

const h = 3600000, now = Date.parse('2026-12-12T12:05:00Z');
const catalog = {skills:Array.from({length:400},(_,i)=>({repo:'team/r'+(1000+i)}))};
function measured(id, stars, growth, age = 1) {
  const observe = now - age*h;
  return {repo:{id,slug:'team/r'+id,name:'r'+id,stars,license:'MIT',pushedAt:'p'},
    checked:observe, observe, lastCheckedAttempt:observe, checkedPush:'p', queueSchema:3,
    points:[[observe-24*h,stars-growth],[observe,stars]],
    entries:[{name:'task',path:'SKILL.md',commit:'a'.repeat(40),recognizedLicense:true,
      verification:{schema:3,repositoryLicense:'MIT'}}]};
}

function fixture() {
  const rows = catalog.skills.map((_,i)=>measured(1000+i,100+i,0,3));
  rows[398] = measured(1398,70000,0);
  // Keep a fast growing collection even when it is outside the static catalog.
  rows.push(measured(5000,240,35));
  return {repositories:Object.fromEntries(rows.map(row=>[row.repo.id,row]))};
}

async function run(state, time=now, overrides={}) {
  const calls = [], sampled = new Set();
  const api={stats:()=>({requests:calls.length,errors:{}}),json:async route=>{
    calls.push(route);
    if(route.startsWith('/search/'))return {ok:true,data:{items:[],total_count:0}};
    if(route.includes('/stargazers/'))return {ok:true,data:[]};
    assert.match(route,/^\/repos\/team\/r\d+$/);
    const id=Number(route.split('/r').at(-1));
    assert(!sampled.has(id));
    sampled.add(id);
    const {repo}=state.repositories[id] || measured(id,1,0);
    if(overrides[id]?.cause)return {ok:false,cause:overrides[id].cause};
    return {ok:true,data:{id,full_name:repo.slug,name:repo.name,stargazers_count:repo.stars,
      pushed_at:'p',default_branch:'main',license:{spdx_id:'MIT'},...overrides[id]}};
  }};
  const result = await collectRadar({api,catalog,state,now:time});
  assert(calls.length <= 430);
  assert(sampled.size <= 224);
  return {...result,sampled};
}

test('measured high stars and recent breakouts are rechecked within budget even if missing from catalog stars',async()=>{
  const first=await run(fixture(),now,{5000:{stargazers_count:255}});
  assert(first.sampled.has(1398));
  assert(first.sampled.has(5000));
  const card=first.output.items.find(card=>card.repo==='team/r5000');
  assert.equal(card.growth,50);
  assert.equal(card.starsSampledAt,new Date(now).toISOString());
  const second=await run(first.state,now+h/2,{5000:{cause:'github_unavailable'}});
  assert(second.sampled.has(5000));
  assert(!second.output.items.find(card=>card.repo==='team/r5000')?.growth);
  assert.equal(second.output.starTimes['team/r5000'],new Date(now).toISOString());
});

test('half-hourly rotation reaches the rest of a static catalog, skips missing projects and honors retries',async()=>{
  let state=fixture();
  state.metadataRetry={'team/r1398':{attempts:2,lastAt:now-h,nextAt:now+h}};
  const touched=new Set();
  for(let i=0;i<6;i++){
    const result=await run(state,now+i*h/2,{1399:{cause:'github_404'}});
    assert.equal(result.sampled.has(1399),i===0);
    assert.equal(result.sampled.has(1398),i>=2);
    result.sampled.forEach(id=>touched.add(id));
    state=result.state;
  }
  assert(catalog.skills.every((_,i)=>touched.has(1000+i)));
});

test('a previously recognized license no longer suffices if current metadata cannot confirm it',async()=>{
  const state=fixture();
  state.repositories[1000].repo.stars=200000;
  const {output}=await run(state,now,{1000:{license:{spdx_id:'NOASSERTION'}}});
  assert.equal(output.stars['team/r1000'],200000);
  assert(!output.items.some(card=>card.repo==='team/r1000'));
});

test('a stale ineligible path cannot return via a cached verification',async()=>{
  const state=fixture();
  state.repositories[5000].entries[0].name='certificate-abuse';
  const {output}=await run(state);
  assert(!output.items.some(card=>card.repo==='team/r5000'));
});

test('the shortlist preserves the fastest 24-hour rates across unequal measurement windows',()=>{
  const rows=Array.from({length:60},(_,i)=>({repo:'team/'+i,stars:2000-i,
    growth:120,delta24h:{hours:28}}));
  const fast={repo:'other/fast',stars:1200,growth:110,delta24h:{hours:20}};
  assert.equal(pickRadarCards([...rows,fast],now)[0].repo,fast.repo);
});
