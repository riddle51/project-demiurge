"""Offline tests, no credentials or network. Exercise run_once and cold audit."""
import socket,sys,subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import wake48 as w
from wake48 import d,c,need,wire,read,h,D

class Fake:
    _mock_only=True
    def __init__(self,out,kind):
        self.kind,self.out,self.n=kind,out,0
        self.sent=set()
    def __call__(self,body,status):
        rows=w.ledger(self.out)
        r=rows[-1]
        i,k=r["world"],r["index"]
        need(r["event"]=="reserved" and r["ordinal"]==self.n and
             read(self.out/f"send-{self.n}.json")==dict(anchor=h(r)) and
             w.wake_gate(body.decode(),self.sent)==r["gate"],"reservation")
        self.n+=1
        mode=self.kind
        if mode=="disconnect":raise ConnectionError("PRIVATE")
        if mode=="interrupt":raise KeyboardInterrupt
        status(429 if mode=="http" else 200)
        if mode=="partial":return b'{"usage":'
        if mode=="headers":raise OSError
        if mode=="pause":(self.out/"STOP").touch()
        start=list(w.WORLDS[i][1])
        target=start.copy()
        target[i if mode!="same" else 0]+=1 if i==0 else -1
        a=dict(kind="move",position=(target if k==0 else start)) if k<2 else dict(kind="wait")
        if mode=="sleep":a=dict(kind="sleep")
        if mode=="bad":a=dict(kind="other")
        m=c.strict_json(d.reply_for("S0",a,"offline").decode())
        u=dict(prompt_tokens=3000,prompt_tokens_details=dict(cached_tokens=100),
               completion_tokens=150,completion_tokens_details=dict(reasoning_tokens=100),total_tokens=3150)
        if mode=="missing":del u["completion_tokens_details"]
        if mode=="reason":u["completion_tokens_details"]["reasoning_tokens"]=151
        if mode=="cache":u["prompt_cache_miss_tokens"]=3
        if mode=="total":u["total_tokens"]+=1
        if mode=="output":u.update(completion_tokens=511,total_tokens=3511)
        if mode=="length":m["choices"][0]["finish_reason"]="length"
        model=c.nt.MAAS_MODEL if mode!="model" or k==0 else w.stage1.OFFICIAL_SNAPSHOTS[0]
        return wire(dict(m,usage=u,model=model)).encode()

def reject(fn):
    try:fn()
    except (ValueError,RuntimeError,KeyboardInterrupt,FileExistsError):return
    raise AssertionError("expected stop")

def test(root):
    review=dict(w.plan(),approval="wake48-offline",coverage=str(w.CAP),exclusive=True,
                approved=True,tariff_checked=True)
    out=root/"success"
    w.init(out)
    fake=Fake(out,"ok")
    reject(lambda:w.run_once(review,fake))
    reject(lambda:w.init(out))
    for edit in [dict(coverage="5.64"),dict(coverage="5.9332327"),dict(approval="panel15-old"),
                 dict(dream_calls=1),dict(worlds=w.WORLDS[::-1]),dict(exclusive=False)]:
        reject(lambda:w.run_once(dict(review,**edit),fake,out=out))
    need(fake.n==0,"unauthorized")
    info,screen=w.run_once(review,fake,out=out)
    need(screen["screen_pass"] and info["receipts"]==fake.n==40 and
         D(info["public_CNY"])==D(".02816") and info["R"]==4000 and info["O"]==6000,"successful collection")
    need(w.audit(out)==screen and not any(b"excluded fixture reasoning" in f.read_bytes()
        for f in out.glob("*.json")),"private fields")
    cold=subprocess.check_output([sys.executable,"-B","-c",
        "import wake48 as w,sys; print(w.wire(w.audit(w.Path(sys.argv[1]))))",str(out)])
    need(c.strict_json(cold.decode())==screen and screen["simulation"],"cold audit")
    reject(lambda:w.run_once(review,fake,out=out))
    print(wire(info),screen["worlds"],flush=True)
    for name in ("sleep","same"):
        loc=root/name
        w.init(loc)
        sender=Fake(loc,name)
        result,screen=w.run_once(review,sender,out=loc)
        need(not screen["screen_pass"] and result["receipts"]==sender.n,"no fallback")
        print(name,sender.n,screen["worlds"],flush=True)
    for state,modes in [("unresolved","partial headers disconnect interrupt http missing reason total output cache model"),
                        ("invalid_paid","bad length"),("halted","pause")]:
        for mode in modes.split():
            loc=root/mode
            w.init(loc)
            sender=Fake(loc,mode)
            reject(lambda:w.run_once(review,sender,out=loc))
            report=w.prefix(loc)
            need(report["state"]==state and D(report["hold"])==(c.RESERVE if state=="unresolved" else 0),mode)
            reject(lambda:w.run_once(review,sender,out=loc))
            need(sender.n==(2 if mode=="model" else 1),"repeated")
            reject(lambda:w.audit(loc))
    trace=read(out/"trace-0.json")
    body=trace["calls"][0]["wire"]["body"]
    reject(lambda:w.wake_gate(trace["calls"][-1]["wire"]["body"],set()))
    for scenario in ("duplicate","budget"):
        loc=root/scenario
        w.init(loc)
        sender=Fake(loc,"ok")
        send=w.Transaction.send
        def inject(tx,i,k,b):
            if k==1:
                if scenario=="duplicate":b=body
                else:tx.spent=w.UNIT+D(".0000001")
            return send(tx,i,k,b)
        with patch.object(w.Transaction,"send",inject):
            reject(lambda:w.run_once(review,sender,out=loc))
        need(sender.n==1 and w.prefix(loc)["state"]=="halted","pre-send guard")
    tx=w.Transaction(root,review,fake)
    tx.used.add(c.digest(body.encode()))
    reject(lambda:w.wake_gate(body,tx.used))
    reject(lambda:tx.send(0,24,body))
    (out/"packet-0.json").write_text("{}")
    reject(lambda:w.audit(out))
    (out/"e-0001.json").write_text("{")
    need(w.status(out)["state"]=="ledger_error_no_resume","broken log")
    print("offline only, no model calls",flush=True)

if __name__=="__main__":
    with TemporaryDirectory() as tmp,patch("socket.socket.connect",side_effect=AssertionError),\
            patch("socket.create_connection",side_effect=AssertionError):
        test(Path(tmp))

