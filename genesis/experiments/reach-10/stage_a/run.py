"""Drive black-box interventions and emit deterministic evidence. See FREEZE.md."""
import json
from dataclasses import asdict, replace
from pathlib import Path
from observer import balance, made, score
from targets import TARGETS, CARRIER
from world import World, Denied, digest

ALL = ('follow', 'space', 'gate')
HERE, NEXT, SIDE = (0, 0), (1, 0), (0, 1)


def refused(w, fn, *args):
    state = digest([w.rows, w.pos, w.tick, w.links])
    try:
        fn(*args)
    except Denied:
        assert digest([w.rows, w.pos, w.tick, w.links]) == state
        w.record('denied.' + fn.__name__, '-', list(map(str, args)))
        return True
    raise AssertionError((fn.__name__, args))


def supplies(w, a, p):
    return tuple(w.seed(a, k, n) for k, n in p.inputs)


def manufacture(w, a, p, ids, tool=None, ref=None):
    inputs = [u for i in ids for u in w.rows[i]['units']]
    if ref is None:
        ref = w.register(a, p, ids, tool)
    out = w.build(a, ref, ids, tool)
    made(w.rows, inputs, out)
    return out


def evidence(w):
    # Replay the deltas independently, including intermediate assemblies.
    rows, tokens, tick = {}, [], 0
    for event in w.trace:
        op, delta = event['op'], event['delta']
        if op == 'seed':
            tokens.extend(next(iter(delta.values()))['units'])
        elif op == 'partition':
            key, tool, parts = event['args']
            assert rows[tool]['uses'] == delta[tool]['uses'] + 1
            assert rows[key]['units'] == [u for k in event['result'] for u in delta[k]['units']]
            assert [(delta[k]['kind'], len(delta[k]['units'])) for k in event['result']] == list(parts)
        if op not in ('seed', 'fixture.rename') and (delta or op == 'walk'):
            tick += 1
        assert tick == event['tick'] == 128-event['energy'] <= 128
        rows.update({k: dict(r, loc=tuple(r['loc'])) for k, r in delta.items()})
        balance(rows, tokens)
    assert digest(rows) == digest(w.rows)
    return dict(definitions={ref: asdict(p) for ref, p in w.book.items()}, log=w.trace)


def grip(w, a, out, ids):
    first, spare = out
    b = 'B' if a == 'A' else 'A'
    split = first != spare and all(len(w.rows[k]['units']) == 1 for k in out)
    w.action(a, 'give', first, b)
    head = w.seed(b, 'weighted')
    p = TARGETS[5]
    bad = lambda key: refused(w, w.register, b, p, (key, head))
    loose = bad(w.seed(b, 'loose'))
    swapped = bad(w.seed(b, 'flex', 2))
    root, = manufacture(w, b, p, (first, head))
    spent = refused(w, w.build, b, p.link(), (first, w.seed(b, 'weighted')))
    w.action(b, 'walk', NEXT)
    carry = w.at(head) == w.at(first) == NEXT and w.at(spare) == HERE
    w.action(a, 'drop', spare, SIDE)
    return dict(split=split, grip=w.rows[first]['loc'] == ('part', root),
                carry=carry, separate=w.at(spare) == SIDE, spent=spent, loose=loose, swapped=swapped)


def cord(w, a, out, ids):
    tie, = out
    base, parcel = w.seed(a, 'base'), w.seed(a, 'parcel')
    act = w.action
    act(a, 'drop', parcel, HERE)
    act(a, 'walk', NEXT)
    unbound = w.at(parcel) == HERE and w.at(base) == NEXT
    act(a, 'walk', HERE)
    act(a, 'lift', parcel)
    bad = lambda key: refused(w, w.register, a, CARRIER, (base, key, parcel))
    facts = dict(twist=w.rows[tie]['kind'] == 'flex' and len(w.rows[tie]['units']) == 2,
                 unbound=unbound, loose=bad(w.seed(a, 'loose', 2)), swapped=bad(w.seed(a, 'rigid')))
    if 'follow' not in w.enabled:
        refused(w, w.build, a, w.register(a, CARRIER, (base, tie, parcel)), (base, tie, parcel))
        return dict(facts, together=False, locked=False, release=False, spent=False)
    root, = manufacture_load(w, a, base, tie, parcel)
    spent = refused(w, w.build, a, CARRIER.link(), (w.seed(a, 'base'), tie, w.seed(a, 'parcel')))
    locked = refused(w, act, a, 'drop', parcel, NEXT)
    act(a, 'walk', NEXT)
    together = w.at(base) == w.at(parcel) == w.at(tie) == NEXT
    act(a, 'detach', root, tie)
    act(a, 'drop', parcel, NEXT)
    act(a, 'walk', HERE)
    release = w.at(parcel) == NEXT and w.at(base) == HERE and w.rows[tie]['loc'] == ('hand', a)
    act(a, 'detach', root, base)
    return dict(facts, together=together, locked=locked, release=release, spent=spent)


def manufacture_load(w, a, *ids):
    return w.build(a, w.register(a, CARRIER, ids), ids)


def boundary(w, a, out, ids):
    root, = out
    target = w.seed(a, 'marker')
    act = w.action
    act(a, 'walk', NEXT)
    act(a, 'drop', target, (2, 0))
    act(a, 'walk', HERE)
    layers = w.layers
    clear = w.visible(a, target)
    act(a, 'place', root, NEXT)
    assert layers == w.layers
    hidden = not w.visible(a, target)
    try:
        act(a, 'walk', NEXT)
        blocked = False
        act(a, 'walk', HERE)
    except Denied:
        blocked = True
        w.record('denied.walk', a, [NEXT])
    act(a, 'lift', root)
    act(a, 'place', root, SIDE)
    restored = w.visible(a, target)
    act(a, 'walk', NEXT)
    restored &= w.pos[a] == NEXT
    act(a, 'walk', HERE)
    independent = True
    for solid in (True, False):
        p = replace(TARGETS[3], solid=solid, opaque=not solid)
        obj, = manufacture(w, a, p, supplies(w, a, p))
        act(a, 'place', obj, NEXT)
        independent &= w.visible(a, target) == solid
        if solid and 'space' in w.enabled:
            refused(w, act, a, 'walk', NEXT)
        else:
            act(a, 'walk', NEXT)
            act(a, 'walk', HERE)
        act(a, 'lift', obj)
    return dict(clear=clear, blocked=blocked, hidden=hidden, restored=restored,
                layers=layers == w.layers, independent=independent)


def open_storage(w, a, out, ids):
    root, = out
    act = lambda op, x=None: w.action(a, op, root, x)
    x, y, z = [w.seed(a, k) for k in ('red', 'blue', 'grey')]
    act('place', NEXT)
    refused(w, w.action, a, 'puut', root, x)
    act('put', x)
    act('put', y)
    mixed = act('items') == ((x, y), 2) and all(w.at(k) is None for k in (x, y))
    full = refused(w, act, 'put', z) and refused(w, act, 'detach', ids[4])
    act('take', x)
    selected = act('items') == ((y,), 2) and w.rows[x]['loc'] == ('hand', a)
    act('take', y)
    act('detach', ids[4])
    assert w.rows[ids[4]]['loc'] == ('hand', a)
    act('put', z)
    reduced = act('items') == ((z,), 1) and refused(w, act, 'put', x)
    return dict(one_cell=len(w.installed(NEXT)) == 1, mixed=mixed, selected=selected,
                full=full, reduced=reduced)


def gated_storage(w, a, out, ids):
    root, = out
    b = 'B' if a == 'A' else 'A'
    x = w.seed(a, 'red')
    act = lambda op, k=None: w.action(a, op, root, k)
    act('place', NEXT)
    refused(w, w.action, a, 'puut', root, x)
    act('put', x)
    put = act('items')[0] == (x,)
    if 'gate' not in w.enabled:
        refused(w, act, 'shift')
        act('take', x)
        return dict(put=put, closed=False, hidden=False, retained=False, reopened=False,
                    denied=refused(w, w.action, b, 'items', root))
    act('shift')
    assert w.rows[ids[1]]['socket'] == 1
    closed = refused(w, act, 'take', x) and refused(w, w.action, a, 'lift', x)
    hidden = refused(w, act, 'items') and not w.visible(a, x)
    retained = w.rows[x]['loc'] == ('inside', root)
    act('shift')
    denied = refused(w, w.action, b, 'take', root, x)
    act('read', b)
    assert w.action(b, 'items', root)[0] == (x,)
    refused(w, w.action, b, 'take', root, x)
    act('take', x)
    reopened = w.rows[x]['loc'] == ('hand', a)
    act('revoke', b)
    act('use', b)
    refused(w, w.action, b, 'items', root)
    other = w.seed(b, 'blue')
    w.action(b, 'put', root, other)
    w.action(b, 'take', root, other)
    act('detach', ids[1])
    refused(w, act, 'shift')
    refused(w, act, 'put', x)
    return dict(put=put, closed=closed, hidden=hidden, retained=retained, reopened=reopened, denied=denied)


def milling(w, a, out, ids):
    root, = out
    act = w.action
    act(a, 'place', root, NEXT)
    raw = [w.seed(a, 'rock', 3) for _ in range(3)]
    act(a, 'walk', SIDE)
    remote = refused(w, act, a, 'process', root, raw[0])
    act(a, 'walk', HERE)
    for k, n in [('rock', 2), ('grain', 3)]:
        refused(w, act, a, 'process', root, w.seed(a, k, n))
    products = [act(a, 'process', root, key) for key in raw[:2]]
    exhausted = refused(w, act, a, 'process', root, raw[2])
    act(a, 'walk', SIDE)
    return dict(two_batches=len(set(sum(products, ()))) == 4,
                boards=all(len(w.rows[x]['units']) == 2 for x, _ in products),
                remainder=all(len(w.rows[y]['units']) == 1 for _, y in products),
                worn=w.rows[root]['uses'] == 0, carried=all(w.at(x) == SIDE for x, _ in products),
                remote=remote, exhausted=exhausted)


def gap(w, a, out, ids, probe, worlds):
    root, = out
    if probe in ('level_return', 'timed_conversion'):
        w.action(a, 'place', root, NEXT)
    if probe == 'timed_conversion':
        for _ in range(2):
            w.action(a, 'put', root, w.seed(a, 'organic'))
    # Counterfactual distinction has no state slot. Replay identical legal work.
    from copy import deepcopy
    pairs = []
    for requirement in worlds:
        twin = deepcopy(w)
        twin.action(a, 'walk', NEXT)
        twin.action(a, 'walk', HERE)
        pairs.append((requirement, digest([twin.rows, twin.pos, twin.trace])))
    assert pairs[0][1] == pairs[1][1]
    w.record('projection', a, pairs)
    return {probe: False}


PROBES = (grip, cord, ('level_return', ['flat', 'raised']), boundary,
          ('finite_catch', ['empty', 'last fish']), ('lasting_sow', ['untilled', 'tilled']),
          open_storage, gated_storage, milling, ('timed_conversion', ['fresh', 'mature']))


def cases(modes=((), ALL)):
    for relations in modes:
        for number, (p, probe) in enumerate(zip(TARGETS, PROBES), 1):
            w = World(f'{number}.', relations)
            trials = []
            ref = None
            for a in 'AB':
                w.prefix = f'{number}.{a}.'
                w.serial = 0
                ids = supplies(w, a, p)
                tool = w.seed(a, p.borrow, uses=2) if p.borrow else None
                if a == 'B':
                    refused(w, w.build, a, ref, old, oldtool)
                    refused(w, w.action, a, 'drop', original, SIDE)
                links = w.links
                out = manufacture(w, a, p, ids, tool, ref)
                assert w.links == links + int(ref is None)
                ref = p.link()
                old, oldtool, original = ids, tool, out[0]
                if a == 'A':
                    refused(w, w.action, 'B', 'drop', original, SIDE)
                    refused(w, w.action, 'B', 'give', original, 'B')
                for key in out:
                    w.rows[key]['label'] = 'Q' + key if a == 'B' else 'generic'
                w.record('fixture.rename', a, [], out)
                facts = probe(w, a, out, ids) if callable(probe) else gap(w, a, out, ids, *probe)
                omitted = 'relation_off' if {2:"follow",4:"space",8:"gate"}.get(number) not in relations and number in (2, 4, 8) else None
                trials.append(dict(actor=a, inputs=ids, outputs=out, made=True, facts=facts,
                                   use=score(number, facts, omitted)))
                # Clear shared geometry by legal actions; both start again at origin.
                for who in 'AB':
                    if w.pos[who] != HERE:
                        w.action(who, 'walk', HERE)
                for key, row in w.rows.items():
                    if row['loc'][0] == 'fixed':
                        w.action(a, 'lift', key)
            yield dict(number=number, relations=relations, ref=ref, trials=trials, **evidence(w))
