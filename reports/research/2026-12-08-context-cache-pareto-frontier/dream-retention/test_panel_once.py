"""No network, no credential. Exercise the same transaction with temporary destinations."""
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch
import panel_once as q
from panel_once import c,b,p,need,h,wire,D

def reject(fn):
    try:fn()
    except (ValueError,RuntimeError,FileExistsError,FileNotFoundError,KeyboardInterrupt):return
    raise AssertionError("expected refusal")

class Fake:
    _mock_only=True
    def __init__(self,out,kind):
        self.out=out
        self.kind=kind
        self.n=0
        self.seen=set()
    def __call__(self,body,status):
        k=self.n
        self.n+=1
        row=q.journal(self.out)[-1]
        need(row["event"]=="reserved" and row["body_sha256"]==c.digest(body)
             and row["ordinal"]==k and c.digest(body) not in self.seen,"before POST")
        self.seen.add(c.digest(body))
        i,s=q.SLOTS[k]
        if s=="B2":
            prev=b.read(self.out/f"answer-{q.SLOTS.index((i,'B1'))}.json")
            need(row["prior"]==h(prev["dream"]) and row["parent"]==prev["body_sha256"],"parent")
        kind=self.kind
        if kind=="disconnect":raise OSError("PRIVATE")
        if kind=="interrupt":raise KeyboardInterrupt
        status(429 if kind=="http" else 200)
        if kind=="truncated":return b"{"
        if kind=="pause":(self.out/"STOP").touch()
        u=dict(prompt_tokens=3000,prompt_tokens_details=dict(cached_tokens=100),
               completion_tokens=1200,total_tokens=4200,completion_tokens_details=dict(reasoning_tokens=900))
        if kind=="unknown":del u["completion_tokens_details"]
        if kind=="over":u["completion_tokens_details"]["reasoning_tokens"]=1201
        if kind=="bool":u["prompt_tokens_details"]["cached_tokens"]=False
        if kind=="sum":u["total_tokens"]+=1
        if kind=="cap":u.update(completion_tokens=8203,total_tokens=11203)
        text="PRIVATE-"+str(k)
        if k==1:text=chr(92)*511
        if kind=="capacity":text=chr(92)*512
        msg=dict(role="assistant",content=wire(dict(dream=text)),reasoning_content="PRIVATE")
        if kind=="bad":msg["content"]='{"dream":"a","dream":"b"}'
        model=c.nt.MAAS_MODEL if kind!="alias" or k==0 else q.stage1.OFFICIAL_SNAPSHOTS[0]
        return wire(dict(model=model,usage=u,choices=[dict(message=msg,
            finish_reason="length" if kind=="length" else "stop")])).encode()

def suffix_only(rows):
    # Post-hoc shortcut audit. No prior Dream, early row, case label or answer key.
    inv=rows[0]["data"]["inventory"]
    count=sum(item["type"]=="wood" for item in inv)
    return [next((item["type"] for item in inv if item["type"]!="food"),None),count>0,count]

def shortcut_audit():
    early=[0,0,0]
    hits=observations=0
    for case in p.NAMES:
        seq=p.load(*case)
        pred=suffix_only(seq[27:])
        truth=q.evidence(case,seq)[:3]
        for j in range(3):early[j]+=int(pred[j]==truth[j])
        for k,r in enumerate(seq[27:],27):
            if r["kind"]=="observation":
                observations+=1
                hits+=int(suffix_only(seq[k:])[0]==truth[0])
    need(early==[5,5,5] and hits==observations==46,"suffix leakage changed")
    return dict(first_suffix_hits=early,all_suffix_primary_hits=hits,suffix_observations=observations)

def check(root):
    plan=q.template()
    need(not q.OUT.samefile(root) if q.OUT.exists() else True,"mock destination")
    review=dict(plan,cap=str(q.CAP),reference="panel15-mock",fresh_panel_approval=True,
                history_exclusive=True,tariff_verified=True)
    full=root/"full"
    q.init(full)
    need(q.status(full)==dict(state="paused"),"paused")
    sender=Fake(full,"ok")
    reject(lambda:q.run_once(review,sender))
    reject(lambda:q.init(full))
    for bad in (dict(cap="5.64"),dict(fresh_panel_approval=False),dict(slots=q.SLOTS[::-1]),
                dict(reference="old"),dict(history_exclusive=False),dict(entry="stale")):
        reject(lambda:q._run(full,dict(review,**bad),sender))
    need(sender.n==0,"premature")
    receipt=q._run(full,review,sender)
    need(receipt["valid"]==receipt["receipts"]==receipt["reserved"]==15 and
         D(receipt["public_CNY"])==D(".02316") and D(receipt["zero_CNY"])==D(".0234") and
         receipt["R"]==13500 and receipt["O"]==18000 and receipt["T"]==63000 and
         receipt["P"]==45000 and receipt["H"]==1500 and D(receipt["hold_CNY"])==0,"usage")
    need(set(receipt)==set("state reserved receipts valid hold_CNY P H O T R public_CNY zero_CNY".split())
         and "PRIVATE" not in wire(receipt),"redaction")
    reject(lambda:q._run(full,review,sender))
    need(sender.n==15,"repeat")
    anchor=q.audit(full)
    digests=[]
    for r in (1,2):
        packet=b.read(full/f"blind/review-{r}.json")
        grades={x["id"]:dict(facts=dict.fromkeys(b.keys("B1" if len(x["evidence"])==27 else "A"),
                    "correct"),unsupported=[],action_errors=[]) for x in packet}
        if r==2:
            key=b.read(full/"blind/secret-2.json")
            target=next(k for k,v in key.items() if v[1]=="B2")
            grades[target]["facts"][p.OLD[0]]="omitted"
        reject(lambda:q.lock(r,grades,"wrong",full))
        digests.append(q.lock(r,grades,anchor,full))
        reject(lambda:q.lock(r,grades,anchor,full))
        if r==1:reject(lambda:q.compare(digests,anchor,full))
    reject(lambda:q.compare(digests[::-1],anchor,full))
    result=q.compare(digests,anchor,full)
    need(result["overall"]["agree"]==64 and result["primary_counts"][-1]==dict(
         written=5,retained=4,eligible=5,loss=0,disputed_terminal=1),"disagreement")
    (full/"event-002.json").write_text("{")
    need(q.status(full)["state"]=="ledger_error_no_resume","damage")
    reject(lambda:q.audit(full))
    cases={"unresolved":"disconnect interrupt http truncated unknown over bool sum cap alias",
           "invalid_paid":"capacity length bad","halted":"pause break"}
    for state,kinds in cases.items():
        for kind in kinds.split():
            out=root/kind
            q.init(out)
            fake=Fake(out,kind)
            def after_save(path,item):
                c.save(path,item)
                if kind=="break" and path.name=="answer-1.json":path.write_text("{}")
            with patch.object(q,"save",after_save):
                reject(lambda:q._run(out,review,fake))
            info=q.status(out)
            need(info["state"]==state and D(info["hold_CNY"])==(c.RESERVE if state=="unresolved" else 0),kind)
            reject(lambda:q._run(out,review,fake))
            reject(lambda:q.audit(out))
            need(fake.n==(2 if kind in ("alias","break") else 1),"retry")
    past,_=p.archive()
    for i,s in q.SLOTS:
        prior="different" if s=="B2" else ""
        _,gate=q.build(i,s,prior,past)
        reject(lambda:q.build(i,s,prior,past))
    seq=p.load(*p.NAMES[0])
    seq[5]["data"]["result"]["ok"]=False
    reject(lambda:q.evidence(p.NAMES[0],seq))
    print(wire(dict(mock_only=True,network_calls=0,stops=15,duplicate_blocks=15,
         shortcut=shortcut_audit(),synthetic_receipt=receipt,labels=result["overall"]["n"],agreement=result["overall"]["agree"])))

if __name__=="__main__":
    with TemporaryDirectory() as tmp,patch("socket.socket.connect",side_effect=AssertionError),\
            patch("socket.create_connection",side_effect=AssertionError):
        check(Path(tmp))

