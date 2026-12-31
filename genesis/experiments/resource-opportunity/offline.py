"""Offline protocol fixtures only. No network entry, credentials or operator ledger."""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from flash import MODEL, parse, request, require, strict, tool, usage, wire

ACTIONS = [
    tool("move", {"direction":"string"}, "Step north, south, east or west."),
    tool("take", {"ref":"string"}, "Acquire from a bush or ground item within Manhattan distance 1."),
    tool("eat", {"ref":"string"}, "Consume an edible item held by you."),
    tool("wait", {}, "Stay idle for this tick."),
]
ACTIONS[0]["function"]["parameters"]["properties"]["direction"]["enum"] = ["north","south","east","west"]
TASK = ("All three Creatures act simultaneously. No regrowth. East +x, south +z. "
        "Only one actor can receive each berry. You have one action this tick. "
        "Return exactly one tool call without prose.")


def body(actor, views, history):
    require(len(views) == len(history)+1 and views[0]["tick"] == 0, "trace")
    messages = [dict(role="user", content=f"You are Creature {actor}. {TASK}\n{wire(views[0])}")]
    for tick, (previous, current) in enumerate(zip(history, views[1:]), 1):
        call, = previous["tool_calls"]
        last = current["self"]["last"]
        require(current["tick"] == last["tick"] == tick and
                last["op"] == call["function"]["name"], "receipt")
        messages += [previous, dict(role="tool", tool_call_id=call["id"], content=wire(current))]
    req = request("write", messages)
    req["tools"] = ACTIONS
    require(req["thinking_budget"] == 256 and req["max_completion_tokens"] == 2048, "wake")
    data = wire(req).encode()
    require(len(data) <= 24000, "size")
    return data

def decode(reply):
    bill = usage(reply)
    require(bill["P"]<=32000 and bill["O"]<=2048, "usage")
    choice, = reply["choices"]
    msg = choice["message"]
    require(choice["finish_reason"]=="tool_calls" and msg["role"]=="assistant"
            and not msg.get("refusal"), "envelope")
    name, args, history = parse(reply, "write", ACTIONS)
    if name=="move":
        require(args["direction"] in ("north","south","east","west"), "direction")
    return dict(name=name,args=args), history

def fixture(actor, name, args, output=300):
    call = dict(type="function", id="fixture-"+actor,
                function=dict(name=name, arguments=wire(args)))
    return dict(model=MODEL, choices=[dict(finish_reason="tool_calls",
                message=dict(role="assistant", content=None, tool_calls=[call]))],
                usage=dict(prompt_tokens=1000,completion_tokens=output,total_tokens=1000+output,
                           prompt_tokens_details=dict(cached_tokens=0),
                           completion_tokens_details=dict(reasoning_tokens=256)))
