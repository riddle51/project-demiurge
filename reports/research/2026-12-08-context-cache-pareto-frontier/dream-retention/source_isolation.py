"""Offline only. Natural archive screen plus synthetic Kernel ambiguity witnesses."""
from pathlib import Path
from collections import Counter,defaultdict
from unittest.mock import patch
import socket
import panel_once as q
import discovery_pilot as d,json
from discovery_pilot import need,c
class F(d.Fixture):
 def decide_packet(self,b):
  i=len(self.seen);self.log(b,"decide")
  a=dict(kind='move',position=self.path[i]) if i<len(self.path) else dict(kind='wait')
  return d.safe_packet(d.reply_for('S0',a,'fixture'))
 def compact_packet(self,b):
  self.x=json.loads(json.loads(b)['messages'][1]['content'])['epoch_messages']
  self.body=b
  return super().compact_packet(b)
def trial(start,target,seed):
 s=d.scene()
 s['residents'][0]['position']=start
 f=F('wait',set());f.path=[target,start]
 t,_=d.run_experiment(s,seed,36,resident_provider=f,stop_when=lambda r,x:any(z['operation']=='compact' for z in r.journal.entries))
 d.replay(t)
 f.trace=t
 return f

ROOT=c.ROOT.parent
BASE=ROOT/"demiurge-natural-live/online/public/data"
def rows(path):
 return [json.loads(line) for line in path.read_bytes().splitlines()]
def seq(x):
 ev=x["input"]["own_settled_events"]
 return [ev[str(i+1)] for i in range(len(ev))]
def fields(tail):
 # Never carry the early state into any view.
 obs=[e["data"].get("changes",e["data"]) for e in tail if e["kind"] in ("observation","observation_delta")]
 inv=[a["inventory"] for a in obs if "inventory" in a]
 pos=[a["self"]["position"] for a in obs if "self" in a]
 last=[e for e in tail if e["kind"] in ("action","feedback")][-2:]
 return [tail,inv,pos,last]
def moves(s):
 return [e["data"]["result"]["position"] for e in s if e["kind"]=="feedback" and
         e["data"]["action"]=="move" and e["data"]["result"]["ok"]]
def failures(s):
 return [(e["data"]["action"],e["data"]["result"]["reason"]) for e in s if e["kind"]=="feedback"
         and not e["data"]["result"]["ok"] and "reason" in e["data"]["result"]]
def checked(x,t):
 s=seq(x)
 events=[e for frame in t["frames"] if frame["tick"]<x["tick"] for e in frame["events"]
         if e.get("resident")==x["actor"]]
 actions=[dict(action=e["action"]["kind"],result=e["result"]) for e in events if e["kind"]=="action"]
 obs=[e["observation"] for e in events if e["kind"]=="perceived"]
 reconstructed=[]
 for e in s:
  if e["kind"]=="observation":reconstructed.append(e["data"])
  if e["kind"]=="observation_delta":
   v=e["data"]
   need(reconstructed[-1]["tick"]==v["base_tick"],"base")
   reconstructed.append(dict(reconstructed[-1],**v["changes"],tick=v["tick"]))
 need(reconstructed==obs and actions==[r["data"] for r in s if r["kind"]=="feedback"],"trace")
 need(x["input"]["previous_dream"]=="" and len(obs)>=12 and
      [e["kind"] for e in s[:27]]==["observation","action","feedback"]+
      ["observation_delta","action","feedback"]*8,"cut")
 ok=[i for i,a in enumerate(actions[:9]) if a["result"]["ok"]]
 m=next((i for i in ok if actions[i]["action"]=="move"),None)
 g=next((i for i in ok if actions[i]["action"]=="gather"),None)
 pair=None if m is None else [obs[m]["self"]["position"],actions[m]["result"]["position"]]
 if pair:need(obs[m+1]["self"]["position"]==pair[1],"movement")
 order=None if m is None or g is None else m<g
 fail=next(iter(failures(s[:27])),None)
 return [pair,order,fail],len(obs),len(actions)
def archive_screen():
 files=sorted(BASE.glob("*/*/requests.jsonl"))
 hybrid=sorted((ROOT/"demiurge-hybrid-live/online/public/data").glob("*/*/requests.jsonl"))
 temporal=sorted((ROOT/"demiurge-temporal-live/package/online").glob("*/*/requests.jsonl"))
 need((len(files),len(hybrid),len(temporal))==(15,4,6),"inventory drift")
 def dreams(f):return [v for v in rows(f) if v["role"]=="dream"]
 need(not any(dreams(f) for f in hybrid),"hybrid")
 short=[len(seq(x)) for f in temporal for x in dreams(f)]
 need(len(short)==132 and max(short)<27,"short")
 sources=[(f,x) for f in files for x in dreams(f)]
 need(len(sources)==15,"natural")
 old={c.h(seq(x)) for f,x in sources if f.parent.name.startswith("P2")}
 need(len(old)==6 and old=={c.h(q.p.load(*case)) for case in q.p.NAMES}|{c.h(c.inputs())},"old")
 past,_=d.archive()
 counts=Counter()
 groups=[[defaultdict(set) for _ in range(4)] for _ in range(3)]
 anchors=[]
 for f,x in sources:
  s=seq(x)
  if c.h(s) in old:continue
  need(f.parent.name in ("P0-7","P1-7") and x["http"]=="200","provenance")
  t=json.loads(f.with_name("trace.json").read_bytes())
  labels,no,na=checked(x,t)
  counts.update(dict(new=1,observations=no,feedback=na))
  need(s[27]["kind"]=="observation_delta" and s[27]["data"]["base_tick"]==s[24]["data"]["tick"],"dependency")
  counts["external_base"]+=1
  anchors.append([c.h(s),c.h(s[:27]),c.h([e for e in s[:27] if e["kind"]!="observation_delta" and e["kind"]!="observation"])])
  tail,inv,pos,last=fields(s[27:])
  for j,label in enumerate(labels):
   if label is None:continue
   counts["coverage"+str(j)]+=1
   for g,v in zip(groups[j],[tail,inv,pos,last]):g[c.h(v)].add(c.h(label))
  pair,order,fail=labels
  if pair:
   counts["dest_first_position"]+=int(pos[0]==pair[1])
   counts["dest_any_position"]+=int(pair[1] in pos)
   counts["dest_latest_move"]+=int(pair[1] in moves(last))
   counts["order_inventory_guess"]+=int(order==(not any(i["type"]!="food" for i in inv[0]))) if inv else 0
   counts["inventory_available"]+=int(bool(inv))
   counts["order_gather_first_constant"]+=int(not order)
  if fail:
   counts["failure_repeat"]+=int(fail in failures(tail))
   counts["failure_last"]+=int(fail in failures(last))
  for sub in (s,s[:27],s[27:]):
   body=d.API.dream_body(dict(dream="",messages=sub),1024,c.ta.DREAM_INSTRUCTION)
   d.screen(body,"compact",past)
   counts["fresh_fixed_wires"]+=1
 need(len(anchors)==6,"count")
 return dict(checked=dict(counts),distinct=[len(set(z)) for z in zip(*anchors)],
             distinct_views=[[len(g) for g in r] for r in groups],
             conflicts=[[sum(len(a)>1 for a in g.values()) for g in r] for r in groups],
             source_digest=c.h([[c.digest(f.read_bytes()),c.digest(f.with_name("trace.json").read_bytes()) if dreams(f) else None] for f in files]),
             excluded_short=len(short),max_short=max(short),hybrid_worlds=len(hybrid),old_rows=len(sources)-len(anchors))
def intercept(start,seed,fixture):
 # Isolated negative control. The first compact never reaches a sender.
 class Boundary(F):
  def compact_packet(self,body):
   need(not hasattr(self,"before"),"second attempt")
   self.before=body
   raise RuntimeError("offline boundary")
 s=d.scene()
 s["residents"][0]["position"]=start
 f=Boundary("wait",set())
 f.path=fixture.path
 t,_=d.run_experiment(s,seed,36,resident_provider=f,stop_when=d.stop)
 need(f.before==fixture.body and t["calls"][-1]["operation"]=="compact" and
      "error" in t["calls"][-1] and len(t["calls"])==len(f.seen)+1 and
      len(f.seen)<=24 and all(op=="decide" for op,v in f.seen),"stop")
 return len(f.seen)
def witness():
 used,_=d.archive()
 result=[]
 for start,delta,seed in [([0,0],1,202612132),([11,11],-1,202612133)]:
  fixtures=[trial(start,target,seed) for target in ([start[0]+delta,start[1]],[start[0],start[1]+delta])]
  a,b=fixtures
  need(a.x!=b.x and moves(a.x[:27])[0]!=moves(b.x[:27])[0],"distinct")
  need(a.trace["scenario"]==b.trace["scenario"] and a.trace["seed"]==b.trace["seed"],"world")
  need(all(c.wire(x)==c.wire(y) for x,y in zip(fields(a.x[27:]),fields(b.x[27:]))),"full suffix")
  before=[intercept(start,seed,f) for f in fixtures]
  need(before[0]==before[1],"count")
  for f in fixtures:
   need(f.x[5]["data"]["result"]["position"]==start and len(f.x)>=34 and
        f.x[27]["kind"]=="observation" and
        f.body==d.API.dream_body(dict(dream="",messages=f.x),1024,c.ta.DREAM_INSTRUCTION),"exact")
   need(not (set(v for op,v in f.seen if op=="decide") & used),"wake collision")
   for part in (f.x,f.x[:27]):
    d.screen(d.API.dream_body(dict(dream="",messages=part),1024,c.ta.DREAM_INSTRUCTION),"compact",used)
  # One empty-prior control per distinct suffix, never duplicate it.
  empty=d.API.dream_body(dict(dream="",messages=a.x[27:]),1024,c.ta.DREAM_INSTRUCTION)
  gate=d.screen(empty,"compact",used)
  stress=d.API.dream_body(dict(dream=chr(92)*511,messages=a.x[27:]),1024,c.ta.DREAM_INSTRUCTION)
  sg=d.screen(stress,"compact",set(used))
  used.update(v for f in fixtures for op,v in f.seen if op=="decide")
  result.append(dict(rows=len(a.x),wake_until_boundary=before[0],suffix=len(a.x)-27,empty_bytes=gate["bytes"],
                     stress_bytes=sg["bytes"],equal_views=4))
 return result
if __name__=="__main__":
 with patch("socket.socket.connect",side_effect=AssertionError),patch("socket.create_connection",side_effect=AssertionError):
  need(q.status()==dict(state="uninitialized"),"original state changed")
  audit=archive_screen()
  need(audit["source_digest"]=="a003c855bc2605518e5fff6f1e8178dae13487e416a86d85336be0b6291ec042","source drift")
  print(c.wire(dict(archive=audit,synthetic=witness(),calls=0)))

