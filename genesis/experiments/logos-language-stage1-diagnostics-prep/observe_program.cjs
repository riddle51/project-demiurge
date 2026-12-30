// Small offline observation prototype for LOGOS Stage 1 diagnostics.
// Reads a private source file, runs the frozen VM/parser/world without editing them,
// and emits a PRIVATE diagnostic record. No full source field is emitted, but identifiers, return values and errors may contain source-derived text. Publication requires review.
// Provenance: independent offline helper adapted from the frozen evaluation loop in
// genesis/experiments/logos-language-stage1-prep/eval_world.cjs (a465272); no frozen file is modified.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const evalWorld = require(path.join(__dirname, "..", "logos-language-stage1-prep", "eval_world.cjs"));
const repairSim = require(path.join(__dirname, "..", "creature-bootstrap-repair", "sim.cjs"));
const { projectView, translateIntent, normalizeReceipt } = require(path.join(__dirname, "..", "creature-logos-integration-audit", "adapter.cjs"));
const logosVm = require(path.join(__dirname, "..", "logos-creature-boundary", "vm.cjs"));
const { parsePy } = require(path.join(__dirname, "..", "logos-creature-boundary", "parse_py.cjs"));
const { parseJs } = require(path.join(__dirname, "..", "logos-creature-boundary", "parse_js.cjs"));

const TANGIBLE_SELF_METHODS = ["move", "take", "eat", "wait"];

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

function sourceEvidenceFromAst(ast) {
  const functionDefinitions = [];
  const topLevelTypes = [];
  const staticSelfCalls = {};
  for (const stmt of ast.body) {
    topLevelTypes.push(stmt.type);
    if (stmt.type === "FuncDef") functionDefinitions.push(stmt.name);
  }
  walkAst(ast, (node) => {
    if (
      node.type === "Call" &&
      node.callee &&
      node.callee.type === "Attr" &&
      node.callee.object &&
      node.callee.object.type === "Name" &&
      node.callee.object.id === "self"
    ) {
      const name = node.callee.attr;
      staticSelfCalls[name] = (staticSelfCalls[name] || 0) + 1;
    }
  });
  const topLevelNonFuncDef = topLevelTypes.filter((t) => t !== "FuncDef").length;
  return {
    function_definitions: functionDefinitions,
    top_level_statement_types: topLevelTypes,
    top_level_non_funcdef_count: topLevelNonFuncDef,
    top_level_return_count: topLevelTypes.filter((t) => t === "Return").length,
    static_self_call_counts: staticSelfCalls,
    static_self_call_total: Object.values(staticSelfCalls).reduce((a, b) => a + b, 0),
    static_tangible_call_count: TANGIBLE_SELF_METHODS.reduce((sum, name) => sum + (staticSelfCalls[name] || 0), 0),
  };
}

function instrumentFrames(proc, observation) {
  const frames = proc.frames;
  const originalPush = frames.push.bind(frames);
  const originalPop = frames.pop.bind(frames);
  frames.push = (...args) => {
    for (const frame of args) {
      if (frame && frame.fnIdx >= 0) {
        const fn = proc.compiled.functions[frame.fnIdx];
        observation.function_entries.push({ fnIdx: frame.fnIdx, name: fn ? fn.name : null });
      }
    }
    return originalPush(...args);
  };
  frames.pop = () => {
    const top = frames[frames.length - 1];
    if (top && top.fnIdx >= 0) {
      const fn = proc.compiled.functions[top.fnIdx];
      observation.function_returns.push({ fnIdx: top.fnIdx, name: fn ? fn.name : null });
    }
    return originalPop();
  };
}

function countByKind(events) {
  const out = {};
  for (const event of events) out[event.kind] = (out[event.kind] || 0) + 1;
  return out;
}

function diagnose(sourceEvidence, executionEvidence, logosParseOk) {
  if (!logosParseOk) {
    return {
      action_class: "parse_error",
      objective: "not_run",
      subdetail: "parse_error",
      static_vs_execution_separated: true,
    };
  }
  const objective = executionEvidence.oracle_pass
    ? "pass"
    : executionEvidence.oracle_ok
      ? "oracle_ok_but_unscored"
      : "fail";
  if (executionEvidence.fault_error) {
    return { action_class: "execution_fault", objective, subdetail: "vm_fault", static_vs_execution_separated: true };
  }
  if (executionEvidence.non_wait_intents > 0) {
    return {
      action_class: "non_wait_call_observed",
      objective,
      subdetail: executionEvidence.explicit_wait_intents > 0 ? "non_wait_with_explicit_wait" : "non_wait_calls",
      static_vs_execution_separated: true,
    };
  }
  if (executionEvidence.explicit_wait_intents > 0) {
    return { action_class: "explicit_wait_only", objective, subdetail: "explicit_self_wait", static_vs_execution_separated: true };
  }
  if (executionEvidence.preempted_wait_intents > 0) {
    return { action_class: "preempted_no_tangible_call", objective, subdetail: "fuel_preemption_wait", static_vs_execution_separated: true };
  }
  const onlyDefinitions =
    sourceEvidence.top_level_non_funcdef_count === 0 && sourceEvidence.function_definitions.length > 0;
  if (onlyDefinitions && executionEvidence.function_entries.length === 0) {
    return {
      action_class: "entry_not_invoked_no_action",
      objective,
      subdetail: "only_function_definitions_main_halt",
      static_vs_execution_separated: true,
    };
  }
  let subdetail = "computed_or_noop_then_ended";
  if (executionEvidence.proc_status === "return" && sourceEvidence.top_level_return_count > 0) {
    subdetail = "top_level_return";
  } else if (executionEvidence.function_entries.length > 0) {
    subdetail = "called_function_returned_before_tangible_call";
  } else if (sourceEvidence.static_tangible_call_count > 0) {
    subdetail = "tangible_call_text_not_reached_or_condition_false";
  }
  return { action_class: "computed_then_ended_no_action", objective, subdetail, static_vs_execution_separated: true };
}

function observeProgram({ taskId, lang, code }) {
  const task = evalWorld.TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown taskId: ${taskId}`);
  if (lang !== "py" && lang !== "js") throw new Error(`Unknown lang: ${lang}`);
  if (typeof code !== "string") throw new Error("code must be a string");

  const stdJs = lang === "js" ? evalWorld.checkStdJsSyntax(code) : null;
  let ast = null;
  let compiled = null;
  let logosParseOk = false;
  let parseError = null;
  try {
    ast = lang === "js" ? parseJs(code) : parsePy(code);
    compiled = logosVm.compileProgram(ast);
    logosParseOk = true;
  } catch (err) {
    parseError = err.message;
  }

  const sourceEvidence = {
    source_redacted: true, // full source field omitted; not a public sanitizer
    publication_requires_review: true,
    source_sha256: crypto.createHash("sha256").update(code).digest("hex"),
    source_chars: code.length,
    source_bytes: Buffer.byteLength(code, "utf8"),
    logos_parse_ok: logosParseOk,
    parse_error: parseError,
    std_js_syntax_ok: stdJs ? stdJs.ok : null,
    std_js_syntax_error: stdJs ? stdJs.error : null,
  };
  if (logosParseOk) Object.assign(sourceEvidence, sourceEvidenceFromAst(ast));

  if (!logosParseOk) {
    return {
      taskId,
      lang,
      logosParseOk: false,
      parseError,
      stdJsSyntaxOk: stdJs ? stdJs.ok : null,
      stdJsSyntaxError: stdJs ? stdJs.error : null,
      source_evidence: sourceEvidence,
      execution_evidence: null,
      diagnosis: diagnose(sourceEvidence, null, false),
    };
  }

  const state = repairSim.createWorld(task.config);
  const spawnA = task.config.bodies.find((b) => b.id === "A");
  const proc = logosVm.start(compiled, { maxTicks: task.horizon, fuel: evalWorld.FUEL });
  const observation = {
    function_entries: [],
    function_returns: [],
    intents: [],
    intents_by_vm_op: {},
    intents_by_kernel_op: {},
    explicit_wait_intents: 0,
    preempted_wait_intents: 0,
    non_wait_intents: 0,
    implicit_wait_ticks: [],
    vm_resume_calls: 0,
  };
  instrumentFrames(proc, observation);
  let preemptedCount = 0;
  let faultError = null;
  let returnValue = null;

  for (let t = 0; t < task.horizon; t++) {
    const policies = {};
    const bodyA = state.bodies.get("A");
    if (bodyA && bodyA.alive) {
      policies.A = (simObs) => {
        if (proc.status !== "ready") {
          observation.implicit_wait_ticks.push({ tick: t, proc_status: proc.status });
          return { op: "wait" };
        }
        const view = projectView(simObs, { x: spawnA.x, z: spawnA.z });
        observation.vm_resume_calls += 1;
        const step = logosVm.resume(proc, { sense: () => view, allowInvent: false });
        if (proc.status === "preempted") preemptedCount += 1;
        if (proc.status === "fault") faultError = proc.error;
        if (proc.status === "return") returnValue = proc.returnValue;
        const intent = step.intent || null;
        if (intent) {
          const vmOp = intent.op || "unknown";
          const kernel = translateIntent(intent);
          const kernelOp = kernel && kernel.op ? kernel.op : "unknown";
          observation.intents_by_vm_op[vmOp] = (observation.intents_by_vm_op[vmOp] || 0) + 1;
          observation.intents_by_kernel_op[kernelOp] = (observation.intents_by_kernel_op[kernelOp] || 0) + 1;
          const explicitWait = vmOp === "wait" && step.status === "awaiting_settlement";
          const preemptedWait = vmOp === "wait" && step.status === "preempted";
          if (explicitWait) observation.explicit_wait_intents += 1;
          if (preemptedWait) observation.preempted_wait_intents += 1;
          if (vmOp !== "wait") observation.non_wait_intents += 1;
          observation.intents.push({
            tick: t,
            vm_status: step.status,
            vm_op: vmOp,
            kernel_op: kernelOp,
            explicit_wait: explicitWait,
            preempted_wait: preemptedWait,
          });
        } else {
          observation.intents.push({
            tick: t,
            vm_status: step.status,
            vm_op: null,
            kernel_op: null,
            explicit_wait: false,
            preempted_wait: false,
          });
        }
        return step.intent ? translateIntent(step.intent) : { op: "wait" };
      };
    }
    if (task.rivalPolicies) {
      for (const [rivalId, fn] of Object.entries(task.rivalPolicies)) {
        const rivalBody = state.bodies.get(rivalId);
        if (rivalBody && rivalBody.alive) policies[rivalId] = fn;
      }
    }
    repairSim.stepTick(state, policies);
    if (proc.status === "awaiting_settlement" || proc.status === "preempted") {
      logosVm.deliver(proc, normalizeReceipt(state.bodies.get("A").lastResult, state.tick));
    }
  }

  const replayed = repairSim.replay(task.config, state.journal);
  const fp = repairSim.fingerprint(state);
  const fpReplay = repairSim.fingerprint(replayed);
  const digest = evalWorld.fullStateDigest(state);
  const digestReplay = evalWorld.fullStateDigest(replayed);
  const replayMatch = fp === fpReplay && digest === digestReplay;
  const oracleRes = task.oracle(state);
  const execClean = faultError === null && preemptedCount === 0;
  const eventsSummary = state.events
    .filter((e) => e.actor === "A")
    .map((e) => ({ tick: e.tick, kind: e.kind, reason: e.reason || null }));

  const executionEvidence = {
    proc_status: proc.status,
    return_value: returnValue === undefined ? null : returnValue,
    exec_clean: execClean,
    preempted_count: preemptedCount,
    fault_error: faultError,
    vm_steps: proc.steps,
    vm_yields: proc.yields,
    vm_resume_calls: observation.vm_resume_calls,
    implicit_wait_ticks: observation.implicit_wait_ticks,
    intents_by_vm_op: observation.intents_by_vm_op,
    intents_by_kernel_op: observation.intents_by_kernel_op,
    non_wait_intents: observation.non_wait_intents,
    explicit_wait_intents: observation.explicit_wait_intents,
    preempted_wait_intents: observation.preempted_wait_intents,
    function_entries: observation.function_entries,
    function_returns: observation.function_returns,
    intent_trace: observation.intents,
    events_summary: eventsSummary,
    world_events_by_kind: countByKind(eventsSummary),
    non_wait_world_events: eventsSummary.filter((e) => e.kind !== "wait").length,
    oracle_ok: Boolean(oracleRes.ok),
    oracle_pass: Boolean(oracleRes.ok && execClean && replayMatch),
    oracle_detail: oracleRes.detail,
    repair_fingerprint: fp,
    full_state_digest: digest,
    replay_match: replayMatch,
  };

  return {
    taskId,
    lang,
    logosParseOk: true,
    parseError: null,
    stdJsSyntaxOk: stdJs ? stdJs.ok : null,
    stdJsSyntaxError: stdJs ? stdJs.error : null,
    source_evidence: sourceEvidence,
    execution_evidence: executionEvidence,
    diagnosis: diagnose(sourceEvidence, executionEvidence, true),
  };
}

function parseCli(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--task" || a === "--lang" || a === "--source-file" || a === "--out") {
      args[a.slice(2).replace(/-/g, "_")] = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return args;
}

if (require.main === module) {
  try {
    const args = parseCli(process.argv.slice(2));
    if (!args.task || !args.lang || !args.source_file) {
      process.stderr.write("Usage: node observe_program.cjs --task T1 --lang py --source-file <private-file> [--out <json>]\n");
      process.exit(2);
    }
    const code = fs.readFileSync(args.source_file, "utf8");
    const result = observeProgram({ taskId: args.task, lang: args.lang, code });
    const text = JSON.stringify(result, null, 2) + "\n";
    if (args.out) fs.writeFileSync(args.out, text, "utf8");
    else process.stdout.write(text);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}

module.exports = { observeProgram, diagnose, sourceEvidenceFromAst };
