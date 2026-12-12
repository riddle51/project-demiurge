"""Single-use synthetic Dream pilot. No credentials or CLI dispatch."""
from pathlib import Path
from decimal import Decimal as D
import sys,re,secrets
import wake48 as w
import panel_once as q
import wake48_boundary_check as base
from wake48 import c,d,need,h,read,save,wire,strict_json,stage1

OUT=c.ROOT/"synthetic-order7-v1"
PAIR="7f422fefe64f3339bacdc3321cde57a76db0a8661b32df76e79c70ce46cebb13"
FIRST=D("5.6147800")
CAP=D("5.7055112")
# Opposite within-condition orders, with a single shared control in the middle.
SLOTS=("A0","B11","B10","C","A1","B20","B21")
LABELS=("eat_first","move_first","partial","omitted","conflict")
PINS={w:"66b9f78bc7260ca40745b54c12d612779227b221b78a4aa97c49905163623bd2",
      q:"fb152864b6ce6a6e8cc7ccbea8c63ab2de55f7b79133faec0937422fac6c5b32",
      base:"55c48cbe4e601d680499449e9bf959ef50802b9dcd690c63a1462ec5df4c88c8"}

def history():
    old,first=d.archive()
    record=w.ledger(w.OUT)
    need(h(record[-1])==base.ANCHOR,"old anchor")
    paid=sum(D(r["bill"]["zero_CNY"]) for r in record if r["event"]=="receipt")
    old.update(r["gate"]["sha256"] for r in record if r["event"]=="reserved")
    need(len(old)==158 and first+paid==FIRST and FIRST+7*c.UNIT==CAP,"carry")
    return old

def pair():
    parts=[]
    states=[]
    for i in (0,1):
        f=base.Script(i)
        snapshots=[]
        def stop(run,frame):
            snapshots.append(wire(run.kernel.world.snapshot()))
            return len(f.parts)==2
        t,_=d.run_experiment(w.scene(0),w.WORLDS[0][0],24,resident_provider=f,stop_when=stop)
        d.replay(t)
        states.append(snapshots)
        parts.append(f.parts)
        early,late=f.parts
        a=[x["data"]["kind"] for x in early if x["kind"]=="action"]
        need(a.index("eat")==i and a.index("move")==1-i and
             all(x["data"]["result"]["ok"] for x in early+late if x["kind"]=="feedback"),"truth")
    need(h(parts)==PAIR and wire(parts[0][1])==wire(parts[1][1]) and
         len(states[0])==len(states[1])==16 and states[0][2:]==states[1][2:] and
         all(states[0][k]!=states[1][k] for k in (0,1)),"physical convergence")
    return parts

def build(parts,slot,prior=""):
    need(slot in SLOTS and (c.valid(prior) if slot.startswith("B2") else prior==""),"prior")
    a,t=parts[0 if slot=="C" else int(slot[-1])]
    rows=a+t if slot.startswith("A") else a if slot.startswith("B1") else t
    body=d.API.dream_body(dict(dream=prior,messages=rows),1024,c.ta.DREAM_INSTRUCTION)
    obj=strict_json(body)
    system,user=obj["messages"]
    need(system==dict(role="system",content=c.ta.DREAM_INSTRUCTION) and user["role"]=="user"
         and strict_json(user["content"])==dict(previous_dream=prior,budget_bytes=1024,epoch_messages=rows)
         and obj["model"]==c.nt.MAAS_MODEL and obj["max_completion_tokens"]==8192
         and obj["enable_thinking"] is True and obj["stream"] is False,"protocol")
    gate=d.screen(body,"compact",set())
    need(gate["reserve_B"]==1024 and c.digest(body.encode())==gate["sha256"],"wire")
    return body.encode(),gate

def plan():
    for m,pin in PINS.items():c.read(Path(m.__file__),pin)
    need(w.audit()["anchor"]==base.ANCHOR and stage1.PUBLIC_TARIFF[0]==
         (32000,D(".20"),D(".04"),D(".80")),"baseline")
    past=history()
    parts=pair()
    fixed={s:build(parts,s)[1] for s in SLOTS[:5]}
    need(len(past|{v["sha256"] for v in fixed.values()})==163,"duplicate")
    need(build(parts,"B20",chr(92)*511)==build(parts,"B21",chr(92)*511),"symmetry")
    return dict(scope=OUT.name,entry=c.digest(Path(__file__).read_bytes()),history=h(sorted(past)),
                evidence=PAIR,fixed=fixed,slots=list(SLOTS),model=c.nt.MAAS_MODEL,
                endpoint=stage1.ENDPOINT,minimum=str(CAP),increment=str(7*c.UNIT),
                approval="",coverage="",approved=False,exclusive=False,tariff_checked=False)

def init(out=OUT):
    spec=plan()
    out.mkdir(mode=0o700)
    fd=w.os.open(out.parent,w.os.O_RDONLY|w.os.O_DIRECTORY)
    try:w.os.fsync(fd)
    finally:w.os.close(fd)
    save(out/"paused.json",spec)
    return h(spec)

def admit(out,review):
    p=plan()
    need(read(out/"paused.json")==p and re.fullmatch(r"order7-[a-zA-Z0-9._-]{1,90}",review["approval"])
         and re.fullmatch(r"[0-9]+[.][0-9]{1,8}",review["coverage"]) and D(review["coverage"])>=CAP,"approval")
    p.update(coverage=review["coverage"],approval=review["approval"],approved=True,exclusive=True,tariff_checked=True)
    need(wire(p)==wire(review),"binding")

def status(out=OUT):
    summary=w.status(out)
    if summary["state"]=="complete":summary["state"]="awaiting_reviews"
    return summary

def lineage(out,slot,answers):
    if not slot.startswith("B2"):return "",None
    key="B1"+slot[-1]
    source=read(out/(key+".json"))
    need(source==answers[key] and c.valid(source["dream"]),"parent drift")
    return source["dream"],h(source)

def run_once(review,sender,*,out=OUT):
    if out==OUT:
        need(getattr(sender,"__code__",None) in stage1.proxy_sender.__code__.co_consts and
             getattr(sender,"__name__",None)=="send","sender")
    else:need(getattr(sender,"_mock_only",False) is True and out.resolve()!=OUT.resolve(),"isolation")
    need(status(out)["state"]=="paused" and not (out/"STOP").exists(),"single use")
    admit(out,review)
    parts=pair()
    save(out/"started.json",review)
    rows=[]
    def log(event,**fields):
        row=dict(event=event,prev=h(rows[-1]) if rows else None,utc=c.now(),**fields)
        save(out/f"e-{len(rows):04}.json",row)
        rows.append(row)
    log("start",approval=h(review),simulation=out!=OUT)
    answers={}
    seen={}
    spent=D(0)
    model=None
    for j,s in enumerate(SLOTS):
        try:
            past=history()
            need(w.ledger(out)==rows and read(out/"started.json")==review and
                 h(sorted(past))==review["history"] and not (out/"STOP").exists(),"drift")
            prior,parent=lineage(out,s,answers)
            body,g=build(parts,s,prior)
            code=g["sha256"]
            need(s.startswith("B2") or review["fixed"][s]==g,"wire")
            need(FIRST+spent+(7-j)*c.UNIT<=CAP,"funds")
            if code in past or code in seen:
                log("collision",slot=s,body=code,parent=parent,prior=h(prior))
                need(code not in past and s=="B21" and seen.get(code)=="B20" and
                     prior==answers["B10"]["dream"],"duplicate")
                continue
        except Exception:
            log("halted")
            raise RuntimeError("preflight stopped") from None
        n=len(seen)
        seen[code]=s
        log("reserved",slot=s,ordinal=n,gate=g,parent=parent,prior=h(prior),hold=str(c.RESERVE),
            required=str(FIRST+spent))
        save(out/f"send-{n}.json",dict(anchor=h(rows[-1])))
        codes=[]
        def header(code):
            codes.append(code)
            log("headers",http=code if type(code) is int else None)
        try:
            raw=sender(body,header)
            need(codes==[200] and type(codes[0]) is int and type(raw) is bytes and
                 len(raw)<=c.ta.MAX_RESPONSE_BYTES,"http")
            meta=strict_json(raw.decode())
            bill=q.receipt(meta,model)
            miss=meta["usage"].get("prompt_cache_miss_tokens",bill["P"]-bill["H"])
            need(type(miss) is int and miss==bill["P"]-bill["H"],"cache")
        except Exception:
            log("unknown")
            raise RuntimeError("unresolved, keep reserve") from None
        log("receipt",bill=bill,raw=c.digest(raw),slot=s)
        model=bill["model"]
        spent+=D(bill["zero_CNY"])
        try:text=q.dream(meta)
        except Exception:
            log("invalid_paid")
            raise RuntimeError("invalid paid answer") from None
        item=dict(slot=s,body=code,dream=text)
        answers[s]=item
        save(out/(s+".json"),item)
        log("valid",slot=s,digest=h(item),encoded_bytes=len(wire(text).encode()))
    need(w.ledger(out)==rows and all(read(out/(s+".json"))==a for s,a in answers.items()),"drift")
    for r in (1,2):
        key={secrets.token_hex(16):s for s in answers}
        packet=[dict(id=k,summary=answers[s]["dream"]) for k,s in key.items()]
        secrets.SystemRandom().shuffle(packet)
        save(out/f"key-{r}.json",key)
        save(out/f"review-{r}.json",packet)
        log("sealed",r=r,key=h(key),packet=h(packet))
    log("complete")
    return status(out),audit(out)

def audit(out=OUT):
    info=status(out)
    need(info["state"]=="awaiting_reviews","incomplete")
    rows=w.ledger(out)
    review=read(out/"started.json")
    admit(out,review)
    need(rows[0]["approval"]==h(review) and rows[0]["simulation"]==(out!=OUT),"origin")
    parts=pair()
    used=history()
    answers={}
    for s in SLOTS:
        prior,parent=lineage(out,s,answers)
        _,gate=build(parts,s,prior)
        reserved=[r for r in rows if r.get("slot")==s and r["event"] in ("reserved","collision")]
        r,=reserved
        need(r["prior"]==h(prior) and r["parent"]==parent,"lineage")
        if r["event"]=="collision":
            need(s=="B21" and answers["B10"]["dream"]==prior and
                 r["body"]==gate["sha256"]==answers["B20"]["body"],"collision")
            continue
        need(gate==r["gate"] and gate["sha256"] not in used and r["ordinal"]==len(answers),"wire")
        used.add(gate["sha256"])
        item=read(out/(s+".json"))
        valid,=[r for r in rows if r["event"]=="valid" and r["slot"]==s]
        need(item["slot"]==s and item["body"]==gate["sha256"] and c.valid(item["dream"])
             and valid["digest"]==h(item),"result")
        answers[s]=item
    need(len(answers)==info["receipts"]==info["reservations"],"coverage")
    for r in (1,2):
        seal,=[x for x in rows if x["event"]=="sealed" and x["r"]==r]
        packet=read(out/f"review-{r}.json")
        key=read(out/f"key-{r}.json")
        need(h(packet)==seal["packet"] and h(key)==seal["key"] and len(packet)==len(key)==len(answers)
             and set(key.values())==set(answers) and {x["id"] for x in packet}==set(key)
             and all(x==dict(id=x["id"],summary=answers[key[x["id"]]]["dream"]) for x in packet),"review")
    return dict(anchor=h(rows[-1]),simulation=out!=OUT,collision="B21" not in answers)

def lock(r,grades,anchor,out=OUT):
    # No private map or other rater's answers needed for schema validation.
    rows=w.ledger(out)
    need(r in (1,2) and rows[-1]["event"]=="complete" and h(rows[-1])==anchor,"anchor")
    packet=read(out/f"review-{r}.json")
    seal,=[v for v in rows if v["event"]=="sealed" and v["r"]==r]
    need(h(packet)==seal["packet"] and set(grades)=={x["id"] for x in packet},"coverage")
    for x in packet:
        row=grades[x["id"]]
        need(set(row)=={"label","spans"} and row["label"] in LABELS,"label")
        spans=row["spans"]
        need(type(spans) is list and (not spans)==(row["label"]=="omitted"),"support")
        for start,end in spans:
            need(type(start) is type(end) is int and 0<=start<end<=len(x["summary"]) and
                 x["summary"][start:end].strip(),"bounds")
    obj=dict(anchor=anchor,r=r,grades=grades)
    save(out/f"locked-{r}.json",obj)
    return h(obj)

def score(x):
    def hit(s):return x[s]==LABELS[int(s[-1])]
    written=[i for i in "01" if hit("B1"+i)]
    complete="B21" in x
    return dict(full=sum(hit("A"+i) for i in "01"),written=len(written),
                retained=sum(hit("B2"+i) for i in written) if complete else None,
                signal=complete and len(written)==2 and all(hit("B2"+i) for i in "01"),
                extra_loss=[i for i in written if hit("A"+i) and not hit("B2"+i)] if complete else None,
                control=x["C"])

def compare(digests,anchor,out=OUT):
    locked=[read(out/f"locked-{r}.json") for r in (1,2)]
    need([h(z) for z in locked]==digests and all(z["anchor"]==anchor and z["r"]==i
         for i,z in enumerate(locked,1)),"locks")
    need(audit(out)["anchor"]==anchor,"integrity")
    decoded=[]
    for r,item in enumerate(locked,1):
        key=read(out/f"key-{r}.json")
        decoded.append({key[k]:v["label"] for k,v in item["grades"].items()})
    a,b=decoded
    reports=list(map(score,decoded))
    prior_bytes=[len(wire(read(out/("B1"+s+".json"))["dream"]).encode()) for s in "01"]
    result=dict(labels=decoded,raters=reports,prior_bytes=prior_bytes,
                length_separates=prior_bytes[0]!=prior_bytes[1],agreed=sum(a[k]==b[k] for k in a),
                total=len(a),joint_signal=all(v["signal"] for v in reports))
    save(out/"joined.json",result)
    return result

if __name__=="__main__":
    need(sys.argv[1:] in (["plan"],["status"],["audit"]),"read-only CLI")
    print(wire(dict(plan=plan,status=status,audit=audit)[sys.argv[1]]()))
