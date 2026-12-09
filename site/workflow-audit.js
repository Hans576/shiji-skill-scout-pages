(() => {
  const generic = new Set(['text','doc','topic']);
  const overlap = (left, right) => left.some(tag=>right.includes(tag));
  const accepts = (outputs, inputs) => overlap(outputs, inputs) ||
    (outputs.length > 0 && inputs.length > 0 && inputs.every(tag=>generic.has(tag)));
  const unique = values => [...new Set(values.filter(Boolean))];

  function analyze(stages, describe, label) {
    const steps = stages.map(stage=>({
      title:stage.title,
      cards:stage.skillIds.map(id=>describe(id) || {id,title:id,missing:true,inputTags:[],outputTags:[]})
    }));
    const cards = steps.flatMap(step=>step.cards);
    const issues = [];
    const push = (type, level, message, fix) => issues.push({type,level,message,...(fix && {fix})});
    const tags = values => values.map(label).join('、') || '类型待确认';
    const seen = new Map(), alike = new Map();

    steps.forEach((step,index)=>{
      const position = '第 '+(index+1)+' 步';
      if (!step.cards.length) push('empty','warn',position+'还没有选 Skill。');
      for (const card of step.cards) {
        if (card.missing) { push('missing','error',position+'找不到「'+card.title+'」，请替换。'); continue; }
        if (seen.has(card.id)) push('duplicate','warn',position+'的「'+card.title+'」已在第 '+seen.get(card.id)+' 步使用，看看是否要保留两次。',
          {stepIndex:index,skillId:card.id});
        else seen.set(card.id,index+1);
        if (card.group && alike.has(card.group) && alike.get(card.group).id !== card.id) {
          push('overlap','warn','「'+alike.get(card.group).title+'」和「'+card.title+'」功能重叠，建议二选一。');
        } else if (card.group) alike.set(card.group,card);

        const previous = steps[index-1];
        const priorOutputs = unique(previous?.cards.flatMap(other=>other.outputTags) || []);
        if (priorOutputs.length && !accepts(priorOutputs,card.inputTags)) {
          const fuzzy = card.estimated || previous.cards.some(other=>other.estimated || other.missing);
          push('bridge',fuzzy?'warn':'error','第 '+index+' 步 → '+position+'：上一步给出'+tags(priorOutputs)+
            '，「'+card.title+'」需要'+tags(card.inputTags)+'。'+(fuzzy?'建议对照原文再确认。':'可补一步转换，或另行提供材料。'));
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
    if (known.some(card=>card.estimated)) push('estimated','warn','有些输入或产出是从简介推断的，运行前请看原文确认。');
    const last = steps.at(-1)?.cards || [];
    return {
      issues, reviewNeeded, count:steps.length, parallel:steps.filter(step=>step.cards.length>1).length,
      status:issues.some(issue=>issue.level==='error')?'error':issues.length || !known.length?'warn':'ok',
      input:unique(steps[0]?.cards.map(card=>card.input) || []),
      output:unique(last.map(card=>card.output)),
      outputTags:unique(last.flatMap(card=>card.outputTags))
    };
  }
  globalThis.ScoutWorkflowAudit = Object.freeze({analyze,accepts});
})();
