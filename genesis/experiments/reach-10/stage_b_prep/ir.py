"""Untrusted bytes -> one closed, locally linked Plan. See FREEZE.md."""
import json
from deck import WORK
from world import Plan, Denied


class Invalid(ValueError):
    pass


def require(ok, message='schema'):
    if not ok:
        raise Invalid(message)


def unique(pairs):
    d = dict(pairs)
    require(len(d) == len(pairs), 'duplicate')
    return d


def reject_number(_):
    raise Invalid('number')


def parse(raw):
    require(type(raw) is bytes and 0 < len(raw) <= 4096,'bytes')
    try:
        obj = json.loads(raw.decode('utf8'), object_pairs_hook=unique,
                         parse_float=reject_number, parse_constant=reject_number)
    except (ValueError,RecursionError):
        raise Invalid('json') from None
    require(type(obj) is dict and obj.get('status') in ('accept','reject','clarify'))
    fields = {'status','reason'}
    if obj['status']=='accept':
        fields.add('definition')
    require(set(obj)==fields)
    reason = obj['reason']
    require(type(reason) is str and reason.strip() and len(reason)<=240 and reason.isprintable())
    return obj


def array(x, lo, hi):
    require(type(x) is list and lo<=len(x)<=hi)
    return x


def link(d, request):
    require(type(d) is dict and set(d)=={'version','inputs','borrow','build','methods'})
    require(type(d['version']) is int and d['version']==1)
    specs = tuple(tuple(x) for x in request['inputs'])
    scope = request['scope']
    require(d['borrow']==request['borrow'])
    def spec(x):
        k,n = array(x,2,2)
        require(type(k) is str and type(n) is int and 1<=n<=32)
        return k,n
    def ref(i):
        require(type(i) is int and 0<=i<len(specs),'reference')
        return i
    def refs(xs):
        result = tuple(ref(i) for i in array(xs,1,len(specs)))
        require(len(set(result))==len(result))
        return result
    def parts(xs):
        return tuple(spec(x) for x in array(xs,2,8))
    require(tuple(spec(x) for x in array(d['inputs'],1,6))==specs,'signature')
    build = array(d['build'],1,len(specs))
    methods = array(d['methods'],0,4)
    if len(specs)==1:
        require(not methods)
        op,i,arg = array(build[0],3,3)
        ref(i)
        if d['borrow']:
            feed,outputs,_,_ = WORK[d['borrow']]
            require(op=='split' and specs==(feed,) and parts(arg)==outputs,'work signature')
            p = Plan(specs,split=parts(arg),borrow=d['borrow'])
        else:
            require(op=='form' and arg=='flex' and specs==(('loose',2),),'ungranted form')
            p = Plan(specs,reshape=arg)
    else:
        groups = []
        for line in build:
            op,xs = array(line,2,2)
            require(op=='bind')
            groups.append(refs(xs))
        seen,kw = set(),{}
        for m in methods:
            op = array(m,2,5)[0]
            require(type(op) is str and op not in seen)
            seen.add(op)
            if op=='place':
                _,walk,sight = array(m,3,3)
                require(type(walk) is type(sight) is bool)
                require(scope=='barrier' or not (walk or sight),'scope')
                kw.update(solid=walk,opaque=sight)
            elif op=='store':
                require(scope in ('storage','enclosure'),'scope')
                seats = []
                for seat in array(array(m,2,2)[1],1,4):
                    i,deps,n = array(seat,3,3)
                    require(specs[ref(i)][0]=='bearing' and type(n) is int and 1<=n<=2)
                    seats.append((i,refs(deps),n))
                kw['seats'] = tuple(seats)
            elif op=='shift':
                _,i,j = array(m,3,3)
                require(scope=='enclosure' and specs[ref(i)][0]=='cover' and specs[ref(j)][0]=='fixture','scope')
                kw['gate'] = (i,j)
            elif op=='process':
                _,i,feed,outputs,life = array(m,5,5)
                require(scope=='processing' and specs[ref(i)][0] in WORK,'scope')
                allowed,product,mounts,rated = WORK[specs[i][0]]
                require(type(life) is int and life==rated and spec(feed)==allowed and parts(outputs)==product)
                require(all(k in [s[0] for s in specs] for k in mounts))
                kw['mill'] = (i,allowed[0],product,life)
            else:
                raise Invalid('method')
        require('place' in seen and ('shift' not in seen or 'store' in seen),'incomplete')
        p = Plan(specs,tuple(groups),**kw)
    try:
        p.link()
    except Denied:
        raise Invalid('linear binding') from None
    return p
