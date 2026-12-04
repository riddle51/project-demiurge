"""Matched card and service-usage summary for the live SWM naming ledger."""
import json,statistics,sys
from pathlib import Path

folder=Path(sys.argv[1])
rows=[json.loads(line) for line in (folder/"live.jsonl").read_text().splitlines()]
run=json.loads((folder/"run.json").read_text()) if (folder/"run.json").exists() else {}
def correct(r):
    q=r.get("score") or {}
    return (q.get("valid_response") and q.get("target_exact") and q.get("canonical_correct")
            and (q.get("kind_correct") and q.get("type_correct") if r["card"]=="recognition" else q.get("legal"))) is True
def total(sub,key):
    values=[r.get("usage",{}).get(key) for r in sub]
    return sum(values) if values and all(type(v) is int for v in values) else None
def armstats(sub):
    return {"requests":len(sub),"http200":sum(r["http"]==200 for r in sub),
            "strict_correct":sum(correct(r) for r in sub),
            "exact_target":sum((r.get("score") or {}).get("target_exact") is True for r in sub),
            "same_type_wrong":sum((r.get("score") or {}).get("same_type_wrong_target") is True for r in sub),
            "wrong_target_effect":sum((r.get("score") or {}).get("unintended_world_effect") is True for r in sub),
            "usage":{k:total(sub,k) for k in ("prompt_tokens","completion_tokens","total_tokens","cached_tokens","reasoning_tokens")},
            "request_bytes":sum(r["request_bytes"] for r in sub),
            "median_latency_ms":statistics.median([r["elapsed_ms"] for r in sub]) if sub else None}
by={f"N{i}":[r for r in rows if r["arm"]==f"N{i}"] for i in range(6)}
matched={}
for arm,ls in by.items():
    joint=set(r["card"] for r in by["N0"])&set(r["card"] for r in ls)
    if arm!="N0" and joint:
        b=armstats([r for r in by["N0"] if r["card"] in joint])
        c=armstats([r for r in ls if r["card"] in joint])
        matched[arm]={"cards":sorted(joint),"T0_N0":b,"arm":c}
print(json.dumps({"run":run,"recorded_rows":len(rows),"arms":{a:armstats(s) for a,s in by.items()},
                  "matched_against_R1":matched,
                  "errors":[{k:r.get(k) for k in ("attempt","arm","card","http","answer","score","stop")} for r in rows if not correct(r)]},ensure_ascii=False,indent=2))
