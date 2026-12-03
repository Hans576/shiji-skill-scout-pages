const MINUTE = 60_000;
const PERIOD = 30 * MINUTE;
const PHASE = 13 * MINUTE;
const WINDOW = 48 * 60 * MINUTE;

export function expectedSlot(now) {
  return Math.floor((now - PHASE) / PERIOD) * PERIOD + PHASE;
}

export function shouldCatchUp(schedule, now, old, ops) {
  if (!schedule?.startsWith('28,58 ')) return true;
  const sampled = Date.parse(old?.sampledAt || '');
  const covered = (ops?.history || []).some(entry => entry.slot === expectedSlot(now) && entry.status !== 'stale');
  return !covered || old?.status === 'stale' || !Number.isFinite(sampled) || sampled < expectedSlot(now);
}

export function recordAttempt(previous, {now, event, schedule, runId, status, sampled, retryPending}) {
  const currentSlot = expectedSlot(now);
  const history = (previous?.history || []).filter(x => Number.isSafeInteger(x?.slot) && x.slot >= currentSlot - WINDOW);
  const scheduled = event === 'schedule';
  if (scheduled) {
    const old = history.find(x => x.slot === currentSlot);
    const entry = { slot:currentSlot, at:now, runId:String(runId || ''),
      source:schedule?.startsWith('28,58 ') ? 'catchup' : 'scheduled', status };
    // A later failure must not erase a successful observation within the same slot.
    if (!old || (status !== 'stale' && old.status === 'stale')) {
      if (old) history.splice(history.indexOf(old),1);
      history.push(entry);
    }
  }
  const successful = history.filter(x=>x.status !== 'stale').sort((a,b)=>a.slot-b.slot);
  const first = successful.at(0), last = successful.at(-1);
  const firstEver = previous?.firstScheduledAt || (scheduled && status !== 'stale' ? now : null);
  const previousAnchor = previous?.firstScheduledAt || previous?.lastAttemptAt;
  const firstDueAt = previous?.firstDueAt ||
    (previousAnchor ? expectedSlot(previousAnchor) : scheduled ? currentSlot : currentSlot + PERIOD);
  const startSlot = Math.max(currentSlot - WINDOW + PERIOD, firstDueAt);
  const endSlot = currentSlot - PERIOD;
  const expected = Math.max(0, Math.floor((endSlot-startSlot) / PERIOD) + 1);
  const passed = successful.filter(x=>x.slot >= startSlot && x.slot <= endSlot).length;
  const iso = n=>n ? new Date(n).toISOString() : null;
  const acceptance = {
    firstSampleAt:iso(first?.at), lastSampleAt:iso(last?.at),
    observedSlots:successful.length, missedSlots:Math.max(0,expected-passed),
    spanHours:firstEver && last ? Math.round(Math.max(0,last.at-firstEver)/MINUTE)/60 : 0,
    windowHours:48, expectedClosedSlots:expected, recoveredSlots:successful.filter(x=>x.source==='catchup').length
  };
  return {
    state:{history,firstDueAt,firstScheduledAt:firstEver,lastAttemptAt:now,lastFullVerifiedAt:status==='ok' && sampled && !retryPending ? now : previous?.lastFullVerifiedAt || null},
    acceptance,
    nextDueAt:iso(currentSlot+PERIOD)
  };
}
