(() => {
  'use strict';

  const shareApp = 'skill-scout-workflow';
  const state = { tab: 'preset', selected: '', node: null, zoom: 1, picker: null, host: null, dirty: false };
  const presets = globalThis.ScoutWorkflowPresets || [];
  const recipes = globalThis.ScoutWorkflowRecipes;
  const guide = step => recipes.metadata(step).guide || '';
  const historyByWorkflow = new Map();
  const historyLimit = 10;
  const searcher = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  let integration;

  function makeId(prefix) {
    return prefix + '_' + (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2));
  }

  function allowedUrl(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }

  function uniqueStrings(values, validate) {
    if (!Array.isArray(values) || !values.every(validate)) throw new TypeError('invalid workflow list');
    return [...new Set(values)];
  }

  function validId(value) {
    return typeof value === 'string' && /^[\w.:%-]{1,300}$/.test(value);
  }

  function validateWorkflows(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new TypeError('invalid workflows');
    const ids = new Set(presets.map(workflow => workflow.id));
    return value.map(workflow => {
      if (!workflow || !validId(workflow.id) || ids.has(workflow.id) || typeof workflow.name !== 'string' ||
          !workflow.name.trim() || typeof (workflow.description ?? '') !== 'string' || !(Array.isArray(workflow.stages) || Array.isArray(workflow.steps) || Array.isArray(workflow.skillIds))) {
        throw new TypeError('invalid workflow');
      }
      ids.add(workflow.id);
      const stepIds = new Set();
      const legacy = !Array.isArray(workflow.stages);
      const source = Array.isArray(workflow.stages) ? workflow.stages : Array.isArray(workflow.steps) ? workflow.steps :
        workflow.skillIds.map((id,i)=>({id:'old_'+i,title:'步骤 '+(i+1),skillIds:[id]}));
      const reserved = new Set(source.map(step=>step?.id));
      const stages = source.flatMap(step => {
        if (!step || !validId(step.id) || stepIds.has(step.id) || typeof step.title !== 'string' ||
            !step.title.trim() || typeof (step.note ?? '') !== 'string') throw new TypeError('invalid workflow step');
        stepIds.add(step.id);
        const resourceUrls = uniqueStrings(step.resourceUrls ?? [], allowedUrl).map(allowedUrl);
        const skillIds = uniqueStrings(step.skillIds ?? (step.skillId ? [step.skillId] : []), validId);
        const first = keepNodeSettings({...recipes.metadata({...step,skillIds}),id:step.id,title:step.title.trim(),skillIds,resourceUrls:[...new Set(resourceUrls)],note:step.note ?? ''},step.nodeTitles,step.nodeOffsets);
        if (!legacy || skillIds.length < 2) {
          if (skillIds.length > 3) throw new TypeError('a stage may contain up to three Skills');
          return [first];
        }
        return skillIds.map((id,index)=>{
          if (!index) return keepNodeSettings({...first,skillIds:[id]});
          let nextId = step.id.slice(0,270)+'_part'+index;
          while (reserved.has(nextId)) nextId += '_';
          reserved.add(nextId);
          return keepNodeSettings({id:nextId,title:first.title+'（续 '+index+'）',skillIds:[id],resourceUrls:[],note:''},first.nodeTitles,first.nodeOffsets);
        });
      });
      return {id:workflow.id,name:workflow.name.trim(),...(typeof workflow.goal==='string' && workflow.goal.trim() && {goal:workflow.goal.trim()}),description:(workflow.description || '').trim(),isPreset:false,stages,
        ...(Array.isArray(workflow.links) && {links:cleanLinks(workflow.links,stages)})};
    });
  }

  const limitOffset = value => Math.max(-5000,Math.min(5000,Math.round(value)));

  function keepNodeSettings(stage, titles = stage.nodeTitles, offsets = stage.nodeOffsets) {
    const {nodeTitles, nodeOffsets, ...rest} = stage;
    const names = stage.skillIds.filter(id=>titles && Object.hasOwn(titles,id) && typeof titles[id] === 'string' && titles[id].trim())
      .map(id=>[id,titles[id].trim()]);
    const positions = stage.skillIds.flatMap(id=>{
      const value = offsets && Object.hasOwn(offsets,id) && offsets[id];
      if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return [];
      const x = limitOffset(value.x), y = limitOffset(value.y);
      return x || y ? [[id,{x,y}]] : [];
    });
    return {...rest,...(names.length && {nodeTitles:Object.fromEntries(names)}),
      ...(positions.length && {nodeOffsets:Object.fromEntries(positions)})};
  }

  function nodeOffset(stage, id) {
    return stage.nodeOffsets && Object.hasOwn(stage.nodeOffsets,id) ? stage.nodeOffsets[id] : {x:0,y:0};
  }

  function customNodeTitle(stage, id) {
    return stage.nodeTitles && Object.hasOwn(stage.nodeTitles,id) ? stage.nodeTitles[id] : '';
  }

  function nodeTitle(stage, id, skill) {
    return customNodeTitle(stage,id) || (skill ? skillTitle(skill) : '缺少 Skill · '+id);
  }

  const endpointKey = end => end ? JSON.stringify([end.stageId,end.skillId]) : 'finish';
  const connectionKey = link => JSON.stringify([endpointKey(link.from),endpointKey(link.to)]);

  function stageEndpoints(stage) {
    return stage.skillIds.map(skillId=>({stageId:stage.id,skillId}));
  }

  function automaticLinks(stages) {
    const populated = stages.filter(stage=>stage.skillIds.length);
    return populated.flatMap((stage,index)=>stageEndpoints(stage).flatMap(from=>{
      const next = populated[index+1];
      return (next ? stageEndpoints(next) : [null]).map(to=>({from,to}));
    }));
  }

  function cleanLinks(links, stages) {
    const positions = new Map(stages.flatMap((stage,index)=>stageEndpoints(stage).map(end=>[endpointKey(end),index])));
    const unique = new Map();
    for (const link of links) {
      if (!link?.from || (link.to !== null && !link.to)) continue;
      const from = positions.get(endpointKey(link.from));
      const to = link.to === null ? stages.length : positions.get(endpointKey(link.to));
      if (!(from < to)) continue;
      const copyEnd = end=>end && {stageId:end.stageId,skillId:end.skillId};
      const copy = {from:copyEnd(link.from),to:copyEnd(link.to)};
      unique.set(connectionKey(copy),copy);
    }
    return [...unique.values()];
  }

  function withLinks(workflow, stages, edits) {
    if (!Array.isArray(workflow.links)) return {...workflow,stages};
    return {...workflow,stages,links:cleanLinks(edits ? edits(workflow.links) : workflow.links,stages)};
  }

  function insertLinkedStage(workflow, stages, stage, after, source) {
    if (!source && !workflow.links) return {...workflow,stages};
    const links = workflow.links || automaticLinks(workflow.stages);
    const index = stages.findIndex(row=>row.id === stage.id);
    const prior = stages.slice(0,index).findLast(row=>row.skillIds.length);
    const following = stages.slice(index+1).find(row=>row.skillIds.length);
    const from = source ? [source] : (!after && links.some(link=>link.to === null) ? links.filter(link=>link.to === null).map(link=>link.from) :
      (prior ? stageEndpoints(prior) : []));
    const node = stageEndpoints(stage)[0];
    const next = after && following ? stageEndpoints(following) : [null];
    const fromKeys = new Set(from.map(endpointKey)), nextKeys = new Set(next.map(endpointKey));
    const rerouted = links.filter(link=>fromKeys.has(endpointKey(link.from)) && nextKeys.has(endpointKey(link.to)));
    const remaining = links.filter(link=>!rerouted.includes(link));
    const targets = rerouted.length ? rerouted.map(link=>link.to) : next;
    return {...workflow,stages,links:cleanLinks([
      ...remaining,...from.map(end=>({from:end,to:node})),...targets.map(to=>({from:node,to}))
    ],stages)};
  }

  function linkParallelCard(workflow, stages, stage, skillId) {
    if (workflow.links && !stage.skillIds.length) {
      return insertLinkedStage(workflow,stages,stages.find(row=>row.id===stage.id),true);
    }
    return withLinks(workflow,stages,links=>{
      const peers = new Set(stageEndpoints(stage).map(endpointKey));
      const end = {stageId:stage.id,skillId};
      const extra = links.flatMap(link=>{
        if (peers.has(endpointKey(link.from))) return [{from:end,to:link.to}];
        if (peers.has(endpointKey(link.to))) return [{from:link.from,to:end}];
        return [];
      });
      return [...links,...extra];
    });
  }

  function remapLinks(links, from, to) {
    const key = endpointKey(from);
    const replace = end => endpointKey(end) === key ? to : end;
    return links.map(link=>({from:replace(link.from),to:replace(link.to)}));
  }

  function bridgeDeletedNode(links, endpoint) {
    const key = endpointKey(endpoint);
    const incoming = links.filter(link=>endpointKey(link.to) === key);
    const outgoing = links.filter(link=>endpointKey(link.from) === key);
    return [...links.filter(link=>!incoming.includes(link) && !outgoing.includes(link)),
      ...incoming.flatMap(({from})=>outgoing.map(({to})=>({from,to})))];
  }

  function workflows() {
    return integration?.getWorkflows() || [];
  }

  function current() {
    const rows = state.tab === 'preset' ? presets : workflows();
    return rows.find(row => row.id === state.selected) || rows[0] || presets[0] || workflows()[0];
  }

  function makeStep() {
    return { id:makeId('st'), title:'新步骤', skillIds:[], resourceUrls:[], note:'' };
  }

  function availableName(base, numbered = false) {
    const names = new Set(workflows().map(workflow=>searcher(workflow.name)));
    if (!numbered && !names.has(searcher(base))) return base;
    let number = numbered ? 1 : 2;
    const candidate = () => numbered ? base+' '+number : base+'（'+number+'）';
    while (names.has(searcher(candidate()))) number++;
    return candidate();
  }

  function nameForSkill(skill) {
    return availableName((skillTitle(skill) || skill.name) + '工作流');
  }

  function withStages(workflow, stages, firstSkill) {
    const unnamed = /^未命名工作流 [1-9][0-9]*$/.test(workflow.name);
    const firstAttachment = firstSkill && !workflow.stages.some(step=>step.skillIds.length);
    return {...workflow, stages, name:unnamed && firstAttachment ? nameForSkill(firstSkill) : workflow.name};
  }

  function cloneWorkflow(source, name, existingIds = new Map()) {
    const stages = source.stages.map(step => ({
      ...recipes.metadata(step),id:existingIds.get(step.id) || makeId('st'), title:step.title, skillIds:[...step.skillIds],
      ...(step.nodeTitles && {nodeTitles:{...step.nodeTitles}}),
      ...(step.nodeOffsets && {nodeOffsets:{...step.nodeOffsets}}),
      resourceUrls:[...step.resourceUrls], note:step.note || ''
    }));
    const stageIds = new Map(source.stages.map((stage,index)=>[stage.id,stages[index].id]));
    const remap = end=>end && {...end,stageId:stageIds.get(end.stageId)};
    return {id:makeId('wf_custom'),name:name || source.name,description:source.description,...(source.goal && {goal:source.goal}),isPreset:false,stages,
      ...(source.links && {links:source.links.map(link=>({from:remap(link.from),to:remap(link.to)}))})};
  }

  function createFromGoal(presetId,goal,options = {}) {
    const template = presets.find(row=>row.id===presetId);
    if (!template || typeof goal !== 'string' || !goal.trim() || !integration) return false;
    const base = presetId === 'wf_video' && options?.hasScript === true ? recipes.fromScript(template) : template;
    const draft = cloneWorkflow(base,availableName(template.name+'（我的方案）'));
    draft.goal = goal.trim();
    if (!save([...workflows(),draft],true)) return false;
    open(draft.id);
    return draft.id;
  }

  function save(data, countChanged = false) {
    if (integration.saveWorkflows(data) === false) return false;
    if (countChanged) integration.onCountChange?.();
    return true;
  }

  function rememberWorkflow(workflow) {
    const history = historyByWorkflow.get(workflow.id) || [];
    history.push(structuredClone(workflow));
    if (history.length > historyLimit) history.shift();
    historyByWorkflow.set(workflow.id,history);
  }

  function updateWorkflow(id, transform, record = true) {
    const rows = workflows();
    const before = rows.find(row=>row.id===id);
    if (!before) return false;
    const revised = transform(before);
    const after = withLinks(revised,revised.stages);
    if (JSON.stringify(before) === JSON.stringify(after)) return true;
    if (!save(rows.map(row=>row.id===id ? after : row))) return false;
    if (record) rememberWorkflow(before);
    return true;
  }

  function undoWorkflow(workflow) {
    const history = historyByWorkflow.get(workflow.id);
    const snapshot = history?.at(-1);
    if (!snapshot || !updateWorkflow(workflow.id,()=>snapshot,false)) return;
    history.pop();
    draw('[data-wf-action="undo"]:enabled');
    integration.notify('已撤销上一步');
  }

  function organizeCanvas(workflow) {
    const hasOffsets = workflow.stages.some(step=>step.nodeOffsets);
    if (hasOffsets) {
      const stages = workflow.stages.map(step=>keepNodeSettings({...step,nodeOffsets:undefined}));
      if (!commitCanvas(workflow,{...workflow,stages},null)) return;
      draw('[data-wf-action="auto-layout"]');
    }
    zoomBy(0,true,false);
    integration.notify('已自动整理对齐');
  }

  function updateStep(workflowId, stepId, transform) {
    return updateWorkflow(workflowId, workflow => ({
      ...workflow, stages:workflow.stages.map(step => step.id === stepId ? transform(step) : step)
    }));
  }

  function attachmentStatus(step, key, target) {
    if (!step) return 'missing';
    if (step[key].includes(target)) return 'duplicate';
    if (step[key].length >= (key === 'skillIds' ? 3 : 1)) return 'full';
    return '';
  }

  function attachToStep(workflowId, stepId, key, target) {
    const workflow = workflows().find(row => row.id === workflowId);
    const step = workflow?.stages.find(row => row.id === stepId);
    const status = attachmentStatus(step,key,target);
    if (status) return status;
    const skill = key === 'skillIds' && skillList().find(row=>row.id === target);
    const eligible = skill || (key === 'resourceUrls' && resourceList().some(row=>allowedUrl(row.url) === target));
    if (!eligible) return 'missing';
    return updateWorkflow(workflowId,row=>{
      const stages = row.stages.map(item=>item.id === stepId ? {...item,[key]:[...item[key],target]} : item);
      const revised = skill ? linkParallelCard(row,stages,step,target) : {...row,stages};
      return withStages(revised,stages,skill);
    }) ? '' : 'save-failed';
  }

  function skillList() {
    return [...(integration?.getSkills() || []),...globalThis.ScoutWorkflowManual];
  }

  function resourceList() {
    return (integration?.getResources() || []).filter(resource => allowedUrl(resource.url));
  }

  function skillTitle(skill) {
    if (skill?.manual) return skill.title;
    return integration?.skillTitle?.(skill) || skill?.titleZh || skill?.name || '';
  }

  function skillPurpose(skill) {
    if (skill?.manual) return skill.input+' → '+skill.output;
    return integration?.skillPurpose?.(skill) || skill?.summaryClean || '';
  }

  function resourceTitle(url) {
    return resourceList().find(resource => allowedUrl(resource.url) === allowedUrl(url))?.name || new URL(url).hostname;
  }

  function open(id) {
    const chosen = [...presets, ...workflows()].find(workflow => workflow.id === id);
    if (!chosen) return false;
    state.tab = chosen.isPreset ? 'preset' : 'custom';
    state.selected = chosen.id;
    if (!chosen.isPreset) state.lastCustom = chosen.id;
    state.node = null;
    cancelLink();
    state.dirty = true;
    return true;
  }

  function search(query) {
    const key = searcher(query);
    if (!key) return [];
    return [...presets, ...workflows()].filter(workflow => searcher([
      workflow.name, workflow.description, workflow.goal, ...workflow.stages.flatMap(step => [step.title, guide(step), step.note])
    ].join(' ')).includes(key)).map(workflow => ({
      id:workflow.id, title:workflow.name, subtitle:workflow.isPreset ? '官方预设' : '我创建的工作流'
    }));
  }

  function describeSkill(skill) {
    if (skill.manual) return skill;
    return {...integration.skillProfile(skill), id:skill.id, title:skillTitle(skill), group:integration.overlapGroup(skill),
      unverified:Boolean(skill._githubUnverified)};
  }

  function analyze(workflow, byId) {
    return ScoutWorkflowAudit.analyze(workflow.stages, id => {
      const skill = byId.get(id);
      return skill && describeSkill(skill);
    }, integration.tagLabel, workflow.links);
  }

  function planInsertion(workflow, skill, after, title = '') {
    const stage = {...makeStep(), title:title || skillTitle(skill) || skill.name, skillIds:[skill.id]};
    const index = after ? workflow.stages.findIndex(row=>row.id === after) + 1 : workflow.stages.length;
    if (after && !index) return null;
    const stages = [...workflow.stages];
    const empty = !after && stages.length === 1 && stages[0].title === '新步骤' &&
      !stages[0].skillIds.length && !stages[0].resourceUrls.length && !stages[0].note;
    if (empty) stage.id = stages[0].id;
    stages.splice(empty ? 0 : index, empty ? 1 : 0, stage);
    return {stages,stage};
  }

  function insertSkill(workflow, skill, after) {
    const plan = planInsertion(workflow,skill,after);
    return plan && updateWorkflow(workflow.id,row=>withStages(insertLinkedStage(row,plan.stages,plan.stage,after),plan.stages,skill)) ? plan.stage : null;
  }

  function splitStage(workflow, index, target, skill) {
    const from = workflow.stages[index];
    if (!from?.skillIds.includes(target) || from.skillIds.length < 2) return null;
    const split = keepNodeSettings({...makeStep(), title:skill ? skillTitle(skill) : from.title+'（续）',skillIds:[target]},from.nodeTitles,from.nodeOffsets);
    const stages = [...workflow.stages];
    stages.splice(index,1,keepNodeSettings({...from,skillIds:from.skillIds.filter(id=>id !== target)}),split);
    return {stages,stage:split};
  }

  function quickAddSkill(id) {
    const skill = skillList().find(row=>row.id === id);
    if (!skill) return false;
    const selected = current();
    const lastCustom = workflows().find(row=>row.id === state.lastCustom);
    const target = selected?.isPreset ? lastCustom || workflows().at(-1) : selected;
    if (target) {
      if (!insertSkill(target,skill)) return false;
      open(target.id);
      integration.notify('已加入「'+current().name+'」');
      return true;
    }
    const draft = {id:makeId('wf_custom'), name:nameForSkill(skill), description:'', isPreset:false,
      stages:[{...makeStep(),title:skillTitle(skill) || skill.name,skillIds:[id]}]};
    if (!save([...workflows(),draft],true)) return false;
    open(draft.id);
    integration.notify('已添加到新的工作流');
    return true;
  }

  function textSteps(workflow, markdown) {
    const byId = new Map(skillList().map(skill => [skill.id, skill]));
    const plain = value => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
    const label = value => markdown ? plain(value).replace(/[\\`*_{}\[\]()#+.!<>&|~]/g, '\\$&') : plain(value);
    let output = '# ' + label(workflow.name) + '\n\n';
    if (workflow.goal) output += '本次目标：' + label(workflow.goal) + '\n\n';
    if (workflow.description && !workflow.goal) output += label(workflow.description) + '\n\n';
    const result = analyze(workflow,byId);
    output += workflow.links ?
      '按阶段顺序执行，并严格按每个任务的「接收」来源交接。首步使用我提供的材料。其余步骤缺少上游时暂停并确认。请先确认缺少的输入、工具或权限。\n' :
      '按阶段顺序执行。并行任务使用同一份上游材料，各自完成后再汇总。把适用的产物交给下一阶段，保留其他仍需使用的材料。缺少输入、工具或权限时先向我确认。\n';
    const linkCaption = end => {
      const index = workflow.stages.findIndex(stage=>stage.id === end.stageId);
      return '第 '+(index+1)+' 步「'+label(nodeTitle(workflow.stages[index],end.skillId,byId.get(end.skillId)))+'」';
    };
    const {outcome} = result;
    if (outcome.input.length) output += '\n我需要准备：' + label(outcome.input.join('、')) + '。\n';
    if (outcome.output.length) output += '主成品（预计交付）：' + label(outcome.output.join('、')) + '。\n';
    else output += '主成品待确认，请先补齐输入、连线和交付项。\n';
    if (outcome.supplements.length) output += '审校附件：' + label(outcome.supplements.join('、')) + '。\n';
    if (result.issues.length) output += '\n## 执行前检查\n'+result.issues.map(issue=>
      '- '+(issue.level==='error' ? '暂停相关步骤，' : '')+label(issue.message)+'\n').join('');
    output += '以下是执行计划。缺少必要材料时先向我确认，只有在实际生成并验证文件后才能报告已交付。\n';
    workflow.stages.forEach((step, index) => {
      const parallel = step.skillIds.length > 1;
      output += '\n## 第 ' + (index + 1) + ' 步 · ' + label(step.title) + (parallel ? '（并行执行）' : '') + '\n';
      if (!step.skillIds.length) output += '- 这一步还需要选择 Skill。\n';
      for (const [offset,id] of step.skillIds.entries()) {
        const skill = byId.get(id);
        if (!skill) {
          output += '- 待补 Skill：' + label(id) + '\n';
          continue;
        }
        const profile = recipes.profile(step,describeSkill(skill));
        const prompt = skill.manual || guide(step) ? '' : integration.skillPrompt(skill);
        output += '- ' + (parallel ? '并行任务 '+String.fromCharCode(65+offset)+'：' : '') +
          label(nodeTitle(step,id,skill)) + (skill.name ? '（' + label(skill.name) + '）' : '') + '\n';
        output += '  给它：' + label(profile.input || '待核实') + '。产出：' + label(profile.output || '待核实') + '。\n';
        if (workflow.links) {
          const parents = workflow.links.filter(link=>endpointKey(link.to)===endpointKey({stageId:step.id,skillId:id}));
          output += '  接收：'+(parents.length ? parents.map(link=>linkCaption(link.from)).join('、') : index ? '缺少上游，请先检查连线' : '使用我提供的材料')+'。\n';
        }
        if (prompt) output += '  参考用法（将示例材料换成本次输入）：' + label(prompt) + '\n';
        if (allowedUrl(skill.sourceUrl)) output += '  来源：' + allowedUrl(skill.sourceUrl) + '\n';
      }
      if (parallel) output += workflow.links ? '- 各支路独立完成，按连线交给对应任务。\n' : '- 汇总本步的并行产物，再继续。\n';
      for (const url of step.resourceUrls) {
        const safe = allowedUrl(url);
        if (safe) output += '- 参考：' + label(resourceTitle(safe)) + ' ' + safe + '\n';
      }
      if (guide(step)) output += '- 操作要求：' + label(guide(step)) + '\n';
      if (step.note.trim()) output += '- 补充要求：' + label(step.note) + '\n';
    });
    if (workflow.links) {
      const finals = workflow.links.filter(link=>link.to === null);
      output += '\n## 最终汇总\n'+(finals.length && outcome.output.length ? '汇总'+finals.map(link=>linkCaption(link.from)).join('、')+'的交付物。' : '请先确认最终需要交付哪些产物。')+'\n';
    }
    return output;
  }

  function markdownFor(workflow) {
    const suffix = String(workflow.id).toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(-30).replace(/^-|-$/g,'');
    const description = workflow.description || workflow.name;
    return '---\nname: scout-' + suffix + '\ndescription: ' + JSON.stringify(description) + '\n---\n\n' + textSteps(workflow, true);
  }

  function downloadMarkdown(text) {
    const url = URL.createObjectURL(new Blob([text], {type:'text/markdown;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'SKILL.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function sharePreview(workflow) {
    // Public copies never inherit an upload, a local override or a previously
    // imported label just because it happens to have the same ID.
    const catalog = integration.getPublicSkills?.() || globalThis.ScoutCatalog?.skills || [];
    const items = new Map([...catalog,...globalThis.ScoutWorkflowManual]
      .filter(row=>!row._private && row.trustTier !== 'private').map(row=>[row.id,row]));
    const local = new Map(skillList().map(row=>[row.id,row]));
    const official = presets.includes(workflow);
    const stageIds = new Map(workflow.stages.map((step,index)=>[step.id,'stage_'+(index+1)]));
    const omitted = [];
    const stages = workflow.stages.map((step,index) => {
      const skillIds = step.skillIds.filter(id=>{
        const skill = local.get(id);
        const personal = skill?._private || skill?.trustTier === 'private';
        if (!personal && items.has(id)) return true;
        omitted.push({index,step:step.title,label:skill ? (skill.name || skillTitle(skill)) : id,
          reason:personal ? '私人 Skill' : '不在公开目录'});
        return false;
      });
      const title = official ? step.title : skillIds.map(id=>skillTitle(items.get(id))).join('、') || '待选择 Skill';
      return keepNodeSettings({...recipes.metadata({recipe:step.recipe,skillIds}),id:stageIds.get(step.id),
        title,skillIds,note:'',resourceUrls:[]},null,step.nodeOffsets);
    });
    const name = official ? workflow.name : (stages.find(step=>step.skillIds.length)?.title || '分享')+'工作流';
    const shared = {id:'wf_shared',name,description:official ? workflow.description : '',isPreset:false,stages};
    if (Array.isArray(workflow.links)) {
      const remap = end=>end && {stageId:stageIds.get(end.stageId),skillId:end.skillId};
      shared.links = cleanLinks(workflow.links.map(link=>({from:remap(link.from),to:remap(link.to)})),stages);
    }
    return {omitted,workflow:shared,source:workflow,items};
  }

  function share(preview, {labels, notes, resources}) {
    const {workflow,source,items} = preview;
    const stages = workflow.stages.map((step,index)=>{
      const original = source.stages[index];
      return keepNodeSettings({...step,title:labels ? original.title : step.title,
        note:notes ? original.note || '' : '',
        resourceUrls:resources ? original.resourceUrls.map(allowedUrl).filter(Boolean) : []},
        labels ? original.nodeTitles : null);
    });
    const shared = {...workflow,stages,...(labels && {name:source.name,description:source.description}),
      ...(notes && source.goal && {goal:source.goal})};
    const result = analyze(shared,items);
    const checklist = {prepare:result.outcome.input,deliverables:result.output,supplements:result.supplements,
      issues:result.issues.map(issue=>issue.message)};
    integration.download({ app:shareApp, version:2, workflow:shared, checklist }, '拾技-分享模板.json');
    integration.notify(preview.omitted.length ? '模板已导出，已略过 ' + preview.omitted.length + ' 个非公开目录的 Skill' : '已导出分享模板');
  }

  function importTemplate(data) {
    if (data?.app !== shareApp || ![1,2].includes(data.version) || !data.workflow) return false;
    let workflow;
    try {
      [workflow] = validateWorkflows([{...data.workflow, id:makeId('wf_custom'), isPreset:false}]);
    } catch {
      integration.notify('这个文件不是有效的工作流模板');
      return false;
    }
    // A template supplied by someone else must not auto-attach local uploads.
    const privateIds = new Set(skillList().filter(skill=>skill._private || skill.trustTier === 'private').map(skill=>skill.id));
    if (workflow.stages.some(step=>step.skillIds.some(id=>privateIds.has(id)))) {
      integration.notify('模板引用了本机的私人 Skill，已取消导入');
      return false;
    }
    if (!save([...workflows(),workflow], true)) return false;
    open(workflow.id);
    const available = new Set(skillList().map(skill => skill.id));
    const missing = workflow.stages.flatMap(step => step.skillIds).filter(id => !available.has(id)).length;
    integration.notify(missing ? '工作流已导入，' + missing + ' 处 Skill 待补齐' : '工作流已导入');
    return true;
  }

  function field(label, value, attributes, placeholder = '') {
    return '<label class="wf-field"><span>' + esc(label) + '</span><input type="text" value="' + esc(value) + '" ' + attributes +
      (placeholder ? ' placeholder="' + esc(placeholder) + '"' : '') + '></label>';
  }

  function action(text, command, {extra = '', kind = 'ghost'} = {}) {
    return '<button type="button" class="btn btn-' + kind + ' btn-xs" data-wf-action="' + command + '" ' + extra + '>' + esc(text) + '</button>';
  }

  function showWorkflowDialog(title, content, trigger) {
    if (document.querySelector('dialog[open]')) {
      integration.notify('请先关闭当前弹窗');
      return null;
    }
    const dialog = document.createElement('dialog');
    const heading = makeId('wf-dialog');
    dialog.className = 'wf-picker wf-dialog';
    dialog.setAttribute('aria-labelledby',heading);
    dialog.innerHTML = '<div class="wf-picker-inner"><header class="wf-picker-head"><h2 id="' + heading + '">' + esc(title) +
      '</h2><button type="button" class="btn btn-ghost btn-xs" data-wf-close>关闭</button></header>' + content + '</div>';
    dialog.querySelector('[data-wf-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') event.stopPropagation();
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        event.stopPropagation();
      }
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (trigger?.isConnected) trigger.focus({preventScroll:true});
    }, {once:true});
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  function openSharePreview(workflow, trigger) {
    const preview = sharePreview(workflow);
    const labelItems = [], noteItems = [], resourceItems = [];
    const entry = (label,value)=>'<li><strong>'+esc(label)+'</strong><span>'+esc(value)+'</span></li>';
    if (workflow.name !== preview.workflow.name) labelItems.push(entry('工作流名称',workflow.name));
    if (workflow.description && workflow.description !== preview.workflow.description) labelItems.push(entry('工作流说明',workflow.description));
    if (workflow.goal) noteItems.push(entry('本次目标',workflow.goal));
    workflow.stages.forEach((step,index) => {
      const stepName = '第 ' + (index + 1) + ' 步';
      const published = preview.workflow.stages[index];
      if (step.title !== published.title) labelItems.push(entry(stepName+'标题',step.title));
      for (const id of published.skillIds) {
        const alias = customNodeTitle(step,id);
        if (alias) labelItems.push(entry(stepName+' · '+skillTitle(preview.items.get(id))+'的别名',alias));
      }
      if (step.note.trim()) noteItems.push(entry(stepName,step.note));
      for (const url of step.resourceUrls) {
        const safe = allowedUrl(url);
        if (safe) resourceItems.push(entry(stepName,safe));
      }
    });
    const option = (name, label, items) => items.length ?
      '<div class="wf-share-option"><label><input type="checkbox" name="' + name + '"> ' + label + '（' + items.length + ' 项）</label>' +
      '<details><summary>查看内容</summary><ul class="wf-preview-list">' + items.join('') + '</ul></details></div>' : '';
    const omittedItems = preview.omitted.map(item => '<li><strong>第 ' + (item.index + 1) + ' 步 · ' + esc(item.step) + '</strong><span>' +
      esc(item.label) + ' · ' + esc(item.reason) + '</span></li>').join('');
    const dialog = showWorkflowDialog('确认分享内容','<form class="wf-dialog-form">' +
      '<div class="wf-share-name"><strong>' + esc(preview.workflow.name) + '</strong>' +
      (preview.workflow.description ? '<p>' + esc(preview.workflow.description) + '</p>' : '') + '</div>' +
      '<p>默认仅分享公开 Skill、人工步骤、连线、预设要求和检查清单。勾选前请检查是否包含私人信息。</p>' +
      '<details><summary>查看默认步骤标题</summary><ol class="wf-preview-list">' + preview.workflow.stages.map(step => '<li>' + esc(step.title) + '</li>').join('') + '</ol></details>' +
      option('labels','包含我的名称、说明和自定义标题',labelItems) +
      option('notes','包含我的目标与补充要求',noteItems) + option('resources','包含参考链接',resourceItems) +
      (omittedItems ? '<div class="wf-share-omitted"><strong>以下 Skill 不会导出</strong><ul class="wf-preview-list">' + omittedItems + '</ul></div>' : '') +
      '<div class="wf-dialog-actions"><button class="btn btn-primary btn-sm" type="submit">导出分享模板</button></div></form>',trigger);
    dialog?.addEventListener('submit', event => {
      event.preventDefault();
      const selected = new FormData(event.target);
      share(preview,{labels:selected.has('labels'),notes:selected.has('notes'),resources:selected.has('resources')});
      dialog.close();
    });
  }

  function openSkillAttach(skillId, trigger) {
    const skill = skillList().find(row => row.id === skillId);
    if (!skill) {
      integration?.notify('当前目录找不到这个 Skill');
      return false;
    }
    const rows = workflows();
    const dialog = showWorkflowDialog('添加到工作流','<form class="wf-dialog-form" data-wf-attach-form>' +
      '<p class="wf-attach-skill">' + esc(skillTitle(skill)) + '</p>' +
      '<div data-wf-attach-targets></div><p class="wf-form-feedback" data-wf-attach-status role="status"></p>' +
      '<div class="wf-dialog-actions"><button type="button" class="btn btn-secondary btn-sm" data-wf-attach-switch>' +
      '新建工作流</button><button type="submit" class="btn btn-primary btn-sm" data-wf-attach-submit>添加 Skill</button></div></form>',trigger);
    if (!dialog) return false;
    const form = dialog.querySelector('form');
    const targets = form.querySelector('[data-wf-attach-targets]');
    const feedback = form.querySelector('[data-wf-attach-status]');
    const switchButton = form.querySelector('[data-wf-attach-switch]');
    const submit = form.querySelector('[data-wf-attach-submit]');
    let creating = !rows.length;
    let selectedId = rows.some(row => row.id === current()?.id) ? current().id : rows[0]?.id;

    function fillSteps() {
      const stages = workflows().find(row => row.id === selectedId)?.stages || [];
      const options = stages.map((step,index) => {
        const status = attachmentStatus(step,'skillIds',skillId);
        const suffix = status === 'duplicate' ? '（已添加）' : status === 'full' ? '（已满）' : '';
        const label = '第 ' + (index + 1) + ' 步 · ' + step.title + suffix;
        return '<option value="' + esc(step.id) + '"' + (status ? ' disabled' : '') + '>' + esc(label) + '</option>';
      });
      form.elements.stepId.innerHTML = '<option value="">选择要添加的步骤</option>' + options.join('');
      const available = stages.some(step => !attachmentStatus(step,'skillIds',skillId));
      form.elements.stepId.disabled = !available;
      submit.disabled = !available;
      feedback.textContent = available ? '' : (stages.length ? '这个工作流暂时没有可添加的步骤。' : '这个工作流还没有步骤。');
    }

    function renderTargets() {
      switchButton.hidden = !rows.length;
      switchButton.textContent = creating ? '使用已有工作流' : '新建工作流';
      submit.textContent = creating ? '创建并添加 Skill' : '添加 Skill';
      submit.disabled = false;
      feedback.textContent = '';
      if (creating) {
        targets.innerHTML = field('新工作流名称',nameForSkill(skill),'name="newWorkflowName" required') +
          '<p>这个 Skill 会加入第一步。</p>';
        form.elements.newWorkflowName.focus();
        return;
      }
      targets.innerHTML = '<label class="wf-field"><span>工作流</span><select name="workflowId">' + rows.map(row =>
        '<option value="' + esc(row.id) + '">' + esc(row.name) + '</option>').join('') + '</select></label>' +
        '<label class="wf-field"><span>添加到哪一步</span><select name="stepId" required></select></label>';
      form.elements.workflowId.value = selectedId;
      fillSteps();
      form.elements.workflowId.focus();
    }

    switchButton.addEventListener('click', () => {
      creating = !creating;
      renderTargets();
    });
    form.addEventListener('change', event => {
      if (event.target.name !== 'workflowId') return;
      selectedId = event.target.value;
      fillSteps();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const values = new FormData(form);
      let name, step;
      if (creating) {
        name = values.get('newWorkflowName').trim();
        if (!name) { feedback.textContent = '请填写工作流名称。'; return; }
        if (!skillList().some(row => row.id === skillId)) { feedback.textContent = '当前目录找不到这个 Skill。'; return; }
        step = {...makeStep(), title:'使用 ' + skillTitle(skill), skillIds:[skillId]};
        const workflow = {id:makeId('wf_custom'), name, description:'', isPreset:false, stages:[step]};
        if (!save([...workflows(),workflow],true)) { feedback.textContent = '保存失败，请重试。'; return; }
      } else {
        const id = values.get('stepId');
        const workflow = workflows().find(row => row.id === selectedId);
        step = workflow?.stages.find(row => row.id === id);
        const error = attachToStep(selectedId,id,'skillIds',skillId);
        if (error) {
          fillSteps();
          feedback.textContent = {duplicate:'这一步已有该 Skill。',full:'这一步已添加三个 Skill。',missing:'这个步骤或 Skill 已不可用。',
            'save-failed':'保存失败，请重试。'}[error];
          return;
        }
        name = workflows().find(row=>row.id === selectedId)?.name;
      }
      state.dirty = true;
      if (state.host?.firstElementChild?.classList.contains('wf-workspace')) draw();
      dialog.close();
      integration.notify('已添加到「' + name + '」的「' + step.title + '」');
    });
    renderTargets();
    return true;
  }

  const icons = {
    back:'<path d="m15 18-6-6 6-6"/>',
    undo:'<path d="M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3"/>',
    layout:'<path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4M8 16v4"/>',
    chevron:'<path d="m6 9 6 6 6-6"/>',
    share:'<path d="M12 15V4m-4 4 4-4 4 4M5 14v6h14v-6"/>',
    copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    focus:'<path d="M9 4H4v5m11-5h5v5m0 6v5h-5m-6 0H4v-5"/><circle cx="12" cy="12" r="2"/>',
    swap:'<path d="M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4"/>',
    remove:'<path d="m6 6 12 12M18 6 6 18"/>',
    file:'<path d="M6 3h8l4 4v14H6zM9 12h6m-6 4h6"/>',
    media:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
    code:'<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
    cube:'<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
    spark:'<path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>',
    check:'<path d="m5 12 4 4L19 6"/>'
  };
  const icon = name => '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>';

  function toolButton(command, symbol, label, short, extra = '') {
    return '<button type="button" class="wf-tool-button'+(command === 'copy' ? ' wf-primary' : '')+'" data-wf-action="'+command+
      '" aria-label="'+esc(label)+'" '+extra+'>'+icon(symbol)+'<span class="wf-tool-label">'+esc(label)+'</span>'+
      (short ? '<span class="wf-tool-short" aria-hidden="true">'+esc(short)+'</span>' : '')+'</button>';
  }

  function toolbar(workflow) {
    const list = rows => rows.map(row=>'<button type="button" class="wf-choice" data-wf-action="choose" data-target="'+esc(row.id)+
      '"'+(row.id === workflow.id ? ' aria-current="true"' : '')+'><span><strong>'+esc(row.name)+'</strong>'+
      (row.isPreset ? '<small>'+esc(row.description)+'</small>' : '')+'</span><small>'+row.stages.length+' 步</small></button>').join('');
    return '<header class="wf-topbar" aria-label="工作流工具栏"><div class="wf-top-start">'+
      '<button type="button" class="wf-back" data-view="explore" aria-label="返回发现 Skill" title="返回发现 Skill">'+icon('back')+'</button>'+
      '<div class="wf-menu-anchor wf-current-anchor"><button type="button" data-wf-action="menu" data-target="personal" aria-expanded="false" aria-controls="wf-personal-menu" class="wf-current">'+
      '<span>'+esc(workflow.name)+'</span>'+icon('chevron')+'</button>'+
      (workflow.isPreset ? '<small class="wf-scope-badge">官方模板</small>' : '')+
      '<section class="wf-popover" id="wf-personal-menu" data-wf-menu="personal" aria-label="切换工作流" hidden><h2>我创建的工作流</h2>'+
      (workflows().length ? '<div class="wf-choices">'+list(workflows())+'</div>' : '<p>你还没有创建工作流。</p>')+
      '<div class="wf-menu-actions">'+(!workflow.isPreset ? action('重命名','edit',{kind:'secondary'}) : '')+
      action('复制一份','clone',{kind:'secondary'})+
      (!workflow.isPreset ? action('删除','delete',{kind:'danger'}) : '')+'</div>'+
      '<h2 class="wf-template-heading">官方预设模板</h2><div class="wf-choices">'+list(presets)+'</div></section></div>'+
      '<button type="button" class="wf-tool-button wf-create" data-wf-action="create" aria-label="新建工作流"><span aria-hidden="true">＋</span><span class="wf-new-text">新建</span></button></div>'+
      '<div class="wf-top-end">'+
      toolButton('undo','undo','撤销','', 'title="撤销（⌘ / Ctrl + Z）" aria-keyshortcuts="Meta+Z Control+Z"'+
        (historyByWorkflow.get(workflow.id)?.length ? '' : ' disabled'))+
      '<div class="wf-menu-anchor">'+toolButton('menu','share','导出 / 分享','', 'data-target="export" aria-expanded="false" aria-controls="wf-export-menu"')+
      '<section class="wf-popover" id="wf-export-menu" data-wf-menu="export" aria-label="导出或分享" hidden>'+
      action('导出组合 SKILL.md','markdown',{kind:'secondary'})+action('预览并分享','share',{kind:'secondary'})+
      action('导入工作流模板','import',{kind:'secondary'})+'</section></div>'+
      toolButton('copy','copy','复制整套指令给 AI','复制指令')+'</div></header>';
  }

  function categoryIcon(skill) {
    const category = skill?.categoryV2 || '';
    if (/短视频|音频|漫剧/.test(category)) return 'media';
    if (/游戏|3D/i.test(category)) return 'cube';
    if (/代码|开发/.test(category)) return 'code';
    if (/办公|知识|写作/.test(category)) return 'file';
    return 'spark';
  }

  function portButton(direction, title, finish = false) {
    const label = direction === 'out' ? '从「'+title+'」拉线' : '「'+title+'」的输入端口';
    return '<button type="button" class="wf-port" data-port="'+direction+'"' + (finish ? ' data-finish' : '') +
      ' aria-label="'+esc(label)+'" title="'+esc(label)+'"></button>';
  }

  function renderStage(stage, index, byId, starters) {
    const number = String(index + 1).padStart(2,'0');
    const stepAttrs = ' data-step="'+esc(stage.id)+'"';
    const cards = stage.skillIds.map(id=>{
      const skill = byId.get(id);
      const title = nodeTitle(stage, id, skill);
      const profile = skill && recipes.profile(stage,describeSkill(skill));
      const target = stepAttrs+' data-target="'+esc(id)+'"';
      const position = nodeOffset(stage,id);
      const offset = position.x || position.y ? ' data-positioned style="--wf-node-x:'+position.x+'px;--wf-node-y:'+position.y+'px"' : '';
      return '<div class="wf-node" data-wf-node="'+esc(id)+'" data-tone="'+categoryIcon(skill)+'"'+offset+'>'+
        portButton('in',title)+portButton('out',title)+
        '<button type="button" class="wf-node-open" data-wf-action="node" aria-expanded="false" aria-controls="wf-node-panel" '+target+'>'+
        '<span class="wf-node-heading" title="拖动卡片 · 单击打开属性"><span class="wf-node-icon">'+icon(categoryIcon(skill))+'</span><strong>'+esc(title)+'</strong><span class="wf-node-grip" aria-hidden="true"></span></span>'+
        (profile ? '<span class="wf-node-value"><b>给它</b>'+esc(profile.input || '待核实')+'</span>'+
          '<span class="wf-node-value"><b>产出</b>'+esc(profile.output || '待核实')+'</span>' :
          '<span class="wf-node-value">目录中找不到此 Skill</span>')+
        '<span class="wf-node-caption">'+number+' · '+(skill?.manual?'人工交接 · ':'')+esc(stage.title)+'</span></button>'+
        '<div class="wf-node-tools"><button class="wf-node-quick" type="button" data-wf-action="replace-skill" '+target+
        ' title="替换 Skill" aria-label="替换 '+esc(title)+'">'+icon('swap')+'</button>'+
        '<button class="wf-node-quick wf-node-remove" type="button" data-wf-action="remove-skill" '+target+
        ' title="删除节点" aria-label="删除 '+esc(title)+'">'+icon('remove')+'</button></div></div>';
    }).join('');
    const count = stage.skillIds.length;
    return '<section class="wf-stage'+(count > 1 ? ' wf-stage-parallel' : '')+'" data-wf-step="'+esc(stage.id)+'" data-wf-column>'+
      (count > 1 ? '<div class="wf-parallel-label">⚡ 并行执行</div>' : '')+
      (cards || '<div class="wf-placeholder"><i class="wf-port" data-port="in" aria-hidden="true"></i>'+
        '<i class="wf-port" data-port="out" aria-hidden="true"></i>'+
        action('＋ 选择一张 Skill 卡',stage.id ? 'pick-skill' : 'add-step',{extra:stepAttrs})+'</div>')+
      (starters ? '<div class="wf-starters" aria-label="从模板起步">'+presets.filter(template=>template.starter).map(template=>
        action(template.starter,'starter',{extra:'data-target="'+esc(template.id)+'"'})).join('')+'</div>' : '')+
      (count > 0 && count < 3 ? action('＋ 并行加一张','pick-skill',{extra:stepAttrs+' data-wf-branch-add'}) : '')+
      '</section>';
  }

  const auditStatus = {ok:'配置合理', warn:'有可优化项', error:'存在衔接冲突'};

  function reviewCandidate(workflow, byId, outputs) {
    if (!outputs.length) return null;
    const used = new Set(workflow.stages.flatMap(step=>step.skillIds));
    const groups = new Set([...used].map(id=>byId.get(id)).filter(Boolean).map(integration.overlapGroup).filter(Boolean));
    return [...byId.values()].filter(skill=>!used.has(skill.id)).map(skill=>({skill,profile:describeSkill(skill)}))
      .filter(({profile})=>profile.role === 'review' && !profile.estimated && profile.inputTags.some(tag=>outputs.includes(tag)))
      .map(({skill,profile})=>({skill,score:Number(!groups.has(profile.group))*4 +
        Number(profile.outputTags.some(tag=>outputs.includes(tag)))*2 + Number(integration.isPersonal(skill))}))
      .sort((a,b)=>b.score-a.score)[0]?.skill;
  }

  function outcomeFormats(outcome) {
    const output = outcome.output.join('、');
    const exact = [...new Set((output.match(/\b(?:PPTX|DOCX|XLSX|PDF|MP4|WebM|MP3|WAV|HTML|CSV|PNG|SVG|GLB|JSON)\b/gi) || [])
      .map(value=>value.toUpperCase()))];
    const labels = {PPTX:'可编辑 PPTX',MP4:'MP4 视频',HTML:'HTML 网页',MP3:'MP3 音频',WAV:'WAV 音频'};
    return exact.length ? exact.map(tag=>labels[tag] || tag) : outcome.outputTags.map(integration.tagLabel);
  }

  function renderOutcome(workflow,outcome) {
    const previous = state.lastOutcome;
    const signature = outcome?.signature || 'empty';
    const changed = state.highlightOutcome || (previous?.id === workflow.id && previous.signature !== signature);
    state.lastOutcome = {id:workflow.id,signature};
    state.highlightOutcome = false;
    const formats = outcome ? outcomeFormats(outcome) : [];
    let content = '<p>选好第一张卡后，这里会预览要准备的材料和交付成品。</p>';
    if (outcome) {
      const rows = outcome.rows.map(row=>'<li><span class="wf-effect-step" aria-hidden="true">'+
        String(row.firstStep).padStart(2,'0')+'</span><div><strong>'+esc(row.title)+(row.parallel ? ' · 并行' : '')+
        '</strong><p>'+esc(row.summary)+'</p></div></li>').join('');
      content = '<span class="wf-status wf-outcome-status" data-status="'+outcome.status+'"><i aria-hidden="true"></i>'+esc(outcome.message)+'</span>'+
        (workflow.goal ? '<p class="wf-goal"><b>我的目标</b> '+esc(workflow.goal)+'</p>' : '')+
        '<dl><div><dt>需要准备</dt><dd>'+esc(outcome.input.join('、') || '待确认材料')+'</dd></div>'+
        '<div><dt>预计主成品</dt><dd>'+esc(outcome.output.join('、') || '交付物待确认')+'</dd></div>'+
        (outcome.supplements.length ? '<div><dt>审校附件</dt><dd>'+esc(outcome.supplements.join('、'))+'</dd></div>' : '')+'</dl>'+
        (formats.length ? '<div class="wf-outcome-tags">'+formats.map(tag=>'<span>'+esc(tag)+'</span>').join('')+'</div>' : '')+
        (rows ? '<h4>接通后效果演变</h4><ol class="wf-effects" data-wf-effects>'+rows+'</ol>' : '')+
        '<p class="wf-outcome-note">'+esc(outcome.boundary)+'</p>';
    }
    return '<section class="wf-panel wf-outcome" data-wf-outcome tabindex="-1"'+(changed ? ' data-wf-outcome-updated' : '')+' aria-live="polite"><h3>'+
      icon('spark')+'接通后效果说明</h3>'+content+'</section>';
  }

  function issueAction(issue, review) {
    if (issue.type === 'review') {
      return review ? action('＋ 一键补入','review-add',{extra:'data-target="'+esc(review.id)+'" title="'+esc(skillTitle(review))+'"'}) :
        action('去选一张审校卡','pick-review');
    }
    if (issue.type==='unlinked' || issue.type==='no-finish') return action('一键自动连线','audit-connect');
    if (issue.type==='short') return action('添加下一步','add-step');
    const {stepIndex,skillId} = issue.location || issue.fix || {};
    const extra = 'data-step-index="'+stepIndex+'" data-target="'+esc(skillId || '')+'"';
    if (issue.type==='empty') return action('选择 Skill','audit-pick',{extra});
    if (issue.type==='missing') return action('替换 Skill','audit-pick',{extra});
    if (['bridge','required','dangling'].includes(issue.type)) return action('检查衔接','audit-focus',{extra});
    if (issue.type==='overlap') return action('查看重叠卡','audit-focus',{extra});
    if (issue.type==='estimated') return action('查看资料','inspect',{extra});
    const label = issue.type === 'duplicate' ? '去重' : '拆为串联';
    return action(label,'audit-'+issue.type,{extra});
  }

  function renderTerminal(workflow, byId, active) {
    const result = active && analyze(workflow,byId);
    const review = result?.reviewNeeded && reviewCandidate(workflow,byId,result.outputTags);
    return '<aside class="wf-terminal'+(active ? '' : ' wf-terminal-inactive')+'" data-wf-column aria-label="流程终点">'+
      '<section class="wf-panel" data-wf-audit tabindex="-1">'+
      (active ? portButton('in','汇总成品',true) : '<i class="wf-port" data-port="in" aria-hidden="true"></i>')+
      '<h3>'+icon('check')+'配置审核</h3>'+
      (active ? '<span class="wf-status" data-status="'+result.status+'"><span aria-hidden="true">'+
        ({ok:'✓',warn:'!',error:'×'})[result.status]+'</span>'+auditStatus[result.status]+'</span>'+
        (result.issues.length ? '<ul class="wf-issues" aria-label="审核建议" tabindex="0">'+result.issues.map(issue=>
          '<li data-level="'+issue.level+'" data-issue="'+issue.type+'">'+esc(issue.message)+issueAction(issue,review)+'</li>').join('')+'</ul>' :
          '<p>各步材料能接上，目前未发现重复或顺序问题。</p>') :
        '<p>选好第一张卡后自动开始体检。</p>')+
      '</section><span class="wf-terminal-link" aria-hidden="true"></span>'+renderOutcome(workflow,result?.outcome)+'</aside>';
  }

  function viewMarkup() {
    const workflow = current();
    const byId = new Map(skillList().map(skill=>[skill.id,skill]));
    const stages = workflow.stages.length ? workflow.stages : [{id:'',title:'新步骤',skillIds:[]}];
    const hasNodes = stages.some(stage=>stage.skillIds.length);
    return '<section class="wf-workspace" aria-label="工作流工坊">'+toolbar(workflow)+
      '<div class="wf-canvas-shell"><div class="wf-canvas" tabindex="0" role="region" aria-label="工作流节点画布，可横向滚动"><div class="wf-world">'+
      '<div class="wf-graph'+(hasNodes ? '' : ' wf-graph-inactive')+'"><svg class="wf-wires" aria-hidden="true"></svg><div class="wf-wire-controls"></div>'+
      stages.map((step,index)=>renderStage(step,index,byId,!hasNodes && index===0)).join('')+
      renderTerminal(workflow,byId,hasNodes)+'</div></div></div>'+
      '<div class="wf-zoom" aria-label="画布缩放">'+
      '<button type="button" data-wf-action="zoom-out" title="缩小" aria-label="缩小">−</button><output>100%</output>'+
      '<button type="button" data-wf-action="zoom-in" title="放大" aria-label="放大">＋</button>'+
      '<button type="button" class="wf-center" data-wf-action="center" title="居中定位" aria-label="居中定位">'+icon('focus')+'<span>居中定位</span></button>'+
      '<button type="button" class="wf-center" data-wf-action="auto-layout" title="一键整理" aria-label="一键整理">'+icon('layout')+'<span>一键整理</span></button></div>'+
      (hasNodes ? '<div class="wf-gesture-hint">拖标题摆放 · 拖圆点连线</div>'+
        '<nav class="wf-jump" aria-label="画布定位"><button type="button" data-wf-action="jump-start">起点</button>'+
        '<button type="button" data-wf-action="jump-audit">看问题</button><button type="button" data-wf-action="jump-outcome">看成品</button></nav>' : '')+
      '<div class="wf-link-tip" role="status" hidden>拖到另一张卡片的端口，或拖到空白处添加下一步。按 Esc 取消。</div>'+
      '<aside id="wf-node-panel" class="wf-drawer" aria-label="节点属性" aria-hidden="true" inert></aside></div>'+
      '<dialog class="wf-picker wf-canvas-picker" aria-labelledby="wf-picker-title"><div class="wf-picker-inner">'+
      '<header class="wf-picker-head"><h2 id="wf-picker-title"></h2>'+action('关闭','close-picker')+'</header>'+
      '<label class="wf-picker-search"><span class="wf-sr-only">搜索可添加的项目</span><input type="search" data-wf-picker-search></label>'+
      '<div data-wf-picker-filters class="wf-picker-filters" aria-label="Skill 范围">'+
      '<button type="button" data-wf-action="picker-scope" data-target="all" aria-pressed="true">全部本地</button>'+
      '<button type="button" data-wf-action="picker-scope" data-target="personal" aria-pressed="false"></button>'+
      (integration.github ? '<button type="button" data-wf-action="picker-scope" data-target="github" aria-pressed="false">GitHub 实时搜</button>' : '')+
      '<button type="button" data-wf-action="picker-review" aria-pressed="false" hidden>仅审校</button></div>'+
      '<label class="wf-field wf-picker-purpose"><span>按场景筛选</span><select data-wf-picker-purpose></select></label>'+
      '<div class="wf-picker-github" data-wf-picker-github hidden></div>'+
      '<ul class="wf-picker-results" data-wf-picker-results></ul>'+
      (integration.github ? '<details class="wf-picker-token" data-wf-picker-token hidden><summary>配置 GitHub Token <span data-wf-token-indicator></span></summary>'+
        '<form data-wf-token-form autocomplete="off"><p>可选。细粒度只读 Token 保存在此浏览器，只发送给 GitHub API。</p>'+
        '<div><input type="password" name="githubToken" aria-label="GitHub Token" maxlength="256" autocomplete="new-password" spellcheck="false">'+
        '<button type="submit" class="btn btn-secondary btn-xs">保存</button>'+action('清除','github-token-clear')+'</div>'+
        '<p role="status" data-wf-token-status></p></form></details>' : '')+'</div></dialog></section>';
  }

  function showNode(selection, focus = false) {
    const panel = state.host.querySelector('.wf-drawer');
    const previous = state.node;
    const workflow = current();
    const index = workflow.stages.findIndex(step=>step.id === selection?.stepId);
    const step = workflow.stages[index];
    state.node = step?.skillIds.includes(selection?.skillId) ? selection : null;
    for (const button of state.host.querySelectorAll('[data-wf-action="node"]')) {
      button.setAttribute('aria-expanded',String(button.dataset.step === state.node?.stepId && button.dataset.target === state.node?.skillId));
    }
    panel.inert = !state.node;
    panel.setAttribute('aria-hidden',String(!state.node));
    if (!state.node) {
      if (focus && previous) nodeButton(previous)?.focus({preventScroll:true});
      return;
    }
    const skill = skillList().find(row=>row.id === state.node.skillId);
    const title = nodeTitle(step,state.node.skillId,skill);
    const resources = step.resourceUrls.map(url=>'<li><a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(resourceTitle(url))+' ↗</a>'+
      action('移除','remove-resource',{extra:'data-target="'+esc(url)+'"'})+'</li>').join('');
    const previousStep = workflow.stages[index-1];
    const target = 'data-target="'+esc(state.node.skillId)+'"';
    const canMerge = step.skillIds.length === 1 && !attachmentStatus(previousStep,'skillIds',state.node.skillId);
    panel.innerHTML = '<header class="wf-drawer-head"><div><span>节点属性</span><h2>'+esc(title)+'</h2></div>'+
      action('关闭','close-node',{extra:'aria-label="关闭节点属性"'})+'</header>'+
      (workflow.isPreset ? '<p class="wf-drawer-hint">编辑后会保存为个人副本。</p>' : '')+
      '<form data-wf-node-form class="wf-drawer-form">'+
      field('节点标题',title,'name="nodeTitle" required')+
      field('阶段名称',step.title,'name="stageTitle" required')+
      (guide(step) ? '<p class="wf-guide">'+esc(guide(step))+'</p>' : '')+
      '<label class="wf-field"><span>这一步的补充要求</span><textarea name="stageNote" rows="4">'+esc(step.note)+'</textarea></label>'+
      '<button class="btn btn-secondary btn-xs" type="submit">保存修改</button></form>'+
      '<section class="wf-drawer-section"><h3>节点操作</h3><div class="wf-drawer-actions">'+
      action('更换 Skill','replace-skill',{extra:target,kind:'secondary'})+
      (skill && !skill.manual ? action('查看 Skill 原文信息','inspect',{extra:target,kind:'secondary'}) : '')+
      action('前移一步','up',{extra:index === 0 ? 'disabled' : '',kind:'secondary'})+
      action('后移一步','down',{extra:index + 1 === workflow.stages.length ? 'disabled' : '',kind:'secondary'})+
      (step.skillIds.length > 1 ? action('拆为串联','split-skill',{extra:target,kind:'secondary'}) :
        action('转为并行',canMerge ? 'merge-skill' : 'pick-skill',{extra:target,kind:'secondary'}))+
      (step.nodeOffsets && Object.hasOwn(step.nodeOffsets,state.node.skillId) ? action('恢复节点位置','reset-node-position',{extra:target,kind:'secondary'}) : '')+
      action('删除节点','remove-skill',{extra:target,kind:'danger'})+'</div></section>'+
      nodeConnections(workflow,state.node,new Map(skillList().map(row=>[row.id,row])))+
      '<section class="wf-drawer-section"><h3>参考网站</h3>'+
      (resources ? '<ul class="wf-drawer-links">'+resources+'</ul>' : '')+
      (step.resourceUrls.length < 1 ? action('＋ 添加参考网站','pick-resource',{kind:'secondary'}) : '')+'</section>';
    if (focus) panel.querySelector('[data-wf-action="close-node"]').focus({preventScroll:true});
  }

  function nodeButton(selection) {
    return [...state.host.querySelectorAll('[data-wf-action="node"]')].find(button=>
      button.dataset.step === selection.stepId && button.dataset.target === selection.skillId);
  }

  function render(host, focus) {
    if (state.host !== host) {
      state.host = host;
      host.addEventListener('click', onClick);
      host.addEventListener('submit', onSubmit);
      host.addEventListener('change', event => {
        if (event.target.hasAttribute('data-wf-picker-purpose')) pickerResults(host.querySelector('[data-wf-picker-search]').value);
      });
      document.addEventListener('keydown',event=>{
        if (event.defaultPrevented || !host.firstElementChild?.classList.contains('wf-workspace') ||
            document.querySelector('dialog[open]') || event.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])') ||
            !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'z') return;
        if (!historyByWorkflow.get(current().id)?.length) return;
        event.preventDefault();
        undoWorkflow(current());
      });
      host.addEventListener('input', event => {
        if (event.target.hasAttribute('data-wf-picker-search') && !event.isComposing) pickerResults(event.target.value);
      });
      host.addEventListener('compositionend',event=>{
        if (event.target.hasAttribute('data-wf-picker-search')) pickerResults(event.target.value);
      });
      host.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 &&
            event.target.hasAttribute('data-wf-picker-search') && state.picker?.scope === 'github') {
          event.preventDefault();
          searchPickerGithub();
          return;
        }
        if (event.key !== 'Escape' || host.querySelector('dialog[open]')) return;
        if (state.cardDrag) abortCardDrag();
        else if (state.link) cancelLink();
        else if (state.menu) setMenu('',true);
        else if (state.node) showNode(null,true);
        else return;
        event.stopPropagation();
      });
    }
    if (!focus && !state.dirty && host.firstElementChild?.classList.contains('wf-workspace')) return;
    draw(focus);
  }

  function canvas() {
    return state.host?.querySelector('.wf-canvas');
  }

  function draw(focus) {
    const host = state.host;
    if (!host) return;
    const previous = canvas();
    const previousGraph = previous?.querySelector('.wf-graph');
    const offset = previousGraph && previous.dataset.workflow === current().id ? {
      left:previous.scrollLeft,top:previous.scrollTop,graphX:previousGraph.offsetLeft,graphY:previousGraph.offsetTop
    } : null;
    state.canvasObserver?.disconnect();
    abortCardDrag();
    cancelLink();
    cancelAnimationFrame(state.canvasFrame);
    state.canvasFrame = 0;
    state.picker?.remote?.controller?.abort();
    state.picker = null;
    state.menu = '';
    state.dirty = false;
    host.innerHTML = viewMarkup();
    const view = canvas();
    view.dataset.workflow = current().id;
    const graph = view.querySelector('.wf-graph');
    state.zoom = offset ? state.zoom : initialScale(view,graph);
    setGeometry(view,graph);
    if (offset) view.scrollTo(offset.left+graph.offsetLeft-offset.graphX,offset.top+graph.offsetTop-offset.graphY);
    state.canvasObserver = new ResizeObserver(()=>{
      if (state.canvasFrame) return;
      state.canvasFrame = requestAnimationFrame(()=>{
        state.canvasFrame = 0;
        if (view.isConnected) setGeometry(view,graph);
      });
    });
    state.canvasObserver.observe(view);
    state.canvasObserver.observe(graph);
    bindPan(view);
    bindLinks(view);
    bindCardDrag(view,graph);
    showNode(state.node);
    if (focus) host.querySelector(focus)?.focus({preventScroll:true});
  }

  function initialScale(view, graph) {
    return view.clientWidth < 768 ? 1 : Math.max(.58, Math.min(1,view.clientWidth / graph.offsetWidth));
  }

  function setGeometry(view, graph) {
    const world = view.querySelector('.wf-world');
    const {offsetWidth:width,offsetHeight:height} = graph;
    const {clientWidth,clientHeight} = view;
    const scale = state.zoom;
    const centeredX = Math.max(0,(clientWidth-width*scale)/2);
    const centeredY = Math.max(0,(clientHeight-height*scale)/2);
    graph.style.transform = 'scale('+scale+')';
    const origin = graph.getBoundingClientRect();
    const bounds = {left:0,top:0,right:width,bottom:height};
    for (const node of graph.querySelectorAll('.wf-node[style]')) {
      const box = node.getBoundingClientRect();
      bounds.left = Math.min(bounds.left,(box.left-origin.left)/scale-20);
      bounds.top = Math.min(bounds.top,(box.top-origin.top)/scale-20);
      bounds.right = Math.max(bounds.right,(box.right-origin.left)/scale+20);
      bounds.bottom = Math.max(bounds.bottom,(box.bottom-origin.top)/scale+52);
    }
    const left = Math.max(centeredX,-bounds.left*scale), top = Math.max(centeredY,-bounds.top*scale);
    graph.style.left = left+'px';
    graph.style.top = top+'px';
    world.style.width = Math.max(clientWidth,Math.ceil(left+bounds.right*scale))+'px';
    world.style.height = Math.max(clientHeight,Math.ceil(top+bounds.bottom*scale))+'px';
    const zoom = state.host.querySelector('.wf-zoom');
    zoom.querySelector('output').textContent = Math.round(scale*100)+'%';
    zoom.querySelector('[data-wf-action="zoom-out"]').disabled = scale <= .45;
    zoom.querySelector('[data-wf-action="zoom-in"]').disabled = scale >= 1.4;
    drawWires(graph,width,height,scale);
  }

  function drawWires(graph, width, height, scale) {
    const origin = graph.getBoundingClientRect();
    const point = element => {
      const rect = element.getBoundingClientRect();
      return {x:(rect.left+rect.width/2-origin.left)/scale,y:(rect.top+rect.height/2-origin.top)/scale};
    };
    const svg = graph.querySelector('svg.wf-wires');
    svg.setAttribute('viewBox','0 0 '+width+' '+height);
    const columns = [...graph.querySelectorAll('[data-wf-column]')];
    const gaps = columns.slice(0,-1).map((column,index)=>{
      const out = [...column.querySelectorAll('[data-port="out"]')].map(point);
      const into = [...columns[index+1].querySelectorAll('[data-port="in"]')].map(point);
      return {out, into, step:column.dataset.wfStep, terminal:columns[index+1].classList.contains('wf-terminal')};
    });
    const paths = ({out,into})=>out.flatMap(from=>into.map(to=>{
      return wirePath(from,to);
    })).join('');
    const links = current().links;
    if (links) {
      const ports = new Map([...graph.querySelectorAll('button[data-port]')].map(port=>
        [JSON.stringify([port.dataset.port,endpointKey(portEndpoint(port))]),point(port)]));
      svg.innerHTML = links.map(link=>{
        const from = ports.get(JSON.stringify(['out',endpointKey(link.from)]));
        const to = ports.get(JSON.stringify(['in',endpointKey(link.to)]));
        return from && to ? wirePath(from,to) : '';
      }).join('');
    } else {
      const populated = columns.filter(column=>column.classList.contains('wf-terminal') || column.querySelector('.wf-node'));
      svg.innerHTML = graph.classList.contains('wf-graph-inactive') ? gaps.map(paths).join('') : populated.slice(0,-1).map((column,index)=>
        paths({out:[...column.querySelectorAll('[data-port="out"]')].map(point),into:[...populated[index+1].querySelectorAll('[data-port="in"]')].map(point)})).join('');
    }
    drawLinkPreview();
    const controls = graph.querySelector('.wf-wire-controls');
    if (graph.classList.contains('wf-graph-inactive')) return;
    if (controls.childElementCount !== gaps.length) {
      controls.innerHTML = gaps.map(gap=>action('＋',gap.terminal ? 'add-step' : 'insert-stage',{
        extra:'data-step="'+esc(gap.step)+'" aria-label="'+(gap.terminal ? '继续加下一步' : '在此插入一步')+
          '" title="'+(gap.terminal ? '继续加下一步' : '在此插入一步')+'"'
      })).join('');
    }
    const centerY = list=>list.reduce((sum,p)=>sum+p.y,0)/list.length;
    gaps.forEach((gap,index)=>{
      const button = controls.children[index];
      button.style.left = ((gap.out[0].x+gap.into[0].x)/2)+'px';
      button.style.top = ((centerY(gap.out)+centerY(gap.into))/2)+'px';
    });
  }

  function wirePath(from, to, className = '') {
    const bend = Math.max(14,Math.abs(to.x-from.x)*.53);
    return '<path '+(className ? 'class="'+className+'" ' : '')+'d="M '+from.x+' '+from.y+' C '+
      (from.x+bend)+' '+from.y+', '+(to.x-bend)+' '+to.y+', '+to.x+' '+to.y+'"/>';
  }

  function portEndpoint(port) {
    if (port.hasAttribute('data-finish')) return null;
    return {stageId:port.closest('[data-wf-step]').dataset.wfStep,skillId:port.closest('[data-wf-node]').dataset.wfNode};
  }

  function nodeConnections(workflow, selection, byId) {
    const links = workflow.links || automaticLinks(workflow.stages);
    const key = endpointKey({stageId:selection.stepId,skillId:selection.skillId});
    const items = links.filter(link=>endpointKey(link.from)===key || endpointKey(link.to)===key);
    if (!items.length) return '';
    return '<section class="wf-drawer-section"><h3>节点连线</h3><ul class="wf-node-links">'+items.map(link=>{
      const outbound = endpointKey(link.from)===key;
      const other = outbound ? link.to : link.from;
      const stage = other && workflow.stages.find(row=>row.id===other.stageId);
      const name = other && stage ? nodeTitle(stage,other.skillId,byId.get(other.skillId)) : '汇总成品';
      return '<li><span>'+esc((outbound?'连向 ':'接收自 ')+name)+'</span>'+
        action('断开','unlink',{extra:'data-target="'+esc(connectionKey(link))+'" aria-label="'+esc('断开与'+name+'的连接')+'"'})+'</li>';
    }).join('')+'</ul></section>';
  }

  function cancelLink() {
    const active = state.link;
    if (!active) return;
    state.link = null;
    cancelAnimationFrame(active.frame);
    active.port.removeAttribute('data-link-origin');
    active.target?.removeAttribute('data-link-target');
    active.view.classList.remove('is-linking');
    state.host?.querySelector('.wf-draft-wire')?.remove();
    const tip = state.host?.querySelector('.wf-link-tip');
    if (tip) tip.hidden = true;
  }

  function drawLinkPreview() {
    const active = state.link;
    if (!active || !active.port.isConnected) return;
    const svg = active.view.querySelector('.wf-wires');
    if (!svg) return;
    const origin = svg.getBoundingClientRect();
    const from = active.port.getBoundingClientRect();
    const target = active.target?.getBoundingClientRect();
    const at = (x,y)=>({x:(x-origin.left)/state.zoom,y:(y-origin.top)/state.zoom});
    svg.querySelector('.wf-draft-wire')?.remove();
    const fixed = at(from.left+from.width/2,from.top+from.height/2);
    const free = target ? at(target.left+target.width/2,target.top+target.height/2) : at(active.x,active.y);
    const [start,end] = active.direction === 'out' ? [fixed,free] : [free,fixed];
    svg.insertAdjacentHTML('beforeend',wirePath(start,end,'wf-draft-wire'));
  }

  function eligibleConnection(workflow, from, to) {
    const index = end=>workflow.stages.findIndex(row=>row.id===end.stageId && row.skillIds.includes(end.skillId));
    const start = index(from);
    const finish = to ? index(to) : workflow.stages.length;
    return start >= 0 && finish > start;
  }

  function linkTarget(active,x,y) {
    const element = document.elementFromPoint(x,y);
    if (!element || !active.view.contains(element)) return null;
    const direction = active.direction === 'out' ? 'in' : 'out';
    const selector = 'button[data-port="'+direction+'"]';
    return element.closest(selector) ||
      element.closest('[data-wf-node], [data-wf-audit]')?.querySelector(selector) || null;
  }

  function linkEndpoints(active, target) {
    const endpoint = portEndpoint(target);
    return active.direction === 'out' ? [active.endpoint,endpoint] : [endpoint,active.endpoint];
  }

  function trackLink(active, x, y) {
    active.x = x;
    active.y = y;
    active.target?.removeAttribute('data-link-target');
    const target = linkTarget(active,x,y);
    const eligible = target && eligibleConnection(current(),...linkEndpoints(active,target));
    active.target = eligible ? target : null;
    if (active.target) active.target.setAttribute('data-link-target','');
    drawLinkPreview();
  }

  function saveConnection(from, to) {
    const workflow = current();
    if (!eligibleConnection(workflow,from,to)) {
      integration.notify('请从上游连到后续阶段，或连到汇总成品。');
      return;
    }
    const links = workflow.links || automaticLinks(workflow.stages);
    const newLink = {from,to};
    if (links.some(link=>connectionKey(link)===connectionKey(newLink))) {
      integration.notify('这两个端口已连接');
      return;
    }
    if (commitCanvas(workflow,{...workflow,links:[...links,newLink]})) {
      draw('.wf-canvas');
      integration.notify(workflow.isPreset?'已保存为个人副本并连接':'已连接节点');
    }
  }

  function removeConnection(workflow, key) {
    const links = workflow.links || automaticLinks(workflow.stages);
    const remaining = links.filter(link=>connectionKey(link)!==key);
    if (remaining.length === links.length) return;
    if (commitCanvas(workflow,{...workflow,links:remaining})) {
      draw('[data-wf-action="close-node"]');
      integration.notify(workflow.isPreset?'已保存为个人副本并断开连接':'已断开连接');
    }
  }

  function bindLinks(view) {
    let dragClick = false;
    function begin(port,x,y) {
      cancelLink();
      const active = {view,port,endpoint:portEndpoint(port),direction:port.dataset.port,x,y,frame:0,moved:false};
      state.link = active;
      port.setAttribute('data-link-origin','');
      view.classList.add('is-linking');
      const tip = state.host.querySelector('.wf-link-tip');
      tip.textContent = active.direction === 'out' ?
        '连到下游端口，或拖到空白处添加下一步。按 Esc 取消。' :
        '拖到需要接收的上游输出端口。按 Esc 取消。';
      tip.hidden = false;
      trackLink(active,x,y);
      return active;
    }
    function moveFrame(active) {
      if (state.link !== active || !active.dragging) return;
      const rect = view.getBoundingClientRect();
      const edge = 42;
      const velocity = active.x < rect.left+edge ? -10 : active.x > rect.right-edge ? 10 : 0;
      if (velocity) {
        const prior = view.scrollLeft;
        view.scrollLeft += velocity;
        if (view.scrollLeft !== prior) trackLink(active,active.x,active.y);
      }
      active.frame = requestAnimationFrame(()=>moveFrame(active));
    }
    view.addEventListener('pointerdown',event=>{
      dragClick = false;
      const port = event.target.closest('button[data-port]');
      if (!port || !event.isPrimary || event.button !== 0 ||
          (state.link && state.link.direction!==port.dataset.port)) return;
      const active = begin(port,event.clientX,event.clientY);
      active.startX = event.clientX;
      active.startY = event.clientY;
      active.pointerId = event.pointerId;
      active.dragging = true;
      port.focus({preventScroll:true});
      port.setPointerCapture(event.pointerId);
      moveFrame(active);
    });
    view.addEventListener('pointermove',event=>{
      const active = state.link;
      if (!active || (active.dragging && active.pointerId !== event.pointerId)) return;
      if (active.dragging && Math.hypot(event.clientX-active.startX,event.clientY-active.startY)>5) active.moved = true;
      trackLink(active,event.clientX,event.clientY);
    });
    view.addEventListener('pointerup',event=>{
      const active = state.link;
      if (!active?.dragging || active.pointerId !== event.pointerId) return;
      active.dragging = false;
      cancelAnimationFrame(active.frame);
      if (!active.moved) return;
      dragClick = true;
      const target = linkTarget(active,event.clientX,event.clientY);
      const blank = document.elementFromPoint(event.clientX,event.clientY);
      cancelLink();
      if (target) {
        saveConnection(...linkEndpoints(active,target));
      } else if (active.direction === 'out' && blank && view.contains(blank) &&
          !blank.closest('button, a, .wf-node, .wf-terminal, .wf-parallel-label')) {
        openPicker('insert',active.endpoint.stageId,active.port,'',active.endpoint);
      }
    });
    view.addEventListener('pointercancel',cancelLink);
    view.addEventListener('scroll',()=>{
      if (state.link) trackLink(state.link,state.link.x,state.link.y);
    },{passive:true});
    view.addEventListener('click',event=>{
      if (dragClick) { dragClick = false; return; }
      const port = event.target.closest('button[data-port]');
      const active = state.link;
      if (port) {
        if (active?.port === port) return;
        if (active && active.direction !== port.dataset.port) {
          cancelLink();
          saveConnection(...linkEndpoints(active,port));
          return;
        }
        const box = port.getBoundingClientRect();
        begin(port,box.left+box.width/2,box.top+box.height/2);
      } else if (active && !event.target.closest('button, a, .wf-node, .wf-terminal')) {
        cancelLink();
      }
    });
  }

  function zoomBy(delta, center = false, centerSelection = true) {
    const view = canvas();
    const graph = view.querySelector('.wf-graph');
    const old = state.zoom;
    const anchorX = (view.scrollLeft+view.clientWidth/2-graph.offsetLeft)/old;
    const anchorY = (view.scrollTop+view.clientHeight/2-graph.offsetTop)/old;
    state.zoom = center ? initialScale(view,graph) : Math.min(1.4,Math.max(.45,Math.round((old+delta)*100)/100));
    setGeometry(view,graph);
    if (center) {
      const scrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
      const selected = centerSelection && state.node && nodeButton(state.node);
      if (selected && graph.offsetWidth*state.zoom > view.clientWidth) {
        const box = selected.getBoundingClientRect();
        const viewport = view.getBoundingClientRect();
        view.scrollTo({left:view.scrollLeft+box.left-viewport.left+box.width/2-view.clientWidth/2,
          top:view.scrollTop+box.top-viewport.top+box.height/2-view.clientHeight/2,behavior:scrollBehavior});
      } else {
        view.scrollTo({left:(view.scrollWidth-view.clientWidth)/2,top:(view.scrollHeight-view.clientHeight)/2,behavior:scrollBehavior});
      }
      return;
    }
    view.scrollTo(graph.offsetLeft+anchorX*state.zoom-view.clientWidth/2,graph.offsetTop+anchorY*state.zoom-view.clientHeight/2);
  }

  function bindPan(view) {
    let drag, dragged = false;
    view.addEventListener('pointerdown',event=>{
      dragged = false;
      if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('button, a, [data-wf-column] .wf-panel')) return;
      if (event.clientX >= view.getBoundingClientRect().left+view.clientWidth ||
          event.clientY >= view.getBoundingClientRect().top+view.clientHeight) return;
      drag = {x:event.clientX,y:event.clientY,left:view.scrollLeft,top:view.scrollTop};
      view.setPointerCapture(event.pointerId);
    });
    view.addEventListener('pointermove',event=>{
      if (!drag) return;
      const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
      if (!dragged && Math.abs(dx)+Math.abs(dy) < 5) return;
      dragged = true;
      view.classList.add('is-panning');
      view.scrollTo(drag.left-dx,drag.top-dy);
    });
    view.addEventListener('lostpointercapture',()=>{
      drag = null;
      view.classList.remove('is-panning');
    });
    view.addEventListener('click',event=>{
      if (!dragged && !state.link && !event.target.closest('button,a,.wf-panel')) showNode(null);
      dragged = false;
    });
    view.addEventListener('wheel',event=>{
      if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
          view.scrollHeight > view.clientHeight || view.scrollWidth <= view.clientWidth || event.target.closest('.wf-issues')) return;
      event.preventDefault();
      view.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    },{passive:false});
  }

  function paintNodeOffset(node, position) {
    node.style.setProperty('--wf-node-x',position.x+'px');
    node.style.setProperty('--wf-node-y',position.y+'px');
  }

  function abortCardDrag() {
    const drag = state.cardDrag;
    if (!drag) return;
    state.cardDrag = null;
    cancelAnimationFrame(drag.frame);
    drag.node.removeAttribute('data-dragging');
    if (drag.button.hasPointerCapture(drag.pointerId)) drag.button.releasePointerCapture(drag.pointerId);
    if (!drag.active) return;
    paintNodeOffset(drag.node,drag.original);
    drawWires(drag.graph,drag.graph.offsetWidth,drag.graph.offsetHeight,state.zoom);
  }

  function saveNodeOffset(stepId, skillId, position) {
    const workflow = current();
    const stages = workflow.stages.map(step=>step.id===stepId ?
      keepNodeSettings(step,step.nodeTitles,{...step.nodeOffsets,[skillId]:position}) : step);
    if (!commitCanvas(workflow,{...workflow,stages})) return false;
    draw();
    if (workflow.isPreset) integration.notify('已保存节点位置到个人副本');
    return true;
  }

  function bindCardDrag(view, graph) {
    let swallowClick = false;

    function paint(drag) {
      const graphBox = graph.getBoundingClientRect();
      const dx = drag.x-drag.startX-(graphBox.left-drag.graphX);
      const dy = drag.y-drag.startY-(graphBox.top-drag.graphY);
      drag.position = {x:limitOffset(drag.original.x+dx/state.zoom),y:limitOffset(drag.original.y+dy/state.zoom)};
      paintNodeOffset(drag.node,drag.position);
      drawWires(graph,graph.offsetWidth,graph.offsetHeight,state.zoom);
    }

    function tick(drag) {
      drag.frame = 0;
      if (state.cardDrag !== drag) return;
      const rect = view.getBoundingClientRect();
      const delta = (value,min,max)=>value<min+25 ? -9 : value>max-25 ? 9 : 0;
      const x = delta(drag.x,rect.left,rect.right), y = delta(drag.y,rect.top,rect.bottom);
      if (x || y) view.scrollBy(x,y);
      paint(drag);
      if (x || y) drag.frame = requestAnimationFrame(()=>tick(drag));
    }

    view.addEventListener('pointerdown',event=>{
      swallowClick = false;
      const button = event.target.closest('.wf-node-open');
      if (!button || state.link || !event.isPrimary || event.button !== 0) return;
      const {step:stepId,target:skillId} = button.dataset;
      const step = current().stages.find(row=>row.id===stepId);
      const box = graph.getBoundingClientRect();
      state.cardDrag = {button,node:button.closest('.wf-node'),graph,stepId,skillId,pointerId:event.pointerId,
        original:nodeOffset(step,skillId),startX:event.clientX,startY:event.clientY,graphX:box.left,graphY:box.top};
    });

    view.addEventListener('pointermove',event=>{
      const drag = state.cardDrag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)<6) return;
        drag.active = true;
        swallowClick = true;
        drag.button.setPointerCapture(event.pointerId);
        drag.node.setAttribute('data-dragging','');
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      if (!drag.frame) drag.frame = requestAnimationFrame(()=>tick(drag));
    });

    view.addEventListener('pointerup',event=>{
      const drag = state.cardDrag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.active) { state.cardDrag = null; return; }
      drag.x = event.clientX;
      drag.y = event.clientY;
      paint(drag);
      state.cardDrag = null;
      cancelAnimationFrame(drag.frame);
      drag.node.removeAttribute('data-dragging');
      if ((drag.position.x !== drag.original.x || drag.position.y !== drag.original.y) &&
          !saveNodeOffset(drag.stepId,drag.skillId,drag.position)) {
        paintNodeOffset(drag.node,drag.original);
        drawWires(graph,graph.offsetWidth,graph.offsetHeight,state.zoom);
      }
    });
    view.addEventListener('pointercancel',abortCardDrag);
    view.addEventListener('lostpointercapture',event=>{
      const drag = state.cardDrag;
      if (drag?.pointerId === event.pointerId && drag.button === event.target) abortCardDrag();
    });
    view.addEventListener('click',event=>{
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },true);
  }

  function setMenu(name, restoreFocus = false) {
    const previous = state.menu;
    state.menu = name;
    for (const panel of state.host.querySelectorAll('[data-wf-menu]')) panel.hidden = panel.dataset.wfMenu !== name;
    for (const button of state.host.querySelectorAll('[data-wf-action="menu"]')) {
      button.setAttribute('aria-expanded',String(button.dataset.target === name));
      if (restoreFocus && button.dataset.target === previous) button.focus({preventScroll:true});
    }
    if (name) state.host.querySelector('[data-wf-menu="'+name+'"] button')?.focus({preventScroll:true});
  }

  function editWorkflow(workflow, trigger) {
    const dialog = showWorkflowDialog('工作流名称','<form class="wf-dialog-form" data-wf-rename>'+
      field('工作流名称',workflow.name,'name="name" required')+field('适用场景',workflow.description,'name="description"')+
      '<label class="wf-field"><span>本次目标（默认不分享）</span><textarea name="goal">'+esc(workflow.goal)+'</textarea></label>'+
      '<div class="wf-dialog-actions"><button type="submit" class="btn btn-secondary btn-sm">保存名称</button></div></form>',trigger);
    dialog?.querySelector('form').addEventListener('submit',event=>{
      event.preventDefault();
      const data = new FormData(event.target);
      const name = data.get('name').trim();
      if (!name) return;
      if (updateWorkflow(workflow.id,row=>({...row,name,goal:data.get('goal').trim(),description:data.get('description').trim()}))) {
        dialog.close();
        draw('.wf-current');
      }
    });
  }

  function pickerSkills(picker, query, already, category, outputs) {
    const {skills, profiles, replaceId, personalIds, scope, reviewOnly} = picker;
    const key = searcher(query);
    // Rank within the selected library/category, so an exact match outside
    // this scope cannot suppress another useful result inside it.
    const available = skills.filter(row=>row.id !== replaceId && !already.has(row.id) &&
      (!category || row.categoryV2 === category) && (scope !== 'personal' || personalIds.has(row.id)) &&
      (!reviewOnly || profiles.get(row.id).role === 'review'));
    const ranked = key && globalThis.ScoutSearch?.rank(available, query);
    const order = new Map((ranked || []).map((row,index)=>[row.id,index]));
    const choices = [];
    for (const row of available) {
      const profile = profiles.get(row.id);
      const match = order.get(row.id);
      // Keep literal matches on workflow-only fields such as a file format.
      if (key && match === undefined && ![row.name,profile.title,profile.input,profile.output,skillPurpose(row)]
          .some(value=>searcher(value).includes(key))) continue;
      const compatible = outputs.length > 0 && profile.inputTags.some(tag=>outputs.includes(tag));
      choices.push({row,title:profile.title,hint:row.name,personal:personalIds.has(row.id),compatible,target:row.id,
        exact:!!key && (searcher(row.name)===key || searcher(profile.title)===key),
        rank:match ?? available.length, score:Number(compatible)*4 + Number(!profile.estimated)});
    }
    return choices.sort((a,b)=>Number(b.exact)-Number(a.exact) || a.rank-b.rank ||
      Number(b.personal)-Number(a.personal) || b.score-a.score);
  }

  function pickerResults(query = '') {
    const picker = state.picker;
    if (!picker) return;
    const {kind,stepId,replaceId,profiles} = picker;
    if (picker.scope === 'github') { renderPickerGithub(picker,query.trim()); return; }
    const stages = current().stages;
    const index = stages.findIndex(step=>step.id === stepId);
    const step = stages[index];
    const key = searcher(query);
    const resources = kind === 'resource';
    const attaching = kind === 'skill' || kind === 'replace';
    const already = new Set((resources ? step?.resourceUrls : attaching ? step?.skillIds : []) || []);
    const preceding = kind === 'append' ? stages.at(-1) : stages[kind === 'insert' ? index : index - 1];
    const links = current().links;
    const predecessors = picker.linkFrom ? [picker.linkFrom.skillId] :
      links && kind === 'append' ? links.filter(link=>!link.to).map(link=>link.from.skillId) :
      links && kind === 'replace' ? links.filter(link=>link.to?.stageId===stepId && link.to.skillId===replaceId).map(link=>link.from.skillId) :
      preceding?.skillIds || [];
    const outputs = predecessors.flatMap(id=>profiles.get(id)?.outputTags || []);
    const filter = state.host.querySelector('[data-wf-picker-purpose]').value;
    const source = resources
      ? resourceList().filter(row=>!already.has(allowedUrl(row.url)) && searcher([row.name,row.purpose,...(row.keywords || [])].join(' ')).includes(key))
          .map(row=>({row,title:row.name,hint:row.purpose,target:allowedUrl(row.url)}))
      : pickerSkills(picker,query,already,filter,outputs);
    const results = state.host.querySelector('[data-wf-picker-results]');
    const github = state.host.querySelector('[data-wf-picker-github]');
    results.setAttribute('aria-busy','false');
    if (!resources && !source.length && globalThis.ScoutSearch?.needsClarification(query)) {
      github.hidden = true;
      results.innerHTML = '<li class="wf-empty">先选个方向，或输入你希望得到的结果。</li>' +
        ['整理会议纪要','做可编辑 PPT','提取视频字幕','设计网页','游戏策划'].map(text=>
          '<li>'+action(text,'picker-query',{extra:'data-target="'+esc(text)+'"'})+'</li>').join('');
      return;
    }
    github.hidden = resources || !integration.github || !query.trim() || source.length >= 3;
    github.innerHTML = github.hidden ? '' : action('在 GitHub 实时搜索「'+shortQuery(query)+'」','github-open',{kind:'primary'});
    results.innerHTML = source.slice(0,24).map(({row,title,hint,personal,compatible,target})=>
      '<li><button type="button" class="wf-picker-row" data-wf-action="attach" data-target="' + esc(target) + '">' +
      '<span><strong>' + esc(title) + '</strong>' + (hint && hint!==title ? '<small>'+esc(hint)+'</small>' : '') +
      (personal || compatible ? '<span class="wf-picker-badges">'+
        (personal ? '<span class="wf-picker-owned">★ 我的 Skill 库</span>' : '')+
        (compatible ? '<span class="wf-picker-compatible">衔接匹配</span>' : '')+'</span>' : '')+'</span>' +
      (resources ? '' : integration.stars?.(row) || '') + '</button></li>'
    ).join('') || '<li class="wf-empty">'+(picker.scope==='personal' ? '我的 Skill 库里没有符合当前筛选的条目。' :
      picker.reviewOnly ? '没有匹配的审校 Skill，可取消「仅审校」查看更多。' : '没有匹配项')+'</li>';
  }

  const shortQuery = value => value.trim().length > 46 ? value.trim().slice(0,45)+'…' : value.trim();

  function setPickerScope(scope) {
    const picker = state.picker;
    if (picker.scope !== scope) picker.remote?.controller?.abort();
    picker.scope = scope;
    const dialog = state.host.querySelector('.wf-canvas-picker');
    for (const item of dialog.querySelectorAll('[data-wf-action="picker-scope"]')) {
      item.setAttribute('aria-pressed',String(item.dataset.target===scope));
    }
    dialog.querySelector('.wf-picker-purpose').hidden = scope === 'github';
    pickerResults(dialog.querySelector('[data-wf-picker-search]').value);
  }

  function renderPickerGithub(picker,query) {
    const {github} = integration;
    const toolbar = state.host.querySelector('[data-wf-picker-github]');
    const results = state.host.querySelector('[data-wf-picker-results]');
    toolbar.hidden = false;
    const remote = picker.remote?.query === query ? picker.remote : null;
    if (picker.remote?.controller && !remote) picker.remote.controller.abort();
    const web = allowedUrl(remote?.webUrl || github.webUrl(query));
    const fallback = web && new URL(web).origin === 'https://github.com' ?
      '<a class="btn btn-ghost btn-xs" target="_blank" rel="noopener noreferrer" href="'+esc(web)+'">在 GitHub 网页直接搜索该词 ↗</a>' : '';
    toolbar.innerHTML = '<div class="wf-picker-github-actions">'+
      '<button type="button" class="btn btn-primary btn-sm" data-wf-action="github-search" '+(!query || remote?.loading ? 'disabled' : '')+'>'+
      (remote?.loading ? '正在搜索…' : '搜索 GitHub')+'</button>'+(remote && !remote.loading ? fallback : '')+'</div>'+
      '<p role="status">'+esc(remote?.notice || (remote?.loading ? '正在查找仓库和 Skill 文件。' : '输入用途或 Skill 名称，按回车搜索。'))+'</p>';
    results.setAttribute('aria-busy',String(Boolean(remote?.loading)));
    if (remote?.loading && !remote.cards.length) {
      results.innerHTML = '<li class="wf-picker-skeleton" aria-hidden="true"></li>'.repeat(3);
      return;
    }
    const stage = current().stages.find(step=>step.id===picker.stepId);
    results.innerHTML = (remote?.cards || []).map(hit=>{
      const skill = github.resolve(hit,remote.sampledAt);
      if (!skill) return '';
      const attached = skill.id === picker.replaceId || (['skill','replace'].includes(picker.kind) && stage?.skillIds.includes(skill.id));
      const profile = describeSkill(skill);
      const candidate = hit.matchKind === 'repo' || hit.unverified;
      return '<li><button type="button" class="wf-picker-row wf-picker-remote-row" data-wf-action="attach-github" data-target="'+esc(hit.id)+'" '+
        (attached ? 'disabled' : '')+'><span><strong>'+esc(profile.title)+'</strong><small>'+esc(hit.repo || skill.name)+'</small>'+
        '<span class="wf-picker-io">给它 · '+esc(profile.input)+'<br>产出 · '+esc(profile.output || '待核实')+'</span>'+
        '<span class="wf-picker-badges"><span class="'+(candidate ? 'wf-picker-owned' : 'wf-picker-compatible')+'">'+
        (candidate ? '相关项目 · 待核实' : '精准 SKILL.md')+'</span>'+(attached ? '<span>这一步已有</span>' : '')+'</span></span>'+
        (integration.stars?.(skill) || '')+'</button></li>';
    }).join('') || (remote && !remote.loading ? '<li class="wf-empty">没有可显示的新结果。</li>' : '');
  }

  async function searchPickerGithub() {
    const picker = state.picker;
    if (picker?.scope !== 'github') return;
    const input = state.host.querySelector('[data-wf-picker-search]');
    const query = input.value.trim();
    if (!query || (picker.remote?.query === query && picker.remote.loading)) return;
    picker.remote?.controller?.abort();
    const prior = picker.remote?.query === query ? picker.remote : null;
    const controller = new AbortController();
    const remote = {query,controller,loading:true,cards:prior?.cards || [],sampledAt:prior?.sampledAt};
    picker.remote = remote;
    pickerResults(query);
    const {github} = integration;
    try {
      const result = await github.search(query,controller.signal);
      if (controller.signal.aborted) return;
      if (result.cards.length || !result.partial) {
        remote.cards = result.cards;
        remote.sampledAt = result.sampledAt || new Date().toISOString();
      }
      remote.webUrl = result.webUrl;
      remote.notice = result.retryAt ? github.errorText({message:result.warning || '部分 GitHub 请求受限。',retryAt:result.retryAt}) :
        result.partial ? '部分来源暂时无法核对，已显示可读取的结果。' :
        remote.cards.length ? '找到 ' + remote.cards.length + ' 项，选择后加入当前工作流。' : '没有找到匹配的项目，可以换个说法再试。';
    } catch (error) {
      if (controller.signal.aborted) return;
      remote.notice = github.errorText(error) + (remote.cards.length ? ' 已保留上次结果。' : '');
      remote.webUrl = error?.webUrl || github.webUrl(query);
    } finally {
      remote.loading = false;
      remote.controller = null;
      if (state.picker === picker && picker.scope === 'github' && picker.remote === remote && input.value.trim() === query) {
        pickerResults(query);
      }
    }
  }

  function updatePickerToken(message = '') {
    const dialog = state.host.querySelector('.wf-canvas-picker');
    if (!integration.github || !dialog) return;
    const configured = integration.github.tokenConfigured();
    dialog.querySelector('[data-wf-token-indicator]').textContent = configured ? '· 已配置' : '· 可选';
    dialog.querySelector('[data-wf-token-status]').textContent = message;
    dialog.querySelector('[data-wf-action="github-token-clear"]').disabled = !configured;
  }

  function openPicker(kind, stepId, button, replaceId = '', linkFrom = null, reviewOnly = false) {
    if (document.querySelector('dialog[open]')) return;
    cancelLink();
    const dialog = state.host.querySelector('.wf-canvas-picker');
    const resources = kind === 'resource';
    const skills = resources ? [] : skillList();
    const profiles = new Map(skills.map(skill=>[skill.id,describeSkill(skill)]));
    const personalIds = new Set(skills.filter(integration.isPersonal).map(skill=>skill.id));
    const picker = {kind,stepId,trigger:button,replaceId,skills,profiles,linkFrom,personalIds,scope:'all',reviewOnly};
    state.picker = picker;
    dialog.querySelector('h2').textContent = reviewOnly ? '选择审校 Skill' :
      {resource:'添加参考网站',skill:'给这一步添加 Skill',append:'添加串联步骤',insert:'插入串联步骤',replace:'替换 Skill'}[kind];
    const filters = dialog.querySelector('[data-wf-picker-filters]');
    filters.hidden = resources;
    const personal = filters.querySelector('[data-target="personal"]');
    personal.textContent = '我的 Skill 库（'+personalIds.size+'）';
    for (const item of filters.querySelectorAll('[data-wf-action="picker-scope"]')) {
      item.setAttribute('aria-pressed',String(item.dataset.target==='all'));
    }
    const token = dialog.querySelector('[data-wf-picker-token]');
    if (token) {
      token.hidden = resources;
      token.open = false;
      token.querySelector('input').value = '';
      updatePickerToken();
    }
    const review = filters.querySelector('[data-wf-action="picker-review"]');
    review.hidden = !reviewOnly;
    review.setAttribute('aria-pressed',String(reviewOnly));
    const select = dialog.querySelector('select');
    select.closest('label').hidden = resources;
    const categories = [...new Set(skills.map(skill=>skill.categoryV2).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    select.innerHTML = '<option value="">全部场景</option>' + categories.map(name=>'<option>'+esc(name)+'</option>').join('');
    const input = dialog.querySelector('input');
    input.placeholder = resources ? '搜索网站或用途' : '搜索中文名、英文名或用途';
    input.value = '';
    pickerResults();
    dialog.addEventListener('close', () => {
      if (state.picker === picker) {
        picker.remote?.controller?.abort();
        state.picker = null;
        button.focus({preventScroll:true});
      }
    }, {once:true});
    dialog.showModal();
    input.focus();
  }

  function repairConnections(workflow) {
    const stages = workflow.stages.filter(step=>step.skillIds.length);
    const links = [...(workflow.links || automaticLinks(stages))];
    const connected = new Set(links.flatMap(link=>[endpointKey(link.from),endpointKey(link.to)]));
    const final = links.some(link=>link.to===null);
    stages.forEach((step,index)=>{
      for (const node of stageEndpoints(step)) {
        if (connected.has(endpointKey(node))) continue;
        if (index>0) links.push(...stageEndpoints(stages[index-1]).map(from=>({from,to:node})));
        if (index<stages.length-1) links.push(...stageEndpoints(stages[index+1]).map(to=>({from:node,to})));
        else if (final) links.push({from:node,to:null});
      }
    });
    if (!final && stages.length) links.push(...stageEndpoints(stages.at(-1)).map(from=>({from,to:null})));
    const repaired = cleanLinks(links,workflow.stages);
    if (repaired.length===(workflow.links || []).length) return;
    if (!commitCanvas(workflow,{...workflow,links:repaired},null)) return;
    draw('[data-wf-audit]');
    integration.notify((workflow.isPreset ? '已复制到我的工作流，' : '')+'已补齐缺失连线');
  }

  function startFromTemplate(workflow, id) {
    const template = presets.find(row=>row.id===id);
    if (!template || workflow.isPreset || workflow.stages.some(step=>step.skillIds.length)) return;
    const empty = !workflow.stages.some(step=>step.note || step.resourceUrls.length || step.title!=='新步骤');
    const draft = cloneWorkflow(template,availableName(template.name+'（副本）'));
    if (!empty) {
      if (!save([...workflows(),draft],true)) return;
      open(draft.id);
    } else if (!commitCanvas(workflow,{...draft,id:workflow.id},null)) return;
    draw('.wf-current');
    integration.notify('已从「'+template.name+'」起步');
  }

  function appendReview(workflow,plan) {
    const links = workflow.links || automaticLinks(workflow.stages);
    const review = stageEndpoints(plan.stage)[0];
    const inputs = links.filter(link=>link.to === null).map(({from})=>({from,to:review}));
    return {...workflow,stages:plan.stages,links:[...links,...inputs,{from:review,to:null}]};
  }

  function applyAuditFix(workflow, command, target, stepIndex) {
    const byId = new Map(skillList().map(skill=>[skill.id,skill]));
    const result = analyze(workflow,byId);
    let stages, message, revised;
    if (command === 'review-add') {
      const review = result.reviewNeeded && reviewCandidate(workflow,byId,result.outputTags);
      if (review?.id !== target) return;
      const plan = planInsertion(workflow,review,undefined,'复核交付结果');
      stages = plan.stages;
      revised = appendReview(workflow,plan);
      message = '已补入「'+skillTitle(review)+'」';
    } else {
      const issue = result.issues.find(item=>'audit-'+item.type === command &&
        item.fix?.stepIndex === stepIndex && item.fix.skillId === target);
      if (!issue) return;
      if (issue.type === 'parallel') {
        const split = splitStage(workflow,stepIndex,target,byId.get(target));
        stages = split.stages;
        revised = withLinks(workflow,stages,links=>remapLinks(links,{stageId:workflow.stages[stepIndex].id,skillId:target},
          {stageId:split.stage.id,skillId:target}));
        message = '已将「'+skillTitle(byId.get(target))+'」拆为下一步';
      } else {
        stages = workflow.stages.flatMap((step,index)=>{
          if (index !== stepIndex) return [step];
          const skillIds = step.skillIds.filter(id=>id !== target);
          return skillIds.length || step.note || step.resourceUrls.length ? [keepNodeSettings({...step,skillIds})] : [];
        });
        message = '已移除后面重复的「'+skillTitle(byId.get(target))+'」';
      }
    }

    if (!commitCanvas(workflow,revised || withLinks(workflow,stages),null)) return;
    draw('[data-wf-audit]');
    integration.notify((workflow.isPreset ? '已复制到我的工作流，' : '')+message);
  }

  function commitCanvas(workflow, revised, selection = state.node) {
    revised = withLinks(revised,revised.stages);
    if (workflow.isPreset) {
      const draft = cloneWorkflow(revised,availableName(workflow.name+'（副本）'));
      if (!save([...workflows(),draft],true)) return false;
      const ids = new Map(revised.stages.map((step,index)=>[step.id,draft.stages[index].id]));
      const original = cloneWorkflow(workflow,draft.name,ids);
      rememberWorkflow({...original,id:draft.id});
      const index = revised.stages.findIndex(stage=>stage.id === selection?.stepId);
      if (canvas()) canvas().dataset.workflow = draft.id;
      open(draft.id);
      state.node = index < 0 ? null : {...selection,stepId:draft.stages[index].id};
    } else {
      if (!updateWorkflow(workflow.id,()=>revised)) return false;
      state.node = selection;
    }
    return true;
  }

  function onSubmit(event) {
    const token = event.target.closest('[data-wf-token-form]');
    if (token && integration.github) {
      event.preventDefault();
      const input = token.elements.githubToken;
      updatePickerToken(integration.github.configureToken(input.value));
      input.value = '';
      return;
    }
    const form = event.target.closest('[data-wf-node-form]');
    const selection = state.node;
    if (!form || !selection) return;
    event.preventDefault();
    const workflow = current();
    const data = new FormData(form);
    const stageTitle = data.get('stageTitle').trim(), title = data.get('nodeTitle').trim();
    if (!title || !stageTitle) {
      integration.notify('请填写节点标题和阶段名称');
      return;
    }
    const stage = workflow.stages.find(step=>step.id === selection.stepId);
    if (!stage?.skillIds.includes(selection.skillId)) return;
    const skill = skillList().find(row=>row.id === selection.skillId);
    const note = data.get('stageNote');
    if (stage.title === stageTitle && stage.note === note && nodeTitle(stage,selection.skillId,skill) === title) return;
    const edited = {...stage,title:stageTitle,note,nodeTitles:{...stage.nodeTitles,[selection.skillId]:title}};
    const stages = workflow.stages.map(row=>row.id === stage.id ? edited : row);
    if (!commitCanvas(workflow,{...workflow,stages},selection)) return;
    draw('[data-wf-action="close-node"]');
    integration.notify(workflow.isPreset ? '已保存为个人副本' : '已保存修改');
  }

  function acceptPicker(workflow, target, selectedSkill) {
    const picker = state.picker;
    if (!picker) return;
    const skill = selectedSkill || picker.skills.find(row=>row.id === target);
    const step = workflow.stages.find(row=>row.id === picker.stepId);
    let stages, revisedWorkflow, selection = state.node;
    if (picker.kind === 'insert' || picker.kind === 'append') {
      const plan = skill && planInsertion(workflow,skill,picker.kind === 'insert' ? picker.stepId : undefined);
      if (!plan) return;
      stages = plan.stages;
      revisedWorkflow = picker.kind === 'append' && !picker.linkFrom && describeSkill(skill).role==='review' ?
        appendReview(workflow,plan) : insertLinkedStage(workflow,stages,plan.stage,picker.kind === 'insert' ? picker.stepId : '',picker.linkFrom);
      if (picker.kind === 'append') selection = null;
    } else {
      if (!step) return;
      const key = picker.kind === 'resource' ? 'resourceUrls' : 'skillIds';
      if (picker.kind !== 'replace' && attachmentStatus(step,key,target)) return;
      if (key === 'skillIds' ? !skill : !resourceList().some(row=>allowedUrl(row.url) === target)) return;
      let revised = {...step,[key]:[...step[key],target]};
      if (skill && !step.skillIds.length && step.title === '新步骤') revised.title = skillTitle(skill) || skill.name;
      if (picker.kind === 'replace') {
        if (!step.skillIds.includes(picker.replaceId) || step.skillIds.includes(target)) return;
        revised.skillIds = step.skillIds.map(id=>id === picker.replaceId ? target : id);
        const oldTitle = customNodeTitle(step,picker.replaceId);
        const oldOffset = nodeOffset(step,picker.replaceId);
        revised = keepNodeSettings(revised,oldTitle ? {...step.nodeTitles,[target]:oldTitle} : step.nodeTitles,
          {...step.nodeOffsets,[target]:oldOffset});
        if (selection?.stepId === step.id && selection.skillId === picker.replaceId) selection = {stepId:step.id,skillId:target};
      }
      stages = workflow.stages.map(row=>row === step ? revised : row);
      if (picker.kind === 'replace') revisedWorkflow = withLinks(workflow,stages,links=>remapLinks(links,
        {stageId:step.id,skillId:picker.replaceId},{stageId:step.id,skillId:target}));
      else if (picker.kind === 'skill') revisedWorkflow = linkParallelCard(workflow,stages,step,target);
    }
    return commitCanvas(workflow,withStages(revisedWorkflow || workflow,stages,skill),selection);
  }

  function finishPicker(workflow, fromGithub = false) {
    state.picker?.remote?.controller?.abort();
    state.picker = null;
    state.host.querySelector('.wf-canvas-picker')?.close();
    if (fromGithub) state.highlightOutcome = true;
    draw(state.node ? '[data-wf-action="close-node"]' : '.wf-canvas');
    if (fromGithub) integration.notify(workflow.isPreset ? '已收入个人库并接入工作流副本' : '已收入个人库并接入工作流');
    else if (workflow.isPreset) integration.notify('已保存为个人副本');
  }

  function editStage(workflow, command, stepId, target) {
    const stages = [...workflow.stages];
    const index = stages.findIndex(step=>step.id === stepId);
    if (index < 0) return;
    const from = stages[index];
    const previous = stages[index-1];
    let selection = state.node;
    let next = stages, revised;
    if (command === 'up' || command === 'down') {
      const to = index+(command === 'up' ? -1 : 1);
      if (to < 0 || to >= stages.length) return;
      [stages[index],stages[to]] = [stages[to],stages[index]];
      if (workflow.links && cleanLinks(workflow.links,stages).length !== workflow.links.length) {
        integration.notify('这次移动会让连线反向。请先断开相关连线。');
        return;
      }
    } else if (command === 'split-skill') {
      const split = splitStage(workflow,index,target,skillList().find(row=>row.id === target));
      if (!split) return;
      next = split.stages;
      selection = {stepId:split.stage.id,skillId:target};
      revised = withLinks(workflow,next,links=>remapLinks(links,{stageId:from.id,skillId:target},{stageId:selection.stepId,skillId:target}));
    } else if (command === 'merge-skill') {
      if (!from.skillIds.includes(target) || attachmentStatus(previous,'skillIds',target)) return;
      const remaining = keepNodeSettings({...from,skillIds:from.skillIds.filter(id=>id !== target)});
      const custom = customNodeTitle(from,target);
      stages[index-1] = keepNodeSettings({...previous,skillIds:[...previous.skillIds,target]},
        custom ? {...previous.nodeTitles,[target]:custom} : previous.nodeTitles,
        {...previous.nodeOffsets,[target]:nodeOffset(from,target)});
      stages.splice(index,1,...(remaining.skillIds.length || from.note || from.resourceUrls.length ? [remaining] : []));
      selection = {stepId:previous.id,skillId:target};
      revised = withLinks(workflow,next,links=>remapLinks(links,{stageId:from.id,skillId:target},{stageId:selection.stepId,skillId:target}));
    } else if (command === 'remove-skill' || command === 'remove-resource') {
      const key = command === 'remove-skill' ? 'skillIds' : 'resourceUrls';
      if (!from[key].includes(target)) return;
      const remaining = keepNodeSettings({...from,[key]:from[key].filter(value=>value !== target)});
      const retain = command === 'remove-resource' || remaining.skillIds.length || from.note || from.resourceUrls.length || stages.length === 1;
      stages.splice(index,1,...(retain ? [remaining] : []));
      if (command === 'remove-skill') {
        selection = null;
        revised = withLinks(workflow,next,links=>bridgeDeletedNode(links,{stageId:stepId,skillId:target}));
      }
    } else return;
    if (!commitCanvas(workflow,revised || withLinks(workflow,next),selection)) return;
    draw(selection ? '[data-wf-action="close-node"]' : '.wf-canvas');
    if (workflow.isPreset) integration.notify('已保存为个人副本');
  }

  function onClick(event) {
    const button = event.target.closest('[data-wf-action]');
    if (!button || !state.host?.contains(button)) {
      if (state.menu && !event.target.closest('.wf-popover')) setMenu('');
      return;
    }
    const {wfAction:command,target} = button.dataset;
    const workflow = current();
    const stepId = button.dataset.step || state.node?.stepId || '';
    if (command === 'menu') {
      const name = state.menu === target ? '' : target;
      setMenu(name,!name);
      return;
    }
    if (state.menu && !event.target.closest('.wf-popover')) setMenu('');
    if (command.startsWith('jump-')) {
      const selector = {'jump-start':'[data-wf-action="node"]','jump-audit':'[data-wf-audit]','jump-outcome':'[data-wf-outcome]'}[command];
      const destination = state.host.querySelector(selector);
      destination?.scrollIntoView({block:'center',inline:'center'});
      destination?.focus({preventScroll:true});
      return;
    }
    if (command === 'choose' && open(target)) { draw('.wf-current'); return; }
    if (command === 'undo') { undoWorkflow(workflow); return; }
    if (command === 'auto-layout') { organizeCanvas(workflow); return; }
    if (command === 'audit-connect') { repairConnections(workflow); return; }
    if (command === 'starter') { startFromTemplate(workflow,target); return; }
    if (command === 'pick-review') { openPicker('append','',button,'',null,true); return; }
    if (command === 'picker-query' && state.picker) {
      const input = state.host.querySelector('[data-wf-picker-search]');
      input.value = target;
      pickerResults(target);
      input.focus();
      return;
    }
    if (command === 'picker-scope' && state.picker) {
      setPickerScope(target);
      return;
    }
    if (command === 'github-open' && state.picker) { setPickerScope('github'); searchPickerGithub(); return; }
    if (command === 'github-search') { searchPickerGithub(); return; }
    if (command === 'github-token-clear') { updatePickerToken(integration.github.configureToken(null)); return; }
    if (command === 'picker-review' && state.picker) {
      state.picker.reviewOnly = !state.picker.reviewOnly;
      button.setAttribute('aria-pressed',String(state.picker.reviewOnly));
      pickerResults(state.host.querySelector('[data-wf-picker-search]').value);
      return;
    }
    if (command === 'audit-pick' || command === 'audit-focus') {
      const stage = workflow.stages[Number(button.dataset.stepIndex)];
      if (!stage) return;
      if (command === 'audit-pick') openPicker(target ? 'replace' : 'skill',stage.id,button,target);
      else {
        const node = {stepId:stage.id,skillId:target};
        nodeButton(node)?.scrollIntoView({block:'nearest',inline:'center'});
        showNode(node,true);
      }
      return;
    }
    if (command === 'reset-node-position' && state.node) {
      saveNodeOffset(state.node.stepId,state.node.skillId,{x:0,y:0});
      return;
    }
    if (command === 'unlink') { removeConnection(workflow,target); return; }
    if (command === 'node') { showNode({stepId,skillId:target},true); return; }
    if (command === 'close-node') { showNode(null,true); return; }
    if (command === 'zoom-in' || command === 'zoom-out' || command === 'center') {
      zoomBy(command === 'zoom-out' ? -.1 : .1,command === 'center');
      return;
    }
    if (command === 'create' || command === 'clone') {
      const draft = command === 'clone' ? cloneWorkflow(workflow,availableName(workflow.name+'（副本）')) :
        {id:makeId('wf_custom'),name:availableName('未命名工作流',true),description:'',isPreset:false,stages:[makeStep()]};
      if (save([...workflows(),draft],true)) { open(draft.id); draw('.wf-current'); }
      return;
    }
    if (command === 'edit' && !workflow.isPreset) { editWorkflow(workflow,button); return; }
    if (command === 'delete' && !workflow.isPreset) {
      if (globalThis.confirm('删除这个工作流？其中的 Skill 仍可在个人库或目录里使用。') &&
          save(workflows().filter(row=>row.id !== workflow.id),true)) {
        historyByWorkflow.delete(workflow.id);
        open(workflows()[0]?.id || presets[0].id);
        draw('.wf-current');
      }
      return;
    }
    if (command === 'inspect') { integration.openSkill(target); return; }
    if (command === 'copy') { integration.copy(textSteps(workflow,false),'已复制整套工作流指令'); return; }
    if (command === 'markdown') { setMenu('',true); downloadMarkdown(markdownFor(workflow)); return; }
    if (command === 'share') { setMenu('',true); openSharePreview(workflow,state.host.querySelector('[data-target="export"]')); return; }
    if (command === 'import') { setMenu('',true); integration.openImport(); return; }
    if (['review-add','audit-duplicate','audit-parallel'].includes(command)) {
      applyAuditFix(workflow,command,target,Number(button.dataset.stepIndex));
      return;
    }
    if (command === 'close-picker') { button.closest('dialog').close(); return; }
    if (command === 'attach') { if (acceptPicker(workflow,target)) finishPicker(workflow); return; }
    if (command === 'attach-github' && state.picker?.scope === 'github') {
      const remote = state.picker.remote;
      const hit = remote?.cards.find(row=>row.id===target);
      if (hit && integration.github.attach(hit,remote.sampledAt,skill=>acceptPicker(workflow,skill.id,skill))) finishPicker(workflow,true);
      return;
    }
    const pickerKinds = {'add-step':'append','insert-stage':'insert','pick-skill':'skill','pick-resource':'resource','replace-skill':'replace'};
    if (Object.hasOwn(pickerKinds,command)) {
      openPicker(pickerKinds[command],stepId,button,target);
      return;
    }
    editStage(workflow,command,stepId,target);
  }

  globalThis.ScoutWorkshop = Object.freeze({
    init: options => { integration = options; },
    render, open, openSkillAttach, quickAddSkill, createFromGoal, count: () => presets.length + workflows().length, search, importTemplate, validateWorkflows,
    shareApp
  });
})();
