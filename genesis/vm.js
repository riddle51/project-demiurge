// LOGOS/0 — small, deterministic JS generator-body subset. No host code evaluation.
(function (G) {
  "use strict";
  const LIMIT = 1000000, FUEL = 48;
  const binary = {
    "||": 1, "&&": 2, "===": 3, "!==": 3, "<": 4, ">": 4, "<=": 4, ">=": 4,
    "+": 5, "-": 5, "*": 6, "%": 6
  };
  const reserved = new Set(("const var let for if else while true false break return yield function class " +
    "new this super self cell sense world constructor prototype __proto__ eval arguments " +
    "async await null undefined NaN Infinity case catch continue debugger default delete do extends " +
    "finally import in instanceof switch throw try typeof void with export static interface enum " +
    "implements package private protected public").split(" "));
  function fields(kind, withCard=true) {
    const base=baseFields(kind);
    if(withCard) {
      base.read.push("card.blank","card.ready","self.copyFailed");
      base.write.push("self.save","self.load");
    }
    return base;
  }
  function baseFields(kind) {
    if (kind === "lamp") return {read: ["cell.energy", "cell.capacity", "self.light"], write: ["self.light"]};
    if (kind === "rover") return {
      read: ["self.energy", "self.capacity", "self.blocked", "self.x", "self.y", "self.z",
        "sense.north", "sense.south", "sense.west", "sense.east"],
      write: ["self.dx", "self.dz"]
    };
    throw Error("该对象没有可编程进程");
  }
  function tokenize(source) {
    if (typeof source !== "string" || !source.trim() || source.length > 2048) throw Error("源码需要 1–2048 个字符");
    const rx = /[ \r\t]+|\n|\/\/[^\n]*|[0-9]+|[A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)?|===|!==|<=|>=|&&|\|\||[{}();+\-*%!<>=]/y;
    const tokens = [];
    let pos = 0, line = 1;
    while (pos < source.length) {
      const m = rx.exec(source);
      if (!m) throw Error("L" + line + " 无法识别字符 " + source[pos]);
      pos = rx.lastIndex;
      if (m[0] === "\n") line++;
      else if (!/^\s|^\/\//.test(m[0])) tokens.push({word:m[0], line, end:pos});
    }
    if (tokens.length > 384 || line > 100) throw Error("程序过长（384 tokens / 100 行）");
    tokens.push({word:"<eof>", line});
    return tokens;
  }
  function parse(source, access, expressionOnly=false, postfix=false, familiar=false) {
    const tokens = tokenize(source), locals = new Set(), code = [];
    let p = 0;
    const peek = () => tokens[p].word;
    const fail = message => { throw Error("L" + tokens[p].line + " " + message); };
    const take = word => {
      if (word !== undefined && peek() !== word) fail("需要 " + word + "，收到 " + peek());
      if (peek() === "<eof>") fail("意外结束");
      return tokens[p++].word;
    };
    function expression(min = 1, depth = 0) {
      if (depth > 24) fail("表达式嵌套过深");
      let e;
      const word = peek();
      if (word === "(") {
        take(); e = expression(1, depth+1); take(")");
      } else if (word === "!" || word === "-") {
        e = [take(), expression(7, depth+1)];
      } else if (word === "true" || word === "false") {
        e = ["lit", take() === "true"];
      } else if (/^(0|[1-9]\d*)$/.test(word) && +word <= LIMIT) {
        e = ["lit", Number(take())];
      } else if (access.read.includes(word) || locals.has(word)) {
        e = ["get", take()];
      } else fail("不可读取 " + word);
      while (Object.hasOwn(binary, peek()) && binary[peek()] >= min) {
        const op = take();
        e = [op, e, expression(binary[op]+1, depth+1)];
      }
      return e;
    }
    function block(depth) {
      take("{");
      while (peek() !== "}") statement(depth+1);
      take("}");
    }
    function statement(depth) {
      if (depth > 12) fail("控制流嵌套过深");
      const line = tokens[p].line, word = peek();
      if (word === "while" || word === "if") {
        const start = code.length;
        take(); take("(");
        const branch = {op:"test", exp:expression(), line};
        take(")"); code.push(branch);
        block(depth);
        if (word === "while") code.push({op:"jump", to:start, line});
        if (word === "if" && peek() === "else") {
          take();
          const jump = {op:"jump", line};
          code.push(jump); branch.to = code.length;
          // The implicit else block consumes exactly the depth of an explicit block.
          if(familiar && peek()==="if") statement(depth+1);
          else block(depth);
          jump.to = code.length;
        } else branch.to = code.length;
        return;
      }
      if (word === "yield" || word === "return") {
        code.push({op:take(), line});
      } else {
        const declare = word === "let";
        if (declare) {
          if (depth) fail("let 仅支持顶层局部变量");
          take();
          if (!/^[a-zA-Z_]\w{0,23}$/.test(peek()) || reserved.has(peek()) || (peek()==="card" && access.read.includes("card.blank")) || locals.has(peek()) || locals.size >= 16)
            fail("局部变量名称无效或已超出 16 个");
        } else if (!locals.has(word) && !access.write.includes(word)) fail("不可写入 " + word);
        const key = take();
        // Lower only standalone local updates. A port is never a read-modify-write target.
        const op=peek(),next=tokens[p+1];
        if(!declare && locals.has(key) && next && next.end===tokens[p].end+1){
          const update=postfix && op==="+" || familiar && op==="-";
          if(update && tokens[p].line===line && next.word===op){
            take();take();take(";");
            code.push({op:"set",key,exp:[op,["get",key],["lit",1]],line});
            return;
          }
          if(familiar && ["+","-","*","%"].includes(op) && next.word==="="){
            take();take();
            code.push({op:"set",key,exp:[op,["get",key],expression()],line});
            take(";");
            return;
          }
        }
        take("=");
        code.push({op:"set", key, exp:expression(), line});
        if (declare) locals.add(key);
      }
      take(";");
    }
    if (expressionOnly) {
      const ast = expression();
      if (peek() !== "<eof>") fail("控制台只接受单个表达式");
      return ast;
    }
    while (peek() !== "<eof>") statement(0);
    if (!code.length) fail("缺少语句");
    return code;
  }
  // Historical studies explicitly select the legacy no-card surface. New studies use current().
  const compile = (source,kind,withCard=true,postfix=withCard) => parse(source, fields(kind,withCard),false,postfix,withCard);
  const current = (source,kind,withCard=true) => parse(source,fields(kind,withCard),false,true,true);
  function inspect(source, values) {
    const tree = parse(source,{read:Object.keys(values),write:[]},true);
    return evaluate(tree,{},values);
  }
  const int = n => {
    if (!Number.isSafeInteger(n) || Math.abs(n)>LIMIT) throw Error("整数越界或类型不匹配");
    return n === 0 ? 0 : n;
  };
  function evaluate(e, locals, input) {
    const op = e[0];
    if (op === "lit") return e[1];
    if (op === "get") {
      if (Object.hasOwn(locals,e[1])) return locals[e[1]];
      if (Object.hasOwn(input,e[1])) return input[e[1]];
      throw Error("缺失输入 " + e[1]);
    }
    const a = evaluate(e[1],locals,input);
    if (op === "!") return !a;
    if (op === "-" && e.length === 2) return int(-int(a));
    if (op === "&&" && !a || op === "||" && a) return a;
    const b = evaluate(e[2],locals,input);
    if (op === "&&" || op === "||") return b;
    if (op === "===") return a === b;
    if (op === "!==") return a !== b;
    int(a); int(b);
    switch (op) {
      case "+": return int(a+b);
      case "-": return int(a-b);
      case "*": return int(a*b);
      case "%": if (!b) throw Error("余数运算除数为零"); return int(a%b);
      case "<": return a<b;
      case ">": return a>b;
      case "<=": return a<=b;
      case ">=": return a>=b;
      default: throw Error("未知运算");
    }
  }
  const cache = new Map();
  function decode(source,kind) {
    // Validate before constructing a cache key. An array can stringify like a cached program.
    if(typeof source!=="string")throw Error("程序源码必须为文本");
    const key = kind + "\n" + source;
    if (!cache.has(key)) {
      if (cache.size >= 64) cache.delete(cache.keys().next().value);
      cache.set(key,compile(source,kind));
    }
    return cache.get(key);
  }
  function start(source, kind) {
    const code = decode(source,kind);
    return {source, pc:0, line:code[0].line, locals:{}, pending:{}, status:"ready",
      steps:0, lastCost:0, error:null, yields:0};
  }
  // A slice may span a yield boundary only once. Uncommitted writes survive preemption.
  function resume(proc,kind,input) {
    const code = decode(proc.source,kind);
    let count = 0, out = {};
    proc.status = "budget";
    try {
      while (count < FUEL) {
        const ins = code[proc.pc];
        if (!ins) { proc.status="done"; break; }
        proc.line = ins.line;
        count++; proc.steps++;
        if (ins.op === "jump") proc.pc = ins.to;
        else if (ins.op === "test") proc.pc = evaluate(ins.exp,proc.locals,input) ? proc.pc+1 : ins.to;
        else if (ins.op === "set") {
          const v = evaluate(ins.exp,proc.locals,input);
          if (["self.light","self.save","self.load"].includes(ins.key) && typeof v !== "boolean")
            throw Error(ins.key.slice(5)+" 需要布尔值");
          if (ins.key === "self.dx" || ins.key === "self.dz") {
            if (Math.abs(int(v)) > 1) throw Error("单轴位移超出一格");
          }
          (ins.key.startsWith("self.") ? proc.pending : proc.locals)[ins.key] = v;
          proc.pc++;
        } else {
          proc.pc++;
          proc.status = ins.op === "yield" ? "yield" : "done";
          if (proc.status === "yield") proc.yields++;
          break;
        }
      }
      if (proc.status !== "budget") {
        out = proc.pending; proc.pending = {};
        if ((out["self.save"] || out["self.load"]) &&
            (out["self.save"] && out["self.load"] || Object.hasOwn(out,"self.light") ||
             out["self.dx"] || out["self.dz"]))
          throw Error("一次只能写卡、读卡、调灯或移动其中之一");
        if (Math.abs(out["self.dx"] || 0) + Math.abs(out["self.dz"] || 0)>1)
          throw Error("每次提交只能沿单轴移动一格");
      }
    } catch (e) {
      proc.error = "L" + proc.line + " " + e.message;
      proc.status = "fault"; proc.pending = {}; out = {};
    }
    proc.lastCost = count;
    return out;
  }
  G.VM = Object.freeze({compile, current, start, resume, fields, inspect, FUEL});
})(globalThis.Logos ||= {});
