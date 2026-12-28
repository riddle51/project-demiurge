"""No live adapter. Injected outcomes test routing only."""
from pathlib import Path
import copy
import sys
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "g16"))
from ledger import World
from gate import submit, METHODS
from observer import status

EXPECTED = ("accept","clarify","reject","accept","clarify","reject")

def declare(w, actor):
    return [dict(row,units=1) for row in w.view(actor,"local")]


class Boundary(unittest.TestCase):
    def test_no_compiler(self):
        def forbidden(*_):
            self.fail("unexpected compiler call")
        for mutation in (
            lambda w,d:d.pop(), lambda w,d:d.append(d[0]), lambda w,d:d.__setitem__(1,d[0]),
            lambda w,d:d[0].update(units=True), lambda w,d:d[1].update(units=2),
            lambda w,d:d[0].update(kind="cloth"),lambda w,d:d[0].update(id="unknown"),
            lambda w,d:d[0].update(id=declare(w,"B")[0]["id"]),
            lambda w,d:w.items.pop(d[0]["id"]),lambda w,d:w.site.update(A=3),
            lambda w,d:w.access.remove("A"),
        ):
            w=World()
            d=declare(w,"A")
            mutation(w,d)
            before=copy.deepcopy(w.__dict__)
            event=submit(w,"x","A",d,METHODS[0][1],"decision",forbidden)
            self.assertEqual(event,dict(stage="kernel_declaration",result="unavailable"))
            self.assertEqual(before,w.__dict__)

    def test_pairs(self):
        for (actor,method), verdict in zip(METHODS,EXPECTED,strict=True):
            calls=[]
            def decide(payload,arm):
                calls.append(copy.deepcopy(payload))
                args={}
                if arm=="fields" and verdict=="accept":
                    args=dict(first=payload["parameters"]["first"]["kind"],
                              second=payload["parameters"]["second"]["kind"],
                              feature="storage",slots=1,energy=2,ticks=2)
                return verdict,args
            for arm in ("fields","decision"):
                w=World()
                before=copy.deepcopy(w.__dict__)
                event=submit(w,"x",actor,declare(w,actor),method,arm,decide)
                self.assertEqual(event["verdict"],verdict)
                if verdict!="accept":
                    self.assertEqual(before,w.__dict__)
                    continue
                self.assertEqual(event["stage"],"pending")
                self.assertFalse(w.used or w.catalog)
                w.step();w.step()
                self.assertEqual(status(w,"x"),"committed")
                w.store(actor,"x",True);w.store(actor,"x",False)
                self.assertEqual((len(w.used),w.power[actor],w.tokens[actor]),(2,10,actor))
            self.assertEqual(len(calls),2)
            self.assertEqual(calls[0],calls[1])
            self.assertEqual(calls[0]["process"],method)

    def test_projection(self):
        calls=[]
        def decide(p,_):
            calls.append(p)
            return "clarify",{}
        for actor in "AB":
            w=World()
            if actor=="B":
                w.items["hidden"]=("C",2,"private")
            submit(w,"n",actor,declare(w,actor),"Make a holder.","decision",decide)
        self.assertEqual(len(calls),2)
        self.assertEqual(calls[0],calls[1])
        self.assertEqual(set(calls[0]),{"rules","purpose","parameters","process"})
        self.assertEqual(calls[0]["parameters"],dict(first=dict(kind="paper",units=1),
                                                    second=dict(kind="tape",units=1)))
        self.assertEqual(submit(w,"n","B",declare(w,"B"),"Use m15.","fields",decide)["stage"],
                         "template_domain")
        self.assertEqual(len(calls),2)

    def test_stale_and_bad_fields(self):
        w=World()
        d=declare(w,"A")
        def revoke(p,arm):
            w.access.clear()
            return "accept",{}
        self.assertEqual(submit(w,"n","A",d,METHODS[0][1],"decision",revoke)["stage"],"schedule_denied")
        w.access.add("A")
        bad=dict(first="paper",second="tape",feature="storage",slots=1,energy=0,ticks=2)
        e=submit(w,"n","A",d,METHODS[0][1],"fields",lambda *_:("accept",bad))
        self.assertEqual(e["comparison"]["checks"]["energy"],"different")
        self.assertFalse(w.jobs)
        submit(w,"n","A",d,METHODS[0][1],"decision",lambda *_:("accept",{}))
        w.site["A"]=3
        w.step();w.step()
        self.assertEqual(status(w,"n"),"commit_denied")
        self.assertFalse(w.catalog or w.used or w.products)

    def test_no_special_rule(self):
        w=World()
        # A deliberately wrong judge can still create a generic ledger item.
        e=submit(w,"n","A",declare(w,"A"),METHODS[2][1],"decision",lambda *_:("accept",{}))
        self.assertEqual(e["stage"],"pending")
        w.step();w.step()
        self.assertEqual(status(w,"n"),"committed")

if __name__=="__main__":
    unittest.main()
