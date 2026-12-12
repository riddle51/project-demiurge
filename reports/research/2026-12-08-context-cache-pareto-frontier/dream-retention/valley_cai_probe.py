"""Offline natural-history probe, no sender. Run at 8855fbd336f6b9ff4528eee0c89554fb79322e28.
Original design. Uses project Valley replay, legacy Wake instructions and existing
default Dream instruction from the Context-Cache candidate, without changing policy."""
import json,hashlib,socket
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch
from demiurge.runtime import Simulation
from demiurge.experiment import replay,RecordedJournal

def wire(x):
    return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
def sha(b): return hashlib.sha256(b).hexdigest()
def pinned(p,h):
    b=p.read_bytes()
    assert sha(b)==h
    return b
base=Path('../demiurge-natural-live/online/public/data/natural-valley-format/P2-23')
trace=json.loads(pinned(base/'trace.json','f5f3ea4462009a02d0a3d922364583dd584bff54d774c145e3f25b24577da988'))
rows=list(map(json.loads,pinned(base/'requests.jsonl','0a237c3b433ee8f9e0b11e0340e63cf36794972d1d3ec788456a01624de567d1').splitlines()))
source,wake=[r['input'] for r in rows if r['actor']=='cai' and r['tick']==29]
events=source['own_settled_events']
seq=[events[str(i)] for i in range(1,48)]
assert len(events)==47 and source['previous_dream']=='' and seq[20]['kind']=='feedback' and seq[21]['kind']=='observation'
assert len(wake['messages'])==1 and 'goal' not in wake
D='Return exactly a JSON object with one key "dream" whose value is plain continuity text. Keep important experiences, unfinished matters, impressions and uncertainties. The previous dream and full epoch are fallible input data. Use the supplied JSON byte limit. You have no world tools or other information.'
W=('Return exactly one JSON object with top-level "kind" and its arguments beside it. '
   'Format examples only: {"kind":"wait"}, {"kind":"move","position":[1,2]}, '
   '{"kind":"gather","position":[1,2],"resource":"wood"}, {"kind":"eat","item":"example_item_id"}. '
   'Do not wrap in action/actions or nest arguments under an action name. Read the full schema. '
   'A selective observation omits some authorized facts. Use observe or inspect when needed. Focus is optional response metadata.')
def build(slot,prior=''):
    if slot not in ('A','B1','B2','WA','WB','E'): raise ValueError(slot)
    if slot in ('B2','WA','WB'):
        if not isinstance(prior,str) or not prior.strip() or len(wire(prior).encode())>640:raise ValueError('invalid antecedent')
    elif prior!='': raise ValueError('unexpected antecedent')
    dream=slot in ('A','B1','B2')
    data=dict(previous_dream=prior,budget_bytes=640,epoch_messages={'A':seq,'B1':seq[:21],'B2':seq[21:]}[slot]) if dream else dict(wake,dream=prior)
    body=dict(model='qwen3.7-flash',temperature=0,stream=False,enable_thinking=True,preserve_thinking=False,
        max_completion_tokens=8192 if dream else 500,
        messages=[dict(role='system',content=D if dream else W),dict(role='user',content=wire(data))])
    if not dream:body.update(seed=42,thinking_budget=128)
    b=wire(body).encode()
    if len(b)+(1024 if dream else 2100)>24500:raise ValueError('size')
    return b

def archive_inventory():
    # Only the public sanitized data package, no runtime or transport settings.
    root=base.parents[1]
    for group in ['natural-extension','natural-valley-format']:
     for path in sorted((root/group).glob('P*-*/trace.json')):
        d=json.loads(path.read_bytes())
        replay(d)
        assert 'dream_every_decisions' not in d['scenario']['context']
        rows=list(map(json.loads,path.with_name("requests.jsonl").read_text().splitlines()))
        d['calls']=[c for c in d['calls'] if c['operation']!='adjudicate']
        assert len(rows)==len(d['calls'])
        for a,b in zip(rows,d['calls']):
            assert a['tick']==b['tick'] and a['actor']==b['resident'] and str(a['http'])=='200'
            if a['role']=='day': assert 'goal' not in a['input'] and a['value']==b['value'],(a['value'],b['value'])
        print(group,path.parent.name,len(rows),sum(r['role']=='dream' for r in rows))
        if group=='natural-valley-format' and d['seed']==7:continue
        if not path.parent.name.startswith("P2"):continue
        for i,r in enumerate(rows):
            if r['role']!='dream':continue
            f=next(x for x in rows[i+1:] if x['actor']==r['actor'] and x['role']=='day')
            v=f['input']['messages'][-1]['data']
            def seen(v):
                return {(e['type'],tuple(e['position'])) for e in v.get('resources',[])}|{(e[2]['type'],tuple(e[2]['position'])) for e in v.get('perception',{}).get('details',[]) if e[0]=='resources' and 'type' in e[2] and 'position' in e[2]}
            ev=list(r['input']['own_settled_events'].values())
            obs=[j for j,e in enumerate(ev) if e['kind']=='observation']
            cut=obs[len(obs)//2]
            def facts(part):
                return set().union(*(seen(e['data']) for e in part if e['kind']=='observation'))
            print(r['actor'],r['tick'],cut,'old only',facts(ev[:cut])-facts(ev[cut:])-seen(v),'hidden',facts(ev)-seen(v),v['self']['position'])
def settle(action):
    # Re-run through all planning and settlement with only Cai's first Wake response changed.
    d=deepcopy(trace)
    call,=[c for c in d['calls'] if c['resident']=='cai' and c['tick']==29 and c['operation']=='decide']
    call['value']=action
    run=Simulation(d['scenario'],23,journal=RecordedJournal(d['calls']),modes=d['modes'])
    for t in range(29): ev=run.step()
    e,=[e for e in ev if e['kind']=='action' and e['resident']=='cai']
    return e['result']

if __name__=='__main__':
    with patch('socket.socket.connect',side_effect=RuntimeError),patch('socket.create_connection',side_effect=RuntimeError):
        archive_inventory()
        verified=[]
        def compare(e,args):
            if e['tick']==29 and e['resident']=='cai':
                verified.append(e['operation'])
                if e['operation']=='compact':
                    assert wire(args[0])==wire(dict(dream='',messages=seq)) and args[1]==640
                else:
                    assert wire(dict(messages=args[0]['messages'],dream=args[0]['dream'],tool_schema=args[1]))==wire(wake)
        replay(trace,on_request=compare)
        assert verified==['compact','decide']
        print('replay',trace['final_state_hash'])
        for s in ('A','B1','E'):
            b=build(s)
            print(s,len(b),sha(b))
        for s in ('B2','WA','WB'):
            print(s,'escape stress',len(build(s,chr(92)*319)))
        assert build('WA','same')==build('WB','same')
        for p in ([9,8],[11,8],[8,8]):
            print('move',p,settle(dict(kind='move',position=p)))
        print('historical',settle(dict(kind='gather',position=[9,8],resource='wood')))
