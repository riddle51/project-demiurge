"""Independent receipt/redaction/order audit for the Stage 1 continuation."""
from collections import defaultdict
from decimal import Decimal
import hashlib, json, sys
from pathlib import Path
import stage1 as s

old, live = map(Path, sys.argv[1:])
assert hashlib.sha256(old.read_bytes()).hexdigest()=='ec75d52d1b456ed002c86cc10f7d2de60babdfa548a968b437902e7e8c6331d2'
deck=s.load_deck()
rows=[json.loads(x) for x in live.read_text().splitlines()]
keys={'reserved','headers','receipt','stopped','complete'}
events=[r for r in rows if r.get('event') in keys]
reserved=[r for r in events if r['event']=='reserved']
reports=[r for r in events if r['event']=='receipt']
headers=[r for r in events if r['event']=='headers']
terminals=[r for r in events if r['event'] in {'stopped','complete'}]
assert len(terminals)==1 and terminals[0] is events[-1]
assert [x['slot'] for x in reserved]==list(range(2,2+len(reserved)))
assert len(reserved)<=35 and all(x['body_sha256']==deck['slots'][x['slot']-1]['body_sha256'] for x in reserved)
for records in (reports,headers):
    assert sorted({x['slot'] for x in records})==[x['slot'] for x in records]
    assert {x['slot'] for x in records}<={x['slot'] for x in reserved}
def price(r, use_cache):
    u=r['usage']
    p,h,o=(u['prompt_tokens'],u['cached_tokens'],u['completion_tokens'])
    h=h if use_cache else 0
    tier=next((row for row in s.PUBLIC_TARIFF if p<=row[0]),None)
    return None if not tier else ((p-h)*tier[1]+h*tier[2]+o*tier[3])/1_000_000
summ=defaultdict(lambda:[0,0,0,0,0])
cost=Decimal(0)
zero=Decimal(0)
safe=[]
for r in reports:
    slot=r['slot']
    assert len([x for x in headers if x['slot']==slot and x['http_status']==200])==1
    assert 'choices' not in r and 'content' not in r and 'reasoning_content' not in r
    if r.get('public_cache_aware_CNY') is not None:
        c=price(r,True); z=price(r,False)
        assert c==Decimal(r['public_cache_aware_CNY']) and z==Decimal(r['public_zero_cache_CNY'])
        cost+=c; zero+=z
    if not r['stop']:
        safe.append(slot)
        x=summ[deck['slots'][slot-1]['arm']]
        u=r['usage']
        assert r['reported_model'] in ('qwen3.7-flash',*s.OFFICIAL_SNAPSHOTS)
        assert 0<=u['cached_tokens']<=u['prompt_tokens']<=32_000 and 0<=u['completion_tokens']<=510
        x[0]+=1; x[1]+=bool(r['protocol_valid']); x[2]+=u['prompt_tokens']; x[3]+=u['cached_tokens']; x[4]+=u['completion_tokens']
unresolved=sorted({1,*[r['slot'] for r in reserved if r['slot'] not in safe]})
print(json.dumps({'terminal':terminals[0],'new_attempts':len(reserved),'new_receipts':len(reports),'new_usable':len(safe),'never_sent':35-len(reserved),'unresolved_or_safety_stopped':unresolved,'new_cache_aware_public_CNY':str(cost),'new_zero_cache_CNY':str(zero),'historical_plus_new_known_CNY':str(cost+Decimal('0.04982608')),'per_arm_counts_protocol_input_cached_output':summ},sort_keys=True))
