"""Genesis single-run native calling harness. See FLASH.md for scope and provenance."""
import argparse
from datetime import datetime, timezone
import time
import http.client
import json
import os
from pathlib import Path
import subprocess
import urllib.request as url
import urllib.error
from decimal import Decimal as D

MODEL = "qwen3.7-flash"
ENDPOINT = "https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions"
KNOWN, HISTORICAL, FLIGHT = map(D, ("0.22342780","3.6582912","1.8291456"))
LIMITS = {"write":2048,"read":2048,"dream":8192,"wake":2048}
# Upper bound per ordinary request at the 32k tariff. The separate flight
# reserve covers an unexpected tier or a missing response; stop on either.
CAP = sum((32000*D(".20")+n*D(".80"))/1000000 for n in LIMITS.values())
def require(ok, reason):
    if not ok:
        raise ValueError(reason)

def wire(x):
    return json.dumps(x,ensure_ascii=False,allow_nan=False,separators=(",",":"))

def strict(s):
    def pairs(items):
        d=dict(items)
        require(len(d)==len(items),"duplicate key")
        return d
    def bad(_):
        raise ValueError("nonfinite")
    return json.loads(s,object_pairs_hook=pairs,parse_constant=bad)

def kernel(q,g2=False):
    # No credentials in the interpreter's process environment.
    p=subprocess.run(["node",str(Path(__file__).with_name("settle.cjs")), "g2" if g2 else "g1"],
                     env={"PATH":os.environ["PATH"]},input=wire(q),capture_output=True,
                     text=True,check=True,timeout=15)
    return strict(p.stdout)

def tool(name,fields,description):
    return {"type":"function","function":{"name":name,"description":description,
            "parameters":{"type":"object","properties":{k:{"type":v} for k,v in fields.items()},
                          "required":list(fields),"additionalProperties":False}}}

INSTALL=tool("install",{"id":"string","source":"string"},"Install one LOGOS program on your own body and observe four ticks.")
REPORT=tool("report",{"id":"string","steps":"integer","energy":"integer"},"Report successful moves since installation and remaining energy.")
SLEEP=tool("sleep",{},"Sleep if you choose to compact your conversation before reporting.")
TASK="""Move one step east on each of the first two ticks if east is clear, otherwise do not attempt that move. Then remain still for two ticks.
Call install once. Source must be a complete JavaScript generator function* main() { ... } without Markdown.
LOGOS accepts top-level let, integers, booleans, assignment, if/else and while with braces, yield; and return;. Use semicolons. No calls, ++ or +=.
Read self.x, self.z, self.energy, self.blocked, sense.east. Write self.dx = 1 to request one east step. yield; commits and resets displacement. A finished body stays still. No other output."""
G2_TASK="""Move one step east on each of the first three ticks if east is clear. Never attempt a blocked move. Remain still on tick four.
Call install once. Source must be a complete JavaScript generator function* main() { ... } without Markdown.
LOGOS accepts top-level let, integers, booleans, assignment, standalone local postfix increment, if/else and while with braces, yield; and return;. Use semicolons. No calls or compound assignments.
Read self.x, self.z, self.energy, self.blocked, sense.east. Write self.dx = 1 to request one east step. yield; commits and resets displacement. A finished body stays still. No other output."""
FOLLOW="Use the returned observation to report your successful move count and remaining energy. You may sleep first."
DREAM="Compact the conversation into one JSON object with only a nonempty string field dream. The encoded string may occupy at most 1024 UTF-8 bytes."
def request(phase,messages):
    d=dict(model=MODEL,messages=messages,stream=False,temperature=0,seed=42,
           max_completion_tokens=LIMITS[phase],enable_thinking=True,preserve_thinking=False)
    if phase!="dream":
        d.update(thinking_budget=256 if phase=="write" else 128,tool_choice="auto",
                 parallel_tool_calls=False,tools={"write":[INSTALL],"read":[REPORT,SLEEP],"wake":[REPORT]}[phase])
    return d

def usage(reply):
    m=reply["model"]
    require(m in (MODEL,MODEL+"-2026-07-15"),"unexpected model")
    u=reply["usage"]
    p,h,o,r,t=(u["prompt_tokens"],u["prompt_tokens_details"]["cached_tokens"],u["completion_tokens"],
               u["completion_tokens_details"]["reasoning_tokens"],u["total_tokens"])
    require(all(type(v) is int and v>=0 for v in [p,h,o,r,t]) and h<=p and r<=o and p+o==t,"usage")
    for k,n in [("reasoning_tokens",r),("prompt_cache_hit_tokens",h),("prompt_cache_miss_tokens",p-h)]:
        require(u.get(k,n)==n,"usage disagreement")
    rates=(20,4,80) if p<=32000 else (60,12,240) if p<=256000 else (120,24,480)
    cost=D((p-h)*rates[0]+h*rates[1]+o*rates[2])/100000000
    return dict(model=m,P=p,H=h,O=o,R=r,T=t,CNY=str(cost))

def parse(reply,phase):
    c,=reply["choices"]
    msg=c["message"]
    require(msg["role"]=="assistant","role")
    if phase=="dream":
        require(c["finish_reason"]=="stop" and not msg.get("tool_calls"),"dream format")
        d=strict(msg["content"])
        require(type(d) is dict and set(d)=={"dream"} and type(d["dream"]) is str and
                d["dream"].strip() and len(wire(d["dream"]).encode())<=1024,"dream size")
        return d["dream"]
    require(c["finish_reason"] in ("stop","tool_calls") and
            (msg.get("content") is None or type(msg.get("content")) is str and not msg["content"].strip()),"mixed or truncated")
    call,=msg["tool_calls"]
    require(call["type"]=="function" and type(call["id"]) is str and 0<len(call["id"])<=256,"call")
    f=call["function"]
    name=f["name"]
    spec=next(x["function"]["parameters"]["properties"] for x in
              {"write":[INSTALL],"read":[REPORT,SLEEP],"wake":[REPORT]}[phase] if x["function"]["name"]==name)
    args=strict(f["arguments"])
    require(type(args) is dict and set(args)==set(spec) and
            all(type(args[k]) is (str if v["type"]=="string" else int) for k,v in spec.items()),"arguments")
    safe={"id":call["id"],"type":"function","function":{"name":name,"arguments":f["arguments"]}}
    return name,args,{"role":"assistant","content":None,"tool_calls":[safe]}

class NoRedirect(url.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def transport(body,stage):
    class Connection(http.client.HTTPSConnection):
        def connect(self):
            stage["transport"]="connecting"
            super().connect()
            stage["transport"]="tls_ready"
        def send(self,data):
            if self.sock is None:
                self.connect()
            if stage["transport"]=="tls_ready":
                stage["transport"]="possibly_sent"
            return super().send(data)
    class HTTPS(url.HTTPSHandler):
        def https_open(self,req):
            return self.do_open(Connection,req)
    require(url.getproxies().get("https") and not url.proxy_bypass("maas.qianwenaiapi.com"),"proxy required")
    key=os.environ["DASHSCOPE_API_KEY"].strip()
    require(key and not any(c.isspace() for c in key),"credential")
    opener=url.build_opener(NoRedirect(),HTTPS())
    req=url.Request(ENDPOINT,data=body,headers={"Content-Type":"application/json","Authorization":"Bearer "+key})
    try:
        with opener.open(req,timeout=100) as r:
            stage.update(http=r.status,transport="response")
            require(r.status==200,"non-200")
            raw=r.read(1000000)
            require(key.encode() not in raw,"unexpected credential reflection")
            return strict(raw)
    except urllib.error.HTTPError as e:
        stage.update(http=e.code,transport="response")
        raise
    except urllib.error.URLError as e:
        if stage.get("transport")=="connecting" and "Tunnel connection failed: 403" in str(e.reason):
            stage.update(transport="proxy_connect_403_before_origin")
        raise

def trial(send,emit,*,g2=False):
    spent=D(0)
    selected=None
    saved=None
    def ask(phase,messages):
        nonlocal spent,selected
        body=wire(request(phase,messages)).encode()
        require(len(body)<=24000 and CAP<5 and KNOWN+HISTORICAL+FLIGHT+CAP<10,"budget")
        row={"phase":phase,"bytes":len(body),"protocol":None,"transport":"reserved"}
        emit(dict(row))
        try:
            reply=send(body,row)
            bill=usage(reply)
            row.update(bill)
            spent+=D(bill["CNY"])
            require(selected in (None,bill["model"]) and bill["P"]<=32000 and bill["O"]<=LIMITS[phase]
                    and spent<=CAP,"receipt gate")
            selected=bill["model"]
            row["protocol"]=False
            row["finish"]=reply["choices"][0]["finish_reason"]
            result=parse(reply,phase)
            row["protocol"]=True
            return result
        finally:
            emit(dict(row))
    try:
        view=kernel({"op":"observe"})
        history=[{"role":"user","content":(G2_TASK if g2 else TASK)+"\n"+wire(view)}]
        _,args,assistant=ask("write",history)
        score=kernel(dict(args,format="generator"),g2)
        emit({"authoring":{k:v for k,v in score.items() if k not in ("actual","control")},
              "source":args["source"] if len(args["source"])<=2200 else None})
        require(score.get("compiled"),"invalid proposal")
        actual=score["actual"]
        saved=actual["file"]
        emit({"actual":actual["trace"],"control":score["control"]["trace"],"fingerprint":saved["state"],"control_fingerprint":score["control"]["file"]["state"]})
        history.extend([assistant,{"role":"tool","tool_call_id":assistant["tool_calls"][0]["id"],
                                  "content":wire(actual["view"])},{"role":"user","content":FOLLOW}])
        name,report,call=ask("read",history)
        if name=="sleep":
            history.extend([call,{"role":"tool","tool_call_id":call["tool_calls"][0]["id"],"content":"sleep"}])
            memory=ask("dream",[{"role":"system","content":DREAM},{"role":"user","content":wire(history)}])
            emit({"compact":memory,"bytes":len(wire(memory).encode())})
            history=[{"role":"user","content":wire({"memory":memory,"observation":actual["view"]})+"\nReport successful moves and remaining energy."}]
            _,report,_=ask("wake",history)
        emit({"report":report,"reference":report["id"]==view["id"],
              "understood":report==dict(id=view["id"],steps=actual["moves"],energy=actual["view"]["self.energy"])})
    except Exception as e:
        emit({"stopped":type(e).__name__})
    finally:
        emit({"confirmed_CNY":str(spent),"known_total_CNY":str(KNOWN+spent),"historical_reserve_CNY":str(HISTORICAL)})
    return saved

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--live",action="store_true")
    p.add_argument("--g2",action="store_true",help="one new paired trial; G1 is closed")
    p.add_argument("--output",type=Path,default=Path("genesis-g2-01"))
    a=p.parse_args()
    if not a.live:
        print(wire({"study":"G2","initial":kernel({"op":"observe"},True),"max_requests":4,
                    "cap_CNY":str(CAP),"prior_CNY":str(KNOWN),"risk_covered_CNY":str(KNOWN+HISTORICAL+FLIGHT+CAP)}))
        return
    require(a.g2,"G1 closed. Use the approved G2 entry point only.")
    a.output.mkdir(mode=0o700)
    start=time.monotonic()
    failed=False
    with (a.output/"journal.jsonl").open("x") as journal:
        def emit(row):
            nonlocal failed
            failed |= "stopped" in row
            journal.write(wire({**row,"utc":datetime.now(timezone.utc).isoformat(),
                "elapsed_ms":round((time.monotonic()-start)*1000)})+"\n")
            journal.flush()
            os.fsync(journal.fileno())
        emit(dict(study="G2",route="maas.qianwenaiapi.com",proxy_selected=bool(url.getproxies().get("https")),
                  bypass=url.proxy_bypass("maas.qianwenaiapi.com")))
        saved=trial(transport,emit,g2=True)
        if saved:
            (a.output/"world.json").write_text(wire(saved),encoding="utf-8")

    if failed:
        raise SystemExit("Run stopped. Inspect journal before considering any further action.")

if __name__=="__main__":
    main()
