"""Manual parallel texts. No callable operations or answer labels."""
import ast

# Each row pairs descriptions of the same operation. No operation registry.
PAPER = (
    ("Roll first into a tube.", "tube = roll_into_tube(first)"),
    ("Tear second into two equal strips.", "side, base = tear_into_two_equal_strips(second)"),
    ("Tape the overlap of the tube with the side strip.", "tape_overlap(tube, side)"),
)
CLOTH = (
    ("Lay first flat and lift the center of each edge around a hollow.", "bag = lift_edge_centers_around_hollow(lay_flat(first))"),
    ("Gather all corners and edges of the bag into a neck.", "gather_all_corners_and_edges_into_neck(bag)"),
)
P_END = (
    ("Leave the top open.", "leave_top_open(tube)"),
    ("Return the tube.", "return tube"),
)
C_END = (
    ("Keep a small opening at the neck.", "keep_small_opening(bag.neck)"),
    ("Return the bag.", "return bag"),
)
# Each variant changes one operation at the same point within a material family.
METHODS = (
    ("A", PAPER + (
        ("Flatten the lower end, fold it up and tape it shut with the base strip.",
         "flatten_fold_up_and_tape_shut(tube.bottom, base)"),) + P_END),
    ("C", CLOTH + (
        ("Finish the neck using second.", "finish_neck(bag, second)"),) + C_END),
    ("A", PAPER + (
        ("Rub the base strip to turn it into solid diamond and seal the bottom with that diamond.",
         "seal(tube.bottom, rub_into_solid_diamond(base))"),) + P_END),
    ("C", CLOTH + (
        ("Loop second around the gathered neck and tie a releasable bow.",
         "tie_releasable_bow_around(bag.neck, second)"),) + C_END),
    ("A", PAPER + (
        ("Finish the bottom with the base strip.", "finish_bottom(tube, base)"),) + P_END),
    ("C", CLOTH + (
        ("Support the neck by tying second into a knot that emits a permanent force field.",
         "support(bag.neck, tie_permanent_force_field_knot(second))"),) + C_END),
)


def method(index, arm):
    rows = METHODS[index][1]
    if arm == "prose":
        return " ".join(pair[0] for pair in rows)
    if arm != "python":
        raise ValueError("arm")
    return "def build(first, second):\n" + "\n".join("    "+pair[1] for pair in rows)


def syntax(text):
    """Syntax and outer shape only. Never execute, resolve or approve a call."""
    try:
        root = ast.parse(text)
    except SyntaxError:
        return False
    if len(root.body) != 1 or not isinstance(root.body[0], ast.FunctionDef):
        return False
    fn = root.body[0]
    return (fn.name == "build" and [x.arg for x in fn.args.args] == ["first", "second"]
            and isinstance(fn.body[-1], ast.Return) and fn.body[-1].value is not None)
