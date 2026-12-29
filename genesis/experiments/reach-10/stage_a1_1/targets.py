"""Hand-authored closed A1 witnesses, see FREEZE.md. No runtime identities."""
from world import Plan

GRIP = ('rigid', 1)
TIE = ('flex', 2)
STONE = ('masonry', 1)
PANEL = ('bearing', 1)
POST = ('support', 1)
HEAD = ('weighted', 1)
FAST = ('fixture', 1)
CUTS = (('plate', 2), STONE)
TARGETS = (
    Plan((('grain', 2),), split=(GRIP, GRIP), borrow='edge'),
    Plan((('loose', 2),), reshape='flex'),
    Plan((('masonry', 2),), reshape='tread'),
    Plan((STONE, STONE, ('binder', 1)), ((0, 1, 2),), solid=True, opaque=True),
    Plan((GRIP, TIE, ('terminal', 1)), ((0, 1, 2),)),
    Plan((GRIP, HEAD), ((0, 1),)),
    Plan((POST, POST, PANEL, TIE, PANEL, TIE), ((0, 1), (2, 3), (4, 5)),
         seats=((2, (0, 1, 3), 1), (4, (0, 1, 5), 1))),
    Plan((PANEL, ('cover', 1), FAST), ((0, 1, 2),), seats=((0, (2,), 2),), gate=(1, 2)),
    Plan((POST, ('edge_insert', 1), FAST), ((0, 1, 2),), mill=(1, 'rock', CUTS, 2)),
    Plan((PANEL, ('vent', 1)), ((0, 1),), seats=((0, (1,), 2),)),
)
CARRIER = Plan((('base', 1), TIE, ('parcel', 1)), ((0, 1, 2),), load=(2, 1, 0))
