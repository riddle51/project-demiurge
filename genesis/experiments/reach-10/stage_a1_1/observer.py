"""State oracle frozen against independently audited A1 traces. See FREEZE.md."""
import json
from pathlib import Path
from hashlib import sha256
from collections import Counter

raw = Path(__file__).with_name('..').joinpath('stage_a/evidence.jsonl').read_bytes()
assert sha256(raw).hexdigest() == 'c730a06023060edba07b5169d0a242a6f9b59e50dbd568682e96acdeb7c835d9'
BASE = list(map(json.loads, raw.splitlines()))[1:]
REL = {2: 'follow', 4: 'space', 8: 'gate'}
GAPS = {3: 'out_of_scope', 5: 'missing', 6: 'missing', 10: 'missing'}


def balance(records, initial):
    tokens = [u for r in records.values() for u in r['units']]
    assert Counter(tokens) == Counter(initial) and len(set(tokens)) == len(tokens)
    fixed = []
    for k, r in records.items():
        loc, parent = r['loc']
        if loc == 'fixed':
            fixed.append(tuple(parent))
        if loc in ('part', 'load'):
            assert k in records[parent]['parts'].values()
        for child in r.get('parts', {}).values():
            assert records[child]['loc'][1] == k
        if loc == 'inside':
            assert records[parent]['loc'][0] in ('fixed', 'hand', 'ground')
    assert len(set(fixed)) == len(fixed)


def made(records, inputs, outputs):
    assert outputs and len(set(outputs)) == len(outputs)
    tokens = []
    for key in outputs:
        r = records[key]
        assert r['loc'][0] in ('hand', 'fixed')
        units = r['units'] + [u for child in r.get('parts', {}).values()
                              for u in records[child]['units']]
        assert units
        tokens.extend(units)
    assert Counter(tokens) == Counter(inputs)


def replay(events):
    rows, origins, wear = {}, {}, {}
    tick = 0
    for e in events:
        op, d = e['op'], e['delta']
        if op == 'seed':
            for k, r in d.items():
                for unit in r['units']:
                    assert unit not in origins
                    origins[unit] = r['source_material']
                wear[k] = r['uses']
        elif op == 'partition':
            key, tool, parts = e['args']
            old = rows[key]
            assert old['units'] == [u for k in e['result'] for u in d[k]['units']]
            assert [(d[k]['form'], len(d[k]['units'])) for k in e['result']] == list(map(tuple, parts))
            assert all(d[k]['owner'] == old['owner'] for k in e['result'])
            wear[tool] -= 1
            assert wear[tool] >= 0 and tool in d
        elif op == 'detach':
            assert all(rows[k]['owner'] == r['owner'] for k, r in d.items())
        if op not in ('seed', 'fixture.rename') and (d or op == 'walk'):
            tick += 1
        assert tick == e['tick'] == 128-e['energy'] <= 128
        if op.startswith('denied'):
            assert not d
        rows.update(d)
        for k, r in d.items():
            assert r['uses'] == wear.get(k, 0)
            assert all(origins[u] == r['source_material'] for u in r['units'])
            if r.get('parts'):
                assert 'socket' not in r
        balance(rows, list(origins))
    return rows


def projected(rows, legacy):
    # Compare every step including hand/ground, inventory membership and parent IDs.
    out = {}
    for k, r in rows.items():
        common = {f: r.get(f) for f in ('owner','units','loc','parts','read','use','label')}
        form = r['kind' if legacy else 'form']
        common['form'] = form
        if not legacy and r['units']:
            assert form in r['interfaces']
        if form == 'cover':
            common['socket'] = r.get('socket', 0)
        out[k] = common
    return out


def observe(number, relations, events):
    prior = next(r for r in BASE if r.get('number') == number and
                 set(r.get('relations', [])) == set(relations))
    events = json.loads(json.dumps(events))
    replay(events)
    seen, current, old = [], {}, {}
    pos = dict(A=[0,0], B=[0,0])
    main = iter(prior['log'])
    trials = []
    for e in events:
        op, a = e['op'], e['actor']
        if op == 'visible':
            seen.append(e['result'])
            continue
        prev = next(main)
        assert (op, a, e['tick'], e['result']) == (prev['op'], prev['actor'], prev['tick'], prev['result'])
        if op not in ('projection','invoke','preflight','partition','denied.register','denied.build'):
            assert e['args'] == prev['args']
        elif op in ('invoke','preflight','partition','denied.build','denied.register'):
            assert e['args'][-1] == prev['args'][-1]
        old.update(prev['delta'])
        current.update(e['delta'])
        assert projected(current, False) == projected(old, True)
        if op == 'walk':
            pos[a] = e['args'][0]
        assert e['positions'] == pos and e['layers'] == ['soil', 'roof']
        if op == 'fixture.rename':
            expected = prior['trials'][len(trials)]
            outputs = list(e['delta'])
            assert outputs == expected['outputs']
            tokens = [u for i in expected['inputs'] for u in current[i]['units']]
            if number == 1:
                tokens = [u for i in expected['inputs'] for u in
                          next(x['delta'][i]['units'] for x in events if i in x['delta'])]
            made(current, tokens, outputs)
            trials.append(dict(actor=a, inputs=expected['inputs'], outputs=outputs, made=True))
    assert next(main, None) is None and len(trials) == 2
    if number == 4:
        assert seen == ([True,False,True,True,False] if 'space' in relations else [True]*5)*2
    if number == 8 and 'gate' in relations:
        assert seen == [False, False]
    # All required transitions matched. Gaps are domain classifications, not measurements.
    use = GAPS.get(number, 'relation_off' if number in REL and REL[number] not in relations else 'pass')
    for trial in trials:
        trial['use'] = use
    return trials
