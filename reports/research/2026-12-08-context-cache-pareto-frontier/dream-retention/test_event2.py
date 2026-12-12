"""Network-disabled transaction tests. Temporary outputs only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import socket,sys,subprocess
import event2 as a
from event2 import d,c,w,h,read,wire,need,D,Counter

def reject(f):
    try:f()
    except (FileNotFoundError,FileExistsError,ValueError,RuntimeError,KeyboardInterrupt):return
    raise AssertionError("expected refusal")

class Fake:
    _mock_only=True
    def __init__(self,out,mode):
        self.out,self.mode=out,mode
        self.seen=set()
        self.calls=[]
        self.count=Counter()
        self.last=["",""]
    def __call__(self,body,header):
        row=w.ledger(self.out)[-1]
        i,op,n=row["world"],row["op"],row["n"]
        x=a.payload(body.decode())
        need(row["event"]=="reserved" and n==len(self.seen) and row["gate"]["sha256"]==c.digest(body)
             and c.digest(body) not in self.seen and read(self.out/f"send-{n}.json")==dict(anchor=h(row))
             and self.last[i]==x["dream" if op=="decide" else "previous_dream"],"admission")
        if op=="compact" and self.count[i,op]==0:
            obj=read(self.out/f"observe-{i}"/"event.json")
            need(h(obj)==h(a.obs.freeze(body.decode())),"precommit")
        self.seen.add(c.digest(body))
        self.calls.append((i,row["tick"],op))
        self.count[i,op]+=1
        mode=self.mode
        if mode=="interrupt":raise KeyboardInterrupt
        header(503 if mode=="http" else 200)
        if mode=="disconnect":raise OSError
        if mode=="partial":return b"{"
        if op=="compact":
            text=f"Fixture {i} {n}"
            if mode=="overflow":text="x"*1023
            if mode=="capacity":text=chr(92)*511
            self.last[i]=text
            value=dict(dream=text)
            if mode=="stop2" and self.count[i,op]==2:(self.out/"STOP").touch()
        else:
            value=dict(kind="sleep")
            if mode=="invalid":value=dict(kind="invalid")
            if mode=="wait":value=dict(kind="wait")
            if mode=="route":
                path=[[4,2],[5,2],[6,2],[7,2],[8,2],[8,3],[8,4],[8,5],[8,6]]
                k=self.count[i,op]-1
                value=dict(kind="move",position=path[k]) if k<len(path) else dict(kind="sleep")
            if mode=="lost" and self.count[i,"compact"]==2:raise OSError
        u=dict(prompt_tokens=3000,prompt_tokens_details=dict(cached_tokens=100),
               completion_tokens=150,completion_tokens_details=dict(reasoning_tokens=110),total_tokens=3150)
        if mode=="usage":del u["completion_tokens_details"]
        if mode=="total":u["total_tokens"]+=1
        if mode=="bad_dream_usage" and op=="compact":u["completion_tokens_details"]["reasoning_tokens"]=151
        msg=dict(role="assistant",content=wire(value),reasoning_content="PRIVATE_REASONING")
        return wire(dict(usage=u,model=("changed" if mode=="drift" and n==1 else c.nt.MAAS_MODEL),choices=[dict(message=msg,finish_reason="stop")])).encode()

def grade(out,info):
    o=a.obs
    root=out/"review"
    anchor=info["manifest"]
    _,streams=o.material(root,anchor)
    need(len(streams)==4,"streams")
    stamps={}
    for stream,(mapping,texts) in streams.items():
        packet=read(root/f"{stream}-blind.json")
        need(all(set(r)=={"text","id"} for r in packet),"isolated")
        if stream.startswith("source"):
            need(all("previous_dream" not in r["text"] and "Fixture" not in r["text"] for r in packet),"leak")
        claims={k:[dict(event="fixture",span=[0,1])] for k in mapping}
        stamps[stream]=o.extract_lock(root,anchor,stream,claims)
        if len(stamps)<4:reject(lambda:o.unlock(root,anchor,stamps))
    token=o.unlock(root,anchor,stamps)
    seals={}
    for stream,(mapping,_) in streams.items():
        labels={k:dict(label=("unknown" if stream.startswith("source") else "correct"),why="fixture") for k in mapping}
        if stream=="semantic2":labels[next(k for k,v in mapping.items() if v=="0.1")]["label"]="partial"
        seals[stream]=o.lock(root,anchor,token,stream,labels)
        reject(lambda:o.lock(root,anchor,token,stream,labels))
        if len(seals)<4:reject(lambda:o.tally(root,anchor,token,seals))
    z=o.tally(root,anchor,token,seals)
    need(z["retention_n"]==2 and z["retention_unknown"]==z["retention_correct"]==1 and
         z["semantic_agree"]==3 and z["source_unknown"]==2,"dispute")
    need(a.audit(out)==info,"audit after grade")
    (root/"source1-blind.json").write_text("[]")
    reject(lambda:a.audit(out))

def test(root):
    review=dict(a.plan(),approval="event2-fake",coverage=str(a.HARD),exclusive=True,tariff_checked=True,approved=True)
    out=root/"kill"
    a.init(out)
    crash="""import event2 as a,os,sys,socket
from unittest.mock import patch
def die(body,header):
    os._exit(73)
die._mock_only=True
with patch("socket.socket.connect",side_effect=AssertionError):
    a.run_once(a.strict_json(sys.argv[2]),die,out=a.Path(sys.argv[1]))
"""
    need(subprocess.run([sys.executable,"-B","-c",crash,str(out),wire(review)]).returncode==73,"kill")
    lost=a.prefix(out)
    need(lost["state"]=="unresolved" and lost["reserved"]==1 and not lost["receipts"]
         and lost["started"]==1 and not lost["traces"] and D(lost["hold"])==c.RESERVE,"cold hold")
    retry=Fake(out,"sleep")
    reject(lambda:a.run_once(review,retry,out=out))
    need(not retry.calls,"cold retry")
    for mode in ("sleep","route","capacity","wait"):
        out=root/mode
        a.init(out)
        sender=Fake(out,mode)
        if mode=="sleep":
            reject(lambda:a.init(out))
            reject(lambda:a.run_once(review,sender))
            for change in (dict(coverage="6.00"),dict(coverage="10.01"),dict(approval="cycles2-old"),dict(known="0"),dict(exclusive=False),dict(tariff_checked=False),dict(approval="wake48-old"),dict(seeds=[]),dict(approved=False)):
                reject(lambda:a.run_once(dict(review,**change),sender,out=out))
            need(not sender.calls,"early")
        info=a.run_once(review,sender,out=out)
        print(mode,wire(info["funnel"]),len(sender.calls),info["review_count"],flush=True)
        need(D(info["project_known"])==a.KNOWN+len(sender.calls)*D("0.000704")
             and info["by_op"]["compact"]["n"]==4 and info["by_op"]["decide"]["n"]==len(sender.calls)-4,"paid")
        need(info["simulation"] and info["receipts"]==len(sender.calls) and
             all(sender.count[i,k]<=a.LIMIT[k] for i in (0,1) for k in a.LIMIT),"limit")
        for j,(i,t,op) in enumerate(sender.calls):
            if op=="compact":need(sender.calls[j+1]==(i,t,"decide"),"same tick")
        reject(lambda:a.run_once(review,sender,out=out))
        if mode=="sleep":
            need(info["review_count"]==0 and info["funnel"]["successor"]==2 and info["funnel"]["active"]==4,"yield")
            reject(lambda:a.obs.material(out/"review",info["manifest"]))
            cold=subprocess.check_output([sys.executable,"-B","-c",
                "import event2 as a,sys;print(a.wire(a.audit(a.Path(sys.argv[1]))))",str(out)])
            need(a.strict_json(cold.decode())==info,"cold")
            need(not any(b"PRIVATE_REASONING" in f.read_bytes() for f in out.rglob("*.json")),"privacy")
            (out/"packet-1.json").write_text("{}")
            reject(lambda:a.audit(out))
        if mode=="route":
            need(info["review_count"]==4 and info["source_count"]==2 and info["funnel"]["event"]==2,"event")
            grade(out,info)
        if mode=="wait":
            need(info["funnel"]["d1_forced"]==info["funnel"]["d2_forced"]==2,"runtime")
            print("compact ticks",[t for i,t,op in sender.calls if op=="compact"])
    for state,modes in (("unresolved","partial http disconnect interrupt total usage bad_dream_usage lost drift"),
                        ("invalid_paid","invalid overflow"),("halted","stop2")):
        for mode in modes.split():
            out=root/mode
            a.init(out)
            f=Fake(out,mode)
            reject(lambda:a.run_once(review,f,out=out))
            info=a.prefix(out)
            expect=dict(drift=2,lost=5,stop2=4,overflow=2,bad_dream_usage=2).get(mode,1)
            need(info["state"]==state and D(info["hold"])==(c.RESERVE if state=="unresolved" else 0)
                 and info["traces"]==1 and len(f.calls)==expect,mode)
            reject(lambda:a.run_once(review,f,out=out))
            reject(lambda:a.audit(out))
            if mode in ("stop2","lost"):
                need(info["funnel"]["right_censored"]==int(mode=="stop2") and
                     info["funnel"]["lost_to_failure"]==int(mode=="lost"),"missing Wake")
                print(mode,info["funnel"],flush=True)
    for mode in ("duplicate","budget","parent","wire"):
        out=root/mode
        a.init(out)
        f=Fake(out,mode)
        original=a.Tx.send
        def inject(tx,i,tick,op,body,parent):
            if op=="decide" and parent is not None:
                if mode=="duplicate":tx.used.add(c.digest(body.encode()))
                if mode=="budget":tx.spent=D("0.08")
                if mode=="wire":
                    obj=a.strict_json(body)
                    data=a.payload(body)
                    data["dream"]="forged"
                    obj["messages"][-1]["content"]=wire(data)
                    body=wire(obj)
                if mode=="parent":(out/f"packet-{parent}.json").write_text("{}")
            return original(tx,i,tick,op,body,parent)
        with patch.object(a.Tx,"send",inject):reject(lambda:a.run_once(review,f,out=out))
        need(len(f.calls)==2 and a.status(out)["state"]=="halted",mode)
        if mode=="parent":reject(lambda:a.prefix(out))
        else:need(a.prefix(out)["traces"]==1,mode)
    for mode in ("touch","history","seal"):
        out=root/mode
        a.init(out)
        sender=Fake(out,mode)
        original=a.Tx.send
        def mutate(tx,i,tick,op,body,parent):
            if op=="compact" and parent is None:
                if mode=="touch":
                    with patch.object(a,"risk",lambda known,spent,left:guard(a.HARD-3*c.RESERVE-spent-left,spent,left)):
                        return original(tx,i,tick,op,body,parent)
                if mode=="history":
                    with patch.object(a,"history",return_value=set()):
                        return original(tx,i,tick,op,body,parent)
                if mode=="seal":(out/"observe-0"/"event.json").write_text("{}")
            return original(tx,i,tick,op,body,parent)
        guard=a.risk
        with patch.object(a.Tx,"send",mutate):reject(lambda:a.run_once(review,sender,out=out))
        need(len(sender.calls)==1 and a.status(out)["state"]=="halted",mode)
        reject(lambda:a.run_once(review,sender,out=out))
    counts=Counter()
    spent=D(0)
    for i in range(2):
        for op in ["decide"]*22+["compact","decide"]*2:
            need(D(a.budget(counts,i,op,spent))==a.CAP,"full envelope")
            counts[i,op]+=1
            spent+=a.UNIT[op]
    need(spent+a.BASE==a.CAP and sum(counts.values())==52,"max")
    need(a.outcome(2,False,False)["right_censored"] and not a.outcome(2,False,True)["right_censored"],"censor")
    reject(lambda:a.budget(Counter({(0,"decide"):24}),0,"decide",D(0)))
    reject(lambda:a.budget(Counter({(0,"compact"):2}),0,"compact",D(0)))
    reject(lambda:a.budget(Counter(),0,"decide",D(".0000001")))
    threshold=a.HARD-3*c.RESERVE-(a.CAP-a.BASE)
    reject(lambda:a.risk(threshold,D(0),a.CAP-a.BASE))
    reject(lambda:a.risk(threshold+D(".01"),D(0),a.CAP-a.BASE))
    need(a.risk(threshold-D(".00000001"),D(0),a.CAP-a.BASE)==D("9.99999999"),"strict")
    print("failure, censoring, seals and ceiling passed")

if __name__=="__main__":
    with TemporaryDirectory() as tmp,patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        test(Path(tmp))
