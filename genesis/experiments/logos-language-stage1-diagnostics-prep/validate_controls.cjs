// Offline validation of the small observation prototype against the existing
// 12 reference witnesses (T1-T6 x py/js) and 12 public negative controls.
// No network, no model calls, no frozen-file changes; output is redacted (no raw source).
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const evalWorld = require(path.join(__dirname, "..", "logos-language-stage1-prep", "eval_world.cjs"));
const { observeProgram } = require(path.join(__dirname, "observe_program.cjs"));

const PREV_RESULTS = path.join(__dirname, "..", "logos-language-stage1-noaction-audit", "results.json");

const PARITY_FIELDS = [
  "logosParseOk",
  "parseError",
  "stdJsSyntaxOk",
  "stdJsSyntaxError",
  "execClean",
  "preemptedCount",
  "faultError",
  "procStatus",
  "returnValue",
  "oracleOk",
  "oraclePass",
  "oracleDetail",
  "repairFingerprint",
  "fullStateDigest",
  "replayMatch",
  "eventsSummary",
];

function projectBaseline(b) {
  const out = {};
  for (const k of PARITY_FIELDS) out[k] = b[k];
  return out;
}

function projectObserved(obs) {
  const e = obs.execution_evidence;
  return {
    logosParseOk: obs.logosParseOk,
    parseError: obs.parseError,
    stdJsSyntaxOk: obs.stdJsSyntaxOk,
    stdJsSyntaxError: obs.stdJsSyntaxError,
    execClean: e.exec_clean,
    preemptedCount: e.preempted_count,
    faultError: e.fault_error,
    procStatus: e.proc_status,
    returnValue: e.return_value,
    oracleOk: e.oracle_ok,
    oraclePass: e.oracle_pass,
    oracleDetail: e.oracle_detail,
    repairFingerprint: e.repair_fingerprint,
    fullStateDigest: e.full_state_digest,
    replayMatch: e.replay_match,
    eventsSummary: e.events_summary,
  };
}

function expectedFor(fx) {
  if (fx.kind === "witness") {
    return { action_class: "non_wait_call_observed", objective: "pass" };
  }
  switch (fx.mechanism) {
    case "entry_defined_but_not_called":
      return { action_class: "entry_not_invoked_no_action", objective: "fail" };
    case "called_function_returns_before_action":
      return {
        action_class: "computed_then_ended_no_action",
        subdetail: "called_function_returned_before_tangible_call",
        objective: "fail",
      };
    case "dynamic_condition_false_empty_view":
      return {
        action_class: "computed_then_ended_no_action",
        subdetail: "tangible_call_text_not_reached_or_condition_false",
        objective: "fail",
      };
    case "explicit_wait_every_tick":
      return { action_class: "explicit_wait_only", objective: "fail" };
    case "top_level_return_js_only":
    case "top_level_return_frozen_ast_parse_accepts":
      return {
        action_class: "computed_then_ended_no_action",
        subdetail: "top_level_return",
        objective: "fail",
      };
    default:
      throw new Error(`Unexpected negative-control mechanism: ${fx.mechanism}`);
  }
}

function buildFixtures() {
  const fixtures = [];
  for (const task of evalWorld.TASKS) {
    for (const lang of ["py", "js"]) {
      fixtures.push({
        id: `${task.id}_${lang}_witness`,
        kind: "witness",
        task_id: task.id,
        lang,
        code: lang === "py" ? task.witnessPy : task.witnessJs,
      });
    }
  }
  const previous = JSON.parse(fs.readFileSync(PREV_RESULTS, "utf8"));
  for (const control of previous.controls) {
    fixtures.push({
      id: control.id,
      kind: "negative_control",
      mechanism: control.mechanism,
      task_id: control.task_id,
      lang: control.lang,
      code: control.input_code,
    });
  }
  return fixtures;
}

function validateFixture(fx) {
  const baseline = evalWorld.evaluateProgram({ taskId: fx.task_id, lang: fx.lang, code: fx.code });
  const observed = observeProgram({ taskId: fx.task_id, lang: fx.lang, code: fx.code });
  const expected = expectedFor(fx);
  const failures = [];

  let parityMatch = true;
  try {
    assert.deepStrictEqual(projectObserved(observed), projectBaseline(baseline));
  } catch (err) {
    parityMatch = false;
    failures.push(`parity: ${err.message.split("\n")[0]}`);
  }

  const d = observed.diagnosis;
  if (d.action_class !== expected.action_class) {
    failures.push(`action_class expected ${expected.action_class}, got ${d.action_class}`);
  }
  if (expected.subdetail && d.subdetail !== expected.subdetail) {
    failures.push(`subdetail expected ${expected.subdetail}, got ${d.subdetail}`);
  }
  if (d.objective !== expected.objective) {
    failures.push(`objective expected ${expected.objective}, got ${d.objective}`);
  }
  if (observed.source_evidence.source_redacted !== true) {
    failures.push("source_evidence.source_redacted is not true");
  }
  if (Object.hasOwn(observed.source_evidence, "code") || Object.hasOwn(observed.source_evidence, "source")) {
    failures.push("source_evidence unexpectedly contains raw source");
  }
  if (observed.diagnosis.static_vs_execution_separated !== true) {
    failures.push("static_vs_execution_separated is not true");
  }

  const e = observed.execution_evidence;
  const s = observed.source_evidence;
  if (fx.kind === "witness") {
    if (!(e.non_wait_intents > 0)) failures.push("witness has no non-wait intents");
    if (!e.oracle_pass) failures.push("witness did not pass oracle");
  } else {
    if (e.non_wait_intents !== 0) failures.push("negative control has non-wait intents");
    if (e.oracle_pass) failures.push("negative control passed oracle");
    if (fx.mechanism === "entry_defined_but_not_called") {
      if (!(s.static_tangible_call_count > 0)) failures.push("entry_not_called lacks static tangible call");
      if (e.function_entries.length !== 0) failures.push("entry_not_called observed a function entry");
    }
    if (fx.mechanism === "called_function_returns_before_action") {
      if (e.function_entries.length === 0) failures.push("early_return observed no function entry");
      if (s.static_tangible_call_count !== 0) failures.push("early_return unexpectedly has static tangible call");
    }
    if (fx.mechanism === "dynamic_condition_false_empty_view") {
      if (!(s.static_tangible_call_count > 0)) failures.push("condition_false lacks static tangible call");
      if (e.function_entries.length !== 0) failures.push("condition_false observed a function entry");
    }
    if (fx.mechanism === "explicit_wait_every_tick") {
      if (!(e.explicit_wait_intents > 0)) failures.push("explicit_wait lacks explicit wait intents");
    }
    if (fx.mechanism.startsWith("top_level_return")) {
      if (e.proc_status !== "return") failures.push("top_level_return proc_status is not return");
      if (s.top_level_return_count !== 1) failures.push("top_level_return source count is not 1");
    }
  }

  return {
    id: fx.id,
    kind: fx.kind,
    mechanism: fx.mechanism || null,
    task_id: fx.task_id,
    lang: fx.lang,
    source_sha256: s.source_sha256,
    source_chars: s.source_chars,
    source_redacted: s.source_redacted,
    source_evidence: {
      function_definitions: s.function_definitions,
      top_level_statement_types: s.top_level_statement_types,
      top_level_non_funcdef_count: s.top_level_non_funcdef_count,
      top_level_return_count: s.top_level_return_count,
      static_self_call_counts: s.static_self_call_counts,
      static_tangible_call_count: s.static_tangible_call_count,
    },
    execution_evidence: {
      proc_status: e.proc_status,
      return_value: e.return_value,
      exec_clean: e.exec_clean,
      preempted_count: e.preempted_count,
      fault_error: e.fault_error,
      vm_steps: e.vm_steps,
      vm_yields: e.vm_yields,
      vm_resume_calls: e.vm_resume_calls,
      implicit_wait_ticks: e.implicit_wait_ticks,
      intents_by_vm_op: e.intents_by_vm_op,
      intents_by_kernel_op: e.intents_by_kernel_op,
      non_wait_intents: e.non_wait_intents,
      explicit_wait_intents: e.explicit_wait_intents,
      preempted_wait_intents: e.preempted_wait_intents,
      function_entries: e.function_entries,
      function_returns: e.function_returns,
      intent_trace: e.intent_trace,
      events_summary: e.events_summary,
      world_events_by_kind: e.world_events_by_kind,
      non_wait_world_events: e.non_wait_world_events,
      oracle_ok: e.oracle_ok,
      oracle_pass: e.oracle_pass,
      oracle_detail: e.oracle_detail,
      repair_fingerprint: e.repair_fingerprint,
      full_state_digest: e.full_state_digest,
      replay_match: e.replay_match,
    },
    diagnosis: d,
    expected,
    parity_match: parityMatch,
    expected_match: failures.length === 0,
    failures,
  };
}

function main() {
  const fixtures = buildFixtures();
  const results = fixtures.map(validateFixture);
  const witnesses = results.filter((r) => r.kind === "witness");
  const negatives = results.filter((r) => r.kind === "negative_control");
  const failures = results.flatMap((r) => r.failures.map((f) => `${r.id}: ${f}`));
  const report = {
    study: "LOGOS-STAGE1-DIAGNOSTICS-OFFLINE",
    network_calls: 0,
    frozen_files_modified: false,
    vm_modified: false,
    raw_source_in_output: false,
    parity_fields: PARITY_FIELDS,
    fixture_counts: { witnesses: witnesses.length, negative_controls: negatives.length, total: results.length },
    all_parity_match: results.every((r) => r.parity_match),
    all_expected_match: failures.length === 0,
    failures,
    results,
  };
  const outPath = process.argv[2] || path.join(__dirname, "validation.json");
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  const summary = {
    written: outPath,
    fixtures: report.fixture_counts,
    all_parity_match: report.all_parity_match,
    all_expected_match: report.all_expected_match,
    failure_count: failures.length,
  };
  process.stdout.write(JSON.stringify(summary) + "\n");
  if (failures.length > 0) process.exit(1);
}

if (require.main === module) main();

module.exports = { buildFixtures, validateFixture, expectedFor };
