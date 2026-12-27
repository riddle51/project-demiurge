"use strict";
// No world, archive, lookup API or VM process in this evaluator.
require("../../vm.js");
const {VM}=globalThis.Logos;
function check(ok){if(!ok)throw Error("context");}
function keys(obj,list){
  check(obj&&Object.getPrototypeOf(obj)===Object.prototype&&Object.keys(obj).length===list.length&&list.every(k=>Object.hasOwn(obj,k)));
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
  const hits=[];
  for(const values of bindings){
    let result;
    try{result=VM.inspect(expression,values);}
    catch(e){return {ok:false,code:/^L\d+ 不可读取 /.test(e.message)?"unavailable":"expression"};}
    if(typeof result!=="boolean")return {ok:false,code:"boolean"};
    if(result)hits.push(values["after.tick"]);
  }
  return {ok:true,result:{from:initial.tick+1,through:previous.tick,count:hits.length,hits}};
}
module.exports={query};
if(require.main===module)console.log(JSON.stringify(query(JSON.parse(require("node:fs").readFileSync(0,"utf8")))));
