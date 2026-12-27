"use strict";
// No world, archive, lookup API or VM process in this evaluator.
require("../../vm.js");
const {VM}=globalThis.Logos;
function check(ok){if(!ok)throw Error("context");}
function keys(obj,list){
  check(obj&&Object.getPrototypeOf(obj)===Object.prototype&&Object.keys(obj).length===list.length&&list.every(k=>Object.hasOwn(obj,k)));
}
// Research-only enums. Never return lexer text, VM messages or arguments.
function classify(error,field){
  const message=error.message;
  const unread=/^L\d+ 不可读取 (.*)$/.exec(message);
  if(unread){
    const token=unread[1];
    if(!/^[a-zA-Z_]/.test(token))return "operand";
    const [root,key]=token.split(".");
    if(!key)return "bare_name";
    if(!["previous","before","after"].includes(root))return "namespace";
    if(!["tick","energy",field].includes(key))return "member";
    return "other";
  }
  if(/^L\d+ 无法识别字符 /.test(message))return "lex";
  if(message.includes("控制台只接受单个表达式"))return "trailing";
  if(message.includes("除数为零"))return "mod_zero";
  if(message.includes("整数越界"))return "integer_type_or_range";
  if(message.includes("过长")||message.includes("过深"))return "limit";
  if(/^L\d+ /.test(message))return "parse";
  return "other";
}
function features(source,field){
  // Avoid classifying words inside quotes or non-LOGOS block comments.
  const s=source.replace(/\/\/[^\n]*/g,"");
  if(/['"\x60]|\/\*/.test(s))return ["opaque"];
  const flags=[];
  for(const root of ["previous","before","after"])
    for(const key of ["tick","energy",field])
      if(new RegExp("\\b"+root+"\\."+key+"\\b").test(s))flags.push(root+"."+key);
  for(const [name,re] of Object.entries({
    loose:/(?<![!=])[!=]=(?!=)/,mod:/%/,divide:/\//,logic:/&&|\|\|/,call:/\w\s*\(/,
    index:/[\[\]]/,conditional:/\?/,statement:/[;{}]/,bitwise:/(?<!&)&(?!&)|(?<!\|)\|(?!\|)/,
    arrow:/=>/,strict:/===|!==/,compare:/[<>]/
  }))if(re.test(s))flags.push(name);
  return flags;
}
function query(input){
  keys(input,["visible","expression"]);
  const {visible,expression}=input;
  keys(visible,["id","initial","trace"]);
  const {id,initial,trace}=visible;
  check(["rover-003","lamp-001"].includes(id));
  check(Array.isArray(trace)&&trace.length>0&&trace.length<=8);
  const field=id==="rover-003"?"x":"light";
  function bind(name,row,values){
    keys(row,["tick",field,"energy"]);
    check(Number.isSafeInteger(row.tick)&&row.tick>=0&&Number.isSafeInteger(row.energy)&&row.energy>=0);
    check(field==="x"?Number.isSafeInteger(row.x):typeof row.light==="boolean");
    for(const k of ["tick",field,"energy"])values[name+"."+k]=row[k];
  }
  const bindings=[];
  let previous=initial;
  for(const item of trace){
    keys(item,["before","after"]);
    const values=Object.create(null);
    bind("previous",previous,values);bind("before",item.before,values);bind("after",item.after,values);
    check(previous.tick===item.before.tick&&item.after.tick===item.before.tick+1);
    bindings.push(values);previous=item.after;
  }
  const bytes=typeof expression==="string"?Buffer.byteLength(expression):0;
  if(!bytes||bytes>256)return {ok:false,code:"size"};
  const flags=features(expression,field);
  const measured=(stage,response)=>({...response,diagnostic:{stage,flags}});
  const hits=[];
  for(const values of bindings){
    let result;
    try{result=VM.inspect(expression,values);}
    catch(e){return measured(classify(e,field),{ok:false,code:/^L\d+ 不可读取 /.test(e.message)?"unavailable":"expression"});}
    if(typeof result!=="boolean")return measured("non_boolean",{ok:false,code:"boolean"});
    if(result)hits.push(values["after.tick"]);
  }
  return measured("ok",{ok:true,result:{from:initial.tick+1,through:previous.tick,count:hits.length,hits}});
}
module.exports={query};
if(require.main===module)console.log(JSON.stringify(query(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
