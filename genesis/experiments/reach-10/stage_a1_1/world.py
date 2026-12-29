"""A1.1 trusted offline interpreter. Original project design, see FREEZE.md."""
from dataclasses import dataclass, asdict
from hashlib import sha256
import json
import re


class Denied(Exception):
    pass


def need(value):
    if not value:
        raise Denied('invalid or unavailable')


def digest(data):
    return sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


@dataclass(frozen=True)
class Plan:
    # Distinct whole lots (interface, units). Groups refer to positional roles.
    inputs: tuple
    groups: tuple = ()
    split: tuple = ()
    reshape: str = ''
    borrow: str = ''
    seats: tuple = ()  # (bearing member index, support indices, slots)
    gate: tuple = ()   # moving member, connector
    solid: bool = False
    opaque: bool = False
    mill: tuple = ()   # member index, input interface, partition, uses
    load: tuple = ()   # detachable member, then every release dependency

    def link(self):
        def word(x):
            return type(x) is str and re.fullmatch('[a-z_]{1,24}', x)

        def integer(x, hi=32):
            return type(x) is int and 1 <= x <= hi

        def cuts(parts):
            need(2 <= len(parts) <= 8 and all(word(k) and integer(n) for k, n in parts))
            return sum(n for _, n in parts)

        def closed(v):
            return type(v) in (int, bool, str) or (type(v) is tuple and all(map(closed, v)))
        need(all(closed(v) for v in vars(self).values()))
        need(1 <= len(self.inputs) <= 32)
        need(all(word(k) and integer(n) for k, n in self.inputs))
        need(type(self.solid) is type(self.opaque) is bool)
        need(sum(map(bool, (self.groups, self.split, self.reshape))) == 1)
        need(bool(self.borrow) == bool(self.split))
        if not self.groups:
            need(not any((self.seats, self.gate, self.mill, self.load, self.solid, self.opaque)))
            need(len(self.inputs) == 1)
            if self.split:
                need(word(self.borrow) and cuts(self.split) == self.inputs[0][1])
            else:
                need(word(self.reshape))
        else:
            indices = [i for g in self.groups for i in g]
            need(all(self.groups) and all(type(i) is int for i in indices))
            need(sorted(indices) == list(range(len(self.inputs))))
            need(len(self.groups[0]) >= 2)
            seen = set()
            for i, deps, count in self.seats:
                need(type(i) is int and i in indices and i not in seen and deps and integer(count, 2))
                need(all(type(j) is int and j in indices and j != i for j in deps))
                seen.add(i)
            need(sum(c for _, _, c in self.seats) <= 8)
            for pair in (self.gate, self.load):
                if pair:
                    need(all(type(i) is int for i in pair) and len(pair) == len(set(pair)) and
                         len(pair) >= 2 and set(pair) <= set(indices))
            need(not self.gate or len(self.gate) == 2)
            if self.load:
                need(len(self.groups) == 1 and len(self.load) == len(indices))
                need(not any((self.seats, self.gate, self.mill)))
            if self.mill:
                i, kind, parts, uses = self.mill
                need(type(i) is int and i in indices and word(kind) and integer(uses, 8))
                need(cuts(parts) <= 32)
        return digest(['A1.1', asdict(self)])


# Trusted fixture declarations, separate from proposed Plan data.
MATERIAL = dict(grain='wood', rigid='wood', loose='fiber', flex='fiber',
                masonry='stone', rock='stone', plate='stone', tread='stone',
                edge_insert='metal', edge='metal')
# Trusted hand-form grants. Unreviewed shapes lose all downstream privileges.
FORM_GRANTS = {('fiber', 'loose', 2, 'flex'), ('stone', 'masonry', 2, 'tread')}
# Input, permitted outputs, mounting interfaces, rated life.
WORK = {'edge': (('grain', 2), (('rigid', 1), ('rigid', 1)), (), 2),
        'edge_insert': (('rock', 3), (('plate', 2), ('masonry', 1)), ('support', 'fixture'), 2)}
RIGHTS = ('read', 'use', 'consume', 'attach', 'transfer')


def cell_of(x):
    need(type(x) in (tuple, list) and len(x) == 2 and
         all(type(v) is int and abs(v) <= 4 for v in x))
    return tuple(x)


def authorize(row, actor, mode):
    need(row['owner'] == actor or actor in row[mode])


def matches(row, spec):
    interface, n = spec
    need(interface in row['interfaces'] and row['source_material'] == MATERIAL.get(interface, interface)
         and len(row['units']) == n)


class World:
    def __init__(self, prefix, relations=()):
        self.prefix = prefix
        self.enabled = set(relations)
        self.book = {}
        self.rows = {}
        self.pos = dict(A=(0, 0), B=(0, 0))
        self.layers = ('soil', 'roof')
        self.trace = []
        self.origins = []
        self.tick = self.links = self.serial = 0
        self.tickets = {}

    def record(self, op, actor, args, changed=(), write=False, result=None):
        self.tick += int(write)
        self.trace.append(dict(op=op, actor=actor, args=json.loads(json.dumps(args)), tick=self.tick,
                               positions=self.pos.copy(), layers=self.layers,
                               energy=128-self.tick, result=result,
                               delta=json.loads(json.dumps({i: self.rows[i] for i in changed}))))

    def new(self, a, kind, units, uses=0, source=None):
        self.serial += 1
        key = self.prefix + str(self.serial)
        need(key not in self.rows)
        self.rows[key] = dict(form=kind, units=units, loc=('hand', a), owner=a,
                              source_material=source or MATERIAL.get(kind, kind),
                              interfaces=[kind] if kind != 'assembly' else [],
                              epoch=0, uses=uses, label=kind, **{f: [] for f in RIGHTS})
        return key

    def seed(self, a, kind, count=1, uses=None):
        # Fixture only, never a linked instruction.
        if uses is None:
            uses = WORK[kind][3] if kind in WORK else 0
        need(0 < count <= 32 and 0 <= uses <= 8)
        key = self.new(a, kind, [], uses)
        units = [f'{key}/{kind}/{i}' for i in range(count)]
        self.rows[key]['units'] = units
        self.origins.extend(units)
        self.record('seed', a, [], [key])
        return key

    def near(self, a, cell):
        cell = cell_of(cell)
        x, y = self.pos[a]
        return abs(cell[0]-x) + abs(cell[1]-y) <= 1

    def at(self, key):
        loc, target = self.rows[key]['loc']
        if loc == 'hand':
            return self.pos[target]
        if loc in ('load', 'part'):
            return self.at(target)
        return None if loc == 'inside' else target

    def check(self, a, key, mode='use'):
        need(key in self.rows)
        r = self.rows[key]
        authorize(r, a, mode)
        need(r['loc'][0] in ('hand', 'fixed', 'ground') and self.near(a, self.at(key)))
        return r

    def lot(self, a, key, spec, mode='consume'):
        r = self.check(a, key, mode)
        need(r['loc'][0] != 'fixed' and r['units'])
        matches(r, spec)
        if mode == 'consume':
            need(self.near(a, self.pos[r['owner']]))
        return r

    def capability(self, a, key, tool, parts, borrow=None):
        """Both routes resolve the current workpiece, never a root balance."""
        need(tool != key)
        r = self.check(a, tool)
        if r.get('parts'):
            p = self.book[r['ref']]
            need(p.mill and r['loc'][0] == 'fixed' and len(r['parts']) == len(p.inputs))
            slot, kind, allowed, rated = p.mill
            need(parts == allowed and borrow in (None, 'assembly'))
            for i, spec in enumerate(p.inputs):
                child = self.rows[r['parts'][str(i)]]
                need(child['loc'] == ('part', tool))
                matches(child, spec)
            work = r['parts'][str(slot)]
            mounted = [k for i, (k, _) in enumerate(p.inputs) if i != slot]
        else:
            need(borrow == r['form'] and r['loc'][0] == 'hand')
            work, mounted = tool, []
        blade = self.rows[work]
        interface = blade['form']
        need(interface in WORK)
        matches(blade, (interface, 1))
        feed, outputs, supports, life = WORK[interface]
        need(0 < blade['uses'] <= life and outputs == parts)
        need(bool(supports) == (work != tool) and all(k in mounted for k in supports))
        if work != tool:
            # Granting operation on a root cannot sublet another owner's insert.
            if blade['owner'] != r['owner']:
                authorize(blade, a, 'use')
            need(kind == feed[0] and rated == life)
        self.lot(a, key, feed)
        return work

    def declare(self, a, p, ids, tool, start=0):
        need(len(ids) == len(p.inputs) and len(set(ids)) == len(ids))
        need(a in self.pos)
        need(self.tick + max(1, len(p.groups)-start) <= 128)
        for group in (p.groups[start:] or (() if start else (range(len(ids)),))):
            for i in group:
                self.lot(a, ids[i], p.inputs[i], 'attach' if p.groups else 'consume')
                self.check(a, ids[i], 'read')
        if p.borrow:
            self.check(a, tool, 'read')
            self.capability(a, ids[0], tool, p.split, p.borrow)
        else:
            need(tool is None)

    def register(self, a, p, ids, tool=None):
        need(type(p) is Plan)
        try:
            ref = p.link()
        except (TypeError, ValueError, IndexError):
            raise Denied('invalid or unavailable') from None
        self.declare(a, p, ids, tool)
        if ref not in self.book:
            self.links += 1
            self.book[ref] = p
        self.record('preflight', a, [ref, ids, tool])
        return ref

    def _partition(self, a, key, tool, parts, borrow=None):
        tool = self.capability(a, key, tool, parts, borrow)
        r = self.rows[key]
        units = r['units']
        need(sum(n for _, n in parts) == len(units) and self.rows[tool]['uses'] > 0)
        out = []
        for kind, n in parts:
            out.append(self.new(r['owner'], kind, units[:n], source=r['source_material']))
            units = units[n:]
        r.update(loc=('spent', None), units=[])
        self.rows[tool]['uses'] -= 1
        self.record('partition', a, [key, tool, parts], [key, tool, *out], True, out)
        return tuple(out)

    def build(self, a, ref, ids, tool=None):
        need(ref in self.book)
        p = self.book[ref]
        self.declare(a, p, ids, tool)
        self.record('invoke', a, [ref, ids, tool])
        if p.split:
            return self._partition(a, ids[0], tool, p.split, p.borrow)
        if p.reshape:
            r = self.rows[ids[0]]
            grant = (r['source_material'], *p.inputs[0], p.reshape) in FORM_GRANTS
            r.update(form=p.reshape, interfaces=[p.reshape] if grant else [], ref=ref, parts={})
            self.record('reshape', a, ids, ids, True)
            return tuple(ids)
        if p.load:
            need('follow' in self.enabled)
        for step, group in enumerate(p.groups):
            self.declare(a, p, ids, tool, step)
            if step == 0:
                root = self.new(a, 'assembly', [])
                self.rows[root].update(ref=ref, parts={})
            else:
                self.check(a, root)
            for i in group:
                if p.gate and i == p.gate[0]:
                    self.rows[ids[i]]['socket'] = 0
                relation = 'load' if p.load and i == p.load[0] else 'part'
                self.rows[ids[i]]['loc'] = (relation, root)
                self.rows[root]['parts'][str(i)] = ids[i]
            self.record('bind', a, [root, group], [root, *(ids[i] for i in group)], True)
        return (root,)

    def installed(self, cell):
        cell = cell_of(cell)
        return [r for r in self.rows.values() if r['loc'] == ('fixed', cell)]

    def blocks(self, cell, field):
        return 'space' in self.enabled and any(
            getattr(self.book[r['ref']], field) and len(r['parts']) == len(self.book[r['ref']].inputs)
            for r in self.installed(cell))

    def visible(self, a, key):
        value = self._visible(a, key)
        self.record('visible', a, [key], result=value)
        return value

    def _visible(self, a, key):
        # One horizontal sight line, reaching three cells in +x.
        x, y = self.pos[a]
        r = self.rows[key]
        if r['loc'][0] not in ('ground', 'fixed'):
            return False
        u, v = self.at(key)
        return y == v and 0 <= u-x <= 3 and not any(
            self.blocks((i, y), 'opaque') for i in range(x+1, u))

    def contents(self, key):
        return [k for k, r in self.rows.items() if r['loc'] == ('inside', key)]

    def capacity(self, r, p):
        return sum(n for i, deps, n in p.seats if all(
            str(j) in r['parts'] for j in (i, *deps)))

    def sequence(self, a, calls):
        # No jumps or implicit search. Resolve the whole finite schedule first.
        need(type(calls) is tuple and 0 < len(calls) <= 32)
        cost = 0
        for ref, ids, tool in calls:
            need(ref in self.book)
            p = self.book[ref]
            need(len(ids) == len(p.inputs) and bool(tool) == bool(p.borrow))
            cost += max(1, len(p.groups))
        need(cost <= 32 and self.tick + cost <= 128)
        return [self.build(a, *args) for args in calls]

    def prepare(self, *args):
        from copy import deepcopy
        args = deepcopy(args)
        self.action(*args, preview=True)
        ticket = len(self.trace)
        epochs = {k: self.rows[k]['epoch'] for k in args[2:] if type(k) is str and k in self.rows}
        if args[1] == 'process':
            assembly = self.rows[args[2]]
            slot = self.book[assembly['ref']].mill[0]
            work = assembly['parts'][str(slot)]
            epochs[work] = self.rows[work]['epoch']
        self.tickets[ticket] = (args, epochs)
        self.record('prepare', args[0], [ticket, args[1:], epochs])
        return ticket

    def commit(self, ticket):
        need(ticket in self.tickets)
        args, epochs = self.tickets.pop(ticket)
        need(all(self.rows[k]['epoch'] == version for k, version in epochs.items()))
        return self.action(*args)

    def action(self, a, op, key, arg=None, preview=False):
        if op == 'walk':
            key = cell_of(key)
        if op in ('drop', 'place'):
            arg = cell_of(arg)
        need(a in self.pos and (op == 'items' or self.tick < 128))
        changed = []
        result = None
        if op == 'walk':
            need(self.near(a, key) and not self.blocks(key, 'solid'))
            if not preview:
                self.pos[a] = key
        else:
            # Local owners can change grants on a known stored or mounted ID.
            if ((op in RIGHTS or op == 'revoke') and key in self.rows
                    and self.rows[key]['loc'][0] in ('part', 'inside', 'load')):
                r = self.rows[key]
                need(r['owner'] == a and self.near(a, self.at(r['loc'][1])))
            else:
                r = self.check(a, key, 'read' if op == 'items' else 'use')
            changed.append(key)
            if op in RIGHTS or op == 'revoke':
                need(r['owner'] == a and arg in self.pos)
                if not preview:
                    if op == 'revoke':
                        r['epoch'] += 1
                    for field in RIGHTS:
                        if op == field and arg not in r[field]:
                            r[field].append(arg)
                        if op == 'revoke' and arg in r[field]:
                            r[field].remove(arg)
            elif op in ('drop', 'place', 'lift', 'give'):
                need(r['owner'] == a)
                if op == 'give':
                    need(arg in self.pos and self.near(a, self.pos[arg]) and r['loc'] == ('hand', a))
                    if not preview:
                        r.update(owner=arg, loc=('hand', arg), epoch=r['epoch']+1, **{f: [] for f in RIGHTS})
                elif op == 'lift':
                    need(r['loc'][0] in ('ground', 'fixed'))
                    if not preview:
                        r['loc'] = ('hand', a)
                else:
                    need(self.near(a, arg) and r['loc'][0] == 'hand')
                    if op == 'place':
                        need('ref' in r and not self.installed(arg) and arg not in self.pos.values())
                    if not preview:
                        r['loc'] = ('fixed' if op == 'place' else 'ground', arg)
            else:
                need('ref' in r)
                p = self.book[r['ref']]
                members = r['parts']
                full = len(members) == len(p.inputs)
                if op == 'detach':
                    need(r['owner'] == a and arg in members.values())
                    remove = [i for i, k in members.items() if k == arg]
                    if p.load and any(str(i) in remove for i in p.load[1:]) and str(p.load[0]) in members:
                        remove.append(str(p.load[0]))
                    remaining = {i: k for i, k in members.items() if i not in remove}
                    need(len(self.contents(key)) <= self.capacity(dict(r, parts=remaining), p))
                    need(not (self.contents(key) and p.gate))
                    need(all(self.near(a, self.pos[self.rows[members[i]]['owner']]) for i in remove))
                    if not preview:
                        for i in remove:
                            child = members.pop(i)
                            changed.append(child)
                            self.rows[child]['loc'] = ('hand', self.rows[child]['owner'])
                            self.rows[child].pop('socket', None)
                        if not members:
                            r['loc'] = ('spent', None)
                else:
                    need(r['loc'][0] == 'fixed')
                    if op == 'process':
                        need(p.mill)
                        parts = p.mill[2]
                        self.capability(a, arg, key, parts)
                        if not preview:
                            return self._partition(a, arg, key, parts)
                    elif op == 'shift':
                        need(full and p.gate and 'gate' in self.enabled)
                        if not preview:
                            moved = members[str(p.gate[0])]
                            self.rows[moved]['socket'] ^= 1
                            changed.append(moved)
                    else:
                        need(p.seats and op in ('put', 'take', 'items'))
                        if p.gate and 'gate' in self.enabled:
                            need(full and
                                 self.rows[members[str(p.gate[0])]].get('socket', 0) == 0)
                        ids = self.contents(key)
                        cap = self.capacity(r, p)
                        if op == 'items':
                            result = (tuple(ids), cap)
                            changed = []
                        elif op == 'put':
                            need(len(ids) < cap and self.check(a, arg)['loc'] == ('hand', a))
                            need('ref' not in self.rows[arg] or not self.book[self.rows[arg]['ref']].groups)
                            if not preview:
                                self.rows[arg]['loc'] = ('inside', key)
                                changed.append(arg)
                        else:
                            need(arg in ids)
                            authorize(self.rows[arg], a, 'transfer')
                            if not preview:
                                item = self.rows[arg]
                                item['loc'] = ('hand', a)
                                if item['owner'] != a:
                                    item.update(owner=a, epoch=item['epoch']+1, **{f: [] for f in RIGHTS})
                                changed.append(arg)
        if not preview:
            self.record(op, a, [key, arg], changed, op != 'items', result)
        return result
