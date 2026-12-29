"""A1.1 additional negative and positive controls. See FREEZE.md."""
from copy import deepcopy
from dataclasses import replace
from observer import observe
from run import ALL, HERE, NEXT, SIDE, manufacture, refused, supplies, evidence
from targets import CARRIER, CUTS, TARGETS
from world import Plan, World

BORROW = Plan((('rock', 3),), split=CUTS, borrow='assembly')


def install(w, i, ids=None):
    p = TARGETS[i-1]
    ids = ids or supplies(w, 'A', p)
    root, = manufacture(w, 'A', p, ids)
    w.action('A', 'place', root, NEXT)
    return root, ids


def dismantle(w, root, ids):
    for key in ids:
        w.action('A', 'detach', root, key)
        assert w.rows[key]['loc'] == ('hand', 'A')
    assert w.rows[root]['loc'][0] == 'spent'


def both_fail(w, root, raw, who='A'):
    refused(w, w.action, who, 'process', root, raw)
    refused(w, w.register, who, BORROW, (raw,), root)
    if BORROW.link() in w.book:
        refused(w, w.build, who, BORROW.link(), (raw,), root)


def forgery():
    w = World('M', ALL)
    root, ids = install(w, 9)
    for source, count, shape, material in (
            ('loose', 1, 'rigid', 'fiber'), ('grain', 3, 'rock', 'wood'),
            ('grain', 1, 'masonry', 'wood'), ('grain', 1, 'curved', 'wood')):
        k = w.seed('A', source, count)
        if shape == 'rock':
            both_fail(w, root, k)
        manufacture(w, 'A', Plan(((source, count),), reshape=shape), (k,))
        r = w.rows[k]
        assert r['source_material'] == material and r['form'] == shape and not r['interfaces']
        if shape == 'rock':
            both_fail(w, root, k)
        elif shape == 'rigid':
            refused(w, w.register, 'A', TARGETS[5], (k, w.seed('A','weighted')))
        elif shape == 'masonry':
            refused(w, w.register, 'A', TARGETS[3], (k, w.seed('A','masonry'), w.seed('A','binder')))
    raw = w.seed('A', 'rock', 3)
    refused(w, w.register, 'A', replace(BORROW, split=(('rigid', 1), ('plate', 2))), (raw,), root)
    refused(w, w.register, 'A', BORROW, (raw,), raw)
    assert w.rows[ids[1]]['uses'] == 2
    # Same class, but no grant for mere reshaping to a restricted interface.
    stick = w.seed('A', 'grain', 1)
    manufacture(w, 'A', Plan((('grain', 1),), reshape='rigid'), (stick,))
    refused(w, w.register, 'A', TARGETS[5], (stick, w.seed('A', 'weighted')))
    return evidence(w)


def wear():
    w = World('W', ALL)
    root, ids = install(w, 9)
    blade = ids[1]
    raw = w.seed('A', 'rock', 3)
    # Register while intact, reuse this same ref after interventions.
    w.register('A', BORROW, (raw,), root)
    w.action('A', 'lift', root)
    both_fail(w, root, raw)
    w.action('A', 'place', root, NEXT)
    w.action('A', 'walk', SIDE)
    both_fail(w, root, raw)
    w.action('A', 'walk', HERE)
    both_fail(w, root, w.seed('B', 'rock', 3), 'B')
    w.action('A', 'process', root, raw)
    raw = w.seed('A', 'rock', 3)
    w.action('A', 'detach', root, blade)
    both_fail(w, root, raw)
    refused(w, w.register, 'A', replace(BORROW, borrow='edge_insert'), (raw,), blade)
    dismantle(w, root, (ids[0], ids[2]))
    root, _ = install(w, 9, ids)
    assert w.rows[blade]['uses'] == 1
    w.action('A', 'detach', root, ids[2])
    both_fail(w, root, raw)
    dismantle(w, root, ids[:2])
    root, _ = install(w, 9, ids)
    manufacture(w, 'A', BORROW, (raw,), root, BORROW.link())
    assert w.rows[blade]['uses'] == 0
    raw = w.seed('A', 'rock', 3)
    both_fail(w, root, raw)
    dismantle(w, root, ids)
    root, _ = install(w, 9, ids)
    both_fail(w, root, raw)
    assert w.rows[blade]['uses'] == w.rows[root]['uses'] == 0
    assert len(w.rows[raw]['units']) == 3
    return evidence(w)


def last(first):
    w = World('L'+first, ALL)
    root, ids = install(w, 9)
    w.action('A', 'process', root, w.seed('A','rock',3))
    w.action('A', 'use', root, 'B')
    raw = {a:w.seed(a,'rock',3) for a in 'AB'}
    tickets = {a:w.prepare(a,'process',root,raw[a]) for a in 'AB'}
    outputs = w.commit(tickets[first])
    second = 'B' if first == 'A' else 'A'
    refused(w, w.commit, tickets[second])
    assert all(w.rows[k]['owner'] == first for k in outputs)
    assert w.rows[ids[1]]['uses'] == 0 and len(w.rows[raw[second]]['units']) == 3
    return evidence(w)


def rights():
    w = World('P', ALL)
    act = w.action
    grip = w.seed('A', 'rigid')
    pair = (grip, w.seed('B', 'weighted'))
    for right in ('read', 'use'):
        act('A', right, grip, 'B')
    refused(w, w.register, 'B', TARGETS[5], pair)
    refused(w, act, 'B', 'give', grip, 'B')
    act('A', 'attach', grip, 'B')
    root, = manufacture(w, 'B', TARGETS[5], pair)
    act('B', 'walk', NEXT)
    act('B', 'walk', (2, 0))
    refused(w, act, 'B', 'detach', root, grip)
    act('B', 'walk', NEXT)
    act('B', 'detach', root, grip)
    assert w.rows[grip]['owner'] == 'A' and w.rows[grip]['loc'] == ('hand','A')
    act('B', 'walk', HERE)
    tool, _ = install(w, 9)
    raw = w.seed('A', 'rock', 3)
    for k in (tool, raw):
        for right in ('use','read'):
            act('A', right, k, 'B')
    both_fail(w, tool, raw, 'B')
    # Disposition cannot be inferred from operation alone, even for hand forming.
    fiber = w.seed('A', 'loose', 2)
    for grant in ('read', 'use'):
        act('A', grant, fiber, 'B')
    refused(w, w.register, 'B', TARGETS[1], (fiber,))
    act('A', 'consume', fiber, 'B')
    manufacture(w, 'B', TARGETS[1], (fiber,))
    assert w.rows[fiber]['owner'] == 'A'
    act('A', 'consume', raw, 'B')
    ticket = w.prepare('B', 'process', tool, raw)
    act('A', 'revoke', raw, 'B')
    act('A', 'consume', raw, 'B')
    refused(w, w.commit, ticket)
    outputs = act('B', 'process', tool, raw)
    other = w.seed('A', 'rock', 3)
    for right in ('read','consume'):
        act('A', right, other, 'B')
    outputs += manufacture(w, 'B', BORROW, (other,), tool)
    for k in outputs:
        assert w.rows[k]['loc'] == ('hand','A') and w.rows[k]['owner'] == 'A'
        refused(w, act, 'B', 'give', k, 'B')
    return evidence(w)


def shared_insert():
    w = World('I', ALL)
    act = w.action
    blade = w.seed('B', 'edge_insert')
    ids = (w.seed('A', 'support'), blade, w.seed('A', 'fixture'))
    for right in ('read', 'attach'):
        act('B', right, blade, 'A')
    root, _ = install(w, 9, ids)
    raw = w.seed('A', 'rock', 3)
    both_fail(w, root, raw)
    act('B', 'use', blade, 'A')
    t = w.prepare('A', 'process', root, raw)
    act('B', 'revoke', blade, 'A')
    both_fail(w, root, raw)
    act('B', 'use', blade, 'A')
    refused(w, w.commit, t)
    act('A', 'process', root, raw)
    act('A', 'detach', root, blade)
    assert w.rows[blade]['loc'] == ('hand','B') and w.rows[blade]['uses'] == 1
    return evidence(w)


def gate():
    w = World('C', ALL)
    root, ids = install(w, 8)
    act = w.action
    act('A', 'shift', root)
    assert w.rows[ids[1]]['socket'] == 1
    dismantle(w, root, ids)
    root, _ = install(w, 8, ids)
    assert 'socket' not in w.rows[root] and w.rows[ids[1]]['socket'] == 0
    cargo = w.seed('A','cargo')
    act('A', 'put', root, cargo)
    act('A', 'use', root, 'B')
    act('A', 'shift', root)
    refused(w, act, 'A', 'items', root)
    refused(w, act, 'B', 'take', root, cargo)
    act('B', 'shift', root)
    refused(w, act, 'B', 'items', root)
    refused(w, act, 'B', 'take', root, cargo)
    act('A','transfer',cargo,'B')
    for k, right in ((root,'use'),(cargo,'transfer')):
        t = w.prepare('B', 'take', root, cargo)
        act('A','revoke',k,'B')
        act('A',right,k,'B')
        refused(w, w.commit, t)
    act('B','shift',root)
    refused(w, act, 'B','take',root,cargo)
    act('B','shift',root)
    w.commit(w.prepare('B', 'take', root, cargo))
    assert w.rows[cargo]['owner'] == 'B' and w.rows[cargo]['loc'] == ('hand','B')
    # Ownership round-trip invalidates an old transfer.
    t = w.prepare('B', 'give', cargo, 'A')
    act('B','give',cargo,'A')
    act('A','give',cargo,'B')
    refused(w, w.commit, t)
    return evidence(w)


def geometry():
    w = World('X', ALL)
    root, _ = install(w, 4)
    act = w.action
    for cell in (NEXT, list(NEXT), [True,0], [1.0,0], [1], [1,0,0], '10', None, [5,0]):
        refused(w, act, 'A', 'walk', cell)
    obj, = manufacture(w, 'A', TARGETS[3], supplies(w, 'A', TARGETS[3]))
    refused(w, act, 'A','place',obj,list(NEXT))
    act('A','lift',root)
    act('A','place',root,list(NEXT))
    refused(w, act, 'A','walk',NEXT)
    destination = list(SIDE)
    t = w.prepare('A','walk',destination)
    destination[:] = NEXT
    w.commit(t)
    assert w.pos['A'] == SIDE and w.rows[root]['loc'] == ('fixed', NEXT)
    return evidence(w)


def shelf(slot):
    w = World('H'+str(slot), ALL)
    root, ids = install(w, 7)
    act = w.action
    cargo = w.seed('A','cargo')
    extra = w.seed('B','cargo')
    act('A','put',root,cargo)
    act('A','use',root,'B')
    t = w.prepare('B','put',root,extra)
    act('A','detach',root,ids[slot])
    refused(w,w.commit,t)
    assert act('A','items',root) == ((cargo,),1) and w.rows[extra]['loc'] == ('hand','B')
    refused(w,act,'A','detach',root,ids[5])
    act('A','take',root,cargo)
    act('A','lift',root)
    refused(w,w.register,'A',Plan((('assembly',1),('cargo',1)),((0,1),)),(root,cargo))
    return evidence(w)


def dependency(index):
    w = World('D'+str(index), ALL if index != 2 else ())
    p = CARRIER if index != 2 else replace(CARRIER, load=())
    ids = supplies(w, 'A', p)
    root, = w.build('A', w.register('A', p, ids), ids)
    w.action('A','walk',NEXT)
    assert w.at(ids[2]) == NEXT
    w.action('A','detach',root,ids[index if index != 2 else 1])
    if index == 2:
        refused(w,w.action,'A','drop',ids[2],NEXT)
        assert w.rows[ids[2]]['loc'] == ('part',root)
    else:
        w.action('A','drop',ids[2],NEXT)
        w.action('A','walk',HERE)
        assert w.at(ids[2]) == NEXT and w.at(root) == HERE
    return evidence(w)


def mutations(rows):
    for n, op, field, change in (
            (4,'visible','result',lambda e: not e['result']),
            (7,'items','result',lambda e: ((),8)),
            (9,'partition','delta',lambda e: {**e['delta'],e['args'][1]:dict(e['delta'][e['args'][1]],uses=2)}),
            (2,'reshape','delta',lambda e: {}),
            (1,'walk','positions',lambda e: {})):
        r = deepcopy(rows[9+n])
        e = next(e for e in r['log'] if e['op'] == op)
        e[field] = change(e)
        try:
            observe(n, ALL, r['log'])
        except AssertionError:
            continue
        raise AssertionError((n, op))
    print('observer mutations rejected 5/5')


def controls(rows):
    mutations(rows)
    out = {f.__name__:f() for f in (forgery, wear, rights, gate, geometry, shared_insert)}
    for slot in (2,3):
        out['capacity_'+str(slot)] = shelf(slot)
    for a in 'AB':
        out['last_'+a] = last(a)
    for i in range(3):
        out['dependency_'+str(i)] = dependency(i)
    return out
