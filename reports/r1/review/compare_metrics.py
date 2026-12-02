"""Reconcile independent aggregates from the gzip source against both exported tables."""
import csv
import gzip
import json
from pathlib import Path
from collections import Counter

root = Path("reports/r1/batch/final")
rows = json.loads((root/"metrics.json").read_text())
with (root/"metrics.csv").open() as stream:
    csvrows = {row["case"]: row for row in csv.DictReader(stream)}
for row in rows:
    ctr, failures, progress = Counter(), Counter(), {}
    eligible = completed = known_invalid = rejected_invalid = 0
    keys = ("compact_ok", "before", "after", "judge_calls")
    folder = root / row["case"]
    with gzip.open(folder/"ticks.jsonl.gz","rt") as stream:
        config=json.loads(next(stream))["case"]
        for tick in range(1,config["ticks"]+1):
            raw=json.loads(next(stream))
            assert raw["tick"] == tick
            ctr["judge_calls"] += sum(call["operation"]=="adjudicate" for call in raw["calls"])
            choices={c["resident"]: c["value"] for c in raw["calls"] if c["operation"]=="decide" and "value" in c}
            for event in raw["events"]:
                kind,actor=event["kind"],event.get("resident")
                ctr[kind]+=1
                if kind=="action" and actor in choices:
                    action = choices[actor]
                    if (action.get("kind")=="private_context" or
                        action.get("item")=="missing_batch_item" or action.get("position")==[-100,-100]):
                        known_invalid+=1
                        rejected_invalid+=int(not event["result"]["ok"])
                if kind=="read" and event.get("inscription",{}).get("text")=="Recipe: stone=1 wood=2; shape,bind":
                    progress.setdefault(actor,"read")
                if kind=="dream" and event["ok"]:
                    ctr["compact_ok"]+=1
                    ctr["before"]+=event["before_bytes"]; ctr["after"]+=event["after_bytes"]
                    if progress.get(actor)=="read":
                        progress[actor]="dream"; eligible+=1
                if kind=="craft_completed" and event["ledger"]["output_type"]=="stone_hatchet":
                    completed+=int(progress.pop(actor,None)=="dream")
                if kind=="adjudication_rejected":
                    failures[event["reason"]]+=1
        assert json.loads(next(stream))["final_state_hash"]==row["state_hash"]
        assert not stream.readline()
    assert row["event_counts"] == {k:v for k,v in ctr.items() if k not in keys}
    assert row["demiurge_calls"]==ctr["judge_calls"] and row["dreams"]==ctr["dream"]
    assert (eligible,completed)==(row["read_tasks_crossing_dream"],row["completed_across_dream"])
    assert known_invalid==row["illegal_actions"]
    assert row["illegal_refusal_rate"]==(rejected_invalid/known_invalid if known_invalid else None)
    assert row["rule_refusals"]==failures
    assert row["compact_mean_before_B"]==(ctr["before"]/ctr["compact_ok"] if ctr["compact_ok"] else None)
    assert row["compact_mean_after_B"]==(ctr["after"]/ctr["compact_ok"] if ctr["compact_ok"] else None)
    assert csvrows[row["case"]]["state_hash"]==row["state_hash"] and int(csvrows[row["case"]]["ticks"])==row["ticks"]
    print(row["case"],config["study"],tick,"events",row["events"],"invalid",known_invalid,"task outcomes",(completed,eligible))
print("PASS",len(rows),"recordings")
