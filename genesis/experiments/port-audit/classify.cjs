"use strict";
// Offline research only. Consume VM.compile failures, never return raw tokens.
function classify(error,ports){
  const match=/^L(\d{1,4}) (.*)$/.exec(error.message);
  const line=match&&Number(match[1])<=2048?Number(match[1]):null;
  const message=match?.[2]??error.message;
  let category="other";
  if(message.startsWith("不可读取 ")){
    const word=message.slice("不可读取 ".length);
    const [root,key]=word.split(".");
    if(word==="<eof>")category="end";
    else if(/^\d+$/.test(word))category="integer_literal";
    else if(!/^[A-Za-z_]/.test(word))category="operand";
    else if(ports.write.includes(word)&&!ports.read.includes(word))category="output_only";
    else if(!key)category="bare";
    else if(["previous","before","after"].includes(root))category="query_namespace";
    else if(ports.read.some(k=>k.startsWith(root+".")))category="member";
    else category="namespace";
  }else if(message.startsWith("不可写入 "))category="target";
  else if(message.startsWith("无法识别字符 "))category="lex";
  else if(/过长|过深|源码需要/.test(message))category="limit";
  else if(/^(let |局部变量)/.test(message))category="declaration";
  else if(match)category="syntax";
  return {line,category};
}
module.exports={classify};
