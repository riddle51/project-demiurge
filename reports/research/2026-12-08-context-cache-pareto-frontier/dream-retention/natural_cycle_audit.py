"""Local read-only coverage audit. No model requests. Never print memory or IDs."""
from pathlib import Path
from collections import Counter,defaultdict
import json,socket
from unittest.mock import patch
import wake48 as w
from wake48 import c,d,need,wire,h
from demiurge.world import state_hash
ROOT=c.ROOT.parent
B=c.ROOT/"bundles"
def read(p):return json.loads(p.read_bytes())
def log(p):return [json.loads(x) for x in p.read_bytes().splitlines()]
def legacy(pattern,kind):
    files=sorted(ROOT.glob(pattern+"/requests.jsonl"))
    n=Counter()
    hashes=[]
    for f in files:
        r=log(f)
        trace=f.with_name("trace.json")
        hashes.append([c.digest(f.read_bytes()),c.digest(trace.read_bytes())])
        t=read(trace)
        cfg=t["scenario"]["context"]
        need(cfg["dream_limit"]==640 and (cfg.get("dream_every_decisions")==2 if kind!="free" else "dream_every_decisions" not in cfg),"profile")
        need(t["modes"]["dream"]=="flash_effort_low_anchored","mode")
        events=[e for fr in t["frames"] for e in fr["events"] if e["kind"]=="dream"]
        n["runs"]+=1
        if kind=="periodic":
            reads=[e for fr in t["frames"] for e in fr["events"] if e["kind"]=="read"]
            n["read_events"]+=len(reads)
            need(all(not x["inscription"] for x in reads),"content")
        need(len(events)==sum(x["role"]=="dream" for x in r),"count")
        need(all(("goal" in x["input"])==(kind=="task") for x in r if x["role"]=="day"),"task")
        for actor in sorted({v["actor"] for v in r}):
            actions=[v for v in r if v["actor"]==actor]
            ds=[v for v in actions if v["role"]=="dream"]
            n["residents"]+=1
            n["wakes"]+=len(actions)-len(ds)
            n["any"]+=int(bool(ds))
            n["two"]+=int(len(ds)>=2)
            n["three"]+=int(len(ds)>=3)
            n["max_depth"]=max(n["max_depth"],len(ds))
            prev=""
            old=None

            for j,x in enumerate(ds):
                v=x["input"]
                e,=[e for e in events if e["resident"]==actor and e["tick"]==x["tick"]]
                need(e["ok"] and str(x["http"])=="200" and x["controls"]=={"reasoning_effort":"low"}
                     and prev==v["previous_dream"]==e["previous_dream"] and e["epoch_before"]==j,"link")
                n["forced" if e["forced"] else "active"]+=1
                n["dreams"]+=1
                n["links"]+=int(j>0)
                memory=json.loads(e["dream"])
                selected=memory["retained"]
                candidates=list(v["own_settled_events"].values())
                if selected is not None:
                    need(selected==v["own_settled_events"][x["value"]["keep"]],"selected source")
                    n["selected"]+=1
                direct=memory.get("direct_read")
                if direct is not None:
                    need(any(z["kind"]=="read" and z.get("resident")==actor and z.get("tick")==direct["tick"]
                         and z.get("item")==direct["item"] and z.get("inscription")==direct["inscription"]
                         for fr in t["frames"] for z in fr["events"]),"direct source")
                    n["external_read"]+=1
                if old is not None:
                    prev_sel=old["retained"]
                    n["old_selected"]+=int(prev_sel is not None)
                    n["offered_again"]+=int(prev_sel is not None and prev_sel in candidates)
                    need(prev_sel is None or prev_sel!=selected or prev_sel in candidates,"unexplained carry")
                    n["same_selected"]+=int(prev_sel is not None and prev_sel==selected)
                    n["same_external"]+=int(direct is not None and direct==old.get("direct_read"))
                    n["unchanged_nonempty"]+=int(prev==e["dream"] and (selected is not None or direct is not None))
                    n["empty_previous"]+=int(prev_sel is None and old.get("direct_read") is None)
                following=[v for v in actions if v["role"]=="day" and x["tick"]<=v["tick"] and
                           (j+1==len(ds) or v["tick"]<ds[j+1]["tick"])]
                need(all(v["input"].get("prior_dream",v["input"].get("dream"))==e["dream"] for v in following),"wake prior")
                n["post_decisions"]+=len(following)
                n["post_cycles"]+=bool(following)
                n["post_repeat_cycles"]+=bool(following) and j>0
                n["post_repeat_decisions"]+=len(following) if j else 0
                n["nonempty_after_repeat"]+=len(following) if j and (selected is not None or direct is not None) else 0
                if kind=="periodic":
                    need(all(set(row)=={"kind","tick"} and row["kind"]=="read" for row in candidates),"nonread")
                    for v in following if j else []:
                        seen=v["input"]["observation"]
                        here=seen["self"]["position"]
                        notes=[item for item in seen["items"] if any(cap["kind"]=="inscription" for cap in item["capabilities"])
                               and sum(abs(a-b) for a,b in zip(item["position"],here))<=t["scenario"]["contact"]]
                        if not notes:continue
                        need(len(notes)==1 and notes[0]["written"] is False,"reconstruction")
                        tag="marked" if selected else "unmarked"
                        n[tag+"_opportunities"]+=1
                        chosen=v["value"].get("kind")=="read"
                        n[tag+"_choices"]+=int(chosen)
                        if chosen:
                            need(any(z["kind"]=="read" and z["resident"]==actor and z["item"]==notes[0]["id"]
                                     for fr in t["frames"] if fr["tick"]==v["tick"] for z in fr["events"]),"settled")
                        seen_before=any(z["kind"]=="read" and z["resident"]==actor and z["item"]==notes[0]["id"]
                            for fr in t["frames"] if fr["tick"]<v["tick"] for z in fr["events"])
                        n[tag+"_seen_before"]+=int(seen_before)
                        n[tag+"_repeat_choices"]+=int(chosen and seen_before)
                prev=e["dream"]

                old=memory
    return dict(counts=dict(n),pin=h(hashes))
def groups():
    return dict(free=legacy("demiurge-natural-live/online/public/data/natural-extension/*","free"),
                other=legacy("demiurge-natural-live/online/public/data/natural-valley-format/*-23","free"),
                periodic=legacy("demiurge-temporal-live/package/online/*/*","periodic"),
                task=legacy("demiurge-lai-probes/online-world-a-example-vs-d/*","task"))
def controlled():
    from tools.dream_recurrence_cases import make_freeze,REPLY
    from tools.dream_default_study import default_wire,dream_source
    from tools.dream_recurrence_study import checked_wire
    from tools.dream_budget_cases import dream_wire
    from tools.dream_budget_study import advertised_wake,masked_wake,replayable_wake,response,wire_json
    cases,windows,_,_=make_freeze()
    def campaign(folder):
        path=B/folder
        ledger=[json.loads(v) for v in c.read(path/"ledger.jsonl",c.FILES["bundles/"+folder+"/ledger.jsonl"]).splitlines()]
        req={r["attempt"]:r["request"] for r in ledger if r["event"]=="reserved"}
        answers={r["attempt"]:r["visible_packet"] for r in ledger if r["event"]=="result"}
        def verify(row,body):
            i=row["receipt"]
            need(c.digest(body)==req[i]["sha256"] and len(body)==req[i]["bytes"],"render")
            if row.get("phase")=="wake":
                need(json.loads(answers[i]["message"]["content"])==row["actual_action"],"wake answer")
            if row.get("format_valid") and "dream" in row:
                need(json.loads(answers[i]["message"]["content"])["dream"]==row["dream"],"answer")
        result=read(path/"result.json")
        need(result["mode"]=="live" and not result["unresolved"],"campaign")
        return result,verify
    pending=cases["pending"]
    target=pending["expected"]["to"]
    result,verify=campaign("dream-default-validation/raw")
    ratings=read(B/"dream-default-validation/scored.json")["ratings"]
    truth={(x["card"],x["cycle"]):x["facts"] for x in ratings}
    previous={}
    checks=[]
    for x in result["rows"]:
        card,j=x["card"],x["cycle"]
        source=dream_source(cases[card],j,previous.get(card),windows[card])
        need(x["format_valid"] and x["http_status"]==200 and state_hash(source["dream"])==x["previous_dream_sha256"]
             and state_hash(source["messages"])==x["canonical_window_sha256"],"source")
        verify(x,default_wire(source)[0])
        if card=="pending":
            labels=truth[card,j]
            checks.append([REPLY in source["dream"],REPLY in wire(source["messages"]),REPLY in x["dream"],
                           target in wire(source["messages"]),target in x["dream"],labels["exact_words"],labels["exact_recipient"]])
        previous[card]=x["dream"]
    need(len(checks)==3 and not any(r[1] for r in checks[1:]),"reexposure")
    base,verify=campaign("dream-budget-study")
    old={}
    effects=Counter()
    masked=defaultdict(set)
    for x in base["rows"]:
        card,b=x["card"],x["budget"]
        if x["phase"]=="dream":
            verify(x,dream_wire(cases[card],b))
            old[card,b]=x["dream"]
        else:
            body=advertised_wake(cases[card],old[card,b])
            verify(x,body)
            masked[card].add(masked_wake(body))
            replay=replayable_wake(cases[card],old[card,b],lambda _:response(content=wire_json(x["actual_action"])))
            need(replay["world_sha256"]==x["world_sha256"] and replay["expected_effect"]==x["expected_effect"],"effect")
            effects[card]+=x["expected_effect"]
    need(all(len(s)==1 for s in masked.values()),"wake control")
    series,verify=campaign("dream-recurrence/raw")
    stats=Counter()
    for x in series["continuations"]:
        card,b,j=x["card"],x["budget"],x["cycle"]
        prior=old[card,b]
        body,mask=checked_wire(card,j,b,prior,windows)
        need(state_hash(prior)==x["previous_dream_sha256"] and mask==x["canonical_window_sha256"],"prior")
        verify(x,body)
        stats[str(j)+"_attempts"]+=1
        if x["format_valid"]:
            old[card,b]=x["dream"]
            stats[str(j)+"_valid"]+=1
    tests=[]
    for a in (pending["expected"],dict(pending["expected"],text=REPLY[:-1]),pending["wrong"]):
        r=replayable_wake(pending,previous["pending"],lambda _:response(content=wire_json(a)))
        tests.append([r["kernel_result"]["ok"],r["exact_target"],r["expected_effect"]])
    need(REPLY not in masked_wake(advertised_wake(pending,previous["pending"])),"answer in task")
    return dict(default_verified=len(result["rows"]),pending=checks,legacy=dict(stats),
                legacy_round1_wake_effect=dict(effects),fixture_effects=tests,
                correction=[truth["correction",j]["old_permission"] for j in (1,2,3)])
def secondary():
    import order7 as o
    used=o.history()
    need(w.audit()["anchor"]==o.base.ANCHOR,"Wake48")
    ledger=[json.loads(x) for x in c.read(c.ROOT/"valley-cai-default-dream-1024-once-v1/ledger-redacted.jsonl",
                "df4b7a6eb987ec1ab76c2d1a6df559e0531c4f819e982e721b59715637e3d66c").splitlines()]
    valid={r["slot"]:r["answer_sha256"] for r in ledger if r["event"]=="valid"}
    need(len(valid)==3 and next(r["prior_sha256"] for r in ledger if r["event"]=="reserved" and r["slot"]=="B2")==valid["B1"],"Cai")
    name="stage2-paired-continuation/ledger-redacted.jsonl"
    st=[json.loads(v) for v in c.read(c.ROOT/name,c.FILES[name]).splitlines()]
    compacts=sum(x["event"]=="receipt" and x["operation"]=="compact" for x in st)
    paired=[x for x in st if x["event"]=="scored" and x["dream_ok"] is True]
    first=[]
    for seed in d.SEEDS:
        class Boundary(d.Fixture):
            def decide_packet(self,body):
                need(not self.seen,"unexpected extra Wake")
                self.log(body,"decide")
                raise RuntimeError("offline first body only")
        f=Boundary("none",used)
        d.run_experiment(d.scene(),seed,1,resident_provider=f)
        need(len(f.seen)==1,"first body duplicate")
        first.append(f.seen[0][1])
    return dict(planned_stage2_compact_receipts=compacts,scored_post=len(paired),
                valid_post=sum(x["protocol_valid"] for x in paired),cai_links=1,
                prospective_openers=len(set(first)),wake48_boundaries=2,wake48_remote_dreams=0)
if __name__=="__main__":
    with patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
        print(wire(dict(legacy=groups(),controlled=controlled(),separate=secondary(),new_calls=0)))
