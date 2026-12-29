"""G21 offline material micro-world. See README.md for scope and antecedents."""
from dataclasses import dataclass
import hashlib
import json


class Denied(ValueError):
    pass


def need(value, code="unavailable"):
    if not value:
        raise Denied(code)


def wire(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True, separators=(",", ":"))


def sha(value):
    return hashlib.sha256(wire(value).encode()).hexdigest()


def strict(raw):
    def unique(pairs):
        obj = dict(pairs)
        need(len(obj)==len(pairs), "duplicate_key")
        return obj
    need(type(raw) is bytes and len(raw)<=4096, "size")
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique,
                          parse_constant=lambda _: need(False, "number"))
    except (ValueError, RecursionError) as e:
        if isinstance(e, Denied):
            raise
        raise Denied("json") from None


ROLES = ("sheet","x","y")
SIDES = ("left","right")
VERSION = "fixture/1"


@dataclass(frozen=True)
class Stock:
    form: str
    size: int
    joint: str
    flexible: bool = False

    def public(self):
        return dict(form=self.form, size=self.size, joint=self.joint, flexible=self.flexible, units=1)


@dataclass(frozen=True)
class Definition:
    stock: tuple
    build: tuple
    put: tuple
    take: tuple

    def key(self):
        return "recipe-" + sha([VERSION,[x.public() for x in self.stock],self.build,self.put,self.take])


def lower(data,stock):
    # Full conversion. No effect, callback, identifier or extra method survives unchecked.
    need(type(data) is dict and set(data)=={"build","put","take"}, "interface")
    steps=data["build"]
    need(type(steps) is list and len(steps)==3 and steps[0]==["bend","sheet"], "build")
    sides=set()
    fasteners=set()
    for op in steps[1:]:
        need(type(op) is list and len(op)==4 and op[:2]==["join","sheet"] and
             op[2] in SIDES and op[3] in ("x","y"), "join")
        sides.add(op[2])
        fasteners.add(op[3])
    need(len(sides)==len(fasteners)==2,"linearity")
    put,take=data["put"],data["take"]
    need(type(put) is list and len(put) in (1,2) and
         put[-1]==["transfer","item","caller","sheet"],"put")
    if len(put)==2:
        need(put[0] in (["require","item.mark","red"],["require","item.mark","blue"]), "guard")
    need(take==[["transfer","item","sheet","caller"]],"take")
    sheet,*parts=stock
    need(sheet.form=="sheet" and sheet.flexible and sheet.size>=3 and
         all(p.form=="fastener" and p.joint==sheet.joint and p.size>=1 for p in parts),"material")
    return Definition(stock,*(tuple(tuple(op) for op in block) for block in (steps,put,take)))


class World:
    """Host-owned. No guest access to catalog, object table, clocks or mutators."""
    def __init__(self):
        self.t=0
        self.pos={}
        self.energy={}
        self.stock={}
        self.loc={}  # each physical unit has exactly one parent
        self.read=set()
        self.write=set()
        self.marks={}
        self.shape=set()
        self.edges={}
        self.instances={}
        self.catalog={}
        self.jobs={}
        self.spent=set()
        self.trace=[]

    def supply(self,who,stock):
        need(who not in self.pos)
        self.pos[who]=0
        self.energy[who]=30
        ids=tuple(who+"."+r for r in ROLES)
        for i,p in zip(ids,stock,strict=True):
            self.stock[i]=p
            self.loc[i]=who
            self.write.add((who,i))
        for j,color in enumerate(("red","blue","red","blue","red","blue")):
            i=who+"."+str(j)
            self.loc[i]=who
            self.read.add((who,i))
            self.write.add((who,i))
            self.marks[i]=color
        return ids

    def declare(self,who,ids):
        need(type(ids) is tuple and len(ids)==3 and all(type(i) is str for i in ids)
             and len(set(ids))==3 and who in self.pos)
        need(all(i in self.stock and self.loc[i]==who and (who,i) in self.write for i in ids))
        need(ids[0] not in self.shape and self.energy[who]>=3)
        materials=tuple(self.stock[i] for i in ids)
        need(tuple(s.form for s in materials)==("sheet","fastener","fastener"))
        return materials

    def construct(self,who,ids,ref,nonce):
        need(nonce not in self.spent and ref in self.catalog)
        need(self.declare(who,ids)==self.catalog[ref].stock)
        self.spent.add(nonce)
        self.jobs[nonce]=(who,ids,ref,0)

    def advance(self):
        self.t+=1
        busy=set()
        order=list(self.jobs)
        offset=(self.t-1)%max(1,len(order))
        for nonce in order[offset:]+order[:offset]:
            who,ids,ref,pc=self.jobs.pop(nonce)
            d=self.catalog[ref]
            op=d.build[pc]
            sheet=ids[0]
            try:
                need(who not in busy)
                need(self.loc[sheet]==who and (who,sheet) in self.write and self.energy[who]>0)
                need(self.stock[sheet]==d.stock[0])
                if op[0]=="bend":
                    need(sheet not in self.shape and self.stock[sheet].flexible)
                    self.shape.add(sheet)
                    self.edges[sheet]={}
                else:
                    _,_,side,role=op
                    j=ROLES.index(role)
                    pin=ids[j]
                    need(sheet in self.shape and len(self.edges[sheet])==pc-1 and side not in self.edges[sheet])
                    need(self.loc[pin]==who and (who,pin) in self.write and self.stock[pin]==d.stock[j])
                    need(self.stock[pin].joint==self.stock[sheet].joint)
                    self.loc[pin]=sheet
                    self.edges[sheet][side]=pin
                self.energy[who]-=1
                busy.add(who)
                self.trace.append([self.t,who,*op])
                if pc==2:
                    self.instances[sheet]=ref
                else:
                    self.jobs[nonce]=(who,ids,ref,pc+1)
            except Denied:
                self.trace.append([self.t,who,"stopped",pc])
        return busy

    def capacity(self,sheet):
        if sheet not in self.shape or set(self.edges[sheet])!=set(SIDES):
            return 0
        return min(self.stock[sheet].size//3,*(self.stock[p].size for p in self.edges[sheet].values()))

    def contents(self,sheet):
        return sorted(k for k in self.marks if self.loc[k]==sheet)

    def method(self,actor,sheet,name,item):
        need(sheet in self.instances and item in self.marks and name in ("put","take"))
        owner=self.loc[sheet]
        need((actor,sheet) in self.write and self.pos.get(actor)==self.pos[owner] and
             self.energy[actor]>=1 and self.capacity(sheet)>0)
        need((actor,item) in self.write and self.loc[item]==(actor if name=="put" else sheet))
        d=self.catalog[self.instances[sheet]]
        for op in (d.put if name=="put" else d.take):
            if op[0]=="require":
                need((actor,item) in self.read)
                need(self.marks[item]==op[2],"condition_false")
            else:
                _,_,src,dst=op
                env={"caller":actor,"sheet":sheet}
                need(self.loc[item]==env[src] and (actor,item) in self.write)
                if dst=="sheet":
                    need(len(self.contents(sheet))<self.capacity(sheet))
                self.loc[item]=env[dst]
                self.energy[actor]-=1

    def tick(self,intents):
        # One bounded transfer per actor. Resolve conflicts by deterministic rotation.
        need(len({x[0] for x in intents})==len(intents),"phase")
        available=set(self.instances)
        busy=self.advance()
        queue=sorted(intents)
        offset=(self.t-1)%max(1,len(queue))
        claimed=set()
        result={}
        for actor,sheet,name,item in queue[offset:]+queue[:offset]:
            try:
                need(actor not in busy and sheet in available)
                need(item not in claimed and sheet not in claimed)
                self.method(actor,sheet,name,item)
                claimed.update((item,sheet))
                status="committed"
            except Denied as ex:
                status=str(ex)
            result[actor]=status
            self.trace.append([self.t,actor,name,sheet,item,status])
        return result

    def call(self,actor,sheet,name,item):
        return self.tick([(actor,sheet,name,item)])[actor]

    def give(self,owner,sheet,peer):
        need(not self.jobs and self.loc.get(sheet)==owner and sheet in self.instances)
        need((owner,sheet) in self.write and self.pos[owner]==self.pos[peer])
        # Explicit handover to a consenting peer. Nested units stay in place.
        self.t+=1
        self.loc[sheet]=peer
        self.write.discard((owner,sheet))
        self.write.add((peer,sheet))
        for pin in self.edges[sheet].values():
            self.write.discard((owner,pin))
        self.trace.append([self.t,owner,"give",sheet,peer])

    def detach(self,actor,sheet,side):
        need(not self.jobs and self.loc.get(sheet)==actor and (actor,sheet) in self.write)
        need(side in self.edges.get(sheet,{}) and not self.contents(sheet))
        self.t+=1
        pin=self.edges[sheet].pop(side)
        self.loc[pin]=actor
        self.write.add((actor,pin))
        self.trace.append([self.t,actor,"detach",sheet,side,pin])


class Link:
    def __init__(self,w):
        self.w=w
        self.pending={}
        self.seen=set()

    def start(self,ticket,actor,ids):
        need(ticket not in self.seen,"replay")
        self.seen.add(ticket)
        self.pending[ticket]=(actor,ids,self.w.declare(actor,ids))

    def finish(self,ticket,reply):
        need(ticket in self.pending,"ticket")
        actor,ids,stock=self.pending.pop(ticket)
        need(type(reply) is dict,"reply")
        if reply in ({"status":"reject"},{"status":"clarify"}):
            return None
        need(reply.get("status")=="accept" and set(reply)=={"status","artifact"},"reply")
        d=lower(reply["artifact"],stock)
        need(self.w.declare(actor,ids)==stock)
        ref=d.key()
        need(self.w.catalog.get(ref,d)==d,"collision")
        self.w.catalog[ref]=d
        return ref
