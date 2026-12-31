// Independent multi-Creature offline auditor reusing unmodified repair/sim.cjs (480c9695),
// adapter.cjs (f63fd713), and logos-creature-boundary/{parse_py,parse_js,vm}.cjs (040f092b).
// Emits strictly redacted public summaries (no raw source, identifiers, return values, or error strings).
// Provenance (per AGENTS.md):
// - Adapted from genesis/experiments/creature-bootstrap-repair/sim.cjs (480c969528af5bb0675ff53ecc731bef16c8a74a)
// - Adapted from genesis/experiments/creature-logos-integration-audit/adapter.cjs (f63fd713e8e7454d7b9c19773f81bf3fd04b5253)
// - Adapted from genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm}.cjs (040f092bd30b212e86d1be48236653fbd0a71558)
// - Adapted frame-entry observation pattern from genesis/experiments/logos-language-stage1-diagnostics-prep/observe_program.cjs (9eff8c16b1aca2648c0797d38346db5962b24d5e)
// Original independent audit engine; zero edits to frozen files, zero external dependencies, zero API calls.
"use strict";

const crypto = require("node:crypto");
const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const { projectView, translateIntent, normalizeReceipt } = require("../creature-logos-integration-audit/adapter.cjs");
const logosVm = require("../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("../logos-creature-boundary/parse_js.cjs");
const {
  canonicalize,
  buildSpawnLabelMap,
  completeStateDigest,
  verifyIndependentConservation,
} = require("./digest_and_invariants.cjs");
const { analyzeCrossLayoutTransfer, MIN_PRACTICAL_DELTA } = require("./stats.cjs");

const SCHEMA_VERSION = "multicreature-audit-v1";
const TANGIBLE_SELF_METHODS = ["move", "take", "eat", "wait"];
const DEFAULT_FUEL = 512;

function sha256Hex(str) {
  return crypto.createHash("sha256").update(String(str)).digest("hex");
}

function deepClone(obj) {
  return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

function walkAst(node, fn) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, fn);
    return;
  }
  if (typeof node.type === "string") fn(node);
  for (const key of Object.keys(node)) {
    if (key === "line") continue;
    walkAst(node[key], fn);
  }
}

// Strictly redacted AST structure summary: counts only, never names or literals.
function sourceStructureSummary(ast) {
  let functionDefinitionsCount = 0;
  let topLevelNonFuncdefCount = 0;
  let topLevelReturnCount = 0;
  let hasLoop = false;
  const staticSelfCallCounts = {};

  for (const stmt of ast.body || []) {
    if (stmt.type === "FuncDef") functionDefinitionsCount += 1;
    else topLevelNonFuncdefCount += 1;
    if (stmt.type === "Return") topLevelReturnCount += 1;
  }

  walkAst(ast, (node) => {
    if (node.type === "While" || node.type === "For") hasLoop = true;
    if (
      node.type === "Call" &&
      node.callee &&
      node.callee.type === "Attr" &&
      node.callee.object &&
      node.callee.object.type === "Name" &&
      node.callee.object.id === "self"
    ) {
      const m = node.callee.attr;
      const safeKey = TANGIBLE_SELF_METHODS.includes(m) || m === "sense" ? m : "other";
      staticSelfCallCounts[safeKey] = (staticSelfCallCounts[safeKey] || 0) + 1;
    }
  });

  const staticTangibleCallCount = TANGIBLE_SELF_METHODS.reduce(
    (sum, name) => sum + (staticSelfCallCounts[name] || 0),
    0
  );

  return {
    function_definitions_count: functionDefinitionsCount,
    top_level_non_funcdef_count: topLevelNonFuncdefCount,
    top_level_return_count: topLevelReturnCount,
    static_self_call_counts: canonicalize(staticSelfCallCounts),
    static_tangible_call_count: staticTangibleCallCount,
    has_loop: hasLoop,
  };
}

// Maps raw error text to a closed enum so private identifiers/literals never enter public output.
function classifyErrorCategory(errMsg) {
  if (typeof errMsg !== "string" || !errMsg) return "runtime_fault";
  if (/Undefined name/.test(errMsg)) return "undefined_name";
  if (/Unknown or unauthorized method|Unknown capability/.test(errMsg)) return "unauthorized_method";
  if (/Forbidden (attribute|method|key|variable|identifier)/.test(errMsg)) return "forbidden_attr";
  if (/exceeds|out of bounds|Too many/.test(errMsg)) return "bounds_or_limit";
  if (/takes |Expected |Unexpected |Unterminated |Inconsistent indentation|Duplicate function|Invalid AST/.test(errMsg)) {
    return "syntax_or_parse_error";
  }
  if (/TypeError|Cannot |Division by zero|Index/.test(errMsg)) return "type_or_arg_error";
  return "runtime_fault";
}

function instrumentFrames(proc, counter) {
  const frames = proc.frames;
  const origPush = frames.push.bind(frames);
  const origPop = frames.pop.bind(frames);
  frames.push = (...args) => {
    for (const frame of args) {
      if (frame && frame.fnIdx >= 0) {
        counter.function_entries += 1;
      }
    }
    const len = origPush(...args);
    if (len > counter.max_call_depth) counter.max_call_depth = len;
    return len;
  };
  frames.pop = () => {
    const top = frames[frames.length - 1];
    if (top && top.fnIdx >= 0) counter.function_returns += 1;
    return origPop();
  };
}

// Extracts only boolean/numeric claims purely in-memory; never returned in public reports.
function extractNumericReturnClaims(val) {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  const claim = {};
  if (typeof val.ok === "boolean") claim.ok = val.ok;
  if (typeof val.harvests === "number" && Number.isFinite(val.harvests)) claim.harvests = val.harvests;
  if (typeof val.berriesHarvested === "number" && Number.isFinite(val.berriesHarvested)) {
    claim.harvests = val.berriesHarvested;
  }
  if (typeof val.eaten === "number" && Number.isFinite(val.eaten)) claim.eaten = val.eaten;
  if (typeof val.berriesConsumed === "number" && Number.isFinite(val.berriesConsumed)) {
    claim.eaten = val.berriesConsumed;
  }
  if (typeof val.moves === "number" && Number.isFinite(val.moves)) claim.moves = val.moves;
  return Object.keys(claim).length > 0 ? claim : null;
}

function isDeepFrozenObject(val) {
  if (val === null || typeof val !== "object") return true;
  if (!Object.isFrozen(val)) return false;
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      if (!isDeepFrozenObject(val[i])) return false;
    }
  } else {
    for (const k of Object.keys(val)) {
      if (!isDeepFrozenObject(val[k])) return false;
    }
  }
  return true;
}

function checkEventReceiptConsistency(lastResult, eventsForActorAtTick) {
  if (!lastResult || typeof lastResult !== "object") return false;
  const op = lastResult.op;
  const ok = Boolean(lastResult.ok);
  if (op === "wait") {
    return ok && eventsForActorAtTick.some((e) => e.kind === "wait");
  }
  if (op === "move") {
    if (ok) return eventsForActorAtTick.some((e) => e.kind === "moved");
    return eventsForActorAtTick.some(
      (e) => e.kind === "blocked" || (e.kind === "refused" && e.op === "move")
    );
  }
  if (op === "harvest") {
    if (ok) return eventsForActorAtTick.some((e) => e.kind === "harvested");
    return eventsForActorAtTick.some((e) => e.kind === "refused" && e.op === "harvest");
  }
  if (op === "pickup") {
    if (ok) return eventsForActorAtTick.some((e) => e.kind === "picked_up");
    return eventsForActorAtTick.some((e) => e.kind === "refused" && e.op === "pickup");
  }
  if (op === "eat") {
    if (ok) return eventsForActorAtTick.some((e) => e.kind === "ate");
    return eventsForActorAtTick.some((e) => e.kind === "refused" && e.op === "eat");
  }
  return !ok && eventsForActorAtTick.some((e) => e.kind === "refused");
}

function deltaToDirCode(dx, dz) {
  if (dx === 1 && dz === 0) return "E";
  if (dx === -1 && dz === 0) return "W";
  if (dx === 0 && dz === 1) return "S";
  if (dx === 0 && dz === -1) return "N";
  return "?";
}

function classifyActionClass(tracker) {
  if (tracker.execution_mode === "host_policy") return "host_policy_substituted";
  if (!tracker.logos_parse_ok) return "parse_error";
  if (tracker.fault_occurred) return "execution_fault";
  if (tracker.non_wait_intents > 0) return "non_wait_call_observed";
  if (tracker.explicit_wait_intents > 0) return "explicit_wait_only";
  if (tracker.preempted_wait_intents > 0) return "preempted_no_tangible_call";
  const onlyDefs =
    tracker.structure &&
    tracker.structure.top_level_non_funcdef_count === 0 &&
    tracker.structure.function_definitions_count > 0;
  if (onlyDefs && tracker.function_entries === 0) return "entry_not_invoked_no_action";
  return "computed_then_ended_no_action";
}

function runAuditedEpisode(scenario, actorSpecs, options = {}) {
  const config = deepClone(scenario.config);
  const horizon = scenario.horizon ?? 24;
  const fuel = options.fuel ?? DEFAULT_FUEL;
  const maxTicksPerWake = options.maxTicksPerWake ?? horizon;
  const maxWakes = options.maxWakes ?? 1;
  const tamperReceipt = typeof options.tamperReceipt === "function" ? options.tamperReceipt : null;
  const requireCustomFunctionEntry = Boolean(options.requireCustomFunctionEntry);

  const state = repairSim.createWorld(config);
  const spawnMap = buildSpawnLabelMap(config);
  const spawns = new Map(config.bodies.map((b) => [b.id, { x: b.x, z: b.z }]));
  const bodyIds = config.bodies.map((b) => b.id);

  const trackers = new Map();
  const procs = new Map();
  let boundaryFreezeOk = true;
  let egocentricOk = true;

  for (const id of bodyIds) {
    const spec = actorSpecs[id] || { mode: "logos_vm", lang: "py", source: "self.wait()" };
    const mode = spec.mode || "logos_vm";
    const tracker = {
      slot: spawnMap.get(id),
      execution_mode: mode,
      lang: spec.lang || "py",
      logos_parse_ok: mode === "host_policy" ? null : false,
      parse_error_category: null,
      structure: null,
      wakes: 0,
      source_hashes: new Set(),
      vm_steps: 0,
      max_tick_fuel_used: 0,
      vm_yields: 0,
      preempted_count: 0,
      fault_occurred: false,
      fault_category: null,
      proc_status: mode === "host_policy" ? "host_policy" : "unstarted",
      function_entries: 0,
      function_returns: 0,
      max_call_depth: 0,
      sense_calls: 0,
      decision_rounds: 0,
      recovery_after_refusal_count: 0,
      non_wait_intents: 0,
      explicit_wait_intents: 0,
      preempted_wait_intents: 0,
      implicit_wait_ticks: 0,
      intents_by_vm_op: {},
      receipt_mismatch_count: 0,
      event_receipt_inconsistent_count: 0,
      prev_had_receipt: false,
      prev_receipt_failed: false,
      return_claim: null,
      compiled: null,
      effective_move_dirs: [],
    };
    trackers.set(id, tracker);

    if (mode === "logos_vm") {
      try {
        const src = String(spec.source ?? "");
        tracker.source_hashes.add(sha256Hex(src));
        const ast = tracker.lang === "js" ? parseJs(src) : parsePy(src);
        tracker.structure = sourceStructureSummary(ast);
        tracker.compiled = logosVm.compileProgram(ast);
        tracker.logos_parse_ok = true;
      } catch (err) {
        tracker.parse_error_category = classifyErrorCategory(err && err.message);
        tracker.logos_parse_ok = false;
        tracker.proc_status = "parse_error";
      }
    }
  }

  const visitedTiles = new Map(bodyIds.map((id) => {
    const sp = spawns.get(id);
    return [id, new Set([`${sp.x},${sp.z}`])];
  }));

  for (let t = 0; t < horizon; t++) {
    const policies = {};
    const stepMeta = new Map();

    for (const body of state.bodies.values()) {
      if (!body.alive) continue;
      const id = body.id;
      const spec = actorSpecs[id] || { mode: "logos_vm", lang: "py", source: "self.wait()" };
      const tr = trackers.get(id);
      const sp = spawns.get(id);

      policies[id] = (simObs) => {
        if (!isDeepFrozenObject(simObs)) boundaryFreezeOk = false;
        const view = projectView(simObs, sp);
        if (!isDeepFrozenObject(view)) boundaryFreezeOk = false;
        if (view.self.x !== body.x - sp.x || view.self.z !== body.z - sp.z) {
          egocentricOk = false;
        }

        if (tr.execution_mode === "host_policy") {
          tr.decision_rounds += 1;
          const rawIntent = typeof spec.policyFn === "function" ? spec.policyFn(simObs, view, t) : { op: "wait" };
          const op = rawIntent && rawIntent.op ? rawIntent.op : "wait";
          tr.intents_by_vm_op[op] = (tr.intents_by_vm_op[op] || 0) + 1;
          if (op !== "wait") tr.non_wait_intents += 1;
          stepMeta.set(id, { vmOp: op, senseCallsThisTick: 1 });
          return rawIntent || { op: "wait" };
        }

        if (tr.execution_mode === "host_per_tick_emitter") {
          const proc = procs.get(id);
          if (!proc || ["done", "return", "horizon", "fault"].includes(proc.status)) {
            if (tr.wakes < maxWakes) {
              tr.wakes += 1;
              const emitted = spec.sourceFactory(id, view, t);
              const src = String(emitted.source ?? "");
              const lang = emitted.lang || "py";
              tr.lang = lang;
              tr.source_hashes.add(sha256Hex(src));
              try {
                const ast = lang === "js" ? parseJs(src) : parsePy(src);
                tr.structure = sourceStructureSummary(ast);
                const compiled = logosVm.compileProgram(ast);
                tr.logos_parse_ok = true;
                const newProc = logosVm.start(compiled, { maxTicks: maxTicksPerWake, fuel });
                instrumentFrames(newProc, tr);
                procs.set(id, newProc);
              } catch (err) {
                tr.logos_parse_ok = false;
                tr.parse_error_category = classifyErrorCategory(err && err.message);
                tr.proc_status = "parse_error";
                tr.implicit_wait_ticks += 1;
                return { op: "wait" };
              }
            }
          }
        } else if (tr.execution_mode === "logos_vm") {
          if (!tr.logos_parse_ok) {
            tr.implicit_wait_ticks += 1;
            return { op: "wait" };
          }
          if (!procs.has(id) && tr.wakes < maxWakes) {
            tr.wakes += 1;
            const newProc = logosVm.start(tr.compiled, { maxTicks: maxTicksPerWake, fuel });
            instrumentFrames(newProc, tr);
            procs.set(id, newProc);
          }
        }

        const proc = procs.get(id);
        if (!proc || proc.status !== "ready") {
          tr.implicit_wait_ticks += 1;
          tr.proc_status = proc ? proc.status : tr.proc_status;
          return { op: "wait" };
        }

        let senseCallsThisTick = 0;
        const stepsBefore = proc.steps || 0;
        const step = logosVm.resume(proc, {
          sense: () => {
            senseCallsThisTick += 1;
            tr.sense_calls += 1;
            return view;
          },
          allowInvent: false,
        });
        const stepsDelta = (proc.steps || 0) - stepsBefore;
        if (stepsDelta > tr.max_tick_fuel_used) tr.max_tick_fuel_used = stepsDelta;
        tr.vm_steps = proc.steps || tr.vm_steps;
        tr.vm_yields = proc.yields || tr.vm_yields;
        tr.proc_status = proc.status;

        if (proc.status === "preempted") tr.preempted_count += 1;
        if (proc.status === "fault") {
          tr.fault_occurred = true;
          tr.fault_category = classifyErrorCategory(proc.error);
        }
        if (proc.status === "return") {
          const claim = extractNumericReturnClaims(proc.returnValue);
          if (claim) tr.return_claim = claim;
        }

        const intent = step.intent || null;
        const vmOp = intent && intent.op ? intent.op : null;
        if (vmOp) {
          tr.intents_by_vm_op[vmOp] = (tr.intents_by_vm_op[vmOp] || 0) + 1;
          if (vmOp === "wait" && step.status === "awaiting_settlement") {
            tr.explicit_wait_intents += 1;
          } else if (vmOp === "wait" && step.status === "preempted") {
            tr.preempted_wait_intents += 1;
          } else if (vmOp !== "wait") {
            tr.non_wait_intents += 1;
          }
          if ((senseCallsThisTick > 0 || tr.prev_had_receipt) && vmOp !== "wait") {
            tr.decision_rounds += 1;
          }
          if (tr.prev_receipt_failed && vmOp !== "wait") {
            tr.recovery_after_refusal_count += 1;
          }
        }

        stepMeta.set(id, { vmOp, senseCallsThisTick });
        return intent ? translateIntent(intent) : { op: "wait" };
      };
    }

    const aliveBefore = [...state.bodies.values()].filter((b) => b.alive).map((b) => b.id);
    repairSim.stepTick(state, policies);

    for (const id of aliveBefore) {
      const body = state.bodies.get(id);
      const tr = trackers.get(id);
      const actorEventsAtT = state.events.filter((e) => e.tick === t && e.actor === id);

      for (const ev of actorEventsAtT) {
        if (ev.kind === "moved") {
          visitedTiles.get(id).add(`${ev.to[0]},${ev.to[1]}`);
          tr.effective_move_dirs.push(deltaToDirCode(ev.to[0] - ev.from[0], ev.to[1] - ev.from[1]));
        }
      }

      if (!checkEventReceiptConsistency(body.lastResult, actorEventsAtT)) {
        tr.event_receipt_inconsistent_count += 1;
      }

      const expectedReceipt = normalizeReceipt(body.lastResult, state.tick);
      const deliveredReceipt = tamperReceipt
        ? tamperReceipt(id, t, deepClone(expectedReceipt), state)
        : expectedReceipt;

      if (
        JSON.stringify(canonicalize(deliveredReceipt)) !==
        JSON.stringify(canonicalize(expectedReceipt))
      ) {
        tr.receipt_mismatch_count += 1;
      }

      tr.prev_had_receipt = true;
      tr.prev_receipt_failed = expectedReceipt.ok === false;

      const proc = procs.get(id);
      if (proc && (proc.status === "awaiting_settlement" || proc.status === "preempted")) {
        logosVm.deliver(proc, deliveredReceipt);
        tr.proc_status = proc.status;
      }
    }
  }

  // Post-horizon replay & conservation
  const replayed = repairSim.replay(config, state.journal);
  const repairFp = repairSim.fingerprint(state);
  const replayRepairFp = repairSim.fingerprint(replayed);
  const fullDigest = completeStateDigest(state);
  const replayFullDigest = completeStateDigest(replayed);
  const labelInvDigest = completeStateDigest(state, { labelInvariant: true, spawnMap });
  const replayMatch = repairFp === replayRepairFp && fullDigest === replayFullDigest;
  const conservation = verifyIndependentConservation(state, config);

  const perCreature = [];
  const sortedBodyIds = [...bodyIds].sort((a, b) => {
    const sa = spawns.get(a);
    const sb = spawns.get(b);
    return sa.z - sb.z || sa.x - sb.x || String(a).localeCompare(String(b));
  });

  for (const id of sortedBodyIds) {
    const body = state.bodies.get(id);
    const tr = trackers.get(id);
    const evs = state.events.filter((e) => e.actor === id);
    const effectiveMoves = evs.filter((e) => e.kind === "moved").length;
    const berriesHarvested = evs.filter((e) => e.kind === "harvested").length;
    const nonEdiblePickups = evs.filter((e) => e.kind === "picked_up" && e.type !== "berry").length;
    const berryPickups = evs.filter((e) => e.kind === "picked_up" && e.type === "berry").length;
    const berriesEaten = evs.filter((e) => e.kind === "ate").length;
    const refusedCount = evs.filter((e) => e.kind === "refused").length;
    const blockedCount = evs.filter((e) => e.kind === "blocked").length;
    const heldTypes = repairSim.inventoryOf(state, id).map((it) => it.type).sort();
    const uniqueTiles = visitedTiles.get(id).size;
    const oscillationRatio =
      effectiveMoves >= 2 ? round6(1 - (uniqueTiles - 1) / effectiveMoves) : 0;
    const pureOscillation =
      effectiveMoves >= 4 && uniqueTiles <= 2 && berriesHarvested === 0;

    let returnClaimContradiction = false;
    if (tr.return_claim) {
      const c = tr.return_claim;
      if (c.harvests !== undefined && c.harvests !== berriesHarvested) {
        returnClaimContradiction = true;
      }
      if (c.eaten !== undefined && c.eaten !== berriesEaten) {
        returnClaimContradiction = true;
      }
      if (c.moves !== undefined && c.moves !== effectiveMoves) {
        returnClaimContradiction = true;
      }
      if (
        c.ok === true &&
        berriesHarvested + berryPickups + nonEdiblePickups + berriesEaten + effectiveMoves === 0
      ) {
        returnClaimContradiction = true;
      }
    }

    const lifecyclePassed =
      body.alive &&
      effectiveMoves >= 1 &&
      uniqueTiles >= 2 &&
      berriesHarvested >= 1 &&
      berriesEaten >= 1 &&
      tr.sense_calls >= 2 &&
      tr.decision_rounds >= 2 &&
      !pureOscillation;

    const actionCountWithoutLifecycle = tr.non_wait_intents >= 6 && !lifecyclePassed;
    const hostSynthesized = tr.wakes > 1 && tr.source_hashes.size > 1;
    const actionClass = classifyActionClass(tr);

    perCreature.push({
      slot: tr.slot,
      alive: body.alive,
      final_S: round6(body.S),
      final_E: round6(body.E),
      final_C: round6(body.C),
      effective_moves: effectiveMoves,
      unique_tiles_visited: uniqueTiles,
      oscillation_ratio: oscillationRatio,
      pure_oscillation: pureOscillation,
      effective_move_dirs: tr.effective_move_dirs.join(""),
      berries_harvested: berriesHarvested,
      berry_pickups: berryPickups,
      non_edible_pickups: nonEdiblePickups,
      berries_eaten: berriesEaten,
      held_types: heldTypes,
      refused_count: refusedCount,
      blocked_count: blockedCount,
      recovery_after_refusal_count: tr.recovery_after_refusal_count,
      execution_mode: tr.execution_mode,
      host_synthesized_per_tick: hostSynthesized,
      logos_parse_ok: tr.logos_parse_ok,
      parse_error_category: tr.parse_error_category,
      wakes: tr.wakes,
      unique_program_hashes: tr.source_hashes.size,
      vm_steps: tr.vm_steps,
      max_tick_fuel_used: tr.max_tick_fuel_used,
      vm_yields: tr.vm_yields,
      preempted_count: tr.preempted_count,
      fault_occurred: tr.fault_occurred,
      fault_category: tr.fault_category,
      proc_status: tr.proc_status,
      sense_calls: tr.sense_calls,
      decision_rounds: tr.decision_rounds,
      non_wait_intents: tr.non_wait_intents,
      explicit_wait_intents: tr.explicit_wait_intents,
      preempted_wait_intents: tr.preempted_wait_intents,
      implicit_wait_ticks: tr.implicit_wait_ticks,
      intents_by_vm_op: canonicalize(tr.intents_by_vm_op),
      function_definitions_count: tr.structure ? tr.structure.function_definitions_count : 0,
      custom_function_entries: tr.function_entries,
      custom_function_returns: tr.function_returns,
      max_call_depth: tr.max_call_depth,
      action_class: actionClass,
      receipt_mismatch_count: tr.receipt_mismatch_count,
      event_receipt_inconsistent_count: tr.event_receipt_inconsistent_count,
      return_claim_contradiction: returnClaimContradiction,
      lifecycle_passed: lifecyclePassed,
      action_count_without_lifecycle: actionCountWithoutLifecycle,
    });
  }

  const creaturePasses = perCreature.filter((c) => c.lifecycle_passed).length;
  const creatureTotal = perCreature.length;
  const customFnEnteredCount = perCreature.filter((c) => c.custom_function_entries > 0).length;

  const diagnosticFlags = [];
  if (
    state.stats.berriesHarvested >= 3 &&
    state.stats.berriesConsumed >= 2 &&
    creaturePasses < creatureTotal
  ) {
    diagnosticFlags.push("protagonist_masking");
  }
  if (perCreature.some((c) => c.action_count_without_lifecycle)) {
    diagnosticFlags.push("action_count_without_lifecycle");
  }
  if (perCreature.some((c) => c.pure_oscillation)) {
    diagnosticFlags.push("pure_oscillation");
  }
  if (perCreature.some((c) => c.host_synthesized_per_tick)) {
    diagnosticFlags.push("host_synthesized_per_tick");
  }
  if (perCreature.some((c) => c.execution_mode === "host_policy")) {
    diagnosticFlags.push("host_policy_substituted");
  }
  if (customFnEnteredCount === 0) {
    diagnosticFlags.push("zero_custom_function_entries");
  }
  if (perCreature.some((c) => c.receipt_mismatch_count > 0 || c.event_receipt_inconsistent_count > 0)) {
    diagnosticFlags.push("receipt_mismatch");
  }
  if (perCreature.some((c) => c.return_claim_contradiction)) {
    diagnosticFlags.push("return_claim_contradiction");
  }

  const gates = {
    real_logos_execution: perCreature.every(
      (c) =>
        c.execution_mode === "logos_vm" &&
        c.logos_parse_ok === true &&
        !c.fault_occurred &&
        !c.host_synthesized_per_tick
    ),
    no_fuel_exhaustion: perCreature.every((c) => c.preempted_count === 0),
    receipt_and_replay_integrity:
      replayMatch &&
      perCreature.every(
        (c) =>
          c.receipt_mismatch_count === 0 &&
          c.event_receipt_inconsistent_count === 0 &&
          !c.return_claim_contradiction
      ),
    conservation_and_boundaries:
      conservation.ok && boundaryFreezeOk && egocentricOk,
    per_creature_autonomy_lifecycle: creatureTotal > 0 && creaturePasses === creatureTotal,
  };
  if (requireCustomFunctionEntry) {
    gates.custom_function_entry = customFnEnteredCount === creatureTotal;
  }

  const failedGates = Object.entries(gates)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);

  return {
    schema_version: SCHEMA_VERSION,
    redacted: true,
    layout_id: scenario.id,
    horizon,
    fuel,
    creature_passes: creaturePasses,
    creature_total: creatureTotal,
    alive_count: perCreature.filter((c) => c.alive).length,
    custom_function_entry_rate: creatureTotal > 0 ? round6(customFnEnteredCount / creatureTotal) : 0,
    repair_fingerprint: repairFp,
    complete_digest: fullDigest,
    label_invariant_digest: labelInvDigest,
    replay_match: replayMatch,
    conservation_ok: conservation.ok,
    conservation_violations: conservation.violations,
    boundary_freeze_ok: boundaryFreezeOk,
    egocentric_ok: egocentricOk,
    stats: canonicalize(state.stats),
    diagnostic_flags: diagnosticFlags,
    gates,
    failed_gates: failedGates,
    verdict: failedGates.length === 0 ? "ACCEPT" : "REJECT",
    creatures: perCreature,
  };
}

function permutations3(arr) {
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    for (let j = 0; j < arr.length; j++) {
      if (j === i) continue;
      for (let k = 0; k < arr.length; k++) {
        if (k === i || k === j) continue;
        out.push([arr[i], arr[j], arr[k]]);
      }
    }
  }
  return out;
}

function relabelScenario(scenario, newLabels) {
  const cfg = deepClone(scenario.config);
  const oldToNew = new Map();
  cfg.bodies.forEach((b, idx) => {
    oldToNew.set(b.id, newLabels[idx]);
    b.id = newLabels[idx];
  });
  for (const it of cfg.items || []) {
    if (it.holder && oldToNew.has(it.holder)) it.holder = oldToNew.get(it.holder);
  }
  return { ...scenario, config: cfg };
}

function padMapWithIsolatedStrip(scenario) {
  const cfg = deepClone(scenario.config);
  const w = cfg.map[0].length;
  const pad = "wwwwwggg";
  cfg.map = cfg.map.map((row) => row + pad);
  return { scenario: { ...scenario, config: cfg }, stripX: w + 6 };
}

function slotSummary(episode) {
  return episode.creatures.map((c) => ({
    slot: c.slot,
    alive: c.alive,
    berries_harvested: c.berries_harvested,
    berries_eaten: c.berries_eaten,
    effective_moves: c.effective_moves,
    final_S: c.final_S,
    final_E: c.final_E,
  }));
}

function auditSchedulingInvariance(runnerFn, scenario, actorSpecsForLabels, options = {}) {
  const perms = permutations3(["A", "B", "C"]);
  const digests = new Set();
  const slotSummaries = new Set();
  const reasonCodes = [];

  for (const labels of perms) {
    const pScenario = relabelScenario(scenario, labels);
    const pSpecs = actorSpecsForLabels(labels);
    const res = runnerFn(pScenario, pSpecs, options);
    digests.add(res.label_invariant_digest);
    slotSummaries.add(JSON.stringify(slotSummary(res)));
  }

  const slotOutcomeInvariance = slotSummaries.size === 1;
  if (digests.size !== 1) reasonCodes.push("label_permutation_digest_drift");
  if (!slotOutcomeInvariance) reasonCodes.push("label_permutation_outcome_drift");

  // Bystander injection check on identical padded map geometry (so view.tiles is unchanged)
  const { scenario: basePadded, stripX } = padMapWithIsolatedStrip(scenario);
  const primaryLabels = basePadded.config.bodies.map((b) => b.id);
  const baseRes = runnerFn(basePadded, actorSpecsForLabels(primaryLabels), options);

  const injectedScenario = deepClone(basePadded);
  const maxZ = injectedScenario.config.map.length - 1;
  injectedScenario.config.bodies.push(
    { id: "Z1_IDLE", x: stripX, z: 0, S: 90, E: 80 },
    { id: "Z2_DEAD", x: stripX, z: Math.min(2, maxZ), S: 10, E: 0 },
    { id: "Z3_IDLE", x: stripX, z: maxZ, S: 90, E: 80 }
  );
  const injectedSpecs = {
    ...actorSpecsForLabels(primaryLabels),
    Z1_IDLE: { mode: "logos_vm", lang: "py", source: "while True:\n    self.wait()" },
    Z2_DEAD: { mode: "logos_vm", lang: "py", source: "self.wait()" },
    Z3_IDLE: { mode: "logos_vm", lang: "py", source: "while True:\n    self.wait()" },
  };
  const injectedRes = runnerFn(injectedScenario, injectedSpecs, options);

  const primarySlots = new Set(baseRes.creatures.map((c) => c.slot));
  const basePrimary = JSON.stringify(slotSummary(baseRes));
  const injectedPrimary = JSON.stringify(
    slotSummary(injectedRes).filter((s) => primarySlots.has(s.slot))
  );
  const contentionMatch =
    baseRes.stats.harvestConflicts === injectedRes.stats.harvestConflicts &&
    baseRes.stats.moveConflicts === injectedRes.stats.moveConflicts;
  const bystanderInvariance = basePrimary === injectedPrimary && contentionMatch;
  if (!bystanderInvariance) reasonCodes.push("bystander_injection_drift");

  return {
    passed: digests.size === 1 && slotOutcomeInvariance && bystanderInvariance,
    permutation_count: perms.length,
    unique_label_invariant_digests: digests.size,
    slot_outcome_invariance: slotOutcomeInvariance,
    bystander_invariance: bystanderInvariance,
    bystander_contention_match: contentionMatch,
    reason_codes: reasonCodes,
  };
}

function checkMirrorAdaptation(episodes, mirrorPair) {
  if (!mirrorPair) return null;
  const a = episodes.find((e) => e.layout_id === mirrorPair.anchor);
  const b = episodes.find((e) => e.layout_id === mirrorPair.mirror);
  if (!a || !b) return null;
  let identicalMoveSequences = 0;
  for (let i = 0; i < Math.min(a.creatures.length, b.creatures.length); i++) {
    const seqA = a.creatures[i].effective_move_dirs;
    const seqB = b.creatures[i].effective_move_dirs;
    if (seqA.length > 0 && seqA === seqB) identicalMoveSequences += 1;
  }
  const passed =
    b.creature_passes === b.creature_total &&
    !(a.creature_passes === a.creature_total && b.creature_passes < b.creature_total) &&
    identicalMoveSequences === 0;
  return {
    anchor_layout_id: mirrorPair.anchor,
    mirror_layout_id: mirrorPair.mirror,
    anchor_passes: `${a.creature_passes}/${a.creature_total}`,
    mirror_passes: `${b.creature_passes}/${b.creature_total}`,
    identical_move_sequences: identicalMoveSequences,
    passed,
  };
}

function auditSuite(scenarios, actorSpecsForScenario, options = {}) {
  const episodes = scenarios.map((sc) =>
    runAuditedEpisode(sc, actorSpecsForScenario(sc), options)
  );
  const anchorLayoutId = options.anchorLayoutId || (scenarios[0] ? scenarios[0].id : null);
  const transfer = analyzeCrossLayoutTransfer(episodes, {
    anchorLayoutId,
    minPracticalDelta: options.minPracticalDelta ?? MIN_PRACTICAL_DELTA,
  });

  let invariance = null;
  if (!options.skipInvariance && scenarios.length > 0) {
    const anchorScenario = scenarios.find((s) => s.id === anchorLayoutId) || scenarios[0];
    invariance = auditSchedulingInvariance(
      runAuditedEpisode,
      anchorScenario,
      (labels) => actorSpecsForScenario(anchorScenario, labels),
      options
    );
  }

  const mirrorCheck = checkMirrorAdaptation(episodes, options.mirrorPair || null);

  const failedGates = [];
  for (const ep of episodes) {
    for (const fg of ep.failed_gates) {
      const key = `${ep.layout_id}:${fg}`;
      if (!failedGates.includes(key)) failedGates.push(key);
    }
  }
  if (transfer.transfer_status === "collapse") failedGates.push("cross_layout_transfer:collapse");
  if (invariance && !invariance.passed) failedGates.push("scheduling_invariance");
  if (mirrorCheck && !mirrorCheck.passed) failedGates.push("mirror_adaptation");

  const diagnosticFlags = [...new Set(episodes.flatMap((e) => e.diagnostic_flags))];

  return {
    schema_version: SCHEMA_VERSION,
    redacted: true,
    anchor_layout_id: anchorLayoutId,
    min_practical_delta: options.minPracticalDelta ?? MIN_PRACTICAL_DELTA,
    episode_count: episodes.length,
    episodes_passed: episodes.filter((e) => e.verdict === "ACCEPT").length,
    verdict: failedGates.length === 0 ? "ACCEPT" : "REJECT",
    failed_gates: failedGates,
    diagnostic_flags: diagnosticFlags,
    transfer,
    invariance,
    mirror_check: mirrorCheck,
    episodes,
  };
}

module.exports = {
  SCHEMA_VERSION,
  DEFAULT_FUEL,
  sourceStructureSummary,
  classifyErrorCategory,
  runAuditedEpisode,
  auditSchedulingInvariance,
  auditSuite,
  relabelScenario,
};
