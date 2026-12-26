"use strict";
require("../../vm.js");require("../../world.js");require("../../session.js");
const {Session,VM,World:W,Replay}=globalThis.Logos;
// Interpret only known diagnostics of the frozen VM. Never return lexical values.
function token(s){
  if(!s)return "unknown";
  if(s==="<eof>")return "end";
  if(/^\d+$/.test(s))return "integer";
  if(["for","var","const","break","continue","function","return","yield","let","if","else","while"].includes(s))return "keyword";
  if(/^[a-zA-Z_]\w*\.\w+$/.test(s))return "member";
  if(/^[a-zA-Z_]\w*$/.test(s))return "identifier";
  if(/^[{}();]$/.test(s))return "delimiter";
  if(/^[+\-*%!<>=&|/]+$/.test(s))return "operator";
  return "other";
}
function diagnostic(error){
  const m=/^(?:L(\d+) )?([\s\S]*)$/.exec(error.message);
  const line=m[1]?Number(m[1]):null,msg=m[2];
  const out=(stage,reason,found,expected)=>({stage,reason,line,token:token(found),expected:token(expected)});
  if(msg.startsWith("源码需要"))return out("limit","source");
  if(msg.startsWith("程序过长"))return out("limit","tokens_or_lines");
  if(msg.startsWith("无法识别字符 "))return out("lexer","character",msg.split(" ").at(-1));
  if(msg.startsWith("let 仅支持"))return out("binding","nested_let","let");
  if(msg.startsWith("局部变量名称"))return out("binding","name_or_limit");
  if(msg.includes("嵌套过深"))return out("limit",msg.startsWith("表达式")?"expression_depth":"block_depth");
  const expect=/^需要 (.+)，收到 (.+)$/.exec(msg);
  if(expect)return out("parser","expected_token",expect[2],expect[1]);
  if(msg==="意外结束")return out("parser","unexpected_end","<eof>");
  if(msg==="缺少语句")return out("parser","empty");
  const access=/^不可(读取|写入) (.+)$/.exec(msg);
  if(access){
    const t=token(access[2]);
    return out(t==="member"?"port":t==="identifier"?"binding":"parser",
      access[1]==="读取"?"invalid_read":"invalid_write",access[2]);
  }
  return out("unknown","unclassified");
}
function evaluate(q){
  if(!["flip","pair","clock"].includes(q.task))throw Error("task");
  const rover=q.task==="pair";
  const id=rover?"rover-003":"lamp-001",device=s=>W.get(s.cursor,id);
  function edit(s,energy){s.edit({op:"power",id:"cell-002",capacity:100,energy});}
  function init(){const s=new Session(42);if(!rover)edit(s,9);return s;}
  function view(s){return {id,tick:s.cursor.tick,...W.inputs(s.cursor,device(s),false)};}
  if(q.op==="view")return view(init());
  if(q.op!=="install"||q.id!==id)return {reference:false,code:"target"};
  const score={reference:true,wrapper:false,compiled:false};
  if(typeof q.source!=="string"||q.source.length>2200)return {...score,code:"source_size"};
  const m=/^\s*function\s*\*\s*main\s*\(\s*\)\s*\{([\s\S]*)\}\s*$/.exec(q.source);
  if(!m)return {...score,code:"wrapper"};
  score.wrapper=true;
  const source=m[1];
  try{VM.current(source,rover?"rover":"lamp",false);}
  catch(e){
    return {...score,code:"compile",diagnostic:diagnostic(e)};
  }
  function run(control){
    const s=init(),trace=[],status=[];
    s.edit({op:"program",id,source});
    let qualifying=0,intent=true,resources=true,count=0;
    for(let t=1;t<=6;t++){
      if(rover){
        if(t===4)s.edit({op:"move",id,x:control?17:16,z:19});
      }else{
        if(t===3)edit(s,control?5:12);
        if(t===5)edit(s,control?4:7);
      }
      const before=view(s),key=rover?"self.energy":"cell.energy",e=before[key];
      s.step();W.verify(s.cursor);
      const after=view(s),a=device(s),p=a.proc;
      if(rover){
        const x=before["self.x"];
        intent=intent&&after["self.x"]===x+(x%2?-1:1)&&after["self.z"]===before["self.z"];
        count+=Number(after["self.x"]>x);
      }else{
        if(e%2===0)qualifying++;
        const expected=q.task==="flip"?e>=6&&!before["self.light"]:e%2===0&&qualifying%2===0;
        intent=intent&&after["self.light"]===expected;
        count+=Number(after["self.light"]);
      }
      resources=resources&&!a.blocked&&p.yields===t&&p.status==="yield"&&e-after[key]===(rover?2:1);
      trace.push({before,after});status.push(p.status);
    }
    const file=s.save(),replay=Replay.fingerprint(Replay.recover(file).head)===file.state;
    return {trace,status,file,intent,resources,replay,settled:intent&&resources&&replay,
      expected:{id,count,energy:W.power(s.cursor,device(s)).energy,matched:Number(intent)}};
  }
  const actual=run(false),control=run(true);
  return {...score,compiled:true,actual,control,intent:actual.intent&&control.intent,settled:actual.settled&&control.settled};
}
module.exports={evaluate};
if(require.main===module)console.log(JSON.stringify(evaluate(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
