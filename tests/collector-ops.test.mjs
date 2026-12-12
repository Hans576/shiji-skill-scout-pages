import assert from 'node:assert/strict';
import test from 'node:test';
import {acceptanceFor,expectedSlot,fallbackAction,observePublication,recordAttempt,replayAction,scheduleForStart,scheduledAttempt} from '../collector-ops.mjs';

const minute = 60_000;
const slot = Date.parse('2026-12-11T18:13:00Z');
const at = slot + 20 * minute;
const snapshotId = '880-1-' + at;
const saved = {sampledAt:new Date(at).toISOString(),snapshotId};
const external = {slot,source:'external'};
const ops = recordAttempt({history:[]},{now:at,attempt:external,runId:'880',status:'ok',sampled:320,snapshotId,hadPublishedData:true});

test('a delayed cron checks the actual current interval without backdating data or sampling twice',()=>{
  const now = Date.parse('2026-12-12T07:46:03Z');
  const late = scheduledAttempt({event:'schedule',schedule:'13 * * * *',createdAt:Date.parse('2026-12-12T07:45:54Z'),now});
  const current = scheduleForStart(late,now,null,{history:[]},null);
  assert.equal(new Date(late.slot).toISOString(),'2026-12-12T07:13:00.000Z');
  assert.deepEqual(current,{slot:Date.parse('2026-12-12T07:43:00Z'),source:'catchup',delayedFrom:late.slot});
  assert.equal(fallbackAction(current,now,null,{history:[]},null),'sample');
  const recorded=recordAttempt({history:[]},{now,attempt:current,status:'ok',sampled:9,snapshotId:'other',hadPublishedData:true});
  assert.equal(recorded.history[0].slot,expectedSlot(now));
  const done = observePublication(recorded,'other',now+1);
  assert.equal(fallbackAction(current,now+2,null,done,null),'skip');
  assert.equal(fallbackAction(scheduleForStart(null,now+3,null,done,null),now+3,null,done,null),'skip');
  assert.equal(fallbackAction(external,now,saved,ops,null),'expired');
});

test('saved, unpublished measurements have priority, are re-read from Pages, and never get resampled',()=>{
  const now=slot + 45*minute;
  const scheduled={slot,source:'scheduled'};
  assert.equal(scheduleForStart(scheduled,now,saved,ops,null),scheduled);
  assert.equal(replayAction(snapshotId,now,saved,ops,null),'publish');
  assert.equal(replayAction(snapshotId,now,saved,ops,{snapshotId:'older',sampledAt:at-1}),'publish');
  const confirmed = observePublication(ops,snapshotId,now);
  assert.equal(replayAction(snapshotId,now,saved,confirmed,{snapshotId,sampledAt:at}),'skip');
  assert.equal(replayAction(snapshotId,now,saved,confirmed,null),'skip');
  assert.equal(replayAction(snapshotId,now,saved,ops,{snapshotId:'next',sampledAt:at+1}),'superseded');
  assert.equal(replayAction('other',now,saved,ops,null),'superseded');
  assert.equal(replayAction(snapshotId,now,saved,{history:[]},null),'untracked');
  assert.equal(replayAction(snapshotId,slot+90*minute,saved,ops,null),'expired');
  assert.equal(acceptanceFor(confirmed,slot+90*minute).observedSlots,1);
});

test('the 48-hour check separately reports missing starts, unconfirmed publications and late receipts',()=>{
  const now=slot+150*minute;
  const history=[...ops.history,{...ops.history[0],slot:slot+30*minute,at:at+30*minute,publishedAt:now}];
  const diagnostic=acceptanceFor({...ops,history},now);
  assert.equal(diagnostic.observedSlots,0);
  assert.deepEqual(diagnostic.missing.map(x=>x.reason),['no_readback','late','no_sample']);
  assert.equal(diagnostic.missing[0].runId,'880');
  assert.equal(diagnostic.missing[0].slot,new Date(slot).toISOString());
  assert.equal(diagnostic.publicationPassed,false);
  assert.equal(acceptanceFor(ops,slot+89*minute).missedSlots,0);
  const full=Array.from({length:96},(_,i)=>({...ops.history[0],slot:slot+i*30*minute,at:at+i*30*minute,publishedAt:at+(i*30+1)*minute}));
  const through=slot+(95*30+90)*minute;
  assert.equal(acceptanceFor({...ops,history:full},through).publicationPassed,true);
  full[0].publishedAt=slot+91*minute;
  const withGap=acceptanceFor({...ops,history:full},through);
  assert.equal(withGap.publicationPassed,false);
  assert.equal(withGap.missedSlots,1);
  assert.equal(withGap.observedSlots,95);
});
