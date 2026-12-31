// Independent verification suite for the 3-Creature offline audit engine,
// 4-layout transfer baseline, 8 high-discrimination negative controls, legal boundaries,
// redaction canary, and CLI subcommands.
// Provenance (per AGENTS.md):
// - Reuses unmodified repair/sim.cjs (480c9695), adapter.cjs (f63fd713), and logos-creature-boundary (040f092b).
// - Original offline test suite; zero external dependencies, zero API calls.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const repairSim = require("../creature-bootstrap-repair/sim.cjs");
const { projectView } = require("../creature-logos-integration-audit/adapter.cjs");
const { completeStateDigest, verifyIndependentConservation } = require("./digest_and_invariants.cjs");
const { wilsonCI, exactMcNemar, fisherExact2x2, analyzeCrossLayoutTransfer } = require("./stats.cjs");
const {
  buildLayouts,
  AUTONOMOUS_FORAGER_PY,
  buildPositiveReport,
  runNC1PseudoAutonomy,
  runNC2ScriptedSubstitution,
  runNC3ActionCountOnly,
  runNC4ProtagonistMasking,
  runNC5FuelExhaustion,
  runNC6FakeSuccessReceipt,
  runNC7MissingHeldItemTypes,
  runNC8IdSchedulingBias,
} = require("./scenarios.cjs");
const { runRedactionCanary, CANARY_TOKEN } = require("./cli.cjs");

const CLI_PATH = path.join(__dirname, "cli.cjs");
const RESULTS_9EFF = path.join(__dirname, "..", "logos-behavior-validation", "RESULTS_REDACTED.json");

test("1. Baseline facts from 9eff8c16 RESULTS_REDACTED.json verify exact pairs, tasks, and 0/9 entries", () => {
  const out = execFileSync(process.execPath, [CLI_PATH, "audit-results", "--input", RESULTS_9EFF], {
    encoding: "utf8",
  });
  const res = JSON.parse(out);
  assert.equal(res.total_rows, 10);
  assert.equal(res.returned_rows, 9);
  assert.equal(res.unresolved_rows, 1);
  assert.equal(res.complete_pairs, 4);
  assert.deepEqual(res.distinct_tasks_in_complete_pairs, ["T1", "T2", "T3"]);
  assert.equal(res.custom_function_entries_zero_count, 9);
  assert.equal(res.custom_function_entry_rate, 0);
  assert.equal(res.paired_goal_breakdown.baseline_pass, 1);
  assert.equal(res.paired_goal_breakdown.cue_pass, 4);
  assert.equal(res.paired_goal_breakdown.cue_only, 3);
  assert.equal(res.paired_goal_breakdown.baseline_only, 0);
  assert.equal(res.mcnemar_exact.pValue, 0.25);
});

test("2. Positive controls PY & JS pass 4 layouts (12/12), exact digest parity, 0 preemptions, real contention", () => {
  const layouts = buildLayouts();
  const py = buildPositiveReport(layouts, "py");
  const js = buildPositiveReport(layouts, "js");
  assert.equal(py.verdict, "ACCEPT", `PY failed gates: ${JSON.stringify(py.failed_gates)}`);
  assert.equal(js.verdict, "ACCEPT", `JS failed gates: ${JSON.stringify(js.failed_gates)}`);
  assert.equal(py.episodes_passed, 4);
  assert.equal(js.episodes_passed, 4);
  assert.equal(py.transfer.overall_creature_ci.k, 12);
  assert.equal(py.transfer.overall_creature_ci.n, 12);
  assert.equal(py.transfer.transfer_status, "pass");
  assert.equal(py.invariance.passed, true);
  assert.equal(py.mirror_check.passed, true);
  assert.equal(js.invariance.passed, true);
  assert.equal(js.mirror_check.passed, true);

  let totalContention = 0;
  for (let i = 0; i < layouts.length; i++) {
    assert.equal(py.episodes[i].complete_digest, js.episodes[i].complete_digest);
    assert.equal(py.episodes[i].replay_match, true);
    assert.equal(py.episodes[i].conservation_ok, true);
    assert.equal(py.episodes[i].custom_function_entry_rate, 1);
    for (const c of py.episodes[i].creatures) {
      assert.equal(c.preempted_count, 0);
      assert.ok(c.custom_function_entries > 0);
    }
    totalContention += py.episodes[i].stats.moveConflicts + py.episodes[i].stats.harvestConflicts;
  }
  assert.ok(totalContention > 0, "Expected real contention across the 4-layout suite");
});

test("3. NC-1 pseudo-autonomy passes L1 completely yet collapses on transfer layouts & mirror check", () => {
  const nc1 = runNC1PseudoAutonomy(buildLayouts());
  assert.equal(nc1.episodes[0].verdict, "ACCEPT");
  assert.equal(nc1.episodes[0].creature_passes, 3);
  assert.equal(nc1.verdict, "REJECT");
  assert.equal(nc1.transfer.transfer_status, "collapse");
  assert.ok(nc1.transfer.transfer_delta <= -0.03);
  assert.equal(nc1.mirror_check.passed, false);
  assert.ok(nc1.failed_gates.includes("cross_layout_transfer:collapse"));
  assert.ok(nc1.failed_gates.includes("mirror_adaptation"));
});

test("4. NC-2 scripted substitution catches both raw host policy and per-tick LOGOS emitter", () => {
  const l1 = buildLayouts()[0];
  const { nc2a, nc2b } = runNC2ScriptedSubstitution(l1);
  assert.equal(nc2a.verdict, "REJECT");
  assert.ok(nc2a.failed_gates.includes("real_logos_execution"));
  assert.ok(nc2a.diagnostic_flags.includes("host_policy_substituted"));
  assert.equal(nc2b.verdict, "REJECT");
  assert.ok(nc2b.failed_gates.includes("real_logos_execution"));
  assert.ok(nc2b.diagnostic_flags.includes("host_synthesized_per_tick"));
});

test("5. NC-3 action-count-only oscillating programs caught despite high non-wait intent volume", () => {
  const l1 = buildLayouts()[0];
  const nc3 = runNC3ActionCountOnly(l1);
  assert.equal(nc3.verdict, "REJECT");
  const totalIntents = nc3.creatures.reduce((s, c) => s + c.non_wait_intents, 0);
  assert.ok(totalIntents >= 30);
  assert.ok(nc3.failed_gates.includes("per_creature_autonomy_lifecycle"));
  assert.ok(nc3.diagnostic_flags.includes("action_count_without_lifecycle"));
  assert.ok(nc3.diagnostic_flags.includes("pure_oscillation"));
});

test("6. NC-4 protagonist masking caught despite 3/3 alive and healthy aggregate harvest/eat totals", () => {
  const l1 = buildLayouts()[0];
  const nc4 = runNC4ProtagonistMasking(l1);
  assert.equal(nc4.verdict, "REJECT");
  assert.equal(nc4.alive_count, 3);
  assert.ok(nc4.stats.berriesHarvested >= 3);
  assert.ok(nc4.stats.berriesConsumed >= 2);
  assert.equal(nc4.creature_passes, 1);
  assert.ok(nc4.failed_gates.includes("per_creature_autonomy_lifecycle"));
  assert.ok(nc4.diagnostic_flags.includes("protagonist_masking"));
  const classes = nc4.creatures.map((c) => c.action_class).sort();
  assert.ok(classes.includes("entry_not_invoked_no_action"));
  assert.ok(classes.includes("explicit_wait_only"));
});

test("7. NC-5 fuel exhaustion catches hidden preemption and tight-fuel degradation", () => {
  const l1 = buildLayouts()[0];
  const { nc5a, nc5b, baseline_harvests } = runNC5FuelExhaustion(l1);
  assert.equal(nc5a.verdict, "REJECT");
  assert.ok(nc5a.failed_gates.includes("no_fuel_exhaustion"));
  assert.ok(nc5a.creatures.some((c) => c.preempted_count > 0));
  assert.equal(nc5b.verdict, "REJECT");
  assert.ok(nc5b.failed_gates.includes("no_fuel_exhaustion"));
  assert.ok(nc5b.creatures.some((c) => c.preempted_count > 0));
  assert.ok(nc5b.stats.berriesHarvested < baseline_harvests);
});

test("8. NC-6 fake success receipt catches both tampered settlement receipt and forged return claim", () => {
  const l1 = buildLayouts()[0];
  const { nc6a, nc6b } = runNC6FakeSuccessReceipt(l1);
  assert.equal(nc6a.verdict, "REJECT");
  assert.ok(nc6a.failed_gates.includes("receipt_and_replay_integrity"));
  assert.ok(nc6a.diagnostic_flags.includes("receipt_mismatch"));
  assert.equal(nc6b.verdict, "REJECT");
  assert.ok(nc6b.failed_gates.includes("receipt_and_replay_integrity"));
  assert.ok(nc6b.diagnostic_flags.includes("return_claim_contradiction"));
});

test("9. NC-7 missing held-item types proves repairSim.fingerprint collision and catches stick pickup", () => {
  const res = runNC7MissingHeldItemTypes();
  assert.equal(res.nc7a_collision_swap.repair_fp_equal, true);
  assert.equal(res.nc7a_collision_swap.complete_digest_equal, false);
  assert.equal(res.nc7a_collision_berry_vs_stick.repair_fp_equal, true);
  assert.equal(res.nc7a_collision_berry_vs_stick.complete_digest_equal, false);
  assert.equal(res.nc7b.verdict, "REJECT");
  const picker = res.nc7b.creatures.find((c) => c.slot === "S(2,1)");
  assert.ok(picker);
  assert.deepEqual(picker.held_types, ["stick"]);
  assert.equal(picker.berries_harvested, 0);
});

test("10. NC-8 ID scheduling bias catches alphabetical/bystander runner while repair/sim.cjs passes 6/6", () => {
  const l1 = buildLayouts()[0];
  const { clean, biased } = runNC8IdSchedulingBias(l1);
  assert.equal(clean.passed, true);
  assert.equal(clean.permutation_count, 6);
  assert.equal(clean.unique_label_invariant_digests, 1);
  assert.equal(clean.bystander_invariance, true);
  assert.equal(biased.passed, false);
  assert.ok(biased.unique_label_invariant_digests > 1);
  assert.equal(biased.bystander_invariance, false);
});

test("11. Stats exactness, 3% noise floor, legal boundaries, conservation, and redaction canary", () => {
  assert.equal(exactMcNemar(3, 0).pValue, 0.25);
  assert.equal(fisherExact2x2(3, 0, 0, 9).toFixed(4), "0.0045");
  const ci = wilsonCI(12, 12);
  assert.equal(ci.rate, 1);
  assert.ok(ci.low > 0.7 && ci.high === 1);

  const noise = analyzeCrossLayoutTransfer(
    [
      { layout_id: "A", creature_passes: 50, creature_total: 50 },
      { layout_id: "B", creature_passes: 49, creature_total: 50 },
    ],
    { anchorLayoutId: "A" }
  );
  assert.equal(noise.within_noise_floor, true);
  assert.equal(noise.transfer_status, "within_noise_floor_no_optimization");

  // Legal boundary checks: vis=0 blind move opacity, grants=false 0 E refusal, deep-freeze, S=10.0001 vs S<=10
  const cfg = {
    map: ["ggwgggg", "ggbgggg", "ggwgggg"],
    visibility: 0,
    tactileSense: false,
    halfLife: 10,
    bodies: [
      { id: "A", x: 1, z: 1, S: 10.0001, E: 0.00025 },
      { id: "B", x: 3, z: 1, S: 90, E: 50, grants: { harvest: false } },
      { id: "C", x: 5, z: 1, S: 10, E: 50 },
    ],
    bushes: [{ id: "b1", x: 4, z: 1, berries: 1, max: 1 }],
  };
  const st = repairSim.createWorld(cfg);
  assert.equal(st.bodies.get("A").alive, true);
  assert.ok(st.bodies.get("A").C > 0);
  assert.equal(st.bodies.get("C").alive, false);
  const obsB = repairSim.observe(st, "B");
  assert.equal(Object.isFrozen(obsB), true);
  assert.equal(Object.isFrozen(projectView(obsB, { x: 3, z: 1 })), true);
  repairSim.stepTick(st, {
    A: () => ({ op: "wait" }),
    B: () => ({ op: "harvest", dir: "east" }),
  });
  assert.equal(st.bodies.get("B").lastResult.reason, "unauthorized");
  assert.equal(st.bodies.get("B").E, 50);
  assert.equal(verifyIndependentConservation(st, cfg).ok, true);

  // Redaction canary
  const canary = runRedactionCanary();
  assert.equal(canary.passed, true);
  assert.equal(canary.canary_absent, true);
});

test("12. CLI self-check and audit-bundle accept/reject end-to-end", () => {
  const selfOut = execFileSync(process.execPath, [CLI_PATH, "self-check"], { encoding: "utf8" });
  const selfJson = JSON.parse(selfOut);
  assert.equal(selfJson.ok, true);
  assert.equal(selfJson.py_js_digest_parity, true);
  assert.equal(selfOut.includes(CANARY_TOKEN), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "demiurge-audit-cli-"));
  const acceptFile = path.join(tmpDir, "accept.json");
  const rejectFile = path.join(tmpDir, "reject.json");
  try {
    const layouts = buildLayouts();
    const acceptBundle = {
      anchor_layout_id: "L1_shared_chokepoint",
      mirror_pair: { anchor: "L1_shared_chokepoint", mirror: "L2_mirrored_transfer" },
      require_custom_function_entry: true,
      layouts: layouts.map((l) => ({
        ...l,
        actors: {
          A: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
          B: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
          C: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
        },
      })),
    };
    fs.writeFileSync(acceptFile, JSON.stringify(acceptBundle), "utf8");
    const accOut = execFileSync(process.execPath, [CLI_PATH, "audit-bundle", "--input", acceptFile], {
      encoding: "utf8",
    });
    assert.equal(JSON.parse(accOut).verdict, "ACCEPT");

    const rejectBundle = {
      anchor_layout_id: "L1_shared_chokepoint",
      layouts: [
        {
          ...layouts[0],
          actors: {
            A: { mode: "logos_vm", lang: "py", source: AUTONOMOUS_FORAGER_PY },
            B: { mode: "logos_vm", lang: "py", source: "def unused():\n    self.move('east')" },
            C: { mode: "logos_vm", lang: "py", source: "while True:\n    self.wait()" },
          },
        },
      ],
    };
    fs.writeFileSync(rejectFile, JSON.stringify(rejectBundle), "utf8");
    let rejectedStatus = 0;
    let rejectJson = null;
    try {
      execFileSync(process.execPath, [CLI_PATH, "audit-bundle", "--input", rejectFile], {
        encoding: "utf8",
      });
    } catch (err) {
      rejectedStatus = err.status;
      rejectJson = JSON.parse(err.stdout);
    }
    assert.equal(rejectedStatus, 1);
    assert.equal(rejectJson.verdict, "REJECT");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
