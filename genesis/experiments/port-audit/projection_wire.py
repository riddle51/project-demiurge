"""Offline host-to-wire differential on synthetic shared sessions. No send path."""
import sys
from access_wire import g, call, packet


def current(row):
    g.require(type(row) is dict and set(row)=={"tick","x","energy"} and
              all(type(v) is int and v>=0 for v in row.values()),"projection")
    return {key:row[key] for key in ("tick","x","energy")}


def sample(view):
    g.require(type(view) is dict and set(view)=={"current","cards","trace"},"projection")
    cards=[]
    g.require(type(view["cards"]) is list and len(view["cards"])<=4,"projection")
    for row in view["cards"]:
        g.require(type(row) is dict and set(row)=={"dx","dz","blank"} and
                  type(row["dx"]) is int and type(row["dz"]) is int and
                  abs(row["dx"])+abs(row["dz"])==1 and type(row["blank"]) is bool,"projection")
        cards.append(dict(dx=row["dx"],dz=row["dz"],blank=row["blank"]))
    return dict(current=current(view["current"]),cards=cards)


def envelopes(case):
    # G12/G14 fixture supports only its original controlled rover alias.
    start=sample(case["start"])
    history=[dict(role="user",content=g.wire({"current":start["current"]}))]
    frames=[packet("read",[*history,dict(role="user",content=g.wire({"cards":start["cards"]}))],[g.WAIT,g.REST])]
    scope=g.Scope()
    for serial,name in enumerate(["view","next"],1):
        v=case[name]
        trace=[dict(before=current(r["before"]),after=current(r["after"])) for r in v["trace"]]
        assert len(trace)==4 and trace[-1]["after"]==current(v["current"])
        visible=dict(id="rover-003",initial=trace[0]["before"],trace=trace)
        old=scope.ctx
        history=scope.observe(history,call("observe",serial,windows=1),visible)
        # Current-only projection is separate. Do not rewrite the sealed history.
        wake=[*history,dict(role="user",content=g.wire(sample(v)))]
        frames.append(packet("read",wake,[g.REPORT,g.query_tool(visible),g.REST]))
        assert scope.available() and (old is None or not old.available())
    result=scope.query("after.energy < before.energy")
    assert result["ok"] and result["result"]["hits"]==[5,6,7,8]
    history.extend(g.pair(call("query",3,expression="after.energy < before.energy"),
                          g.outcome(8,result["result"])))
    scope.sleep()
    dream=packet("dream",[dict(role="system",content=g.DREAM),dict(role="user",content=g.wire(history))])
    for frame in frames:
        messages=g.strict(frame.decode())["messages"]
        assert "cards" in g.strict(messages[-1]["content"])
        assert all("cards" not in g.wire(msg) for msg in messages[:-1])
    assert "cards" not in g.wire(g.strict(dream.decode())["messages"]) and not scope.available()
    return frames+[dream]


def contact(case):
    r=case["result"]
    assert set(r)=={"tick","dx","blocked"} and type(r["blocked"]) is bool
    return [packet("read",[dict(role="user",content=g.wire(sample(case["initial"])))]),
            packet("read",[dict(role="user",content=g.wire(dict(
                current=sample(case["after"]),result=dict(tick=r["tick"],dx=r["dx"],blocked=r["blocked"]))))])]


if __name__=="__main__":
    data=g.strict(sys.stdin.read())
    x,y,z=map(envelopes,data["worlds"])
    assert x==y==z and b'cards' in x[1] and b'cards' not in x[-1]
    long=[]
    for v in data["long"]:
        trace=[dict(before=current(r["before"]),after=current(r["after"])) for r in v["trace"]]
        visible=dict(id="rover-003",initial=trace[0]["before"],trace=trace)
        scope=g.Scope()
        messages=scope.observe([],call("observe",1,windows=2),visible)
        long.append(packet("read",[*messages,dict(role="user",content=g.wire(sample(v)))],
                           [g.REPORT,g.query_tool(visible),g.REST]))
        assert scope.query("after.energy < before.energy")["result"]["hits"]==list(range(1,9))
    assert long[0]==long[1]==long[2]
    a,b,c=map(contact,data["blind"])
    assert a[0]==b[0] and b==c and a[1]!=b[1]
    for key in ["revision","id","sense","card"]:
        try:
            sample(dict(data["worlds"][0]["start"],**{key:True}))
        except ValueError:
            continue
        raise AssertionError("unexpected field")
    print("projection-ok")
