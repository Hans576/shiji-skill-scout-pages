(() => {
  const generic = new Set(['text','doc','topic']);
  const overlap = (left, right) => left.some(tag=>right.includes(tag));
  const accepts = (outputs, inputs) => overlap(outputs, inputs) ||
    (outputs.length > 0 && inputs.length > 0 && inputs.every(tag=>generic.has(tag)));
  const unique = values => [...new Set(values.filter(Boolean))];

  function analyze(stages, describe, label, links) {
    const steps = stages.map(stage=>({
      id:stage.id,
      title:stage.title,
      cards:stage.skillIds.map(id=>describe(id) || {id,title:id,missing:true,inputTags:[],outputTags:[]})
    }));
    const cards = steps.flatMap(step=>step.cards);
    const issues = [];
    const push = (type, level, message, fix) => issues.push({type,level,message,...(fix && {fix})});
    const locate = (type,level,message,location)=>issues.push({type,level,message,location});
    const tags = values => values.map(label).join('、') || '类型待确认';
    const seen = new Map(), alike = new Map();
    const key = (stageId,skillId)=>JSON.stringify([stageId,skillId]);
    const positions = new Map(steps.flatMap((step,index)=>step.cards.map(card=>
      [key(step.id,card.id),{card,index}])));
    const incoming = new Map(), outgoing = new Set(), finals = new Set();
    for (const link of links || []) {
      const from = key(link.from.stageId,link.from.skillId);
      outgoing.add(from);
      if (!link.to) { finals.add(from); continue; }
      const to = key(link.to.stageId,link.to.skillId);
      const prior = incoming.get(to) || [];
      prior.push(positions.get(from));
      incoming.set(to,prior);
    }

    steps.forEach((step,index)=>{
      const position = '第 '+(index+1)+' 步';
      if (!step.cards.length) locate('empty','warn',position+'还没有选 Skill。',{stepIndex:index});
      for (const card of step.cards) {
        const cardLocation = {stepIndex:index,skillId:card.id};
        if (card.missing) { locate('missing','error',position+'找不到「'+card.title+'」，请替换。',cardLocation); continue; }
        if (seen.has(card.id)) push('duplicate','warn',position+'的「'+card.title+'」已在第 '+seen.get(card.id)+' 步使用，看看是否要保留两次。',
          cardLocation);
        else seen.set(card.id,index+1);
        if (card.group && alike.has(card.group) && alike.get(card.group).id !== card.id) {
          locate('overlap','warn','「'+alike.get(card.group).title+'」和「'+card.title+'」功能重叠，建议二选一。',cardLocation);
        } else if (card.group) alike.set(card.group,card);

        const previous = steps[index-1];
        const currentKey = key(step.id,card.id);
        const sources = links ? (incoming.get(currentKey) || []).filter(Boolean) :
          (previous?.cards || []).map(other=>({card:other,index:index-1}));
        const priorOutputs = unique(sources.flatMap(other=>other.card.outputTags));
        if (links && !sources.length && !outgoing.has(currentKey)) {
          push('unlinked','warn',position+'的「'+card.title+'」还没有连线。');
        }
        if (priorOutputs.length && !accepts(priorOutputs,card.inputTags)) {
          const fuzzy = card.estimated || sources.some(other=>other.card.estimated || other.card.missing);
          const priorSteps = unique(sources.map(other=>'第 '+(other.index+1)+' 步')).join('、');
          locate('bridge',fuzzy?'warn':'error',priorSteps+' → '+position+'：上游给出'+tags(priorOutputs)+
            '，「'+card.title+'」需要'+tags(card.inputTags)+'。'+(fuzzy?'建议对照原文再确认。':'可补一步转换，或另行提供材料。'),cardLocation);
        }
      }
      step.cards.forEach((left,i)=>step.cards.slice(i+1).forEach(right=>{
        if (left.missing || right.missing || left.id===right.id) return;
        const producer = card => ['generate','design','code'].includes(card.role);
        const after = (first, second) =>
          (producer(first) && second.role === 'review') ||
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
    const reviewNeeded = known.length > 0 && known.some(card=>['generate','design','code'].includes(card.role)) && !known.some(card=>card.role==='review');
    if (reviewNeeded) push('review','warn','可以在末尾补一张审校卡，跑完后再核对成品。');
    for (const {card,index} of positions.values()) {
      if (card.estimated) locate('estimated','warn','「'+card.title+'」的输入或产出是从简介推断的，运行前请看原文确认。',{stepIndex:index,skillId:card.id});
    }
    if (links && cards.length && !finals.size) push('no-finish','warn','还没有选定交付项，请把产出连到「配置审核」。');
    const first = links ? [...positions].filter(([id])=>!incoming.has(id)).map(([,row])=>row.card) : steps[0]?.cards || [];
    const last = links ? [...finals].map(id=>positions.get(id)?.card).filter(Boolean) : steps.at(-1)?.cards || [];
    return {
      issues, reviewNeeded, count:steps.length, parallel:steps.filter(step=>step.cards.length>1).length,
      status:issues.some(issue=>issue.level==='error')?'error':issues.length || !known.length?'warn':'ok',
      input:unique(first.map(card=>card.input)),
      output:unique(last.map(card=>card.output)),
      outputTags:unique(last.flatMap(card=>card.outputTags))
    };
  }
  globalThis.ScoutWorkflowAudit = Object.freeze({analyze,accepts});
})();
