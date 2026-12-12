"""Dream panel v1. CLI is read-only. Only a coordinator can provide the reviewed sender."""
import os, re, sys
from pathlib import Path
from decimal import Decimal as D
import retention_panel as p
import panel_blind as b
import discovery_pilot as d
from discovery_pilot import c, need, archive
from cai_once import h, save, wire, strict_json, stage1

OUT=c.ROOT/"valley-panel-15-once-v1"
MANIFEST="80c24be125d291a28c65091393c173fd92b1d066151bacfd97a709792f2cbc39"
PINS={p:"87b19d614c399f546d7a0f20a0485fcf125778a5f901b72d113f3f440758a6a0",
      b:"95679f518434933ee23b745e94b3380ffad937ee22b5ddcf90c38bf4fd3786e9",
      d:"e99e837d81f4f56cf6e4a14cb91a975484eaedb8e06695bff26ae833fd965010",
      c:"7d799d6fe79f30a56f53476fc76c59232b5e67794d3e0972dae64ec44fc36484"}
FIRST=D("5.6064488")
CAP=D("5.8008728")
SLOTS=[(i,s) for i in range(1,6) for s in (("A","B1","B2") if i%2 else ("B1","A","B2"))]

def evidence(case,seq):
    seed,name=case
    rel,pin,_=p.SOURCES[seed]
    path=c.ROOT.parent/"demiurge-natural-live/online/public/data"/rel/"trace.json"
    trace=strict_json(c.read(path,pin).decode())
    end=next(q["tick"] for q in trace["calls"] if q["resident"]==name and q["operation"]=="compact")
    events=[e for f in trace["frames"] if f["tick"]<end for e in f["events"] if e.get("resident")==name]
    obs=[e["observation"] for e in events if e["kind"]=="perceived"]
    actions=[dict(action=e["action"]["kind"],result=e["result"]) for e in events if e["kind"]=="action"]
    need(actions==[r["data"] for r in seq if r["kind"]=="feedback"],"settlement")
    shown=[r["data"] for r in seq if r["kind"]=="observation"]
    need(len(obs)==len(shown) and sum(r["kind"]=="feedback" for r in seq[:27])==9,"split")
    sites=set()
    for j,(a,z) in enumerate(zip(shown,obs)):
        need(all(a[k]==z[k] for k in ("self","inventory","tick")),"observation")
        for kind,_,v in a["perception"]["details"]:
            if kind=="resources" and v.get("type")=="stone" and "position" in v:
                need(j>=9 and any(t["type"]=="stone" and t["position"]==v["position"]
                                 for t in z["resources"]),"visible coordinate")
                sites.add(tuple(v["position"]))
    def materials(rows):
        return [a["result"]["item"]["type"] for a in rows if a["action"]=="gather" and a["result"]["ok"]]
    early,late=materials(actions[:9]),materials(actions[9:])
    need(len(sites)==1 and "wood" in early and "wood" not in late,"anchors")
    return [early[0],True,early.count("wood"),list(next(iter(sites))),"food" in late]

def build(i,s,prior,used):
    seq=p.load(*p.NAMES[i-1])
    body,g=p.request(seq,s,prior,used)
    obj=strict_json(body)
    need(g["reserve_B"]==1024 and g["sha256"]==c.digest(body.encode()) and
         obj["model"]==c.nt.MAAS_MODEL and obj["max_completion_tokens"]==8192 and
         obj["enable_thinking"] is True and obj["stream"] is False,"protocol")
    data=strict_json(obj["messages"][-1]["content"])
    need(data["budget_bytes"]==1024 and data["previous_dream"]==prior and
         data["epoch_messages"]=={"A":seq,"B1":seq[:27],"B2":seq[27:]}[s],"lineage")
    return body.encode(),g

def template():
    for m,pin in PINS.items():c.read(Path(m.__file__),pin)
    used,first=archive()
    need(first==FIRST and first+15*c.UNIT==CAP and stage1.PUBLIC_TARIFF[0]==
         (32000,D(".20"),D(".04"),D(".80")),"pricing")
    history=h(sorted(used))
    rows=[]
    facts=[]
    for i,case in enumerate(p.NAMES,1):
        seq=p.load(*case)
        facts.append(evidence(case,seq))
        row=dict(index=i,source=h(seq),length=len(seq))
        for s in ("A","B1"):row[s]=build(i,s,"",used)[1]
        g=build(i,"B2",chr(92)*511,set(used))[1]
        row.update(stress_bytes=g["bytes"],stress_proxy=g["local_proxy_with_margin"])
        rows.append(row)
    need(h(rows)==MANIFEST and len(used)==152,"panel drift")
    return dict(scope=OUT.name,entry=c.digest(Path(__file__).read_bytes()),manifest=MANIFEST,
                fixed=[{s:r[s]["sha256"] for s in ("A","B1")} for r in rows],history=history,anchors=h(facts),endpoint=stage1.ENDPOINT,model=c.nt.MAAS_MODEL,
                slots=SLOTS,minimum=str(CAP),increment=str(15*c.UNIT),reference="",cap="",
                fresh_panel_approval=False,tariff_verified=False,history_exclusive=False)

def init(out=OUT):
    plan=template()
    out.mkdir(mode=0o700)
    fd=os.open(out.parent,os.O_DIRECTORY|os.O_RDONLY)
    try:os.fsync(fd)
    finally:os.close(fd)
    save(out/"paused.json",plan)
    return h(plan)

def admit(out,review):
    plan=template()
    need(h(b.read(out/"paused.json"))==h(plan),"stale plan")
    ref=review["reference"]
    need(type(ref) is str and re.fullmatch(r"panel15-[A-Za-z0-9._-]{1,90}",ref),"reference")
    need(type(review["cap"]) is str and re.fullmatch(r"[0-9]+[.][0-9]{1,8}",review["cap"])
         and CAP<=D(review["cap"])<=D("5.81"),"cap")
    plan.update(reference=ref,cap=review["cap"],fresh_panel_approval=True,
                tariff_verified=True,history_exclusive=True)
    need(wire(plan)==wire(review),"approval binding")
    return plan

def receipt(meta,model):
    m=meta["model"]
    need(m in (c.nt.MAAS_MODEL,*stage1.OFFICIAL_SNAPSHOTS) and model in (None,m),"model")
    u=meta["usage"]
    P,H,O,T,R=(u["prompt_tokens"],u["prompt_tokens_details"]["cached_tokens"],
               u["completion_tokens"],u["total_tokens"],u["completion_tokens_details"]["reasoning_tokens"])
    need(all(type(v) is int for v in (P,H,O,T,R)) and 0<=H<=P<=32000 and P>0 and
         0<=R<=O<=8202 and O>0 and T==P+O,"usage")
    if "prompt_cache_hit_tokens" in u:need(type(u["prompt_cache_hit_tokens"]) is int and u["prompt_cache_hit_tokens"]==H,"cache")
    if "reasoning_tokens" in u:need(type(u["reasoning_tokens"]) is int and u["reasoning_tokens"]==R,"reasoning")
    zero=stage1.public_cost(P,0,O)
    cost=stage1.public_cost(P,H,O)
    need(cost==((P-H)*D(".20")+H*D(".04")+O*D(".80"))/1000000 and cost<=zero<=c.UNIT,"rate")
    return dict(model=m,P=P,H=H,O=O,T=T,R=R,public_CNY=str(cost),zero_CNY=str(zero))

def dream(meta):
    choice,=meta["choices"]
    msg=choice["message"]
    need(choice["finish_reason"]=="stop" and msg["role"]=="assistant" and
         not any(msg.get(k) for k in ("tool_calls","function_call","refusal")),"termination")
    obj=strict_json(msg["content"])
    need(type(obj) is dict and set(obj)=={"dream"} and c.valid(obj["dream"]),"format")
    return obj["dream"]

def verify_summary(out,rows):
    # Validate saved evidence against the chain before releasing either packet.
    items=[b.read(out/f"answer-{k}.json") for k in range(15)]
    need([h(item) for item in items]==[x["digest"] for x in rows if x["event"]=="valid"],"answers")
    need([item["body_sha256"] for item in items]==[x["body_sha256"] for x in rows if x["event"]=="reserved"],"wire")
    for k,(i,s) in enumerate(SLOTS):
        reservation=[x for x in rows if x["event"]=="reserved"][k]
        need(b.read(out/f"dispatch-{k}.json")==dict(reserved=h(reservation)),"dispatch")
        source=items[SLOTS.index((i,"B1"))] if s=="B2" else None
        need(reservation["prior"]==h(source["dream"] if source else "") and
             reservation["parent"]==(source["body_sha256"] if source else None),"parent")
    for r in (1,2):
        packet=b.read(out/f"blind/review-{r}.json")
        need(h(packet)==b.read(out/"blind/seal.json")[str(r)][0],"packet")

def journal(out):
    rows=[]
    for j,f in enumerate(sorted(out.glob("event-*.json"))):
        row=b.read(f)
        need(f.name=="event-%03d.json"%j and row["prev"]==(h(rows[-1]) if rows else None),"broken ledger")
        rows.append(row)
    return rows

def status(out=OUT):
    if not out.exists():return dict(state="uninitialized")
    if not (out/"started.json").exists():
        if any(out.glob("event-*.json")) or any(out.glob("dispatch-*.json")):
            return dict(state="ledger_error_no_resume",hold_CNY=str(c.RESERVE))
        return dict(state="paused" if (out/"paused.json").exists() else "incomplete_init")
    try:
        rows=journal(out)
        rs=[x["usage"] for x in rows if x["event"]=="receipt"]
        n=sum(x["event"]=="reserved" for x in rows)
        need(len(list(out.glob("dispatch-*.json")))<=n,"missing reservation")
        pending=n-len(rs)
        need(pending in (0,1),"count")
        state="unresolved" if pending else "consumed_no_resume"
        if rows and rows[-1]["event"]=="sealed" and len(rs)==15:state="awaiting_reviews"
        if rows and rows[-1]["event"]=="invalid":state="invalid_paid"
        if rows and rows[-1]["event"]=="halt":state="halted"
        return dict(state=state,reserved=n,receipts=len(rs),hold_CNY=str(c.RESERVE*pending),
                    valid=sum(x["event"]=="valid" for x in rows),
                    **{k:sum(r[k] for r in rs) for k in ("P","H","O","T","R")},
                    **{k:str(sum((D(r[k]) for r in rs),D(0))) for k in ("zero_CNY","public_CNY")})
    except Exception:return dict(state="ledger_error_no_resume",hold_CNY=str(c.RESERVE))

def run_once(review,sender):
    return _run(OUT,review,sender)

def _run(out,review,sender):
    if out==OUT:
        need(getattr(sender,"__code__",None) in stage1.proxy_sender.__code__.co_consts and
             getattr(sender,"__name__",None)=="send","sender")
    else:need(getattr(sender,"_mock_only",False) is True and out.resolve()!=OUT.resolve(),"test isolation")
    need(status(out)["state"]=="paused" and not (out/"STOP").exists(),"single use")
    plan=admit(out,review)
    save(out/"started.json",plan)
    rows=[]
    def log(event,**kw):
        row=dict(event=event,utc=c.now(),prev=h(rows[-1]) if rows else None,**kw)
        save(out/("event-%03d.json"%len(rows)),row)
        rows.append(row)
    log("admitted",approval=h(plan))
    answers=[]
    model=None
    used=set()
    spent=D(0)
    for j,(i,s) in enumerate(SLOTS):
        try:
            need(not (out/"STOP").exists() and journal(out)==rows,"hold or drift")
            past,first=archive()
            need(h(sorted(past))==plan["history"] and first==FIRST and
                 first+spent+(15-j)*c.UNIT<=CAP,"carry")
            prior=""
            parent=None
            if s=="B2":
                k=SLOTS.index((i,"B1"))
                source=b.read(out/f"answer-{k}.json")
                need(source==answers[k] and h(source)==[x for x in rows if x["event"]=="valid"][k]["digest"],"chain")
                prior=source["dream"]
                parent=source["body_sha256"]
            body,g=build(i,s,prior,used|past)
            code=g["sha256"]
            if s!="B2":
                need(code==plan["fixed"][i-1][s],"fixed")
            used.add(code)
            need(len(used)==j+1 and not (out/"STOP").exists(),"duplicate or pause")
        except Exception:
            log("halt",ordinal=j)
            raise RuntimeError("pre-dispatch stop") from None
        log("reserved",ordinal=j,index=i,slot=s,body_sha256=code,prior=h(prior),parent=parent,
            gate=g,hold=str(c.RESERVE),covered=str(first+spent))
        save(out/f"dispatch-{j}.json",dict(reserved=h(rows[-1])))
        statuses=[]
        def header(n):
            statuses.append(n)
            log("headers",ordinal=j,http=n if type(n) is int else None)
        try:
            raw=sender(body,header)
            need(statuses==[200] and type(statuses[0]) is int and type(raw) is bytes and
                 len(raw)<=c.ta.MAX_RESPONSE_BYTES,"http")
            meta=strict_json(raw.decode())
            usage=receipt(meta,model)
        except Exception:
            log("unknown",ordinal=j)
            raise RuntimeError("stop with hold") from None
        model=usage["model"]
        spent+=D(usage["zero_CNY"])
        log("receipt",ordinal=j,usage=usage,response=c.digest(raw))
        try:
            text=dream(meta)
        except Exception:
            log("invalid",ordinal=j)
            raise RuntimeError("invalid paid result") from None
        item=dict(index=i,slot=s,body_sha256=code,dream=text)
        save(out/f"answer-{j}.json",item)
        log("valid",ordinal=j,digest=h(item),encoded_bytes=len(wire(text).encode()))
        answers.append(item)
    need(journal(out)==rows and answers==[b.read(out/f"answer-{k}.json") for k in range(15)],"audit")
    b.prepare(answers,out/"blind")
    log("sealed",seal=h(b.read(out/"blind/seal.json")))
    return status(out)

def audit(out=OUT):
    need(status(out)["state"]=="awaiting_reviews","incomplete")
    rows=journal(out)
    folder=out/"blind"
    need(h(b.read(folder/"seal.json"))==rows[-1]["seal"],"blind drift")
    verify_summary(out,rows)
    return h(rows[-1])

def lock(r,grades,anchor,out=OUT):
    need(audit(out)==anchor,"anchor")
    return b.lock(out/"blind",r,grades)

def compare(digests,anchor,out=OUT):
    need(audit(out)==anchor and len(set(digests))==2,"anchor or seals")
    folder=out/"blind"
    for r in (1,2):
        need(h(b.read(folder/f"review-{r}.json"))==b.read(folder/"seal.json")[str(r)][0],"packet")
    result=b.compare(folder,digests)
    raters=[]
    for r in (1,2):
        packet=b.read(folder/f"review-{r}.json")
        need(h(packet)==b.read(folder/"seal.json")[str(r)][0],"packet")
        mapping={k:(tuple(case),s) for k,(case,s) in b.read(folder/f"secret-{r}.json").items()}
        raters.append(p.decode(b.read(folder/f"locked-{r}.json")["grades"],mapping))
    # Report each rater, plus strict agreement. No disagreement becomes an omission.
    for name,group in (("primary",p.OLD[:1]),("old",p.OLD)):
        counts=[]
        for pair in ([raters[0]],[raters[1]],raters):
            written=retained=eligible=loss=unknown=0
            for case in p.NAMES:
                for fact in group:
                    a,u,v=[{x[case,s,fact] for x in pair} for s in ("A","B1","B2")]
                    if u!={"correct"}:continue
                    written+=1
                    retained+=int(v=={"correct"})
                    if a=={"correct"}:
                        eligible+=1
                        loss+=int(len(v)==1 and "correct" not in v)
                        unknown+=int(len(v)>1)
            counts.append(dict(written=written,retained=retained,eligible=eligible,loss=loss,
                               disputed_terminal=unknown))
        result[name+"_counts"]=counts
    save(folder/"counts.json",result)
    return result

if __name__=="__main__":
    need(sys.argv[1:] in (["plan"],["status"]),"plan or status")
    print(wire(template() if sys.argv[1]=="plan" else status()))

