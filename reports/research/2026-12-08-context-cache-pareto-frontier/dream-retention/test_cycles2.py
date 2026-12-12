"""Network-disabled transaction tests. Temporary outputs only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import socket,sys,subprocess
import cycles2 as a
from cycles2 import d,c,w,h,read,wire,need,D,Counter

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
        return wire(dict(usage=u,model=c.nt.MAAS_MODEL,choices=[dict(message=msg,finish_reason="stop")])).encode()

def grade(out,info):
    anchor=info["anchor"]
    seals=[]
    for r in (1,2):
        packet=read(out/f"review-{r}.json")
        need(packet and all(set(x)=={"id","summary","target"} for x in packet),"blinding")
        grades={x["id"]:dict(label="omitted",spans=[]) for x in packet}
        if r==2:grades[packet[0]["id"]]=dict(label="partial",spans=[[0,1]])
        reject(lambda:a.lock(r,{},anchor,out))
        seals.append(a.lock(r,grades,anchor,out))
        reject(lambda:a.lock(r,grades,anchor,out))
        if r==1:reject(lambda:a.compare(seals,anchor,out))
    reject(lambda:a.compare(seals[::-1],anchor,out))
    need(a.compare(seals,anchor,out)["agreed"]==len(packet)-1,"dispute")

def test(root):
    review=dict(a.plan(),approval="cycles2-fake",coverage=str(a.CAP),exclusive=True,tariff_checked=True,approved=True)
    out=root/"kill"
    a.init(out)
    crash="""import cycles2 as a,os,sys,socket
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
            for change in (dict(coverage="5.94"),dict(approval="wake48-old"),dict(seeds=[]),dict(approved=False)):
                reject(lambda:a.run_once(dict(review,**change),sender,out=out))
            need(not sender.calls,"early")
        info=a.run_once(review,sender,out=out)
        print(mode,wire(info["funnel"]),len(sender.calls),info["review_count"],flush=True)
        need(info["simulation"] and info["receipts"]==len(sender.calls) and
             all(sender.count[i,k]<=a.LIMIT[k] for i in (0,1) for k in a.LIMIT),"limit")
        for j,(i,t,op) in enumerate(sender.calls):
            if op=="compact":need(sender.calls[j+1]==(i,t,"decide"),"same tick")
        reject(lambda:a.run_once(review,sender,out=out))
        if mode=="sleep":
            need(info["review_count"]==0 and info["funnel"]["successor"]==2 and info["funnel"]["active"]==4,"yield")
            reject(lambda:a.lock(1,{},info["anchor"],out))
            cold=subprocess.check_output([sys.executable,"-B","-c",
                "import cycles2 as a,sys;print(a.wire(a.audit(a.Path(sys.argv[1]))))",str(out)])
            need(a.strict_json(cold.decode())==info,"cold")
            need(not any(b"PRIVATE_REASONING" in f.read_bytes() for f in out.glob("*.json")),"privacy")
            (out/"packet-1.json").write_text("{}")
            reject(lambda:a.audit(out))
        if mode=="route":
            need(info["review_count"]==4 and info["funnel"]["candidate"]==2 and
                 info["funnel"]["seen_again"]==info["funnel"]["visible_post"]==2,"reconstruction")
            grade(out,info)
        if mode=="wait":
            need(info["funnel"]["d1_forced"]==info["funnel"]["d2_forced"]==2,"runtime")
            print("compact ticks",[t for i,t,op in sender.calls if op=="compact"])
    for state,modes in (("unresolved","partial http disconnect interrupt total usage bad_dream_usage lost"),
                        ("invalid_paid","invalid overflow"),("halted","stop2")):
        for mode in modes.split():
            out=root/mode
            a.init(out)
            f=Fake(out,mode)
            reject(lambda:a.run_once(review,f,out=out))
            info=a.prefix(out)
            expect=dict(lost=5,stop2=4,overflow=2,bad_dream_usage=2).get(mode,1)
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
    print("failure, censorship and limits passed")

if __name__=="__main__":
    with TemporaryDirectory() as tmp,patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        test(Path(tmp))
