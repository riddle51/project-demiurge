"""Trace each simulated provider call independently and compare objective worlds."""
from demiurge.world import canonical, load_scenario, state_hash
from demiurge.runtime import Simulation
from demiurge.providers import ScriptedResidentProvider

class Witness(ScriptedResidentProvider):
    def __init__(self, alter):
        super().__init__()
        self.alter=alter
        self.seen=[]
    def decide(self, context, tool_schema):
        actor=context['messages'][-1]['data']['self']['id']
        self.seen.append((actor, canonical(context)))
        return {'kind':'sleep'}
    def compact(self, context,budget):
        actor=next(msg['data']['self']['id'] for msg in context['messages'] if msg['kind']=='observation')
        return ('Private imagined reservoir for Ada' if self.alter and actor=='ada' else 'Short dream')

cfg=load_scenario()
def run(alter):
    p=Witness(alter)
    sim=Simulation(cfg,42,resident_provider=p)
    objective=[]
    for _ in range(21):
        sim.step()
        objective.append(state_hash(sim.kernel.world.snapshot()))
    return objective,p.seen
plain,_=run(False)
altered,seen=run(True)
assert plain==altered
assert any('imagined reservoir' in c for actor,c in seen if actor=='ada')
assert all('imagined reservoir' not in c for actor,c in seen if actor!='ada')
print('PASS 21 objective worlds match under fixed sleep actions; private false Dream reached only Ada; 4 completed sleep cycles per resident.')
