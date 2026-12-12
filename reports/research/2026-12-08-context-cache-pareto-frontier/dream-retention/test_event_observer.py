"""No live transactions. Use the same configured resident provider and native stop callback."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import subprocess,sys,socket
from collections import Counter
import event_observer as o
import cycles2 as a
from cycles2 import d, need, h, read, wire

def reject(fn):
    try:fn()
    except (ValueError,RuntimeError,FileExistsError,FileNotFoundError,KeyError):return
    raise AssertionError("accepted")

class Local:
    def __init__(self,out,actions,fail=False,watched=False):
        self.out,self.actions,self.fail,self.watched=out,iter(actions),fail,watched
        self.terminal=False
        self.counts=Counter()
        self.bodies=[]
        self.used=set()
        self.previous=""
        self.parent=None

    def send(self,i,tick,op,body,parent):
        need(not self.terminal and parent==self.parent,"sender")
        self.terminal=True
        a.gate(op,body,self.previous,set(self.used))
        digest=a.c.digest(body.encode())
        need(digest not in self.used,"repeat")
        self.used.add(digest)
        n=len(self.bodies)
        if self.watched:
            row=read(self.out/f"in-{n}.json")
            need(row["body"]==digest,"before send")
            if op=="compact" and parent is None:
                need(h(read(self.out/"event.json"))==h(o.freeze(body))==row["seal"],"before D1")
        self.bodies.append(body)
        self.counts[i,op]+=1
        if op=="decide":
            packet=d.safe_packet(d.reply_for("S0",next(self.actions,dict(kind="wait")),"fixture"))
        else:
            if self.fail:raise OSError("fixture interruption")
            self.previous=f"Fixture {self.counts[i,op]}"
            self.parent=n
            packet=d.safe_packet(d.response(content=d.wire_json(dict(dream=self.previous))))
        self.terminal=False
        return packet,n

def simulate(path,seed,actions,watch,fail=False,limit=36):
    tx=Local(path,actions,fail,watch)
    provider=a.Provider(0,tx)
    wrapped=o.Observe(provider,path,seed) if watch else provider
    trace,snapshot=d.run_experiment(d.scene(),seed,limit,resident_provider=wrapped,stop_when=provider.stop)
    d.replay(trace)
    run=(path,wrapped.finish(trace)) if watch else None
    return (tx.bodies,wire(trace),wire(snapshot)),run

def cold(run):
    path,anchor=run
    expected=h(o.check(path,anchor))
    result=subprocess.check_output([sys.executable,"-B","-c",
        "import event_observer as o,sys;print(o.h(o.check(o.Path(sys.argv[1]),sys.argv[2])))",str(path),anchor])
    need(result.decode().strip()==expected,"cold replay")

def blind(root,runs):
    anchor=o.package(root,runs)
    truth,streams=o.material(root,anchor)
    need(len(streams)==4 and len(truth)==6,"size")
    seals={}
    ids=set()
    for name,(key,texts) in streams.items():
        need(not ids.intersection(key),"IDs")
        ids.update(key)
        batch=read(root/f"{name}-blind.json")
        need(all(set(r)=={"id","text"} for r in batch),"no truth")
        if name.startswith("source"):
            need(all("previous_dream" not in t and "Fixture" not in t for t in texts.values()),"no prior")
        reject(lambda:o.extract_lock(root,anchor,name,{}))
        claims={i:[dict(event="fixture",span=[0,1])] for i in key}
        seals[name]=o.extract_lock(root,anchor,name,claims)
        reject(lambda:o.extract_lock(root,anchor,name,claims))
        if len(seals)<4:reject(lambda:o.unlock(root,anchor,seals))
    reject(lambda:o.unlock(root,anchor,dict(seals,semantic1="bad")))
    need(not list(root.glob("*-targets.json")),"premature release")
    token=o.unlock(root,anchor,seals)
    receipts={}
    for name,(keys,_) in streams.items():
        grades={}
        for i,k in keys.items():
            label={"0.0":"correct","0.1":"partial","0.source":"unknown",
                   "1.0":"omitted","1.1":"correct","1.source":"reconstructed"}[k]
            if name=="semantic2" and k=="1.0":label="contradicted"
            grades[i]=dict(label=label,why="synthetic control")
        if name.startswith("source"):
            unsupported={i:dict(label="counterexample",why="unverified") for i in keys}
            reject(lambda:o.lock(root,anchor,token,name,unsupported))
        reject(lambda:o.lock(root,anchor,token,name,{}))
        receipts[name]=o.lock(root,anchor,token,name,grades)
        reject(lambda:o.lock(root,anchor,token,name,grades))
        if len(receipts)<4:reject(lambda:o.tally(root,anchor,token,receipts))
    z=o.tally(root,anchor,token,receipts)
    need(z["semantic_agree"]==3 and z["semantic_n"]==4 and z["write_unknown"]==1 and
         z["retention_n"]==z["retention_partial"]==z["transition_unknown_correct"]==1,"denominator")
    print("injected",wire(z))
    (root/"source1-extract.json").write_text("{}")
    reject(lambda:o.tally(root,anchor,token,receipts))

def tests(root):
    runs=[]
    sleep=dict(kind="sleep")
    seed=202612190
    for j,(acts,limit) in enumerate([([dict(kind="move",position=[4,2]),sleep,sleep],36),
                                  ([dict(kind="move",position=[3,2]),sleep],36),
                                  ([sleep,sleep],36),([],36),([],1)]):
        folder=root/str(j)
        plain,_=simulate(folder,seed+j,acts,False,limit=limit)
        observed,run=simulate(folder,seed+j,acts,True,limit=limit)
        need(plain==observed,"changed wire, trace or state")
        cold(run)
        record=o.check(*run)
        need((record["event"] is not None)==(j<2) and record["successor"]==(j<4),"coverage")
        print("paired",j,len(plain[0]),len(record["summaries"]),record["active"],record["forced"])
        runs.append(run)
    reject(lambda:o.package(root/"duplicated",runs+[runs[0]]))
    blank=root/"blank"
    empty=o.package(blank,runs[2:])
    reject(lambda:o.material(blank,empty))
    blind(root/"review",runs)
    counts=read(root/"review"/"manifest.json")["counts"]
    need(counts==dict(checked=5,inputs=4,events=2,second=4,successor=4,event_second=2,event_successor=2),"flow")
    for path,anchor in runs:
        reject(lambda:o.check(path,"changed"))
    (runs[0][0]/"event.json").write_text("{}")
    reject(lambda:o.check(*runs[0]))
    (runs[1][0]/"in-0.json").write_text("{}")
    reject(lambda:o.check(*runs[1]))
    # A first-only run must enter the writing denominator, never retention.
    limited=[dict(kind="move",position=[4,2]),sleep]
    for j,(actions,cap) in enumerate([(limited,8),([dict(kind="wait")]*14+[sleep]*12,36)]):
        path=root/f"limited{j}"
        base,_=simulate(path,seed+20+j,actions,False,limit=cap)
        tracked,run=simulate(path,seed+20+j,actions,True,limit=cap)
        need(base==tracked,"limited drift")
        cold(run)
        rec=o.check(*run)
        if not j:
            need(len(rec["summaries"])==1 and rec["event"] and not rec["successor"],"one cycle")
            single=root/"single"
            ref=o.package(single,[run])
            _,split=o.material(single,ref)
            need(set(split)=={"semantic1","semantic2"},"no D2")
        else:
            events=[event["forced"] for frame in read(path/"trace.json")["frames"]
                    for event in frame["events"] if event["kind"]=="dream" and event["ok"]]
            need(events==[True,False],"mixed")
        print("additional pair",j,len(base[0]),len(rec["summaries"]),rec["active"],rec["forced"])
    # Same-seed witnesses are outside the denominator and never sent to graders as cases.
    origin=[3,2]
    paths=[[[4,2],origin],[[3,3],origin],[origin,origin]]
    twins=[]
    for i,path in enumerate(paths):
        actions=[dict(kind="move",position=p) for p in path]+[sleep]
        _,run=simulate(root/f"twin{i}",seed+10,actions,True)
        twins.append(run)
    reject(lambda:o.counterexample(twins[0],twins[0]))
    reject(lambda:o.counterexample(twins[0],runs[3]))
    for alt in twins[1:]:need(o.counterexample(twins[0],alt),"witness")
    checkroot=root/"paired"
    o.package(checkroot,[twins[0]],alternates={0:twins[2]})
    manifest=read(checkroot/"manifest.json")
    need(manifest["counts"]["checked"]==1 and len(manifest["proofs"])==1,"denominator")
    print("distinct target and opposite success witnesses verified")
    path=root/"interrupted"
    observed,failed=simulate(path,seed+5,[sleep],True,True)
    need(len(observed[0])==2 and (path/"event.json").exists() and
         read(path/"end.json")["blocked"],"terminal")
    reject(lambda:o.check(*failed))
    reject(lambda:simulate(path,seed+5,[sleep],True))
    print("cold replay, interruption, no replacement and seals passed")

if __name__=="__main__":
    with TemporaryDirectory() as td,patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        tests(Path(td))
