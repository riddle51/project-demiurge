"use strict";
// Syntax-only check of authored fixtures. Never run a model completion in the host.
const {Script}=require("node:vm"),assert=require("node:assert/strict");
require("../../vm.js");
const {VM}=globalThis.Logos;
const groups={
  "111":[
    "i=i+1;","i++;","if(i===0){yield;}else{return;}","while(i<4){i++;yield;}",
    "self.light=i%2===0;","i=1- -1;","let z=i&&1;","// comment\nyield;"
  ],
  "101":[
    "if(i===0){yield;}else if(i===1){return;}else{yield;}",
    "i--;","i+=1;","i-=1;","i*=2;","i%=3;"
  ],
  "100":[
    "for(let j=0;j<2;j++){yield;}","do{i++;}while(i<1);","while(true){break;}",
    "while(false){continue;}","if(i)yield;","if(i){let j=0;}","const k=1;","var n=0;",
    "i = i ? 1 : 0;","i=1/2;","i=1.0;","i=1==true;","i=2**3;","i/=1;","++i;",
    "i=i++;","i=1","yield 1;","return i;","/* note */yield;","let x={};","let a=[];",
    "function f(){}","self.light=Boolean(i);","cell.energy+=1;","self.dx=1;","self.light--;",
    "let n=world.tick;","let 中文=1;","i='a';"
  ],
  "011":["i=i--1;"],
  "000":["i + = 1;","i\n++;","if(true){","i - -;"]
};
let n=0;
for(const [expected,bodies] of Object.entries(groups)){
  for(const text of bodies){
    const body="let i=0;"+text;
    const accepted=f=>{try{f();return "1";}catch{return "0";}};
    const js=accepted(()=>new Script("function* main(){"+body+"}"));
    const prior=accepted(()=>VM.compile(body,"lamp",false,true));
    const now=accepted(()=>VM.current(body,"lamp",false));
    assert.equal(js+prior+now,expected,text);n++;
    if(prior==="1")assert.deepEqual(VM.compile(body,"lamp",false,true),VM.current(body,"lamp",false));
  }
}
console.log(JSON.stringify({cases:n,JS_G3_G4:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.length]))}));
