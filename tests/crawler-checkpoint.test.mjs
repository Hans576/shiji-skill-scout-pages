import assert from 'node:assert/strict';
import test from 'node:test';
import {checkEntries} from '../crawler.mjs';

const repo = {slug:'example/skills', defaultBranch:'main', pushedAt:'first', license:'MIT'};
const branchCommit = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);
const filePath = index => `tools/tool-${String(index).padStart(4,'0')}/SKILL.md`;
const blob = index => index.toString(16).padStart(40,'0');
const now = Date.parse('2026-12-06T12:00:00Z');
const noCatalog = new Map();

function github(total, {truncated = false} = {}) {
  const calls = [];
  const files = Array.from({length:total},(_,index)=>({
    mode:'100644',type:'blob',size:400,path:filePath(index),sha:blob(index)
  }));
  files.push({type:'blob',path:'README.md'});
  return {calls, json:async route=>{
    const suffix = route.replace('/repos/' + repo.slug,'');
    calls.push(suffix);
    if (suffix === '/commits/main' || suffix === '/commits/' + branchCommit) {
      return {ok:true,data:{sha:branchCommit,commit:{tree:{sha:treeSha}}}};
    }
    if (suffix === '/git/trees/' + treeSha + '?recursive=1') {
      return {ok:true,data:{tree:files,truncated}};
    }
    if (suffix.startsWith('/git/blobs/')) return {ok:true,data:{encoding:'base64',content:'AA=='}};
    assert.fail('Unexpected request ' + route);
  }};
}

const blobsFetched = api => api.calls.filter(route=>route.startsWith('/git/blobs/')).map(route=>route.split('/').at(-1));

test('continues beyond two 500-path windows without reconstructing ordering', async()=>{
  const api = github(1005);
  const preferred = new Map([[repo.slug + ':' + filePath(1004),{}]]);
  const changeToCatalog = new Map([[repo.slug + ':' + filePath(502),{}]]);
  let row = await checkEntries(api,repo,{},now,preferred);
  assert.equal(row.checkpoint.commit,branchCommit);
  assert.equal(row.checkpoint.nextPath,500);
  assert.equal(row.checkpoint.totalPaths,1005);
  const order = [1004,...Array.from({length:1004},(_,index)=>index)].map(blob);
  for (let i=1; row.checkpoint && i<400; i++) {
    row = await checkEntries(api,{...repo,pushedAt:'newer-commit'},row,now+i,changeToCatalog);
    assert.ok(!row.checkpoint || row.checkpoint.pending.length <= 500);
  }
  assert.deepEqual(blobsFetched(api),order);
  assert.equal(api.calls.filter(x=>x.startsWith('/commits/')).length,1);
  assert.equal(api.calls.filter(x=>x.startsWith('/git/trees/')).length,3);
  assert.equal(row.checkedPush,'first');
  assert.equal(row.incomplete,false);
  assert.equal(row.checkpoint,null);
});

test('migrates a saved partial legacy window and keeps previously assessed entries', async()=>{
  const api = github(503);
  const accepted = {path:'saved/SKILL.md',commit:branchCommit};
  const previous = {entries:[accepted],checkpoint:{commit:branchCommit,pushedAt:'first',readme:true,
    pending:[{path:filePath(499),sha:blob(499)}], accepted:[accepted],attempt:0,retryAt:0,incomplete:true}};
  let row = await checkEntries(api,{...repo,pushedAt:'newer-commit'},previous,now,noCatalog);
  assert.ok(row.checkpoint);
  assert.deepEqual(api.calls,['/git/blobs/' + blob(499)]);
  row = await checkEntries(api,{...repo,pushedAt:'newer-commit'},row,now+1,noCatalog);
  assert.deepEqual(blobsFetched(api),[499,500,501,502].map(blob));
  assert.ok(api.calls.includes('/commits/' + branchCommit));
  assert.deepEqual(row.entries,[accepted]);
  assert.equal(row.checkpoint,null);
  assert.equal(row.checkedPush,'first');
});

test('an upstream truncated tree stays marked incomplete without repeating exhausted paths', async()=>{
  const api = github(2,{truncated:true});
  const row = await checkEntries(api,repo,{},now,noCatalog);
  assert.equal(row.incomplete,true);
  assert.equal(row.coverageExhausted,true);
  assert.equal(row.checkpoint,null);
  const before = api.calls.length;
  const future = now+5*24*60*60*1000;
  assert.equal((await checkEntries(api,repo,row,future,noCatalog)).cached,true);
  assert.equal(api.calls.length,before);
  assert.equal((await checkEntries(api,{...repo,pushedAt:'newer-commit'},row,future,noCatalog)).cached,undefined);
  assert.ok(api.calls.length>before);
});

test('64 character Git commits, trees and blobs advance a previously failed checkpoint', async()=>{
  const sha='c'.repeat(64),tree='d'.repeat(64),file='e'.repeat(64);
  const steps = [];
  const api={json:async route=>{
    steps.push(route);
    if (route.endsWith('/commits/main')) return {ok:true,data:{sha,commit:{tree:{sha:tree}}}};
    if (route.endsWith('/trees/'+tree+'?recursive=1')) return {ok:true,data:{tree:[
      {type:'blob',path:'SKILL.md',mode:'100644',size:555,sha:file},
      {type:'blob',path:'bad/SKILL.md',mode:'100644',size:555,sha:file.slice(1)}
    ]}};
    assert.ok(route.endsWith('/blobs/'+file));
    return {ok:true,data:{encoding:'base64',content:'AA=='}};
  }};
  const row=await checkEntries(api,repo,{checkpoint:{attempt:15,retryAt:now}},now,noCatalog);
  assert.equal(steps.length,3);
  assert.equal(row.checked,now);
  assert.equal(row.checkpoint,null);
});
