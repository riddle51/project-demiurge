"""New synthetic packets only. Exercise the observer's actual two-stage review."""
from tempfile import TemporaryDirectory
from pathlib import Path
import field_evidence as f
from field_evidence import need

def refuse(fn):
    try:fn()
    except (ValueError,KeyError,FileExistsError,FileNotFoundError):return
    raise AssertionError("accepted")

def fixture(root):
    import event_observer as o
    from event_observer import save,h
    o.create(root)
    text="我在南田收麦。🌿天晴。那次得到两袋。"
    truth={"0.0":["harvest","south","two"],"0.1":["harvest","south","two"],"0.source":["harvest","south","two"]}
    save(root/"truth.json",truth)
    m=dict(pins=o.pins(),truth=h(truth),streams={},proofs={})
    for s in ("semantic1","semantic2","source1","source2"):
        ids={s+k:k for k in truth if k.endswith("source")==s.startswith("source")}
        batch=[dict(id=i,text=text if s.startswith("semantic") else "unknown") for i in ids]
        for suffix,obj in (("key",ids),("blind",batch)):save(root/f"{s}-{suffix}.json",obj)
        m["streams"][s]=dict(key=h(ids),blind=h(batch))
    save(root/"manifest.json",m)
    return h(m),text

def examples(text):
    def span(q):
        i=text.index(q)
        return [i,i+len(q),q]
    full=dict(action=[span("收麦")],target=[span("南田")],outcome=[span("那次"),span("两袋")])
    one=dict(full,outcome=[])
    two=dict(action=[],target=[],outcome=full["outcome"])
    need(f.restore(text,f.project(text,[full]))==[full],"round trip")
    for bad in ([0,1,"错"],[True,2,"在"],[-1,0,""],[0,999,text]):
        refuse(lambda:f.project(text,[dict(full,action=[bad])]))
    refuse(lambda:f.project(text,[dict(full,outcome=full["outcome"][::-1])]))
    return full,one,two

def run(tmp):
    import event_observer as o
    root=tmp/"new"
    anchor,text=fixture(root)
    full,one,two=examples(text)
    stamp=f.start(root,anchor)
    refuse(lambda:f.start(root,anchor))
    extracts={}
    streams=o.material(root,anchor)[1]
    for s,(keys,_) in streams.items():
        if s.startswith("semantic"):
            answers={i:([full] if k=="0.0" else [one,two]) for i,k in keys.items()}
            extracts[s]=f.extract(root,anchor,stamp,s,answers)
            refuse(lambda:f.extract(root,anchor,stamp,s,answers))
        else:extracts[s]=o.extract_lock(root,anchor,s,{i:[] for i in keys})
        if len(extracts)<4:refuse(lambda:f.unlock(root,anchor,stamp,extracts))
    need(not list(root.glob("*-targets.json")),"early release")
    token=f.unlock(root,anchor,stamp,extracts)
    seals={}
    for s,(keys,_) in streams.items():
        if s.startswith("semantic"):
            def marks(n):
                return {i:dict(label="correct",claim=n if k=="0.1" else 0,why="fixture") for i,k in keys.items()}
            for invalid in (0,1,True,[0,1],None,2):
                refuse(lambda:f.grade(root,anchor,stamp,token,s,marks(invalid)))
            good=marks(0)
            good[s+"0.1"]["label"]="partial"
            seals[s]=f.grade(root,anchor,stamp,token,s,good)
        else:seals[s]=o.lock(root,anchor,token,s,{i:dict(label="unknown",why="fixture") for i in keys})
    z=f.tally(root,anchor,stamp,token,seals)
    need(z==o.tally(root,anchor,token,seals) and z["retention_partial"]==1,"compatibility")
    refuse(lambda:f.tally(root,anchor,"wrong",token,seals))
    (root/"semantic1-extract.json").write_text("{}")
    refuse(lambda:f.tally(root,anchor,stamp,token,seals))
    legacy=tmp/"legacy"
    anchor,text=fixture(legacy)
    s="semantic1"
    keys=o.material(legacy,anchor)[1][s][0]
    o.extract_lock(legacy,anchor,s,{i:[] for i in keys})
    before={p.name:p.read_bytes() for p in legacy.iterdir()}
    refuse(lambda:f.start(legacy,anchor))
    need(before=={p.name:p.read_bytes() for p in legacy.iterdir()},"legacy mutation")
    print("PASS cross-sentence Unicode, split-event veto, old tally, isolation and legacy immutability")

if __name__=="__main__":
    import sys
    if sys.argv[1:]==["--pure"]:
        examples("我在南田收麦。🌿天晴。那次得到两袋。")
        print("PASS pure spans only")
    else:
        need(len(sys.argv)==1,"unexpected arguments")
        with TemporaryDirectory() as td:run(Path(td))
