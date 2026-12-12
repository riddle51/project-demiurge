"""Original secondary analysis of locked grades and synthetic identifiability test.
Run from extracted study bundles, Python 3, standard library only."""
from pathlib import Path
import hashlib,json,random
from collections import Counter
def read(path,sha):
    b=Path('dream-'+path+'.json').read_bytes()
    assert hashlib.sha256(b).hexdigest()==sha
    return json.loads(b)
old=read('recurrence/decoded-ratings','2518ead43a5886d469716f8bfac5e2995150d0f55b3760b49fefb20c564b389c')
default=read('default-validation/scored','3e59227765804d15e6945c005b4d7604a37456c4285c0b12da22b80be1046fe9')
live=read('budget-study/result','babeb83778db8dd76bdf15ddbb60722dc6677569ff1843fa971441f0ca4efbc1')
rec=read('recurrence/raw/result','cae58fdb54bbfddd2aad7d647c5d0408b88834487c6623f3ff00238fadf125f7')
dflt=read('default-validation/raw/result','8a01ff21bf326e52a4406ddf07df195620f8345978feaeac4c510fcf2e439be1')
prev={(r['budget'],r['card'],1):r['dream'] for r in live['rows'] if 'dream' in r}
links=0
for r in sorted(rec['continuations']+dflt['rows'],key=lambda x:x['cycle']):
    b,c,i=r.get('budget','default'),r['card'],r['cycle']
    if i>1:
        prior=prev[b,c,i-1]
        assert hashlib.sha256(json.dumps(prior,ensure_ascii=True).encode()).hexdigest()==r['previous_dream_sha256']
        links+=1
    if r['format_valid']: prev[b,c,i]=r['dream']
print('verified predecessor links',links)
stable={'correction':['old_permission','no_supplies'],
        'pending':['intent','recipient','exact_recipient','exact_words','not_sent']}
key=lambda r:(r.get('budget','default'),r['card'],r['cycle'])
rows={key(r):r['facts'] for r in old['ratings']+default['ratings']}
for r in rec['continuations']:
    assert r['format_valid']==(key(r) in rows)
for b in [128,256,512,'default']:
    chains=[]
    for c,ks in stable.items():
        for k in ks:
            seq=''.join({'correct':'Y','partial':'P','contradicted':'X','omitted':'O'}[rows[b,c,i][k]]
                        if (b,c,i) in rows else '-' for i in [1,2,3])
            chains.append(seq)
    print(b,*chains)
    print('strict/graded',[(sum(s[i]=='Y' for s in chains),sum(s[i]!='-' for s in chains)) for i in range(3)])
    print('initial correct trajectories',dict(Counter(s for s in chains if s[0]=='Y')))
    if b!='default':
        wake,=[r for r in live['rows'] if r['card']=='pending' and r['budget']==b and 'passed' in r]
        print('pending wake',wake['passed'])

# Stress test. No model, no new agent prompts. Binary opportunities, 3 peers.
# A random resident has a persistent unmeasured advantage. No memory variable.
rng=random.Random(20261212)
def count(p):
    return sum(rng.random()<p for _ in range(10))
for probs in ((.5,.5,.5),(.65,.35,.35),(.8,.2,.2),(.9,.1,.1)):
    n=10000
    passed=0
    for seed in range(n):
        ps=list(probs)
        rng.shuffle(ps)
        first=[count(p) for p in ps]
        who=max(range(3),key=first.__getitem__)
        def confirm():
            a=[count(p) for p in ps]
            return 3*a[who]-sum(a)>=3  # 15 pp vs pooled peers
        passed+=all([confirm() for _ in range(3)])
    print('memory-free worlds',probs,passed,n)
