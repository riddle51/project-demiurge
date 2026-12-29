"""A1 external predicates. See FREEZE.md. Never called by a world transition."""
from collections import Counter

PROBES = (
    'split grip carry separate spent loose swapped',
    'twist unbound together locked release spent loose swapped',
    'level_return',
    'clear blocked hidden restored layers independent',
    'finite_catch',
    'lasting_sow',
    'one_cell mixed selected full reduced',
    'put closed hidden retained reopened denied',
    'two_batches boards remainder worn carried remote exhausted',
    'timed_conversion',
)
GAPS = {3: 'out_of_scope', 5: 'missing', 6: 'missing', 10: 'missing'}


def balance(records, initial):
    tokens = [token for row in records.values() for token in row['units']]
    assert Counter(tokens) == Counter(initial)
    assert len(tokens) == len(set(tokens))
    for key, row in records.items():
        seen = {key}
        while row['loc'][0] in ('part', 'inside', 'load'):
            parent = row['loc'][1]
            assert parent not in seen
            seen.add(parent)
            row = records[parent]


def made(records, inputs, outputs):
    assert outputs and len(set(outputs)) == len(outputs)
    def sources(root):
        return records[root]['units'] + [
            u for row in records.values() if row['loc'] == ('part', root)
            for u in row['units']]
    assert all(records[k]['loc'][0] in ('hand', 'fixed') and sources(k)
               for k in outputs)
    assert Counter(inputs) == Counter(u for k in outputs for u in sources(k))


def score(number, facts, omitted=None):
    assert set(facts) == set(PROBES[number - 1].split())
    assert all(type(v) is bool for v in facts.values())
    if all(facts.values()):
        return 'pass'
    return GAPS.get(number, omitted or 'interpreter_gap')
