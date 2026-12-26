// Deterministic command journal. Snapshots are rebuilt from the seed and accepted edits.
// Only the selected experiment is exported. A fork copies its prefix, never changes its parent.
(function(G){
  "use strict";
  const W=G.World, {check,integer}=W;
  const LIMIT=12000, OPS=256, BRANCHES=8, PERIOD=64, FORMAT="genesis.logos.1";
  const copy=x=>structuredClone(x);
  function digest(value) {
    // FNV-1a over UTF-16 code units. Regression/corruption check, not authentication.
    let h=0x811c9dc5;
    const str=JSON.stringify(value);
    for(let i=0;i<str.length;i++)h=Math.imul(h^str.charCodeAt(i),16777619);
    return (h>>>0).toString(16).padStart(8,"0");
  }
  function fingerprint(s) {
    const {voxels,...rest}=s;
    return digest([rest,Array.from(voxels)]);
  }
  function branch(id,name,state,log=[],parent=null) {
    return {id,name,head:state,log,parent,cache:new Map()};
  }
  function checkpoint(b) {
    const t=b.head.tick;
    if(t%PERIOD===0||t===0)b.cache.set(t,copy(b.head));
  }
  function atTick(b,t) {
    check(integer(t,0,b.head.tick),"时间点无效");
    if(t===b.head.tick)return b.head;
    let best=-1;
    for(const k of b.cache.keys()) if(k<=t&&k>best)best=k;
    const s=best<0?W.init(b.head.seed):copy(b.cache.get(best));
    let j=s.revision;
    for(;;) {
      while(j<b.log.length&&b.log[j].tick===s.tick)W.command(s,b.log[j++].command);
      if(s.tick%PERIOD===0&&!b.cache.has(s.tick))b.cache.set(s.tick,copy(s));
      if(s.tick===t)return s;
      W.advance(s);
    }
  }
  function record(b) {
    const payload={format:FORMAT,seed:b.head.seed,tick:b.head.tick,log:copy(b.log),state:fingerprint(b.head)};
    return {...payload,checksum:digest(payload)};
  }
  function recover(data) {
    check(data&&data.format===FORMAT&&Array.isArray(data.log)&&data.log.length<=OPS&&integer(data.tick,0,LIMIT),"存档版本或规模无效");
    const {format,seed,tick,log,state,checksum}=data;
    check(JSON.stringify(data).length<1500000&&digest({format,seed,tick,log,state})===checksum,"存档校验失败");
    const b=branch(1,"导入世界",W.init(seed));
    for(const item of log) {
      check(item&&integer(item.tick,b.head.tick,tick),"操作时间异常");
      while(b.head.tick<item.tick){checkpoint(b); W.advance(b.head);}
      W.command(b.head,item.command); b.log.push(copy(item));
    }
    while(b.head.tick<tick){checkpoint(b); W.advance(b.head);}
    W.verify(b.head);
    check(fingerprint(b.head)===state,"重放终态不一致");
    checkpoint(b);
    return b;
  }
  class Session {
    constructor(seed=42) {
      this.b=branch(1,"原生世界",W.init(seed));
      this.all=[this.b]; this.cursor=this.b.head; checkpoint(this.b);
    }
    get live(){return this.cursor===this.b.head;}
    step(count=1) {
      check(integer(count,1,256),"每次推进 1–256 tick");
      if(!this.live) {
        this.cursor=atTick(this.b,Math.min(this.cursor.tick+count,this.b.head.tick));
      } else {
        check(this.b.head.tick<LIMIT,"本次实验已到上限，请导出记录");
        const stop=Math.min(this.b.head.tick+count,LIMIT);
        while(this.cursor.tick<stop) {
          W.advance(this.cursor);
          checkpoint(this.b);
        }
      }
    }
    edit(c) {
      check(this.live,"历史为只读，请先在此分叉");
      check(this.b.log.length<OPS,"干预次数已达上限");
      const id=W.command(this.cursor,c);
      this.b.log.push({tick:this.cursor.tick,command:copy(c)});
      checkpoint(this.b);
      return id;
    }
    fork() {
      check(this.all.length<BRANCHES,"分支最多 "+BRANCHES+" 个");
      const id=this.all.length+1;
      const t=this.cursor.tick;
      const b=branch(id,"分支 "+String(id).padStart(2,"0"),copy(this.cursor),
        copy(this.b.log.slice(0,this.cursor.revision)),{id:this.b.id,tick:t});
      for(const [k,s] of this.b.cache) if(k<=t)b.cache.set(k,s);
      b.cache.set(t,copy(this.cursor));
      this.b=b;this.all.push(b);this.cursor=b.head;
    }
    save(){return record(this.b);}
    view() {
      return {state:copy(this.cursor), tip:this.b.head.tick, live:this.live, id:this.b.id,
        branches:this.all.map(b=>({id:b.id,name:b.name,tick:b.head.tick,parent:b.parent})),
        edits:this.b.log.map(({tick,command})=>({tick,op:command.op,id:command.id})),limit:LIMIT};
    }
    handle(m) {
      let selected=null,notice="";
      switch(m.type) {
        case "view":break;
        case "step":this.step(m.count);break;
        case "edit":selected=this.edit(m.command);break;
        case "seek":this.cursor=atTick(this.b,m.tick);break;
        case "fork":this.fork();notice="已保留原轨迹，当前分支可以编辑";break;
        case "switch":{
          const b=this.all.find(b=>b.id===m.id);check(b,"分支不存在");this.b=b;this.cursor=b.head;break;
        }
        case "new":{
          const fresh=new Session(m.seed);Object.assign(this,fresh);notice="新世界已生成";break;
        }
        case "save":return {file:this.save()};
        case "load":{
          const b=recover(m.file);
          this.b=b; this.all=[b]; this.cursor=b.head;
          notice="已重新结算并校验全部操作";break;
        }
        case "verify":{
          const b=recover(this.save());
          notice="回放通过 · T"+b.head.tick+" · "+fingerprint(b.head);break;
        }
        default:throw Error("未知会话操作");
      }
      return {...this.view(),selected,notice};
    }
  }
  G.Session=Session;
  G.Replay=Object.freeze({recover,record,fingerprint,digest,LIMIT,OPS,BRANCHES,FORMAT});
})(globalThis.Logos);
