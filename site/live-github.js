(function () {
  'use strict';

  const API = 'https://api.github.com';
  const HOUR = 60 * 60 * 1000;
  const COOLDOWN = 2 * 60 * 1000;
  const BUDGET = 42;
  const MAX_REPOS = 6;
  const MAX_FILE = 64 * 1024;
  const QUOTA_KEY = 'skill-scout.github.request-budget.v1';
  const SLUG = /^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i;
  const SHA = /^[0-9a-f]{40}$/i;
  const SAFETY = /\b(?:offensive.security|penetration.testing|pentest\w*|red.team(?:ing)?|vulnerability.exploit\w*|exploit.development|payload.generation|malware|reverse.engineer.anything|intrusion.automation|credential.theft|ransomware|botnet|weapons?\b|bioweapon|pathogen.engineer\w*)|攻击复现|漏洞利用|入侵测试|渗透测试|武器制造|病毒改造/i;
  const EXCLUDED_DIRS = /(?:^|\/)(?:\.git|node_modules|vendor|test|tests|fixtures|example|examples|templates|docs)(?:\/|$)/i;
  const TOPICS = ['topic:agent-skills', 'topic:claude-skills', '"SKILL.md" in:readme'];

  function getStore(storage) {
    const local = storage === undefined ? (() => { try { return globalThis.localStorage; } catch { return null; } })() : storage;
    return {
      read() {
        try {
          const data = JSON.parse(local?.getItem(QUOTA_KEY) || '{}');
          return data && typeof data === 'object' ? data : {};
        } catch { return {}; }
      },
      write(data) {
        try { local?.setItem(QUOTA_KEY, JSON.stringify(data)); } catch {}
      }
    };
  }

  const allowedText = (...items) => !SAFETY.test(items.flat().filter(item => typeof item === 'string').join(' '));

  function metadata(text) {
    const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (lines[0]?.trim() !== '---' || end < 2 || end > 150 || !allowedText(text)) return null;
    const fields = {};
    for (let i = 1; i < end; i++) {
      const m = /^(name|description):\s*(.*)$/.exec(lines[i]);
      if (!m) continue;
      let [, key, value] = m;
      if (/^[>|][+-]?$/.test(value)) {
        const block = [];
        while (i + 1 < end && /^\s+/.test(lines[i + 1])) block.push(lines[++i].trim());
        value = block.join(' ');
      }
      fields[key] = value.trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\s+/g, ' ');
    }
    if (!/^[a-z\d][a-z\d_.-]{0,89}$/i.test(fields.name || '') || !fields.description) return null;
    return {name:fields.name, description:fields.description.slice(0, 300)};
  }

  async function skillId(repoId, path) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(repoId + ':' + path));
    const hash = [...new Uint8Array(digest)].slice(0, 12).map(byte => byte.toString(16).padStart(2,'0')).join('');
    return 'gh-radar-' + hash;
  }

  function chinesePurpose(name, description) {
    const wording = name + ' ' + description;
    const tasks = [
      [/\b(?:powerpoint|pptx?|slides?|presentations?)\b|制作幻灯片|演示文稿/i, '制作演示文稿'],
      [/\b(?:flowcharts?|diagrams?|mind.?maps?)\b|流程图|架构图|思维导图/i, '绘制流程和结构图'],
      [/\b(?:storyboards?|screenwriting|screenplays?)\b|分镜|剧本/i, '编写剧本和分镜'],
      [/\b(?:subtitles?|captions?)\b|制作字幕/i, '制作视频字幕'],
      [/\b(?:video editing|edit videos?|video editor)\b|视频剪辑/i, '剪辑视频'],
      [/\b(?:blender|3d model(?:ing|ling)?)\b|三维建模/i, '制作三维模型'],
      [/\b(?:frontend design|ui design|design systems?)\b|网页界面|设计系统/i, '设计网页界面'],
      [/\b(?:browser testing|webapp testing|end-to-end tests?)\b|浏览器测试/i, '测试网页功能'],
      [/\b(?:humaniz\w+|rewrite text|proofread\w*)\b|文字润色/i, '润色文字'],
      [/\b(?:data visualization|plot(?:ting)? charts?)\b|数据可视化/i, '把数据画成图表']
    ];
    return tasks.find(([pattern]) => pattern.test(wording))?.[1] ||
      (/\p{Script=Han}/u.test(description) ? description.split(/[，。；！？]/,1)[0].slice(0,16) : '');
  }

  function jsonError(message, limited = false) {
    return Object.assign(new Error(message), {limited});
  }

  function create(fetchImpl = (...args) => globalThis.fetch(...args), clock = Date.now, storage) {
    const store = getStore(storage);
    let quota = store.read();
    function readQuota() {
      const saved = store.read();
      const accessed = [
        ...(Array.isArray(quota.accessed) ? quota.accessed : []),
        ...(Array.isArray(saved.accessed) ? saved.accessed : []),
      ].filter(entry => Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1]) && entry[1] > clock() - HOUR);
      quota = {
        accessed: [...new Map(accessed).entries()].slice(-BUDGET),
        blockedUntil: Math.max(Number(quota.blockedUntil) || 0, Number(saved.blockedUntil) || 0)
      };
      return quota;
    }

    async function request(route, deadline) {
      const now = clock();
      const current = readQuota();
      if (current.accessed.length >= BUDGET || now < current.blockedUntil) {
        throw jsonError('GitHub 暂时限制请求。请稍后重试，已保留上次结果。', true);
      }
      if (deadline <= now) throw jsonError('这次采集用时较长。请稍后重试。');
      current.accessed.push([globalThis.crypto?.randomUUID?.() || now + '-' + Math.random(), now]);
      store.write(current);
      const response = await fetchImpl(API + route, {
        headers: {'Accept':'application/vnd.github+json'},
        signal: AbortSignal.timeout(Math.max(1, Math.min(6500, deadline - now))),
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      if (response.status === 403 || response.status === 429) {
        const retry = Number(response.headers.get('retry-after') || 0) * 1000 + now;
        const reset = Number(response.headers.get('x-ratelimit-reset') || 0) * 1000;
        const remaining = response.headers.get('x-ratelimit-remaining');
        current.blockedUntil = Math.max(now + 60 * 1000, retry, remaining === '0' && Number.isFinite(reset) ? reset : 0);
        store.write(current);
        throw jsonError('GitHub 暂时限制请求。请稍后重试，已保留上次结果。', true);
      }
      if (response.status === 404 || response.status === 409 || response.status === 451) return null;
      if (!response.ok) throw jsonError('GitHub 暂时无法读取。请稍后重试。');
      return response.json();
    }

    async function readStars(repo) {
      if (!SLUG.test(repo || '')) return null;
      const data = await request('/repos/' + repo.toLowerCase(), clock() + 6500);
      return data && data.private === false && data.full_name?.toLowerCase() === repo.toLowerCase() &&
        Number.isSafeInteger(data.stargazers_count) && data.stargazers_count >= 0 ? data.stargazers_count : null;
    }

    async function verifyRepo(repo, deadline) {
      const name = repo.full_name.toLowerCase();
      const commit = await request('/repos/' + name + '/commits/' + encodeURIComponent(repo.default_branch), deadline);
      const treeId = commit?.commit?.tree?.sha;
      if (!SHA.test(commit?.sha || '') || !SHA.test(treeId || '')) return null;
      const result = await request('/repos/' + name + '/git/trees/' + treeId + '?recursive=1', deadline);
      if (!Array.isArray(result?.tree)) return null;
      const entries = result.tree.filter(entry => {
        const path = entry.path;
        return entry.type === 'blob' && typeof path === 'string' && path.length < 260 &&
          /(?:^|\/)SKILL\.md$/i.test(path) && !EXCLUDED_DIRS.test(path) && allowedText(path) &&
          /^[\w. /-]+$/.test(path) && !path.split('/').some(segment=>!segment || segment==='.' || segment==='..') &&
          SHA.test(entry.sha || '') && Number.isSafeInteger(entry.size) && entry.size <= MAX_FILE;
      }).sort((a,b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
      const entry = entries[0];
      if (!entry) return null;
      const blob = await request('/repos/' + name + '/git/blobs/' + entry.sha, deadline);
      if (blob?.encoding !== 'base64' || blob?.sha !== entry.sha ||
          typeof blob.content !== 'string' || blob.content.length > MAX_FILE * 2) return null;
      const source = new TextDecoder('utf-8', {fatal:true}).decode(Uint8Array.from(atob(blob.content), char => char.charCodeAt(0)));
      const data = metadata(source);
      if (!data) return null;
      const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/');
      return {
        id:await skillId(repo.id, entry.path),
        name:data.name,
        titleZh:chinesePurpose(data.name, data.description),
        sourceUrl:'https://github.com/' + name + '/blob/' + commit.sha + '/' + encodedPath,
        repo:name,
        summaryClean:data.description,
        stars:repo.stargazers_count,
        updatedAt:repo.pushed_at,
        verifiedAt:new Date(clock()).toISOString(),
        qualityTier:'documented',
      };
    }

    async function collect(previousAt) {
      const start = clock(), deadline = start + 34000;
      if (Number.isFinite(previousAt) && start - previousAt < COOLDOWN) {
        throw jsonError('刚采集过，请等两分钟再试。');
      }
      const since = new Date(start - 90 * 24 * HOUR).toISOString().slice(0, 10);
      const seen = new Map();
      let requestsFailed = 0, truncated = false;
      for (const topic of TOPICS) {
        const q = topic + ' is:public archived:false fork:false stars:>=50 pushed:>=' + since;
        const query = new URLSearchParams({q, sort:'stars', order:'desc', per_page:'12'});
        try {
          const result = await request('/search/repositories?' + query, deadline);
          if (!Array.isArray(result?.items)) continue;
          truncated ||= result.incomplete_results === true;
          for (const repo of result.items) {
            const valid = SLUG.test(repo.full_name || '') && repo.private === false && !repo.archived && !repo.fork &&
              Number.isSafeInteger(repo.id) && Number.isSafeInteger(repo.stargazers_count) && repo.stargazers_count >= 50 &&
              Date.parse(repo.pushed_at) >= Date.parse(since) && typeof repo.default_branch === 'string' &&
              repo.default_branch.length <= 255 && allowedText(repo.full_name, repo.description, repo.topics);
            if (valid) seen.set(repo.full_name.toLowerCase(), repo);
          }
        } catch (error) {
          if (error?.limited) throw error;
          requestsFailed++;
        }
      }
      const repos = [...seen.values()].sort((a,b) => b.stargazers_count - a.stargazers_count).slice(0, MAX_REPOS);
      const cards = [];
      for (const repo of repos) {
        try {
          const card = await verifyRepo(repo, deadline);
          if (card) cards.push(card);
        } catch (error) {
          if (error?.limited && !cards.length) throw error;
          if (error?.limited) { requestsFailed++; break; }
          requestsFailed++;
        }
      }
      return {cards, sampledAt: new Date(clock()).toISOString(), partial: truncated || requestsFailed > 0, examined:repos.length};
    }

    return {collect, readStars, retryAt: () => readQuota().blockedUntil};
  }

  globalThis.ScoutLiveGithub = Object.freeze({create, allowedText});
})();
