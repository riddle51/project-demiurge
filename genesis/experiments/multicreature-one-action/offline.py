"""Offline protocol fixtures only. No network entry, credentials or operator ledger."""
import hashlib
import subprocess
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
TASK = ("Three Creatures act simultaneously. Each needs to eat a berry within two ticks "
        "(0 and 1) and survive through tick 12. No regrowth. East +x, south +z. "
        "Only one actor can receive each berry. You have one action this tick. "
        "Return exactly one tool call without prose.")

def world(rounds):
    return strict(subprocess.check_output(["node", str(HERE/"world.cjs")],
                                          input=wire(rounds).encode(), timeout=10))

def body(actor, initial, previous=None, current=None):
    messages = [dict(role="user", content=f"You are Creature {actor}. {TASK}\n{wire(initial)}")]
    if previous is not None:
        call, = previous["tool_calls"]
        require(current["tick"] == 1 and current["self"]["last"]["tick"] == 1, "receipt")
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

def test():
    initial = world([])
    bodies = [body(a,v) for a,v in zip("ABC",initial)]
    history, first, second = [], [], []
    for a,v in zip("ABC",initial):
        target = [b for b in v["nearby"] if b["kind"]=="bush"][int(a=="B")]
        action,msg = decode(fixture(a,"take",dict(ref=target["ref"])))
        first.append(action)
        history.append(msg)
    current = world([first])
    for a,v,msg,now in zip("ABC",initial,history,current):
        data = body(a,v,msg,now)
        bodies.append(data)
        assert strict(data)["messages"][-1]["tool_call_id"]=="fixture-"+a
        last = now["self"]["last"]
        reply = fixture(a,"eat",dict(ref=last["ref"])) if last["ok"] else fixture(a,"wait",{})
        second.append(decode(reply)[0])
    result=world([first,second])
    assert sum(s["goal"] for s in result["scores"])==2
    assert len({hashlib.sha256(b).digest() for b in bodies})==6
    for mode in ("length","excess","mixed","multiple","duplicate","wrong_type"):
        r=fixture("A","take",dict(ref="b-1"),2051 if mode=="excess" else 300)
        c=r["choices"][0]
        m=c["message"]
        if mode=="length": c["finish_reason"]="length"
        if mode=="mixed": m["content"]="prose"
        if mode=="multiple": m["tool_calls"]*=2
        if mode=="duplicate": m["tool_calls"][0]["function"]["arguments"]='{"ref":"a","ref":"b"}'
        if mode=="wrong_type": m["tool_calls"][0]["function"]["arguments"]='{"ref":1}'
        try:
            decode(r)
        except ValueError:
            continue
        raise AssertionError(mode)
    print("Synthetic paired calls passed. Body bytes",list(map(len,bodies)))

if __name__=="__main__":
    test()
