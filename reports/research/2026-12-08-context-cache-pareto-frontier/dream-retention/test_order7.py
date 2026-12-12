"""Offline test only. No transport construction or credential access."""
import subprocess,sys,socket
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import order7 as o
from order7 import w,c,wire,read,need,h,D

def reject(fn):
    try:fn()
    except (FileNotFoundError,FileExistsError,ValueError,RuntimeError,KeyboardInterrupt):return
    raise AssertionError("expected refusal")

def length_rule(prior):
    return "Eat then move" if len(prior.encode())==13 else "Move then eat"

class Fake:
    _mock_only=True
    def __init__(self,out,mode):
        self.out=out
        self.mode=mode
        self.seen=set()
    def __call__(self,body,header):
        r=w.ledger(self.out)[-1]
        s=r["slot"]
        code=c.digest(body)
        need(code not in self.seen and r["event"]=="reserved" and r["gate"]["sha256"]==code
             and read(self.out/f"send-{len(self.seen)}.json")==dict(anchor=h(r)),"dispatch")
        self.seen.add(code)
        if self.mode=="interrupt":raise KeyboardInterrupt
        header(503 if self.mode=="http" else 200)
        if self.mode=="partial":return b"{"
        if self.mode=="pause":(self.out/"STOP").touch()
        if self.mode=="drift" and s=="A1":(self.out/"B10.json").write_text("{}")
        if s.startswith("B2"):
            actual=o.strict_json(o.strict_json(body.decode())["messages"][-1]["content"])
            need(actual["previous_dream"]==read(self.out/("B1"+s[-1]+".json"))["dream"],"prior")
        text="Unclear" if s=="C" else ("Eat then move" if s[-1]=="0" else "Move then eat")
        if self.mode=="shortcut":
            # Numeric lengths only. No event or prior text interpretation.
            data=o.strict_json(o.strict_json(body.decode())["messages"][-1]["content"])
            n=len(body)
            if data["previous_dream"]:text=length_rule(data["previous_dream"])
            elif n==3227:text="Unclear"
            else:text="Eat then move" if n in (3927,6572) else "Move then eat."
        if self.mode=="collision" and s.startswith("B1"):text="Identical"
        if self.mode=="limit" and s=="B10":text=chr(92)*511
        if self.mode=="overflow":text=chr(92)*512
        u=dict(prompt_tokens=2000,prompt_tokens_details=dict(cached_tokens=100),completion_tokens=500,
               total_tokens=2500,completion_tokens_details=dict(reasoning_tokens=400))
        if self.mode=="miss":u["prompt_cache_miss_tokens"]=3
        if self.mode=="unknown":del u["completion_tokens_details"]
        if self.mode=="over":u.update(completion_tokens=8203,total_tokens=10203)
        msg=dict(role="assistant",content=wire(dict(dream=text)),reasoning_content="PRIVATE")
        return wire(dict(usage=u,model=c.nt.MAAS_MODEL,choices=[dict(message=msg,
                    finish_reason="length" if self.mode=="length" else "stop")])).encode()

def locks(out,anchor,disagree=False):
    digests=[]
    for r in (1,2):
        grades={}
        for x in read(out/f"review-{r}.json"):
            need(set(x)=={"id","summary"},"leak")
            t=x["summary"]
            label={"Eat then move":"eat_first","Move then eat":"move_first","Move then eat.":"move_first"}.get(t,"omitted")
            if disagree and r==2 and label=="eat_first":label="partial"
            grades[x["id"]]=dict(label=label,spans=[] if label=="omitted" else [[0,len(t)]])
        reject(lambda:o.lock(r,{},anchor,out))
        reject(lambda:o.lock(r,grades,"bad",out))
        digests.append(o.lock(r,grades,anchor,out))
        reject(lambda:o.lock(r,grades,anchor,out))
        if r==1:reject(lambda:o.compare(digests,anchor,out))
    reject(lambda:o.compare(digests[::-1],anchor,out))
    return o.compare(digests,anchor,out)

def test(root):
    review=dict(o.plan(),coverage=str(o.CAP),exclusive=True,tariff_checked=True,
                approval="order7-mock",approved=True)
    for mode,count in [("ok",7),("shortcut",7),("collision",6),("limit",7),("disagree",7)]:
        out=root/mode
        o.init(out)
        f=Fake(out,mode)
        if mode=="ok":
            reject(lambda:o.run_once(review,f))
            for edit in (dict(approval="wake48-old"),dict(coverage="5.64"),dict(approved=False),
                         dict(history="changed"),dict(slots=list(reversed(o.SLOTS)))):
                reject(lambda:o.run_once(dict(review,**edit),f,out=out))
            need(not f.seen,"premature")
        info,a=o.run_once(review,f,out=out)
        need(len(f.seen)==info["receipts"]==count and a["collision"]==(count==6)
             and D(info["public_CNY"])==count*D(".000784"),"count or charge")
        reject(lambda:o.run_once(review,f,out=out))
        if mode=="ok":
            cold=subprocess.check_output([sys.executable,"-B","-c",
                "import order7 as o,sys;print(o.wire(o.audit(o.Path(sys.argv[1]))))",str(out)])
            need(o.strict_json(cold.decode())==a,"cold audit")
        grade=locks(out,a["anchor"],mode=="disagree")
        need(grade["joint_signal"]==(mode in ("ok","shortcut")) and grade["total"]==count,"blind")
        need(not any(b"PRIVATE" in f.read_bytes() for f in out.glob("*.json")),"reasoning")
        if mode in ("ok","shortcut"):need(grade["length_separates"]==(mode=="shortcut"),"length flag")
        print(mode,count,grade["agreed"],grade["joint_signal"],flush=True)
    for state,modes in [("unresolved","interrupt http partial miss unknown over"),
                        ("invalid_paid","length overflow"),("halted","drift pause")]:
        for mode in modes.split():
            out=root/mode
            o.init(out)
            f=Fake(out,mode)
            reject(lambda:o.run_once(review,f,out=out))
            reject(lambda:o.run_once(review,f,out=out))
            reject(lambda:o.audit(out))
            info=o.status(out)
            need(info["state"]==state and len(f.seen)==(5 if mode=="drift" else 1) and
                 D(info["hold"])==(c.RESERVE if state=="unresolved" else 0),mode)
    # Fixed guesses, length-only counterexample and three-way evidence.
    parts=o.pair()
    need(len(o.build(parts,"B10")[0])+197==len(o.build(parts,"B11")[0]) and
         len(o.build(parts,"A0")[0])+197==len(o.build(parts,"A1")[0]),"length")
    for label in o.LABELS:
        x={s:o.LABELS[int(s[-1])] if s!="C" else label for s in o.SLOTS}
        x["B20"]=x["B21"]=label
        need(not o.score(x)["signal"] and o.score(x)["retained"]<=1,"fixed")
    # Equal-byte opposite claims crossed with two lengths. Independent of all real runs.
    hits=sum(length_rule(a+suffix)==a for a in ("Eat then move","Move then eat") for suffix in ("","."))
    need(hits==2,"crossed length control")
    print("crossed length-only control",hits,"/4")
    print("ten stop paths, cold audit, locks and fixed guesses passed")

if __name__=="__main__":
    with TemporaryDirectory() as tmp,patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        test(Path(tmp))
