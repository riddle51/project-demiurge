"""Two-world S0 Wake collection. CLI has no transport. Never forward compact."""
from pathlib import Path
from decimal import Decimal as D
import sys, os, re
import discovery_pilot as d
from discovery_pilot import c,need
from cai_once import stage1,save,h,wire,strict_json
from demiurge import experiment,kernel,runtime,world

OUT=c.ROOT/"valley-source-wake48-v1"
WORLDS=((202612132,(0,0)),(202612133,(11,11)))
FIRST=D("5.6064488")
UNIT=D("0.006808")
CAP=D("5.9332328")
PINS={experiment:"5d8ee960e40b32c26bb1b40d1864ec371be01823c2089a901c15c5d9174cfbed",
      kernel:"01a06ee91e244b1146e013ef15243497ea4980119103cb3a3421db58cbf0df55",
      runtime:"bb2f853be65abd77266b9a3d941e4828c670cc5f57cb409c8663bbc3c43fbb4b",
      world:"ba1cf6b4f8cf69ddb2e5d74a1f0c19f98520c838a274a57c9133481723ad52de",
      d:"e99e837d81f4f56cf6e4a14cb91a975484eaedb8e06695bff26ae833fd965010",
      d.geo:"3e6b2b8b943065990c117ace2c0b12bfe66820353c58c2d64848136054ec4cb6",
      c:"7d799d6fe79f30a56f53476fc76c59232b5e67794d3e0972dae64ec44fc36484"}

def scene(i):
    s=d.scene()
    s["residents"][0]["position"]=list(WORLDS[i][1])
    return s

def read(f):
    return strict_json(f.read_text())

def plan():
    for m,pin in PINS.items():c.read(Path(m.__file__),pin)
    past,first=d.archive()
    need(first==FIRST and len(past)==142 and FIRST+48*UNIT==CAP and
         stage1.PUBLIC_TARIFF[0]==(32000,D(".20"),D(".04"),D(".80")) and
         stage1.public_cost(32000,0,510)==UNIT and c.stage2.OUTPUT_LIMIT["decide"]==510,"budget")
    return dict(scope=OUT.name,entry=c.digest(Path(__file__).read_bytes()),worlds=WORLDS,
                scenes=[h(scene(i)) for i in range(2)],history=h(sorted(past)),interface=d.API.descriptor(),
                endpoint=stage1.ENDPOINT,limit=24,ticks=36,dream_calls=0,cut=27,minimum=str(CAP),
                increment=str(48*UNIT),approval="",approved=False,coverage="",exclusive=False,tariff_checked=False)

def init(out=OUT):
    spec=plan()
    out.mkdir(mode=0o700)
    fd=os.open(out.parent,os.O_RDONLY|os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)
    save(out/"paused.json",spec)
    return h(spec)

def check_review(out,review):
    spec=plan()
    need(h(read(out/"paused.json"))==h(spec),"plan")
    ref=review["approval"]
    need(type(ref) is str and re.fullmatch("wake48-[A-Za-z0-9._-]{1,90}",ref),"new approval")
    cap=review["coverage"]
    need(type(cap) is str and re.fullmatch(r"[0-9]+[.][0-9]{1,8}",cap) and D(cap)>=CAP,"coverage")
    spec.update(approval=ref,coverage=cap,approved=True,exclusive=True,tariff_checked=True)
    need(wire(review)==wire(spec),"binding")

def ledger(out):
    rows=[]
    for n,f in enumerate(sorted(out.glob("e-*.json"))):
        r=read(f)
        need(f.name==f"e-{n:04}.json" and r["prev"]==(h(rows[-1]) if rows else None),"ledger")
        rows.append(r)
    return rows

def status(out=OUT):
    if not out.exists():return dict(state="uninitialized")
    try:
        rows=ledger(out)
        if not (out/"started.json").exists():
            need(not rows and not any(out.glob("send-*")),"missing lock")
            return dict(state="paused" if (out/"paused.json").exists() else "incomplete_init")
        reserved=[r for r in rows if r["event"]=="reserved"]
        bills=[r["bill"] for r in rows if r["event"]=="receipt"]
        n=len(reserved)
        pending=n-len(bills)
        need(pending in (0,1) and n<=48 and len(list(out.glob("send-*")))<=n,"pending")
        for k,r in enumerate(reserved):
            f=out/f"send-{k}.json"
            if k<len(bills) or f.exists():need(read(f)==dict(anchor=h(r)),"dispatch")
        state="unresolved" if pending else "consumed_no_resume"
        if rows and not pending and rows[-1]["event"] in ("halted","complete","invalid_paid"):
            state=rows[-1]["event"]
        return dict(state=state,reservations=n,receipts=len(bills),hold=str(pending*c.RESERVE),
                    **{k:sum(u[k] for u in bills) for k in ("P","H","O","T","R")},
                    **{k:str(sum((D(u[k]) for u in bills),D(0))) for k in ("public_CNY","zero_CNY")})
    except Exception:
        return dict(state="ledger_error_no_resume",hold=str(c.RESERVE))

def usage(meta,model):
    m=meta["model"]
    need(m in (c.nt.MAAS_MODEL,*stage1.OFFICIAL_SNAPSHOTS) and model in (None,m),"model")
    u=meta["usage"]
    P,H,O,T,R=(u["prompt_tokens"],u["prompt_tokens_details"]["cached_tokens"],u["completion_tokens"],
               u["total_tokens"],u["completion_tokens_details"]["reasoning_tokens"])
    need(all(type(v) is int for v in (P,H,O,T,R)) and 0<=H<=P<=32000 and P>0 and
         0<=R<=O<=510 and O>0 and P+O==T,"usage")
    for k,v in (("prompt_cache_hit_tokens",H),("prompt_cache_miss_tokens",P-H),("reasoning_tokens",R)):
        need(k not in u or (type(u[k]) is int and u[k]==v),"detail")
    cost=stage1.public_cost(P,H,O)
    zero=stage1.public_cost(P,0,O)
    need(cost==((P-H)*D(".20")+H*D(".04")+O*D(".80"))/1000000 and cost<=zero<=UNIT,"charge")
    return dict(P=P,H=H,O=O,T=T,R=R,model=m,public_CNY=str(cost),zero_CNY=str(zero))

def action(packet):
    a,err=c.nt.text_result(packet,decision=True)
    need(not err and c.nt.valid_action(a,3),"invalid action")
    return a

def wake_gate(body,used):
    obj=strict_json(body)
    need({k:v for k,v in obj.items() if k!="messages"}==dict(model=c.nt.MAAS_MODEL,
         max_completion_tokens=500,enable_thinking=True,preserve_thinking=False,seed=42,
         stream=False,temperature=0,thinking_budget=128),"wake only")
    g=d.screen(body,"decide",used)
    need(g["reserve_B"]==2100 and g["sha256"]==c.digest(body.encode()),"wire")
    return g

class Transaction:
    def __init__(self,out,review,sender):
        self.out,self.review,self.sender=out,review,sender
        self.rows=[]
        self.used=set()
        self.spent=D(0)
        self.model=None
        self.failed=False

    def log(self,event,**data):
        row=dict(event=event,utc=c.now(),prev=h(self.rows[-1]) if self.rows else None,**data)
        save(self.out/f"e-{len(self.rows):04}.json",row)
        self.rows.append(row)

    def send(self,i,k,body):
        n=len(self.used)
        need(not self.failed and i in (0,1) and k<24 and n<48,"limit")
        self.failed=True
        past,first=d.archive()
        need(first==FIRST and h(sorted(past))==self.review["history"] and ledger(self.out)==self.rows
             and h(read(self.out/"started.json"))==h(self.review) and not (self.out/"STOP").exists(),"hold")
        need(first+self.spent+(48-n)*UNIT<=CAP,"remaining")
        g=wake_gate(body,past|self.used)
        self.used.add(g["sha256"])
        self.log("reserved",world=i,index=k,ordinal=n,gate=g,hold=str(c.RESERVE),required=str(first+self.spent))
        save(self.out/f"send-{n}.json",dict(anchor=h(self.rows[-1])))
        codes=[]
        def header(code):
            codes.append(code)
            self.log("headers",ordinal=n,http=code if type(code) is int else None)
        raw=self.sender(body.encode(),header)
        need(codes==[200] and type(codes[0]) is int and type(raw) is bytes and len(raw)<=c.ta.MAX_RESPONSE_BYTES,"transport")
        bill=usage(strict_json(raw.decode()),self.model)
        self.log("receipt",ordinal=n,bill=bill,raw=c.digest(raw))
        self.model=bill["model"]
        self.spent+=D(bill["zero_CNY"])
        packet=c.nt.safe_packet(raw)
        try:action(packet)
        except Exception:
            self.log("invalid_paid",ordinal=n)
            raise
        save(self.out/f"packet-{n}.json",packet)
        self.log("accepted",ordinal=n,packet=h(packet))
        self.failed=False
        return packet

class Provider:
    mode=dream_mode="configured_text"
    interface=d.API
    def __init__(self,i,tx=None,packets=None):
        self.i,self.tx,self.packets=i,tx,packets
        self.k=0
        self.boundary=None
        self.blocked=False

    def decide_packet(self,body):
        need(not self.blocked and self.k<24,"terminal")
        self.blocked=True
        packet=self.tx.send(self.i,self.k,body) if self.tx else self.packets[self.k]
        self.k+=1
        self.blocked=False
        return packet

    def compact_packet(self,body):
        need(not self.blocked,"terminal")
        self.blocked=True
        self.boundary=body
        raise RuntimeError("local stop before Dream")

def simulate(provider):
    def stop(run,frame):
        return provider.blocked or d.stop(run,frame)
    t,_=d.run_experiment(scene(provider.i),WORLDS[provider.i][0],36,resident_provider=provider,stop_when=stop)
    return t

def evidence(t):
    last=t["calls"][-1]
    if last["operation"]!="compact":return []
    need("error" in last,"Dream executed")
    body=last["wire"]["body"]
    data=strict_json(strict_json(body)["messages"][-1]["content"])
    s=data["epoch_messages"]
    need(body==d.API.dream_body(dict(dream="",messages=s),1024,c.ta.DREAM_INSTRUCTION),"Dream drift")
    return s

def primary(s):
    if [r["kind"] for r in s[:27]]!=["observation","action","feedback"]*9:return None
    if sum(r["kind"]=="observation" for r in s[27:])<3 or s[27]["kind"]!="observation":return None
    for k in range(0,27,3):
        a,r=s[k+1],s[k+2]["data"]
        if a["forced"]:return None
        if r["action"]=="move" and r["result"]["ok"]:
            x=s[k]["data"]["self"]["position"]
            y=r["result"]["position"]
            need(a["data"]==dict(kind="move",position=y) and s[k+3]["data"]["self"]["position"]==y,"move")
            return (x,y)
    return None

def qualify(i,t):
    s=evidence(t)
    pair=primary(s)
    if not pair:return dict(result="insufficient")
    packets=[r["value"] for r in t["calls"] if r["operation"]=="decide"]
    # Only the first two actions vary. Keep all remaining visible actions fixed.
    def neighbors(x):
        for dx,dy in ((1,0),(-1,0),(0,1),(0,-1)):
            yield [x[0]+dx,x[1]+dy]
    for u in neighbors(WORLDS[i][1]):
        for v in neighbors(u):
            if any(n<0 or n>11 for n in u+v):continue
            trial=[d.safe_packet(d.reply_for("S0",dict(kind="move",position=z),"offline")) for z in (u,v)]
            f=Provider(i,packets=trial+packets[2:])
            alt=simulate(f)
            if f.boundary is None or f.k!=len(packets) or t["ticks"]!=alt["ticks"]:continue
            xs=evidence(alt)
            other=primary(xs)
            if not other or other==pair or not all(xs[k]["data"]["result"]["ok"] for k in (2,5)):continue
            if wire(xs[27:])!=wire(s[27:]):continue
            d.replay(alt)
            return dict(result="witness",axis=int(pair[0][0]==pair[1][0]),alternative=h(xs),tail=h(s[27:]))
    return dict(result="unproven")

def verify_world(i,t,rows,out):
    need(t["scenario"]==scene(i) and t["seed"]==WORLDS[i][0] and t["interface"]==d.API.descriptor()
         and 1<=t["ticks"]<=36,"trace")
    d.replay(t)
    reserved=[r for r in rows if r["event"]=="reserved" and r["world"]==i]
    accepted=[r for r in rows if r["event"]=="accepted"]
    bills=[r for r in rows if r["event"]=="receipt"]
    calls=[r for r in t["calls"] if r["operation"]=="decide"]
    need(0<len(calls)==len(reserved)<=24 and len(t["calls"])==len(calls)+int(t["calls"][-1]["operation"]=="compact"),"calls")
    packets=[]
    for k,(r,x) in enumerate(zip(reserved,calls)):
        n=r["ordinal"]
        packet=read(out/f"packet-{n}.json")
        action(packet)
        need(k==r["index"] and h(packet)==accepted[n]["packet"] and packet==x["value"] and
             wake_gate(x["wire"]["body"],set())==r["gate"] and
             usage(dict(usage=packet["usage"],model=bills[n]["bill"]["model"]),None)==bills[n]["bill"],"packet")
        packets.append(packet)
    rebuilt=simulate(Provider(i,packets=packets))
    need(h(rebuilt)==h(t),"reconstruction")
    return qualify(i,t)

def prefix(out=OUT):
    """Verify the accepted prefix without enabling any recovery dispatch."""
    info=status(out)
    need(info["state"] in ("complete","unresolved","halted","invalid_paid","consumed_no_resume"),"state")
    rows=ledger(out)
    need(rows and rows[0]["approval"]==h(read(out/"started.json")) and
         rows[0]["simulation"]==(out!=OUT),"approval")
    past,_=d.archive()
    bills=[]
    accepted=0
    model=None
    reserved=0
    for r in rows:
        event=r["event"]
        if event=="reserved":
            key=r["gate"]["sha256"]
            need(key not in past and reserved==len(bills)==accepted==r["ordinal"] and
                 r["index"]<24 and r["world"] in (0,1),"sequence")
            past.add(key)
            reserved+=1
        if event=="receipt":
            u=r["bill"]
            need(r["ordinal"]==len(bills)==reserved-1 and u["model"] in
                 (c.nt.MAAS_MODEL,*stage1.OFFICIAL_SNAPSHOTS) and model in (None,u["model"]),"receipt")
            model=u["model"]
            bills.append(u)
        if event=="accepted":
            need(r["ordinal"]==accepted==len(bills)-1,"response order")
            packet=read(out/f"packet-{accepted}.json")
            action(packet)
            need(r["packet"]==h(packet) and usage(dict(model=model,usage=packet["usage"]),model)==bills[-1],"reply")
            accepted+=1
    return dict(accepted=accepted,anchor=h(rows[-1]),simulation=rows[0]["simulation"],**info)

def audit(out=OUT):
    checked=prefix(out)
    need(checked["state"]=="complete" and checked["accepted"]==checked["reservations"],"not complete")
    rows=ledger(out)
    need(h(read(out/"started.json"))==rows[0]["approval"],"approval")
    check_review(out,read(out/"started.json"))
    used,_=d.archive()
    for n,r in enumerate(x for x in rows if x["event"]=="reserved"):
        key=r["gate"]["sha256"]
        need(n==r["ordinal"] and key not in used,"duplicate")
        used.add(key)
    results=[]
    for i in (0,1):
        t=read(out/f"trace-{i}.json")
        event,=[r for r in rows if r["event"]=="world" and r["world"]==i]
        need(h(t)==event["trace"],"trace drift")
        result=verify_world(i,t,rows,out)
        need(result==event["result"],"classification")
        results.append(result)
    eligible=all(x["result"]=="witness" for x in results) and results[0]["axis"]!=results[1]["axis"]
    return dict(anchor=h(rows[-1]),simulation=rows[0]["simulation"],screen_pass=eligible,worlds=[x["result"] for x in results])

def run_once(review,sender,*,out=OUT):
    if out==OUT:
        need(getattr(sender,"__code__",None) in stage1.proxy_sender.__code__.co_consts and
             getattr(sender,"__name__",None)=="send","reviewed sender")
    else:
        need(out.resolve()!=OUT.resolve() and getattr(sender,"_mock_only",False) is True,"test isolation")
    need(status(out)["state"]=="paused" and not (out/"STOP").exists(),"single use")
    check_review(out,review)
    save(out/"started.json",review)
    tx=Transaction(out,review,sender)
    tx.log("start",approval=h(review),simulation=out!=OUT)
    try:
        for i in (0,1):
            f=Provider(i,tx)
            t=simulate(f)
            save(out/f"trace-{i}.json",t)
            need(not tx.failed and not (out/"STOP").exists() and ledger(out)==tx.rows,"stop")
            need(prefix(out)["accepted"]==len(tx.used),"prefix drift")
            if f.blocked:
                need(f.boundary is not None and f.boundary==t["calls"][-1]["wire"]["body"],"failure")
            result=verify_world(i,t,tx.rows,out)
            tx.log("world",world=i,trace=h(t),result=result)
        tx.log("complete")
    except Exception:
        if status(out)["state"]=="consumed_no_resume":tx.log("halted")
        raise RuntimeError("collection stopped; inspect status, never retry") from None
    return status(out),audit(out)

if __name__=="__main__":
    need(sys.argv[1:] in (["plan"],["status"],["audit"],["prefix"]),"read-only CLI")
    print(wire(dict(plan=plan,status=status,audit=audit,prefix=prefix)[sys.argv[1]]()))

