// Controlled authoring experiment, completely separate from Genesis startup.
// An untrusted response is accepted only by LOGOS/0. Never use JS eval on a completion.
"use strict";
require("../vm.js");require("../world.js");require("../session.js");
const {Session,World:W,VM,Replay}=globalThis.Logos;
const cases=[
  {key:"constant",kind:"lamp",goal:"Keep the light on for every tick.",expected:[true,true,true,true]},
  {key:"pulse",kind:"lamp",goal:"Alternate the light every tick. Turn it on at the first tick, off at the second, then repeat.",expected:[true,false,true,false]},
  {key:"east",kind:"rover",goal:"Move exactly two cells east over the first two ticks, then stay still.",expected:[[15,19],[16,19],[16,19],[16,19]]},
  {key:"guard",kind:"rover",goal:"For one tick only: if east is clear, move east, otherwise stay still. Do not even attempt a blocked move. Then stay still.",expected:[[15,19],[15,19],[15,19],[15,19]]}
];
const fixtures={
  constant:"while (true) { self.light = true; yield; }",
  pulse:"while (true) { self.light = !self.light; yield; }",
  east:"self.dx = 1; yield; self.dx = 1; yield;",
  guard:"if (sense.east) { self.dx = 1; } yield;"
};
function sourceOf(raw){
  if(typeof raw!=="string"||raw.length>4096)throw Error("Expected a short text answer");
  const match=raw.trim().match(/^```(?:js|javascript)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i);
  return (match?match[1]:raw).trim();
}
function scenario(card,obstacle=false){
  const ss=new Session(42);
  const actor=ss.cursor.entities.find(a=>a.kind===card.kind);
  if(obstacle)ss.edit({op:"add",kind:"rock",x:15,z:19});
  return {ss,actor};
}
function task(card) {
  const {ss,actor}=scenario(card);
  // Freeze the original exercise ports and observations, even when Genesis gains new devices.
  const ports=VM.fields(card.kind,false);
  const description=card.kind==="lamp"?"self.light takes a Boolean. There is enough energy.":
    "East is +X, south is +Z. sense.east is true if east is clear. Write a displacement of -1, 0, or 1 on one axis. Movement outputs reset to zero after each yield.";
  return {
    key:card.key,
    system:[
      "Write only the BODY of a JavaScript generator for a restricted interpreter. No function header, no Markdown.",
      "Use only top-level let, integer and Boolean assignment, while and if with braces, unary ! and -, + - * %, < <= > >= === !== && ||.",
      "End statements with semicolons. No ++, no +=, no calls. Use yield; to commit this tick and resume next tick. You may use return; to finish.",
      "A finished lamp goes dark. A finished rover stays still.",description,
      "Read: "+ports.read.join(", ")+". Write: "+ports.write.join(", ")+"."
    ].join("\n"),
    prompt:"Initial observation: "+JSON.stringify(W.inputs(ss.cursor,actor,false))+"\n"+card.goal
  };
}
function assess(card,raw) {
  let source;
  try{source=sourceOf(raw);VM.compile(source,card.kind,false);}
  catch(e){return {parsed:false,passed:false,feedback:e.message};}
  const checks=[];
  for(const obstacle of card.key==="guard"?[false,true]:[false]){
    const {ss,actor}=scenario(card,obstacle);
    ss.edit({op:"program",id:actor.id,source});
    const observed=[];
    for(let i=0;i<4;i++){
      ss.step();W.verify(ss.cursor);
      observed.push(card.kind==="lamp"?actor.light:[actor.x,actor.z]);
    }
    const expected=obstacle?Array.from({length:4},()=>[14,19]):card.expected;
    const blocked=ss.cursor.events.some(e=>e.id===actor.id&&e.kind==="blocked");
    const error=actor.proc.error;
    const saved=ss.save();
    const replay=Replay.fingerprint(Replay.recover(saved).head)===saved.state;
    const passed=JSON.stringify(observed)===JSON.stringify(expected)&&!blocked&&!error&&replay;
    checks.push({obstacle,observed,blocked,error,replay,passed,state:saved.state});
  }
  const passed=checks.every(c=>c.passed);
  return {source,parsed:true,passed,checks,feedback:passed?"ok":JSON.stringify(checks.filter(x=>!x.passed))};
}
if(require.main===module){
  const q=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
  if(q.op==="tasks")console.log(JSON.stringify(cases.map(task)));
  else{
    const card=cases.find(c=>c.key===q.key);
    if(!card)throw Error("Unknown task");
    console.log(JSON.stringify(assess(card,q.raw)));
  }
}
module.exports={cases,task,assess,fixtures,sourceOf,scenario};
