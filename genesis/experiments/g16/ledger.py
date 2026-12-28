"""G16 isolated deterministic ledger. No language execution or product callbacks."""
from dataclasses import dataclass
import hashlib
import json


class Denied(ValueError):
    pass


def need(condition):
    if not condition:
        raise Denied("unavailable")


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=True, separators=(",", ":")).encode()).hexdigest()


@dataclass(frozen=True)
class Recipe:
    materials: tuple
    process: str
    feature: str
    slots: int
    energy: int
    ticks: int

    def key(self):
        return (1, self.materials, self.process, self.feature, self.slots, self.energy, self.ticks)


def validate(materials, process, args):
    need(type(process) is str and 0<len(process.strip())<=480 and process.isascii())
    need(set(args)=={"first","second","feature","slots","energy","ticks"})
    need((args["first"],args["second"])==materials)
    need(all(type(args[k]) is int for k in ("slots","energy","ticks")))
    need((args["feature"],args["slots"],args["energy"],args["ticks"])==("storage",1,2,2))
    # Exact ordered text, except trailing line whitespace and surrounding blank lines.
    text="\n".join(row.rstrip() for row in process.splitlines()).strip("\n")
    return Recipe(materials,text,"storage",1,2,2)


@dataclass(frozen=True)
class Job:
    who: str
    ids: tuple
    recipe: Recipe
    due: int
    ref: str


class World:
    def __init__(self, short=lambda r:"storage-"+digest(r.key())[:20]):
        self.short=short
        self.t=0
        self.power={a:12 for a in "ABC"}
        self.site={a:i for i,a in enumerate("ABC")}
        self.items={}
        self.kits={}
        self.catalog={}
        self.jobs={}
        self.done={}
        self.products={}
        self.access=set("ABC")
        self.used=set()
        self.tokens={a:a for a in "ABC"}
        for a in "ABC":
            for batch in ("local","copy","fixture","repeat","probe","vague","spare"):
                kinds=("cloth","cord") if a=="C" and batch in ("local","copy") else ("paper","tape")
                self.kits[a,batch]=[]
                for kind in kinds:
                    ident="m%02d"%(len(self.items)+1)
                    self.items[ident]=(a,self.site[a],kind)
                    self.kits[a,batch].append(ident)

    def view(self,a,batch):
        need(a in self.access)
        return [dict(id=k,kind=v[2]) for k,v in self.items.items()
                if k in self.kits[a,batch] and v[:2]==(a,self.site[a])]

    def check(self,a,ids):
        need(a in self.access and len(ids)==2 and len(set(ids))==2)
        need(all(k in self.items and self.items[k][:2]==(a,self.site[a]) for k in ids))
        return tuple(self.items[k][2] for k in ids)

    def schedule(self,nonce,a,ids,*,process=None,args=None,reference=None):
        need(nonce not in self.jobs and nonce not in self.done)
        types=self.check(a,ids)
        if reference is None:
            r=validate(types,process,args)
            ref=self.short(r)
        else:
            need(process is None and args is None and reference in self.catalog)
            ref=reference
            r=self.catalog[ref]
            need(r.materials==types)
        need(self.power[a]>=r.energy)
        self.jobs[nonce]=Job(a,tuple(ids),r,self.t+r.ticks,ref)

    def commit(self,key,j):
        a,r=j.who,j.recipe
        need(self.check(a,j.ids)==r.materials and self.power[a]>=r.energy)
        existing=self.catalog.get(j.ref)
        need(existing is None or existing==r)
        # No intervening operation after checks, no hold while waiting.
        for k in j.ids:
            del self.items[k]
            self.used.add(k)
        self.power[a]-=r.energy
        self.catalog[j.ref]=r
        self.products[key]=(a,self.site[a],j.ref,[])
        return dict(owner=a,ref=j.ref,reused=existing is not None,consumed=list(j.ids),
                    tick=self.t,energy=self.power[a],definition=digest(r.key()))

    def step(self):
        self.t+=1
        for k,j in list(self.jobs.items()):
            if j.due>self.t:continue
            try:self.done[k]=self.commit(k,j)
            except Denied:self.done[k]=None
            del self.jobs[k]

    def store(self,a,key,put):
        need(key in self.products and a in self.access)
        owner,site,ref,contents=self.products[key]
        need((a,self.site[a])==(owner,site) and self.catalog[ref].feature=="storage")
        if put:
            need(a in self.tokens and len(contents)<self.catalog[ref].slots)
            contents.append(self.tokens.pop(a))
        else:
            need(a not in self.tokens and len(contents)==1)
            self.tokens[a]=contents.pop()
        self.step()
