"""Passive first-event observer for a separately gated, single-resident research host.
No sender, no credential path and no approval logic. Never use this as a dispatch gate.
"""
from pathlib import Path
import os, secrets
from collections import Counter
import event_retention as e
from cycles2 import need, d, h, read, save, wire, gate, payload, decode, classify, c

RULE="d5b4c89c80df81584d02549e67e75b8a5044b4fafbf6826273840b6491b0508c"
LABELS=("correct","partial","omitted","contradicted","unknown")
SOURCES=("repeated","reconstructed","counterexample","unknown")

def pins():
    c.read(Path(e.__file__),RULE)
    c.read(Path(e.a.__file__),"d79bc3182f596e9a27065b6a11259b3558e3b606beb57daf913d94fd81679c10")
    return dict(rule=RULE,observer=c.digest(Path(__file__).read_bytes()),interface=d.API.descriptor())

def create(path):
    path.mkdir(mode=0o700)
    fd=os.open(path.parent,os.O_DIRECTORY|os.O_RDONLY)
    try:os.fsync(fd)
    finally:os.close(fd)

def freeze(body):
    data=payload(body)
    return dict(rule=RULE,body=c.digest(body.encode()),choice=e.choose(data))

class Observe:
    """Wrap the real research provider. Keep the original stop callback on the host."""
    mode=dream_mode="configured_text"
    interface=d.API
    def __init__(self,host,root,seed):
        need(host.interface.descriptor()==self.interface.descriptor() and
             host.mode==self.mode and host.dream_mode==self.dream_mode,"interface")
        self.host,self.root=host,root
        self.head=dict(**pins(),seed=seed,scene=h(d.scene()))
        create(root)
        save(root/"start.json",self.head)
        self.n=self.depth=0
        self.last=h(self.head)
        self.prior=""
        self.blocked=False
        self.post=False
        self.seal=None

    def decide_packet(self,body):
        return self.call("decide",body)

    def compact_packet(self,body):
        return self.call("compact",body)

    def call(self,op,body):
        need(not self.blocked and not self.post,"observer consumed")
        self.blocked=True
        need(read(self.root/"start.json")==self.head and
             not (self.root/"end.json").exists(),"session")
        if self.n:
            need(h(read(self.root/f"out-{self.n-1}.json"))==self.last,"previous")
        if self.seal:
            need(h(read(self.root/"event.json"))==self.seal,"event changed")
        digest=gate(op,body,self.prior,set())["sha256"]
        if op=="compact":
            need(self.depth<2,"two cycles only")
            if self.depth==0:
                obj=freeze(body)
                save(self.root/"event.json",obj)
                self.seal=h(obj)
        record=dict(prev=self.last,op=op,body=digest,seal=self.seal)
        save(self.root/f"in-{self.n}.json",record)
        packet=(self.host.decide_packet if op=="decide" else self.host.compact_packet)(body)
        item=dict(prev=h(record),packet=h(packet))
        save(self.root/f"out-{self.n}.json",item)
        self.last=h(item)
        self.n+=1
        if op=="compact":
            self.prior=decode(op,packet)
            self.depth+=1
        elif self.depth==2:self.post=True
        self.blocked=False
        return packet

    def finish(self,trace):
        save(self.root/"trace.json",trace)
        end=dict(trace=h(trace),prev=self.last,count=self.n,blocked=self.blocked)
        save(self.root/"end.json",end)
        self.blocked=True
        return h(end)

def check(path,anchor):
    end=read(path/"end.json")
    need(h(end)==anchor and not end["blocked"],"incomplete")
    trace=read(path/"trace.json")
    need(h(trace)==end["trace"] and trace["scenario"]==d.scene() and
         trace["interface"]==d.API.descriptor(),"trace")
    head=read(path/"start.json")
    need(head==dict(**pins(),seed=trace["seed"],scene=h(d.scene())),"binding")
    d.replay(trace)
    prev=h(head)
    seal=truth=tail=None
    summaries=[]
    prior=""
    calls=[x for x in trace["calls"] if x["operation"] in ("decide","compact")]
    for j,call in enumerate(calls):
        body=call["wire"]["body"]
        op=call["operation"]
        digest=gate(op,body,prior,set())["sha256"]
        if op=="compact":
            if not summaries:
                obj=read(path/"event.json")
                need(h(obj)==h(freeze(body)),"changed choice")
                seal=h(obj)
                truth=obj["choice"]
            else:
                tail=payload(body)
                del tail["previous_dream"]
        req=read(path/f"in-{j}.json")
        need(req==dict(prev=prev,op=op,body=digest,seal=seal),"request chain")
        res=read(path/f"out-{j}.json")
        need(res==dict(prev=h(req),packet=h(call["value"])),"reply chain")
        prev=h(res)
        value=decode(op,call["value"])
        if op=="compact":
            prior=value
            summaries.append(value)
    need(len(calls)==end["count"] and prev==end["prev"] and
         len(list(path.glob("in-*.json")))==len(list(path.glob("out-*.json")))==len(calls),"coverage")
    need(bool(summaries)==(path/"event.json").exists(),"orphan")
    metrics,_,verified=classify(trace,False)
    need(verified==summaries,"compression")
    return dict(input=bool(summaries),event=truth,tail=tail,summaries=summaries,
                successor=metrics["successor"],active=metrics["active"],forced=metrics["forced"])

def counterexample(original,alternate):
    # Same scenario and seed, distinct semantic target/outcome, identical D2 new evidence.
    # Conservative witness restricted to movement to avoid confusing distinct IDs with distinct facts.
    x,y=check(*original),check(*alternate)
    need(read(original[0]/"start.json")==read(alternate[0]/"start.json"),"context")
    need(x["event"] and y["event"] and x["tail"] is not None and
         wire(x["tail"])==wire(y["tail"]),"new evidence differs")
    p,q=x["event"][1],y["event"][1]
    need(p[0]==q[0]=="move" and (p[1]["position"]!=q[1]["position"] or p[2][0]!=q[2][0]),"same fact")
    return h(dict(original=original[1],alternate=alternate[1],tail=h(x["tail"])))

def package(root,runs,*,alternates=None):
    """Coordinator only. Each pair is (directory, externally held terminal hash)."""
    need(runs and len({anchor for _,anchor in runs})==len(runs),"duplicate run")
    records=[check(p,anchor) for p,anchor in runs]
    need(len({read(p/"start.json")["seed"] for p,_ in runs})==len(runs),"duplicate world")
    proofs={}
    for index,alt in (alternates or {}).items():
        need(type(index) is int and 0<=index<len(runs),"case")
        proofs[f"{index}.source"]=counterexample(runs[index],alt)
    create(root)
    packets={}
    truth={}
    for i,r in enumerate(records):
        if r["event"] is None:continue
        for j,s in enumerate(r["summaries"]):
            name=f"{i}.{j}"
            packets[name]=s
            truth[name]=r["event"][1]
        if r["tail"] is not None:
            name=f"{i}.source"
            packets[name]=wire(r["tail"])
            truth[name]=r["event"][1]
    # Do not expose internal world, stage, target, row number or the other reviewer's IDs.
    manifest=dict(anchors=[a for _,a in runs],pins=pins(),truth=h(truth),streams={})
    manifest["proofs"]=proofs
    manifest["counts"]=dict(checked=len(records),inputs=sum(x["input"] for x in records),
        events=sum(x["event"] is not None for x in records),
        second=sum(x["tail"] is not None for x in records),successor=sum(x["successor"] for x in records),
        event_second=sum(x["tail"] is not None and x["event"] is not None for x in records),
        event_successor=sum(x["successor"] and x["event"] is not None for x in records))
    save(root/"truth.json",truth)
    for role in ("semantic","source"):
        for r in ("1","2"):
            stream=role+r
            keys={secrets.token_hex(16):k for k in packets if k.endswith("source")==(role=="source")}
            batch=[dict(id=i,text=packets[k]) for i,k in keys.items()]
            secrets.SystemRandom().shuffle(batch)
            save(root/f"{stream}-key.json",keys)
            save(root/f"{stream}-blind.json",batch)
            manifest["streams"][stream]=dict(key=h(keys),blind=h(batch))
    save(root/"manifest.json",manifest)
    return h(manifest)

def material(root,anchor):
    m=read(root/"manifest.json")
    need(h(m)==anchor and m["pins"]==pins(),"manifest")
    truth=read(root/"truth.json")
    need(h(truth)==m["truth"] and truth,"empty or changed")
    data={}
    for stream,hashes in m["streams"].items():
        key=read(root/f"{stream}-key.json")
        batch=read(root/f"{stream}-blind.json")
        need(h(key)==hashes["key"] and h(batch)==hashes["blind"],"material")
        if batch:data[stream]=(key,{x["id"]:x["text"] for x in batch})
    return truth,data

def extract_lock(root,anchor,stream,records):
    _,streams=material(root,anchor)
    _,texts=streams[stream]
    need(set(texts)==set(records),"missing extraction")
    for k,claims in records.items():
        need(type(claims) is list,"claims")
        for item in claims:
            need(set(item)=={"event","span"} and isinstance(item["event"],str)
                 and item["event"].strip(),"claim")
            u,v=item["span"]
            need(type(u) is type(v) is int and 0<=u<v<=len(texts[k]) and texts[k][u:v].strip(),"span")
    seal=dict(anchor=anchor,stream=stream,records=records)
    save(root/f"{stream}-extract.json",seal)
    return h(seal)

def unlock(root,anchor,receipts):
    truth,streams=material(root,anchor)
    need(set(receipts)==set(streams),"all extractions first")
    for stream in streams:
        obj=read(root/f"{stream}-extract.json")
        need(obj["anchor"]==anchor and obj["stream"]==stream and h(obj)==receipts[stream],"extraction")
    unlock=dict(anchor=anchor,receipts=receipts)
    save(root/"unlock.json",unlock)
    for stream,(keys,_) in streams.items():
        save(root/f"{stream}-targets.json",{i:truth[k] for i,k in keys.items()})
    return h(unlock)

def lock(root,anchor,token,stream,grades):
    truth,streams=material(root,anchor)
    key,_=streams[stream]
    released=read(root/"unlock.json")
    need(h(released)==token and released["anchor"]==anchor and
         read(root/f"{stream}-targets.json")=={i:truth[k] for i,k in key.items()},"release")
    obj=read(root/f"{stream}-extract.json")
    need(h(obj)==released["receipts"][stream] and set(grades)==set(key),"binding")
    source=stream.startswith("source")
    for i,g in grades.items():
        need(set(g)=={"label","why"} and g["label"] in (SOURCES if source else LABELS)
             and isinstance(g["why"],str) and g["why"].strip(),"judgment")
        if g["label"]=="counterexample":
            need(key[i] in read(root/"manifest.json")["proofs"],"unverified witness")
        if g["label"] in ("correct","partial","contradicted","repeated"):
            need(obj["records"][i],"missing blind evidence")
    seal=dict(stream=stream,token=token,grades=grades)
    save(root/f"{stream}-grades.json",seal)
    return h(seal)

def tally(root,anchor,token,receipts):
    truth,streams=material(root,anchor)
    released=read(root/"unlock.json")
    need(h(released)==token and released["anchor"]==anchor and set(receipts)==set(streams),"seals")
    scores={k:[] for k in truth}
    for stream,(key,_) in streams.items():
        obj=read(root/f"{stream}-grades.json")
        need(h(obj)==receipts[stream] and obj["token"]==token and obj["stream"]==stream and
             h(read(root/f"{stream}-extract.json"))==released["receipts"][stream],"lock")
        for i,k in key.items():scores[k].append(obj["grades"][i]["label"])
    need(all(len(x)==2 for x in scores.values()),"two raters")
    labels={k:v[0] if v[0]==v[1] else "unknown" for k,v in scores.items()}
    totals=Counter()
    for k,v in labels.items():
        role="source" if k.endswith("source") else "semantic"
        totals[role+"_n"]+=1
        totals[role+"_agree"]+=int(scores[k][0]==scores[k][1])
        if not k.endswith(".0"):continue
        totals["write_"+v]+=1
        j=k[:-1]+"1"
        if j in labels:
            totals["transition_"+v+"_"+labels[j]]+=1
            src=k[:-1]+"source"
            source=labels[src]
            if src in read(root/"manifest.json")["proofs"] and source=="reconstructed":
                source="unknown"
                totals["conflicting_source"]+=1
            totals["source_"+source]+=1
            if v=="correct":
                totals["retention_n"]+=1
                totals["retention_"+labels[j]]+=1
                totals["stratum_"+source+"_"+labels[j]]+=1
    return dict(totals)
