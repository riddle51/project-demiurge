"""Natural two-cycle pilot. Read-only CLI. Only a separately approved coordinator supplies transport."""
import os,sys,re,secrets
from collections import Counter
from decimal import Decimal as D
from pathlib import Path
import order7 as o
from order7 import w,q,c,d,need,h,wire,strict_json,stage1,read,save

OUT=c.ROOT/"natural-two-cycle-v1"
SEEDS=(202612130,202612131)
SCENE="8f99833395f5dc4a534b924755984a61e4ce62bbb330aeef41a66a303d5df9c2"
LIMIT={"decide":24,"compact":2}
UNIT={"decide":D(".006808"),"compact":D(".0129616")}
BASE=D("5.6147800")
CAP=D("5.9934104")
OPENERS=("6f9ef29405748878c9c0e3a95951b72de4c0ab0f8227ffeae0d6eb53d73b93b1",
         "fa330fbe52f81aae5047594514f46287319de1da21380364c6c37930872449e4")

def plan():
    c.read(Path(o.__file__),"f5abf9690fd27c953153f4d356efadd277f44bb6ec51d8f29eb0b5bcd402cd30")
    for m,pin in o.PINS.items():c.read(Path(m.__file__),pin)
    need(w.audit()["anchor"]==o.base.ANCHOR and h(d.scene())==SCENE and SEEDS==d.SEEDS,"baseline")
    old=o.history()
    for i,seed in enumerate(SEEDS):
        fixture=d.Fixture("wait",set(old))
        d.run_experiment(d.scene(),seed,1,resident_provider=fixture)
        need(fixture.seen==[("decide",OPENERS[i])],"first wire")
    need(len(set(OPENERS))==2 and not old.intersection(OPENERS) and len(old)==158 and o.FIRST==BASE and
         BASE+sum(2*LIMIT[k]*UNIT[k] for k in LIMIT)==CAP and
         stage1.PUBLIC_TARIFF[0]==(32000,D(".20"),D(".04"),D(".80")),"pricing")
    return dict(scope=OUT.name,entry=c.digest(Path(__file__).read_bytes()),history=h(sorted(old)),
                seeds=list(SEEDS),scene=SCENE,openers=list(OPENERS),interface=d.API.descriptor(),
                endpoint=stage1.ENDPOINT,limits=LIMIT.copy(),ticks=36,coverage="",approval="",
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
    need(p==read(out/"paused.json") and re.fullmatch("cycles2-[A-Za-z0-9._-]{1,90}",review["approval"])
         and re.fullmatch(r"[0-9]+[.][0-9]{1,8}",review["coverage"]) and D(review["coverage"])>=CAP,"approval")
    p.update(approval=review["approval"],coverage=review["coverage"],exclusive=True,tariff_checked=True,approved=True)
    need(wire(p)==wire(review),"binding")

def status(out=OUT):
    if not out.exists():return dict(state="uninitialized")
    try:
        rows=w.ledger(out)
        if not (out/"started.json").exists():
            need(not rows and not any(out.glob("send-*")),"lock")
            return dict(state="paused" if (out/"paused.json").exists() else "incomplete_init")
        slots=[r for r in rows if r["event"]=="reserved"]
        bills=[r["bill"] for r in rows if r["event"]=="receipt"]
        n=len(slots)
        pending=n-len(bills)
        need(pending in (0,1) and n<=52 and len(list(out.glob("send-*")))<=n,"count")
        for j,s in enumerate(slots):
            f=out/f"send-{j}.json"
            if f.exists() or j<len(bills):need(read(f)==dict(anchor=h(s)),"marker")
        state="unresolved" if pending else "consumed_no_resume"
        if not pending and rows and rows[-1]["event"] in ("complete","halted","invalid_paid"):
            state=rows[-1]["event"]
        return dict(state=state,hold=str(c.RESERVE*pending),reserved=n,receipts=len(bills),
                    wake_reserved=sum(s["op"]=="decide" for s in slots),
                    dream_reserved=sum(s["op"]=="compact" for s in slots),
                    **{k:sum(b[k] for b in bills) for k in ("P","H","O","T","R")},
                    **{k:str(sum((D(b[k]) for b in bills),D(0))) for k in ("public_CNY","zero_CNY")})
    except Exception:return dict(state="ledger_error_no_resume",hold=str(c.RESERVE))

def payload(body):
    return strict_json(strict_json(body)["messages"][-1]["content"])

def gate(op,body,prior,used):
    data=payload(body)
    if op=="decide":
        need(data["dream"]==prior and "task" not in data,"wake lineage")
        return w.wake_gate(body,used)
    need(op=="compact" and data["previous_dream"]==prior and
         body==d.API.dream_body(dict(dream=prior,messages=data["epoch_messages"]),1024,c.ta.DREAM_INSTRUCTION),
         "dream lineage")
    g=d.screen(body,"compact",used)
    need(g["reserve_B"]==1024 and g["sha256"]==c.digest(body.encode()),"wire")
    return g

def decode(op,packet):
    if op=="decide":return w.action(packet)
    obj,error=c.nt.text_result(packet)
    need(not error and type(obj) is dict and set(obj)=={"dream"} and c.valid(obj["dream"]),"bad Dream")
    return obj["dream"]

def bill(op,meta,model):
    result=w.usage(meta,model) if op=="decide" else q.receipt(meta,model)
    miss=meta["usage"].get("prompt_cache_miss_tokens",result["P"]-result["H"])
    need(type(miss) is int and miss==result["P"]-result["H"] and D(result["zero_CNY"])<=UNIT[op],"fee")
    return result

def budget(counts,i,op,spent):
    need(i in (0,1) and op in LIMIT and counts[i,op]<LIMIT[op] and counts[i,"decide"]<24,"world cap")
    remaining=sum((LIMIT[k]-counts[j,k])*UNIT[k] for j in range(i,2) for k in LIMIT)
    need(BASE+spent+remaining<=CAP,"budget")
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
        old=o.history()
        need(h(sorted(old))==self.review["history"] and w.ledger(self.out)==self.rows and
             read(self.out/"started.json")==self.review and not (self.out/"STOP").exists(),"hold")
        covered=budget(self.counts,i,op,self.spent)
        prior=""
        if parent is not None:
            packet=read(self.out/f"packet-{parent}.json")
            rec,=[r for r in self.rows if r["event"]=="accepted" and r["n"]==parent]
            need(rec["packet"]==h(packet) and rec["world"]==i and rec["op"]=="compact","prior")
            prior=decode("compact",packet)
        g=gate(op,body,prior,old|self.used)
        if not self.counts[i,"decide"]:need(op=="decide" and g["sha256"]==OPENERS[i],"opening")
        n=len(self.used)
        self.used.add(g["sha256"])
        self.counts[i,op]+=1
        self.log("reserved",n=n,world=i,tick=tick,op=op,parent=parent,prior=h(prior),
                 gate=g,hold=str(c.RESERVE),covered=covered)
        save(self.out/f"send-{n}.json",dict(anchor=h(self.rows[-1])))
        codes=[]
        def header(code):
            codes.append(code)
            self.log("headers",n=n,http=code if type(code) is int else None)
        try:raw=self.sender(body.encode(),header)
        except KeyboardInterrupt:raise RuntimeError("interrupted with dispatch pending") from None
        need(codes==[200] and type(codes[0]) is int and type(raw) is bytes and len(raw)<=c.ta.MAX_RESPONSE_BYTES,"http")
        meta=strict_json(raw.decode())
        charge=bill(op,meta,self.model)
        self.log("receipt",n=n,bill=charge,response=c.digest(raw))
        self.model=charge["model"]
        self.spent+=D(charge["zero_CNY"])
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

class Provider:
    mode=dream_mode="configured_text"
    interface=d.API
    def __init__(self,i,tx):
        self.i,self.tx=i,tx
        self.tick=1
        self.parent=None
        self.after=False
        self.failure=False
    def decide_packet(self,b):
        need(not self.after,"successor already received")
        p,_=self.tx.send(self.i,self.tick,"decide",b,self.parent)
        self.after=self.tx.counts[self.i,"compact"]==2
        return p
    def compact_packet(self,b):
        p,self.parent=self.tx.send(self.i,self.tick,"compact",b,self.parent)
        return p
    def stop(self,run,frame):
        self.tick=frame["tick"]+1
        self.failure=bool(run.agents["ada"].compact_failures or
            any(e["kind"]=="provider_failure" for e in frame["events"]))
        return (self.tx.terminal or self.failure or self.after or self.tx.counts[self.i,"decide"]>=24
                or not run.kernel.world.residents["ada"].alive or run.agents["ada"].paused
                or (self.tx.out/"STOP").exists())

def candidate(rows):
    seen=None
    for r in rows:
        if r["kind"]!="observation":continue
        sites={tuple(z["position"]) for z in r["data"]["resources"] if z["type"]=="food"}
        if seen is None:seen=sites
        elif sites-seen:return list(min(sites-seen))
    return None

def outcome(depth,successor,failed):
    return dict(first=depth>=1,second=depth==2,linked=depth==2,successor=successor,
                right_censored=depth==2 and not successor and not failed,
                lost_to_failure=depth==2 and not successor and failed)

def classify(t,failed,administrative=False):
    successes=[e for fr in t["frames"] for e in fr["events"] if e["kind"]=="dream" and e["ok"]]
    prior=""
    post=False
    summaries=[]
    target=None
    for call in t["calls"]:
        op=call["operation"]
        if op not in LIMIT:continue
        data=payload(call["wire"]["body"])
        need(not post and data["previous_dream" if op=="compact" else "dream"]==prior,"chain")
        if "error" in call:continue
        if op=="compact":
            if len(summaries)>=len(successes):continue
            event=successes[len(summaries)]
            text=decode(op,call["value"])
            need(event["tick"]==call["tick"] and event["previous_dream"]==prior and event["dream"]==text,"write")
            if not summaries:target=candidate(data["epoch_messages"])
            summaries.append(text)
            prior=text
        elif len(summaries)==2:
            decode(op,call["value"])
            post=True
    need(len(summaries)==len(successes)<=2,"depth")
    metrics=outcome(len(summaries),post,failed and not administrative)
    metrics["administrative"]=administrative
    if target is not None and len(summaries)==2:
        sources=[payload(x["wire"]["body"])["epoch_messages"] for x in t["calls"] if x["operation"]=="compact"]
        metrics["seen_again"]=any(r["kind"]=="observation" and any(
            z["position"]==target and z["type"]=="food" for z in r["data"]["resources"]) for r in sources[1])
        if post:
            view=payload([x for x in t["calls"] if x["operation"]=="decide"][-1]["wire"]["body"])["messages"][-1]["data"]
            metrics["visible_post"]=any(z["position"]==target and z["type"]=="food" for z in view["resources"])
    metrics.update(forced=sum(x["forced"] for x in successes),active=sum(not x["forced"] for x in successes),
                   candidate=target is not None,ticks=t["ticks"],failure=failed and not administrative)
    last=t["frames"][-1]
    metrics.update(dead=not last["residents"]["ada"]["alive"],paused=last["runtime"]["ada"]["paused"],
                   tick_limit=t["ticks"]==36,wake_limit=sum(x["operation"]=="decide" and "error" not in x
                   for x in t["calls"])==24)
    for j,x in enumerate(successes,1):
        metrics[f"d{j}_forced"]=bool(x["forced"])
        metrics[f"d{j}_active"]=not x["forced"]
    metrics["recheck_n"]=target is not None and len(summaries)==2
    metrics["postcheck_n"]=target is not None and post
    return metrics,target,summaries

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
    for call,slot in zip(calls,slots):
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
    return classify(t,failed,any(r["event"]=="stop_before_dispatch" and r["world"]==i for r in rows))

def prefix(out=OUT):
    info=status(out)
    need("reserved" in info,"no ledger")
    rows=w.ledger(out)
    need(rows and h(read(out/"started.json"))==rows[0]["approval"] and rows[0]["simulation"]==(out!=OUT),"lock")
    used=o.history()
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
            costs+=D(r["bill"]["zero_CNY"])
        if r["event"]=="accepted":
            need(r["n"]==accepted and h(read(out/f"packet-{accepted}.json"))==r["packet"],"packet")
            accepted+=1
    worlds=[]
    for event in rows:
        if event["event"]!="world":continue
        i=event["world"]
        t=read(out/f"trace-{i}.json")
        need(i==len(worlds) and h(t)==event["trace"],"trace integrity")
        metrics,_,_=verify(out,i,t,rows,event["metrics"]["failure"] or event["metrics"]["administrative"])
        need(metrics==event["metrics"],"outcome")
        worlds.append(metrics)
    keys=("first","second","linked","successor","right_censored","lost_to_failure","candidate","active","forced","failure","administrative","seen_again","visible_post",
          "d1_active","d1_forced","d2_active","d2_forced","recheck_n","postcheck_n","dead","paused","tick_limit","wake_limit")
    return dict(**info,simulation=out!=OUT,anchor=h(rows[-1]),planned=2,
                started=sum(x["event"]=="begin" for x in rows),traces=len(worlds),
                accepted=accepted,funnel={k:sum(m.get(k,0) for m in worlds) for k in keys})

def package(out,items,log):
    for r in (1,2):
        key={secrets.token_hex(16):k for k in items}
        packet=[dict(id=k,summary=items[v],target=read(out/"truth.json")[v[0]]) for k,v in key.items()]
        secrets.SystemRandom().shuffle(packet)
        save(out/f"review-{r}.json",packet)
        save(out/f"key-{r}.json",key)
        log("sealed",r=r,key=h(key),packet=h(packet))

def audit(out=OUT):
    info=prefix(out)
    need(info["state"]=="complete" and info["started"]==info["traces"]==2
         and info["accepted"]==info["reserved"]==info["receipts"],"incomplete")
    admit(out,read(out/"started.json"))
    rows=w.ledger(out)
    expected={}
    truth={}
    for i in range(2):
        _,target,texts=classify(read(out/f"trace-{i}.json"),False)
        if target is not None:
            truth[str(i)]=target
            expected.update({f"{i}-{j}":text for j,text in enumerate(texts)})
    need(read(out/"truth.json")==truth,"target")
    for r in (1,2):
        seal,=[x for x in rows if x["event"]=="sealed" and x["r"]==r]
        key=read(out/f"key-{r}.json")
        packet=read(out/f"review-{r}.json")
        need(h(key)==seal["key"] and h(packet)==seal["packet"] and
             all(x["target"]==truth[key[x["id"]][0]] for x in packet) and
             {key[x["id"]]:x["summary"] for x in packet}==expected,"packet")
    return dict(**info,review_count=len(expected))

def run_once(review,sender,*,out=OUT):
    if out==OUT:
        need(getattr(sender,"__code__",None) in stage1.proxy_sender.__code__.co_consts and
             getattr(sender,"__name__",None)=="send","sender")
    else:need(getattr(sender,"_mock_only",False) is True and out.resolve()!=OUT.resolve(),"isolation")
    need(status(out)["state"]=="paused" and not (out/"STOP").exists(),"single use")
    admit(out,review)
    save(out/"started.json",review)
    tx=Tx(out,review,sender)
    tx.log("start",approval=h(review),simulation=out!=OUT)
    items={}
    truth={}
    try:
        for i,seed in enumerate(SEEDS):
            need(not (out/"STOP").exists(),"pause")
            tx.log("begin",world=i)
            f=Provider(i,tx)
            t,_=d.run_experiment(d.scene(),seed,36,resident_provider=f,stop_when=f.stop)
            save(out/f"trace-{i}.json",t)
            failed=tx.terminal or f.failure
            need(w.ledger(out)==tx.rows,"ledger")
            metrics,target,texts=verify(out,i,t,tx.rows,failed)
            tx.log("world",world=i,trace=h(t),metrics=metrics)
            need(not failed and not (out/"STOP").exists(),"stop")
            if target is not None:
                truth[str(i)]=target
                items.update({f"{i}-{j}":text for j,text in enumerate(texts)})
        save(out/"truth.json",truth)
        package(out,items,tx.log)
        tx.log("complete")
    except Exception:
        if status(out)["state"]=="consumed_no_resume":
            reason="invalid_paid" if any(r["event"]=="invalid_paid" for r in tx.rows) else "halted"
            tx.log(reason)
        raise RuntimeError("stopped, inspect status and prefix, never resume") from None
    return audit(out)

def lock(r,grades,anchor,out=OUT):
    rows=w.ledger(out)
    need(r in (1,2) and rows[-1]["event"]=="complete" and h(rows[-1])==anchor,"anchor")
    packet=read(out/f"review-{r}.json")
    seal,=[x for x in rows if x["event"]=="sealed" and x["r"]==r]
    need(packet and h(packet)==seal["packet"] and set(grades)=={x["id"] for x in packet},"coverage")
    for x in packet:
        g=grades[x["id"]]
        need(set(g)=={"label","spans"} and g["label"] in ("correct","partial","omitted","contradicted")
             and type(g["spans"]) is list and (not g["spans"])==(g["label"]=="omitted"),"schema")
        for a,b in g["spans"]:
            need(type(a) is type(b) is int and 0<=a<b<=len(x["summary"]) and x["summary"][a:b].strip(),"span")
    obj=dict(r=r,grades=grades,anchor=anchor)
    save(out/f"locked-{r}.json",obj)
    return h(obj)

def compare(digests,anchor,out=OUT):
    locks=[read(out/f"locked-{r}.json") for r in (1,2)]
    need([h(x) for x in locks]==digests and all(x["anchor"]==anchor and x["r"]==r
         for r,x in enumerate(locks,1)),"seals")
    need(audit(out)["anchor"]==anchor,"changed")
    labels=[]
    for r,item in enumerate(locks,1):
        key=read(out/f"key-{r}.json")
        labels.append({key[k]:v["label"] for k,v in item["grades"].items()})
    result=dict(raters=labels,agreed=sum(labels[0][k]==labels[1][k] for k in labels[0]))
    save(out/"joined.json",result)
    return result

if __name__=="__main__":
    need(sys.argv[1:] in (["plan"],["status"],["prefix"],["audit"]),"read-only CLI")
    print(wire(dict(plan=plan,status=status,prefix=prefix,audit=audit)[sys.argv[1]]()))
