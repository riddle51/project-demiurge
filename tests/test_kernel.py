from copy import deepcopy
import unittest

from demiurge.kernel import Kernel
from demiurge.world import load_scenario


class KernelTests(unittest.TestCase):
    def setUp(self):
        self.kernel = Kernel(load_scenario(), 42)
        self.world = self.kernel.world
        self.ada = self.world.residents["ada"]
        self.bo = self.world.residents["bo"]

    def act(self, resident, kind, **fields):
        self.kernel.begin_tick()
        return self.kernel.settle(resident, {"kind": kind, **fields}, self.kernel.observation(resident))

    def test_local_actions_hide_distinct_causes(self):
        hidden = self.kernel.new_item("note", "Note", 1, 1, position=(8, 8),
                                      capabilities=({"kind": "inscription", "chars": 10},))
        for kind in ("inspect", "read", "take"):
            with self.subTest(kind=kind):
                absent = self.act(self.ada, kind, item="missing")
                denied = self.act(self.ada, kind, item=hidden.id)
                self.assertEqual(denied, absent)
                self.assertEqual(denied, {"ok": False, "reason": "inaccessible"})
        refused = self.act(self.ada, "speak", to="cai", text="secret")
        self.assertEqual(refused["reason"], "inaccessible")
        self.assertFalse(self.kernel.messages)

    def test_read_only_reveals_authored_text_after_explicit_action(self):
        note = "i000005"
        self.assertTrue(self.act(self.ada, "write", item=note, text="There are dragons.")["ok"])
        self.assertNotIn("dragons", str(self.kernel.observation(self.bo)))
        result = self.act(self.bo, "read", item=note)
        self.assertEqual(result["inscription"], {"author": "ada", "text": "There are dragons.", "tick": 1})
        self.assertEqual(self.world.items[note].type, "field_note")
        self.assertNotIn("dragon", self.world.rules)

    def test_competing_for_last_resource_with_common_snapshot(self):
        resource = self.world.resources[(3, 2), "food"]
        resource.amount = 1
        resource.regen_every = 0
        self.kernel.begin_tick()
        ready = self.kernel.ready()
        observations = {resident.id: self.kernel.observation(resident) for resident in ready}
        pick = {"kind": "gather", "position": [3, 2], "resource": "food"}
        results = [self.kernel.settle(resident, pick, observations[resident.id]) for resident in ready[:2]]
        self.assertTrue(results[0]["ok"])
        self.assertEqual(results[0]["item"]["qty"], 1)
        self.assertEqual(results[1]["reason"], "depleted")
        self.assertEqual(resource.amount, 0)
        self.assertEqual(sum(item.qty for item in self.world.items.values() if item.type == "food"), 9)
        self.kernel.verify()

    def test_same_tick_dropped_item_was_not_visible_in_start_snapshot(self):
        note = self.world.items["i000005"]
        self.kernel.transfer(note, holder="ada")
        self.kernel.begin_tick()
        seen = {resident.id: self.kernel.observation(resident) for resident in (self.ada, self.bo)}
        self.assertTrue(self.kernel.settle(self.ada, {"kind": "drop", "item": note.id}, seen["ada"])["ok"])
        self.assertEqual(self.kernel.settle(self.bo, {"kind": "take", "item": note.id}, seen["bo"])["reason"],
                         "inaccessible")
        self.assertTrue(self.act(self.bo, "take", item=note.id)["ok"])
        self.assertTrue(self.act(self.bo, "give", item=note.id, to="ada")["ok"])
        self.assertEqual(note.holder, "ada")
        self.assertIsNone(note.position)

    def test_water_move_and_invalid_position_are_refused(self):
        self.ada.position = (5, 3)
        self.assertEqual(self.act(self.ada, "move", position=[6, 3])["reason"], "unreachable")
        self.assertEqual(self.act(self.ada, "move", position=[True, 3])["reason"], "invalid_action")
        self.assertEqual(self.ada.position, (5, 3))

    def test_sleep_blocks_other_actions_until_completion(self):
        self.ada.fatigue = 30
        result = self.act(self.ada, "sleep")
        self.assertEqual(result["due"], 6)
        blocked = self.act(self.ada, "eat", item="i000001")
        self.assertEqual(blocked["reason"], "not_ready")
        for _ in range(4):
            self.kernel.begin_tick()
        self.assertEqual(self.kernel.sleep_wakes, [("ada", False)])
        self.assertEqual(self.ada.fatigue, 1)
        self.assertEqual(self.world.items["i000001"].qty, 2)

    def test_starvation_drops_held_items_in_a_no_food_scenario(self):
        config = deepcopy(self.kernel.config)
        config["body"]["starvation"] = 3
        config["resources"] = [entry for entry in config["resources"] if entry["type"] != "food"]
        config["initial_food_per_resident"] = 0
        kernel = Kernel(config, 42)
        note = kernel.world.items["i000001"]
        kernel.transfer(note, holder="ada")
        for _ in range(3):
            kernel.begin_tick()
        self.assertFalse(kernel.world.residents["ada"].alive)
        self.assertEqual(note.position, (2, 2))
        self.assertFalse(kernel.ready())
        kernel.verify()

    def test_settlement_ignores_reverse_arrival_order_of_ready_actions(self):
        def outcome(reverse):
            kernel = Kernel(load_scenario(), 42)
            resource = kernel.world.resources[(3, 2), "food"]
            resource.amount, resource.regen_every = 1, 0
            kernel.begin_tick()
            kernel.begin_tick()
            ready = kernel.ready()
            seen = {actor.id: kernel.observation(actor) for actor in ready}
            action = {"kind": "gather", "position": [3, 2], "resource": "food"}
            arrivals = ("bo", "ada") if reverse else ("ada", "bo")
            plans = {actor: (action, False) for actor in arrivals}
            result = list(kernel.settle_ready(plans, seen))
            self.assertEqual(result[0][0], "bo")  # Tick 2 rotates the first claim to Bo.
            self.assertTrue(result[0][-1]["ok"])
            self.assertEqual(result[1][-1]["reason"], "depleted")
            return result, kernel.world.snapshot()

        self.assertEqual(outcome(False), outcome(True))

    def test_invalid_scene_does_not_silently_overwrite_residents_or_nodes(self):
        for key in ("residents", "resources"):
            with self.subTest(key=key):
                config = load_scenario()
                config[key].append(deepcopy(config[key][0]))
                with self.assertRaisesRegex(ValueError, "invalid scenario"):
                    Kernel(config, 42)
