// Lightweight brace-delimited JS-like surface parser for Capability-Direct LOGOS.
// Provenance:
// - Emits the exact same shared AST consumed by vm.cjs as parse_py.cjs.
// - Adapted surface familiarity from genesis/vm.js; zero host eval or external dependencies.
"use strict";

const MAX_SOURCE = 4096;
const MAX_TOKENS = 768;

const KEYWORDS = new Set([
  "function", "let", "const", "if", "else", "while", "for", "of",
  "break", "continue", "return", "true", "false", "null",
]);

function tokenize(source) {
  if (typeof source !== "string" || !source.trim() || source.length > MAX_SOURCE) {
    throw new Error(`L1: Source must be 1..${MAX_SOURCE} characters`);
  }
  const tokens = [];
  let pos = 0;
  let line = 1;

  const pushTok = (type, value, ln) => {
    if (tokens.length >= MAX_TOKENS) throw new Error(`L${ln}: Program exceeds ${MAX_TOKENS} tokens`);
    tokens.push({ type, value, line: ln });
  };

  while (pos < source.length) {
    const ch = source[pos];
    if (ch === " " || ch === "\t" || ch === "\r") { pos += 1; continue; }
    if (ch === "\n") {
      pos += 1;
      if (tokens.length > 0 && tokens[tokens.length - 1].type !== "NEWLINE") {
        pushTok("NEWLINE", "\n", line);
      }
      line += 1;
      continue;
    }
    if (ch === "/" && source[pos + 1] === "/") {
      while (pos < source.length && source[pos] !== "\n") pos += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const startLine = line;
      const quote = ch;
      pos += 1;
      let str = "";
      let closed = false;
      while (pos < source.length) {
        const c = source[pos++];
        if (c === quote) { closed = true; break; }
        if (c === "\n") {
          if (quote !== "`") throw new Error(`L${startLine}: Unterminated string literal`);
          line += 1;
          str += "\n";
        } else if (c === "\\") {
          if (pos >= source.length) throw new Error(`L${startLine}: Unterminated escape`);
          const esc = source[pos++];
          if (esc === "n") str += "\n";
          else if (esc === "t") str += "\t";
          else if (esc === "r") str += "\r";
          else if (esc === "\\") str += "\\";
          else if (esc === "'") str += "'";
          else if (esc === '"') str += '"';
          else if (esc === "`") str += "`";
          else throw new Error(`L${line}: Unsupported escape '\\${esc}'`);
        } else {
          str += c;
        }
      }
      if (!closed) throw new Error(`L${startLine}: Unterminated string literal`);
      pushTok("STR", str, startLine);
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let end = pos;
      while (end < source.length && /[0-9]/.test(source[end])) end += 1;
      if (end < source.length && source[end] === "." && /[0-9]/.test(source[end + 1] || "")) {
        end += 1;
        while (end < source.length && /[0-9]/.test(source[end])) end += 1;
      }
      pushTok("NUM", Number(source.slice(pos, end)), line);
      pos = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = pos;
      while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end += 1;
      const word = source.slice(pos, end);
      pushTok(KEYWORDS.has(word) ? "KW" : "ID", word, line);
      pos = end;
      continue;
    }
    const three = source.slice(pos, pos + 3);
    if (three === "===" || three === "!==") {
      pushTok("OP", three, line);
      pos += 3;
      continue;
    }
    const two = source.slice(pos, pos + 2);
    if (["==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "%="].includes(two)) {
      pushTok("OP", two, line);
      pos += 2;
      continue;
    }
    if ("+-*/%<>=!(){}[],;.:".includes(ch)) {
      pushTok("OP", ch, line);
      pos += 1;
      continue;
    }
    throw new Error(`L${line}: Unexpected character '${ch}'`);
  }
  pushTok("EOF", "", line);
  return tokens;
}

function parseJs(source) {
  const tokens = tokenize(source);
  let p = 0;

  const skipNL = () => { while (tokens[p].type === "NEWLINE") p += 1; };
  const peek = (k = 0) => tokens[Math.min(p + k, tokens.length - 1)];
  const peekSig = () => {
    let i = p;
    while (tokens[i].type === "NEWLINE") i += 1;
    return tokens[i];
  };
  const fail = (msg) => { throw new Error(`L${peek().line}: ${msg}`); };
  const match = (type, value) => {
    const t = peek();
    if (t.type === type && (value === undefined || t.value === value)) { p += 1; return t; }
    return null;
  };
  const expect = (type, value) => {
    skipNL();
    const t = match(type, value);
    if (!t) fail(`Expected ${value ?? type}, got '${peek().value || peek().type}'`);
    return t;
  };
  const endStmt = () => {
    const t = peek();
    if (t.type === "OP" && t.value === ";") { p += 1; return; }
    if (t.type === "NEWLINE") { skipNL(); return; }
    if (t.type === "OP" && t.value === "}") return;
    if (t.type === "EOF") return;
    fail(`Expected ';' or newline, got '${t.value || t.type}'`);
  };

  function parseBlock() {
    expect("OP", "{");
    const body = [];
    skipNL();
    while (!(peek().type === "OP" && peek().value === "}") && peek().type !== "EOF") {
      if (match("OP", ";")) { skipNL(); continue; }
      body.push(parseStmt());
      skipNL();
    }
    expect("OP", "}");
    return body;
  }

  function parseIf() {
    const kw = expect("KW", "if");
    expect("OP", "(");
    const test = parseExpr();
    expect("OP", ")");
    const body = parseBlock();
    let orelse = [];
    if (peekSig().type === "KW" && peekSig().value === "else") {
      skipNL();
      p += 1;
      if (peekSig().type === "KW" && peekSig().value === "if") {
        skipNL();
        orelse = [parseIf()];
      } else {
        orelse = parseBlock();
      }
    }
    return { type: "If", test, body, orelse, line: kw.line };
  }

  function parseStmt() {
    skipNL();
    const t = peek();
    if (t.type === "KW" && t.value === "function") {
      p += 1;
      const name = expect("ID").value;
      expect("OP", "(");
      const params = [];
      skipNL();
      if (!match("OP", ")")) {
        do {
          params.push(expect("ID").value);
          skipNL();
        } while (match("OP", ","));
        expect("OP", ")");
      }
      const body = parseBlock();
      return { type: "FuncDef", name, params, body, line: t.line };
    }
    if (t.type === "KW" && t.value === "if") return parseIf();
    if (t.type === "KW" && t.value === "while") {
      p += 1;
      expect("OP", "(");
      const test = parseExpr();
      expect("OP", ")");
      const body = parseBlock();
      return { type: "While", test, body, line: t.line };
    }
    if (t.type === "KW" && t.value === "for") {
      p += 1;
      expect("OP", "(");
      if (peek().type === "KW" && (peek().value === "let" || peek().value === "const")) p += 1;
      const target = expect("ID").value;
      expect("KW", "of");
      const iter = parseExpr();
      expect("OP", ")");
      const body = parseBlock();
      return { type: "For", target, iter, body, line: t.line };
    }
    if (t.type === "KW" && (t.value === "let" || t.value === "const")) {
      p += 1;
      const target = expect("ID").value;
      expect("OP", "=");
      const value = parseExpr();
      endStmt();
      return { type: "Assign", target, value, line: t.line };
    }
    if (t.type === "KW" && t.value === "return") {
      p += 1;
      let value = null;
      if (peek().type !== "NEWLINE" && !(peek().type === "OP" && (peek().value === ";" || peek().value === "}")) && peek().type !== "EOF") {
        value = parseExpr();
      }
      endStmt();
      return { type: "Return", value, line: t.line };
    }
    if (t.type === "KW" && t.value === "break") {
      p += 1;
      endStmt();
      return { type: "Break", line: t.line };
    }
    if (t.type === "KW" && t.value === "continue") {
      p += 1;
      endStmt();
      return { type: "Continue", line: t.line };
    }
    if (t.type === "ID" && peek(1).type === "OP" && (peek(1).value === "++" || peek(1).value === "--")) {
      const target = tokens[p++].value;
      const op = tokens[p++].value;
      endStmt();
      return {
        type: "Assign",
        target,
        op: op === "++" ? "+=" : "-=",
        value: { type: "Lit", value: 1, line: t.line },
        line: t.line,
      };
    }
    if (t.type === "ID" && peek(1).type === "OP" && ["=", "+=", "-=", "*=", "%="].includes(peek(1).value)) {
      const target = tokens[p++].value;
      const opTok = tokens[p++];
      const value = parseExpr();
      endStmt();
      return {
        type: "Assign",
        target,
        op: opTok.value === "=" ? undefined : opTok.value,
        value,
        line: t.line,
      };
    }
    const expr = parseExpr();
    endStmt();
    return { type: "Expr", value: expr, line: t.line };
  }

  function parseExpr() { skipNL(); return parseOr(); }

  function parseOr() {
    let left = parseAnd();
    while (peek().type === "OP" && peek().value === "||") {
      const op = tokens[p++];
      skipNL();
      left = { type: "Binary", op: "or", left, right: parseAnd(), line: op.line };
    }
    return left;
  }

  function parseAnd() {
    let left = parseCmp();
    while (peek().type === "OP" && peek().value === "&&") {
      const op = tokens[p++];
      skipNL();
      left = { type: "Binary", op: "and", left, right: parseCmp(), line: op.line };
    }
    return left;
  }

  function parseCmp() {
    let left = parseAdd();
    while (peek().type === "OP" && ["===", "!==", "==", "!=", "<", "<=", ">", ">="].includes(peek().value)) {
      const op = tokens[p++];
      skipNL();
      const norm = op.value === "===" ? "==" : op.value === "!==" ? "!=" : op.value;
      left = { type: "Binary", op: norm, left, right: parseAdd(), line: op.line };
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek().type === "OP" && (peek().value === "+" || peek().value === "-")) {
      const op = tokens[p++];
      skipNL();
      left = { type: "Binary", op: op.value, left, right: parseMul(), line: op.line };
    }
    return left;
  }

  function parseMul() {
    let left = parseUnary();
    while (peek().type === "OP" && ["*", "/", "%"].includes(peek().value)) {
      const op = tokens[p++];
      skipNL();
      left = { type: "Binary", op: op.value, left, right: parseUnary(), line: op.line };
    }
    return left;
  }

  function parseUnary() {
    if (peek().type === "OP" && (peek().value === "!" || peek().value === "-")) {
      const op = tokens[p++];
      skipNL();
      return { type: "Unary", op: op.value === "!" ? "not" : "-", arg: parseUnary(), line: op.line };
    }
    return parsePostfix();
  }

  function parsePostfix() {
    let node = parsePrimary();
    while (true) {
      if (match("OP", ".")) {
        const name = expect("ID");
        node = { type: "Attr", object: node, attr: name.value, line: name.line };
      } else if (match("OP", "[")) {
        const idx = parseExpr();
        expect("OP", "]");
        node = { type: "Index", object: node, index: idx, line: node.line };
      } else if (match("OP", "(")) {
        const args = [];
        skipNL();
        if (!match("OP", ")")) {
          do {
            skipNL();
            if (peek().type === "OP" && peek().value === ")") break;
            args.push(parseExpr());
            skipNL();
          } while (match("OP", ","));
          expect("OP", ")");
        }
        node = { type: "Call", callee: node, args, kwargs: [], line: node.line };
      } else {
        break;
      }
    }
    return node;
  }

  function parsePrimary() {
    skipNL();
    const t = peek();
    if (match("NUM")) return { type: "Lit", value: t.value, line: t.line };
    if (match("STR")) return { type: "Lit", value: t.value, line: t.line };
    if (match("KW", "true")) return { type: "Lit", value: true, line: t.line };
    if (match("KW", "false")) return { type: "Lit", value: false, line: t.line };
    if (match("KW", "null")) return { type: "Lit", value: null, line: t.line };
    if (match("ID")) return { type: "Name", id: t.value, line: t.line };
    if (match("OP", "(")) {
      const expr = parseExpr();
      expect("OP", ")");
      return expr;
    }
    if (match("OP", "[")) {
      const elements = [];
      skipNL();
      if (!match("OP", "]")) {
        do {
          skipNL();
          if (peek().type === "OP" && peek().value === "]") break;
          elements.push(parseExpr());
          skipNL();
        } while (match("OP", ","));
        expect("OP", "]");
      }
      return { type: "List", elements, line: t.line };
    }
    if (match("OP", "{")) {
      const entries = [];
      skipNL();
      if (!match("OP", "}")) {
        do {
          skipNL();
          if (peek().type === "OP" && peek().value === "}") break;
          let k;
          if (peek().type === "ID" && peek(1).type === "OP" && peek(1).value === ":") {
            const idTok = tokens[p++];
            k = { type: "Lit", value: idTok.value, line: idTok.line };
          } else {
            k = parseExpr();
          }
          expect("OP", ":");
          const v = parseExpr();
          entries.push([k, v]);
          skipNL();
        } while (match("OP", ","));
        expect("OP", "}");
      }
      return { type: "Dict", entries, line: t.line };
    }
    fail(`Unexpected token '${t.value || t.type}'`);
  }

  const body = [];
  skipNL();
  while (peek().type !== "EOF") {
    if (match("OP", ";")) { skipNL(); continue; }
    body.push(parseStmt());
    skipNL();
  }
  return { type: "Program", body };
}

module.exports = { parseJs, MAX_SOURCE, MAX_TOKENS };
