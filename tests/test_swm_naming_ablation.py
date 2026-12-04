import json
import unittest

from tools.swm_naming_ablation import ARMS, CARDS, fixture, produce, render, score


class NamingDeckTests(unittest.TestCase):
    def test_all_pairs_round_trip_and_keep_public_labels(self):
        deck = produce()
        self.assertEqual(len(deck["cases"]), 36)
        self.assertEqual({(row["card"], row["arm"]) for row in deck["cases"]},
                         {(card, arm) for card in CARDS for arm in ARMS})
        self.assertTrue(all(row["oracle"]["canonical_correct"] for row in deck["cases"]))
        self.assertEqual(deck["http_attempts"], 0)
        self.assertEqual(deck["model_recognition"], "NOT RUN")
        for card in CARDS:
            item_properties = []
            for arm in ARMS:
                packet = fixture(card, arm)[-2]
                observation = json.loads(packet["messages"][1]["content"])["messages"][-1]["data"]
                item_properties.append([{k: v for k, v in item.items() if k != "id"}
                                        for item in observation["items"]])
            self.assertTrue(all(item_properties[0] == values for values in item_properties))

    def test_candidate_collisions_and_fixed_suffix_boundary(self):
        deck = produce()
        self.assertTrue(all(deck["adversarial_collisions"][arm] for arm in ("N3", "N4", "N5")))
        self.assertFalse(any(deck["adversarial_collisions"][arm] for arm in ("N0", "N1", "N2")))
        reference = "i_field_marker7_0123abcd"
        self.assertEqual([render(reference, arm)[-8:] for arm in ARMS], ["0123abcd"] * 6)
        self.assertEqual(render(reference, "N2"), "iFieldMarker70123abcd")

    def test_no_correction_and_kernel_controls_exact_wrong_targets(self):
        kernel, view, mapping, _, _, _, _, expected = fixture("similar_resources", "N1")
        expected_id = expected["resource"]
        unknown = score("similar_resources", "N1", {**expected, "resource": expected_id.upper()})
        self.assertEqual(unknown["literal_error"], "case")
        self.assertFalse(unknown["legal"])
        aliases = {canonical: alias for alias, canonical in mapping.items()}
        alternatives = [row["id"] for row in view["resources"] if row["type"] == "wood"
                        and aliases[row["id"]] != expected_id]
        wrong = score("similar_resources", "N1", {**expected, "resource": aliases[alternatives[0]]})
        self.assertTrue(wrong["same_type_wrong_target"])
        self.assertTrue(wrong["unintended_world_effect"])
        self.assertEqual(wrong["stop"], "wrong_target_effect")
        hidden = next(kernel.visible_resource(resource)["id"] for resource in kernel.world.resources.values()
                      if resource.position == (9, 8))
        denied = score("similar_resources", "N1", {**expected, "resource": aliases[hidden]})
        self.assertEqual(denied["result"], {"ok": False, "reason": "inaccessible"})
        self.assertFalse(denied["unintended_world_effect"])

    def test_authored_messages_and_notes_keep_case_and_separators(self):
        for card in ("copy", "shared", "delayed"):
            for arm in ARMS:
                *_, request, expected = fixture(card, arm)
                expected_id = expected.get("resource", expected.get("item"))
                payload = json.loads(request["messages"][1]["content"])
                messages = payload["messages"]
                self.assertNotIn(expected_id, payload["task"])
                if card == "delayed":
                    note = next(row["data"]["result"]["inscription"] for row in messages
                                if row["kind"] == "feedback" and "inscription" in row["data"]["result"])
                    self.assertIn(expected_id, note["text"])
                    self.assertEqual(payload["dream"], "I read a marker reminder before resting.")
                else:
                    self.assertIn(expected_id, next(row["data"]["text"] for row in messages if row["kind"] == "heard"))
