// UI-only projections of a committed Session view. These helpers may read the existing
// World/VM interfaces. They do not replay, advance, predict, or edit a world.
(function(G){
  "use strict";
  const {World:W,VM}=G;
  // Display vocabulary only. Preserve serialized names, IDs and event text.
  const names=Object.freeze({...W.NAMES,rover:"移动装置"});
  const eventNames={
    origin:"创世",edit:"干预",light:"灯光",move:"移动",blocked:"受阻",empty:"耗尽",
    process:"结束",fault:"故障",save:"写卡",load:"安装",refused:"拒绝"
  };
  const groups={
    attention:["fault","empty","refused","blocked"],card:["save","load","refused"],
    power:["light","empty"],move:["move","blocked"],edit:["edit"]
  };
  const edits={program:"安装程序",restart:"重启进程",power:"调整能量",add:"放置实体",remove:"移除实体",move:"重定位",terrain:"地形编辑"};
  const stages={ready:"就绪",unpowered:"断电",yield:"已让出",budget:"时间片用尽",fault:"异常",done:"已结束"};
  const mats=["空气","草地","泥土","岩层","砂砾","水","积雪","红土"];
  function local(s,a){
    if(!a?.proc)return null;
    // The same pre-slice input surface exposed by this version of LOGOS.
    // No nearby objects, source, IDs, or observer metadata in this projection.
    return {read:W.inputs(s,a),write:VM.fields(a.kind).write};
  }
  // A selected supply can be empty. A unique adjacent card can be blank.
  // Both links describe topology, independently of actions in the event log.
  function connections(s){
    const links=[];
    for(const actor of s.entities){
      if(!actor.proc)continue;
      const cell=actor.kind==="lamp"?W.power(s,actor):null;
      const card=W.adjacentCard(s,actor);
      if(cell)links.push({actor,peer:cell,kind:"cell"});
      if(card)links.push({actor,peer:card,kind:"card"});
    }
    return links;
  }
  function overview(s){
    const counts={},processes={},issues=[];
    let total=0,capacity=0,lights=0,travel=0;
    for(const a of s.entities){
      counts[a.kind]=(counts[a.kind]||0)+1;
      // Count the actual banks, never the power each lamp happens to read.
      if(a.capacity){total+=a.energy;capacity+=a.capacity;}
      if(a.light)lights++;
      if(a.travel)travel+=a.travel;
      if(a.proc)processes[a.proc.status]=(processes[a.proc.status]||0)+1;
      const flags=[];
      if(a.proc?.status==="fault")flags.push("程序故障");
      if(a.kind==="lamp"&&!a.cell)flags.push("未接电池");
      else if(a.proc?.status==="unpowered")flags.push("断电");
      if(a.kind==="cell"&&!a.energy)flags.push("电量耗尽");
      if(a.copyFailed)flags.push("读写失败");
      if(a.blocked)flags.push("阻挡标志已置位");
      if(flags.length)issues.push({id:a.id,flags});
    }
    return {counts,processes,issues,total,capacity,lights,travel};
  }
  function variables(s,a){
    return {"world.time":s.tick,"world.seed":s.seed,"world.spent":s.spent,
      ...(a?{"self.x":a.x,"self.y":a.y,"self.z":a.z}:{}),
      ...(a?.capacity?{"self.energy":a.energy,"self.capacity":a.capacity}:{}),
      ...(a?.proc?{...W.inputs(s,a),...a.proc.locals}:{})};
  }
  function testCondition(s,id,expression){
    const a=id?W.get(s,id):null;
    if(id&&!a)throw Error("跟踪对象已不在这一拍，条件暂停已取消");
    const answer=VM.inspect(expression,variables(s,a));
    if(typeof answer!=="boolean")throw Error("条件需要返回布尔值，例如 world.time >= 100");
    return answer;
  }
  function matchEvent(s,{kind,id},previousSerial){
    const hit=s.events.find(e=>e.seq>previousSerial&&e.tick===s.tick&&
      (e.kind===kind||kind==="attention"&&groups.attention.includes(e.kind))&&
      (!id||e.id===id||e.card===id));
    if(hit)return hit;
    if(s.events[0]?.seq>previousSerial+1)throw Error("本拍超出最近事件窗口，已暂停，无法排除遗漏");
    if(id&&!W.get(s,id))throw Error("跟踪对象已移除，已取消条件暂停");
    return null;
  }
  function cue(s,id){
    return s.events.findLast(e=>e.tick===s.tick&&(e.id===id||e.card===id)&&
      !["origin","move"].includes(e.kind));
  }
  function report(s,id,hit){
    // Scope each caption to a committed event. Prefer the stopping record,
    // a just-applied edit, then a notable outcome over routine movement.
    const now=[];
    for(let i=s.events.length-1;i>=0&&s.events[i].tick===s.tick;i--)now.push(s.events[i]);
    const event=now.find(e=>e.seq===hit?.seq)||now.find(e=>e.kind==="edit")||now.find(e=>groups.attention.includes(e.kind))||
      now.find(e=>e.kind!=="move")||now.find(e=>e.id===id)||now[0];
    const scope=!event||event.kind==="origin"?"全局观察":event.kind==="edit"?"研究者干预":"装置结算";
    // Only pair a light event with its actual supply, on this tick, before
    // any intervention could have changed that connection. No inferred cause.
    const light=event?.kind==="empty"&&!now.some(e=>e.kind==="edit")?
      now.find(e=>e.kind==="light"&&W.get(s,e.id)?.cell===event.id):undefined;
    return {event,scope,light,others:Math.max(0,now.length-(light?2:1))};
  }
  function filterEvents(events,{group="all",id=null,query=""}={}){
    const q=query.trim().toLowerCase(),byTick=/^t[0-9]+$/.test(q);
    return events.filter(e=>{
      if(id&&e.id!==id&&e.card!==id)return false;
      if(group!=="all"&&!groups[group].includes(e.kind)&&
         !(group==="power"&&e.op==="power")&&!(group==="move"&&e.op==="move"))return false;
      if(byTick)return e.tick===Number(q.slice(1));
      return !q||[e.kind,eventNames[e.kind],e.id,e.card,e.message].join(" ").toLowerCase().includes(q);
    }).reverse();
  }
  // Only explicit links in events count. Never attribute an effect merely to a prior
  // edit, a nearby entity or the client's last selected object.
  function related(events,event){
    const card=event.card;
    const transfers=card?events.filter(e=>e.card===card&&e.seq!==event.seq):[];
    const sameTick=events.filter(e=>e.tick===event.tick&&e.seq!==event.seq);
    const preceding=event.id?events.filter(e=>e.id===event.id&&e.seq<event.seq).at(-1):null;
    return {transfers,sameTick,preceding};
  }
  function snapshot(view,a){
    if(!a?.id)return null;
    const s=view.state,b=W.power(s,a),p=a.proc;
    const values={位置:[a.x,a.y,a.z].join(" · ")};
    if(b?.capacity)values["能量"]=b.energy+" / "+b.capacity;
    if(a.kind==="rover"){values["累计步数"]=a.travel;values["阻挡标志"]=a.blocked;}
    if(a.kind==="lamp"){values["光源"]=a.light?"点亮":"熄灭";values["供电"]=a.cell||"未连接";}
    if(a.kind==="card")values["写入"]=a.program?"T"+a.program.tick+" · "+a.program.author:"空白";
    if(p) {
      values["程序"]=stages[p.status];values.PC=p.pc;values["累计指令"]=p.steps;
      for(const [name,v] of Object.entries(p.locals))values["局部 "+name]=v;
    }
    return {id:a.id,branch:view.id,tick:s.tick,revision:s.revision,values,source:p?.source??a.program?.source};
  }
  function compare(pin,next){
    if(!pin||pin.id!==next?.id)return [];
    const keys=new Set([...Object.keys(pin.values),...Object.keys(next.values)]);
    const rows=[];
    for(const key of keys){
      const a=pin.values[key],b=next.values[key];
      if(a!==b)rows.push([key,a??"—",b??"—"]);
    }
    if(pin.source!==next.source)rows.push(["源码",pin.source?"已固定":"空",next.source?"不同":"空"]);
    return rows;
  }
  // Bound the changed span by equal leading and trailing lines. This is not
  // a minimal diff. A full-list comparison is unnecessary for short programs.
  function sourceSpan(before,after){
    const a=before?before.split("\n"):[],b=after?after.split("\n"):[];
    let start=0,tail=0;
    const limit=Math.min(a.length,b.length);
    while(start<limit&&a[start]===b[start])start++;
    while(tail+start<limit&&a.at(-1-tail)===b.at(-1-tail))tail++;
    return {start,before:a.slice(start,a.length-tail),after:b.slice(start,b.length-tail)};
  }
  G.Observation=Object.freeze({local,connections,overview,variables,testCondition,matchEvent,cue,report,names,filterEvents,related,snapshot,compare,sourceSpan,
    eventNames,edits,stages,mats,groups});
})(globalThis.Logos);
