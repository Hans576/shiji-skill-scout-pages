(function () {
  'use strict';

  const API = 'https://api.github.com';
  const RAW = 'https://raw.githubusercontent.com';
  const MINUTE = 60000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const COOLDOWN = 2 * MINUTE;
  const FILE_LIMIT = 64 * 1024;
  const MAX_SKILLS_PER_REPO = 4;
  const SEARCH_TIMEOUT = 22000;
  const REQUEST_TIMEOUT = 8500;
  const QUOTA_KEY = 'skill-scout.github.request-budget.v2';
  const CACHE_KEY = 'skill-scout.github.verified-paths.v2';
  const TOKEN_KEY = 'skill-scout.github.public-read-token';
  const SLUG = /^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i;
  const TOKEN = /^github_pat_[\w]{16,250}$/;
  const SAFETY = /\b(?:offensive.security|penetration.testing|pentest\w*|red.team(?:ing)?|vulnerability.exploit\w*|exploit.development|payload.generation|malware|reverse.engineer.anything|intrusion.automation|credential.theft|ransomware|botnet|weapons?\b|bioweapon|pathogen.engineer\w*)|攻击复现|漏洞利用|入侵测试|渗透测试|武器制造|病毒改造/i;
  const EXCLUDED_DIRS = /(?:^|\/)(?:\.git|node_modules|vendor|test|tests|fixtures|example|examples|template|templates)(?:\/|$)/i;
  const SKILL_PATH = /(?:^|\/)skill\.md$/i;
  const PUBLIC = 'is:public archived:false fork:false';

  const INTENTS = [
    [/漫剧|分镜|脚本分场|镜头脚本|短剧剧本|剧本/, ['storyboard', 'screenplay', 'screenwriting']],
    [/即梦|seedance|视频生成|图生视频|文生视频/i, ['seedance', 'video generation', 'image to video']],
    [/字幕|转录|听写/, ['captions', 'subtitles', 'transcription']],
    [/配音|旁白|语音合成|口播配音/, ['text to speech', 'voiceover', 'tts']],
    [/剪辑|口播视频|成片/, ['video editing', 'remotion', 'ffmpeg']],
    [/短视频|短片/, ['short video', 'remotion', 'video']],
    [/去\s*ai\s*味|去机器味|润色|去掉ai腔/i, ['humanizer', 'rewrite', 'proofread']],
    [/ppt|幻灯片|演示文稿|路演|汇报演示/i, ['pptx', 'presentation', 'slides']],
    [/前端动效|网页动效|网页动画|交互动效|前端动画|动效/, ['frontend animation', 'motion', 'gsap']],
    [/网页设计|前端设计|界面设计|网页界面|设计系统/, ['frontend design', 'ui design', 'design system']],
    [/虚幻引擎|虚幻\s*[45]|\bue[45]?\b/i, ['unreal engine', 'unreal', 'ue5']],
    [/blender|3\s*d|三维|建模|模型渲染/i, ['blender', '3d modeling', '3d assets']],
    [/游戏策划|玩法设计|关卡设计|游戏设计/, ['game design', 'game development', 'game design document']],
    [/游戏|游戏引擎/, ['gamedev', 'game development', 'godot']],
    [/爬虫|抓取网页|采集网页/, ['web scraping', 'crawler', 'scraper']],
    [/数据图表|数据可视化|图表|流程图|思维导图/, ['data visualization', 'chart', 'mermaid', 'diagram']],
    [/代码审校|代码审查|代码审阅|代码评审|审校代码|审查代码/, ['code review', 'code audit', 'review']],
    [/写作|创意文案|写文章|写小说/, ['writing', 'copywriting', 'content']],
    [/排查|调试/, ['debugging', 'troubleshooting', 'test']]
  ];

  const USE_CASES = [
    [/\b(?:code review|code audit|review (?:code|pull requests?|changes|diffs))\b|代码审[校阅查]|代码评审/i,
      '审查代码改动', '代码或改动差异、检查目标', '带位置和建议的问题清单', ['code'], ['text','data'], 'review'],
    [/\b(?:powerpoint|pptx?|slides?|presentations?)\b|演示文稿|幻灯片/i,
      '制作演示文稿', '演示大纲、素材', '演示文稿', ['outline','text'], ['pptx'], 'generate'],
    [/\b(?:burn(?:ed)?[- ]in (?:captions?|subtitles?)|captioned video|add (?:captions?|subtitles?) to video)\b|带字幕视频|字幕成片/i,
      '给视频加字幕', '原视频、台词或音轨', '带字幕的视频', ['video','audio','text'], ['video'], 'export'],
    [/\b(?:subtitles?|captions?|whisper transcription)\b|字幕|音频转录/i,
      '制作视频字幕', '视频或音频', '带时间点的字幕文本', ['video','audio'], ['text'], 'generate'],
    [/\b(?:text.to.speech|tts|voiceover|narration)\b|语音合成|旁白配音|从文字生成语音/i,
      '把台词配成旁白', '台词或口播稿、音色偏好', '旁白音频', ['text','outline'], ['audio'], 'generate'],
    [/\b(?:storyboards?|screenwriting|screenplays?)\b|分镜|剧本/i,
      '编写剧本和分镜', '故事或剧本', '剧本或分镜方案', ['topic','text','outline'], ['outline','image'], 'plan'],
    [/\b(?:video generation|text.to.video|image.to.video|seedance)\b|视频生成|即梦/i,
      '规划视频生成', '创意说明或参考图', '视频生成提示词（具体交付看原文）', ['topic','image'], ['text','outline'], 'plan'],
    [/\b(?:video editing|edit videos?|video editor|ffmpeg)\b|视频剪辑/i,
      '剪辑视频', '视频素材和剪辑要求', '剪辑后的视频', ['video','outline'], ['video'], 'generate'],
    [/(?=.*\bblender\b)(?=.*\b(?:three js|r3f|to (?:the )?(?:web|browser)|interactive website)\b)/i,
      '让三维模型在网页上互动', 'Blender 模型、交互要求', '可交互的三维网页', ['3d','outline'], ['web','code'], 'code'],
    [/\b(?:3d model(?:ing|ling)?|blender)\b|三维建模/i,
      '制作三维模型', '建模要求或参考图', '三维模型或建模方案', ['topic','image'], ['3d'], 'design'],
    [/\b(?:unreal engine|ue5)\b|虚幻引擎/i,
      '实现虚幻引擎功能', '项目和实现要求', '引擎实现或项目改动', ['code','outline'], ['code','3d'], 'code'],
    [/\b(?:gsap|css animation|frontend animation|web animation)\b|网页动效|前端动效/i,
      '添加网页动效', '页面代码、交互动效要求', '可实现的页面动效', ['web','code'], ['web','code'], 'code'],
    [/\b(?:frontend design|ui design|design systems?)\b|网页界面|设计系统/i,
      '设计网页界面', '页面需求或参考图', '界面设计或实现', ['topic','image','web'], ['web'], 'design'],
    [/\b(?:browser testing|webapp testing|end-to-end tests?)\b|浏览器测试/i,
      '测试网页功能', '页面和测试场景', '页面测试结果', ['web','outline'], ['text','data'], 'review'],
    [/\b(?:humaniz\w+|rewrite text|proofread\w*)\b|文字润色|去AI味/i,
      '润色文字', '待修改的原稿', '润色后的文字', ['text','doc'], ['text'], 'review'],
    [/\b(?:web scraping|web crawler)\b|采集网页|网页爬虫/i,
      '整理公开网页数据', '公开网址、需要提取的字段', '提取出的公开数据', ['url','outline'], ['data'], 'research'],
    [/\b(?:flowcharts?|diagrams?|mind.?maps?)\b|流程图|架构图|思维导图/i,
      '绘制流程和结构图', '步骤或关系说明', '流程图或结构图', ['outline','text'], ['image','data'], 'design'],
    [/\b(?:data visualization|plot(?:ting)? charts?)\b|数据可视化|数据图表/i,
      '把数据画成图表', '原始数据、想比较的指标', '可视化图表', ['data'], ['data','image'], 'generate'],
    [/\b(?:game design|level design)\b|游戏策划|游戏设计/i,
      '规划游戏玩法', '游戏概念、限制条件', '玩法或关卡方案', ['topic'], ['outline','doc'], 'plan']
  ];

  const allowedText = (...items) => !SAFETY.test(items.flat().filter(item => typeof item === 'string').join(' '));
  const scrub = value => String(value ?? '').replace(/\s+/g,' ').trim();
  const nameKey = value => scrub(value).normalize('NFKC').toLowerCase().replace(/[\s_.-]+/g,'-');
  const syntaxTerm = value => /^[a-z\d_.-]+$/i.test(value) ? value : '"' + value + '"';
  const repositoryUrl = repo => 'https://github.com/' + repo;
  const githubSearchUrl = query => 'https://github.com/search?' + new URLSearchParams({q:query,type:'repositories'});

  function expandQuery(rawQuery) {
    const cleaned = scrub(rawQuery).normalize('NFKC').slice(0, 100);
    const direct = githubIdentity(cleaned)?.repo || (SLUG.test(cleaned) && cleaned.toLowerCase());
    if (direct) return [direct];
    const mapped = /\p{Script=Han}/u.test(cleaned) || /^(?:pptx?|ue[45]?)$/i.test(cleaned)
      ? INTENTS.find(([pattern]) => pattern.test(cleaned))?.[1] : null;
    if (mapped) return mapped.slice();
    const text = scrub(cleaned.replace(/[^\p{L}\p{N} ._+-]/gu, ' ').replace(/\b(?:AND|OR|NOT)\b/g,' '));
    return text ? [text] : [];
  }

  function localizedTerm(query, terms) {
    const phrase = scrub(query).normalize('NFKC');
    if (!/\p{Script=Han}/u.test(phrase) || !terms.some(term => /^[a-z\d]/i.test(term))) return '';
    const chinese = phrase.match(/[\p{Script=Han}]{2,}/gu)?.join(' ') || '';
    return scrub(chinese.replace(/^(?:帮我|给我|找一个|有没有|我想要|我想|我需要|请)+/, '')).slice(0,32);
  }

  function exactSearch(term) {
    // The repository endpoint indexes name, description and README, not file paths.
    return syntaxTerm(term) + ' "SKILL.md" in:name,description,readme ' + PUBLIC;
  }

  function broadSearch(term) {
    return syntaxTerm(term) + ' skill in:name,description,readme stars:>=10 ' + PUBLIC;
  }

  function titleSearch(term) {
    return syntaxTerm(term) + ' skill in:name,description ' + PUBLIC;
  }

  function githubIdentity(input) {
    try {
      const url = new URL(input);
      if (url.protocol !== 'https:' || url.username || url.password) return null;
      if (!['github.com','raw.githubusercontent.com'].includes(url.hostname)) return null;
      const [owner,name,pathType,ref,...rest] = url.pathname.split('/').filter(Boolean);
      const repo = (owner || '') + '/' + (name || '').replace(/\.git$/i,'');
      if (!SLUG.test(repo)) return null;
      const path = url.hostname === 'github.com' ? ['blob','raw'].includes(pathType) && ref ? rest.join('/') : ''
        : [ref,...rest].filter(Boolean).join('/');
      return {repo:repo.toLowerCase(),path:decodeURIComponent(path),root:url.hostname === 'github.com' && !pathType};
    } catch { return null; }
  }

  function validSkillPath(path) {
    return typeof path === 'string' && path.length < 260 && SKILL_PATH.test(path) && !EXCLUDED_DIRS.test(path) && allowedText(path) &&
      !/[\\\x00-\x1f\x7f#?]/.test(path) && !path.split('/').some(segment => !segment || segment === '.' || segment === '..');
  }

  function catalogIndex(cards) {
    const paths = new Map(), repos = new Map(), rootNames = new Map();
    for (const card of Array.isArray(cards) ? cards : []) {
      if (!card?.id) continue;
      for (const entry of [card,...(Array.isArray(card.variants) ? card.variants : [])]) {
        if (!entry) continue;
        const identity = githubIdentity(entry.sourceUrl || entry.url) || githubIdentity(entry.sourceSnapshotUrl);
        const repo = identity?.repo || (SLUG.test(entry.repo || '') ? entry.repo.toLowerCase() : '');
        const path = validSkillPath(entry.entryPath) ? entry.entryPath : identity?.path;
        if (!repo) continue;
        if (!repos.has(repo)) repos.set(repo,card.id);
        if (validSkillPath(path)) {
          const key = repo + ':' + path.toLowerCase();
          if (!paths.has(key)) paths.set(key,card.id);
        } else if (identity?.root && entry.name) {
          rootNames.set(repo + ':' + nameKey(entry.name),card.id);
        }
      }
    }
    return {paths,repos,rootNames};
  }

  function knownSkill(index,repo,path,name) {
    return index.paths.get(repo + ':' + path.toLowerCase()) ||
      (path.toLowerCase() === 'skill.md' ? index.rootNames.get(repo + ':' + nameKey(name)) : undefined);
  }

  function metadata(text, path) {
    if (typeof text !== 'string' || !allowedText(text) || /^\s*</.test(text)) return null;
    const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimStart().split('\n');
    const end = lines[0] === '---' ? lines.findIndex((line,index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) : -1;
    const fields = {};
    if (end > 1 && end <= 150) {
      for (let i = 1; i < end; i++) {
        const m = /^(name|description):\s*(.*)$/.exec(lines[i]);
        if (!m) continue;
        let [,key,value] = m;
        if (/^[>|][+-]?$/.test(value) || !value) {
          const block = [];
          while (i + 1 < end && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
          value = block.join(' ');
        }
        fields[key] = scrub(value.replace(/^(['"])(.*)\1$/,'$2'));
      }
      if (fields.name && fields.description) {
        return {name:fields.name.slice(0,120),description:fields.description.slice(0,300),metadata:'yaml'};
      }
    }

    const content = lines.slice(Math.max(0,end+1));
    const headingIndex = content.findIndex(line => /^#\s+\S/.test(line));
    if (headingIndex < 0) return null;
    const title = scrub(content[headingIndex].replace(/^#\s+/,'').replace(/\s+#+\s*$/,''));
    const intro = content.slice(headingIndex+1).join('\n').split(/\n\s*\n/)
      .map(value => scrub(value.replace(/^>\s*/gm,'')))
      .find(value => value.length >= 12 && !/^(?:#|!\[|\[!\[|<|\x60{3}|\|)/.test(value) && /\p{L}/u.test(value));
    if (!title || !intro) return null;
    const localName = path.split('/').at(-2);
    const name = /^[a-z\d][a-z\d_.-]{0,89}$/i.test(localName || '') && localName.toLowerCase() === title.toLowerCase()
      ? localName : title;
    return {name:name.slice(0,120),description:intro.slice(0,300),metadata:'markdown'};
  }

  async function digestText(text) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
  }

  function cardUsage(name, description, entryPath, repoName) {
    // A storyboard may mention subtitles and a slide deck may use a script.
    // Prefer the entry's identity over incidental inputs in a long description.
    // A collection's other directories and repository name do not describe
    // every child skill, so only use the repo name for a root SKILL.md.
    const directory = entryPath.split('/').at(-2) || repoName;
    const match = value => {
      const text = scrub(value).normalize('NFKC').replace(/[_.-]+/g,' ');
      return USE_CASES.find(([pattern]) => pattern.test(text));
    };
    const usage = match(name) || match(directory) || match(description);
    const sourceTitle = /\p{Script=Han}/u.test(description) ? scrub(description.split(/[，。；！？]/,1)[0]).slice(0,16) : '';
    const [,titleZh,input,output,inputTags,outputTags,role] = usage ||
      [null,sourceTitle || '按原文使用 Skill','任务目标、所需材料请看原文','交付内容请按原文确认',[],[],'generate'];
    return {titleZh,input,output,inputTags,outputTags,role,estimated:!usage,details:{purpose:titleZh,input,output}};
  }

  function safeRepo(repo) {
    return SLUG.test(repo?.full_name || '') && repo.private === false && !repo.archived && !repo.fork &&
      Number.isSafeInteger(repo.id) && repo.id > 0 && Number.isSafeInteger(repo.stargazers_count) &&
      repo.stargazers_count >= 0 && typeof repo.default_branch === 'string' && repo.default_branch.length > 0 &&
      repo.default_branch.length <= 255 && !/[\x00-\x1f\x7f]/.test(repo.default_branch) &&
      allowedText(repo.full_name,repo.description,repo.topics);
  }

  function getStore(storage) {
    const local = storage === undefined ? (() => { try { return globalThis.localStorage; } catch { return null; } })() : storage;
    const memory = new Map();
    const unavailable = new Set();
    return {
      get(key) {
        if (unavailable.has(key)) return memory.get(key) || '';
        try { return local?.getItem(key) ?? memory.get(key) ?? ''; } catch { return memory.get(key) || ''; }
      },
      set(key,value) {
        memory.set(key,value);
        try { local?.setItem(key,value); unavailable.delete(key); return Boolean(local); }
        catch { unavailable.add(key); return false; }
      },
      remove(key) {
        memory.delete(key);
        try { local?.removeItem(key); unavailable.delete(key); } catch { unavailable.add(key); }
      }
    };
  }

  function jsonStore(store,key) {
    try { return JSON.parse(store.get(key) || '{}') || {}; } catch { return {}; }
  }

  const requestError = (message, options) => Object.assign(new Error(message),options);

  function create(fetchImpl = (...args) => globalThis.fetch(...args), clock = Date.now, storage) {
    const store = getStore(storage);
    const recentSearch = new Map();
    let verificationCache;
    let interactiveJobs = 0;

    const getToken = () => {
      const token = store.get(TOKEN_KEY);
      return TOKEN.test(token) ? token : '';
    };
    const setToken = value => {
      const token = String(value ?? '').trim();
      if (!TOKEN.test(token)) throw requestError('请输入以 github_pat_ 开头的细粒度 GitHub Token。');
      return store.set(TOKEN_KEY,token);
    };
    const clearToken = () => store.remove(TOKEN_KEY);

    function quota(token, resource, patch) {
      const all = jsonStore(store,QUOTA_KEY);
      const profile = token ? 'authenticated' : 'anonymous';
      all[profile] ||= {};
      const record = all[profile][resource] || {};
      const now = clock();
      const span = resource === 'search' ? MINUTE : HOUR;
      const cap = resource === 'search' ? token ? 30 : 10 : token ? 5000 : 60;
      const events = Array.isArray(record.events) ? record.events.filter(at => Number.isFinite(at) && now-at < span) : [];
      const resetAt = Number(record.resetAt) || 0;
      const measured = resetAt > now && Number.isFinite(record.remaining) ? record.remaining : null;
      const known = measured === null ? Math.max(0,cap-events.length) : Math.max(0,measured);
      const q = {events,remaining:known, resetAt,measured,blockedUntil:Number(record.blockedUntil) || 0};
      if (patch) {
        const updated = patch(q);
        all[profile][resource] = updated;
        store.set(QUOTA_KEY,JSON.stringify(all));
      }
      return q;
    }

    function getQuota() {
      const token = getToken();
      const pick = resource => {
        const {remaining,resetAt,blockedUntil,measured} = quota(token,resource);
        return {remaining,resetAt,blockedUntil,known:measured !== null};
      };
      return {core:pick('core'),search:pick('search'),authenticated:Boolean(token)};
    }

    function retryAt() {
      const {core,search} = getQuota();
      return Math.max(core.blockedUntil,search.blockedUntil);
    }

    function blocked(retryAt, webUrl, resource) {
      const label = resource === 'search' ? '搜索' : '接口';
      return requestError(`GitHub ${label}限流。`, {limited:true,retryAt,webUrl,resource});
    }

    function signalFor(context,requestTimeout = REQUEST_TIMEOUT) {
      context.signal?.throwIfAborted();
      const left = context.deadline-clock();
      if (left <= 0) throw requestError('GitHub 查询超时，已保留上次结果。',{webUrl:context.webUrl});
      const timeout = AbortSignal.timeout(Math.min(left,requestTimeout));
      return context.signal ? AbortSignal.any([context.signal,timeout]) : timeout;
    }

    async function request(route, context, background = false) {
      const token = getToken();
      const resource = route.startsWith('/search/') ? 'search' : 'core';
      const now = clock();
      const q = quota(token,resource);
      if (background && (interactiveJobs || q.measured === null || q.remaining <= 20 || now < q.blockedUntil)) return null;
      if (now < q.blockedUntil || q.remaining <= 0) {
        const next = Math.max(now+1000,q.blockedUntil,q.resetAt || ((q.events[0] || now)+(resource==='search' ? MINUTE : HOUR)));
        throw blocked(next,context.webUrl,resource);
      }
      if (context.requests >= context.budget) return null;
      const signal = signalFor(context,resource === 'search' ? SEARCH_TIMEOUT : REQUEST_TIMEOUT);
      context.requests++;
      if (resource === 'search') context.searchRequests++;
      quota(token,resource,current => ({
        ...current,events:[...current.events,now],remaining:current.measured === null ? null : Math.max(0,current.remaining-1)
      }));
      const headers = {'Accept':'application/vnd.github+json'};
      if (token) headers.Authorization = 'Bearer ' + token;
      let response;
      try {
        response = await fetchImpl(API+route,{headers,signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      } catch (error) {
        context.signal?.throwIfAborted();
        throw requestError(error?.name === 'TimeoutError' || signal.reason?.name === 'TimeoutError' ? 'GitHub 查询超时，已保留上次结果。' :
          '当前网络无法连接 GitHub，已保留上次结果。',{webUrl:context.webUrl});
      }
      const rawRemaining = response.headers.get('x-ratelimit-remaining');
      const remaining = rawRemaining === null ? NaN : Number(rawRemaining);
      const resetAt = Number(response.headers.get('x-ratelimit-reset'))*1000;
      if (Number.isFinite(remaining) && resetAt > now) {
        quota(token,resource,current => ({...current,resetAt,remaining:current.resetAt === resetAt && current.measured !== null ?
          Math.min(current.remaining,remaining) : remaining}));
      }
      if (response.status === 403 || response.status === 429) {
        const failure = await response.json().catch(() => null);
        const retry = response.headers.get('retry-after');
        const retryTime = /^\d+(?:\.\d+)?$/.test(retry || '') ? now+Number(retry)*1000 : Date.parse(retry);
        const secondary = response.status === 429 || /(?:rate limit|abuse|too many)/i.test(failure?.message || '') || Number.isFinite(retryTime);
        if (remaining === 0 || secondary) {
          const returnedReset = remaining === 0 ? resetAt : 0;
          const next = Math.max(now+1000,retryTime || 0,returnedReset || 0);
          const cappedRetry = next === now+1000 && !retryTime && !returnedReset ? now+MINUTE : next;
          for (const key of secondary && remaining !== 0 ? ['core','search'] : [resource]) {
            quota(token,key,current => ({...current,remaining:current.measured,blockedUntil:Math.max(current.blockedUntil,cappedRetry)}));
          }
          throw blocked(cappedRetry,context.webUrl,resource);
        }
        throw requestError('GitHub 拒绝了访问，请检查 Token 权限或打开 GitHub 网页。已保留上次结果。',{webUrl:context.webUrl});
      }
      if (response.status === 401) throw requestError('GitHub Token 无效或已过期，请清除或重新设置。',{webUrl:context.webUrl});
      if ([404,409,451].includes(response.status)) return null;
      if (!response.ok) throw requestError('GitHub 暂时无法读取，已保留上次结果。',{webUrl:context.webUrl});
      try { return await response.json(); }
      catch {
        context.signal?.throwIfAborted();
        if (signal.reason?.name === 'TimeoutError') {
          const payload = resource === 'search' ? '搜索结果' : '响应数据';
          throw requestError('GitHub 已响应，但'+payload+'下载超时。',{webUrl:context.webUrl});
        }
        throw requestError('GitHub 响应不完整，已保留上次结果。',{webUrl:context.webUrl});
      }
    }

    function newContext(webUrl,budget,signal,totalTimeout = 30000) {
      return {webUrl,budget,signal,deadline:clock()+totalTimeout,requests:0,searchRequests:0,rawRequests:0,partial:false};
    }

    async function rawSkill(repo,path,context) {
      const url = RAW + '/' + repo.full_name + '/' + encodeURIComponent(repo.default_branch) + '/' +
        path.split('/').map(encodeURIComponent).join('/');
      let response;
      try {
        context.rawRequests++;
        response = await fetchImpl(url,{signal:signalFor(context),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      } catch {
        context.signal?.throwIfAborted();
        context.partial = true;
        return undefined;
      }
      if ([404,410].includes(response.status)) return null;
      if (!response.ok) {
        context.partial = true;
        return undefined;
      }
      if (Number(response.headers.get('content-length') || 0) > FILE_LIMIT) return null;
      const reader = response.body?.getReader();
      if (!reader) return null;
      let size = 0, text = '';
      const decoder = new TextDecoder('utf-8',{fatal:true});
      try {
        while (true) {
          const {value,done} = await reader.read();
          if (done) {
            const source = text + decoder.decode();
            const parsed = metadata(source,path);
            return parsed && {...parsed,hash:await digestText(source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim())};
          }
          size += value.byteLength;
          if (size > FILE_LIMIT) { await reader.cancel(); return null; }
          text += decoder.decode(value,{stream:true});
        }
      } catch (error) {
        context.signal?.throwIfAborted();
        await reader.cancel().catch(() => {});
        if (error?.name !== 'TypeError') context.partial = true;
        return error?.name === 'TypeError' ? null : undefined;
      }
    }

    async function toCard(repo,path,data) {
      const name = repo.full_name.toLowerCase();
      return {
        id:'gh-radar-'+(await digestText(repo.id + ':' + path)).slice(0,24),
        name:data.name,
        ...cardUsage(data.name,data.description,path,name.split('/')[1]),
        sourceUrl:repositoryUrl(name)+'/blob/'+encodeURIComponent(repo.default_branch)+'/'+path.split('/').map(encodeURIComponent).join('/'),
        repo:name, entryPath:path, summaryClean:data.description, stars:repo.stargazers_count, updatedAt:repo.pushed_at,
        verifiedAt:new Date(clock()).toISOString(), qualityTier:'documented', matchKind:'skill', metadata:data.metadata
      };
    }

    function pathOrder(a,b,terms) {
      const score = path => terms.reduce((total,term) => total + Number(path.toLowerCase().includes(term.toLowerCase().replace(/ /g,'-'))),0);
      return score(b)-score(a) || a.split('/').length-b.split('/').length || a.localeCompare(b);
    }

    function readVerification(repo) {
      verificationCache ||= jsonStore(store,CACHE_KEY);
      const cached = verificationCache[repo.full_name.toLowerCase()];
      return cached?.branch === repo.default_branch && cached.pushedAt === repo.pushed_at && cached.at > clock()-DAY
        ? cached : {branch:repo.default_branch,pushedAt:repo.pushed_at,paths:null,files:Object.create(null)};
    }

    function writeVerification(repo,cached) {
      const all = jsonStore(store,CACHE_KEY);
      all[repo.full_name.toLowerCase()] = {...cached,at:clock()};
      const kept = [];
      let size = 0;
      for (const pair of Object.entries(all).sort((a,b)=>b[1].at-a[1].at).slice(0,120)) {
        size += JSON.stringify(pair).length;
        if (size > 320000) break;
        kept.push(pair);
      }
      verificationCache = Object.fromEntries(kept);
      store.set(CACHE_KEY,JSON.stringify(verificationCache));
    }

    function knownHashes(cache, known) {
      return new Set(Object.entries(cache.files).flatMap(([path,data]) => data?.hash && known(path,data.name) ? [data.hash] : []));
    }

    function exhausted(repo,index) {
      const cache = readVerification(repo);
      const name = repo.full_name.toLowerCase();
      const known = (path, skillName) => knownSkill(index,name,path,skillName);
      const hashes = knownHashes(cache,known);
      return Array.isArray(cache.paths) && cache.complete && cache.paths.every(path =>
        known(path,cache.files[path]?.name) || cache.files[path] === null || hashes.has(cache.files[path]?.hash));
    }

    async function verifyRepo(repo,context,{index,terms = [],skipKnown = false} = {}) {
      const name = repo.full_name.toLowerCase();
      const checked = readVerification(repo);
      const known = (path, skillName) => skipKnown && knownSkill(index,name,path,skillName);
      const cards = [];
      const seenHashes = knownHashes(checked,known);
      async function inspect(path) {
        if (known(path)) return null;
        const cached = checked.files[path];
        const result = cached === null || cached?.hash ? cached : await rawSkill(repo,path,context);
        if (result !== undefined) checked.files[path] = result;
        if (!result) return null;
        if (!known(path,result.name)) return result;
        seenHashes.add(result.hash);
        return null;
      }

      async function append(paths) {
        const files = await Promise.all(paths.map(inspect));
        for (const [offset,file] of files.entries()) {
          if (!file || seenHashes.has(file.hash)) continue;
          seenHashes.add(file.hash);
          cards.push(await toCard(repo,paths[offset],file));
          if (cards.length === MAX_SKILLS_PER_REPO) break;
        }
      }

      try {
        // Direct lookups cost no REST requests. A known collection still needs its tree for new members.
        await append(['SKILL.md']);
        if (!Array.isArray(checked.paths) && (context.requests < context.budget) &&
            (!cards.length || index.repos.has(name) || /skills|toolkit|collection/i.test([name,...(repo.topics || [])].join(' ')))) {
          const tree = await request('/repos/' + name + '/git/trees/' + encodeURIComponent(repo.default_branch) + '?recursive=1',context);
          if (Array.isArray(tree?.tree)) {
            const paths = [...new Set(tree.tree.filter(entry => entry.type === 'blob' && validSkillPath(entry.path) &&
              (!Number.isFinite(entry.size) || entry.size <= FILE_LIMIT)).map(entry => entry.path))];
            checked.paths = paths.sort((a,b)=>pathOrder(a,b,terms)).slice(0,400);
            checked.complete = !tree.truncated && paths.length === checked.paths.length;
            context.partial ||= tree.truncated === true;
          }
        }
        const paths = (checked.paths || []).filter(path => path !== 'SKILL.md' && !known(path) && checked.files[path] !== null)
          .sort((a,b)=>pathOrder(a,b,terms));
        // Retain a little headroom for malformed entries without opening every file in a large suite.
        for (let cursor=0; cursor<Math.min(paths.length,10) && cards.length<MAX_SKILLS_PER_REPO; cursor+=3) {
          await append(paths.slice(cursor,Math.min(cursor+3,10)));
        }
      } catch (error) {
        if (!cards.length || context.signal?.aborted) throw error;
        context.partial = true;
        context.warning ||= error;
      } finally {
        writeVerification(repo,checked);
      }
      return cards;
    }

    async function searchRepositories(query,context,{size=8,stars=false} = {}) {
      const params = new URLSearchParams({q:query,per_page:String(size)});
      if (stars) {
        params.set('sort','stars');
        params.set('order','desc');
      }
      const data = await request('/search/repositories?' + params,context);
      context.partial ||= data?.incomplete_results === true;
      return Array.isArray(data?.items) ? data.items.filter(safeRepo) : [];
    }

    function output(context,rows) {
      return {
        cards:rows,webUrl:context.webUrl,partial:context.partial,requestCount:context.requests,
        searchRequests:context.searchRequests,rawRequests:context.rawRequests,
        retryAt:context.warning?.retryAt || 0,warning:context.warning?.message || ''
      };
    }

    function withCoverage(rows,index) {
      return rows.map(card => {
        const coveredId = card.unverified ? index.repos.get(card.repo) : knownSkill(index,card.repo,card.entryPath,card.name);
        return coveredId ? {...card,coveredId} : card;
      });
    }

    function candidate(repo) {
      const name = repo.full_name.toLowerCase();
      return {
        id:'gh-project-' + repo.id,name:repo.name || name.split('/').at(-1),repo:name,entryPath:'',
        sourceUrl:repositoryUrl(name),summaryClean:scrub(repo.description).slice(0,300),stars:repo.stargazers_count,
        updatedAt:repo.pushed_at,unverified:true,matchKind:'repo',qualityTier:'',estimated:true,
        titleZh:'查看 GitHub 相关项目',input:'按项目说明准备',output:'项目资源，具体用途待核实',inputTags:[],outputTags:[],role:'research'
      };
    }

    function webSearchUrl(query) {
      const [term] = expandQuery(query);
      return githubSearchUrl(term ? syntaxTerm(term) + ' ' + PUBLIC : 'topic:agent-skills ' + PUBLIC);
    }

    function discoveryWebUrl() {
      return githubSearchUrl('skill in:name,description,readme stars:>=15 pushed:>=' +
        new Date(clock()-30*DAY).toISOString().slice(0,10) + ' ' + PUBLIC);
    }

    async function searchByQuery(rawQuery,{catalog,signal} = {}) {
      const expanded = expandQuery(rawQuery);
      const webUrl = webSearchUrl(rawQuery);
      const context = newContext(webUrl,8,signal,44000);
      if (!expanded.length) return {...output(context,[]),expanded};
      const index = catalogIndex(catalog);
      const localized = localizedTerm(rawQuery,expanded);
      const terms = localized ? [...expanded,localized] : expanded;
      const cacheKey = terms.join('\0').toLowerCase();
      const cached = recentSearch.get(cacheKey);
      if (cached?.at > clock()-3*MINUTE) return {...cached.result,cards:withCoverage(cached.result.cards,index),
        requestCount:0,searchRequests:0,rawRequests:0,cached:true};
      interactiveJobs++;
      try {
        const direct = expanded.length === 1 && SLUG.test(expanded[0]) ? expanded[0] : '';
        let repositories;
        if (direct) {
          repositories = [await request('/repos/'+direct,context)].filter(safeRepo);
        } else {
          const results = await Promise.allSettled([
            searchRepositories(exactSearch(expanded[0]),context),
            searchRepositories(localized ? exactSearch(localized) : titleSearch(expanded[1] || expanded[0]),context)
          ]);
          signal?.throwIfAborted();
          repositories = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
          const rejected = results.filter(result => result.status === 'rejected');
          if (rejected.length === results.length) throw rejected.find(result=>result.reason?.limited)?.reason || rejected[0].reason;
          if (rejected.length) {
            context.warning = rejected[0].reason;
            context.partial = true;
          }
        }
        repositories = [...new Map(repositories.map(repo=>[repo.full_name.toLowerCase(),repo])).values()];
        if (!direct) {
          const repoScore = repo => {
            const name = repo.full_name.toLowerCase().replace(/[_.-]+/g,' ');
            const description = scrub(repo.description).toLowerCase().replace(/[_.-]+/g,' ');
            const topicMatch = Array.isArray(repo.topics) && repo.topics.some(topic=>topic === 'agent-skills' || topic === 'claude-skills');
            return terms.reduce((score,term) => score + (name.includes(term.toLowerCase()) ? 5 : 0) +
              (description.includes(term.toLowerCase()) ? 2 : 0),Number(topicMatch));
          };
          repositories.sort((a,b)=>repoScore(b)-repoScore(a));
        }
        let verified = [];
        for (const repo of repositories.slice(0,3)) {
          try {
            verified.push(...await verifyRepo(repo,context,{index,terms}));
          } catch (error) {
            if (signal?.aborted) throw error;
            context.partial = true;
            context.warning ||= error;
            if (error?.limited) break;
          }
        }
        if (verified.length && !direct) {
          const relevant = verified.filter(card => terms.some(term => {
            const needle = term.toLowerCase().replace(/[_.-]+/g,' ');
            const repoName = card.entryPath.toLowerCase() === 'skill.md' ? card.repo : '';
            const text = (card.name+' '+card.entryPath+' '+card.summaryClean+' '+repoName).toLowerCase().replace(/[_.-]+/g,' ');
            return text.includes(needle);
          }));
          verified = relevant;
        }
        let candidates = repositories;
        if (verified.length < 3 && !direct) {
          try {
            const broader = await searchRepositories(broadSearch(expanded[0]),context);
            candidates = [...new Map([...broader,...candidates].map(repo=>[repo.full_name.toLowerCase(),repo])).values()];
          } catch (error) {
            if (signal?.aborted || (!verified.length && !candidates.length)) throw error;
            context.partial = true;
            context.warning ||= error;
          }
        }
        const verifiedRepos = new Set(verified.map(card=>card.repo));
        const remaining = candidates.filter(repo=>!verifiedRepos.has(repo.full_name.toLowerCase()));
        const rows = [...verified,...remaining.map(candidate)].slice(0,16);
        const result = {...output(context,rows),expanded};
        if (!context.partial) {
          recentSearch.set(cacheKey,{at:clock(),result});
          if (recentSearch.size > 30) recentSearch.delete(recentSearch.keys().next().value);
        }
        return {...result,cards:withCoverage(rows,index)};
      } finally {
        interactiveJobs--;
      }
    }

    async function collect(previousAt,{catalog,signal} = {}) {
      const start = clock(), webUrl = discoveryWebUrl();
      if (Number.isFinite(previousAt) && previousAt > 0 && start-previousAt < COOLDOWN) {
        throw requestError('刚采集过，请等两分钟再试。',{webUrl,retryAt:previousAt+COOLDOWN});
      }
      const context = newContext(webUrl,6,signal);
      const index = catalogIndex(catalog);
      const daysAgo = days => new Date(start-days*DAY).toISOString().slice(0,10);
      const queries = [
        ['skill in:name,description,readme stars:>=15 created:>='+daysAgo(30)+' '+PUBLIC,15,'created_at',30],
        ['"SKILL.md" in:readme stars:>=30 pushed:>='+daysAgo(14)+' '+PUBLIC,30,'pushed_at',14],
        ['"SKILL.md" in:readme stars:>=100 pushed:>='+daysAgo(30)+' '+PUBLIC,100,'pushed_at',30]
      ];
      const examined = new Set(), cards = [];
      interactiveJobs++;
      try {
        const tracks = await Promise.allSettled(queries.map(async ([query,minStars,field,days]) => {
          const rows = await searchRepositories(query,context,{size:22,stars:true});
          return rows.filter(repo => repo.stargazers_count >= minStars && Date.parse(repo[field]) >= Date.parse(daysAgo(days)) &&
            !exhausted(repo,index)).sort((a,b)=>Number(index.repos.has(a.full_name.toLowerCase()))-Number(index.repos.has(b.full_name.toLowerCase())));
        }));
        signal?.throwIfAborted();
        const failures = tracks.filter(track=>track.status === 'rejected');
        if (failures.length) {
          context.partial = true;
          context.warning = failures.find(track=>track.reason?.limited)?.reason || failures[0].reason;
        }
        const lists = tracks.flatMap(track=>track.status === 'fulfilled' ? [track.value] : []);
        const queue = [];
        const queued = new Set();
        // Give each cohort a turn before spending the tree budget on any second repo in that cohort.
        for (let rank=0; rank<Math.max(0,...lists.map(list=>list.length)); rank++) {
          for (const list of lists) {
            const repo = list[rank];
            const key = repo?.full_name.toLowerCase();
            if (!repo || queued.has(key)) continue;
            queued.add(key);
            queue.push(repo);
          }
        }
        if (!queue.length && context.warning) throw context.warning;
        for (const repo of queue.slice(0,8)) {
          if (context.requests >= context.budget && cards.length) break;
          examined.add(repo.full_name.toLowerCase());
          try {
            cards.push(...await verifyRepo(repo,context,{index,skipKnown:true}));
          } catch (error) {
            if (signal?.aborted || (error?.limited && !cards.length)) throw error;
            context.partial = true;
            context.warning ||= error;
            if (error?.limited) break;
          }
        }
        if (!cards.length && context.warning) throw context.warning;
        return {...output(context,cards),sampledAt:new Date(clock()).toISOString(),examined:examined.size};
      } finally {
        interactiveJobs--;
      }
    }

    async function readStars(repo) {
      if (!SLUG.test(repo || '')) return null;
      const name = repo.toLowerCase();
      const data = await request('/repos/'+name,newContext(repositoryUrl(name),1),true);
      return data && data.private === false && data.full_name?.toLowerCase() === name &&
        Number.isSafeInteger(data.stargazers_count) && data.stargazers_count >= 0 ? data.stargazers_count : null;
    }

    return {searchByQuery,collect,readStars,webSearchUrl,discoveryWebUrl,getQuota,retryAt,getToken,setToken,clearToken};
  }

  globalThis.ScoutLiveGithub = Object.freeze({create,allowedText,expandQuery,metadata});
})();
