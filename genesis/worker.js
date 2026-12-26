"use strict";
const session=new Logos.Session(42);
session.step(4);
self.onmessage = ({data})=>{
  try { self.postMessage({ok:true,data:session.handle(data)}); }
  catch(e) { self.postMessage({ok:false,error:e.message}); }
};
