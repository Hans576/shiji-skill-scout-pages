import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../site/scout-worker.js', import.meta.url), 'utf8');
const scope = 'https://hans576.github.io/shiji-skill-scout-pages/';

function install(root = scope) {
  const handlers = {};
  const self = {
    location:new URL('scout-worker.js',root),
    registration:{scope:root},
    addEventListener:(name,cb)=>{handlers[name]=cb}
  };
  runInNewContext(source,{self,URL});
  return handlers;
}

test('return visit cache ignores the live leaderboard, user requests, lazy search and sibling projects',()=>{
  const handlers=install();
  assert.equal(typeof handlers.fetch,'function');
  assert.equal(install('https://hans576.github.io/').fetch,undefined);
  const bypass=(url,fields={})=>{
    handlers.fetch({
      request:{url, method:'GET', headers:new Headers(),destination:'script', ...fields},
      respondWith:()=>assert.fail('intercepted '+url)
    });
  };
  bypass(scope+'data/radar.json');
  bypass(scope+'?shared=demo',{mode:'navigate'});
  bypass(scope+'catalog-search-data.js?v=1');
  bypass(scope+'app.js?v=123',{headers:new Headers({authorization:'test'})});
  bypass(scope+'app.js?v=123',{method:'POST'});
  bypass('https://api.github.com/search/repositories?q=demo');
  bypass('https://hans576.github.io/other/app.js?v=123');
});

test('a failed deployment cannot replace the cached homepage or store a login page as JavaScript',async()=>{
  const self={location:new URL('scout-worker.js',scope), registration:{scope},addEventListener(){}};
  const {rememberPage,rememberFile}=runInNewContext(source+';({rememberPage,rememberFile})',{URL,self});
  const cache={put:()=>assert.fail('unexpected cache write')};
  const html={'Content-Type':'text/html'};
  await rememberPage(cache,new Response('bad gateway',{status:502,headers:html}));
  await rememberPage(cache,new Response('<html>partial',{headers:html}));
  await rememberPage(cache,new Response('<html><script id="scout-app"></script></html>',{headers:html}),'warm');
  await rememberFile(cache,scope+'app.js?v=1',new Response('<html></html>',{headers:html}));
  await rememberFile(cache,scope+'app.js?v=1',new Response('text',{headers:{'Content-Type':'text/javascript','Cache-Control':'no-store'}}));
});
