(() => {
  'use strict';

  const shareApp = 'skill-scout-workflow';
  const state = { tab: 'preset', selected: '', editing: '', picker: null, host: null, dirty: false };
  const presets = globalThis.ScoutWorkflowPresets || [];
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
        const first = {id:step.id,title:step.title.trim(),skillIds,resourceUrls:[...new Set(resourceUrls)],note:step.note ?? ''};
        if (!legacy || skillIds.length < 2) {
          if (skillIds.length > 3) throw new TypeError('a stage may contain up to three Skills');
          return [first];
        }
        return skillIds.map((id,index)=>{
          if (!index) return {...first,skillIds:[id]};
          let nextId = step.id.slice(0,270)+'_part'+index;
          while (reserved.has(nextId)) nextId += '_';
          reserved.add(nextId);
          return {id:nextId,title:first.title+'（续 '+index+'）',skillIds:[id],resourceUrls:[],note:''};
        });
      });
      return { id:workflow.id, name:workflow.name.trim(), description:(workflow.description || '').trim(), isPreset:false, stages };
    });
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

  function cloneWorkflow(source, name) {
    const stages = source.stages.map(step => ({
      id:makeId('st'), title:step.title, skillIds:[...step.skillIds],
      resourceUrls:[...step.resourceUrls], note:step.note || ''
    }));
    return { id:makeId('wf_custom'), name:name || source.name, description:source.description, isPreset:false, stages };
  }

  function save(data, countChanged = false) {
    if (integration.saveWorkflows(data) === false) return false;
    if (countChanged) integration.onCountChange?.();
    return true;
  }

  function updateWorkflow(id, transform) {
    let found = false;
    const next = workflows().map(workflow => {
      if (workflow.id !== id) return workflow;
      found = true;
      return transform(workflow);
    });
    return found && save(next);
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
    return updateWorkflow(workflowId,row=>withStages(row,row.stages.map(item=>
      item.id === stepId ? {...item,[key]:[...item[key],target]} : item),skill)) ? '' : 'save-failed';
  }

  function skillList() {
    return integration?.getSkills() || [];
  }

  function resourceList() {
    return (integration?.getResources() || []).filter(resource => allowedUrl(resource.url));
  }

  function skillTitle(skill) {
    return integration?.skillTitle?.(skill) || skill?.titleZh || skill?.name || '';
  }

  function skillPurpose(skill) {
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
    state.editing = '';
    state.dirty = true;
    return true;
  }

  function search(query) {
    const key = searcher(query);
    if (!key) return [];
    return [...presets, ...workflows()].filter(workflow => searcher([
      workflow.name, workflow.description, ...workflow.stages.flatMap(step => [step.title, step.note])
    ].join(' ')).includes(key)).map(workflow => ({
      id:workflow.id, title:workflow.name, subtitle:workflow.isPreset ? '官方预设' : '我创建的工作流'
    }));
  }

  function describeSkill(skill) {
    return {...integration.skillProfile(skill), id:skill.id, title:skillTitle(skill), group:integration.overlapGroup(skill)};
  }

  function analyze(workflow, byId) {
    return ScoutWorkflowAudit.analyze(workflow.stages, id => {
      const skill = byId.get(id);
      return skill && describeSkill(skill);
    }, integration.tagLabel);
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
    return plan && updateWorkflow(workflow.id,row=>withStages(row,plan.stages,skill)) ? plan.stage : null;
  }

  function splitStage(workflow, index, target, skill) {
    const from = workflow.stages[index];
    if (!from?.skillIds.includes(target) || from.skillIds.length < 2) return null;
    const split = {...makeStep(), title:skill ? skillTitle(skill) : from.title+'（续）', skillIds:[target]};
    const stages = [...workflow.stages];
    stages.splice(index,1,{...from,skillIds:from.skillIds.filter(id=>id !== target)},split);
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
    if (workflow.description) output += label(workflow.description) + '\n\n';
    const result = analyze(workflow,byId);
    output += '按阶段顺序执行。并行任务使用同一份上游材料，各自完成后再汇总。把适用的产物交给下一阶段，保留其他仍需使用的材料。缺少输入、工具或权限时先向我确认。\n';
    if (result.input.length) output += '\n我需要准备：' + label(result.input.join('、')) + '。\n';
    if (result.output.length) output += '最终交付：' + label(result.output.join('、')) + '。\n';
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
        const profile = describeSkill(skill);
        const prompt = integration.skillPrompt(skill);
        output += '- ' + (parallel ? '并行任务 '+String.fromCharCode(65+offset)+'：' : '') +
          label(skillTitle(skill)) + (skill.name ? '（' + label(skill.name) + '）' : '') + '\n';
        output += '  给它：' + label(profile.input) + '。产出：' + label(profile.output) + '。\n';
        if (prompt) output += '  参考用法（将示例材料换成本次输入）：' + label(prompt) + '\n';
        if (allowedUrl(skill.sourceUrl)) output += '  来源：' + allowedUrl(skill.sourceUrl) + '\n';
      }
      if (parallel) output += '- 汇总本步的并行产物，再继续。\n';
      for (const url of step.resourceUrls) {
        const safe = allowedUrl(url);
        if (safe) output += '- 参考：' + label(resourceTitle(safe)) + ' ' + safe + '\n';
      }
      if (step.note.trim()) output += '- 补充要求：' + label(step.note) + '\n';
    });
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
    const items = new Map(skillList().map(row => [row.id,row]));
    const omitted = [];
    const stages = workflow.stages.map((step,index) => ({
      id:step.id, title:step.title, note:step.note || '', resourceUrls:step.resourceUrls.map(allowedUrl).filter(Boolean),
      skillIds:step.skillIds.filter(id => {
        const skill = items.get(id);
        if (!skill || skill._private || skill.trustTier === 'private') {
          omitted.push({index, step:step.title, label:skill ? (skill.name || skillTitle(skill)) : id,
            reason:skill ? '私人 Skill' : '当前目录找不到'});
          return false;
        }
        return true;
      })
    }));
    return {omitted, workflow:{id:workflow.id, name:workflow.name, description:workflow.description, isPreset:false, stages}};
  }

  function share(preview, {notes, resources}) {
    const workflow = preview.workflow;
    const stages = workflow.stages.map(step => ({...step, note:notes ? step.note : '', resourceUrls:resources ? step.resourceUrls : []}));
    const filename = workflow.name.replace(/[\\/<>:"|?*]/g, '').slice(0,60) || '工作流';
    integration.download({ app:shareApp, version:2, workflow:{...workflow, stages} }, filename + '-分享模板.json');
    integration.notify(preview.omitted.length ? '模板已导出，已略过 ' + preview.omitted.length + ' 个私人或缺失的 Skill' : '已导出分享模板');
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
    const noteItems = [], resourceItems = [];
    preview.workflow.stages.forEach((step,index) => {
      const stepName = '第 ' + (index + 1) + ' 步 · ' + step.title;
      if (step.note.trim()) noteItems.push('<li><strong>' + esc(stepName) + '</strong><span>' + esc(step.note) + '</span></li>');
      for (const url of step.resourceUrls) {
        const safe = allowedUrl(url);
        if (safe) resourceItems.push('<li><strong>' + esc(stepName) + '</strong><span>' + esc(safe) + '</span></li>');
      }
    });
    const option = (name, label, items) => items.length ?
      '<div class="wf-share-option"><label><input type="checkbox" name="' + name + '"> ' + label + '（' + items.length + ' 项）</label>' +
      '<details><summary>查看内容</summary><ul class="wf-preview-list">' + items.join('') + '</ul></details></div>' : '';
    const omittedItems = preview.omitted.map(item => '<li><strong>第 ' + (item.index + 1) + ' 步 · ' + esc(item.step) + '</strong><span>' +
      esc(item.label) + ' · ' + esc(item.reason) + '</span></li>').join('');
    const dialog = showWorkflowDialog('确认分享内容','<form class="wf-dialog-form">' +
      '<div class="wf-share-name"><strong>' + esc(workflow.name) + '</strong>' +
      (workflow.description ? '<p>' + esc(workflow.description) + '</p>' : '') + '</div>' +
      '<p>模板包含工作流名称、说明、步骤标题和当前目录可用的公开 Skill。</p>' +
      '<details><summary>查看步骤标题</summary><ol class="wf-preview-list">' + workflow.stages.map(step => '<li>' + esc(step.title) + '</li>').join('') + '</ol></details>' +
      option('notes','包含我的补充要求',noteItems) + option('resources','包含参考链接',resourceItems) +
      (omittedItems ? '<div class="wf-share-omitted"><strong>以下 Skill 不会导出</strong><ul class="wf-preview-list">' + omittedItems + '</ul></div>' : '') +
      '<div class="wf-dialog-actions"><button class="btn btn-primary btn-sm" type="submit">导出分享模板</button></div></form>',trigger);
    dialog?.addEventListener('submit', event => {
      event.preventDefault();
      const selected = new FormData(event.target);
      share(preview,{notes:selected.has('notes'), resources:selected.has('resources')});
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

  function renderStep(workflow, step, index, byId) {
    const editable = !workflow.isPreset;
    const number = String(index + 1).padStart(2,'0');
    const previous = workflow.stages[index-1];
    const count = step.skillIds.length;
    const skills = step.skillIds.map((id,offset) => {
      const skill = byId.get(id);
      const profile = skill && describeSkill(skill);
      const target = 'data-target="' + esc(id) + '"';
      const tool = command => ({extra:target + ' aria-label="' + command + '：' + esc(profile?.title || id) + '"'});
      return '<li class="wf-node' + (skill ? '' : ' wf-tool-missing') + '" data-wf-node="' + esc(id) + '">' +
        '<header>' + (count > 1 ? '<span class="wf-node-order">' + String.fromCharCode(65+offset) + '</span>' : '') +
        (skill ? '<button type="button" class="wf-tool-name" data-wf-action="inspect" ' + target + '>' + esc(profile.title) + '</button>' :
          '<span class="wf-tool-name">缺少 Skill <code>' + esc(id) + '</code></span>') + '</header>' +
        (skill ? '<dl class="wf-node-io"><div><dt>给它</dt><dd>' + esc(profile.input) + '</dd></div>' +
          '<div><dt>产出</dt><dd>' + esc(profile.output) + '</dd></div></dl>' : '') +
        (editable ? '<div class="wf-node-actions">' + action('替换','replace-skill',tool('替换')) +
          (count > 1 ? action('拆成串联','split-skill',tool('拆成串联')) : '') +
          (previous && !attachmentStatus(previous,'skillIds',id) ?
            action('并到上一步','merge-skill',tool('并到上一步')) : '') +
          action('移除','remove-skill',tool('移除')) + '</div>' : '') + '</li>';
    }).join('');
    const nodes = skills ? '<div class="wf-branches">' +
      (count > 1 ? '<div class="wf-parallel-label">并行执行</div>' + fork(count,false) : '') +
      '<ul class="wf-nodes" data-count="' + count + '">' + skills + '</ul>' +
      (count > 1 ? fork(count,true) : '') + '</div>' : '';
    const resources = step.resourceUrls.map(url => {
      const safe = allowedUrl(url);
      if (!safe) return '';
      const name = resourceTitle(safe);
      return '<li class="wf-tool"><a class="wf-tool-name" target="_blank" rel="noopener noreferrer" href="' + esc(safe) + '">' + esc(name) + ' ↗</a>' +
        (editable ? action('移除','remove-resource',{extra:'data-target="' + esc(safe) + '" aria-label="移除 ' + esc(name) + '"'}) : '') + '</li>';
    }).join('');
    const stepActions = editable ? '<div class="wf-step-actions">' +
      action('↑ 上移','up',{extra:index === 0 ? 'disabled' : ''}) +
      action('↓ 下移','down',{extra:index + 1 === workflow.stages.length ? 'disabled' : ''}) +
      action('删除步骤','remove-step',{kind:'danger'}) + '</div>' : '';
    const skillControl = editable && count < 3 ? action(count ? '＋ 并行加一张' : '＋ 选择 Skill','pick-skill',{kind:'secondary'}) : '';
    const resourceControl = editable && step.resourceUrls.length < 1 ? action('＋ 添加参考网站','pick-resource',{kind:'secondary'}) : '';
    return '<li class="wf-step" data-wf-step="' + esc(step.id) + '">' +
      '<span class="wf-step-number" aria-label="第 ' + (index + 1) + ' 步">' + number + '</span><article class="wf-step-card">' +
      '<header class="wf-step-head">' + (editable ? field('步骤名称',step.title,'data-wf-field="title" required') :
        '<h3>' + esc(step.title) + '</h3>') + stepActions + '</header>' +
      nodes + (skillControl ? '<div class="wf-stage-controls">' + skillControl + '</div>' : '') +
      ((resources || resourceControl) ? '<section class="wf-step-part" aria-label="参考网站">' + (resources ? '<ul>' + resources + '</ul>' : '') + resourceControl + '</section>' : '') +
      (editable ? field('这一步的补充要求',step.note,'data-wf-field="note"','例如：横版 16:9，先给我看初稿') :
        (step.note ? '<p class="wf-step-note">' + esc(step.note) + '</p>' : '')) +
      '</article>' + (index < workflow.stages.length-1 ? connector(editable) : '') + '</li>';
  }

  function fork(count, reverse) {
    const paths = Array.from({length:count}, (_,index)=>{
      const lane = 300*(index+.5)/count;
      return '<path d="M150 0 V4 C150 16 '+lane+' 9 '+lane+' 22"/>';
    }).join('');
    return '<svg class="wf-fork' + (reverse ? ' wf-fork-join' : '') +
      '" viewBox="0 0 300 22" preserveAspectRatio="none" aria-hidden="true">' + paths + '</svg>';
  }

  function connector(editable) {
    return '<div class="wf-connector"><svg viewBox="0 0 28 42" aria-hidden="true"><path d="M14 0V39m-4-5 4 5 4-5"/></svg>' +
      (editable ? action('＋','insert-stage',{extra:'aria-label="在此插入一步" title="在此插入一步"'}) : '') + '</div>';
  }

  const auditStatus = {ok:'配置顺畅', warn:'有可优化项', error:'存在衔接问题'};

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

  function progressText(workflow, output) {
    const names = workflow.stages.filter(step=>step.skillIds.length).map(step=>step.title);
    if (!names.length) return '选好第一张 Skill 后，这里会列出你要准备的材料。';
    const sequence = names.length > 3 ? [names[0], '…', names.at(-1)] : names;
    return '按「'+sequence.join(' → ')+'」推进。' + (output.length ? '最后一步预计交付'+output.join('、')+'。' : '');
  }

  function issueAction(issue, review) {
    if (issue.type === 'review') {
      return review ? action('＋ 一键补入审校卡','review-add',{extra:'data-target="'+esc(review.id)+'" title="'+esc(skillTitle(review))+'"'}) :
        '<p>暂时没找到能直接接这份成品的审校 Skill。</p>';
    }
    if (!issue.fix) return '';
    const label = issue.type === 'duplicate' ? '去重' : '拆为串联';
    return action(label,'audit-'+issue.type,{extra:'data-target="'+esc(issue.fix.skillId)+'" data-step-index="'+issue.fix.stepIndex+'"'});
  }

  function renderSide(workflow, byId) {
    const result = analyze(workflow,byId);
    const hasSkills = workflow.stages.some(step=>step.skillIds.length);
    const review = result.reviewNeeded && reviewCandidate(workflow,byId,result.outputTags);
    return '<aside class="wf-side" aria-label="流程检查和交付预览"><section class="wf-panel" data-wf-audit tabindex="-1" aria-live="polite">' +
      '<h3>配置审核</h3><div class="wf-status" data-status="' + result.status + '">' +
      '<span aria-hidden="true">' + ({ok:'✓',warn:'!',error:'×'})[result.status] + '</span>' + auditStatus[result.status] + '</div>' +
      (result.issues.length ? '<ul class="wf-issues">' + result.issues.map(issue=>
        '<li data-level="' + issue.level + '" data-issue="' + issue.type + '">' + esc(issue.message) + issueAction(issue,review) + '</li>').join('') + '</ul>' :
        '<p>' + (hasSkills ? '各步的材料类型能接上，目前未发现重复或顺序问题。' : '添加 Skill 后会自动检查。') + '</p>') +
      '</section><section class="wf-panel wf-outcome" data-wf-outcome aria-live="polite"><h3>最终效果预期</h3>' +
      '<p class="wf-overview">' + result.count + ' 个阶段 · ' + result.parallel + ' 组并行 · ' + auditStatus[result.status] + '</p>' +
      '<dl class="wf-outcome-fields"><div><dt>你需要准备</dt><dd>' + esc(result.input.join('、') || '等待第一步选择 Skill') + '</dd></div>' +
      '<div><dt>跑完能拿到</dt><dd>' + esc(result.output.join('、') || '等待最后一步选择 Skill') + '</dd></div></dl>' +
      (result.outputTags.length ? '<div class="wf-outcome-tags">' + result.outputTags.map(tag=>'<span>'+esc(integration.tagLabel(tag))+'</span>').join('') + '</div>' : '') +
      '<p data-wf-progress>' + esc(progressText(workflow,result.output)) + '</p>' + action('复制整套指令给 AI','copy',{kind:'primary'}) +
      '</section></aside>';
  }

  function renderLibrary() {
    const suites = integration.getSuites?.() || [];
    const resources = resourceList();
    if (!suites.length && !resources.length) return '';
    return '<details class="wf-reference-library"><summary>参考网站与成套工具</summary><div>' +
      (resources.length ? '<h3>参考网站</h3><ul>' + resources.map(resource =>
        '<li><a href="' + esc(allowedUrl(resource.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(resource.name) + ' ↗</a>' +
        (resource.purpose ? '<p>' + esc(resource.purpose) + '</p>' : '') + '</li>'
      ).join('') + '</ul>' : '') +
      (suites.length ? '<h3>成套工具</h3><ul>' + suites.map(suite =>
        '<li>' + action(suite.name,'open-suite',{extra:'data-target="' + esc(suite.id) + '"'}) + '</li>'
      ).join('') + '</ul>' : '') + '</div></details>';
  }

  function workflowChoices(rows, label, selected) {
    return '<div class="wf-choice-group"><h3>' + esc(label) + '</h3>' + (rows.length ? rows.map(row =>
      '<button type="button" class="wf-choice" data-wf-action="choose" data-target="' + esc(row.id) + '" aria-pressed="' + (row.id === selected) + '">' +
      '<strong>' + esc(row.name) + '</strong><span>' + row.stages.length + ' 步</span></button>'
    ).join('') : '<p class="wf-choice-empty">暂无工作流</p>') + '</div>';
  }

  function viewMarkup() {
    const workflow = current();
    const editable = Boolean(workflow && !workflow.isPreset);
    const editing = editable && state.editing === workflow.id;
    const byId = new Map(workflow ? skillList().map(skill => [skill.id, skill]) : []);
    return '<section class="wf-workspace" aria-label="工作流工坊">' +
      '<nav class="wf-chooser" aria-label="选择工作流"><div class="wf-toolbar">' +
      action('＋ 新建工作流','create',{kind:'secondary'}) + '</div><div class="wf-choices">' +
      workflowChoices(workflows(),'我创建的工作流',workflow?.id) + workflowChoices(presets,'官方预设模板',workflow?.id) + '</div></nav>' +
      '<div class="wf-editor">' + (workflow ? '<div class="wf-board"><section class="wf-main"><header class="wf-header">' +
        (editing ? '<form class="wf-metadata-form" data-wf-form>' +
          field('工作流名称',workflow.name,'name="workflowName" required') +
          field('适用场景',workflow.description,'name="workflowDescription"','一句话说明适合什么任务') +
          '<div class="wf-header-actions"><button class="btn btn-secondary btn-xs" type="submit">保存</button>' + action('取消','cancel-edit') + '</div></form>' :
          '<div class="wf-name-block"><h2>' + esc(workflow.name) + '</h2>' +
          (workflow.description ? '<p>' + esc(workflow.description) + '</p>' : '') +
          '</div>') +
        '<div class="wf-header-actions wf-export-actions" aria-label="工作流操作">' +
        (editing ? '' : editable ? action('编辑名称与说明','edit',{kind:'secondary'}) + action('删除工作流','delete',{kind:'danger'}) :
          action('复制一份自己改','clone',{kind:'secondary'})) +
        action('导出组合 SKILL.md','markdown',{kind:'secondary'}) + action('预览并分享','share',{kind:'secondary'}) + '</div></header>' +
        (workflow.stages.length ? '<ol class="wf-timeline">' + workflow.stages.map((step,index) => renderStep(workflow,step,index,byId)).join('') + '</ol>' :
          '<p class="wf-empty">还没有步骤，先添加一步。</p>') +
        (editable ? '<div class="wf-add-next">' + action('＋ 添加下一步（串联）','add-step',{kind:'secondary'}) + '</div>' : '') + '</section>' +
        renderSide(workflow,byId) + '</div>' :
        '<div class="wf-empty">这里会显示你创建和导入的工作流。</div>') +
      renderLibrary() + '</div>' +
      '<dialog class="wf-picker" aria-labelledby="wf-picker-title"><div class="wf-picker-inner">' +
      '<header class="wf-picker-head"><h2 id="wf-picker-title"></h2>' + action('关闭','close-picker') + '</header>' +
      '<label class="wf-picker-search"><span class="wf-sr-only">搜索可添加的项目</span><input type="search" data-wf-picker-search></label>' +
      '<label class="wf-field wf-picker-purpose"><span>按场景筛选</span><select data-wf-picker-purpose></select></label>' +
      '<ul class="wf-picker-results" data-wf-picker-results></ul></div></dialog></section>';
  }

  function render(host, focus) {
    if (state.host !== host) {
      state.host = host;
      host.addEventListener('click', onClick);
      host.addEventListener('submit', onSubmit);
      host.addEventListener('change', onChange);
      host.addEventListener('input', event => {
        if (event.target.hasAttribute('data-wf-picker-search')) pickerResults(event.target.value);
      });
      host.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || !event.target.hasAttribute('data-wf-field')) return;
        event.preventDefault();
        event.target.blur();
      });
    }
    // An automatic radar refresh can redraw the surrounding view during editing.
    // Keep the active workbench DOM until its own actions request a redraw.
    if (!focus && !state.dirty && host.firstElementChild?.classList.contains('wf-workspace')) return;
    draw(focus);
  }

  function draw(focus) {
    const host = state.host;
    if (!host) return;
    const referenceOpen = host.querySelector('.wf-reference-library')?.open;
    state.picker = null;
    state.dirty = false;
    host.innerHTML = viewMarkup();
    state.railObserver?.disconnect();
    const rail = host.querySelector('.wf-side');
    if (rail && typeof ResizeObserver === 'function') {
      state.railObserver = new ResizeObserver(([entry])=>{
        rail.style.setProperty('--wf-rail-height',entry.target.offsetHeight+'px');
      });
      state.railObserver.observe(rail);
    }
    if (referenceOpen) host.querySelector('.wf-reference-library')?.setAttribute('open','');
    if (focus) host.querySelector(focus)?.focus({preventScroll:true});
  }

  function scopedSelector(stepId, child) {
    return '[data-wf-step="' + CSS.escape(stepId) + '"] ' + child;
  }

  function pickerResults(query = '') {
    const picker = state.picker;
    if (!picker) return;
    const {kind,stepId,replaceId,skills,profiles} = picker;
    const stages = current().stages;
    const index = stages.findIndex(step=>step.id === stepId);
    const step = stages[index];
    const key = searcher(query);
    const resources = kind === 'resource';
    const attaching = kind === 'skill' || kind === 'replace';
    const already = new Set((resources ? step?.resourceUrls : attaching ? step?.skillIds : []) || []);
    const preceding = kind === 'append' ? stages.at(-1) : stages[kind === 'insert' ? index : index - 1];
    const outputs = preceding?.skillIds.flatMap(id=>profiles.get(id)?.outputTags || []) || [];
    const filter = state.host.querySelector('[data-wf-picker-purpose]').value;
    const source = resources
      ? resourceList().filter(row=>!already.has(allowedUrl(row.url)) && searcher([row.name,row.purpose,...(row.keywords || [])].join(' ')).includes(key))
          .map(row=>({row,title:row.name,hints:[row.purpose],target:allowedUrl(row.url)}))
      : skills.filter(row=>row.id !== replaceId && !already.has(row.id) && (!filter || row.categoryV2 === filter))
          .map(row=>{
            const profile = profiles.get(row.id);
            const name = searcher(row.name);
            const title = searcher(profile.title);
            const matches = !key || [name,title,searcher(skillPurpose(row)),searcher(profile.input),searcher(profile.output)].some(value=>value.includes(key));
            const personal = integration.isPersonal(row);
            const compatible = outputs.length > 0 && profile.inputTags.some(tag=>outputs.includes(tag));
            const score = Number(name === key || title === key)*16 + Number(personal)*4 + Number(compatible)*3 + Number(!profile.estimated);
            return {row,title:profile.title,hints:[row.name,personal && '我的库',compatible && '能接上一步'],target:row.id,score,matches};
          }).filter(item=>item.matches).sort((a,b)=>b.score-a.score);
    const results = state.host.querySelector('[data-wf-picker-results]');
    results.innerHTML = source.slice(0,24).map(({row,title,hints,target})=>
      '<li><button type="button" class="wf-picker-row" data-wf-action="attach" data-target="' + esc(target) + '">' +
      '<span><strong>' + esc(title) + '</strong><small>' + esc(hints.filter(hint=>hint && hint !== title).join(' · ')) + '</small></span>' +
      (resources ? '' : integration.stars?.(row) || '') + '</button></li>'
    ).join('') || '<li class="wf-empty">没有匹配项</li>';
  }

  function openPicker(kind, stepId, button, replaceId = '') {
    if (document.querySelector('dialog[open]')) return;
    const dialog = state.host.querySelector('.wf-picker');
    const resources = kind === 'resource';
    const skills = resources ? [] : skillList();
    const profiles = new Map(skills.map(skill=>[skill.id,describeSkill(skill)]));
    state.picker = {kind,stepId,trigger:button,replaceId,skills,profiles};
    dialog.querySelector('h2').textContent = {resource:'添加参考网站',skill:'给这一步添加 Skill',append:'添加串联步骤',
      insert:'插入串联步骤',replace:'替换 Skill'}[kind];
    const select = dialog.querySelector('select');
    select.closest('label').hidden = resources;
    const categories = [...new Set(skills.map(skill=>skill.categoryV2).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    select.innerHTML = '<option value="">全部场景</option>' + categories.map(name=>'<option>'+esc(name)+'</option>').join('');
    const input = dialog.querySelector('input');
    input.placeholder = resources ? '搜索网站或用途' : '搜索中文名、英文名或用途';
    input.value = '';
    pickerResults();
    dialog.addEventListener('close', () => {
      if (state.picker?.trigger === button) {
        state.picker = null;
        button.focus({preventScroll:true});
      }
    }, {once:true});
    dialog.showModal();
    input.focus();
  }

  function onSubmit(event) {
    const form = event.target.closest('[data-wf-form]');
    const workflow = current();
    if (!form || !workflow || workflow.isPreset) return;
    event.preventDefault();
    const data = new FormData(form);
    const name = data.get('workflowName').trim();
    if (!name) {
      integration.notify('请填写工作流名称');
      return;
    }
    if (updateWorkflow(workflow.id, row => ({...row,name,description:data.get('workflowDescription').trim()}))) {
      state.editing = '';
      draw('[data-wf-action="edit"]');
    }
  }

  function onChange(event) {
    const input = event.target;
    if (input.hasAttribute('data-wf-picker-purpose')) {
      pickerResults(state.host.querySelector('[data-wf-picker-search]').value);
      return;
    }
    const key = input.dataset.wfField;
    if (!['title','note'].includes(key)) return;
    const workflow = current();
    const id = input.closest('[data-wf-step]')?.dataset.wfStep;
    const prior = workflow?.stages.find(step => step.id === id);
    if (workflow?.isPreset || !prior) return;
    const value = key === 'title' ? input.value.trim() : input.value;
    if ((key === 'title' && !value) || !updateStep(workflow.id,id,row => ({...row,[key]:value}))) {
      input.value = prior[key];
      if (!value && key === 'title') integration.notify('请填写步骤名称');
    } else {
      input.value = value;
      if (key === 'title') {
        const byId = new Map(skillList().map(skill=>[skill.id,skill]));
        const revised = current();
        state.host.querySelector('[data-wf-progress]').textContent = progressText(revised,analyze(revised,byId).output);
      }
    }
  }

  function applyAuditFix(workflow, command, target, stepIndex) {
    const byId = new Map(skillList().map(skill=>[skill.id,skill]));
    const result = analyze(workflow,byId);
    let stages, message;
    if (command === 'review-add') {
      const review = result.reviewNeeded && reviewCandidate(workflow,byId,result.outputTags);
      if (review?.id !== target) return;
      stages = planInsertion(workflow,review,undefined,'复核交付结果').stages;
      message = '已补入「'+skillTitle(review)+'」';
    } else {
      const issue = result.issues.find(item=>'audit-'+item.type === command &&
        item.fix?.stepIndex === stepIndex && item.fix.skillId === target);
      if (!issue) return;
      if (issue.type === 'parallel') {
        stages = splitStage(workflow,stepIndex,target,byId.get(target)).stages;
        message = '已将「'+skillTitle(byId.get(target))+'」拆为下一步';
      } else {
        stages = workflow.stages.flatMap((step,index)=>{
          if (index !== stepIndex) return [step];
          const skillIds = step.skillIds.filter(id=>id !== target);
          return skillIds.length || step.note || step.resourceUrls.length ? [{...step,skillIds}] : [];
        });
        message = '已移除后面重复的「'+skillTitle(byId.get(target))+'」';
      }
    }

    if (workflow.isPreset) {
      const draft = cloneWorkflow({...workflow,stages},availableName(workflow.name+'（副本）'));
      if (!save([...workflows(),draft],true)) return;
      open(draft.id);
      message = '已复制到我的工作流，'+message;
    } else if (!updateWorkflow(workflow.id,row=>({...row,stages}))) {
      return;
    }
    draw('[data-wf-audit]');
    integration.notify(message);
  }

  function onClick(event) {
    const button = event.target.closest('[data-wf-action]');
    if (!button || !state.host?.contains(button)) return;
    const {wfAction:command,target} = button.dataset;
    const workflow = current();
    const stepId = button.closest('[data-wf-step]')?.dataset.wfStep;
    if (command === 'choose' && open(target)) {
      draw('[data-wf-action="choose"][aria-pressed="true"]');
      return;
    }
    if (command === 'open-suite') { integration.openSuite?.(target); return; }
    if (command === 'create' || (command === 'clone' && workflow?.isPreset)) {
      const draft = command === 'clone' ? cloneWorkflow(workflow,availableName(workflow.name + '（副本）')) :
        { id:makeId('wf_custom'), name:availableName('未命名工作流',true), description:'', isPreset:false, stages:[makeStep()] };
      if (save([...workflows(),draft],true)) {
        open(draft.id);
        state.editing = draft.id;
        draw('[name="workflowName"]');
      }
      return;
    }
    if (command === 'inspect') { integration.openSkill(target); return; }
    if (!workflow) return;
    if (command === 'copy') { integration.copy(textSteps(workflow,false),'已复制整套工作流指令'); return; }
    if (command === 'markdown') { downloadMarkdown(markdownFor(workflow)); return; }
    if (command === 'share') { openSharePreview(workflow,button); return; }
    if (['review-add','audit-duplicate','audit-parallel'].includes(command)) {
      applyAuditFix(workflow,command,target,Number(button.dataset.stepIndex));
      return;
    }
    if (workflow.isPreset) return;

    if (command === 'edit' || command === 'cancel-edit') {
      state.editing = command === 'edit' ? workflow.id : '';
      draw(command === 'edit' ? '[name="workflowName"]' : '[data-wf-action="edit"]');
      return;
    }
    if (command === 'delete') {
      if (globalThis.confirm('删除这个工作流？其中的 Skill 仍可在个人库或目录里使用。') &&
          save(workflows().filter(row => row.id !== workflow.id),true)) {
        state.selected = '';
        state.editing = '';
        draw('[data-wf-action="create"]');
      }
      return;
    }
    const pickerKinds = {'add-step':'append','insert-stage':'insert','pick-skill':'skill','pick-resource':'resource','replace-skill':'replace'};
    if (Object.hasOwn(pickerKinds,command)) {
      openPicker(pickerKinds[command],stepId,button,target);
      return;
    }
    if (command === 'close-picker') { button.closest('dialog').close(); return; }
    if (command === 'attach') {
      const picker = state.picker;
      if (!picker) return;
      const skill = picker.skills.find(row=>row.id === target);
      let focusId = picker.stepId;
      if (picker.kind === 'insert' || picker.kind === 'append') {
        const stage = skill && insertSkill(workflow,skill,picker.kind === 'insert' ? picker.stepId : undefined);
        if (!stage) return;
        focusId = stage.id;
      } else if (picker.kind === 'replace') {
        if (!skill || !updateStep(workflow.id,picker.stepId,row=>({
          ...row,skillIds:row.skillIds.map(id=>id === picker.replaceId ? target : id)
        }))) return;
      } else {
        const key = picker.kind === 'resource' ? 'resourceUrls' : 'skillIds';
        if (attachToStep(workflow.id,picker.stepId,key,target)) return;
      }
      state.picker = null;
      state.host.querySelector('.wf-picker').close();
      draw(scopedSelector(focusId,'input'));
      return;
    }
    if (!stepId) return;
    if (command === 'split-skill' || command === 'merge-skill') {
      const stages = [...workflow.stages];
      const index = stages.findIndex(step=>step.id === stepId);
      if (command === 'split-skill') {
        const split = splitStage(workflow,index,target,skillList().find(row=>row.id === target));
        if (split && updateWorkflow(workflow.id,row=>({...row,stages:split.stages}))) draw(scopedSelector(split.stage.id,'input'));
        return;
      }
      const from = stages[index];
      const previous = stages[index-1];
      if (!from?.skillIds.includes(target) || attachmentStatus(previous,'skillIds',target)) return;
      const remaining = from.skillIds.filter(id=>id !== target);
      stages[index-1] = {...previous,skillIds:[...previous.skillIds,target]};
      stages.splice(index,1,...(remaining.length || from.note || from.resourceUrls.length ? [{...from,skillIds:remaining}] : []));
      if (updateWorkflow(workflow.id,row=>({...row,stages}))) draw(scopedSelector(previous.id,'input'));
      return;
    }
    if (command === 'remove-skill' || command === 'remove-resource') {
      const key = command === 'remove-skill' ? 'skillIds' : 'resourceUrls';
      if (updateStep(workflow.id,stepId,row => ({...row,[key]:row[key].filter(value => value !== target)}))) {
        draw(scopedSelector(stepId,'input'));
      }
      return;
    }
    if (command === 'remove-step') {
      const index = workflow.stages.findIndex(step => step.id === stepId);
      if (index < 0 || !globalThis.confirm('删除这一步？')) return;
      const adjacent = workflow.stages[index+1] || workflow.stages[index-1];
      if (updateWorkflow(workflow.id,row => ({...row,stages:row.stages.filter(step => step.id !== stepId)}))) {
        draw(adjacent ? scopedSelector(adjacent.id,'input') : '[data-wf-action="add-step"]');
      }
      return;
    }
    if (command === 'up' || command === 'down') {
      const stages = [...workflow.stages];
      const from = stages.findIndex(step => step.id === stepId);
      const to = from + (command === 'up' ? -1 : 1);
      if (from < 0 || to < 0 || to >= stages.length) return;
      [stages[from],stages[to]] = [stages[to],stages[from]];
      if (updateWorkflow(workflow.id,row => ({...row,stages}))) draw(scopedSelector(stepId,'input'));
    }
  }

  globalThis.ScoutWorkshop = Object.freeze({
    init: options => { integration = options; },
    render, open, openSkillAttach, quickAddSkill, count: () => presets.length + workflows().length, search, importTemplate, validateWorkflows,
    shareApp
  });
})();
