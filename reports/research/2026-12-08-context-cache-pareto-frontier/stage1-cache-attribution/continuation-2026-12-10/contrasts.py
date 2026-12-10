"""Calculate descriptive Stage 1 cache contrasts from redacted analyzer output."""
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
from statistics import median
import json, sys

data=json.loads(Path(sys.argv[1]).read_text())
usable=[r for r in data['slots'] if r['outcome']=='receipt' and not r['receipt_stop_reason']]
by_case=defaultdict(dict)
by_hash=defaultdict(list)
for row in usable:
    by_case[row['type'],row['case'],row['round']][row['arm']]=row
    by_hash[row['body_sha256']].append(row)
s0s1s2=('S0','S1','S2')
def summarize(rows):
    n=len(rows)
    p=sum(r['usage']['prompt_tokens'] for r in rows)
    h=sum(r['usage']['cached_tokens'] for r in rows)
    o=sum(r['usage']['completion_tokens'] for r in rows)
    return {'n':n,'valid':sum(r['protocol_valid'] for r in rows),
            'P':p,'H':h,'O':o,'cache_share':h/p if p else None,
            'n_hit':sum(r['usage']['cached_tokens']>0 for r in rows),
            'est_CNY':str(sum((Decimal(r['public_cache_aware_CNY']) for r in rows),Decimal(0))),
            'median_latency_ms':median([r['latency_ms'] for r in rows]) if rows else None}
overall={}
for key in ('all','repeat','growth'):
    overall[key]={a:summarize([r for r in usable if r['arm']==a and (key=='all' or r['type']==key)]) for a in s0s1s2}
full_pairs={key: rows for key,rows in by_case.items() if set(rows)==set(s0s1s2)}
paired={}
for kind in ('all','repeat','growth'):
    paired[kind]={a:summarize([rows[a] for (group,case,rep),rows in full_pairs.items() if kind=='all' or group==kind]) for a in s0s1s2}
known_hash_hits=[]
for digest, sequence in by_hash.items():
    for a,b in zip(sequence,sequence[1:]):
        known_hash_hits.append({'slots':[a['slot'],b['slot']],'cross_arm':a['arm']!=b['arm'],
            'same_block':a['type']==b['type'], 'P':[a['usage']['prompt_tokens'],b['usage']['prompt_tokens']],
            'H':[a['usage']['cached_tokens'],b['usage']['cached_tokens']]})
within=[]
for entry in data['contrasts']['within_case_arm']:
    for c in entry['consecutive']:
        if c['delta_H'] is not None:
            within.append({'case':entry['case'],'arm':entry['arm'],**c})
print(json.dumps({'overall':overall,'fully_observed_matched_triples':paired,'adjacent_observed_same_body':known_hash_hits,
    'within_case_arm_comparisons':within,'raw_coverage':len(usable)},ensure_ascii=True,sort_keys=True))
