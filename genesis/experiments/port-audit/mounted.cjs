"use strict";
// Isolated research adapter. Only the fixture host binds an existing input.
// No control port, scheduling callback, world history access or retention policy.
function mountEast(boundary,receive){
  const first=boundary();
  let tick=first.tick,prior=first.clear;
  if(!Number.isSafeInteger(tick)||typeof prior!=="boolean")throw Error("invalid input");
  return function afterCommit(){
    const now=boundary();
    if(now.tick!==tick+1||typeof now.clear!=="boolean")throw Error("invalid boundary");
    tick=now.tick;
    if(prior===now.clear)return;
    prior=now.clear;
    receive(Object.freeze({tick,east:prior}));
  };
}
module.exports={mountEast};
