"""Original offline controls for the public Workshop.run entry. See SLICE.md."""
from copy import deepcopy
import json
import unittest

from workshop import DEMO, Workshop, frozen_reply
from study import CASES, ready

MAKE = DEMO.split("if not made.ok:")[0] + "return made\n"


def proposal(index):
    _, process, goal = CASES[index]
    return ('v = self.sense()\nm = v.materials\nreturn v.workshop.make('
            + json.dumps(goal) + ', ' + json.dumps(process) + ', m[0], m[1], m[2])')


class Tests(unittest.TestCase):
    def test_exact_prompt_and_three_verdicts(self):
        for index, (stock, _, _) in enumerate(CASES):
            with self.subTest(index=index):
                prompts = []
                def compiler(text):
                    prompts.append(text)
                    return frozen_reply(text)
                s = Workshop(stock, compiler)
                initial = deepcopy(vars(s.w))
                result = s.run(proposal(index))
                self.assertEqual(prompts, [ready(index)[3]])
                if index in (2, 4):
                    self.assertEqual(result, dict(ok=False, status={2:"clarify", 4:"reject"}[index]))
                    self.assertEqual(vars(s.w), initial)
                else:
                    self.assertEqual(result["status"], "built")
                    self.assertEqual(s.w.energy["a"], 27)
                    self.assertEqual(s.w.capacity(s.ids[0]), 2 if index == 1 else 1)

    def test_argument_binding_and_execution(self):
        s = Workshop()
        w = s.w
        sheet, x, y = s.ids
        start = dict(w.loc)
        intents = []
        def observe(i):
            intents.append(i)
            if i["method"] == "take":
                self.assertEqual(w.contents(sheet), ["a.0"])
                self.assertEqual(w.energy["a"], 26)
        # Same type and size, reversed physical fasteners. No canonical substitution.
        result = s.run(DEMO.replace("m[1], m[2]", "m[2], m[1]"), observe)
        self.assertEqual([i["args"] for i in intents[1:]], [["i1"], ["i0"], ["i0"]])
        self.assertTrue(all(i["carrier"] == "m0" for i in intents[1:]))
        self.assertEqual(w.edges[sheet], {"right": x, "left": y})
        self.assertEqual([row[2] for row in w.trace], ["bend","join","join","put","put","take"])
        self.assertEqual([r["status"] for r in result], ["condition_false","committed","committed"])
        self.assertEqual(w.loc, {**start, x: sheet, y: sheet})
        self.assertEqual((w.t, w.energy["a"], s.requests), (6, 25, 1))

    def test_declaration_failures_never_reach_compiler(self):
        for replacement in ('m[1]', '"unknown"', 'v.items[0]', 'm[2]'):
            with self.subTest(replacement=replacement):
                s = Workshop()
                if replacement == "m[2]":
                    s.w.write.remove(("a", s.ids[2]))
                initial = deepcopy(vars(s.w))
                self.assertFalse(s.run(MAKE.replace("m[2]", replacement))["ok"])
                self.assertEqual(s.requests, 0)
                self.assertEqual(vars(s.w), initial)

    def test_changed_process_and_invalid_artifact(self):
        prompts = []
        def compiler(text):
            prompts.append(text)
            return frozen_reply(text)
        s = Workshop(compiler=compiler)
        self.assertEqual(s.run(MAKE.replace("Bend", "Tear"))["status"], "clarify")
        self.assertIn("Tear the sheet", prompts[0])
        self.assertEqual(s.w.instances, {})

        def invalid(text):
            reply = frozen_reply(text)
            reply["artifact"]["build"][2][-1] = "y"  # use one fastener twice
            return reply
        s = Workshop(compiler=invalid)
        initial = deepcopy(vars(s.w))
        self.assertFalse(s.run(MAKE)["ok"])
        self.assertEqual(vars(s.w), initial)

    def test_revocation_before_compiler_returns(self):
        def revoke(prompt):
            s.w.write.remove(("a", s.ids[1]))
            return frozen_reply(prompt)
        s = Workshop(compiler=revoke)
        initial = deepcopy(vars(s.w))
        initial["write"].remove(("a", s.ids[1]))
        self.assertEqual(s.run(MAKE), dict(ok=False, status="unavailable"))
        self.assertEqual(s.requests, 1)
        self.assertEqual(vars(s.w), initial)
        self.assertFalse(s.link.pending)

    def test_revoke_after_yield(self):
        for revoked in ("a.sheet", "a.0"):
            with self.subTest(revoked=revoked):
                s = Workshop()
                def revoke(i):
                    if i["method"] == "take":
                        s.w.write.remove(("a", revoked))
                result = s.run(before=revoke)
                self.assertTrue(result[1]["ok"])
                self.assertEqual(result[2], dict(ok=False, status="unavailable"))
                self.assertEqual(s.w.contents(s.ids[0]), ["a.0"])
                self.assertEqual((s.w.t, s.w.energy["a"]), (6, 26))

    def test_fresh_vm_rediscovery_and_forged_target(self):
        s = Workshop()
        self.assertTrue(s.run(MAKE)["ok"])
        s.run('v = self.sense()\nreturn v.tools[0].put(v.items[0])')
        self.assertEqual(s.w.contents(s.ids[0]), ["a.0"])
        initial = deepcopy(vars(s.w))
        # A physical ID is not a session reference.
        self.assertFalse(s.run('return self.sense().tools[0].take("a.0")')["ok"])
        self.assertEqual(vars(s.w), initial)
        self.assertEqual(s.requests, 1)


if __name__ == "__main__":
    unittest.main()
