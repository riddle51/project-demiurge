// Offline only. See README.md for provenance and host contract.
"use strict";
const { parseStrictJson, deepFreeze } = require("../../creature-world.cjs");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");
const { parseJs } = require("../logos-creature-boundary/parse_js.cjs");
const { compileProgram } = require("../logos-creature-boundary/vm.cjs");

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

// Host owns ticket identity, one-shot admission, transport and usage checks.
function receive(runtime, current, ticket, choice) {
  if (!current || current !== ticket) return { status: "stale" };
  if (choice == null) return { status: "external_unknown" };
  const { actor, wake, tick, lang } = ticket;
  if (!["py", "js"].includes(lang)) throw new Error("host must select a LOGOS frontend");
  const { finish_reason: finish, message: msg } = choice;
  if (finish === "length") return { status: "truncated" };
  const calls = msg?.tool_calls;
  const call = calls?.[0];
  const fn = call?.function;
  if (!["stop", "tool_calls"].includes(finish) || msg?.role !== "assistant" || msg.refusal ||
      (msg.content != null && (typeof msg.content !== "string" || msg.content.trim())) ||
      !Array.isArray(calls) || calls.length !== 1 || call?.type !== "function" ||
      typeof call.id !== "string" || !call.id.trim() || [...call.id].length > 256 ||
      fn?.name !== "run" || typeof fn.arguments !== "string") return { status: "format" };
  let args;
  try {
    args = parseStrictJson(fn.arguments, Buffer.byteLength(fn.arguments));
  } catch {
    return { status: "format" };
  }
  if (typeof args?.code !== "string" || Object.keys(args).length !== 1 || !args.code.trim())
    return { status: "format" };

  const assistant = deepFreeze({ role: "assistant", content: null, tool_calls: [{
    id: call.id, type: "function", function: { name: "run", arguments: fn.arguments },
  }] });
  function pair(result) {
    return [assistant, { role: "tool", tool_call_id: assistant.tool_calls[0].id,
      content: JSON.stringify({ wake, observedTick: tick, ...result }) }];
  }
  // Preflight before stepRuntime mutates wake counters. Runtime compiles again.
  let stage = "parse";
  try {
    const ast = (lang === "py" ? parsePy : parseJs)(args.code);
    stage = "compile";
    compileProgram(ast);
  } catch (err) {
    const error = diagnostic(stage, err.message);
    return { status: "compile_error", messages: pair({ status: "compile_error", error }) };
  }

  let startedTick, installation, closed = false;
  return {
    status: "accepted",
    take(id, view, now) {
      if (id !== actor || startedTick !== undefined) return null;
      installation = runtime.wakes.get(actor) + 1;
      startedTick = now;
      return { lang, source: args.code };
    },
    // After each step, before another program can replace this one.
    collect() {
      if (startedTick === undefined || closed) return null;
      const proc = runtime.procs.get(actor);
      if (!proc || runtime.wakes.get(actor) !== installation) throw new Error("lost run binding");
      const status = proc.status;
      if (!["return", "done", "fault", "horizon"].includes(status)) return null;
      closed = true;
      const result = { startedTick, completedTick: runtime.state.tick, status };
      if (status === "fault") result.error = diagnostic("runtime", proc.error);
      if (status === "return") {
        // Program value, not a certified world event. Exclude the VM self sentinel.
        try {
          result.value = JSON.parse(JSON.stringify(proc.returnValue, (_, v) => {
            if (v?.__logos_self__ || v === undefined || (typeof v === "number" && !Number.isFinite(v)))
              throw new Error("unsupported VM value");
            return v;
          }));
        } catch {
          result.valueError = "unsupported_return";
        }
      }
      return pair(result);
    },
  };
}

module.exports = { tool, receive };
