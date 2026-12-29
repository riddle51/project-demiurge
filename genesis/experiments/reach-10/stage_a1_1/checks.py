"""A1 safety and composition interventions. See FREEZE.md."""
import json
from pathlib import Path
from dataclasses import replace
from world import Plan, World, Denied
from targets import TARGETS
from run import ALL, HERE, NEXT, SIDE, cases, evidence, manufacture, refused, supplies


def declarations():
    w = World('D', ALL)
    p, q, wall = TARGETS[0], TARGETS[1], TARGETS[3]
    grain = supplies(w, 'A', p)
    edge = w.seed('A', 'edge', uses=1)
    other = w.seed('B', 'edge', uses=1)
    ids = supplies(w, 'A', wall)
    missing = 'no_such_item'
    for plan, inputs, tool in [
        (p, grain, missing), (p, grain, other), (p, (missing,), edge),
        (p, supplies(w, 'B', p), edge), (p, (w.seed('A', 'grain'),), edge),
        (wall, (ids[0], ids[0], ids[2]), None),
        (replace(p, split=(('x', 3), ('y', 1))), grain, edge),
        (replace(wall, groups=((0, 0, 2),)), ids, None),
        (replace(wall, seats=((0, (1,), 9),)), ids, None),
        (replace(wall, seats=((0, (1,), 1), (0, (2,), 1))), ids, None)
    ]:
        refused(w, w.register, 'A', plan, inputs, tool)
    refused(w, w.register, 'A', {'read': 'other.inventory'}, ids)
    refused(w, w.register, 'A', replace(wall, groups=((0, 1, 2, 'hidden'),)), ids)
    refused(w, w.build, 'A', 'puut', ids)
    refused(w, w.action, 'A', 'puut', ids[0])
    refused(w, w.action, 'A', 'mint', ids[0])
    refused(w, w.sequence, 'A', (('self', ids, None),))
    assert w.links == 0 and w.tick == 0
    w.action('B', 'use', other, 'A')
    refused(w, w.register, 'A', p, grain, other)  # undisclosed
    w.action('B', 'read', other, 'A')
    ref = w.register('A', p, grain, other)
    w.action('B', 'revoke', other, 'A')
    refused(w, w.build, 'A', ref, grain, other)
    call = (ref, grain, edge)
    refused(w, w.sequence, 'A', (call,)*33)
    refused(w, w.sequence, 'A', (call, ('typo', grain, edge)))
    assert w.rows[edge]['uses'] == 1
    try:
        w.sequence('A', (call, call))
    except Denied:
        assert w.rows[edge]['uses'] == 0 and w.rows[grain[0]]['loc'][0] == 'spent'
        w.record('denied.second_step', 'A', [call])
    else:
        raise AssertionError('reused input')
    assert w.links == 1
    # Transfer the same tool away from B. The previous owner's reference carries no power.
    w.action('B', 'give', other, 'A')
    fresh = supplies(w, 'B', p)
    refused(w, w.build, 'B', ref, fresh, other)
    w.action('A', 'give', other, 'B')
    manufacture(w, 'B', p, fresh, other, ref)
    assert w.links == 1
    return evidence(w)


def fixture(w, index):
    p = TARGETS[index - 1]
    ids = supplies(w, 'A', p)
    root, = manufacture(w, 'A', p, ids)
    w.action('A', 'place', root, NEXT)
    return root, ids


def storage_race(first):
    w = World('S'+first, ALL)
    root, ids = fixture(w, 7)
    act = w.action
    act('A', 'use', root, 'B')
    x, y, z = (w.seed(a, 'cargo') for a in 'AAB')
    act('A', 'transfer', x, 'B')
    act('A', 'put', root, x)
    refused(w, act, 'B', 'items', root)
    t = w.prepare('B', 'put', root, z)
    act('A', 'revoke', root, 'B')
    refused(w, w.commit, t)
    act('A', 'use', root, 'B')
    t = w.prepare('B', 'put', root, z)
    act('B', 'walk', SIDE)
    refused(w, w.commit, t)
    act('B', 'walk', HERE)
    offers = dict(A=y, B=z)
    tickets = {a: w.prepare(a, 'put', root, key) for a, key in offers.items()}
    second = 'B' if first == 'A' else 'A'
    w.commit(tickets[first])
    refused(w, w.commit, tickets[second])
    refused(w, w.commit, tickets[first])
    assert w.rows[offers[second]]['loc'] == ('hand', second)
    assert act('A', 'items', root) == ((x, offers[first]), 2)
    refused(w, act, 'A', 'detach', root, ids[0])
    pulls = {a: w.prepare(a, 'take', root, x) for a in 'AB'}
    w.commit(pulls[second])
    refused(w, w.commit, pulls[first])
    assert w.rows[x]['loc'] == ('hand', second)
    act(first, 'take', root, offers[first])
    for part in ids:
        act('A', 'detach', root, part)
        assert w.rows[part]['loc'] == ('hand', 'A')
    refused(w, act, 'A', 'items', root)
    return evidence(w)


def race_tool():
    w = World('T', ALL)
    root, ids = fixture(w, 9)
    act = w.action
    raw = w.seed('A', 'rock', 3)
    for key in (raw, root):
        act('A', 'use', key, 'B')
    act('A', 'consume', raw, 'B')
    t, u = (w.prepare(a, 'process', root, raw) for a in 'AB')
    w.commit(u)
    refused(w, w.commit, t)
    assert w.rows[ids[1]]['uses'] == 1
    extra = w.seed('A', 'rock', 3)
    t = w.prepare('A', 'process', root, extra)
    act('A', 'detach', root, ids[1])
    refused(w, w.commit, t)
    assert w.rows[extra]['loc'] == ('hand', 'A') and w.rows[ids[1]]['uses'] == 1
    return evidence(w)


def race_gate():
    w = World('G', ALL)
    root, ids = fixture(w, 8)
    k = w.seed('A', 'parcel')
    w.action('A', 'put', root, k)
    t = w.prepare('A', 'take', root, k)
    w.action('A', 'shift', root)
    refused(w, w.commit, t)
    refused(w, w.action, 'A', 'detach', root, ids[1])
    refused(w, w.register, 'A', Plan((('parcel', 1),), reshape='x'), (k,))
    assert w.contents(root) == [k]
    return evidence(w)


def fibers():
    w = World('F', ALL)
    q, rack = TARGETS[1], TARGETS[6]
    lots = [supplies(w, 'A', q) for _ in range(2)]
    parts = [w.seed('A', k, n) if i not in (3, 5) else lots[i//2-1][0]
             for i, (k, n) in enumerate(rack.inputs)]
    refused(w, w.register, 'A', rack, parts)
    ref = w.register('A', q, lots[0])
    parts[3], = w.build('A', ref, lots[0])
    refused(w, w.register, 'A', rack, parts)
    parts[5], = w.build('A', ref, lots[1])
    root, = manufacture(w, 'A', rack, tuple(parts))
    w.action('A', 'place', root, NEXT)
    for k in ('a', 'b'):
        w.action('A', 'put', root, w.seed('A', k))
    assert len(w.contents(root)) == 2
    assert all(w.rows[k]['loc'] == ('part', root) for k in parts)
    return evidence(w)


def offcuts():
    w = World('R', ALL)
    root, _ = fixture(w, 9)
    boards, pieces = zip(*(w.action('A', 'process', root, w.seed('A', 'rock', 3))
                            for _ in range(2)))
    binder = w.seed('A', 'binder')
    refused(w, w.register, 'A', TARGETS[3], (boards[0], pieces[1], binder))
    block, = manufacture(w, 'A', TARGETS[3], (*pieces, binder))
    w.action('A', 'place', block, SIDE)
    refused(w, w.action, 'A', 'walk', SIDE)
    assert all(w.rows[k]['loc'] == ('hand', 'A') and len(w.rows[k]['units']) == 2 for k in boards)
    return evidence(w)


def check_sample():
    sample = json.loads(Path('../sample.json').read_text())
    x = sample['seed']
    for category, pool in sample['pools'].items():
        for i in range(len(pool)-1, 0, -1):
            x ^= (x << 13) & 0xffffffff
            x ^= x >> 17
            x ^= (x << 5) & 0xffffffff
            j = x % (i+1)
            pool[i], pool[j] = pool[j], pool[i]
        assert pool[:2] == sample['draw'][category]
    return sum(sample['draw'].values(), [])


def ablations(rows):
    # Same inventory IDs and plans with exactly one relation disabled.
    results = {}
    for relation, index in zip(ALL, [2, 4, 8]):
        mode = tuple(r for r in ALL if r != relation)
        delta = []
        for row, full in zip(cases((mode,)), rows[10:]):
            assert row['ref'] == full['ref']
            for x, y in zip(row['trials'], full['trials']):
                assert x['inputs'] == y['inputs'] and x['outputs'] == y['outputs']
                if x['use'] != y['use']:
                    assert x['use'] == 'relation_off' and y['use'] == 'pass'
                    delta.append(row['number'])
                    results['without_'+relation] = row
                else:
                    assert x == y
        assert delta == [index, index]
    return results


def report():
    names = check_sample()
    rows = list(cases())
    assert len(names) == 10 and len(rows) == 20
    for i in range(10):
        a, b = rows[i], rows[i+10]
        assert a['ref'] == b['ref']
        for row in (a, b):
            x, y = row['trials']
            assert set(x['inputs']).isdisjoint(y['inputs']) and x['made'] and y['made']
            assert x['use'] == y['use']
            assert x['use'] != 'interpreter_gap'
        print(i+1, names[i], a['trials'][0]['use'], b['trials'][0]['use'])
    checks = {fn.__name__: fn() for fn in
              (declarations, race_gate, race_tool, fibers, offcuts)}
    for a in 'AB':
        checks['race_'+a] = storage_race(a)
    checks.update(ablations(rows))
    from audit import controls
    checks.update(controls(rows))
    for section in (rows[:10], rows[10:]):
        print('manufacture', sum(all(t['made'] for t in r['trials']) for r in section),
              'use', sum(all(t['use']=='pass' for t in r['trials']) for r in section), '/10')
    print('checks', *checks)
    return dict(draw=names, cases=rows, checks=checks)


if __name__ == '__main__':
    import sys
    assert __debug__
    data = report()
    path = Path('evidence.jsonl')
    lines = [dict(draw=data['draw']), *data['cases'],
             *[dict(check=k, **v) for k, v in data['checks'].items()]]
    raw = ''.join(json.dumps(line, sort_keys=True, separators=(',', ':'))+'\n' for line in lines)
    if sys.argv[1:] == ['--record']:
        path.write_text(raw)
    else:
        assert raw == path.read_text()
    from hashlib import sha256
    print(sha256(raw.encode()).hexdigest(), path)
