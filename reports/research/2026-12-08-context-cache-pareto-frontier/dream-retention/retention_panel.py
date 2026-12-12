"""Offline only. Five natural histories, extra-compression diagnostic and grader controls.
Adapted from the project Cai evidence loader. No credential, transport or retry code.
"""
import argparse,json,socket,secrets
from pathlib import Path
from collections import Counter
from unittest.mock import patch
from discovery_pilot import API,c,screen,archive,need,persist,wire_json
SOURCES={
7:("natural-extension/P2-7","49dcff03e7998d8944387ff7f697317ea2d350e284776fd44eefbfb7a9b69860","bff83a370638c406dc7760f12e3a6d1abd45c9308c5eb09abb9bb3576cf430bc"),
23:("natural-valley-format/P2-23","f5f3ea4462009a02d0a3d922364583dd584bff54d774c145e3f25b24577da988","0a237c3b433ee8f9e0b11e0340e63cf36794972d1d3ec788456a01624de567d1")}
NAMES=((7,"ada"),(23,"bo"),(7,"bo"),(23,"ada"),(7,"cai"))
OLD=("first_gather_material","early_wood_success","early_wood_count")
NEW=("late_stone_site","late_food_gather")
LABELS=("correct","partial","omitted","contradicted")
def load(seed,name):
    need((seed,name) in NAMES,"scope")
    rel,tr,req=SOURCES[seed]
    p=c.ROOT.parent/"demiurge-natural-live/online/public/data"/rel
    c.read(p/"trace.json",tr)
    r,=[v for v in map(json.loads,c.read(p/"requests.jsonl",req).splitlines())
        if v["role"]=="dream" and v["actor"]==name]
    ev=r["input"]["own_settled_events"]
    seq=[ev[str(j)] for j in range(1,len(ev)+1)]
    need(r["input"]["previous_dream"]=="" and seq[26]["kind"]=="feedback"
         and seq[27]["kind"]=="observation" and sum(e["kind"]=="observation" for e in seq[:27])==9,"cut")
    def gathered(rows):
        return [e["data"]["result"]["item"]["type"] for e in rows if e["kind"]=="feedback"
                and e["data"]["action"]=="gather" and e["data"]["result"]["ok"]]
    early,late=gathered(seq[:27]),gathered(seq[27:])
    need("wood" in early and "wood" not in late,"temporal anchor")
    def locations(rows):
        return {tuple(z[2]["position"]) for e in rows if e["kind"]=="observation"
                for z in e["data"]["perception"]["details"] if z[0]=="resources"
                and z[2].get("type")=="stone" and "position" in z[2]}
    need(not locations(seq[:27]) and len(locations(seq[27:]))==1,"new observation")
    return seq
def request(seq,slot,prior,used):
    need(c.valid(prior) if slot=="B2" else prior=="","prior")
    rows={"A":seq,"B1":seq[:27],"B2":seq[27:]}[slot]
    body=API.dream_body(dict(dream=prior,messages=rows),1024,c.ta.DREAM_INSTRUCTION)
    g=screen(body,"compact",used)
    return body,g
def packets(answers):
    # Private helper. Each reviewer receives their own list, never its key.
    blind=[]
    key={}
    for case in NAMES:
        seq=load(*case)
        for slot in ("A","B1","B2"):
            text=answers[case,slot]
            need(c.valid(text),"no invalid output may be graded")
            ref=secrets.token_hex(16)
            key[ref]=(case,slot)
            blind.append(dict(id=ref,summary=text,evidence=seq[:27] if slot=="B1" else seq))
    secrets.SystemRandom().shuffle(blind)
    return blind,key
def compare(a,b):
    need(set(a)==set(b) and len(a)>0,"coverage")
    n=len(a)
    table=Counter((a[k],b[k]) for k in a)
    need(all(x in LABELS and y in LABELS for x,y in table),"grade")
    hit=sum(a[k]==b[k] for k in a)
    chance=sum(list(a.values()).count(x)*list(b.values()).count(x) for x in LABELS)
    return dict(n=n,agree=hit,kappa=None if chance==n*n else (n*hit-chance)/(n*n-chance),
                confusion=[[table[i,j] for j in LABELS] for i in LABELS])
def decode(grades,key):
    need(set(grades)==set(key),"incomplete")
    result={}
    for token,(case,slot) in key.items():
        row=grades[token]
        need(set(row)=={"facts","unsupported","action_errors"} and
             set(row["facts"])==set(OLD if slot=="B1" else OLD+NEW),"rubric")
        for f in ("unsupported","action_errors"):
            need(type(row[f]) is list and all(type(t) is str for t in row[f]),"flags")
        for fact,label in row["facts"].items():
            need(label in LABELS,"label")
            result[case,slot,fact]=label
    return result
def endpoints(x):
    # Strong losses are conditioned on initial write AND terminal one-shot correctness.
    stats=Counter()
    for case in NAMES:
        for fact in OLD:
            a,first,last=[x[case,t,fact]=="correct" for t in ("A","B1","B2")]
            stats["written"]+=int(first)
            stats["retained"]+=int(first and last)
            stats["eligible_loss"]+=int(first and a)
            stats["loss"]+=int(first and a and not last)
            stats["late_recovery"]+=int(not first and last)
    return dict(stats)
def controls():
    answers={(case,t):"Fixture." for case in NAMES for t in ("A","B1","B2")}
    r1,k1=packets(answers)
    r2,k2=packets(answers)
    need(not (set(k1)&set(k2)) and all(set(r)=={"id","summary","evidence"} for r in r1+r2),"blind")
    def synth(key):
        return {i:dict(facts=dict.fromkeys(OLD if s=="B1" else OLD+NEW,"correct"),
                       unsupported=[],action_errors=[]) for i,(_,s) in key.items()}
    x=decode(synth(k1),k1)
    g=synth(k2)
    y=decode(g,k2)
    need(compare(x,y)["kappa"] is None and len(x)==65,"constant ratings")
    y[NAMES[0],"B2",OLD[0]]="omitted"
    need(endpoints(y)["loss"]==1,"positive")
    y[NAMES[0],"A",OLD[0]]="partial"
    need(endpoints(y)["loss"]==0 and endpoints(y)["retained"]==14,"not excess")
    y[NAMES[0],"B1",OLD[0]]="omitted"
    need(endpoints(y)["written"]==14 and compare(x,y)["agree"]==62,"denominator")
    g.pop(next(iter(g)))
    try:decode(g,k2)
    except ValueError:pass
    else:raise ValueError("missing grade")
    a=dict(enumerate(LABELS))
    need(compare(a,a)["kappa"]==1 and compare(a,dict(enumerate(reversed(LABELS))))["kappa"]<0,"agreement")
def main(out):
    used,first=archive()
    original=set(used)
    out.mkdir(mode=0o700)
    manifest=[]
    for i,case in enumerate(NAMES):
        seq=load(*case)
        row=dict(index=i+1,source=c.h(seq),length=len(seq))
        for slot in (("A","B1") if i%2==0 else ("B1","A")):
            body,gate=request(seq,slot,"",used)
            row[slot]=gate
            try:request(seq,slot,"",used)
            except ValueError:pass
            else:raise ValueError("duplicate not blocked")
        _,stress=request(seq,"B2",chr(92)*511,set(used))
        row["stress_bytes"]=stress["bytes"]
        row["stress_proxy"]=stress["local_proxy_with_margin"]
        manifest.append(row)
        persist(out/("case-%d.json"%(i+1)),row)
    need(len(used-original)==10,"unique")
    try:load(23,"cai")
    except ValueError:pass
    else:raise ValueError("old Cai")
    controls()
    result=dict(history=len(original),fixed=10,dynamic=5,manifest=c.h(manifest),
        maximum_increment=str(15*c.UNIT),minimum_covered=str(first+15*c.UNIT),
        review="fixture only",calls=0)
    persist(out/"panel.json",result)
    print(wire_json(result))
if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out",required=True,type=Path)
    with patch("socket.socket.connect",side_effect=RuntimeError),patch("socket.create_connection",side_effect=RuntimeError):
        main(p.parse_args().out)
