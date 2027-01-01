// Shared bytecode compiler & resumable fuel-metered VM for Capability-Direct LOGOS.
// Provenance:
// - Adapted from genesis/vm.js (bounded deterministic execution, no host eval, explicit faults)
// - Inspired by SWARM_STEP (fuel-metered execution per tick, clean preemption to implicit wait)
// - Compared against PTC_ANTHROPIC (pure local computation inside tick; bounded final return to Context)
// - Compared against genesis/experiments/g20/basin.py (inert-string process boundary in mock invent)
// Original offline research prototype; zero external dependencies, zero formal VM edits.
"use strict";

const { deepFreeze } = require("./world.cjs");

const MAX_FUNCTIONS = 16;
const MAX_CODE = 1024;
const MAX_NESTING = 12;
const MAX_STACK = 128;
const MAX_CALL_DEPTH = 8;
const MAX_COLLECTION = 64;
const MAX_NUMBER = 1000000;
const DEFAULT_FUEL = 128;
const MAX_PROCESS_BYTES = 512;

const FORBIDDEN_ATTRS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf", "__logos_self__"]);
const SELF_SENTINEL = Object.freeze({ __logos_self__: true, ref: "self" });
const TANGIBLE_SELF_METHODS = new Set(["move", "take", "eat", "wait"]);

function makeDict(entries) {
  const obj = Object.create(null);
  if (entries) {
    for (let i = 0; i < entries.length; i++) {
      const [k, v] = entries[i];
      if (typeof k !== "string" && typeof k !== "number") {
        throw new Error(`Dict key must be string or number, got ${typeof k}`);
      }
      const key = String(k);
      if (FORBIDDEN_ATTRS.has(key)) throw new Error(`Forbidden key: ${key}`);
      obj[key] = v;
    }
  }
  return obj;
}

function compileProgram(ast) {
  if (!ast || ast.type !== "Program" || !Array.isArray(ast.body)) {
    throw new Error("Invalid AST root");
  }
  const functions = [];
  const fnIndexByName = new Map();

  // Pre-register top-level functions to allow calling helpers in any order.
  for (const stmt of ast.body) {
    if (stmt.type === "FuncDef") {
      if (functions.length >= MAX_FUNCTIONS) throw new Error(`Too many functions (max ${MAX_FUNCTIONS})`);
      if (fnIndexByName.has(stmt.name)) throw new Error(`L${stmt.line}: Duplicate function '${stmt.name}'`);
      fnIndexByName.set(stmt.name, functions.length);
      functions.push({ name: stmt.name, params: stmt.params.slice(), code: [], node: stmt });
    }
  }

  let totalOps = 0;

  function compileBlock(stmts, code, loops, depth, forDepth) {
    if (depth > MAX_NESTING) throw new Error(`Nesting depth exceeds ${MAX_NESTING}`);
    for (const stmt of stmts) compileStmt(stmt, code, loops, depth, forDepth);
  }

  function emit(code, ins) {
    totalOps += 1;
    if (totalOps > MAX_CODE) throw new Error(`L${ins.line || 0}: Program exceeds ${MAX_CODE} bytecode instructions`);
    code.push(ins);
    return code.length - 1;
  }

  function compileExpr(expr, code) {
    const line = expr.line || 0;
    switch (expr.type) {
      case "Lit":
        if (typeof expr.value === "number" && (!Number.isFinite(expr.value) || Math.abs(expr.value) > MAX_NUMBER)) {
          throw new Error(`L${line}: Number out of bounds`);
        }
        emit(code, { op: "PUSH", value: expr.value, line });
        return;
      case "Name":
        if (FORBIDDEN_ATTRS.has(expr.id)) throw new Error(`L${line}: Forbidden identifier '${expr.id}'`);
        emit(code, { op: "LOAD", name: expr.id, line });
        return;
      case "List":
        for (const el of expr.elements) compileExpr(el, code);
        emit(code, { op: "BUILD_LIST", count: expr.elements.length, line });
        return;
      case "Dict":
        for (const [k, v] of expr.entries) {
          compileExpr(k, code);
          compileExpr(v, code);
        }
        emit(code, { op: "BUILD_DICT", count: expr.entries.length, line });
        return;
      case "Unary":
        compileExpr(expr.arg, code);
        emit(code, { op: "UNARY", kind: expr.op === "!" ? "not" : expr.op, line });
        return;
      case "Binary":
        if (expr.op === "and" || expr.op === "or") {
          compileExpr(expr.left, code);
          const jmp = emit(code, { op: expr.op === "and" ? "JUMP_IF_FALSE_KEEP" : "JUMP_IF_TRUE_KEEP", to: 0, line });
          emit(code, { op: "POP", line });
          compileExpr(expr.right, code);
          code[jmp].to = code.length;
        } else {
          compileExpr(expr.left, code);
          compileExpr(expr.right, code);
          emit(code, { op: "BIN", kind: expr.op, line });
        }
        return;
      case "Attr":
        if (FORBIDDEN_ATTRS.has(expr.attr)) throw new Error(`L${line}: Forbidden attribute '${expr.attr}'`);
        compileExpr(expr.object, code);
        emit(code, { op: "GET_ATTR", name: expr.attr, line });
        return;
      case "Index":
        compileExpr(expr.object, code);
        compileExpr(expr.index, code);
        emit(code, { op: "GET_ITEM", line });
        return;
      case "Call": {
        const kw = expr.kwargs || [];
        const kwNames = kw.map(([k]) => k);
        if (expr.callee.type === "Attr") {
          if (FORBIDDEN_ATTRS.has(expr.callee.attr)) throw new Error(`L${line}: Forbidden method '${expr.callee.attr}'`);
          compileExpr(expr.callee.object, code);
          for (const a of expr.args) compileExpr(a, code);
          for (const [, v] of kw) compileExpr(v, code);
          emit(code, { op: "CALL_METHOD", name: expr.callee.attr, argc: expr.args.length, kwNames, line });
        } else {
          compileExpr(expr.callee, code);
          for (const a of expr.args) compileExpr(a, code);
          for (const [, v] of kw) compileExpr(v, code);
          emit(code, { op: "CALL", argc: expr.args.length, kwNames, line });
        }
        return;
      }
      default:
        throw new Error(`L${line}: Unsupported expression type '${expr.type}'`);
    }
  }

  function compileStmt(stmt, code, loops, depth, forDepth) {
    const line = stmt.line || 0;
    switch (stmt.type) {
      case "FuncDef":
        // Already pre-registered and compiled separately.
        return;
      case "Pass":
        return;
      case "Assign":
        if (FORBIDDEN_ATTRS.has(stmt.target)) throw new Error(`L${line}: Forbidden variable '${stmt.target}'`);
        if (stmt.op) {
          emit(code, { op: "LOAD", name: stmt.target, line });
          compileExpr(stmt.value, code);
          const binOp = stmt.op.slice(0, -1);
          emit(code, { op: "BIN", kind: binOp, line });
        } else {
          compileExpr(stmt.value, code);
        }
        emit(code, { op: "STORE", name: stmt.target, line });
        return;
      case "Expr":
        compileExpr(stmt.value, code);
        emit(code, { op: "POP", line });
        return;
      case "Return":
        if (stmt.value) compileExpr(stmt.value, code);
        else emit(code, { op: "PUSH", value: null, line });
        emit(code, { op: "RETURN", line });
        return;
      case "If": {
        compileExpr(stmt.test, code);
        const jmpElse = emit(code, { op: "JUMP_IF_FALSE", to: 0, line });
        compileBlock(stmt.body, code, loops, depth + 1, forDepth);
        if (stmt.orelse && stmt.orelse.length > 0) {
          const jmpEnd = emit(code, { op: "JUMP", to: 0, line });
          code[jmpElse].to = code.length;
          compileBlock(stmt.orelse, code, loops, depth + 1, forDepth);
          code[jmpEnd].to = code.length;
        } else {
          code[jmpElse].to = code.length;
        }
        return;
      }
      case "While": {
        const startPc = code.length;
        compileExpr(stmt.test, code);
        const jmpEnd = emit(code, { op: "JUMP_IF_FALSE", to: 0, line });
        const loopCtx = { continuePc: startPc, breakPatches: [], entryForDepth: forDepth };
        loops.push(loopCtx);
        compileBlock(stmt.body, code, loops, depth + 1, forDepth);
        loops.pop();
        emit(code, { op: "JUMP", to: startPc, line });
        const endPc = code.length;
        code[jmpEnd].to = endPc;
        for (const p of loopCtx.breakPatches) code[p].to = endPc;
        return;
      }
      case "For": {
        if (FORBIDDEN_ATTRS.has(stmt.target)) throw new Error(`L${line}: Forbidden loop variable '${stmt.target}'`);
        compileExpr(stmt.iter, code);
        emit(code, { op: "FOR_PUSH", line });
        const headPc = code.length;
        const forNextIdx = emit(code, { op: "FOR_NEXT", target: stmt.target, to: 0, line });
        const loopCtx = { continuePc: headPc, breakPatches: [], entryForDepth: forDepth };
        loops.push(loopCtx);
        compileBlock(stmt.body, code, loops, depth + 1, forDepth + 1);
        loops.pop();
        emit(code, { op: "JUMP", to: headPc, line });
        const endPc = code.length;
        code[forNextIdx].to = endPc;
        for (const p of loopCtx.breakPatches) code[p].to = endPc;
        return;
      }
      case "Break": {
        if (!loops.length) throw new Error(`L${line}: 'break' outside loop`);
        const loop = loops[loops.length - 1];
        const pops = forDepth - loop.entryForDepth;
        for (let i = 0; i < pops; i++) emit(code, { op: "FOR_POP", line });
        const jmp = emit(code, { op: "JUMP", to: 0, line });
        loop.breakPatches.push(jmp);
        return;
      }
      case "Continue": {
        if (!loops.length) throw new Error(`L${line}: 'continue' outside loop`);
        const loop = loops[loops.length - 1];
        emit(code, { op: "JUMP", to: loop.continuePc, line });
        return;
      }
      default:
        throw new Error(`L${line}: Unsupported statement type '${stmt.type}'`);
    }
  }

  for (const fn of functions) {
    compileBlock(fn.node.body, fn.code, [], 1, 0);
    emit(fn.code, { op: "PUSH", value: null, line: fn.node.line || 0 });
    emit(fn.code, { op: "RETURN", line: fn.node.line || 0 });
    delete fn.node;
  }

  const main = [];
  const mainStmts = ast.body.filter((s) => s.type !== "FuncDef");
  compileBlock(mainStmts, main, [], 0, 0);
  emit(main, { op: "HALT", line: 0 });

  return {
    functions,
    fnIndexByName,
    main,
  };
}

function truthy(v) {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return Boolean(v);
}

function checkNum(v, line) {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > MAX_NUMBER) {
    throw new Error(`L${line}: Number out of bounds or invalid type`);
  }
  return v === 0 ? 0 : v;
}

function normalizeRefArg(v, line) {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof v.ref === "string") return v.ref;
  throw new Error(`L${line}: Expected target handle or local ref string`);
}

function callBuiltin(name, args, kwObj, host, line) {
  if (name === "len") {
    if (args.length !== 1 || kwObj) throw new Error(`L${line}: len() takes 1 argument`);
    const v = args[0];
    if (typeof v === "string" || Array.isArray(v)) return v.length;
    if (v && typeof v === "object") return Object.keys(v).length;
    throw new Error(`L${line}: len() unsupported type`);
  }
  if (name === "abs") {
    if (args.length !== 1 || kwObj) throw new Error(`L${line}: abs() takes 1 argument`);
    return checkNum(Math.abs(checkNum(args[0], line)), line);
  }
  if (name === "min" || name === "max") {
    if (kwObj) throw new Error(`L${line}: ${name}() takes no keyword args`);
    const list = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
    if (list.length === 0) throw new Error(`L${line}: ${name}() requires at least 1 value`);
    let acc = checkNum(list[0], line);
    for (let i = 1; i < list.length; i++) {
      const n = checkNum(list[i], line);
      acc = name === "min" ? Math.min(acc, n) : Math.max(acc, n);
    }
    return acc;
  }
  if (name === "range") {
    if (kwObj || args.length < 1 || args.length > 2) throw new Error(`L${line}: range() takes 1 or 2 args`);
    const start = args.length === 2 ? checkNum(args[0], line) : 0;
    const stop = args.length === 2 ? checkNum(args[1], line) : checkNum(args[0], line);
    if (!Number.isInteger(start) || !Number.isInteger(stop)) throw new Error(`L${line}: range() requires integers`);
    const out = [];
    for (let i = start; i < stop; i++) {
      if (out.length >= MAX_COLLECTION) throw new Error(`L${line}: range() exceeds ${MAX_COLLECTION} items`);
      out.push(i);
    }
    return out;
  }
  if (name === "str") {
    if (args.length !== 1 || kwObj) throw new Error(`L${line}: str() takes 1 argument`);
    return args[0] === null ? "None" : String(args[0]);
  }
  if (name === "int") {
    if (args.length !== 1 || kwObj) throw new Error(`L${line}: int() takes 1 argument`);
    const n = Math.trunc(Number(args[0]));
    return checkNum(n, line);
  }
  if (name === "invent") {
    if (!host || host.allowInvent === false) {
      throw new Error(`L${line}: invent() is not available in this capability scope`);
    }
    const payload = kwObj || (args.length === 1 && args[0] && typeof args[0] === "object" ? args[0] : null);
    if (!payload) throw new Error(`L${line}: invent() expects goal and process arguments`);
    const procText = payload.process;
    const goalText = payload.goal;
    if (typeof procText !== "string" || !procText.trim()) {
      throw new Error(`L${line}: invent() process must be a non-empty string`);
    }
    if (typeof goalText !== "string" || !goalText.trim()) {
      throw new Error(`L${line}: invent() goal must be a non-empty string`);
    }
    const procBytes = Buffer.byteLength(procText, "utf8");
    if (procBytes > MAX_PROCESS_BYTES) {
      throw new Error(`L${line}: invent() process exceeds ${MAX_PROCESS_BYTES} bytes`);
    }
    // Inert-data boundary: process text is NEVER AST-parsed or executed (prevents G20 6/6 SyntaxError).
    return deepFreeze({
      ok: true,
      status: "inert_recorded",
      goal: goalText,
      processBytes: procBytes,
      parsedAsCode: false,
    });
  }
  return undefined;
}

const BUILTINS = new Set(["len", "abs", "min", "max", "range", "str", "int", "invent"]);

function start(compiled, options = {}) {
  return {
    compiled,
    frames: [{ fnIdx: -1, pc: 0, locals: makeDict(), baseStack: 0, iters: [] }],
    stack: [],
    status: "ready",
    steps: 0,
    ticksRun: 0,
    yields: 0,
    maxTicks: options.maxTicks ?? 64,
    fuel: options.fuel ?? DEFAULT_FUEL,
    returnValue: undefined,
    pendingIntent: null,
    error: null,
  };
}

function resolveName(proc, name) {
  if (name === "self") return SELF_SENTINEL;
  const frame = proc.frames[proc.frames.length - 1];
  if (Object.hasOwn(frame.locals, name)) return frame.locals[name];
  if (proc.compiled.fnIndexByName.has(name)) {
    return { __logos_fn__: proc.compiled.fnIndexByName.get(name) };
  }
  if (BUILTINS.has(name)) return { __logos_builtin__: name };
  throw new Error(`Undefined name '${name}'`);
}

function resume(proc, host) {
  if (proc.status !== "ready") {
    return { status: proc.status, intent: null };
  }
  const fuel = proc.fuel;
  let ops = 0;

  while (ops < fuel) {
    const frame = proc.frames[proc.frames.length - 1];
    const code = frame.fnIdx === -1 ? proc.compiled.main : proc.compiled.functions[frame.fnIdx].code;
    const ins = code[frame.pc];
    if (!ins) {
      proc.status = "done";
      proc.returnValue = null;
      return { status: "done", intent: null };
    }
    const line = ins.line || 0;
    ops += 1;
    proc.steps += 1;

    try {
      switch (ins.op) {
        case "PUSH":
          if (proc.stack.length >= MAX_STACK) throw new Error("Stack overflow");
          proc.stack.push(ins.value);
          frame.pc += 1;
          break;
        case "POP":
          proc.stack.pop();
          frame.pc += 1;
          break;
        case "LOAD":
          if (proc.stack.length >= MAX_STACK) throw new Error("Stack overflow");
          proc.stack.push(resolveName(proc, ins.name));
          frame.pc += 1;
          break;
        case "STORE":
          if (ins.name === "self") throw new Error("Cannot overwrite 'self'");
          frame.locals[ins.name] = proc.stack.pop();
          frame.pc += 1;
          break;
        case "BUILD_LIST": {
          if (ins.count > MAX_COLLECTION) throw new Error(`List exceeds ${MAX_COLLECTION} items`);
          const arr = proc.stack.splice(proc.stack.length - ins.count, ins.count);
          proc.stack.push(arr);
          frame.pc += 1;
          break;
        }
        case "BUILD_DICT": {
          if (ins.count > MAX_COLLECTION) throw new Error(`Dict exceeds ${MAX_COLLECTION} entries`);
          const items = proc.stack.splice(proc.stack.length - ins.count * 2, ins.count * 2);
          const entries = [];
          for (let i = 0; i < items.length; i += 2) entries.push([items[i], items[i + 1]]);
          proc.stack.push(makeDict(entries));
          frame.pc += 1;
          break;
        }
        case "UNARY": {
          const v = proc.stack.pop();
          if (ins.kind === "not") proc.stack.push(!truthy(v));
          else if (ins.kind === "-") proc.stack.push(checkNum(-checkNum(v, line), line));
          else throw new Error(`Unknown unary op '${ins.kind}'`);
          frame.pc += 1;
          break;
        }
        case "BIN": {
          const b = proc.stack.pop();
          const a = proc.stack.pop();
          let res;
          switch (ins.kind) {
            case "+":
              if (typeof a === "string" || typeof b === "string") res = String(a) + String(b);
              else res = checkNum(checkNum(a, line) + checkNum(b, line), line);
              break;
            case "-": res = checkNum(checkNum(a, line) - checkNum(b, line), line); break;
            case "*": res = checkNum(checkNum(a, line) * checkNum(b, line), line); break;
            case "//": {
              const nb = checkNum(b, line);
              if (nb === 0) throw new Error("Division by zero");
              res = checkNum(Math.floor(checkNum(a, line) / nb), line);
              break;
            }
            case "/": {
              const nb = checkNum(b, line);
              if (nb === 0) throw new Error("Division by zero");
              res = checkNum(checkNum(a, line) / nb, line);
              break;
            }
            case "%": {
              const nb = checkNum(b, line);
              if (nb === 0) throw new Error("Modulo by zero");
              res = checkNum(checkNum(a, line) % nb, line);
              break;
            }
            case "==": res = a === b; break;
            case "!=": res = a !== b; break;
            case "<": res = checkNum(a, line) < checkNum(b, line); break;
            case "<=": res = checkNum(a, line) <= checkNum(b, line); break;
            case ">": res = checkNum(a, line) > checkNum(b, line); break;
            case ">=": res = checkNum(a, line) >= checkNum(b, line); break;
            case "in":
            case "not in": {
              let found = false;
              if (Array.isArray(b)) found = b.includes(a);
              else if (typeof b === "string") found = b.includes(String(a));
              else if (b && typeof b === "object") found = Object.hasOwn(b, String(a));
              else throw new Error("'in' requires list, string, or dict");
              res = ins.kind === "in" ? found : !found;
              break;
            }
            default:
              throw new Error(`Unknown binary op '${ins.kind}'`);
          }
          proc.stack.push(res);
          frame.pc += 1;
          break;
        }
        case "GET_ATTR": {
          const obj = proc.stack.pop();
          if (FORBIDDEN_ATTRS.has(ins.name)) throw new Error(`Forbidden attribute '${ins.name}'`);
          if (obj === null || obj === undefined) throw new Error(`Cannot read '.${ins.name}' of null`);
          if ((Array.isArray(obj) || typeof obj === "string") && ins.name === "length") {
            proc.stack.push(obj.length);
          } else if (typeof obj === "object" && Object.hasOwn(obj, ins.name)) {
            proc.stack.push(obj[ins.name]);
          } else {
            throw new Error(`Missing attribute '${ins.name}'`);
          }
          frame.pc += 1;
          break;
        }
        case "GET_ITEM": {
          const idx = proc.stack.pop();
          const obj = proc.stack.pop();
          if (Array.isArray(obj)) {
            if (!Number.isInteger(idx)) throw new Error("List index must be an integer");
            const k = idx < 0 ? obj.length + idx : idx;
            if (k < 0 || k >= obj.length) throw new Error("List index out of range");
            proc.stack.push(obj[k]);
          } else if (typeof obj === "string") {
            if (!Number.isInteger(idx) || idx < 0 || idx >= obj.length) throw new Error("String index out of range");
            proc.stack.push(obj[idx]);
          } else if (obj && typeof obj === "object") {
            const key = String(idx);
            if (FORBIDDEN_ATTRS.has(key) || !Object.hasOwn(obj, key)) throw new Error(`Missing key '${key}'`);
            proc.stack.push(obj[key]);
          } else {
            throw new Error("Object is not indexable");
          }
          frame.pc += 1;
          break;
        }
        case "JUMP":
          frame.pc = ins.to;
          break;
        case "JUMP_IF_FALSE":
          if (!truthy(proc.stack.pop())) frame.pc = ins.to;
          else frame.pc += 1;
          break;
        case "JUMP_IF_FALSE_KEEP":
          if (!truthy(proc.stack[proc.stack.length - 1])) frame.pc = ins.to;
          else frame.pc += 1;
          break;
        case "JUMP_IF_TRUE_KEEP":
          if (truthy(proc.stack[proc.stack.length - 1])) frame.pc = ins.to;
          else frame.pc += 1;
          break;
        case "FOR_PUSH": {
          const iterable = proc.stack.pop();
          let items;
          if (Array.isArray(iterable)) items = iterable.slice();
          else if (iterable && typeof iterable === "object") items = Object.keys(iterable);
          else throw new Error("For loop requires a list or dict");
          frame.iters.push({ items, idx: 0 });
          frame.pc += 1;
          break;
        }
        case "FOR_NEXT": {
          const iter = frame.iters[frame.iters.length - 1];
          if (!iter || iter.idx >= iter.items.length) {
            frame.iters.pop();
            frame.pc = ins.to;
          } else {
            frame.locals[ins.target] = iter.items[iter.idx++];
            frame.pc += 1;
          }
          break;
        }
        case "FOR_POP":
          frame.iters.pop();
          frame.pc += 1;
          break;
        case "CALL": {
          const kwCount = ins.kwNames ? ins.kwNames.length : 0;
          const total = ins.argc + kwCount;
          const rawVals = proc.stack.splice(proc.stack.length - total, total);
          const posArgs = rawVals.slice(0, ins.argc);
          const kwObj = kwCount > 0 ? makeDict(ins.kwNames.map((k, i) => [k, rawVals[ins.argc + i]])) : null;
          const callee = proc.stack.pop();
          if (callee && typeof callee === "object" && Object.hasOwn(callee, "__logos_builtin__")) {
            const out = callBuiltin(callee.__logos_builtin__, posArgs, kwObj, host, line);
            proc.stack.push(out);
            frame.pc += 1;
          } else if (callee && typeof callee === "object" && Object.hasOwn(callee, "__logos_fn__")) {
            if (proc.frames.length >= MAX_CALL_DEPTH) throw new Error(`Call depth exceeds ${MAX_CALL_DEPTH}`);
            const fn = proc.compiled.functions[callee.__logos_fn__];
            const locals = makeDict();
            if (posArgs.length > fn.params.length) throw new Error(`${fn.name}() got too many arguments`);
            for (let i = 0; i < posArgs.length; i++) locals[fn.params[i]] = posArgs[i];
            if (kwObj) {
              for (const k of Object.keys(kwObj)) {
                if (!fn.params.includes(k)) throw new Error(`${fn.name}() unexpected keyword '${k}'`);
                if (Object.hasOwn(locals, k)) throw new Error(`${fn.name}() duplicate argument '${k}'`);
                locals[k] = kwObj[k];
              }
            }
            for (const p of fn.params) {
              if (!Object.hasOwn(locals, p)) throw new Error(`${fn.name}() missing argument '${p}'`);
            }
            frame.pc += 1;
            proc.frames.push({ fnIdx: callee.__logos_fn__, pc: 0, locals, baseStack: proc.stack.length, iters: [] });
          } else {
            throw new Error("Callee is not callable");
          }
          break;
        }
        case "CALL_METHOD": {
          const kwCount = ins.kwNames ? ins.kwNames.length : 0;
          const total = ins.argc + kwCount;
          const rawVals = proc.stack.splice(proc.stack.length - total, total);
          const posArgs = rawVals.slice(0, ins.argc);
          if (kwCount > 0) throw new Error(`Method '.${ins.name}()' does not accept keyword args`);
          const obj = proc.stack.pop();
          const m = ins.name;
          if (FORBIDDEN_ATTRS.has(m)) throw new Error(`Forbidden method '${m}'`);

          // Guest-owned list mutation (.append only; host frozen lists throw cleanly).
          if (Array.isArray(obj) && m === "append") {
            if (Object.isFrozen(obj)) throw new Error("Cannot mutate frozen observation list");
            if (posArgs.length !== 1) throw new Error("append() takes 1 argument");
            if (obj.length >= MAX_COLLECTION) throw new Error(`List exceeds ${MAX_COLLECTION} items`);
            obj.push(posArgs[0]);
            proc.stack.push(null);
            frame.pc += 1;
            break;
          }
          // Safe dict .get(key, default)
          if (obj && typeof obj === "object" && !Object.hasOwn(obj, "__logos_self__") && m === "get") {
            if (posArgs.length < 1 || posArgs.length > 2) throw new Error("get() takes 1 or 2 arguments");
            const k = String(posArgs[0]);
            if (FORBIDDEN_ATTRS.has(k)) throw new Error(`Forbidden key '${k}'`);
            proc.stack.push(Object.hasOwn(obj, k) ? obj[k] : (posArgs.length === 2 ? posArgs[1] : null));
            frame.pc += 1;
            break;
          }

          // Capability call on self
          if (obj === SELF_SENTINEL) {
            if (m === "sense") {
              if (posArgs.length !== 0) throw new Error("self.sense() takes no arguments");
              proc.stack.push(host.sense());
              frame.pc += 1;
              break;
            }
            if (!TANGIBLE_SELF_METHODS.has(m)) {
              throw new Error(`Unknown capability 'self.${m}()'`);
            }
            let intent;
            if (m === "wait") {
              if (posArgs.length !== 0) throw new Error("self.wait() takes no arguments");
              intent = { op: "wait" };
            } else if (m === "move") {
              if (posArgs.length === 1) intent = { op: "move", dir: posArgs[0] };
              else if (posArgs.length === 2) intent = { op: "move", dir: [posArgs[0], posArgs[1]] };
              else throw new Error("self.move() takes dir or (dx, dz)");
            } else if (m === "take") {
              if (posArgs.length === 2 && host.directionalTake === true) {
                const [kind, dir] = posArgs;
                if ((kind !== "bush" && kind !== "ground") || typeof dir !== "string") {
                  throw new Error("self.take() takes a target kind and direction");
                }
                intent = { op: "acquire", kind, dir };
              } else {
                if (posArgs.length !== 1) throw new Error("self.take() takes 1 target");
                intent = { op: "acquire", target: normalizeRefArg(posArgs[0], line) };
              }
            } else if (m === "eat") {
              if (posArgs.length !== 1) throw new Error("self.eat() takes 1 item");
              intent = { op: "consume", target: normalizeRefArg(posArgs[0], line) };
            }
            frame.pc += 1;
            proc.yields += 1;
            proc.pendingIntent = intent;
            proc.status = "awaiting_settlement";
            return { status: "awaiting_settlement", intent };
          }

          // Unified capability call on an external/held tool handle (e.g. pouch.put(item))
          if (obj && typeof obj === "object" && typeof obj.ref === "string" &&
              Array.isArray(obj.methods) && obj.methods.includes(m)) {
            const normArgs = posArgs.map((a) => (a && typeof a === "object" && typeof a.ref === "string" ? a.ref : a));
            const intent = { op: "invoke", carrier: obj.ref, method: m, args: normArgs };
            frame.pc += 1;
            proc.yields += 1;
            proc.pendingIntent = intent;
            proc.status = "awaiting_settlement";
            return { status: "awaiting_settlement", intent };
          }

          throw new Error(`Unknown or unauthorized method '.${m}()'`);
        }
        case "RETURN": {
          const val = proc.stack.pop();
          const popped = proc.frames.pop();
          proc.stack.length = popped.baseStack;
          if (proc.frames.length === 0) {
            proc.status = "return";
            proc.returnValue = val;
            return { status: "return", intent: null };
          }
          proc.stack.push(val);
          break;
        }
        case "HALT":
          proc.status = "done";
          proc.returnValue = null;
          return { status: "done", intent: null };
        default:
          throw new Error(`Unknown opcode '${ins.op}'`);
      }
    } catch (err) {
      proc.error = err.message.startsWith("L") ? err.message : `L${line}: ${err.message}`;
      proc.status = "fault";
      proc.pendingIntent = null;
      return { status: "fault", intent: null };
    }
  }

  // Fuel exhausted: preempt cleanly to an implicit wait for this tick (SWARM_STEP).
  proc.yields += 1;
  proc.pendingIntent = { op: "wait" };
  proc.status = "preempted";
  return { status: "preempted", intent: { op: "wait" } };
}

function deliver(proc, receipt) {
  proc.ticksRun += 1;
  const wasPreempted = proc.status === "preempted";
  proc.pendingIntent = null;
  if (!wasPreempted && proc.status === "awaiting_settlement") {
    proc.stack.push(deepFreeze(receipt ? JSON.parse(JSON.stringify(receipt)) : { ok: false, reason: "missing_receipt" }));
  }
  if (proc.ticksRun >= proc.maxTicks) {
    proc.status = "horizon";
    return;
  }
  if (wasPreempted || proc.status === "awaiting_settlement") {
    proc.status = "ready";
  }
}

module.exports = {
  DEFAULT_FUEL,
  MAX_CODE,
  MAX_FUNCTIONS,
  MAX_COLLECTION,
  compileProgram,
  start,
  resume,
  deliver,
};
