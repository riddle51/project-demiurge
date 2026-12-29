#!/bin/sh
# Run from any working directory. Standard library only, no services.
set -eu
cd "$(dirname "$0")"
python3 -B -E -s checks.py
python3 -I -B - <<'PY'
import json
from pathlib import Path
from hashlib import sha256
from collections import Counter

def read(path):
    return list(map(json.loads, Path(path).read_text().splitlines()))

old = read('../stage_a/evidence.jsonl')
new = read('evidence.jsonl')
assert old[0] == new[0]
for before, after in zip(old[1:31], new[1:31], strict=True):
    assert before.get('check') == after.get('check')
    if 'number' in before:
        assert before['number'] == after['number']
        assert before['relations'] == after['relations']
        assert before['definitions'][before['ref']] == after['definitions'][after['ref']]
        for x, y in zip(before['trials'], after['trials'], strict=True):
            assert {k:v for k,v in x.items() if k != 'facts'} == y

for row in new[1:]:
    for ref, definition in row['definitions'].items():
        assert ref == sha256(json.dumps(['A1.1', definition], sort_keys=True).encode()).hexdigest()
    assert all(event['args'][0] in row['definitions'] for event in row['log']
               if event['op'] in ('preflight','invoke'))

for label, rows in [('A1',old[1:]),('A1.1 matched',new[1:31]),('A1.1 extra',new[31:]),
                    ('A1.1 total',new[1:])]:
    ops = Counter(e['op'] for r in rows for e in r['log'])
    print(label, len(rows), 'worlds', sum(ops.values()), 'events',
          sum(r['log'][-1]['tick'] for r in rows), 'writes',
          ops['partition'], 'partitions', ops['reshape'], 'reshapes')
PY
