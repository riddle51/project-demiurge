"use strict";
const {audit}=require("./world.cjs");
const input=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
process.stdout.write(JSON.stringify(audit(input.arm,input.rounds),(_,v)=>
  v instanceof Map ? {map:[...v]} : v instanceof Set ? {set:[...v]} : v));
