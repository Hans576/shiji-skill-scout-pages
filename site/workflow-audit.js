(() => {
  const generic = new Set(['text','doc','topic']);
  const overlap = (left, right) => left.some(tag=>right.includes(tag));
  const accepts = (outputs, inputs) => overlap(outputs, inputs) ||
    (outputs.length > 0 && inputs.length > 0 && inputs.every(tag=>generic.has(tag)));
  const unique = values => [...new Set(values.filter(Boolean))];
  const produces = card => ['generate','design','code'].includes(card.role);

  const provides = node => [...(node.card.outputTags || []), ...(node.card.provides || [])];
  const unmet = (card,sources) => (card.required || []).filter(tag=>!sources.some(node=>provides(node).includes(tag)));
  const prepared = nodes => nodes.flatMap(node=>node.card.prepare || []);

  // A review can revise the same deliverable (e.g. PPTX) or add a separate report.
  // Older serial workflows only connected the report to the finish. Keep its source.
  function deliveries(finishes) {
    const main = new Set(), attachments = new Set(), reviewed = new Set();
    for (const node of finishes) {
      const {card,sources} = node;
      const report = card.role === 'review' && sources.length &&
        (sources.some(source=>source.finish) || !sources.some(source=>overlap(source.card.outputTags || [],card.outputTags || [])));
      if (report) {
        attachments.add(node);
        for (const source of sources) {
          reviewed.add(source);
          main.add(source);
        }
      } else main.add(node);
    }
    return {main:[...main],attachments:[...attachments],reviewNeeded:needsFinalReview([...main].filter(node=>!reviewed.has(node)))};
  }

  function topologyFor(steps,links) {
    const key = (stageId,skillId)=>JSON.stringify([stageId,skillId]);
    const rows = steps.map((step,index)=>step.cards.map(card=>({
      key:key(step.id ?? index,card.id), index, card, sources:[], outgoing:false, finish:false
    })));
    const nodes = rows.flat();
    if (links) {
      const positions = new Map(nodes.map(node=>[node.key,node]));
      for (const link of links) {
        if (!link?.from) continue;
        const from = positions.get(key(link.from.stageId,link.from.skillId));
        if (!from) continue;
        if (link.to === null) {
          from.finish = from.outgoing = true;
          continue;
        }
        const to = link.to && positions.get(key(link.to.stageId,link.to.skillId));
        if (to && from.index < to.index && !to.sources.includes(from)) {
          to.sources.push(from);
          from.outgoing = true;
        }
      }
    } else {
      let previous = [];
      for (const row of rows) {
        if (!row.length) continue;
        for (const node of row) node.sources = previous;
        for (const node of previous) node.outgoing = true;
        previous = row;
      }
      for (const node of previous) node.finish = node.outgoing = true;
    }
    return {rows,nodes};
  }

  function compactSteps(steps) {
    if (steps.length <= 4) return steps;
    const middle = steps.slice(2,-1);
    const first = middle[0], last = middle.at(-1);
    return [steps[0],steps[1],{
      key:middle.map(step=>step.key).join('|'),
      title:'第 '+first.firstStep+'–'+last.lastStep+' 步接力',
      inputs:first.inputs, outputs:last.outputs,
      parallel:middle.some(step=>step.parallel), final:middle.some(step=>step.final),
      firstStep:first.firstStep, lastStep:last.lastStep,
      summary:middle.map(step=>step.title+' → '+(step.blocked ? step.summary : step.outputs.join('、') || '待确认')).join('；')
    },steps.at(-1)];
  }

  function needsFinalReview(finishes) {
    const queue = [...finishes], seen = new Set();
    while (queue.length) {
      const node = queue.pop();
      if (seen.has(node) || node.card.role === 'review') continue;
      if (produces(node.card)) return true;
      seen.add(node);
      queue.push(...node.sources);
    }
    return false;
  }

  function workflowOutcome(steps, topology, issues) {
    const {rows,nodes} = topology;
    const first = rows.find(row=>row.some(node=>!node.card.missing)) || [];
    const known = nodes.filter(node=>!node.card.missing);
    const roots = first.filter(node=>!node.card.missing);
    const wiredRoots = roots.filter(node=>node.outgoing);
    const entry = new Set(wiredRoots.length ? wiredRoots : roots);
    const reachable = new Set(), ready = new Set(), confirmed = new Set();
    for (const node of known) {
      const {card,sources} = node;
      if (entry.has(node) || sources.some(source=>reachable.has(source))) reachable.add(node);
      const upstream = unique(sources.flatMap(source=>source.card.outputTags || []));
      const unchecked = card.unverified || sources.some(source=>source.card.unverified);
      if (!unmet(card,sources).length && (entry.has(node) || (sources.length && sources.every(source=>ready.has(source)) &&
          (unchecked || !upstream.length || accepts(upstream,card.inputTags || []))))) {
        ready.add(node);
        if (!card.unverified && sources.every(source=>confirmed.has(source))) confirmed.add(node);
      }
    }

    const finishes = known.filter(node=>node.finish && confirmed.has(node));
    const {main,attachments,reviewNeeded} = deliveries(finishes);
    const input = unique([...entry].filter(node=>!node.card.unverified).map(node=>node.card.input).concat(prepared(known)));
    const output = unique(main.map(node=>node.card.output));
    const supplements = unique(attachments.map(node=>node.card.output));
    const outputTags = unique(main.flatMap(node=>node.card.outputTags || []));
    const effects = rows.flatMap((row,index)=>{
      const connected = row.filter(node=>reachable.has(node));
      if (!connected.length) return [];
      const active = connected.filter(node=>ready.has(node));
      const blocked = connected.filter(node=>!ready.has(node));
      const cards = connected.map(node=>node.card);
      const inputs = unique(active.flatMap(node=>entry.has(node) ? (node.card.unverified ? [] : [node.card.input]) :
        node.sources.filter(source=>!source.card.unverified).map(source=>source.card.output)));
      const outputs = unique(active.filter(node=>!node.card.unverified).map(node=>node.card.output));
      const candidate = active.some(node=>!confirmed.has(node));
      const parallel = connected.length > 1;
      const final = connected.some(node=>node.finish);
      const title = steps[index].title || cards.map(card=>card.title).join('、');
      const waiting = blocked.map(({card,sources})=>{
        const supplied = unique(sources.filter(source=>confirmed.has(source)).map(source=>source.card.output));
        const required = card.unverified ? '先核实需要的材料' : '需要「'+(card.input || '待确认的材料')+'」';
        return card.title+'还没接顺，'+required+
          (supplied.length ? '，上游目前能提供「'+supplied.join('、')+'」' : '，请先接通上游');
      });
      const progress = active.length ? (inputs.length ? '把「'+inputs.join('、')+'」' : '')+
        (active.length>1 ? '并行处理' : '处理')+
        (outputs.length ? '，'+(candidate?'预计得到':'得到')+'「'+outputs.join('、')+'」' :
          '，实际产出待确认')+(candidate ? '（含待核实项目）' : '') : '';
      return [{
        key:connected.map(node=>node.key).join('|'), title, inputs, outputs, parallel, final,
        ready:active.length > 0, readyParallel:active.length > 1, blocked:waiting.length > 0,
        firstStep:index+1, lastStep:index+1, summary:[progress,...waiting].filter(Boolean).join('；')
      }];
    });
    const readySteps = effects.filter(step=>step.ready);
    const count = readySteps.length;
    const parallel = readySteps.filter(step=>step.readyParallel).length;
    const lastConfirmed = rows.findLast(row=>row.some(node=>confirmed.has(node))) || [];
    const lastOutput = unique(lastConfirmed.filter(node=>confirmed.has(node)).map(node=>node.card.output));
    const statusCount = '共 '+count+' 个阶段'+(parallel ? '（含 '+parallel+' 组并行）' : '');
    const bridge = issues.find(issue=>['required','bridge'].includes(issue.type) && issue.level === 'error');
    const uncertainBridge = issues.find(issue=>issue.type === 'bridge' && issue.level === 'warn');
    const missing = issues.find(issue=>issue.type === 'missing');
    const emptyStep = issues.find(issue=>issue.type === 'empty');
    const disconnected = known.find(node=>!reachable.has(node));
    const unready = known.find(node=>!ready.has(node));
    const provisional = known.some(node=>ready.has(node) && node.card.estimated);
    const parallelIssue = issues.find(issue=>issue.type === 'parallel');
    const advanced = output.length ? '预计交付「'+output.join('、')+'」' :
      lastOutput.length ? '目前能走到「'+lastOutput.join('、')+'」' : '当前还没有可交付的成品';
    let status = 'ok', message = '链路已接通 · '+statusCount+' · 需备齐材料';
    let boundary = advanced+'，执行前请确认材料、工具和权限。';
    if (!nodes.length) {
      status = 'empty';
      message = '还没接通 · 先选一张 Skill 卡';
      boundary = '连上步骤后，这里会预览要准备的材料和最终成品。';
    } else if (bridge || missing) {
      status = 'error';
      const {stepIndex,skillId} = (bridge || missing).location;
      const upstream = rows[stepIndex].find(node=>node.card.id === skillId)?.sources.at(-1);
      message = bridge && upstream ? '存在断层 · 第 '+(upstream.index+1)+' 步与第 '+(stepIndex+1)+' 步衔接不畅' :
        '存在断层 · 第 '+(stepIndex+1)+' 步需要检查';
      boundary = advanced+'。'+(bridge || missing).message;
    } else if (disconnected || emptyStep) {
      status = 'warn';
      const index = disconnected?.index ?? emptyStep.location.stepIndex;
      message = '已接通 '+count+' 个阶段 · 第 '+(index+1)+' 步仍需接上';
      boundary = advanced+'，先检查第 '+(index+1)+' 步的连线和输入。';
    } else if (unready) {
      status = 'warn';
      message = '已接通 '+count+' 个阶段 · 第 '+(unready.index+1)+' 步的输入待确认';
      boundary = advanced+'。'+(uncertainBridge?.message || '请先核对未完成步骤需要的材料。');
    } else if (known.some(node=>node.card.unverified && ready.has(node))) {
      status = 'warn';
      message = '链路已接通 · '+statusCount+' · 含待核实项目';
      boundary = advanced+'，先核实候选项目的用法，才能确认它参与的交付。';
    } else if (!finishes.length) {
      status = 'warn';
      message = '已接通 '+count+' 个阶段 · 待连接终点';
      boundary = advanced+'，把打算交付的卡片连到终点。';
    } else if (issues.some(issue=>issue.type === 'dangling')) {
      status = 'warn';
      message = '部分产出尚未接入交付';
      boundary = advanced+'。'+issues.find(issue=>issue.type === 'dangling').message;
    } else if (parallelIssue) {
      status = 'warn';
      message = '链路已接通 · '+statusCount+' · 并行顺序待确认';
      boundary = advanced+'。'+parallelIssue.message;
    } else if (provisional || !output.length) {
      status = 'warn';
      message = '链路已接通 · '+statusCount+' · 成品格式待确认';
      boundary = advanced+'，运行前请用原文核对推断的材料或产出。';
    } else if (reviewNeeded || count < 2) {
      status = 'warn';
      message = '已接通 '+count+' 个阶段 · '+(reviewNeeded ? '可在末尾补审校' : '可继续添加步骤');
      boundary = advanced+'，'+(reviewNeeded ? '补一张末尾审校卡可以再检查成品。' : '可以继续串接下一步。');
    }
    const signature = JSON.stringify([status,input,output,supplements,outputTags,effects,
      nodes.map(node=>[node.key,node.sources.map(source=>source.key).sort(),node.finish])]);
    return {status,message,count,parallel,input,output,supplements,outputTags,lastOutput,
      rows:compactSteps(effects),steps:effects,boundary,signature,reviewNeeded};
  }

  function analyze(stages, describe, label, links) {
    const steps = stages.map(stage=>({
      id:stage.id,
      title:stage.title,
      cards:stage.skillIds.map(id=>{
        const card = globalThis.ScoutWorkflowManual?.find(item=>item.id===id) || describe(id);
        if (!card) return {id,title:id,missing:true,inputTags:[],outputTags:[]};
        return globalThis.ScoutWorkflowRecipes?.profile(stage,card) || card;
      })
    }));
    const cards = steps.flatMap(step=>step.cards);
    const issues = [];
    const push = (type, level, message, fix) => issues.push({type,level,message,...(fix && {fix})});
    const locate = (type,level,message,location)=>issues.push({type,level,message,location});
    const requiredNames = {style:'视觉规范',motion:'动效规格',video:'原视频镜头',audio:'旁白音轨',image:'角色或场景设定',outline:'剧本、分镜词或玩法说明',code:'可运行项目'};
    const tags = values => values.map(tag=>Object.hasOwn(requiredNames,tag) ? requiredNames[tag] : label(tag)).join('、') || '类型待确认';
    const seen = new Map(), alike = new Map();
    const topology = topologyFor(steps,links);
    const {rows,nodes} = topology;

    steps.forEach((step,index)=>{
      const position = '第 '+(index+1)+' 步';
      if (!step.cards.length) locate('empty','warn',position+'还没有选 Skill。',{stepIndex:index});
      for (const {card,sources,outgoing} of rows[index]) {
        const cardLocation = {stepIndex:index,skillId:card.id};
        if (card.missing) { locate('missing','error',position+'找不到「'+card.title+'」，请替换。',cardLocation); continue; }
        if (seen.has(card.id)) push('duplicate','warn',position+'的「'+card.title+'」已在第 '+seen.get(card.id)+' 步使用，看看是否要保留两次。',
          cardLocation);
        else seen.set(card.id,index+1);
        if (card.group && alike.has(card.group) && alike.get(card.group).id !== card.id) {
          locate('overlap','warn','「'+alike.get(card.group).title+'」和「'+card.title+'」功能重叠，建议二选一。',cardLocation);
        } else if (card.group) alike.set(card.group,card);

        const priorOutputs = unique(sources.flatMap(other=>other.card.outputTags || []));
        if (links && !sources.length && (!outgoing || index>0)) {
          locate('unlinked','warn',position+'的「'+card.title+'」'+(outgoing?'缺少上游连线。':'还没有连线。'),cardLocation);
        } else if (links && !outgoing && card.role !== 'review') {
          locate('dangling','warn',position+'的「'+card.title+'」未连接后续步骤或终点。',cardLocation);
        }
        const missingInputs = unmet(card,sources);
        if (missingInputs.length) {
          locate('required','error',position+'的「'+card.title+'」缺少必需输入：'+tags(missingInputs)+'。请接入对应材料后再执行。',cardLocation);
        } else if (priorOutputs.length && !accepts(priorOutputs,card.inputTags || [])) {
          const fuzzy = card.estimated || card.unverified ||
            sources.some(other=>other.card.estimated || other.card.unverified || other.card.missing);
          const priorSteps = unique(sources.map(other=>'第 '+(other.index+1)+' 步')).join('、');
          locate('bridge',fuzzy?'warn':'error',priorSteps+' → '+position+'：上游给出'+tags(priorOutputs)+
            '，「'+card.title+'」需要'+tags(card.inputTags || [])+'。'+(fuzzy?'建议对照原文再确认。':'可补一步转换，或另行提供材料。'),cardLocation);
        }
      }
      step.cards.forEach((left,i)=>step.cards.slice(i+1).forEach(right=>{
        if (left.missing || right.missing || left.id===right.id) return;
        const after = (first, second) =>
          (produces(first) && second.role === 'review') ||
          (first.outputTags.includes('outline') && !first.outputTags.includes('video') &&
            second.outputTags.includes('video') && second.inputTags.includes('outline'));
        const leftFeedsRight = overlap(left.outputTags,right.inputTags);
        const rightFeedsLeft = overlap(right.outputTags,left.inputTags);
        const clearTypes = !left.estimated && !right.estimated && !overlap(left.inputTags,right.inputTags);
        const later = after(left,right) ? right : after(right,left) ? left :
          clearTypes && leftFeedsRight !== rightFeedsLeft ? (leftFeedsRight ? right : left) : null;
        if (later) {
          push('parallel','warn',position+'的「'+left.title+'」与「'+right.title+'」可能有先后顺序，建议拆成串联。',
            {stepIndex:index,skillId:later.id});
        }
      }));
    });

    const known = cards.filter(card=>!card.missing);
    if (known.length === 1) push('short','warn','再加 1 步即可把任务接成一条流程。');
    for (const {card,index} of nodes) {
      if (card.estimated) locate('estimated','warn','「'+card.title+'」的输入或产出是从简介推断的，运行前请看原文确认。',{stepIndex:index,skillId:card.id});
    }
    if (links && cards.length && !nodes.some(node=>node.finish)) push('no-finish','warn','还没有选定交付项，请把产出连到「配置审核」。');
    const first = links ? nodes.filter(node=>!node.sources.length).map(node=>node.card) : steps[0]?.cards || [];
    const outcome = workflowOutcome(steps,topology,issues);
    const reviewNeeded = outcome.reviewNeeded;
    if (reviewNeeded) push('review','warn','可以在末尾补一张审校卡，保留主成品并附检查结果。');
    return {
      issues, reviewNeeded, count:steps.length, parallel:steps.filter(step=>step.cards.length>1).length,
      status:issues.some(issue=>issue.level==='error')?'error':issues.length || !known.length?'warn':'ok',
      input:unique(first.map(card=>card.input).concat(prepared(nodes))),
      output:outcome.output, supplements:outcome.supplements, outputTags:outcome.outputTags, outcome
    };
  }
  globalThis.ScoutWorkflowAudit = Object.freeze({analyze,accepts});
})();
