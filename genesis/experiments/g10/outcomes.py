"""Local tool outcomes. Only verified local non-execution is a rejection."""
def result(tick,output,reason=None):
    if type(tick) is not int or tick<0:raise ValueError("clock")
    if reason not in (None,"sensor range","time boundary"):raise ValueError("boundary")
    return dict(status="partial" if reason else "ok",tick=tick,stdout=output,stderr=reason)

def reject(tick,reason):
    if reason not in ("interval out of range","invalid expression","invalid type","invalid syntax",
                      "not permitted","invalid arguments","query limit","reading unavailable"):
        raise ValueError("not a local rejection")
    if type(tick) is not int or tick<0:raise ValueError("clock")
    return dict(status="rejected",tick=tick,stdout=None,stderr=reason)

def interval(tick,n):
    if type(n) is not int:return reject(tick,"invalid type")
    if n not in (1,2):return reject(tick,"interval out of range")
    return None

def adjacent(tick,ports,direction,distance):
    """The current rover only senses one adjacent cell. Never inspect beyond it."""
    if type(direction) is not str or type(distance) is not int:return reject(tick,"invalid type")
    if distance<=0:return reject(tick,"invalid arguments")
    key="sense."+direction
    if direction not in ("north","south","east","west") or type(ports.get(key)) is not bool:
        return reject(tick,"reading unavailable")
    return result(tick,{key:ports[key]},"sensor range" if distance>1 else None)

def observed(visible,requested,*,public_physical_end=None):
    """Format already committed readings. No scheduling, clipping or horizon discovery."""
    start=visible["initial"]["tick"]
    trace=visible["trace"]
    if type(requested) is not int or requested<=0 or not trace or len(trace)>requested:
        raise ValueError("unverified execution")
    for i,r in enumerate(trace,start):
        if r["before"]["tick"]!=i or r["after"]["tick"]!=i+1:raise ValueError("gap")
    tick=trace[-1]["after"]["tick"]
    partial=len(trace)<requested
    if partial and (type(public_physical_end) is not int or tick!=public_physical_end):
        raise ValueError("unconfirmed partial execution")
    if public_physical_end is not None and tick>public_physical_end:raise ValueError("past boundary")
    return result(tick,visible,"time boundary" if partial else None)
