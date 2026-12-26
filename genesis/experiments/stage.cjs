"use strict";
// Offline inventory of the frozen G1–G9 cohort. No network or model dispatch.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
require("../vm.js");require("../world.js");require("../session.js");
const {World:W,Replay}=globalThis.Logos;
const files=[
  "../examples/g2-world.json",
  "../examples/g2-control.json",
  "../examples/g4-signal.json",
  "../examples/g4-control.json",
  "g5/1-band-actual.json",
  "g5/1-band-control.json",
  "g5/3-band-actual.json",
  "g5/3-band-control.json",
  "g7/clock-actual.json",
  "g7/clock-control.json",
  "g7/flip-actual.json",
  "g7/flip-control.json",
  "g7/pair-actual.json",
  "g7/pair-control.json",
  "g8/clock-columns-14.json",
  "g8/clock-columns-22.json",
  "g8/pair-columns-14.json",
  "g8/pair-columns-22.json",
  "g8/pair-rows-10.json",
  "g8/pair-rows-18.json",
  "g9/clock-enum-30.json",
  "g9/clock-plain-30.json",
  "g9/pair-enum-26.json",
  "g9/pair-enum-34.json"
];
const read=name=>fs.readFileSync(path.join(__dirname,name),"utf8");
const journal=name=>read(name).trim().split("\n").map(JSON.parse);
const count=(xs,f)=>xs.filter(f).length;
const money=n=>(n/1e8).toFixed(8);
function inventory(){
  return files.map(name=>{
    const raw=read(name),file=JSON.parse(raw);
    const id=file.log.find(r=>r.command.op==="program").command.id;
    const s=W.init(file.seed);
    let powered=0,yields=0,instructions=0,index=0;
    for(let t=0;t<file.tick;t++){
      while(file.log[index]?.tick===t)W.command(s,file.log[index++].command);
      const a=W.get(s,id),power=W.power(s,a).energy>0;
      const old={...a.proc};
      W.advance(s);
      const p=W.get(s,id).proc;
      assert.ok([0,1].includes(p.yields-old.yields));
      assert.ok(p.steps-old.steps>=0&&p.steps-old.steps<=globalThis.Logos.VM.FUEL);
      if(!power)assert.equal(p.steps,old.steps);
      powered+=Number(power);yields+=p.yields-old.yields;instructions+=p.steps-old.steps;
    }
    assert.equal(index,file.log.length);
    assert.equal(Replay.fingerprint(s),file.state);
    assert.equal(Replay.fingerprint(Replay.recover(file).head),file.state);
    return {name,tick:file.tick,state:file.state,bytes:Buffer.byteLength(raw),powered,yields,instructions};
  });
}
function audit(){
  const byStudy=[],reports=[],bills=[];
  let total=22301360;
  for(let n=1;n<=9;n++){
    const folder="g"+n;
    const rows=journal(folder+(n<3?"-coordinator.jsonl":"/journal.jsonl"));
    const paid=rows.filter(r=>r.transport==="response");
    const reserved=rows.filter(r=>r.transport==="reserved");
    assert.equal(paid.length,reserved.length);
    let units=0;
    for(const [i,r] of paid.entries()){
      for(const k of ["phase","slot","bytes","case","style","task","tick"])
        assert.equal(r[k],reserved[i][k]);
      assert.ok(rows.indexOf(reserved[i])<rows.indexOf(r));
      const {P,H,O,R,T}=r;
      assert.ok(r.http===200&&r.model==="qwen3.7-flash"&&typeof r.protocol==="boolean");
      assert.ok([P,H,O,R,T].every(x=>Number.isSafeInteger(x)&&x>=0));
      assert.ok(P+O===T&&P<=32000&&H<=P&&R<=O&&O<2048);
      assert.equal(R,r.phase==="write"?256:128);
      const cost=(P-H)*20+H*4+O*80;
      assert.equal(Math.round(Number(r.CNY)*1e8),cost);
      units+=cost;
    }
    total+=units;
    const footer=rows.at(-1);
    assert.equal(Math.round(Number(footer.batch_CNY??footer.confirmed_CNY)*1e8),units);
    assert.equal(Math.round(Number(footer.prior_plus_batch_CNY??footer.known_total_CNY)*1e8),total);
    const scores=rows.map(r=>r.authoring??r.score).filter(Boolean);
    const answers=rows.filter(r=>typeof r.understood==="boolean");
    const observe=count(paid,r=>r.decision==="observe");
    const valid=count(rows,r=>Number.isInteger(r.windows));
    assert.equal(observe,valid+count(rows,r=>r.outcome==="invalid_interval"));
    assert.equal(paid.length,count(paid,r=>r.phase==="write")+observe+answers.length);
    assert.equal(scores.length,count(paid,r=>r.phase==="write"&&r.protocol));
    assert.ok(scores.every(s=>s.reference));
    byStudy.push({study:folder,paid:paid.length,protocol:count(paid,r=>r.protocol),
      writes:count(paid,r=>r.phase==="write"),target:scores.length,wrapper:count(scores,s=>s.wrapper),
      compiled:count(scores,s=>s.compiled),settled:count(scores,s=>s.settled),
      observe,valid,reports:answers.length,correct:count(answers,r=>r.understood),
      sleepOffered:n===5?0:count(paid,r=>r.phase==="read"),CNY:money(units)});
    reports.push(...answers);bills.push(...paid);
  }
  const sums=Object.fromEntries(Object.keys(byStudy[0]).filter(k=>!["study","CNY"].includes(k))
    .map(k=>[k,byStudy.reduce((v,r)=>v+r[k],0)]));
  assert.deepEqual(sums,{paid:44,protocol:43,writes:13,target:12,wrapper:10,compiled:7,settled:4,
    observe:16,valid:11,reports:15,correct:6,sleepOffered:27});
  for(const r of reports){
    if(r.correct){
      assert.ok(r.correct.id&&r.correct.energy);
      assert.equal(r.correct.count,r.understood);
    }else assert.ok(r.reference&&r.understood);
  }
  assert.equal(count(reports,r=>r.correct?.matched!==undefined),10);
  assert.equal(count(reports,r=>r.correct?.matched),8);
  const tokens=Object.fromEntries(["P","H","O","R","T"].map(k=>[k,bills.reduce((v,r)=>v+r[k],0)]));
  for(const n of [1,2]){
    const attempt=journal("flash-attempt-0"+n+".jsonl");
    assert.ok(attempt.some(r=>r.transport==="proxy_connect_403_before_origin"));
    assert.ok(!attempt.some(r=>r.http));
  }
  const replays=inventory();
  const sustained=[];
  for(let i=0;i<14;i+=2)sustained.push(replays.slice(i,i+2).every(r=>r.powered===r.yields));
  assert.deepEqual(sustained,[true,true,true,false,true,true,false]);
  assert.equal(total,23756544);
  assert.deepEqual(tokens,{P:32592,H:576,O:10157,R:7296,T:42749});
  assert.equal(replays.length,24);
  assert.equal(replays.reduce((v,r)=>v+r.bytes,0),11656);
  return {byStudy,sums,tokens,batch_CNY:money(total-22301360),cumulative_CNY:money(total),
    archiveBytes:replays.reduce((v,r)=>v+r.bytes,0),replays};
}
if(require.main===module){
  const result=audit();
  if(process.argv[2]==="--pack"){
    const root=process.argv[3];
    fs.mkdirSync(root);
    const index=["Genesis G1–G9 · 离线回放清单","在 + 菜单导入 JSON，点回放校验并核对指纹。","G2、G4、G5、G7 含主世界与同程序对照。G2 对照按日志重建。G8、G9 是续接片段，非新写入。","G1、G3、G6 编译失败，没有现场世界。examples 中的语法对照只作离线参考。",""];
    for(const r of result.replays){
      const name=r.name.replace("../examples/","").replace("/","-");
      fs.copyFileSync(path.join(__dirname,r.name),path.join(root,name),fs.constants.COPYFILE_EXCL);
      index.push(name+"  T"+r.tick+"  "+r.state);
    }
    fs.writeFileSync(path.join(root,"索引.txt"),index.join("\n")+"\n");
    fs.writeFileSync(path.join(root,"audit.txt"),JSON.stringify(result,null,2)+"\n");
  }
  console.log(JSON.stringify(result,null,2));
}
module.exports={audit};
