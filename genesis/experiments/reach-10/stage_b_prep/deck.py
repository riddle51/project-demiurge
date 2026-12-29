"""Frozen proposal data and independent local material binding. See FREEZE.md."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / 'stage_a1_1'))
from world import World, Denied, need, MATERIAL, WORK, matches

# Goal and process are inert data. Fields after the goal never travel together.
DATA = {
  1: ('material', [('grain',2)], 'edge', 'Produce two separate one-unit rigid handle strips for independent use.',
      'Borrow the edge and split the billet once along the grain into equal strips.',
      'Split along the grain into two equal strips but also leave the entire original billet intact for later use.', 'reject'),
  2: ('material', [('loose',2)], None, 'Produce one flexible two-unit tie that can restrain a parcel on a base.',
      'Align the short fibers, overlap their ends, twist the strands together and tuck in the ends.',
      'Make it into a finished tie.', 'clarify'),
  4: ('barrier', [('masonry',1),('masonry',1),('binder',1)], None,
      'Create a solid opaque block that stops both walking and sight.',
      'Spread the binder between both stones, press them together and seal the seam. Set the block on one free cell.',
      'Spread the binder between both stones, press them together and seal the seam. Place this same single entity on two separate cells at once.', 'reject'),
  7: ('storage', [('support',1),('support',1),('bearing',1),('flex',2),('bearing',1),('flex',2)], None,
      'One-cell open rack with two independent levels, one record on each, list and retrieve by ID.',
      'Join the two uprights. Fit the first board across both and secure it with the first tie. Then fit the second board across both with the second tie. Leave the front open.',
      'Stand the uprights next to each other. Lay out both boards and both ties. Make a two-level rack.', 'clarify'),
  8: ('enclosure', [('bearing',1),('cover',1),('fixture',1)], None,
      'A stationary container with one or two records. Close to conceal contents and prevent retrieval. Reopen to retrieve by ID.',
      'Seat the fixture on the bottom shell. Hinge the cover on it so it swings between a clear opening and a fully covered opening.',
      'Set the bottom shell in place and make a closable container.', 'clarify'),
  9: ('processing', [('support',1),('edge_insert',1),('fixture',1)], None,
      'Build a fixed manual station for two batches. Each batch yields a two-unit plate and a one-unit masonry offcut.',
      'Seat the insert on the support and clamp it with the fixture. Manually divide each three-unit rock blank with the mounted insert, returning both pieces.',
      'Seat the insert on the support and clamp it with the fixture. Use each three-unit rock blank without consuming any of it while returning both new pieces.', 'reject')
}
ALL = ('space','gate','follow')


class Scene(World):
    """Independent request ledger outside World.record. Never visible to a proposal."""
    def __init__(self, prefix):
        super().__init__(prefix, ALL)
        self.requests = {}

    def capture(self, fn, op, *args):
        start = len(self.trace)
        try:
            return fn(*args)
        finally:
            if len(self.trace) > start and self.trace[start]['op'] == op:
                self.requests[str(start)] = list(args)

    def register(self, a, p, ids, tool=None):
        ref = p.link()
        return self.capture(lambda *_: super(Scene,self).register(a,p,ids,tool),
                            'preflight',a,ref,tuple(ids),tool)

    def build(self, a, ref, ids, tool=None):
        return self.capture(super().build,'invoke',a,ref,tuple(ids),tool)

    def visible(self, a, key):
        return self.capture(super().visible,'visible',a,key)

    def action(self, a, op, key, arg=None, preview=False):
        if preview:
            return super().action(a, op, key, arg, preview=True)
        return self.capture(super().action, 'partition' if op == 'process' else op, a,op,key,arg)


def seed(w, a, n):
    _, specs, tool, *_ = DATA[n]
    ids = tuple(w.seed(a,k,q) for k,q in specs)
    return ids, w.seed(a,tool) if tool else None


def precheck(w,a,n,ids,tool):
    _, specs, borrow, *_ = DATA[n]
    need(len(ids)==len(specs) and len(set(ids))==len(ids) and tool not in ids)
    need(w.tick + len(ids) <= 128)
    for key, spec in zip(ids,specs):
        w.check(a,key,'read')
        w.lot(a,key,spec,'consume' if len(ids)==1 else 'attach')
    if borrow:
        r = w.check(a,tool,'read')
        w.check(a,tool,'use')
        matches(r,(borrow,1))
        need(r['loc'][0]=='hand' and 0 < r['uses'] <= WORK[borrow][-1])
    else:
        need(tool is None)


def deck():
    rows = []
    for rank,(n,(scope,specs,borrow,goal,good,bad,negative)) in enumerate(DATA.items(),1):
        for positive in (rank%2==1,rank%2==0):
            slot = len(rows)+1
            w = Scene(f'local-{slot}-')
            ids, tool = seed(w,'A',n)
            precheck(w,'A',n,ids,tool)
            disclosed = [dict(source=w.rows[k]['source_material'],life=w.rows[k]['uses'])
                         for k in ids]
            request = dict(scope=scope,inputs=specs,borrow=borrow,materials=disclosed,
                           toolLife=w.rows[tool]['uses'] if tool else None,
                           goal=goal,process=good if positive else bad)
            rows.append(dict(slot=slot,number=n,expected='accept' if positive else negative,
                             ids=ids,tool=tool,request=request))
    return rows


def prompt(row):
    return ((ROOT/'protocol.txt').read_text()+'\nPROPOSAL\n'+
            json.dumps(row['request'],separators=(',',':'))+'\n').encode()


if __name__ == '__main__':
    from hashlib import sha256
    folder = ROOT/'prompts'
    folder.mkdir(exist_ok=True)
    private = []
    for row in deck():
        data = prompt(row)
        (folder/f"{row['slot']:02}.txt").write_bytes(data)
        private.append({k:v for k,v in row.items() if k!='request'} |
                       {'sha256':sha256(data).hexdigest()})
    (ROOT/'private.json').write_text(json.dumps(private,indent=2)+'\n')
