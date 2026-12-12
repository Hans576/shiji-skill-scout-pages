import {strict as assert} from 'node:assert';
import test from 'node:test';
import '../site/live-github.js';

const {create,expandQuery} = globalThis.ScoutLiveGithub;
const now = Date.parse('2026-12-11T01:00:00Z');
const latest = '2026-12-10T18:00:00Z';
const fakeToken = 'github_pat_readonlyfixture0000';

function repo(id, name, overrides = {}) {
  return {id,full_name:name,name:name.split('/')[1],description:'An open source Skill project',
    private:false,fork:false,archived:false,stargazers_count:200+id,default_branch:'main',created_at:latest,pushed_at:latest,...overrides};
}

function memoryStorage() {
  const values = new Map();
  return {getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
}

function fakeNetwork(handle) {
  const requests = [];
  const fetchImpl = async (url,options) => {
    const target = new URL(url);
    requests.push({target,options});
    return handle(target,options);
  };
  return {requests,fetchImpl};
}

const yaml = '---\nname: make-slides\ndescription:\n  Build editable presentation slides\n  from a storyboard or outline.\n---\n';
const markdown = '# Storyboard Writer\n\nMap the shot order and make a storyboard from a screenplay.\n';

test('converts user intent into bounded GitHub queries and distinguishes repo versus file duplicates', async () => {
  assert.deepEqual(expandQuery('帮我做PPT'),['pptx','presentation','slides']);
  assert.deepEqual(expandQuery('漫剧分镜'),['storyboard','screenplay','screenwriting']);
  assert.deepEqual(expandQuery('remotion'),['remotion']);
  assert.deepEqual(expandQuery('blender'),['blender']);
  for (const [term,first] of [['字幕','captions'],['配音','text to speech'],['即梦','seedance'],['Blender 建模','blender'],
    ['UE','unreal engine'],['网页设计','frontend design'],['网页动效','frontend animation'],['爬虫','web scraping'],
    ['数据图表','data visualization'],['代码审校','code review']]) assert.equal(expandQuery(term)[0],first,term);
  const origin = repo(1,'maker/storyboard-tools',{description:'Create storyboard and slides with agent skills'});
  const {requests,fetchImpl} = fakeNetwork(target => {
    if (target.pathname === '/search/repositories') {
      assert.match(target.searchParams.get('q'),/storyboard|漫剧分镜/);
      return Response.json({items:[origin,origin,{...origin,private:true}]});
    }
    if (target.pathname.includes('/git/trees/')) return Response.json({tree:[
      {type:'blob',path:'scripts/slides/SKILL.md',size:300},
      {type:'blob',path:'scripts/storyboard/SKILL.md',size:300},
      {type:'blob',path:'template/SKILL.md',size:300}
    ]});
    if (target.pathname.includes('/scripts/slides/')) return new Response(yaml);
    if (target.pathname.includes('/scripts/storyboard/')) return new Response(markdown);
    return new Response(null,{status:404});
  });
  const client = create(fetchImpl,()=>now,memoryStorage());
  const catalog = [{id:'slides-found',name:'make-slides',sourceUrl:'https://github.com/Maker/storyboard-tools/blob/old-sha/scripts/slides/SKILL.md'},
    {id:'different-root',name:'a different skill',sourceUrl:'https://github.com/maker/storyboard-tools'}];
  const result = await client.searchByQuery('漫剧分镜',{catalog});
  assert.equal(result.cards.length,2);
  const slides = result.cards.find(card=>card.name === 'make-slides');
  const storyboard = result.cards.find(card=>card.name === 'Storyboard Writer');
  assert.equal(slides.coveredId,'slides-found');
  assert.equal(slides.matchKind,'skill');
  assert.deepEqual(slides.outputTags,['pptx']);
  assert.equal(slides.role,'generate');
  assert.equal(slides.details.output,slides.output);
  assert.equal(slides.metadata,'yaml');
  assert.match(slides.summaryClean,/from a storyboard or outline/);
  assert.equal(storyboard.coveredId,undefined);
  assert.equal(storyboard.metadata,'markdown');
  assert.equal(storyboard.matchKind,'skill');
  assert.deepEqual(storyboard.outputTags,['outline','image']);
  assert.equal(storyboard.role,'plan');
  assert.match(storyboard.sourceUrl, /\/blob\/main\/scripts\/storyboard\/SKILL\.md$/);
  assert(requests.every(({target}) => !target.pathname.includes('/template/')));
  assert(requests.some(({target})=>target.searchParams.get('q')?.includes('漫剧分镜')));
  assert.equal(requests.filter(({target})=>target.searchParams.get('q')?.includes('stars:>=10')).length,1);
  const again = await client.searchByQuery('漫剧分镜');
  assert.equal(again.requestCount,0);
  assert(again.cached);
  assert(again.cards.every(card => card.coveredId === undefined));
});

test('prefers the named deliverable and the specific entry folder over incidental description terms', async () => {
  const collection=repo(68,'maker/slides-collection');
  const files={
    'SKILL.md': ['seedance-storyboard-generator','将故事生成剧本和分镜，部分场景会标注字幕。'],
    'skills/storyboard-writer/SKILL.md':['writer','Create a storyboard with subtitle timing, slides and an optional voiceover.'],
    'skills/captions/SKILL.md':['make-slides','Build slides from a storyboard with subtitles.'],
    'skills/tools/SKILL.md':['helper','Prepare a screenplay from a short story.']
  };
  const {fetchImpl}=fakeNetwork(target=>{
    if(target.pathname.includes('/git/trees/')) return Response.json({tree:Object.keys(files).map(path=>({path,type:'blob',size:200}))});
    if(target.hostname==='api.github.com') return Response.json(collection);
    const [name,description]=files[target.pathname.split('/main/')[1]];
    return new Response('---\nname: '+name+'\ndescription: '+description+'\n---\n');
  });
  const result=await create(fetchImpl,()=>now,memoryStorage()).searchByQuery(collection.full_name);
  const cards=Object.fromEntries(result.cards.map(card=>[card.name,card]));
  for(const key of ['seedance-storyboard-generator','writer','helper']){
    assert.equal(cards[key]?.titleZh,'编写剧本和分镜',key);
    assert.equal(cards[key].role,'plan');
    assert.deepEqual(cards[key].outputTags,['outline','image']);
  }
  assert.equal(cards['make-slides'].titleZh,'制作演示文稿');
});

test('uses a single broad fallback and labels project-only results', async () => {
  const blender = repo(17,'maker/blender-example');
  const {requests,fetchImpl} = fakeNetwork(target => {
    const query = target.searchParams.get('q');
    return Response.json({items:query.includes('stars:>=10') ? [blender,blender] : []});
  });
  const client = create(fetchImpl,()=>now,memoryStorage());
  const result = await client.searchByQuery('blender');
  assert.equal(result.requestCount,3);
  assert.equal(requests.filter(({target})=>target.searchParams.get('q').includes('stars:>=10')).length,1);
  assert.equal(result.cards.length,1);
  assert(result.cards[0].unverified);
  assert.equal(result.cards[0].matchKind,'repo');
  assert.deepEqual(result.cards[0].outputTags,[]);
  assert.equal(result.cards[0].sourceUrl,'https://github.com/maker/blender-example');
  assert(result.webUrl.startsWith('https://github.com/search?'));
});

test('describes a Blender-to-browser Skill by the result it actually delivers', async () => {
  const project = repo(18,'maker/blender-to-web');
  const {fetchImpl} = fakeNetwork(target => target.hostname === 'api.github.com' ?
    Response.json(project) :
    new Response('---\nname: blender-to-web\ndescription: Build interactive websites from Blender assets with Three.js.\n---\n'));
  const result = await create(fetchImpl,()=>now,memoryStorage()).searchByQuery(project.full_name);
  assert.equal(result.cards[0].titleZh,'让三维模型在网页上互动');
  assert.deepEqual(result.cards[0].inputTags,['3d','outline']);
  assert.deepEqual(result.cards[0].outputTags,['web','code']);
});

test('discovers multiple documented Skills within six REST calls and uses raw reads', async () => {
  const repositories = Array.from({length:5},(_,i)=>repo(i+1,'maker/new-skills-'+i));
  const {requests,fetchImpl} = fakeNetwork(target => {
    if (target.pathname === '/search/repositories') return Response.json({items:repositories});
    if (target.pathname.includes('/git/trees/')) {
      return Response.json({tree:['old','a','b','c','d','e','f'].map(name =>
        ({type:'blob',path:'skills/'+name+'/SKILL.md',size:150}))});
    }
    if (target.hostname === 'raw.githubusercontent.com' && target.pathname.includes('/skills/')) {
      return new Response(target.pathname.includes('/a/') ? yaml : markdown);
    }
    return new Response(null,{status:404});
  });
  const client = create(fetchImpl,()=>now,memoryStorage());
  const result = await client.collect(undefined,{catalog:[{
    id:'old',sourceUrl:'https://github.com/maker/new-skills-0/blob/old/skills/old/SKILL.md'
  }]});
  assert.equal(result.requestCount,6);
  assert.equal(requests.filter(({target})=>target.hostname === 'api.github.com').length,6);
  assert.equal(result.rawRequests,requests.filter(({target})=>target.hostname === 'raw.githubusercontent.com').length);
  assert(result.cards.some(card=>card.metadata === 'yaml'));
  assert(result.cards.some(card=>card.metadata === 'markdown'));
  assert(result.cards.length <= 15);
  assert(requests.every(({target})=>!/\/(?:commits|blobs)\//.test(target.pathname)));
  assert(requests.every(({target})=>!/^\/maker\/new-skills-0\/main\/skills\/old\//.test(target.pathname)));
});

test('reports rate-limit reset time and keeps search and core quotas independent', async () => {
  const retryAt = now+12*60*1000;
  const {requests,fetchImpl} = fakeNetwork(target => {
    assert.equal(target.pathname,'/search/repositories');
    return Response.json({message:'API rate limit exceeded'},{status:403,headers:{
      'retry-after':'720','x-ratelimit-remaining':'0','x-ratelimit-reset':String(retryAt/1000)
    }});
  });
  const client = create(fetchImpl,()=>now,memoryStorage());
  const assertLimited = err => err.limited && err.retryAt === retryAt &&
    err.webUrl.startsWith('https://github.com/search?') && err.resource === 'search';
  await assert.rejects(client.searchByQuery('做PPT'),assertLimited);
  await assert.rejects(client.searchByQuery('blender'),assertLimited);
  assert.equal(requests.length,2);
  assert.equal(client.getQuota().core.remaining,60);
  assert.equal(client.getQuota().search.remaining,0);
});

test('keeps successful candidates when an alternate search is throttled', async () => {
  const project = repo(3,'maker/presentation-workflow');
  const {fetchImpl} = fakeNetwork(target => {
    if (target.pathname === '/search/repositories') {
      if (target.searchParams.get('q').startsWith('pptx ')) return Response.json({items:[project]});
      return Response.json({message:'API rate limit exceeded'},{status:403,headers:{'retry-after':'120','x-ratelimit-remaining':'0'}});
    }
    return new Response(null,{status:404});
  });
  const result = await create(fetchImpl,()=>now,memoryStorage()).searchByQuery('做PPT');
  assert(result.partial);
  assert.equal(result.retryAt,now+120000);
  assert(result.cards.some(card=>card.unverified && card.repo === 'maker/presentation-workflow'));
});

test('background stars preserve the foreground reserve and Token never reaches raw GitHub', async () => {
  const project = repo(29,'maker/presentation-workflow',{name:'make-slides'});
  const {requests,fetchImpl} = fakeNetwork(target => {
    if (target.hostname === 'raw.githubusercontent.com') return new Response(yaml);
    if (target.pathname.includes('/git/trees/')) return Response.json({tree:[]},{headers:{'x-ratelimit-remaining':'18','x-ratelimit-reset':String((now+120000)/1000)}});
    return Response.json(project,{headers:{
      'x-ratelimit-remaining':'19','x-ratelimit-reset':String((now+120000)/1000)
    }});
  });
  const storage = memoryStorage();
  const client = create(fetchImpl,()=>now,storage);
  assert.throws(()=>client.setToken('ghp_fixture'),/细粒度/);
  assert(client.setToken(fakeToken));
  assert.equal(client.getToken(),fakeToken);
  assert.equal(await client.readStars(project.full_name),null);
  assert.equal(requests.length,0);
  const result = await client.searchByQuery(project.full_name,{catalog:[{
    id:'slides',name:'Make Slides',sourceUrl:'https://github.com/maker/presentation-workflow'
  }]});
  assert.equal(result.cards[0].coveredId,'slides');
  assert.equal(client.getQuota().core.remaining,18);
  assert.equal(await client.readStars(project.full_name),null);
  assert.equal(requests.length,3);
  assert.equal(requests.find(({target})=>target.hostname === 'api.github.com').options.headers.Authorization,'Bearer '+fakeToken);
  assert.equal(requests.find(({target})=>target.hostname === 'raw.githubusercontent.com').options.headers,undefined);
  assert(requests.every(({options})=>options.redirect === 'error'));
  client.clearToken();
  assert.equal(client.getToken(),'');
  assert.equal(client.getQuota().core.remaining,60);
});

test('skips existing paths and finds a new Skill under docs without resurfacing a fully checked suite', async () => {
  const suite = repo(31,'maker/published-skills');
  const {requests,fetchImpl} = fakeNetwork(target => {
    if (target.pathname === '/search/repositories') return Response.json({items:[suite]});
    if (target.pathname.includes('/git/trees/')) return Response.json({tree:[
      {type:'blob',path:'SKILL.md',size:125},
      {type:'blob',path:'skills/known/SKILL.md',size:125},
      {type:'blob',path:'docs/story/SKILL.md',size:125}
    ]});
    if (target.pathname.includes('/main/docs/story/')) return new Response(markdown);
    if (target.pathname.endsWith('/main/SKILL.md')) return new Response(yaml);
    assert.fail('requested a known or unsupported path: '+target.pathname);
  });
  const client = create(fetchImpl,()=>now,memoryStorage());
  const catalog = [
    {id:'already-root',name:'Make Slides',sourceUrl:'https://github.com/maker/published-skills'},
    {id:'already-known',sourceUrl:'https://github.com/maker/published-skills/blob/older/skills/known/SKILL.md'}
  ];
  const result = await client.collect(undefined,{catalog});
  assert.deepEqual(result.cards.map(card=>card.entryPath),['docs/story/SKILL.md']);
  assert.equal(result.requestCount,4);
  assert.equal(result.rawRequests,2);
  const before = requests.length;
  const second = await client.collect(undefined,{catalog:[...catalog,...result.cards]});
  assert.equal(second.cards.length,0);
  assert.equal(second.requestCount,3);
  assert.equal(requests.length-before,3);
});

test('collapses same-repository mirrors and keeps distinct files across collection runs', async () => {
  const suite = repo(45,'maker/storyboard-skills');
  const canonical = 'skills/slides/SKILL.md';
  const mirror = 'plugin/skills/slides/SKILL.md';
  const distinct = 'docs/storyboard/SKILL.md';
  const {fetchImpl} = fakeNetwork(target => {
    if (target.pathname === '/search/repositories') return Response.json({items:[suite]});
    if (target.pathname.includes('/git/trees/')) return Response.json({tree:[mirror,canonical,distinct].map(path=>({type:'blob',path}))});
    if (target.pathname.endsWith('/main/'+mirror)) return new Response(yaml.replace(/\n/g,'\r\n'));
    if (target.pathname.endsWith('/main/'+canonical)) return new Response(yaml);
    if (target.pathname.endsWith('/main/'+distinct)) return new Response(markdown);
    return new Response(null,{status:404});
  });
  const client = create(fetchImpl,()=>now,memoryStorage());
  const first = await client.collect();
  assert.deepEqual(first.cards.map(({entryPath})=>entryPath).sort(),[canonical,distinct].sort());
  const second = await client.collect(undefined,{catalog:first.cards});
  assert.equal(second.cards.length,0);
  assert.equal(second.requestCount,3);
  assert.equal(second.rawRequests,0);
});

test('limits both manual collection and keyword search to four Skills per repository', async () => {
  const album = repo(43,'maker/caption-skills',{description:'Create captions from video or audio'});
  const paths = Array.from({length:6},(_,i)=>'skills/captions-'+i+'/SKILL.md');
  const {requests,fetchImpl} = fakeNetwork(target => {
    if (target.pathname === '/search/repositories') return Response.json({items:[album]});
    if (target.pathname.includes('/git/trees/')) return Response.json({tree:paths.map(path=>({type:'blob',path,size:90}))});
    const file = paths.find(path=>target.pathname.endsWith(path));
    if (file) return new Response('# Captions Tool '+paths.indexOf(file)+'\n\nMake subtitles from video or speech.');
    return new Response(null,{status:404});
  });
  const client = create(fetchImpl,()=>now,memoryStorage());
  const results = await client.searchByQuery('字幕');
  assert.equal(results.cards.length,4);
  assert(results.cards.every(card=>card.matchKind === 'skill' && card.inputTags.includes('video') && card.outputTags.includes('text')));
  assert.equal(results.searchRequests,2);
  assert.equal(results.requestCount,3);
  assert.equal(requests.filter(({target})=>target.searchParams.get('q')?.includes('stars:>=10')).length,0);

  const collection = await create(fetchImpl,()=>now,memoryStorage()).collect();
  assert.equal(collection.cards.length,4);
  assert(collection.cards.every(card=>card.matchKind === 'skill'));
  assert.equal(collection.requestCount,4);
  assert.equal(collection.rawRequests,7);
});

test('allows a longer smaller repository search and keeps verified results when the fallback is rate limited', async t => {
  const timeouts = [];
  t.mock.method(AbortSignal,'timeout',delay => {
    timeouts.push(delay);
    return new AbortController().signal;
  });
  const project = repo(73,'maker/caption-project',{description:'Generate subtitle captions'});
  const {requests,fetchImpl} = fakeNetwork(target => {
    if (target.hostname === 'raw.githubusercontent.com') {
      return new Response('# Caption Video\n\nCreate captions from video and audio tracks.');
    }
    const query = target.searchParams.get('q');
    assert.equal(target.searchParams.get('per_page'),'8');
    if (query.includes('stars:>=10')) {
      return Response.json({message:'API rate limit exceeded'},{status:403,headers:{
        'retry-after':'45','x-ratelimit-remaining':'0'
      }});
    }
    return Response.json({items:[project]});
  });
  const result = await create(fetchImpl,()=>now,memoryStorage()).searchByQuery('字幕');
  assert.equal(result.searchRequests,3);
  assert.equal(result.requestCount,3);
  assert.equal(result.rawRequests,1);
  assert.equal(result.retryAt,now+45000);
  assert.equal(result.cards[0].matchKind,'skill');
  assert.equal(result.cards.length,1);
  assert.equal(result.partial,true);
  assert.match(result.webUrl,/^https:\/\/github\.com\/search/);
  assert(requests.every(({target})=>!target.pathname.includes('/git/')));
  assert.deepEqual(timeouts,[22000,22000,8500,22000]);
});

test('distinguishes a GitHub response body timeout from a missing response', async t => {
  const controllers = new Map();
  t.mock.method(AbortSignal,'timeout',() => {
    const controller = new AbortController();
    controllers.set(controller.signal,controller);
    return controller.signal;
  });
  const {fetchImpl} = fakeNetwork((_target,options) => ({
    status:200, ok:true, headers:new Headers(),
    async json() {
      const timeout = new DOMException('download took too long','TimeoutError');
      controllers.get(options.signal).abort(timeout);
      throw timeout;
    }
  }));
  const client = create(fetchImpl,()=>now,memoryStorage());
  await assert.rejects(client.searchByQuery('字幕'),error=>
    /GitHub 已响应，但搜索结果下载超时/.test(error.message) && error.webUrl.startsWith('https://github.com/search?'));
});
