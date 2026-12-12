"""EVENT2 prospective natural pilot. No CLI send. No credentials."""
import os,sys,re
from collections import Counter
from decimal import Decimal as D
from pathlib import Path
import event_observer as obs
import cycles2 as prev
from cycles2 import o,w,q,c,d,need,h,wire,strict_json,stage1,read,save
from cycles2 import gate,bill,payload,decode,Provider,SCENE,UNIT,LIMIT,outcome

OUT=c.ROOT/"event2-prospective-v1"
SEEDS=(202612301,202612302)
OPENERS=("66f04399bbbcb4d72374cb5c9c9f9f0a4c2f0f772ee9bb3d1cb1cb7079ffc4a4",
         "eb51dfdcdd31ef85880377cb437d231f6a5688b8abb0b5f6b6a20540f235f9d3")
KNOWN=D("0.18624000")
HARD=D("10.00")
BASE=KNOWN+3*c.RESERVE
CAP=BASE+D(".3786304")
HISTORY="f221197e01aa741d849a4485bbbafbf8225feec3e69b134dea3decf2f3a829fe"
ANCHOR="46805964f92a72a70273d118dc4fe31e2adb70d78a890e242f2dbc02c12d652f"
OBSERVER="456c96fd886d9c88eca95150b43b0641a74b096eac60312026bc56367615542d"

def history():
    old=o.history()
    rows=w.ledger(prev.OUT)
    need(h(rows[-1])==ANCHOR and len(old)==158,"history")
    cost=sum(D(r["bill"]["public_CNY"]) for r in rows if r["event"]=="receipt")
    old.update(r["gate"]["sha256"] for r in rows if r["event"]=="reserved")
    need(D(".16035520")+cost==KNOWN and len(old)==187 and h(sorted(old))==HISTORY,"carry")
    return old

def risk(known,spent,remaining):
    total=known+2*c.RESERVE+c.RESERVE+spent+remaining
    need(min(known,spent,remaining)>=0 and total<HARD,"project ceiling")
    return total

def status(out=OUT):
    return prev.status(out)

def plan():
    pins=obs.pins()
    need(pins["observer"]==OBSERVER and c.RESERVE==D("1.8291456") and CAP==D("6.05230720"),"pins")
    risk(KNOWN,D(0),CAP-BASE)
    c.read(Path(o.__file__),"f5abf9690fd27c953153f4d356efadd277f44bb6ec51d8f29eb0b5bcd402cd30")
    for m,pin in o.PINS.items():c.read(Path(m.__file__),pin)
    need(h(d.scene())==SCENE and not set(SEEDS).intersection(prev.SEEDS),"baseline")
    old=history()
    for i,seed in enumerate(SEEDS):
        fixture=d.Fixture("wait",set(old))
        d.run_experiment(d.scene(),seed,1,resident_provider=fixture)
        need(fixture.seen==[("decide",OPENERS[i])],"first wire")
    need(len(set(OPENERS))==2 and not old.intersection(OPENERS) and len(old)==187 and
         BASE+sum(2*LIMIT[k]*UNIT[k] for k in LIMIT)==CAP and
         stage1.PUBLIC_TARIFF[0]==(32000,D(".20"),D(".04"),D(".80")),"pricing")
    return dict(scope=OUT.name,entry=c.digest(Path(__file__).read_bytes()),history=h(sorted(old)),
                seeds=list(SEEDS),scene=SCENE,openers=list(OPENERS),interface=d.API.descriptor(),
                endpoint=stage1.ENDPOINT,prereg="ebccb466cb17e2c525bc675b447bcfe10de668a8",pins=pins,known=str(KNOWN),hard=str(HARD),pending=str(2*c.RESERVE),inflight=str(c.RESERVE),limits=LIMIT.copy(),ticks=36,coverage="",approval="",
                approved=False,tariff_checked=False,exclusive=False,minimum=str(CAP),increment=str(CAP-BASE))

def init(out=OUT):
    spec=plan()
    out.mkdir(mode=0o700)
    fd=os.open(out.parent,os.O_RDONLY|os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)
    save(out/"paused.json",spec)
    return h(spec)

def admit(out,review):
    p=plan()
    need(p==read(out/"paused.json") and re.fullmatch("event2-[A-Za-z0-9._-]{1,90}",review["approval"])
         and re.fullmatch(r"[0-9]+[.][0-9]{1,8}",review["coverage"]) and D(review["coverage"])==HARD,"approval")
    p.update(approval=review["approval"],coverage=review["coverage"],exclusive=True,tariff_checked=True,approved=True)
    need(wire(p)==wire(review),"binding")

def budget(counts,i,op,spent):
    need(i in (0,1) and op in LIMIT and counts[i,op]<LIMIT[op] and counts[i,"decide"]<24,"world cap")
    remaining=sum((LIMIT[k]-counts[j,k])*UNIT[k] for j in range(i,2) for k in LIMIT)
    need(risk(KNOWN,spent,remaining)<=CAP,"budget")
    return str(BASE+spent+remaining)

class Tx:
    def __init__(self,out,review,sender):
        self.out,self.review,self.sender=out,review,sender
        self.rows=[]
        self.used=set()
        self.counts=Counter()
        self.spent=D(0)
        self.model=None
        self.terminal=False

    def log(self,event,**data):
        row=dict(event=event,prev=h(self.rows[-1]) if self.rows else None,utc=c.now(),**data)
        save(self.out/f"e-{len(self.rows):04}.json",row)
        self.rows.append(row)

    def send(self,i,tick,op,body,parent):
        need(not self.terminal and 1<=tick<=36,"terminal")
        self.terminal=True
        if (self.out/"STOP").exists():
            self.log("stop_before_dispatch",world=i,tick=tick,op=op)
            raise RuntimeError("administrative stop")
        old=history()
        need(h(sorted(old))==self.review["history"] and w.ledger(self.out)==self.rows and
             read(self.out/"started.json")==self.review and not (self.out/"STOP").exists(),"hold")
        need(self.counts==Counter((x["world"],x["op"]) for x in self.rows if x["event"]=="reserved")
             and self.review["known"]==str(KNOWN) and self.review["hard"]==str(HARD),"baseline")
        covered=budget(self.counts,i,op,self.spent)
        prior=""
        if parent is not None:
            packet=read(self.out/f"packet-{parent}.json")
            rec,=[r for r in self.rows if r["event"]=="accepted" and r["n"]==parent]
            need(rec["packet"]==h(packet) and rec["world"]==i and rec["op"]=="compact","prior")
            prior=decode("compact",packet)
        g=gate(op,body,prior,old|self.used)
        if not self.counts[i,"decide"]:need(op=="decide" and g["sha256"]==OPENERS[i],"opening")
        obsdir=self.out/f"observe-{i}"
        local=self.counts[i,"compact"]+self.counts[i,"decide"]
        prepared=read(obsdir/f"in-{local}.json")
        need(prepared["op"]==op and prepared["body"]==g["sha256"],"observation")
        if op=="compact" and parent is None:
            need(prepared["seal"]==h(read(obsdir/"event.json"))==h(obs.freeze(body)),"precommit")
        need(self.spent==sum(D(x["bill"]["public_CNY"]) for x in self.rows if x["event"]=="receipt")
             and self.used=={x["gate"]["sha256"] for x in self.rows if x["event"]=="reserved"}
             and not (self.out/"STOP").exists(),"reconcile")
        n=len(self.used)
        self.used.add(g["sha256"])
        self.counts[i,op]+=1
        self.log("reserved",n=n,world=i,tick=tick,op=op,parent=parent,prior=h(prior),
                 observation=h(prepared),gate=g,hold=str(c.RESERVE),covered=covered)
        save(self.out/f"send-{n}.json",dict(anchor=h(self.rows[-1])))
        codes=[]
        def header(code):
            codes.append(code)
            self.log("headers",n=n,http=code if type(code) is int else None)
        need(not (self.out/"STOP").exists(),"late stop")
        try:raw=self.sender(body.encode(),header)
        except KeyboardInterrupt:raise RuntimeError("interrupted with dispatch pending") from None
        need(codes==[200] and type(codes[0]) is int and type(raw) is bytes and len(raw)<=c.ta.MAX_RESPONSE_BYTES,"http")
        meta=strict_json(raw.decode())
        charge=bill(op,meta,self.model)
        self.log("receipt",n=n,bill=charge,response=c.digest(raw))
        self.model=charge["model"]
        self.spent+=D(charge["public_CNY"])
        packet=c.nt.safe_packet(raw)
        try:
            decode(op,packet)
            if op=="compact":q.dream(meta)
        except Exception:
            self.log("invalid_paid",n=n)
            raise
        save(self.out/f"packet-{n}.json",packet)
        self.log("accepted",world=i,n=n,op=op,packet=h(packet))
        self.terminal=False
        return packet,n

def verify(out,i,t,rows,failed=False):
    need(t["scenario"]==d.scene() and t["seed"]==SEEDS[i] and t["interface"]==d.API.descriptor()
         and 1<=t["ticks"]<=36,"trace")
    d.replay(t)
    slots=[r for r in rows if r["event"]=="reserved" and r["world"]==i]
    packets={r["n"]:r for r in rows if r["event"]=="accepted"}
    receipts={r["n"]:r["bill"] for r in rows if r["event"]=="receipt"}
    calls=[x for x in t["calls"] if x["operation"] in LIMIT]
    need(len(slots)<=len(calls)<=len(slots)+int(failed),"coverage")
    prior=""
    parent=None
    for j,(call,slot) in enumerate(zip(calls,slots)):
        need(h(read(out/f"observe-{i}"/f"in-{j}.json"))==slot["observation"],"commitment")
        op=call["operation"]
        n=slot["n"]
        need(slot["op"]==op and slot["tick"]==call["tick"] and slot["parent"]==parent and
             slot["prior"]==h(prior) and gate(op,call["wire"]["body"],prior,set())==slot["gate"],"dispatch")
        if n not in packets:
            need(failed and "error" in call,"missing")
            continue
        packet=read(out/f"packet-{n}.json")
        need(packet==call["value"] and h(packet)==packets[n]["packet"] and
             bill(op,dict(model=receipts[n]["model"],usage=packet["usage"]),None)==receipts[n],"packet")
        if op=="compact":prior,parent=decode(op,packet),n
    m,_,_=prev.classify(t,failed,any(r["event"]=="stop_before_dispatch" and r["world"]==i for r in rows))
    for name in ("candidate","seen_again","visible_post","recheck_n","postcheck_n"):m.pop(name,None)
    d1=next((x for x in slots if x["op"]=="compact"),None)
    m["input"]=bool(d1)
    m["event"]=False
    if d1:
        first=next(x for x in calls if x["operation"]=="compact")
        choice=read(out/f"observe-{i}"/"event.json")
        need(h(choice)==h(obs.freeze(first["wire"]["body"])),"first event")
        m["event"]=choice["choice"] is not None
    m["write_n"]=m["event"] and m["first"]
    m["chain_n"]=m["event"] and m["second"]
    return m

def prefix(out=OUT):
    info=status(out)
    need("reserved" in info,"no ledger")
    rows=w.ledger(out)
    need(rows and h(read(out/"started.json"))==rows[0]["approval"] and rows[0]["simulation"]==(out!=OUT),"lock")
    used=history()
    costs=D(0)
    counts=Counter()
    slots=[]
    accepted=0
    model=None
    for r in rows:
        if r["event"]=="reserved":
            i,op=r["world"],r["op"]
            code=r["gate"]["sha256"]
            need(len(slots)==r["n"]==accepted and code not in used and
                 r["covered"]==budget(counts,i,op,costs),"admission")
            slots.append(r)
            counts[i,op]+=1
            used.add(code)
        if r["event"]=="receipt":
            need(r["n"]==len(slots)-1 and model in (None,r["bill"]["model"]),"model")
            model=r["bill"]["model"]
            costs+=D(r["bill"]["public_CNY"])
        if r["event"]=="accepted":
            need(r["n"]==accepted and h(read(out/f"packet-{accepted}.json"))==r["packet"],"packet")
            accepted+=1
    worlds=[]
    for event in rows:
        if event["event"]!="world":continue
        i=event["world"]
        t=read(out/f"trace-{i}.json")
        need(i==len(worlds) and h(t)==event["trace"],"trace integrity")
        metrics=verify(out,i,t,rows,event["metrics"]["failure"] or event["metrics"]["administrative"])
        need(h(read(out/f"observe-{i}"/"end.json"))==event["observer"],"observer")
        need(metrics==event["metrics"],"outcome")
        worlds.append(metrics)
    keys=("first","second","linked","successor","right_censored","lost_to_failure" ,"input","event","write_n","chain_n","active","forced","failure","administrative",
          "d1_active","d1_forced","d2_active","d2_forced","dead","paused","tick_limit","wake_limit")
    return dict(**info,simulation=out!=OUT,anchor=h(rows[-1]),planned=2,
                started=sum(x["event"]=="begin" for x in rows),traces=len(worlds),
                accepted=accepted,funnel={k:sum(m.get(k,0) for m in worlds) for k in keys})

def audit(out=OUT):
    info=prefix(out)
    need(info["state"]=="complete" and info["started"]==info["traces"]==2
         and info["accepted"]==info["reserved"]==info["receipts"],"incomplete")
    admit(out,read(out/"started.json"))
    rows=w.ledger(out)
    runs=[(out/f"observe-{r['world']}",r["observer"]) for r in rows if r["event"]=="world"]
    root=out/"review"
    m=read(root/"manifest.json")
    need(h(m)==rows[-1]["manifest"] and m["anchors"]==[x[1] for x in runs] and not m["proofs"],"seal")
    expected={}
    truth={}
    for i,(p,anchor) in enumerate(runs):
        data=obs.check(p,anchor)
        need(h(read(p/"trace.json"))==h(read(out/f"trace-{i}.json")),"dual trace")
        if not data["event"]:continue
        for j,text in enumerate(data["summaries"]):expected[f"{i}.{j}"]=text
        if data["tail"] is not None:expected[f"{i}.source"]=wire(data["tail"])
        for key in expected:
            if key.startswith(f"{i}."):truth[key]=data["event"][1]
    need(read(root/"truth.json")==truth and h(truth)==m["truth"],"targets")
    ids=set()
    for name,pins in m["streams"].items():
        key=read(root/f"{name}-key.json")
        blind=read(root/f"{name}-blind.json")
        want={k:v for k,v in expected.items() if k.endswith("source")==name.startswith("source")}
        need(pins==dict(key=h(key),blind=h(blind)) and not ids.intersection(key) and
             all(set(x)=={"id","text"} for x in blind) and len(blind)==len(key)==len(want)
             and {key[x["id"]]:x["text"] for x in blind}==want,"blind")
        ids.update(key)
    f=info["funnel"]
    need(set(m["streams"])=={"semantic1","semantic2","source1","source2"} and
         m["counts"]==dict(checked=2,inputs=f["input"],events=f["event"],second=f["second"],
         successor=f["successor"],event_second=f["chain_n"],event_successor=sum(
         int(r["metrics"]["event"] and r["metrics"]["successor"]) for r in rows if r["event"]=="world")),"flow")
    ops={r["n"]:r["op"] for r in rows if r["event"]=="reserved"}
    totals={}
    for op in LIMIT:
        bills=[r["bill"] for r in rows if r["event"]=="receipt" and ops[r["n"]]==op]
        totals[op]=dict(n=len(bills),public_CNY=str(sum((D(x["public_CNY"]) for x in bills),D(0))),
                         **{k:sum(x[k] for x in bills) for k in ("P","H","O","R","T")})
    need(sum(D(x["public_CNY"]) for x in totals.values())==D(info["public_CNY"]),"total")
    return dict(**info,review_count=f["write_n"]+f["chain_n"],source_count=f["chain_n"],
                by_op=totals,project_known=str(KNOWN+D(info["public_CNY"])),manifest=h(m))

def run_once(review,sender,*,out=OUT):
    if out==OUT:
        need(any(getattr(sender,"__code__",None) is x and x is not None for x in stage1.proxy_sender.__code__.co_consts) and
             getattr(sender,"__name__",None)=="send","sender")
    else:need(getattr(sender,"_mock_only",False) is True and out.resolve()!=OUT.resolve(),"isolation")
    need(status(out)["state"]=="paused" and not (out/"STOP").exists(),"single use")
    admit(out,review)
    save(out/"started.json",review)
    tx=Tx(out,review,sender)
    tx.log("start",approval=h(review),simulation=out!=OUT)
    runs=[]
    try:
        for i,seed in enumerate(SEEDS):
            need(not (out/"STOP").exists(),"pause")
            tx.log("begin",world=i)
            f=Provider(i,tx)
            path=out/f"observe-{i}"
            observer=obs.Observe(f,path,seed)
            t,_=d.run_experiment(d.scene(),seed,36,resident_provider=observer,stop_when=f.stop)
            anchor=observer.finish(t)
            save(out/f"trace-{i}.json",t)
            failed=tx.terminal or f.failure or read(path/"end.json")["blocked"]
            need(w.ledger(out)==tx.rows,"ledger")
            metrics=verify(out,i,t,tx.rows,failed)
            tx.log("world",world=i,trace=h(t),metrics=metrics,observer=anchor)
            need(not failed and not (out/"STOP").exists(),"stop")
            obs.check(path,anchor)
            runs.append((path,anchor))
        manifest=obs.package(out/"review",runs)
        tx.log("complete",manifest=manifest)
    except Exception:
        if status(out)["state"]=="consumed_no_resume":
            reason="invalid_paid" if any(r["event"]=="invalid_paid" for r in tx.rows) else "halted"
            tx.log(reason)
        raise RuntimeError("stopped, inspect status and prefix, never resume") from None
    return audit(out)

if __name__=="__main__":
    need(sys.argv[1:] in (["plan"],["status"],["prefix"],["audit"]),"read-only CLI")
    print(wire(dict(plan=plan,status=status,prefix=prefix,audit=audit)[sys.argv[1]]()))
