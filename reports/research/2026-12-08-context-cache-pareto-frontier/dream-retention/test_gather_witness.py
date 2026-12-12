"""Kernel-only diagnostics for gather witnesses. No natural outputs or sender."""
import socket, sys, subprocess
from unittest.mock import patch
from tempfile import TemporaryDirectory
from pathlib import Path
from test_event_observer import simulate,reject
from gather_witness import o, evidence, witness, package, audit, need, read

def differences(x,y):
    if x==y:return []
    if type(x)==type(y)==dict and x.keys()==y.keys():
        return [(k,)+q for k in x for q in differences(x[k],y[k])]
    if type(x)==type(y)==list and len(x)==len(y):
        return [(j,)+q for j in range(len(x)) for q in differences(x[j],y[j])]
    return [()]

def run(root):
    seed=202612220
    k=o.d.Kernel(o.d.scene(),seed)
    actor=k.world.residents["ada"]
    k.begin_tick()
    view=k.observation(actor)
    g={r["type"]:dict(kind="gather",resource=r["id"]) for r in view["resources"]}
    old=dict(kind="eat",item=view["inventory"][0]["id"])
    gain=dict(kind="eat",item=k.settle(actor,g["food"],view)["item"]["id"])
    wait,sleep=dict(kind="wait"),dict(kind="sleep")
    def case(name,start,n=3,late=False):
        acts=start+[old]+[wait]*n+[sleep]+([g["fiber"]] if late else [])+[sleep]
        _,pair=simulate(root/name,seed,acts,True)
        return pair
    success=[g["food"],gain,gain]
    fail=[g["wood"],wait,wait]
    other=[g["stone"],wait,wait]
    a,b,c=[case(str(j),s) for j,s in enumerate((success,fail,other))]
    ea,eb,ec=[evidence(r) for r in (a,b,c)]
    need(ea[1][2]==("succeeded",2) and eb[1][2]==ec[1][2]==("failed","inaccessible")
         and eb[1][0]!=ec[1][0] and ea[2]==eb[2]==ec[2],"truth")
    need(witness(a,b) and witness(b,c),"two contrasts")
    reject(lambda:witness(a,a))
    for n in (0,2,4):
        x=case(f"s{n}",success,n)
        y=case(f"f{n}",fail,n)
        diff=differences(o.check(*x)["tail"],o.check(*y)["tail"])
        if n<3:
            need(len(diff)==1 and "resources" in diff[0] and diff[0][-1]=="amount","regen")
            reject(lambda:witness(x,y))
        else:need(not diff and witness(x,y),"saturation")
        print("resource gaps",n,len(diff))
    x=case("later-a",success,late=True)
    y=case("later-b",fail,late=True)
    diff=differences(o.check(*x)["tail"],o.check(*y)["tail"])
    need(len(diff)==2 and all(p[-1]=="id" for p in diff) and any("inventory" in p for p in diff)
         and any("result" in p for p in diff),"identifier leak")
    reject(lambda:witness(x,y))
    print("later allocation",len(diff),"id fields differ")
    x=case("order1",[g["wood"],g["stone"]])
    y=case("order2",[g["stone"],g["wood"]])
    need(o.check(*x)["tail"]==o.check(*y)["tail"],"permutation")
    reject(lambda:witness(x,y))
    batch=root/"review"
    anchor=package(batch,[a],{0:b})
    reject(lambda:audit(batch,anchor,[a],{0:c}))
    reject(lambda:package(batch,[a],{0:b}))
    m=read(batch/"manifest.json")
    need(m["counts"]["checked"]==m["counts"]["event_second"]==1 and len(m["proofs"])==1,"no expansion")
    _,streams=o.material(batch,anchor)
    locks={s:o.extract_lock(batch,anchor,s,{i:[] for i in texts}) for s,(_,texts) in streams.items()}
    token=o.unlock(batch,anchor,locks)
    grades={}
    for s,(_,texts) in streams.items():
        label="counterexample" if s.startswith("source") else "omitted"
        grades[s]=o.lock(batch,anchor,token,s,{i:dict(label=label,why="fixture") for i in texts})
    need(o.tally(batch,anchor,token,grades)["source_counterexample"]==1,"join")
    need(audit(batch,anchor,[a],{0:b})==anchor,"cold proof")
    code="""from gather_witness import audit
from pathlib import Path
import sys
root=Path(sys.argv[1])
audit(root/'review',sys.argv[2],[(root/'0',sys.argv[3])],{0:(root/'1',sys.argv[4])})
"""
    subprocess.run([sys.executable,"-B","-c",code,str(root),anchor,a[1],b[1]],check=True)
    (b[0]/"event.json").write_text("{}")
    reject(lambda:audit(batch,anchor,[a],{0:b}))
    print("same evidence, permutation veto, binding and denominator passed")

if __name__=="__main__":
    with TemporaryDirectory() as td,patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        run(Path(td))
