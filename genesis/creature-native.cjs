// Offline native run projection. Provenance and scope in reports/genesis-native-run.md.
"use strict";
const { parseStrictJson, deepFreeze } = require("./creature-world.cjs");
const { parsePy } = require("./experiments/logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("./experiments/logos-creature-boundary/parse_js.cjs");
const { compileProgram } = require("./experiments/logos-creature-boundary/vm.cjs");

const tool = deepFreeze({
  type: "function",
  function: {
    name: "run",
    description: "Submit one bounded LOGOS program to execute on your body across the task horizon.",
    parameters: {
      type: "object", properties: { code: { type: "string" } },
      required: ["code"], additionalProperties: false,
    },
  },
});

// LOGOS errors may embed arbitrary token text. Emit only fixed reasons and a reported line.
function diagnostic(stage, message) {
  const error = { stage };
  if (typeof message !== "string") return error;
  const prefix = /^L([1-9]\d{0,5}): /.exec(message);
  if (prefix) error.line = Number(prefix[1]);
  const detail = message.slice(prefix?.[0].length ?? 0);
  if (/^Unexpected (token|character) /.test(detail)) error.reason = "unexpected_token";
  else if (stage === "parse" && /^Expected /.test(detail)) error.reason = "expected_token";
  else if (/^Unterminated /.test(detail)) error.reason = "unterminated_literal";
  else if (/^self\.[a-z]+\(\) takes /.test(detail)) error.reason = "invalid_arguments";
  else if (/^Undefined name /.test(detail)) error.reason = "undefined_name";
  else if (/^Unknown (capability|or unauthorized method) /.test(detail)) error.reason = "unknown_method";
  else if (/^(Division|Modulo) by zero$/.test(detail)) error.reason = "zero_divisor";
  else if (/^'(break|continue)' outside loop$/.test(detail)) error.reason = "outside_loop";
  else if (/^Duplicate function /.test(detail)) error.reason = "duplicate_function";
  else if (/^Forbidden /.test(detail)) error.reason = "forbidden_access";
  return error;
}

// Discard all unselected fields before even the mock service records a response.
function projectChoice(choice) {
  if (choice == null) return { status: "external_unknown" };
  const { finish_reason: finish, message: msg } = choice;
  if (finish === "length") return { status: "truncated" };
  const calls = msg?.tool_calls;
  const call = calls?.[0];
  const fn = call?.function;
  if (!["stop", "tool_calls"].includes(finish) || msg?.role !== "assistant" || msg.refusal || msg.function_call != null ||
      (msg.content != null && (typeof msg.content !== "string" || msg.content.trim())) ||
      !Array.isArray(calls) || calls.length !== 1 || call?.type !== "function" ||
      typeof call.id !== "string" || !call.id.trim() || [...call.id].length > 256 ||
      fn?.name !== "run" || typeof fn.arguments !== "string") return { status: "format" };
  let args;
  try {
    args = parseStrictJson(fn.arguments, 64 * 1024);
  } catch {
    return { status: "format" };
  }
  if (typeof args?.code !== "string" || Object.keys(args).length !== 1 || !args.code.trim())
    return { status: "format" };

  const assistant = deepFreeze({ role: "assistant", content: null, tool_calls: [{
    id: call.id, type: "function", function: { name: "run", arguments: fn.arguments },
  }] });
  return { status: "call", assistant };
}

function preflight(assistant, lang) {
  const args = JSON.parse(assistant.tool_calls[0].function.arguments);
  // Preflight before stepRuntime mutates wake counters. Runtime compiles again.
  let stage = "parse";
  try {
    const ast = (lang === "py" ? parsePy : parseJs)(args.code);
    stage = "compile";
    compileProgram(ast);
  } catch (err) {
    const error = diagnostic(stage, err.message);
    return { error };
  }
  return { program: { source: args.code, lang } };
}

function terminal(proc, startedTick, completedTick) {
  const status = proc.status;
  if (!["return", "done", "fault", "horizon"].includes(status)) return null;
  const result = { startedTick, completedTick, status };
  if (status === "fault") result.error = diagnostic("runtime", proc.error);
  // This is the Creature's own value. Kernel evidence stays in the runtime.
  if (status === "return") result.value = proc.returnValue;
  return result;
}

module.exports = { tool, projectChoice, preflight, terminal };
