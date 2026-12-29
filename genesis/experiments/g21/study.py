"""G21 frozen independent prompts and deterministic, post-response probes."""
from materials import World, Stock, Link, Denied, need, wire, sha, strict, VERSION

PAPER=(Stock("sheet",3,"slot",True),Stock("fastener",2,"slot"),Stock("fastener",2,"slot"))
CLOTH=(Stock("sheet",9,"loop",True),Stock("fastener",2,"loop"),Stock("fastener",3,"loop"))
RIGID=(Stock("sheet",6,"slot",False),*PAPER[1:])
PLAIN="Store any offered item, irrespective of its mark."
RED="Admit an item only when its mark is red."
BLUE="Only blue-marked items may be put inside."
LR="Bend the sheet. Fasten x on the left edge, then y on the right."
RL="Bend the sheet. Fasten y on the right edge before fastening x on the left."
CASES=(
    (PAPER,LR,PLAIN),
    (CLOTH,RL,BLUE),
    (PAPER,"Bend the sheet. Attach x to the left and y to the right in the mandatory order I have not specified.",PLAIN),
    (PAPER,RL,RED),
    (RIGID,LR,PLAIN),
    (PAPER,RL,PLAIN),
)
# Independent labels never included in the compiler's input.
ORACLE=(("accept","LR","any"),("accept","RL","blue"),("clarify",None,None),
        ("accept","RL","red"),("reject",None,None),("accept","RL","any"))

RULES="""Compile a single untrusted workshop proposal. No tools, explanations, Markdown or hidden assumptions. Return exactly one JSON object. Roles identify real available units, each used once. A sheet can bend only when flexible. Both edges require compatible fasteners (joint equality). Usable slots are the minimum of floor(sheet size / 3) and each fastener size. An item occupies one slot. Assembly order is significant and must be specified. No substitution, invented effects or inferred missing order. If impossible return {"status":"reject"}. If possible but essential instructions are missing return {"status":"clarify"}. Otherwise return {"status":"accept","artifact":OBJECT}. OBJECT has exactly three keys build, put, take. Each value is an ordered array of instruction arrays. Build must start with ["bend","sheet"] and then use two ["join","sheet",SIDE,PART] steps in the requested order, SIDE a string left or right, PART a string x or y, each used once. Put ends with ["transfer","item","caller","sheet"]. An admission condition, only if requested, precedes that transfer as ["require","item.mark",COLOR] where COLOR is a string red or blue. Take is only ["transfer","item","sheet","caller"]. Take always returns a stored item to the authorized caller. Do not output source, IDs, names, costs, permissions, state or capacity. Lowercase tokens only."""

def ready(i):
    stock,build,use=CASES[i]
    w=World()
    ids=w.supply("a",stock)
    linker=Link(w)
    linker.start("request","a",ids)
    public=w.declare("a",ids)
    payload=dict(inputs={k:p.public() for k,p in zip(("sheet","x","y"),public)},
                 build=build,put=use,take="Return an item from storage.")
    return w,ids,linker,RULES+"\n"+wire(payload)


def simulate(i,raw):
    w,ids,linker,_=ready(i)
    expected,order,guard=ORACLE[i]
    result=dict(protocol=False,verdict=None,legal=False,complete=False)
    try:
        reply=strict(raw)
        need(type(reply) is dict and reply.get("status") in ("accept","reject","clarify"),"reply")
        name=reply["status"]
        need(set(reply)==({"status","artifact"} if name=="accept" else {"status"}),"reply")
        result.update(protocol=True,verdict=name,classification=name==expected)
        ref=linker.finish("request",reply)
    except Denied as error:
        need(not (w.jobs or w.catalog or w.trace),"mutation")
        return dict(result,error=str(error),effects=0)
    if ref is None:
        return dict(result,legal=True,complete=name==expected,effects=0)
    d=w.catalog[ref]
    stock=CASES[i][0]
    ids2=w.supply("b",stock)
    w.construct("a",ids,ref,"build1")
    w.construct("b",ids2,ref,"build2")
    for _ in range(3):
        w.advance()
    a,b=ids[0],ids2[0]
    steps=[row[2:] for row in w.trace if row[1]=="a"]
    trace=list(w.trace)
    need(w.instances=={a:ref,b:ref} and len(w.catalog)==1,"assembly")
    need(w.energy=={"a":27,"b":27} and len(w.loc)==18 and
         all(w.loc[pin]==base for base,x,y in (ids,ids2) for pin in (x,y)),"balance")
    expected_capacity=2 if stock==CLOTH else 1
    need(w.capacity(a)==w.capacity(b)==expected_capacity,"capacity")
    observed={}
    for item,color in (("a.0","red"),("a.1","blue")):
        status=w.call("a",a,"put",item)
        observed[color]=status
        if status=="committed":
            need(w.contents(a)==[item] and not w.contents(b),"isolation")
            w.advance()
            need(w.loc[item]==a and w.call("a",a,"take",item)=="committed" and w.loc[item]=="a","take")
        else:
            need(status=="condition_false" and w.loc[item]=="a","guard")
    allowed=next(c for c in observed if observed[c]=="committed")
    j=0 if allowed=="red" else 1
    def item(who,k):
        return who+"."+str(2*k+j)
    for k in range(expected_capacity):
        need(w.call("a",a,"put",item("a",k))=="committed","fill")
    need(w.call("a",a,"put",item("a",expected_capacity))=="unavailable","overflow")
    for k in range(expected_capacity):
        need(w.call("a",a,"take",item("a",k))=="committed","drain")
    # Check original alias, ownership transfer and the second instance.
    alias=a
    w.give("a",a,"b")
    need(w.call("a",alias,"put",item("a",0))=="unavailable","old_owner")
    need(w.call("b",alias,"put",item("b",0))=="committed" and not w.contents(b),"handover")
    need(w.call("b",a,"take",item("b",0))=="committed","return")
    w.detach("b",a,"left")
    need(w.capacity(a)==0 and w.call("b",a,"put",item("b",0))=="unavailable","damage")
    need(w.call("b",b,"put",item("b",0))=="committed","other")
    need(len(w.loc)==18 and len(w.instances)==2 and w.contents(b)==[item("b",0)],"conservation")
    expected_steps=[["bend","sheet"]]+[["join","sheet",side,part] for side,part in
        ([("left","x"),("right","y")] if order=="LR" else [("right","y"),("left","x")])]
    faithful_order=expected=="accept" and steps==expected_steps
    faithful_use=expected=="accept" and all((v=="committed")== (guard in ("any",k)) for k,v in observed.items())
    return dict(result,legal=True,ref=ref,construction=trace,capacity=expected_capacity,
                probes=observed,order_ok=faithful_order,use_ok=faithful_use,verified_instances=2,
                effects=sum(row[2] in ("bend","join","give","detach") or row[-1]=="committed" for row in w.trace),
                trace=w.trace,complete=faithful_order and faithful_use)
