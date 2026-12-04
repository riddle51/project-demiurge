"""One attempt per frozen SWM naming card, with fail-closed protocol checks."""
import hashlib,json,os,statistics,sys,time
from collections import Counter
from pathlib import Path
from urllib.error import HTTPError
from demiurge.text_adapter import send_http,json_bytes
from demiurge.world import strict_json,state_hash
from tools.swm_naming_ablation import fixture,score

URL="https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions"
MODEL="qwen3.7-flash"
EXPECTED_DECK="82dd23747345a34628a59b9befff2a0206a7b33a87b6df33e6e2531af8407594"
def dump(v):
    return json.dumps(v,ensure_ascii=True,sort_keys=True)
def run(out,deck,secret,transport=send_http):
    plan=deck["cases"]
    assert len(plan)==36 and len({(c["card"],c["arm"]) for c in plan})==36 and state_hash(deck)==EXPECTED_DECK
    for c in plan:
        assert c["request"]==fixture(c["card"],c["arm"])[-2]
    journal=out/"live.jsonl"
    pending=out/"in-flight.json"
    if journal.exists() or pending.exists():
        raise ValueError("Existing attempt ledger; do not rerun or change directories")
    rows=[];stop=None
    with journal.open("x") as f:
        for i,c in enumerate(plan,1):
            card,arm=c["card"],c["arm"]
            body={"model":MODEL,"seed":42,"temperature":0,"max_tokens":500,"stream":False,
                  "enable_thinking":True,"thinking_budget":128,"response_format":{"type":"json_object"},
                  "messages":c["request"]["messages"]}
            wire=json_bytes(body)
            row={"attempt":i,"card":card,"arm":arm,"request_bytes":len(wire),
                 "request_sha256":hashlib.sha256(wire).hexdigest(),"http":None}
            pending.write_text(dump(row)+"\n")
            start=time.monotonic()
            try:
                reply=transport(URL,{"Authorization":"Bearer "+secret,"Content-Type":"application/json","Accept":"application/json"},wire,64)
            except HTTPError as e:
                row["http"]=e.code;stop="http_error"
            except (OSError,ValueError) as e:
                row["exception"]=type(e).__name__;stop="transport_failure"
            else:
                row["http"]=200
                try:
                    envelope=strict_json(reply.decode("utf-8"))
                    u=envelope.get("usage") or {}
                    p=u.get("prompt_tokens_details") or {}
                    c=u.get("completion_tokens_details") or {}
                    row["usage"]={k:v for k,v in {**{k:u.get(k) for k in ("prompt_tokens","completion_tokens","total_tokens")},
                                   "cached_tokens":p.get("cached_tokens"),"reasoning_tokens":c.get("reasoning_tokens")}.items() if type(v) is int}
                    choice,=envelope["choices"]
                    row["finish_reason"]=choice["finish_reason"]
                    if len(reply)>65536 or choice["finish_reason"]!="stop":
                        raise ValueError("incomplete or oversized")
                    answer=strict_json(choice["message"]["content"])
                    row["answer"]=answer
                    if not isinstance(answer,dict):
                        raise ValueError("not object")
                    q=score(card,arm,answer)
                    row["score"]=q
                    stop=q["stop"]
                    if stop is None and q.get("canonical_correct") and q.get("legal") is False:
                        stop="unexpected_permission_denial"
                except (ValueError,KeyError,TypeError,AttributeError,RecursionError,IndexError) as e:
                    row["exception"]=type(e).__name__;stop="protocol_failure"
            row["elapsed_ms"]=round((time.monotonic()-start)*1000)
            row["stop"]=stop
            f.write(dump(row).replace(secret,"[REDACTED]")+"\n")
            f.flush();os.fsync(f.fileno());pending.unlink()
            rows.append(row)
            if stop: break
    result={"model":MODEL,"controls":{"seed":42,"temperature":0,"thinking_budget":128,"max_tokens":500},
            "deck_hash":EXPECTED_DECK,"attempts":len(rows),"hard_cap":36,"stop":stop}
    (out/"run.json").write_text(dump(result)+"\n")
    return result

if __name__=="__main__":
    out=Path(sys.argv[1]);out.mkdir(exist_ok=True)
    deck=strict_json(Path(sys.argv[2]).read_text(encoding="ascii"))
    secret=sys.stdin.readline().strip()
    if not secret: raise ValueError("Authorized stdin credential required")
    print(dump(run(out,deck,secret)))
