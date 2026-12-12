"""Offline two-reviewer packaging and sealing for retention_panel.py.
Synthetic test path only unless a coordinator supplies validated private visible results.
No provider imports beyond the inherited offline analyzer. No automatic grading.
"""
import argparse, json, socket
from pathlib import Path
from unittest.mock import patch
import retention_panel as p
from discovery_pilot import c,need,persist,archive

def read(path):
    return c.strict_json(path.read_text())
def keys(arm):
    return p.OLD if arm=="B1" else p.OLD+p.NEW
def prepare(data,out):
    used,_=archive()
    need(len(data)==15,"coverage")
    answer={}
    for i,case in enumerate(p.NAMES):
        seq=p.load(*case)
        for arm in (("A","B1","B2") if i%2==0 else ("B1","A","B2")):
            row=data[len(answer)]
            need(set(row)=={"index","slot","body_sha256","dream"} and
                 row["index"]==i+1 and row["slot"]==arm and c.valid(row["dream"]),"order or output")
            prior=answer[case,"B1"] if arm=="B2" else ""
            _,gate=p.request(seq,arm,prior,used)
            need(row["body_sha256"]==gate["sha256"],"lineage")
            answer[case,arm]=row["dream"]
    out.mkdir(mode=0o700)
    manifest={}
    for r in (1,2):
        packet,mapping=p.packets(answer)
        persist(out/f"review-{r}.json",packet)
        persist(out/f"secret-{r}.json",mapping)
        manifest[str(r)]=[c.h(packet),c.h(mapping)]
    persist(out/"seal.json",manifest)
def lock(folder,r,grades):
    need(r in (1,2),"rater")
    packet=read(folder/f"review-{r}.json")
    need(c.h(packet)==read(folder/"seal.json")[str(r)][0],"evidence drift")
    need(set(grades)=={x["id"] for x in packet},"coverage")
    # Schema only. Neither key nor the other rater's grades are opened here.
    for x in packet:
        arm="B1" if len(x["evidence"])==27 else "A"
        p.decode({x["id"]:grades[x["id"]]},{x["id"]:(0,arm)})
    persist(folder/f"locked-{r}.json",dict(digest=c.h(grades),grades=grades))
    return c.h(grades)
def compare(folder,digests):
    locked=[read(folder/f"locked-{r}.json") for r in (1,2)]
    need([c.h(x["grades"]) for x in locked]==digests==[x["digest"] for x in locked],"lock mismatch")
    out=[]
    for r,item in enumerate(locked,1):
        raw=read(folder/f"secret-{r}.json")
        need(c.h(raw)==read(folder/"seal.json")[str(r)][1],"key drift")
        mapping={k:(tuple(case),s) for k,(case,s) in raw.items()}
        out.append(p.decode(item["grades"],mapping))
    a,b=out
    need(len(a)==len(b)==65,"atom count")
    result=dict(overall=p.compare(a,b),raters=[p.endpoints(x) for x in out])
    for group,atoms in (("primary",p.OLD[:1]),("old",p.OLD),("new",p.NEW)):
        result[group]=p.compare(*[{k:v for k,v in x.items() if k[2] in atoms} for x in out])
    result["consensus_written"]=sum(a[k]==b[k]=="correct" for k in a if k[1]=="B1")
    result["consensus_retained"]=sum(a[k]==b[k]==a[k[0],"B2",k[2]]==b[k[0],"B2",k[2]]=="correct"
                                    for k in a if k[1]=="B1")
    persist(folder/"agreement.json",result)
    return result
def selftest(out):
    used,_=archive()
    data=[]
    for i,case in enumerate(p.NAMES):
        for arm in (("A","B1","B2") if i%2==0 else ("B1","A","B2")):
            _,gate=p.request(p.load(*case),arm,"Fixture." if arm=="B2" else "",used)
            data.append(dict(index=i+1,slot=arm,body_sha256=gate["sha256"],dream="Fixture."))
    def reject(fn):
        try:fn()
        except (FileNotFoundError,ValueError,FileExistsError):return
        raise AssertionError("failed to reject")
    reject(lambda:prepare(data[:-1],out))
    reject(lambda:prepare([*data[:-1],dict(data[-1],body_sha256="bad")],out))
    prepare(data,out)
    digests=[]
    for r in (1,2):
        packet=read(out/f"review-{r}.json")
        grades={x["id"]:dict(facts=dict.fromkeys(keys("B1" if len(x["evidence"])==27 else "A"),"correct"),
                            unsupported=[],action_errors=[]) for x in packet}
        if r==2:
            next(iter(grades.values()))["facts"][p.OLD[0]]="partial"
        digests.append(lock(out,r,grades))
        reject(lambda:lock(out,r,grades))
        if r==1:reject(lambda:compare(out,digests))
    reject(lambda:compare(out,list(reversed(digests))))
    result=compare(out,digests)
    need(result["overall"]["agree"]==64 and result["primary"]["agree"]==14,"confusion")
    print("Synthetic check only: 64/65 labels, 14/15 primary. Invalid lineage, early reveal, relock and swapped seals refused.")
if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    with patch("socket.socket.connect",side_effect=RuntimeError),patch("socket.create_connection",side_effect=RuntimeError):
        selftest(parser.parse_args().out)
