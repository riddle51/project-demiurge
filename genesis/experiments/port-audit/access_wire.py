"""Offline synthetic envelopes via the original G14 builders. No batch/transport."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "g14"))
import batch as g


def call(name, serial, **args):
    return dict(role="assistant", content=None, tool_calls=[
        dict(id="mock_" + str(serial), type="function",
             function=dict(name=name, arguments=g.wire(args)))])


def packet(phase, messages, tools=()):
    data = g.request(phase, messages)
    if phase != "dream":
        data["tools"] = list(tools)
    raw = g.wire(data).encode()
    assert data["model"] == "qwen3.7-flash" and len(raw) <= 24000
    return raw


def packets(windows, source, blind=False):
    scope = g.Scope()
    first, second = windows
    now = dict(id=first["id"], **first["initial"])
    prompt = "Move one step east." if blind else g.PROMPT.format(task=g.TASKS["store"])
    history = [dict(role="user", content=prompt + g.wire(now))]
    output = [packet("write", history, [g.REPORT, g.INSTALL, g.WAIT, g.REST])]
    history.extend(g.pair(call("install", 0, id=now["id"], source=source),
                          g.outcome(0, dict(installed=True,id=now["id"]))))
    output.append(packet("read",history,[g.REPORT,g.WAIT,g.REST]))
    history = scope.observe(history, call("observe", 1, windows=1), first)
    old = scope.ctx
    output.append(packet("read", history, [g.REPORT, g.WAIT, g.query_tool(first), g.REST]))
    history = scope.observe(history, call("observe", 2, windows=1), second)
    assert not old.available() and scope.available()
    output.append(packet("read", history, [g.REPORT, g.query_tool(second), g.REST]))
    expression = "after.energy === before.energy"
    result = scope.query(expression)
    assert not scope.available() and result["ok"] and result["result"]["hits"] == [5,6,7,8]
    history.extend(g.pair(call("query", 3, expression=expression), g.outcome(8, result["result"])))
    output.append(packet("read", history, [g.REPORT, g.REST]))
    scope.sleep()
    past = history + g.pair(call("sleep", 4), dict(tick=8))
    output.append(packet("dream", [dict(role="system", content=g.DREAM),
                                   dict(role="user", content=g.wire(past))]))
    assert not scope.available()
    return output


def boundary(visible):
    # The original seal binds bytes, not external authority. Keep owner/branch
    # checks in the host, and never memoize a result as a grant.
    def issue():
        scope = g.Scope()
        scope.observe([], call("observe", 5, windows=1), visible)
        return scope
    active = issue()
    active.ctx.messages[1]["content"] += " "
    assert not active.available()
    binding = ("rover-003", "live", 1)
    scope = issue()
    def allowed(key):
        return key == binding and scope.available()
    for key in [("other","live",1), ("rover-003","fork",1), ("rover-003","live",2)]:
        assert not allowed(key)
    assert allowed(binding)
    scope.sleep()
    assert not allowed(binding)
    # Frozen evaluator only accepts actual visible fields. No live query of hidden cells.
    for expr in ("card.ready", "after.secret"):
        answer = issue().query(expr)
        assert not answer["ok"]
    # Independent scopes with identical text: revoking one does not spend the other.
    a,b = issue(),issue()
    a.revoke()
    assert not a.available() and b.available()
    b.ctx.compact({"dream":"after.secret"}, visible["initial"])
    assert not b.available()


if __name__ == "__main__":
    data = g.strict(sys.stdin.read())
    raw = [packets(x,data["programs"]["signal"]) for x in data["raw"]]
    assert raw[0][0] == raw[1][0] and raw[0][2] != raw[1][2]
    for program in ("signal","move","save","load"):
        worlds = [packets(c[program],data["programs"][program]) for c in data["cases"]]
        assert worlds[0] == worlds[1] == worlds[2]
    empty, card, rock = [packets(x,data["programs"]["move"],True) for x in data["blind"]]
    assert card == rock and empty[:2] == card[:2] and empty[2] != card[2]
    boundary(data["cases"][0]["signal"][0])
    print("wire-ok")
