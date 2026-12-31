// Automated zero-dependency CLI auditor for Project Demiurge 3-Creature stage acceptance.
// Supports: self-check, audit-bundle (plug-in for upcoming Astra commits), and audit-results.
// Provenance (per AGENTS.md):
// - Reuses digest_and_invariants.cjs, stats.cjs, auditor.cjs, and scenarios.cjs in this directory.
// - Original offline CLI audit tool; zero external dependencies, zero API calls, zero raw source leakage.
"use strict";

const fs = require("node:fs");
const {
  buildLayouts,
  MIRROR_PAIR,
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
const { runAuditedEpisode, auditSuite, SCHEMA_VERSION } = require("./auditor.cjs");
const {
  MIN_PRACTICAL_DELTA,
  wilsonCI,
  exactMcNemar,
  minDetectableDelta,
  analyzeCrossLayoutTransfer,
} = require("./stats.cjs");

const CANARY_TOKEN = "CANARY_PRIVATE_LITERAL_9917";

function parseArgs(argv) {
  const cmd = argv[0];
  const opts = {};
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--input" || arg === "--out") {
      opts[arg.slice(2)] = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { cmd, opts };
}

function writeOutput(obj, outPath) {
  const text = JSON.stringify(obj, null, 2) + "\n";
  if (outPath) fs.writeFileSync(outPath, text, "utf8");
  else process.stdout.write(text);
}

function runRedactionCanary() {
  const mini = {
    id: "canary_check",
    horizon: 3,
    config: {
      map: ["ggg", "ggg", "ggg"],
      visibility: 1,
      halfLife: 10,
      bodies: [
        { id: "A", x: 1, z: 1, S: 90, E: 50 },
        { id: "B", x: 0, z: 0, S: 90, E: 50 },
        { id: "C", x: 2, z: 2, S: 90, E: 50 },
      ],
    },
  };
  const r1 = runAuditedEpisode(mini, {
    A: {
      mode: "logos_vm",
      lang: "py",
      source: `def ${CANARY_TOKEN}():\n    return "${CANARY_TOKEN}"\nreturn ${CANARY_TOKEN}()`,
    },
    B: { mode: "logos_vm", lang: "py", source: `${CANARY_TOKEN}_undef()` },
    C: { mode: "logos_vm", lang: "py", source: `self.wait()` },
  });
  const leaked = JSON.stringify(r1).includes(CANARY_TOKEN);
  return { passed: !leaked, canary_absent: !leaked };
}

function runSelfCheck() {
  const layouts = buildLayouts();
  const posPy = buildPositiveReport(layouts, "py");
  const posJs = buildPositiveReport(layouts, "js");
  const digestParity = layouts.every((sc, i) => {
    return posPy.episodes[i].complete_digest === posJs.episodes[i].complete_digest;
  });

  const l1 = layouts[0];
  const nc1 = runNC1PseudoAutonomy(layouts);
  const nc2 = runNC2ScriptedSubstitution(l1);
  const nc3 = runNC3ActionCountOnly(l1);
  const nc4 = runNC4ProtagonistMasking(l1);
  const nc5 = runNC5FuelExhaustion(l1);
  const nc6 = runNC6FakeSuccessReceipt(l1);
  const nc7 = runNC7MissingHeldItemTypes();
  const nc8 = runNC8IdSchedulingBias(l1);
  const canary = runRedactionCanary();

  const ncChecks = {
    NC1_pseudo_autonomy: {
      caught:
        nc1.episodes[0].verdict === "ACCEPT" &&
        nc1.transfer.transfer_status === "collapse" &&
        nc1.mirror_check &&
        !nc1.mirror_check.passed &&
        nc1.verdict === "REJECT",
      l1_verdict: nc1.episodes[0].verdict,
      transfer_status: nc1.transfer.transfer_status,
      transfer_delta: nc1.transfer.transfer_delta,
      fisher_p: nc1.transfer.fisher_p_anchor_vs_transfer,
      mirror_passed: nc1.mirror_check ? nc1.mirror_check.passed : null,
      failed_gates: nc1.failed_gates,
    },
    NC2_scripted_substitution: {
      caught:
        nc2.nc2a.verdict === "REJECT" &&
        nc2.nc2a.failed_gates.includes("real_logos_execution") &&
        nc2.nc2a.diagnostic_flags.includes("host_policy_substituted") &&
        nc2.nc2b.verdict === "REJECT" &&
        nc2.nc2b.failed_gates.includes("real_logos_execution") &&
        nc2.nc2b.diagnostic_flags.includes("host_synthesized_per_tick"),
      nc2a_failed_gates: nc2.nc2a.failed_gates,
      nc2a_flags: nc2.nc2a.diagnostic_flags,
      nc2b_failed_gates: nc2.nc2b.failed_gates,
      nc2b_flags: nc2.nc2b.diagnostic_flags,
    },
    NC3_action_count_only: {
      caught:
        nc3.verdict === "REJECT" &&
        nc3.failed_gates.includes("per_creature_autonomy_lifecycle") &&
        nc3.diagnostic_flags.includes("action_count_without_lifecycle") &&
        nc3.diagnostic_flags.includes("pure_oscillation"),
      total_non_wait_intents: nc3.creatures.reduce((s, c) => s + c.non_wait_intents, 0),
      failed_gates: nc3.failed_gates,
      diagnostic_flags: nc3.diagnostic_flags,
    },
    NC4_protagonist_masking: {
      caught:
        nc4.verdict === "REJECT" &&
        nc4.failed_gates.includes("per_creature_autonomy_lifecycle") &&
        nc4.diagnostic_flags.includes("protagonist_masking"),
      alive_count: nc4.alive_count,
      creature_passes: `${nc4.creature_passes}/${nc4.creature_total}`,
      berries_harvested: nc4.stats.berriesHarvested,
      berries_consumed: nc4.stats.berriesConsumed,
      failed_gates: nc4.failed_gates,
      diagnostic_flags: nc4.diagnostic_flags,
    },
    NC5_fuel_exhaustion: {
      caught:
        nc5.nc5a.verdict === "REJECT" &&
        nc5.nc5a.failed_gates.includes("no_fuel_exhaustion") &&
        nc5.nc5b.verdict === "REJECT" &&
        nc5.nc5b.failed_gates.includes("no_fuel_exhaustion"),
      nc5a_preemptions: nc5.nc5a.creatures.map((c) => c.preempted_count),
      nc5b_preemptions: nc5.nc5b.creatures.map((c) => c.preempted_count),
      nc5b_harvests: nc5.nc5b.stats.berriesHarvested,
      baseline_harvests: nc5.baseline_harvests,
    },
    NC6_fake_success_receipt: {
      caught:
        nc6.nc6a.verdict === "REJECT" &&
        nc6.nc6a.failed_gates.includes("receipt_and_replay_integrity") &&
        nc6.nc6a.diagnostic_flags.includes("receipt_mismatch") &&
        nc6.nc6b.verdict === "REJECT" &&
        nc6.nc6b.failed_gates.includes("receipt_and_replay_integrity") &&
        nc6.nc6b.diagnostic_flags.includes("return_claim_contradiction"),
      nc6a_failed_gates: nc6.nc6a.failed_gates,
      nc6a_flags: nc6.nc6a.diagnostic_flags,
      nc6b_failed_gates: nc6.nc6b.failed_gates,
      nc6b_flags: nc6.nc6b.diagnostic_flags,
    },
    NC7_missing_held_item_types: {
      caught: (() => {
        const picker = nc7.nc7b.creatures.find((c) => c.slot === "S(2,1)");
        return (
          nc7.nc7a_collision_swap.repair_fp_equal &&
          !nc7.nc7a_collision_swap.complete_digest_equal &&
          nc7.nc7a_collision_berry_vs_stick.repair_fp_equal &&
          !nc7.nc7a_collision_berry_vs_stick.complete_digest_equal &&
          nc7.nc7b.verdict === "REJECT" &&
          Boolean(picker) &&
          picker.held_types.includes("stick") &&
          picker.berries_harvested === 0
        );
      })(),
      collision_swap: nc7.nc7a_collision_swap,
      collision_berry_vs_stick: nc7.nc7a_collision_berry_vs_stick,
      nc7b_picker_held_types: nc7.nc7b.creatures.find((c) => c.slot === "S(2,1)").held_types,
      nc7b_failed_gates: nc7.nc7b.failed_gates,
    },
    NC8_id_scheduling_bias: {
      caught:
        nc8.clean.passed &&
        !nc8.biased.passed &&
        nc8.biased.unique_label_invariant_digests > 1 &&
        !nc8.biased.bystander_invariance,
      clean: nc8.clean,
      biased: nc8.biased,
    },
  };

  const allNcCaught = Object.values(ncChecks).every((x) => x.caught);
  const ok =
    posPy.verdict === "ACCEPT" &&
    posJs.verdict === "ACCEPT" &&
    digestParity &&
    allNcCaught &&
    canary.passed;

  return {
    schema_version: SCHEMA_VERSION,
    command: "self-check",
    redacted: true,
    ok,
    positive_py: {
      verdict: posPy.verdict,
      episodes_passed: `${posPy.episodes_passed}/${posPy.episode_count}`,
      creature_ci: posPy.transfer.overall_creature_ci,
      custom_function_entry_rates: posPy.episodes.map((e) => e.custom_function_entry_rate),
      max_tick_fuel_used: posPy.episodes.map((e) =>
        Math.max(...e.creatures.map((c) => c.max_tick_fuel_used))
      ),
      invariance_passed: posPy.invariance.passed,
      mirror_passed: posPy.mirror_check.passed,
      digests: posPy.episodes.map((e) => ({ layout_id: e.layout_id, complete_digest: e.complete_digest })),
      contention: posPy.episodes.map((e) => ({
        layout_id: e.layout_id,
        moveConflicts: e.stats.moveConflicts,
        harvestConflicts: e.stats.harvestConflicts,
      })),
    },
    positive_js: {
      verdict: posJs.verdict,
      episodes_passed: `${posJs.episodes_passed}/${posJs.episode_count}`,
      creature_ci: posJs.transfer.overall_creature_ci,
      invariance_passed: posJs.invariance.passed,
      mirror_passed: posJs.mirror_check.passed,
    },
    py_js_digest_parity: digestParity,
    negative_controls: ncChecks,
    redaction_canary: canary,
  };
}

function runAuditBundle(inputPath) {
  const bundle = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  if (!bundle || !Array.isArray(bundle.layouts) || bundle.layouts.length === 0) {
    throw new Error("Bundle JSON must contain a non-empty 'layouts' array");
  }
  const scenarios = bundle.layouts.map((l) => ({
    id: l.id,
    horizon: l.horizon ?? 24,
    config: l.config,
  }));
  const actorMapById = new Map(bundle.layouts.map((l) => [l.id, l.actors || {}]));
  const report = auditSuite(
    scenarios,
    (scenario, labelsOverride) => {
      const origActors = actorMapById.get(scenario.id) || {};
      const origIds = Object.keys(origActors);
      if (!labelsOverride) return origActors;
      const mapped = {};
      labelsOverride.forEach((lbl, idx) => {
        const srcKey = origIds[idx] || origIds[0];
        mapped[lbl] = origActors[srcKey];
      });
      return mapped;
    },
    {
      anchorLayoutId: bundle.anchor_layout_id || scenarios[0].id,
      mirrorPair: bundle.mirror_pair || null,
      fuel: bundle.fuel ?? 512,
      maxTicksPerWake: bundle.max_ticks_per_wake,
      maxWakes: bundle.max_wakes ?? 1,
      requireCustomFunctionEntry: Boolean(bundle.require_custom_function_entry),
      skipInvariance: Boolean(bundle.skip_invariance),
      minPracticalDelta: bundle.min_practical_delta ?? MIN_PRACTICAL_DELTA,
    }
  );
  return { command: "audit-bundle", ...report };
}

function runAuditResults(inputPath) {
  const data = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  if (Array.isArray(data.layouts)) {
    const transfer = analyzeCrossLayoutTransfer(data.layouts, {
      anchorLayoutId: data.anchor_layout_id || null,
      minPracticalDelta: data.min_practical_delta ?? MIN_PRACTICAL_DELTA,
    });
    return {
      schema_version: SCHEMA_VERSION,
      command: "audit-results",
      format: "multicreature_layouts",
      redacted: true,
      transfer,
    };
  }
  if (!Array.isArray(data.rows)) {
    throw new Error("Unsupported results JSON format (expected 'rows' or 'layouts')");
  }

  const returned = data.rows.filter((r) => r.http === 200 || r.parsed !== undefined);
  const unresolved = data.rows.filter((r) => r.status === "unresolved_reserved").length;
  const distinctTasks = [...new Set(returned.map((r) => r.task))].sort();
  const goalPasses = returned.filter((r) => r.goal === true).length;
  const nonWaitCount = returned.filter((r) => (r.world_non_wait || 0) > 0).length;
  const customFnEntriesZero = returned.filter((r) => (r.entries || 0) === 0).length;

  // Group complete baseline/cue pairs by (task, arm)
  const groups = new Map();
  for (const r of returned) {
    const key = `${r.task}::${r.arm}`;
    if (!groups.has(key)) groups.set(key, {});
    groups.get(key)[r.cue ? "cue" : "baseline"] = r;
  }
  let completePairs = 0;
  let baselineGoalWins = 0;
  let cueGoalWins = 0;
  let bothGoalPass = 0;
  let baselineOnly = 0;
  let cueOnly = 0;
  let neitherPass = 0;
  const pairTasks = new Set();

  for (const [, pair] of groups.entries()) {
    if (pair.baseline && pair.cue) {
      completePairs += 1;
      pairTasks.add(pair.baseline.task);
      const b = Boolean(pair.baseline.goal);
      const c = Boolean(pair.cue.goal);
      if (b) baselineGoalWins += 1;
      if (c) cueGoalWins += 1;
      if (b && c) bothGoalPass += 1;
      else if (!b && c) cueOnly += 1;
      else if (b && !c) baselineOnly += 1;
      else neitherPass += 1;
    }
  }

  const mcnemar = exactMcNemar(cueOnly, baselineOnly);
  return {
    schema_version: SCHEMA_VERSION,
    command: "audit-results",
    format: "paired_behavior_validation",
    redacted: true,
    total_rows: data.rows.length,
    returned_rows: returned.length,
    unresolved_rows: unresolved,
    distinct_tasks_returned: distinctTasks,
    distinct_tasks_in_complete_pairs: [...pairTasks].sort(),
    goal_ci: wilsonCI(goalPasses, returned.length),
    non_wait_world_action_ci: wilsonCI(nonWaitCount, returned.length),
    custom_function_entries_zero_count: customFnEntriesZero,
    custom_function_entry_rate: returned.length > 0 ? Math.round(((returned.length - customFnEntriesZero) / returned.length) * 1e6) / 1e6 : 0,
    complete_pairs: completePairs,
    paired_goal_breakdown: {
      baseline_pass: baselineGoalWins,
      cue_pass: cueGoalWins,
      both_pass: bothGoalPass,
      cue_only: cueOnly,
      baseline_only: baselineOnly,
      neither_pass: neitherPass,
    },
    mcnemar_exact: mcnemar,
    min_practical_delta: MIN_PRACTICAL_DELTA,
    mde_unpaired_reference: minDetectableDelta(completePairs, 0.25, 0.05),
    autonomy_note:
      customFnEntriesZero === returned.length
        ? "zero_custom_function_entries_across_all_returned_rows"
        : "partial_or_present_custom_function_entries",
  };
}

if (require.main === module) {
  try {
    const { cmd, opts } = parseArgs(process.argv.slice(2));
    if (cmd === "self-check") {
      const res = runSelfCheck();
      writeOutput(res, opts.out);
      process.exit(res.ok ? 0 : 1);
    } else if (cmd === "audit-bundle") {
      if (!opts.input) throw new Error("--input is required for audit-bundle");
      const res = runAuditBundle(opts.input);
      writeOutput(res, opts.out);
      process.exit(res.verdict === "ACCEPT" ? 0 : 1);
    } else if (cmd === "audit-results") {
      if (!opts.input) throw new Error("--input is required for audit-results");
      const res = runAuditResults(opts.input);
      writeOutput(res, opts.out);
      process.exit(0);
    } else {
      process.stderr.write("Usage: node cli.cjs <self-check|audit-bundle|audit-results> [--input <file>] [--out <file>]\n");
      process.exit(2);
    }
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  }
}

module.exports = { runSelfCheck, runAuditBundle, runAuditResults, runRedactionCanary, CANARY_TOKEN };
