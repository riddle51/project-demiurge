"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const logos = require("../../creature-logos.cjs");
const world = require("../../creature-world.cjs");
const { receive, tool } = require("./bridge.cjs");

const program = `def forage():
    for o in self.sense().nearby:
        if o.kind == "bush":
            picked = self.take(o)
            if picked.ok:
                return [picked, self.eat(picked)]
            return picked
    return []
return forage()`;
const ticket = Object.freeze({ actor: "A", wake: 7, tick: 0, lang: "py" });

function choice(code = program) {
  return { finish_reason: "tool_calls", message: {
    role: "assistant", content: null, reasoning_content: "private",
    tool_calls: [{ type: "function", id: "fixture-71", function: {
      name: tool.function.name, arguments: JSON.stringify({ code }, null, 2),
    } }],
  } };
}

function scene(x = 3) {
  return {
    map: Array(7).fill("......."), visibility: 2, initialConflictOffset: 0,
    bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }],
    bushes: [{ id: "hidden-world-id", x, z: 2, berries: 1 }],
  };
}

function execute(config, reply, request = ticket, options) {
  const rt = logos.createCreatureRuntime(config, options);
  const view = logos.projectView(world.observe(rt.state, request.actor), rt.spawns.get(request.actor));
  assert.equal(view.tick, request.tick);
  assert.doesNotMatch(JSON.stringify(view), /hidden-world-id/);
  logos.stepRuntime(rt, () => null); // elapsed world time, no new assistant
  const run = receive(rt, request, request, reply);
  assert.equal(run.status, "accepted");
  assert.equal(run.collect(), null);
  const settlements = [];
  let messages;
  while (!messages && rt.state.tick < 8) {
    logos.stepRuntime(rt, run.take);
    settlements.push(rt.state.bodies.get("A").lastResult);
    messages = run.collect();
  }
  assert.ok(messages);
  assert.equal(run.collect(), null);
  assert.equal(rt.wakes.get("A"), 1);
  assert.deepEqual(world.replay(config, rt.state.journal), rt.state);
  const [assistant, result] = messages;
  assert.deepEqual(assistant, { role: "assistant", content: null, tool_calls: reply.message.tool_calls });
  assert.equal(result.role, "tool");
  assert.equal(result.tool_call_id, "fixture-71");
  assert.doesNotMatch(JSON.stringify(result), /private|hidden-world-id|__logos_self__/);
  return { data: JSON.parse(result.content), settlements, actions: rt.actions.get("A") };
}

test("one native run, two actions and their delivered local receipts", () => {
  const { data, settlements, actions } = execute(scene(), choice());
  assert.equal(actions, 2);
  assert.deepEqual(settlements.map(r => r.op), ["harvest", "eat", "wait"]);
  assert.ok(settlements.slice(0, 2).every(r => r.ok));
  assert.deepEqual(data, { wake: 7, observedTick: 0, startedTick: 1, completedTick: 4,
    status: "return", value: settlements.slice(0, 2).map((r, i) => logos.normalizeReceipt(r, i + 2)) });
});

test("same source with bush beyond vision, and uncalled entry", () => {
  const distant = execute(scene(4), choice());
  assert.equal(distant.actions, 1);
  assert.equal(distant.data.value.ok, false);
  assert.deepEqual(distant.data.value, logos.normalizeReceipt(distant.settlements[0], 2));
  const unseen = execute(scene(6), choice());
  assert.equal(unseen.actions, 0);
  assert.deepEqual(unseen.data.value, []);
  const idle = execute(scene(), choice(program.split("\nreturn forage()")[0]));
  assert.equal(idle.actions, 0);
  assert.equal(idle.data.status, "done");
  assert.ok(!("value" in idle.data));
});

test("JS frontend, horizon, fault and nonserializable self", () => {
  const js = execute(scene(), choice('return self.move("west");'), { ...ticket, lang: "js" });
  assert.equal(js.data.value.ok, true);
  assert.equal(execute(scene(), choice(), ticket, { maxTicksPerWake: 1 }).data.status, "horizon");
  assert.equal(execute(scene(), choice("return missing")).data.status, "fault");
  assert.equal(execute(scene(), choice("return self")).data.valueError, "unsupported_return");
});

test("host invalidation, unknown, truncation and malformed replies never install", () => {
  const rt = logos.createCreatureRuntime(scene());
  const before = logos.saveRuntimeCheckpoint(rt);
  const invalid = choice();
  invalid.message.tool_calls[0].function.arguments = '{"code":"x","code":"y"}';
  const multiple = choice();
  multiple.message.tool_calls.push(choice().message.tool_calls[0]);
  for (const [reply, status] of [
    [null, "external_unknown"], [{ ...choice(), finish_reason: "length" }, "truncated"],
    [invalid, "format"], [multiple, "format"], [choice(" "), "format"],
    ...["", program, JSON.stringify({ code: program })].map(content =>
      [{ finish_reason: "stop", message: { role: "assistant", content } }, "format"]),
  ]) assert.deepEqual(receive(rt, ticket, ticket, reply), { status });
  assert.deepEqual(receive(rt, { ...ticket, wake: 8 }, ticket, choice()), { status: "stale" });
  const bad = receive(rt, ticket, ticket, choice("if ("));
  assert.equal(bad.status, "compile_error");
  assert.equal(bad.messages[1].tool_call_id, "fixture-71");
  assert.equal(logos.saveRuntimeCheckpoint(rt), before);
});

test("terminal diagnostics retain the call and omit arbitrary token and name text", () => {
  const rt = logos.createCreatureRuntime(scene());
  const secret = "private_" + "x".repeat(200);
  for (const [source, expected] of [
    ['x = 1\nif True "' + secret + '"', { stage: "parse", line: 2, reason: "expected_token" }],
    ["break", { stage: "compile", line: 1, reason: "outside_loop" }],
  ]) {
    const reply = choice(source);
    const { messages: [assistant, toolReply] } = receive(rt, ticket, ticket, reply);
    assert.deepEqual(assistant.tool_calls, reply.message.tool_calls);
    assert.equal(toolReply.tool_call_id, assistant.tool_calls[0].id);
    assert.deepEqual(JSON.parse(toolReply.content), {
      wake: 7, observedTick: 0, status: "compile_error", error: expected,
    });
  }
  const { data } = execute(scene(), choice("x = 1\nreturn " + secret));
  assert.deepEqual(data.error, { stage: "runtime", line: 2, reason: "undefined_name" });
  assert.ok(!("value" in data));
  assert.deepEqual(execute(scene(), choice("return len(42)")).data.error,
    { stage: "runtime", line: 1 });
});

test("missing a collection window cannot attribute the next program to the old ID", () => {
  const rt = logos.createCreatureRuntime(scene());
  const run = receive(rt, ticket, ticket, choice("return 1"));
  logos.stepRuntime(rt, run.take);
  logos.stepRuntime(rt, () => ({ source: "return 2" }));
  assert.throws(run.collect, /lost run binding/);
});
