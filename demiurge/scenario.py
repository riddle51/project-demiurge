"""Check scene configuration before constructing objective state."""

from .actions import MAX_TEXT, WORLD_VERSIONS, action_specs, valid_id, valid_position
from .world import MATERIALS, TERRAIN


def whole(value, minimum=0):
    return type(value) is int and value >= minimum


def require(condition, problem):
    if not condition:
        raise ValueError(f"invalid scenario: {problem}")


def validate(config):
    version = config.get("world_model_version", 1)
    require(type(version) is int and version in WORLD_VERSIONS, "world model version")
    deferred = config.get("deferred_craft_settlement", False)
    require(type(deferred) is bool, "deferred_craft_settlement")
    require(not deferred or version > 1, "deferred_craft_settlement requires SWM v2+")
    layout = config["map"]
    terrain = config["terrain"]
    require(isinstance(config["name"], str) and bool(config["name"].strip()), "name")
    require(isinstance(terrain, dict) and all(
        isinstance(key, str) and len(key) == 1 and isinstance(value, str) and value in TERRAIN
        for key, value in terrain.items()
    ), "terrain legend")
    require(isinstance(layout, list) and bool(layout) and isinstance(layout[0], str) and bool(layout[0])
            and all(isinstance(row, str) and len(row) == len(layout[0])
                    and all(symbol in terrain for symbol in row) for row in layout), "rectangular map")

    def passable(position):
        if not valid_position(position):
            return False
        x, y = position
        return 0 <= y < len(layout) and 0 <= x < len(layout[0]) and terrain[layout[y][x]] != "water"

    residents = config["residents"]
    require(isinstance(residents, list) and bool(residents), "residents")
    resident_ids = set()
    for resident in residents:
        require(valid_id(resident["id"]) and resident["id"] not in resident_ids
                and passable(resident["position"]), "resident identity or position")
        resident_ids.add(resident["id"])

    resources = config["resources"]
    require(isinstance(resources, list), "resources")
    locations = set()
    for row in resources:
        require(passable(row["position"]) and isinstance(row["type"], str)
                and row["type"] in MATERIALS, "resource identity or position")
        key = tuple(row["position"]), row["type"]
        require(key not in locations, "duplicate resource cell and type")
        locations.add(key)
        require(all(whole(row[field]) for field in ("initial", "jitter", "max", "regen_every", "regen_amount"))
                and row["initial"] + row["jitter"] <= row["max"], "resource quantity or regeneration")
    note = config.get("initial_note")
    if note is not None:
        require(passable(note["position"]) and whole(note["chars"], 1) and note["chars"] <= MAX_TEXT,
                "initial note")

    require(whole(config["visibility"], 1) and whole(config["contact"]) and whole(config["communication"]),
            "interaction radii")
    require(whole(config["initial_food_per_resident"]) and whole(config["base_capacity"], 1)
            and config["initial_food_per_resident"] <= config["base_capacity"], "initial food or capacity")
    require(config["gather_amount"].keys() == MATERIALS and all(
        whole(quantity, 1) for quantity in config["gather_amount"].values()
    ), "gather amounts")
    body = config["body"]
    require(all(whole(body[field]) for field in ("hunger_per_tick", "fatigue_per_tick"))
            and all(whole(body[field], 1) for field in ("starvation", "food_recovery", "sleep_recovery", "max_fatigue")),
            "body parameters")
    require(config["durations"].keys() == action_specs(version).keys()
            and all(whole(duration, 1) for duration in config["durations"].values()), "action durations")
