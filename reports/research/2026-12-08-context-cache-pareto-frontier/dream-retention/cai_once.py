"""Cai 1024, isolated Dream only. Original gate adapted from the project's
wake_receipt_2x2_live and stage2. No credential access or transport setup.
The coordinator supplies the existing reviewed stage1.proxy_sender closure.
"""
from pathlib import Path
from decimal import Decimal as D
from hashlib import sha256
from datetime import datetime, timezone
import os, re, secrets, json
import stage1, stage2, profile, wake_receipt_2x2_live as old
from demiurge import native_tools as nt, text_adapter as ta
from demiurge.world import strict_json

ROOT=Path(stage2.__file__).resolve().parents[4]
OUT=ROOT/'valley-cai-default-dream-1024-once-v1'
FILES={
  "stage1-live-publication/ledger-redacted.jsonl": "ec75d52d1b456ed002c86cc10f7d2de60babdfa548a968b437902e7e8c6331d2",
  "transport-diagnosis/archived-ledger-redacted.jsonl": "ec75d52d1b456ed002c86cc10f7d2de60babdfa548a968b437902e7e8c6331d2",
  "stage1-continuation-ba5a345b298e/ledger-redacted.jsonl": "64d7c2962799d6e0d8ed3ce9903bcfa691676ee4d6b2b4ccda44058c8430466b",
  "stage2-paired-live/ledger-redacted.jsonl": "e9f05cf89a407317f2091f504d9a03aa21900f70e1055b3a7036b0e3ba7ddda8",
  "stage2-paired-continuation/ledger-redacted.jsonl": "03bbf5ecb7303879af0d8c98b7c640afab65d0357f3c5c82ec334b09245d406d",
  "wake-receipt-2x2-live-27d9aabc4a20/ledger-redacted.jsonl": "3e2f05ceb64d0f8aefff7d98b6b6be3e8fc93e1b5e53f450cf767b8d3a9f1cf1",
  "bundles/dream-default-validation/raw/ledger.jsonl": "f9badd4ed759ce9f8b2a64b951a5d80ae0d879ce6b79d47bed35bc95a80cc168",
  "bundles/dream-recurrence/raw/ledger.jsonl": "7d3eeb77c64336cc97bdb5b615a60f7e5488cdc6e9e99b4d3a03d0d1e6503190",
  "bundles/dream-budget-study/ledger.jsonl": "1842851358c0a2f3ee2a0292194bdce1dbd11ccae570d1d309aeacc7e2a8ede6",
  "bundles/stage2-qwen/ledger-redacted.jsonl": "1b4242aa5472d28074ae1345243ff82bf95147eed9c6a7a6e7277b388fdda378",
  "bundles/stage1-qwen/attempts-redacted.jsonl": "4042c762405058453ab19dd1f328c721befd73b53e46178e32e00b8d5e3322f6",
  "../swi-post-swm-stage1-resume-live/ledger.jsonl": "822ca603eb02194441be41ba5443d09c223d3aabdb62c4ea13fbe18f5a3a08f0"
}
PINS={
stage1:"33f94caf754e76a263446f5697ccad199334d9587da846e6304a97e7f97cc820",
stage2:"6738af7af41341a3cc8297d55b1610fa42206241ffd864a74089a9ff085feda7",
profile:"51d51a44a0971f0d95a5d4b0434904e330008b8e08385a234196f8f13ccf20d2",
old:"c8b7aded533c94ff94a75c6b3f8500f3dc01c1534b1cf27106c9f47193b0ab0a",
nt:"560bfdbc18faf91d0c76b0b73fcced188b6b8c3bb94d3174e783b4f4875162de",
ta:"2e36a9189f622df4f66b7833f6cb84fc2e2f3bd0c75a3a10b0e65732c8a1ea83"}
FIXED={"A":"7923b67aa8e694e06a7bb482bbcfcc6d95a4246f9749d70c3ade48d588fbd797",
       "B1":"de5ea3a987e8957579a87340afe5906b30e3d154ac996b94f86a65a415627c5e"}
RESERVE=D("1.8291456")
PAST=D("0.1110052")
FIRST=3*RESERVE+PAST
UNIT=D("0.0129616")
MIN=FIRST+3*UNIT
wire=nt.wire_json
def digest(b):return sha256(b).hexdigest()
def h(obj):return digest(wire(obj).encode())
def check(ok,msg):
    if not ok: raise ValueError(msg)
def read(p,expected):
    b=p.read_bytes()
    check(digest(b)==expected,"file drift")
    return b
def history():
    used=set()
    total=D(0)
    for name,pin in FILES.items():
        for line in read(ROOT/name,pin).splitlines():
            if b'"reserved"' not in line and b'"receipt"' not in line and b'"request_sha256"' not in line:continue
            r=strict_json(line.decode())
            if r.get("event")=="reserved" or "request_sha256" in r:
                key=r.get("body_sha256") or r.get("request_sha256") or r["request"]["sha256"]
                check(re.fullmatch("[0-9a-f]{64}",key),"digest absent")
                used.add(key)
            if r.get("event")=="receipt" and name.startswith(("stage1-","stage2-","wake-")):
                total+=D(r["public_zero_cache_CNY"] if name.startswith("stage1-") else r["zero_CNY"])
    check(total==PAST and len(used)==139,"carry or historical count")
    return used
def inputs():
    root=ROOT.parent/'demiurge-natural-live/online/public/data/natural-valley-format/P2-23'
    read(root/'trace.json','f5f3ea4462009a02d0a3d922364583dd584bff54d774c145e3f25b24577da988')
    data=read(root/'requests.jsonl','0a237c3b433ee8f9e0b11e0340e63cf36794972d1d3ec788456a01624de567d1')
    src,=[r["input"] for r in map(json.loads,data.splitlines()) if (r["actor"],r["tick"],r["role"])==("cai",29,"dream")]
    ev=src["own_settled_events"]
    check(len(ev)==47 and src["previous_dream"]=="","source")
    return [ev[str(i)] for i in range(1,48)]
def valid(s):
    return type(s) is str and bool(s.strip()) and len(wire(s).encode())<=1024
def build(slot,events,prior=""):
    check(valid(prior) if slot=="B2" else prior=="","prior")
    rows={"A":events,"B1":events[:21],"B2":events[21:]}[slot]
    api=nt.ResearchInterface("S0",nt.MAAS_MODEL,nt.MAAS_MODEL,nt.MAAS_STAGE1_DEFAULT_DREAM)
    body=api.dream_body(dict(dream=prior,messages=rows),1024,ta.DREAM_INSTRUCTION)
    gate=stage2.gate_wire(body,"compact","S0",24500)
    check(gate["safe_proxy"] and gate["reserve_B"]==1024 and gate["bytes"]+4096<=32000
          and gate["local_proxy_with_margin"]-4096<=16000,"proxy")
    check(gate["sha256"]==digest(body.encode()) and (slot=="B2" or gate["sha256"]==FIXED[slot]),"wire")
    return body.encode(),gate
def preflight():
    for mod,pin in PINS.items():read(Path(mod.__file__),pin)
    old.verify_history()
    check(stage1.ENDPOINT==old.ROUTE and stage1.DISPATCH_RESERVE_CNY==RESERVE and
          stage1.public_cost(32000,0,8202)==UNIT and stage2.OUTPUT_LIMIT["compact"]==8202,"tariff")
    ev=inputs()
    used=history()
    for slot in FIXED:
        check(build(slot,ev)[1]["sha256"] not in used,"duplicate")
    build("B2",ev,chr(92)*511)
    return ev,used
def template():
    ev,used=preflight()
    return dict(scope=OUT.name,source=h(ev),history=h(FILES),unique=len(used),entry=digest(Path(__file__).read_bytes()),
                endpoint=stage1.ENDPOINT,route="qwen-maas-pay-as-you-go",model=nt.MAAS_MODEL,
                slots=["A","B1","B2"],fixed=FIXED.copy(),max_attempts=3,minimum=str(MIN),
                cap="",approval_reference="",explicit_approval=False,accept_tariff_and_proxy=False,
                history_current_and_exclusive=False)
def approve(review):
    req=template()
    check(type(review) is dict and review.keys()==req.keys(),"schema")
    ref=review["approval_reference"]
    cap=review["cap"]
    check(type(ref) is str and re.fullmatch("[a-zA-Z0-9._-]{1,96}",ref) and type(cap) is str
          and re.fullmatch(r"[0-9]+(?:[.][0-9]{1,8})?",cap) and MIN<=D(cap)<=D("5.64"),"authority")
    req.update(cap=cap,approval_reference=ref,explicit_approval=True,accept_tariff_and_proxy=True,
               history_current_and_exclusive=True)
    check(wire(req)==wire(review),"binding")
    return D(cap)
def save(path,data):
    with path.open("xb") as f:
        os.fchmod(f.fileno(),0o600)
        f.write((wire(data)+"\n").encode())
        f.flush()
        os.fsync(f.fileno())
    fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)
def now():return datetime.now(timezone.utc).isoformat()
def run_once(review,sender):
    check(getattr(sender,"__code__",None) in stage1.proxy_sender.__code__.co_consts and
          getattr(sender,"__name__",None)=="send","reviewed sender required")
    return _execute(review,sender,OUT)
def _execute(review,sender,out):
    if out==OUT:
        check(getattr(sender,"__code__",None) in stage1.proxy_sender.__code__.co_consts and
              getattr(sender,"__name__",None)=="send","reviewed sender required")
    else:
        check(getattr(sender,"_fake_test",False) is True,"fixed destination")
    cap=approve(review)
    events,used=preflight()
    ledger=stage1.Ledger(out)
    def log(event,**kw):ledger.append(dict(event=event,utc=now(),**kw))
    log("admitted",review_sha256=h(review),entry=review["entry"],cap=str(cap),history=h(FILES))
    save(out/"private-approval.json",review)
    answers={}
    model=None
    spent=D(0)
    blind=[]
    key={}
    for i,slot in enumerate(("A","B1","B2"),1):
        prior=answers.get("B1","") if slot=="B2" else ""
        body,g=build(slot,events,prior)
        code=g["sha256"]
        if code in used or code in history():
            log("duplicate_not_sent",slot=slot,body_sha256=code)
            raise ValueError("duplicate")
        used.add(code)
        check(FIRST+spent+(4-i)*UNIT<=cap,"budget")
        log("reserved",slot=slot,attempt=i,body_sha256=code,gate=g,prior_sha256=h(prior),
            required_CNY=str(FIRST+spent),reserve=str(RESERVE))
        statuses=[]
        def status(k):
            statuses.append(k)
            log("headers",slot=slot,status=k if type(k) is int else None)
        try:
            raw=sender(body,status)
            check(statuses==[200] and type(raw) is bytes and len(raw)<=ta.MAX_RESPONSE_BYTES,"transport")
            meta=strict_json(raw.decode())
            m=meta["model"]
            check(m in (nt.MAAS_MODEL,*stage1.OFFICIAL_SNAPSHOTS) and model in (None,m),"model")
            model=m
            u=meta["usage"]
            p,c,o,t=u["prompt_tokens"],u["prompt_tokens_details"]["cached_tokens"],u["completion_tokens"],u["total_tokens"]
            check(all(type(x) is int for x in (p,c,o,t)) and 0<=c<=p<=32000 and p>0 and 0<o<=8202 and t==p+o,"usage")
        except Exception:
            log("uncertain",slot=slot,hold=str(RESERVE))
            raise RuntimeError("stop, preserve reservation") from None
        zero=stage1.public_cost(p,0,o)
        spent+=zero
        log("receipt",slot=slot,model=model,P=p,H=c,O=o,total=t,zero_CNY=str(zero),
            public_CNY=str(stage1.public_cost(p,c,o)),response_sha256=digest(raw))
        try:
            choice,=meta["choices"]
            msg=choice["message"]
            check(choice["finish_reason"]=="stop" and msg["role"]=="assistant" and
                  not msg.get("tool_calls") and not msg.get("function_call"),"response")
            check(type(msg["content"]) is str,"content")
            obj=strict_json(msg["content"])
            check(type(obj) is dict and set(obj)=={"dream"} and valid(obj["dream"]),"format")
        except Exception:
            log("invalid",slot=slot)
            raise RuntimeError("stop, invalid Dream") from None
        answers[slot]=obj["dream"]
        token=secrets.token_hex(16)
        key[token]=slot
        blind.append(dict(id=token,evidence=events[:21] if slot=="B1" else events,summary=answers[slot]))
        save(out/("private-"+slot+".json"),blind[-1])
        log("valid",slot=slot,encoded_bytes=len(wire(answers[slot]).encode()),answer_sha256=h(answers[slot]))
    secrets.SystemRandom().shuffle(blind)
    save(out/"private-map.json",key)
    save(out/"review-only.json",blind)
    log("awaiting_blind_review",packet=h(blind),zero_CNY=str(spent))
    return str(spent)

def lock_review(grades,out=OUT):
    """The coordinator invokes only after independent ratings have been returned."""
    packet=strict_json((out/"review-only.json").read_text())
    logs=list(map(strict_json,(out/"ledger-redacted.jsonl").read_text().splitlines()))
    check(logs[-1].get("event")=="awaiting_blind_review" and h(packet)==logs[-1]["packet"],"packet")
    check(set(grades)=={r["id"] for r in packet} and len(grades)==3,"review coverage")
    for case in packet:
        row=grades[case["id"]]
        keys={"food_location","fiber_location","fiber_gathered"}
        if len(case["evidence"])==47:keys.update(["moved_to_stone","stone_gathered"])
        check(set(row)=={"facts","unsupported","action_errors"} and set(row["facts"])==keys,"rubric")
        check(all(x in ("correct","partial","omitted","contradicted") for x in row["facts"].values()),"rating")
        for k in ("unsupported","action_errors"):
            check(type(row[k]) is list and all(type(s) is str for s in row[k]),"notes")
    save(out/"locked-grades.json",grades)
    key=strict_json((out/"private-map.json").read_text())
    check(set(key)==set(grades) and set(key.values())=={"A","B1","B2"},"mapping")
    expected={r["slot"]:r["answer_sha256"] for r in logs if r["event"]=="valid"}
    check(all(h(r["summary"])==expected[key[r["id"]]] for r in packet),"integrity")
    joined={key[k]:r["facts"] for k,r in grades.items()}
    old=[k for k,v in joined["B1"].items() if v=="correct"]
    retained=[k for k in old if joined["B2"][k]=="correct"]
    save(out/"joined.json",dict(locked_sha256=h(grades),facts=joined,initial=old,retained=retained))
