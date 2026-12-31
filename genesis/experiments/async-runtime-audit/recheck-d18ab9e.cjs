'use strict';
// Run against d18ab9e only. Tests 06-08 characterize outstanding gaps.
const test = require('node:test');
const assert = require('node:assert/strict');
const q = require('./genesis/experiments/async-runtime-queue/queue.cjs');
const c = require('./genesis/experiments/async-runtime-queue/checkpoint.cjs');
const f = require('./genesis/experiments/async-runtime-queue/frozen_samples.cjs');
const copy = x => JSON.parse(JSON.stringify(x));
const cfg = f.exp4RepairScenario();

const tick = q.stepRuntimeTick;
const run = (rt,ticks) => q.runDeterministic(rt,{ticks});
const capture = calls => ({submit(job) { if(job.actorId === 'A') calls.push(job); }});
const harvest = job => ({...job,receiptId:'old',ok:true,intent:{op:'harvest',dir:'east'}});
const reconcile = (rt,decision) => q.reconcileUnknownJob(rt,'A','wake',decision);

test('01 stale attempt rejected, current wait succeeds', () => {
  const raw = copy(c.serializeCheckpoint(q.createRuntime(f.permissionContentionScenario(),{wakeKind:'wake_intent'})));
  const calls = [];
  const restore = () => c.restoreCheckpoint(copy(raw),{worker:capture(calls)});
  tick(restore());
  const b = restore();
  tick(b);
  const [old,now] = calls;
  assert.equal(old.runGeneration,2);
  assert.equal(now.runGeneration,2);
  for(const key of ['incarnationId','jobId','idempotencyKey']) assert.notEqual(old[key],now[key]);
  assert.equal(q.processReceipt(b,harvest(old)).reason,'stale_incarnation');
  assert(q.processReceipt(b,{...now,receiptId:'current',ok:true,intent:{op:'wait'}}).accepted);
  assert.equal(tick(b).actors.A.lastResult.op,'wait');
  assert.equal(b.world.stats.berriesHarvested,0);
});

test('02 fresh scripted worker can reuse saved receipt IDs', () => {
  const worker = () => f.createScriptedMockWorker(()=>({delayTicks:0}));
  const a = q.createRuntime(cfg,{wakeKind:'wake_intent',worker:worker()});
  q.stepRuntimeTick(a);
  const b = c.restoreCheckpoint(copy(c.serializeCheckpoint(a)),{worker:worker()});
  assert.equal(q.stepRuntimeTick(a).actors.A.mode, 'queued_intent');
  assert.equal(q.stepRuntimeTick(b).actors.A.mode, 'queued_intent');
  const duplicates = b.auditLog.filter(x=>x.reason==='duplicate');
  assert.equal(duplicates.length,0);
  for(const slot of b.creatures.values()) assert.equal(slot.stats.wakesAccepted,2);
});

test('03 live VM snapshot refused', () => {
  const source = `a = self.sense()
b = a
self.wait()
if a == b:
    self.move("north")
else:
    self.wait()
`;
  const a = q.createRuntime(cfg,{worker:f.createScriptedMockWorker(
    ()=>({delayTicks:0,receiptOverrides:{source,lang:'py'}}))});
  q.stepRuntimeTick(a);
  assert.throws(()=>c.serializeCheckpoint(a),/UNSUPPORTED_MID_VM_CHECKPOINT/);
});

test('04 halfLife changes future S under distinct world digests', () => {
  const worlds = [4,8].map(halfLife=>q.createRuntime({...cfg,halfLife}));
  assert.notEqual(...worlds.map(r=>c.completeWorldDigest(r.world)));
  const values = worlds.map(r=>{
    q.runDeterministic(r,{ticks:2});
    return r.world.bodies.get('A').S;
  });
  assert.notEqual(...values);
});

test('05 no runtime argument', () => {
  let received;
  const rt = q.createRuntime(cfg,{worker:{submit(...args){if(args[0].actorId==='A') received=args;}}});
  run(rt,2);
  assert.equal(received.length,2);
  assert(Object.isFrozen(received[0]) && Object.isFrozen(received[0].payload.view));
  assert.equal(received[0].dispatchTick,0);
  assert.equal(typeof received[1],'function');
});

test('06 same reconciled receipt harvests twice across successive unknown jobs', () => {
  const config = f.permissionContentionScenario();
  config.bushes[0].berries = config.bushes[0].max = 2;
  const calls = [];
  const rt = q.createRuntime(config,{worker:capture(calls),wakeKind:'wake_intent',timeoutTicks:1});
  run(rt,3);
  assert.equal(calls.length,1);
  const decision = {outcome:'apply_reconciled',receipt:harvest(calls[0])};
  assert(reconcile(rt,decision).ok);
  assert(!reconcile(rt,decision).ok);
  tick(rt);
  assert.equal(rt.world.stats.berriesHarvested,1);
  run(rt,3);
  assert.equal(calls.length,2);
  assert.notEqual(calls[1].idempotencyKey,calls[0].idempotencyKey);
  assert.equal(q.processReceipt(rt,decision.receipt).accepted,false);
  assert(reconcile(rt,decision).ok);
  tick(rt);
  assert.equal(rt.world.stats.berriesHarvested,2);
});

test('07 stale confirmed_absent releases a later unknown job', () => {
  const calls = [];
  const rt = q.createRuntime(cfg,{worker:capture(calls),wakeKind:'wake_intent',timeoutTicks:1});
  run(rt,3);
  const decision = {outcome:'confirmed_absent',jobId:calls[0].jobId,idempotencyKey:calls[0].idempotencyKey};
  assert(reconcile(rt,decision).ok);
  run(rt,3);
  assert.equal(calls.length,2);
  assert(reconcile(rt,decision).ok);
  tick(rt);
  assert.equal(calls.length,3);
});

test('08 crash quarantine holds, repeated restore of one absence decision dispatches twice', () => {
  const calls = [];
  const a = q.createRuntime(cfg,{worker:capture(calls),wakeKind:'wake_intent'});
  tick(a);
  const raw = copy(c.serializeCheckpoint(a));
  for(let i=0;i<2;i++) {
    const b = c.restoreCheckpoint(copy(raw),{worker:capture(calls)});
    run(b,3);
    assert.equal(calls.length,1+i);
    assert(reconcile(b,{outcome:'confirmed_absent'}).ok);
    tick(b);
  }
  assert.equal(calls.length,3);
  assert.deepEqual(calls[1].payload,calls[2].payload);
  assert.notEqual(calls[1].idempotencyKey,calls[2].idempotencyKey);
});
