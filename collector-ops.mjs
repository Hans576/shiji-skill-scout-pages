const MINUTE = 60_000;
const PERIOD = 30 * MINUTE;
const PHASE = 13 * MINUTE;
const WINDOW = 48 * 60 * MINUTE;
const PUBLISH_GRACE = 90 * MINUTE;
const CRON = { '13 * * * *':13, '43 * * * *':43, '28 * * * *':28, '58 * * * *':58 };

export function expectedSlot(now) {
  return Math.floor((now - PHASE) / PERIOD) * PERIOD + PHASE;
}

export function scheduledAttempt({ event, schedule, createdAt, externalSlot, now }) {
  if (event === 'workflow_dispatch' && externalSlot) {
    const slot = Date.parse(externalSlot);
    if (slot === expectedSlot(slot) && slot <= now) return {slot, source:'external'};
  }
  if (event !== 'schedule' || !Object.hasOwn(CRON, schedule) || !Number.isFinite(createdAt) || createdAt > now) return null;
  const minute = CRON[schedule];
  const hour = 60 * MINUTE;
  // The API gives the run creation time. Infer the closest preceding cron occurrence.
  const due = Math.floor((createdAt - minute * MINUTE) / hour) * hour + minute * MINUTE;
  return { slot:expectedSlot(due), source:minute % 30 === 13 ? 'scheduled' : 'catchup' };
}

export function observePublication(previous, liveId, now) {
  const currentSlot = expectedSlot(now);
  const history = (previous?.history || []).filter(x=>x.snapshotId && x.slot >= currentSlot - WINDOW - PUBLISH_GRACE);
  const observed = history.find(x=>x.snapshotId === liveId && !x.publishedAt);
  if (observed) history[history.indexOf(observed)] = {...observed,publishedAt:now};
  return {...previous,history};
}

export function fallbackAction(attempt, now, saved, ops, live) {
  if (!attempt) return 'sample';
  const {slot} = attempt;
  if (now >= slot + PUBLISH_GRACE) return 'expired';
  const existing = ops.history.some(row=>row.slot === slot && row.publishedAt);
  const savedForSlot = saved?.snapshotId && ops.history.some(row=>row.slot === slot && row.snapshotId === saved.snapshotId);
  const savedAt = Date.parse(saved?.sampledAt || '');
  const knownRollback = live && live.snapshotId !== saved?.snapshotId && live.sampledAt < savedAt;
  // Recover the newest saved artifact when the live site has verifiably rolled back.
  if (existing) return savedForSlot && knownRollback ? 'publish' : 'skip';
  const liveIsNewer = live && live.sampledAt > savedAt;
  if (savedForSlot && !liveIsNewer) return 'publish';
  return slot === expectedSlot(now) ? 'sample' : 'expired';
}

// GitHub may create the run long after its nominal minute. First honour a
// recoverable snapshot from that minute. Otherwise check the *current* slot
// under the same lock; never assign a new measurement to a past time.
export function scheduleForStart(attempt, now, saved, ops, live) {
  const slot = expectedSlot(now);
  if (attempt && (attempt.slot === slot || attempt.source === 'external' ||
      fallbackAction(attempt,now,saved,ops,live) === 'publish')) return attempt;
  return {slot, source:'catchup', delayedFrom:attempt?.slot ?? null};
}

// A recovery run is publish-only. It cannot resample, roll back to a saved
// revision, replay an unrelated manual release or exceed the 90-minute window.
export function replayAction(snapshotId, now, saved, ops, live) {
  if (snapshotId !== saved?.snapshotId || !snapshotId) return 'superseded';
  const entry = ops.history.find(row=>row.snapshotId === snapshotId);
  if (!entry || entry.slot !== expectedSlot(entry.at) || entry.at > now ||
      Date.parse(saved.sampledAt) !== entry.at) return 'untracked';
  if (live?.snapshotId === snapshotId) return 'skip';
  if (live && live.sampledAt >= entry.at) return 'superseded';
  return fallbackAction(entry,now,saved,ops,live);
}

export function automaticSlotFor(ops, snapshotId, {fresh, attempt, now}) {
  if (!fresh) return null;
  const slot = expectedSlot(now);
  const entry = ops.history.find(row=>row.slot === slot &&
    (row.snapshotId === snapshotId || (!attempt && row.publishedAt)));
  return entry ? new Date(entry.slot).toISOString() : null;
}

export function recordAttempt(ops, {now, attempt, runId, status, sampled, retryPending, recovered, snapshotId, hadPublishedData}) {
  const currentSlot = expectedSlot(now);
  const history = [...ops.history];
  const newData = status !== 'stale' && sampled > 0 && hadPublishedData && snapshotId;
  const onTime = attempt?.slot === currentSlot;
  if (onTime && newData) history.push({slot:attempt.slot, source:attempt.source, at:now,
    ...(attempt.delayedFrom !== undefined ? {delayedFrom:attempt.delayedFrom} : {}),
    runId:String(runId || ''), snapshotId, status, recovered:recovered || 0});
  const firstDueAt = ops.firstDueAt ?? (onTime ? currentSlot : currentSlot + PERIOD);
  return {
    ...ops, history, firstDueAt, lastAttemptAt:now,
    lastFullVerifiedAt:status === 'ok' && newData && !retryPending ? now : ops.lastFullVerifiedAt || null,
    lastAutomaticAttempt:attempt ? {...attempt, at:now, status, onTime, runId:String(runId || '')} : ops.lastAutomaticAttempt || null
  };
}

export function acceptanceFor(ops, now) {
  // Give the latest closed slots time for deployment and Pages readback.
  const lastSlot = expectedSlot(now - PUBLISH_GRACE);
  const start = Math.max(lastSlot - WINDOW + PERIOD, ops.firstDueAt ?? lastSlot + PERIOD);
  const expected = Math.max(0, Math.floor((lastSlot - start) / PERIOD) + 1);
  const accepted = new Map();
  const ordered = [...ops.history].filter(x=>x.slot >= start && x.slot <= lastSlot && expectedSlot(x.at) === x.slot &&
    x.publishedAt >= x.at && x.publishedAt <= x.slot + PUBLISH_GRACE).sort((a,b)=>a.publishedAt-b.publishedAt);
  for (const entry of ordered) if (!accepted.has(entry.slot)) accepted.set(entry.slot,entry);
  const rows = [...accepted.values()].sort((a,b)=>a.slot-b.slot);
  const iso = n=>n ? new Date(n).toISOString() : null;
  const missing = [];
  for (let slot=start;slot<=lastSlot;slot+=PERIOD) {
    if (accepted.has(slot)) continue;
    const row = ops.history.find(x=>x.slot === slot && expectedSlot(x.at) === slot);
    missing.push({slot:iso(slot),reason:!row ? 'no_sample' : row.publishedAt ? 'late' : 'no_readback',
      ...(row ? {runId:row.runId} : {})});
  }
  const scheduledSlots = rows.filter(x=>x.source==='scheduled').length;
  const recoveredSlots = rows.filter(x=>x.source==='catchup').length;
  const publicationPassed = expected === WINDOW / PERIOD && rows.length === expected;
  return { windowHours:48, spanHours:expected / 2, expectedClosedSlots:expected, observedSlots:rows.length,
    missedSlots:missing.length, missing, scheduledSlots, recoveredSlots, externalSlots:rows.filter(x=>x.source==='external').length,
    partialSlots:rows.filter(x=>x.status==='partial').length,
    retryRecoverySlots:rows.filter(x=>x.recovered>0).length,
    firstSampleAt:iso(rows.at(0)?.at), lastSampleAt:iso(rows.at(-1)?.at),
    publicationPassed, githubPassed:publicationPassed && scheduledSlots + recoveredSlots === expected };
}

export function nextDueAt(now) {
  return new Date(expectedSlot(now) + PERIOD).toISOString();
}
