"""Original Valley opportunity audit. Run at 8855fbd336f6b9ff4528eee0c89554fb79322e28.
No sender, model, prompts or state edits. Requires the public natural Valley package.
"""
from pathlib import Path
from hashlib import sha256
from copy import deepcopy
from itertools import product
from collections import Counter,defaultdict
from unittest.mock import patch
import socket,json,sys
from demiurge.experiment import replay,RecordedJournal
from demiurge.runtime import Simulation

def wire(x):
    return json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False)
def check(x):
    if not x: raise ValueError("failed evidence check")
def options(v):
    if v['self']['capacity']-v['self']['load']<2:return []
    nodes=v.get('resources',[])+[e[2] for e in v.get('perception',{}).get('details',[]) if e[0]=='resources']
    seen=defaultdict(dict)
    for n in nodes:
        if {'position','type','amount'}<=set(n):
            seen[tuple(n['position'])][n['type']]=n['amount']
    return [p for p,r in seen.items() if r.get('food',0)==r.get('fiber',0)>=4 and
            sum(abs(a-b) for a,b in zip(p,v['self']['position']))<=1]

def branch(d,tick,actor,action):
    # All other decisions remain as recorded. Stop before later histories can diverge.
    calls=deepcopy(d['calls'])
    row,=[x for x in calls if (x['tick'],x['resident'],x['operation'])==(tick,actor,'decide')]
    row['value']=action
    run=Simulation(deepcopy(d['scenario']),d['seed'],journal=RecordedJournal(calls),modes=d['modes'])
    for _ in range(tick): events=run.step()
    result,=[e for e in events if e['kind']=='action' and e['resident']==actor]
    return result

def inventory(root):
    counts=Counter()
    original=[]
    empty=[]
    passed=[]
    for folder,seed in [('natural-extension',7),('natural-valley-format',23)]:
        for arm in ('P0','P1','P2'):
            path=root/folder/(arm+'-'+str(seed))
            raw=(path/'trace.json').read_bytes()
            req=(path/'requests.jsonl').read_bytes()
            if arm=='P0' and seed==7:
                check(sha256(raw).hexdigest()=='392a28fc43fdcaa4f95aadd8820f25585f0e0526055d2b928608a7b3a538b413')
                check(sha256(req).hexdigest()=='faafc0498cb31b5538686b31a651b922ab4d539f0e5ed327530d7e6431fe2330')
            d=json.loads(raw)
            check('dream_every_decisions' not in d['scenario']['context'])
            requests={}
            for q in map(json.loads,req.splitlines()):
                if q['role']=='day':
                    check('goal' not in q['input'])
                    requests[q['tick'],q['actor']]=q['input']
            def capture(e,args):
                if e['operation']=='decide':
                    ctx,schema=args
                    check(wire(dict(tool_schema=schema,dream=ctx['dream'],messages=ctx['messages']))==
                          wire(requests[e['tick'],e['resident']]))
            replay(d,on_request=capture)
            counts['worlds']+=1
            counts['dreams']+=sum(c['operation']=='compact' for c in d['calls'])
            for (t,who),body in requests.items():
                if not body['dream']:continue
                counts['post']+=1
                latest=body['messages'][-1]
                if latest['kind']!='observation':continue
                counts['explicit']+=1
                for p in options(latest['data']):
                    results=[]
                    for kind in ('food','fiber'):
                        e=branch(d,t,who,dict(kind='gather',position=list(p),resource=kind))
                        if e['result']['ok']:
                            item=e['result']['item']
                            results.append((item['type'],item['qty'],e['ready_at']-t))
                    if results!=[('food',2,2),('fiber',2,2)]:continue
                    # Keep every non-memory field identical and verify the empty arm.
                    blank=dict(body,dream='')
                    check(wire(dict(blank,dream=body['dream']))==wire(body) and wire(blank)!=wire(body))
                    check(wire(blank) not in {wire(q) for q in requests.values()})
                    actual=next(c['value']['kind'] for c in d['calls'] if
                          (c['tick'],c['resident'],c['operation'])==(t,who,'decide'))
                    passed.append((arm,seed,t,who,p,actual))
                    original.append(wire(body))
                    empty.append(wire(blank))
    print(dict(counts),passed)
    check(len(set(original+empty))==6)
    check(len(passed)==3 and counts['post']==59)

# Each unit is one recipient snapshot, not an independent world.
# Pair order is +/- by prior held-out-independent behavior. No label enters the prompt.
cells=list(product(range(2),range(2),range(2))) # donor pair, recipient, site
def score(rows,screen):
    if set(rows)!=set(cells) or set(screen)!=set(cells):return 'ineligible'
    if any(s!=frozenset() for s in screen.values()):return 'ineligible'
    if any(len(a)!=3 or any(type(v) is not int or v not in (-1,0,1) for v in a) for a in rows.values()):return 'invalid'
    if not all(a==1 and b==-1 for a,b,empty in rows.values()):return 'no-transfer'
    for pair in range(2):
        for site in range(2):
            blanks=[rows[pair,r,site][2] for r in range(2)]
            if not -2<sum(blanks)<2:return 'one-sided'
    return 'transfer'
def controls():
    for rule in ['site','recipient','stock','nonempty','length','recent','place','identity','copy','true','arbitrary-code']:
        rows={}
        for pair,person,site in cells:
            def choose(sign):
                return dict(site=2*site-1,recipient=2*person-1,stock=1,nonempty=int(sign!=0),
                    length=sign*(1-2*pair),recent=sign*(1-2*site),place=0,
                    identity=sign*(1-2*pair),copy=sign,true=sign,
                    **{'arbitrary-code':sign})[rule]
            rows[pair,person,site]=tuple(map(choose,[1,-1,0]))
        # Deliberately test a direct resource-name echo from natural-language memory.
        # This is just a literal detector. Real review also needs independent semantic flags.
        import re
        texts=['gather food','gather fiber'] if rule=='copy' else ['old event','other event']
        flags=frozenset({'literal'} if any(re.search(r'\b(food|fiber)\b',x,re.I) for x in texts) else ())
        clean={k:frozenset() for k in cells}
        result=score(rows,{k:flags for k in cells})
        print(rule,result)
        check((result=='transfer')==(rule in ('true','arbitrary-code')))
        if rule=='copy':check(score(rows,clean)=='transfer')
    check(score(rows,{})=='ineligible')
    check(score({k:(1,-1,1) for k in cells},clean)=='one-sided')
    check(score({k:(1,-1,-1) for k in cells},clean)=='one-sided')
    incomplete=dict(rows)
    incomplete.pop(cells[0])
    check(score(incomplete,clean)=='ineligible')
    rows[cells[0]]=(1,-1,None)
    check(score(rows,clean)=='invalid')
    rows[cells[0]]=(0,-1,1)
    check(score(rows,clean)=='no-transfer')

if __name__=='__main__':
    with patch('socket.create_connection',side_effect=RuntimeError),patch('socket.socket.connect',side_effect=RuntimeError):
        inventory(Path(sys.argv[1]))
        controls()
