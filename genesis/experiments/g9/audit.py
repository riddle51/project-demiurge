"""Offline researcher view. Never connected to the model tool surface."""
import argparse
from batch import STATES,domain,check_interval,evidence,kernel,plan,seed,wire,require

def inspect_path(task,choices):
    baseline,_=plan(task)
    file=seed(task)
    initial=kernel(dict(task=task,file=file,windows=0))["now"]
    endpoints=[initial]
    trace=[]
    for n in choices:
        tick=file["tick"]
        if tick==34:
            return dict(tick=tick,state=file["state"],error="closed",allowed=[])
        check=check_interval(tick,n)
        if not check["accepted"]:
            return dict(tick=tick,state=file["state"],error=check["reason"],allowed=domain(tick))
        chunk=kernel(dict(task=task,file=file,windows=n))
        trace.extend(chunk["trace"])
        require(trace==baseline["trace"][:len(trace)],"trace")
        file=chunk["file"]
        endpoints.append(chunk["now"])
    complete=file["tick"]==34
    if complete:require(file==baseline["file"],"terminal")
    return dict(tick=file["tick"],state=file["state"],complete=complete,endpoints=endpoints,
                event_ticks=evidence(task,initial,trace),allowed=[] if complete else domain(file["tick"]))

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("task",choices=list(STATES))
    parser.add_argument("windows",type=int,nargs="*")
    args=parser.parse_args()
    print(wire(inspect_path(args.task,args.windows)))
