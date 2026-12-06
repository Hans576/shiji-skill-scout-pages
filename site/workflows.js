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
          !workflow.name.trim() || typeof workflow.description !== 'string' || !Array.isArray(workflow.steps)) {
        throw new TypeError('invalid workflow');
      }
      ids.add(workflow.id);
      const stepIds = new Set();
      const steps = workflow.steps.map(step => {
        if (!step || !validId(step.id) || stepIds.has(step.id) || typeof step.title !== 'string' ||
            !step.title.trim() || typeof (step.note ?? '') !== 'string') throw new TypeError('invalid workflow step');
        stepIds.add(step.id);
        const resourceUrls = uniqueStrings(step.resourceUrls ?? [], allowedUrl).map(allowedUrl);
        return { id:step.id, title:step.title.trim(), skillIds:uniqueStrings(step.skillIds ?? [], validId),
          resourceUrls:[...new Set(resourceUrls)], note:step.note ?? '' };
      });
      return { id:workflow.id, name:workflow.name.trim(), description:workflow.description.trim(), isPreset:false, steps };
    });
  }

  function workflows() {
    return integration?.getWorkflows() || [];
  }

  function current() {
    const rows = state.tab === 'preset' ? presets : workflows();
    return rows.find(row => row.id === state.selected) || rows[0];
  }

  function makeStep() {
    return { id:makeId('st'), title:'新步骤', skillIds:[], resourceUrls:[], note:'' };
  }

  function cloneWorkflow(source, name) {
    const steps = source.steps.map(step => ({
      id:makeId('st'), title:step.title, skillIds:[...step.skillIds],
      resourceUrls:[...step.resourceUrls], note:step.note || ''
    }));
    return { id:makeId('wf_custom'), name:name || source.name, description:source.description, isPreset:false, steps };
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
      ...workflow, steps:workflow.steps.map(step => step.id === stepId ? transform(step) : step)
    }));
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
    state.editing = '';
    state.dirty = true;
    return true;
  }

  function search(query) {
    const key = searcher(query);
    if (!key) return [];
    return [...presets, ...workflows()].filter(workflow => searcher([
      workflow.name, workflow.description, ...workflow.steps.flatMap(step => [step.title, step.note])
    ].join(' ')).includes(key)).map(workflow => ({
      id:workflow.id, title:workflow.name, subtitle:workflow.isPreset ? '官方预设' : '我创建的工作流'
    }));
  }

  function textSteps(workflow, markdown) {
    const byId = new Map(skillList().map(skill => [skill.id, skill]));
    const plain = value => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
    const label = value => markdown ? plain(value).replace(/[\\`*_{}\[\]()#+.!<>&|~]/g, '\\$&') : plain(value);
    let output = '# ' + label(workflow.name) + '\n\n';
    if (workflow.description) output += label(workflow.description) + '\n\n';
    output += '先确认我提供的材料和目标。按顺序完成步骤，把每一步的产物传给下一步。开始前请核对所需 Skill、工具和权限；缺少条件时说明需要什么。\n';
    workflow.steps.forEach((step, index) => {
      output += '\n## ' + String(index + 1).padStart(2, '0') + ' ' + label(step.title) + '\n';
      for (const id of step.skillIds) {
        const skill = byId.get(id);
        if (!skill) {
          output += '- 待补 Skill：' + label(id) + '\n';
          continue;
        }
        const purpose = skill.usageTip || skillPurpose(skill) || '先读原文，再按本步骤的要求使用。';
        output += '- ' + label(skillTitle(skill)) + (skill.name ? '（' + label(skill.name) + '）' : '') + '：' + label(purpose) + '\n';
        if (allowedUrl(skill.sourceUrl)) output += '  来源：' + allowedUrl(skill.sourceUrl) + '\n';
      }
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

  function share(workflow) {
    const items = new Map(skillList().map(row => [row.id,row]));
    let removed = 0;
    const steps = workflow.steps.map(step => ({
      ...step, skillIds:step.skillIds.filter(id => {
        const skill = items.get(id);
        const eligible = Boolean(skill && !skill._private && skill.trustTier !== 'private');
        if (!eligible) removed++;
        return eligible;
      })
    }));
    const filename = workflow.name.replace(/[\\/<>:"|?*]/g, '').slice(0,60) || '工作流';
    integration.download({ app:shareApp, version:1, workflow:{...workflow, steps, isPreset:false} }, filename + '-分享模板.json');
    integration.notify(removed ? '模板已导出，已略过 ' + removed + ' 个私人或缺失的 Skill' : '已导出分享模板');
  }

  function importTemplate(data) {
    if (data?.app !== shareApp || data.version !== 1 || !data.workflow) return false;
    let workflow;
    try {
      [workflow] = validateWorkflows([{...data.workflow, id:makeId('wf_custom'), isPreset:false}]);
    } catch {
      integration.notify('这个文件不是有效的工作流模板');
      return false;
    }
    if (!save([...workflows(),workflow], true)) return false;
    open(workflow.id);
    integration.notify('工作流已导入');
    return true;
  }

  function field(label, value, attributes, placeholder = '') {
    return '<label class="wf-field"><span>' + esc(label) + '</span><input type="text" value="' + esc(value) + '" ' + attributes +
      (placeholder ? ' placeholder="' + esc(placeholder) + '"' : '') + '></label>';
  }

  function action(text, command, {extra = '', kind = 'ghost'} = {}) {
    return '<button type="button" class="btn btn-' + kind + ' btn-xs" data-wf-action="' + command + '" ' + extra + '>' + esc(text) + '</button>';
  }

  function renderStep(workflow, step, index, byId) {
    const editable = !workflow.isPreset;
    const number = String(index + 1).padStart(2,'0');
    const skills = step.skillIds.map(id => {
      const skill = byId.get(id);
      return '<li class="wf-tool">' +
        (skill ? '<button type="button" class="wf-tool-name" data-wf-action="inspect" data-target="' + esc(id) + '">' + esc(skillTitle(skill)) + '</button>' +
          (integration.stars?.(skill) || '') : '<span class="wf-tool-name">未找到 · ' + esc(id) + '</span>') +
        (editable ? action('移除','remove-skill',{extra:'data-target="' + esc(id) + '" aria-label="移除 ' + esc(skill ? skillTitle(skill) : id) + '"'}) : '') + '</li>';
    }).join('');
    const resources = step.resourceUrls.map(url => {
      const safe = allowedUrl(url);
      if (!safe) return '';
      const name = resourceTitle(safe);
      return '<li class="wf-tool"><a class="wf-tool-name" target="_blank" rel="noopener noreferrer" href="' + esc(safe) + '">' + esc(name) + ' ↗</a>' +
        (editable ? action('移除','remove-resource',{extra:'data-target="' + esc(safe) + '" aria-label="移除 ' + esc(name) + '"'}) : '') + '</li>';
    }).join('');
    const stepActions = editable ? '<div class="wf-step-actions">' +
      action('↑ 上移','up',{extra:index === 0 ? 'disabled' : ''}) +
      action('↓ 下移','down',{extra:index + 1 === workflow.steps.length ? 'disabled' : ''}) +
      action('删除步骤','remove-step',{kind:'danger'}) + '</div>' : '';
    const skillControl = editable && step.skillIds.length < 2 ? action('＋ 添加 Skill','pick-skill',{kind:'secondary'}) : '';
    const resourceControl = editable && step.resourceUrls.length < 1 ? action('＋ 添加参考网站','pick-resource',{kind:'secondary'}) : '';
    return '<li class="wf-step" data-wf-step="' + esc(step.id) + '">' +
      '<span class="wf-step-number" aria-hidden="true">' + number + '</span><article class="wf-step-card">' +
      '<header class="wf-step-head">' + (editable ? field('步骤 ' + number + ' 名称',step.title,'data-wf-field="title" required') :
        '<h3>' + esc(step.title) + '</h3>') + stepActions + '</header>' +
      ((skills || skillControl) ? '<section class="wf-step-part" aria-label="Skill">' + (skills ? '<ul>' + skills + '</ul>' : '') + skillControl + '</section>' : '') +
      ((resources || resourceControl) ? '<section class="wf-step-part" aria-label="参考网站">' + (resources ? '<ul>' + resources + '</ul>' : '') + resourceControl + '</section>' : '') +
      (editable ? field('这一步的补充要求',step.note,'data-wf-field="note"','例如：横版 16:9，先给我看初稿') :
        (step.note ? '<p class="wf-step-note">' + esc(step.note) + '</p>' : '')) +
      '</article></li>';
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

  function viewMarkup() {
    const workflow = current();
    const rows = state.tab === 'preset' ? presets : workflows();
    const editable = Boolean(workflow && !workflow.isPreset);
    const editing = editable && state.editing === workflow.id;
    const byId = new Map(workflow ? skillList().map(skill => [skill.id, skill]) : []);
    return '<section class="wf-workspace" aria-label="工作流工坊">' +
      '<div class="wf-toolbar"><div class="seg-group" aria-label="工作流来源">' +
      action('官方预设模板','tab',{kind:state.tab === 'preset' ? 'primary' : 'secondary',extra:'data-target="preset" aria-pressed="' + (state.tab === 'preset') + '"'}) +
      action('我创建的工作流','tab',{kind:state.tab === 'custom' ? 'primary' : 'secondary',extra:'data-target="custom" aria-pressed="' + (state.tab === 'custom') + '"'}) +
      '</div>' + action('＋ 新建工作流','create',{kind:'primary'}) + '</div>' +
      (rows.length ? '<nav class="wf-choices" aria-label="选择工作流">' + rows.map(row =>
        '<button type="button" class="wf-choice" data-wf-action="choose" data-target="' + esc(row.id) + '" aria-pressed="' + (row.id === workflow.id) + '">' +
        '<strong>' + esc(row.name) + '</strong><span>' + row.steps.length + ' 步</span></button>'
      ).join('') + '</nav>' : '') +
      (workflow ? '<section class="wf-main"><header class="wf-header">' +
        (editing ? '<form class="wf-metadata-form" data-wf-form>' +
          field('工作流名称',workflow.name,'name="workflowName" required') +
          field('适用场景',workflow.description,'name="workflowDescription"','一句话说明适合什么任务') +
          '<div class="wf-header-actions"><button class="btn btn-primary btn-xs" type="submit">保存</button>' + action('取消','cancel-edit') + '</div></form>' :
          '<div class="wf-name-block"><h2>' + esc(workflow.name) + '</h2>' +
          (workflow.description ? '<p>' + esc(workflow.description) + '</p>' : '') +
          '<div class="wf-header-actions">' +
          (editable ? action('编辑名称与说明','edit',{kind:'secondary'}) + action('删除工作流','delete',{kind:'danger'}) :
            action('复制一份自己改','clone',{kind:'secondary'})) + '</div></div>') +
        '<div class="wf-header-actions wf-export-actions" aria-label="导出工作流">' +
        action('复制整套指令给 AI','copy',{kind:'primary'}) + action('导出组合 SKILL.md','markdown',{kind:'secondary'}) +
        action('导出分享模板','share',{kind:'secondary'}) + '</div></header>' +
        (workflow.steps.length ? '<ol class="wf-timeline">' + workflow.steps.map((step,index) => renderStep(workflow,step,index,byId)).join('') + '</ol>' :
          '<p class="wf-empty">还没有步骤，先添加一步。</p>') +
        (editable ? '<div class="wf-add-next">' + action('＋ 添加下一步','add-step',{kind:'secondary'}) + '</div>' : '') + '</section>' :
        '<div class="wf-empty">这里会显示你创建和导入的工作流。</div>') +
      renderLibrary() +
      '<dialog class="wf-picker" aria-labelledby="wf-picker-title"><div class="wf-picker-inner">' +
      '<header class="wf-picker-head"><h2 id="wf-picker-title"></h2>' + action('关闭','close-picker') + '</header>' +
      '<label class="wf-picker-search"><span class="wf-sr-only">搜索可添加的项目</span><input type="search" data-wf-picker-search></label>' +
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
    if (referenceOpen) host.querySelector('.wf-reference-library')?.setAttribute('open','');
    if (focus) host.querySelector(focus)?.focus({preventScroll:true});
  }

  function scopedSelector(stepId, child) {
    return '[data-wf-step="' + CSS.escape(stepId) + '"] ' + child;
  }

  function pickerResults(query = '') {
    if (!state.picker) return;
    const workflow = current();
    const step = workflow?.steps.find(row => row.id === state.picker.stepId);
    if (!step) return;
    const key = searcher(query);
    const resources = state.picker.kind === 'resource';
    const already = new Set(resources ? step.resourceUrls : step.skillIds);
    const source = resources
      ? resourceList().filter(row => !already.has(allowedUrl(row.url)) && searcher([row.name,row.purpose,...(row.keywords || [])].join(' ')).includes(key))
      : skillList().filter(row => !already.has(row.id) && searcher([row.name,skillTitle(row),skillPurpose(row)].join(' ')).includes(key));
    const results = state.host.querySelector('[data-wf-picker-results]');
    results.innerHTML = source.slice(0,24).map(row => {
      const title = resources ? row.name : skillTitle(row);
      const note = resources ? row.purpose : row.name;
      const target = resources ? allowedUrl(row.url) : row.id;
      return '<li><button type="button" class="wf-picker-row" data-wf-action="attach" data-target="' + esc(target) + '">' +
        '<span><strong>' + esc(title) + '</strong>' + (note && note !== title ? '<small>' + esc(note) + '</small>' : '') + '</span>' +
        (resources ? '' : integration.stars?.(row) || '') + '</button></li>';
    }).join('') || '<li class="wf-empty">没有匹配项</li>';
  }

  function openPicker(kind, stepId, button) {
    const dialog = state.host.querySelector('.wf-picker');
    state.picker = {kind,stepId,trigger:button};
    dialog.querySelector('h2').textContent = kind === 'resource' ? '添加参考网站' : '添加 Skill';
    const input = dialog.querySelector('input');
    input.placeholder = kind === 'resource' ? '搜索网站或用途' : '搜索中文名、英文名或用途';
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
    const key = input.dataset.wfField;
    if (!['title','note'].includes(key)) return;
    const workflow = current();
    const id = input.closest('[data-wf-step]')?.dataset.wfStep;
    const prior = workflow?.steps.find(step => step.id === id);
    if (workflow?.isPreset || !prior) return;
    const value = key === 'title' ? input.value.trim() : input.value;
    if ((key === 'title' && !value) || !updateStep(workflow.id,id,row => ({...row,[key]:value}))) {
      input.value = prior[key];
      if (!value && key === 'title') integration.notify('请填写步骤名称');
    } else {
      input.value = value;
    }
  }

  function onClick(event) {
    const button = event.target.closest('[data-wf-action]');
    if (!button || !state.host?.contains(button)) return;
    const {wfAction:command,target} = button.dataset;
    const workflow = current();
    const stepId = button.closest('[data-wf-step]')?.dataset.wfStep;
    if (command === 'tab') {
      state.tab = target;
      state.selected = '';
      state.editing = '';
      draw('[data-wf-action="tab"][aria-pressed="true"]');
      return;
    }
    if (command === 'choose' && open(target)) {
      draw('[data-wf-action="choose"][aria-pressed="true"]');
      return;
    }
    if (command === 'open-suite') { integration.openSuite?.(target); return; }
    if (command === 'create' || (command === 'clone' && workflow?.isPreset)) {
      const draft = command === 'clone' ? cloneWorkflow(workflow,workflow.name + '（副本）') :
        { id:makeId('wf_custom'), name:'我的新工作流', description:'', isPreset:false, steps:[makeStep()] };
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
    if (command === 'share') { share(workflow); return; }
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
    if (command === 'add-step') {
      const step = makeStep();
      if (updateWorkflow(workflow.id,row => ({...row,steps:[...row.steps,step]}))) draw(scopedSelector(step.id,'input'));
      return;
    }
    if (command === 'close-picker') { button.closest('dialog').close(); return; }
    if (['pick-skill','pick-resource'].includes(command)) {
      openPicker(command === 'pick-skill' ? 'skill' : 'resource',stepId,button);
      return;
    }
    if (command === 'attach') {
      const picker = state.picker;
      if (!picker) return;
      const step = workflow.steps.find(row => row.id === picker.stepId);
      if (!step) return;
      const resources = picker.kind === 'resource';
      const key = resources ? 'resourceUrls' : 'skillIds';
      const limit = resources ? 1 : 2;
      const eligible = resources ? resourceList().some(row => allowedUrl(row.url) === target) :
        skillList().some(row => row.id === target);
      if (eligible && step[key].length < limit && !step[key].includes(target) &&
          updateStep(workflow.id,step.id,row => ({...row,[key]:[...row[key],target]}))) {
        state.host.querySelector('.wf-picker').close();
        draw(scopedSelector(step.id,'input'));
      }
      return;
    }
    if (!stepId) return;
    if (command === 'remove-skill' || command === 'remove-resource') {
      const key = command === 'remove-skill' ? 'skillIds' : 'resourceUrls';
      if (updateStep(workflow.id,stepId,row => ({...row,[key]:row[key].filter(value => value !== target)}))) {
        draw(scopedSelector(stepId,'input'));
      }
      return;
    }
    if (command === 'remove-step') {
      const index = workflow.steps.findIndex(step => step.id === stepId);
      if (index < 0 || !globalThis.confirm('删除这一步？')) return;
      const adjacent = workflow.steps[index+1] || workflow.steps[index-1];
      if (updateWorkflow(workflow.id,row => ({...row,steps:row.steps.filter(step => step.id !== stepId)}))) {
        draw(adjacent ? scopedSelector(adjacent.id,'input') : '[data-wf-action="add-step"]');
      }
      return;
    }
    if (command === 'up' || command === 'down') {
      const steps = [...workflow.steps];
      const from = steps.findIndex(step => step.id === stepId);
      const to = from + (command === 'up' ? -1 : 1);
      if (from < 0 || to < 0 || to >= steps.length) return;
      [steps[from],steps[to]] = [steps[to],steps[from]];
      if (updateWorkflow(workflow.id,row => ({...row,steps}))) draw(scopedSelector(stepId,'input'));
    }
  }

  globalThis.ScoutWorkshop = Object.freeze({
    init: options => { integration = options; },
    render, open, count: () => presets.length + workflows().length, search, importTemplate, validateWorkflows,
    shareApp
  });
})();
