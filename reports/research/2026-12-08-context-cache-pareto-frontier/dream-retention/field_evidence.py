"""Opt-in field evidence for new research packets. Original observer locks remain authoritative."""
import json
from pathlib import Path
def need(ok,label):
    if not ok:raise ValueError(label)

def wire(value):
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":"),allow_nan=False)

FIELDS=("action","target","outcome")
VERSION="bound-fields/1"

def binding(anchor):
    import event_observer as o
    o.c.read(Path(o.__file__),"456c96fd886d9c88eca95150b43b0641a74b096eac60312026bc56367615542d")
    return dict(anchor=anchor,version=VERSION,code=o.c.digest(Path(__file__).read_bytes()))

def start(root,anchor):
    """Coordinator only, once on a fresh package before either reviewer extracts."""
    import event_observer as o
    from event_observer import h,save
    _,streams=o.material(root,anchor)
    need({"semantic1","semantic2"}<=set(streams),"need both streams")
    need(not any(p.name=="unlock.json" or p.name.endswith(("-extract.json","-targets.json","-grades.json"))
                 for p in root.iterdir()),"not a fresh package")
    obj=binding(anchor)
    save(root/"fields.json",obj)
    return h(obj)

def check(root,anchor,stamp):
    import event_observer as o
    from event_observer import h,read
    obj=read(root/"fields.json")
    need(obj==binding(anchor) and h(obj)==stamp,"field plan")

def project(text,groups):
    """Pure blind-side validator. Never receives truth, stage or another packet."""
    need(type(groups) is list,"groups")
    rows=[]
    for n,group in enumerate(groups):
        need(type(group) is dict and set(group)==set(FIELDS),"field schema")
        need(any(group.values()),"empty event")
        for field in FIELDS:
            need(type(group[field]) is list,"segments")
            end=0
            for segment in group[field]:
                need(type(segment) is list and len(segment)==3,"segment")
                lo,hi,quote=segment
                need(type(lo) is type(hi) is int and end<=lo<hi<=len(text)
                     and text[lo:hi]==quote and quote.strip(),"not exact evidence")
                end=hi
                rows.append(dict(event=wire([VERSION,n,field,quote]),span=[lo,hi]))
    return rows

def extract(root,anchor,stamp,stream,answers):
    import event_observer as o
    check(root,anchor,stamp)
    need(stream in ("semantic1","semantic2") and not (root/"unlock.json").exists(),"phase")
    _,texts=o.material(root,anchor)[1][stream]
    need(set(answers)==set(texts),"item coverage")
    return o.extract_lock(root,anchor,stream,{i:project(t,answers[i]) for i,t in texts.items()})

def restore(text,rows):
    groups=[]
    for r in rows:
        version,n,field,quote=json.loads(r["event"])
        need(version==VERSION and type(n) is int and 0<=n<=len(groups) and field in FIELDS,"tag")
        if n==len(groups):groups.append({f:[] for f in FIELDS})
        groups[n][field].append([*r["span"],quote])
    need(project(text,groups)==rows,"locked evidence")
    return groups

def claims(root,anchor,stream,receipt):
    import event_observer as o
    from event_observer import h,read
    obj=read(root/f"{stream}-extract.json")
    need(h(obj)==receipt and obj["anchor"]==anchor and obj["stream"]==stream,"lock")
    _,texts=o.material(root,anchor)[1][stream]
    need(set(texts)==set(obj["records"]),"coverage")
    return {i:restore(text,obj["records"][i]) for i,text in texts.items()}

def unlock(root,anchor,stamp,receipts):
    import event_observer as o
    check(root,anchor,stamp)
    for s in ("semantic1","semantic2"):
        need(s in receipts,"second extraction missing")
        claims(root,anchor,s,receipts[s])
    return o.unlock(root,anchor,receipts)

def transform(groups,grade):
    import event_observer as o
    need(set(grade)=={"label","claim","why"} and type(grade["why"]) is str
         and grade["why"].strip() and grade["label"] in o.LABELS,"judgment")
    idx=grade["claim"]
    if grade["label"] in ("correct","partial","contradicted"):
        need(type(idx) is int and 0<=idx<len(groups),"select one locked event")
        if grade["label"]=="correct":need(all(groups[idx].values()),"missing field")
    else:need(idx is None,"no attribution")
    return dict(label=grade["label"],why=wire(dict(version=VERSION,claim=idx,why=grade["why"])))

def grade(root,anchor,stamp,token,stream,grades):
    import event_observer as o
    from event_observer import h,read
    check(root,anchor,stamp)
    released=read(root/"unlock.json")
    need(stream in ("semantic1","semantic2") and h(released)==token,"release")
    groups=claims(root,anchor,stream,released["receipts"][stream])
    need(set(grades)==set(groups),"full coverage")
    return o.lock(root,anchor,token,stream,{i:transform(g,grades[i]) for i,g in groups.items()})

def tally(root,anchor,stamp,token,seals):
    import event_observer as o
    from event_observer import h,read
    check(root,anchor,stamp)
    result=o.tally(root,anchor,token,seals)
    released=read(root/"unlock.json")
    for s in ("semantic1","semantic2"):
        groups=claims(root,anchor,s,released["receipts"][s])
        obj=read(root/f"{s}-grades.json")
        need(h(obj)==seals[s] and set(groups)==set(obj["grades"]),"grades")
        for i,g in obj["grades"].items():
            detail=json.loads(g["why"])
            need(detail.pop("version")==VERSION and transform(groups[i],dict(detail,label=g["label"]))==g,"binding")
    return result
