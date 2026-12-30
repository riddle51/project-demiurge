// Lightweight indentation-aware Python-like surface parser for Capability-Direct LOGOS.
// Provenance:
// - Emits the exact same shared AST consumed by vm.cjs as parse_js.cjs.
// - Original offline research prototype; zero external dependencies, no host Python execution.
"use strict";

const MAX_SOURCE = 4096;
const MAX_TOKENS = 768;

const KEYWORDS = new Set([
  "def", "if", "elif", "else", "while", "for", "in", "not", "and", "or",
  "break", "continue", "return", "pass", "True", "False", "None",
]);

function tokenize(source) {
  if (typeof source !== "string" || !source.trim() || source.length > MAX_SOURCE) {
    throw new Error(`L1: Source must be 1..${MAX_SOURCE} characters`);
  }
  const tokens = [];
  const indentStack = [0];
  let parenDepth = 0;
  let pos = 0;
  let line = 1;
  let atLineStart = true;

  const pushTok = (type, value, ln) => {
    if (tokens.length >= MAX_TOKENS) throw new Error(`L${ln}: Program exceeds ${MAX_TOKENS} tokens`);
    tokens.push({ type, value, line: ln });
  };

  while (pos < source.length) {
    if (atLineStart && parenDepth === 0) {
      let col = 0;
      while (pos < source.length && (source[pos] === " " || source[pos] === "\t")) {
        if (source[pos] === "\t") throw new Error(`L${line}: Use spaces instead of tabs for indentation`);
        col += 1;
        pos += 1;
      }
      if (pos >= source.length) break;
      if (source[pos] === "\r") { pos += 1; continue; }
      if (source[pos] === "\n") { pos += 1; line += 1; continue; }
      if (source[pos] === "#") {
        while (pos < source.length && source[pos] !== "\n") pos += 1;
        continue;
      }
      const prev = indentStack[indentStack.length - 1];
      if (col > prev) {
        indentStack.push(col);
        pushTok("INDENT", "", line);
      } else if (col < prev) {
        while (indentStack.length > 1 && indentStack[indentStack.length - 1] > col) {
          indentStack.pop();
          pushTok("DEDENT", "", line);
        }
        if (indentStack[indentStack.length - 1] !== col) {
          throw new Error(`L${line}: Inconsistent indentation`);
        }
      }
      atLineStart = false;
    }

    const ch = source[pos];
    if (ch === " " || ch === "\t" || ch === "\r") {
      pos += 1;
      continue;
    }
    if (ch === "#") {
      while (pos < source.length && source[pos] !== "\n") pos += 1;
      continue;
    }
    if (ch === "\n") {
      pos += 1;
      if (parenDepth === 0) {
        if (tokens.length > 0 && tokens[tokens.length - 1].type !== "NEWLINE" &&
            tokens[tokens.length - 1].type !== "INDENT" && tokens[tokens.length - 1].type !== "DEDENT") {
          pushTok("NEWLINE", "\n", line);
        }
        atLineStart = true;
      }
      line += 1;
      continue;
    }
    // Triple or single/double quoted string
    if (ch === "'" || ch === '"') {
      const startLine = line;
      const triple = source.slice(pos, pos + 3) === ch.repeat(3);
      const quote = triple ? ch.repeat(3) : ch;
      pos += quote.length;
      let str = "";
      let closed = false;
      while (pos < source.length) {
        if (source.startsWith(quote, pos)) {
          pos += quote.length;
          closed = true;
          break;
        }
        const c = source[pos++];
        if (c === "\n") {
          if (!triple) throw new Error(`L${startLine}: Unterminated string literal`);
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
          else throw new Error(`L${line}: Unsupported escape '\\${esc}'`);
        } else {
          str += c;
        }
      }
      if (!closed) throw new Error(`L${startLine}: Unterminated string literal`);
      pushTok("STR", str, startLine);
      continue;
    }
    // Number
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
    // Identifier / keyword
    if (/[A-Za-z_]/.test(ch)) {
      let end = pos;
      while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end += 1;
      const word = source.slice(pos, end);
      pushTok(KEYWORDS.has(word) ? "KW" : "ID", word, line);
      pos = end;
      continue;
    }
    // Two-char operators
    const two = source.slice(pos, pos + 2);
    if (["==", "!=", "<=", ">=", "//", "+=", "-=", "*=", "%="].includes(two)) {
      pushTok("OP", two, line);
      pos += 2;
      continue;
    }
    // Single-char punct/op
    if ("+-*/%<>=()[]{},:.".includes(ch)) {
      if ("([{".includes(ch)) parenDepth += 1;
      else if (")]}".includes(ch)) parenDepth = Math.max(0, parenDepth - 1);
      pushTok("OP", ch, line);
      pos += 1;
      continue;
    }
    throw new Error(`L${line}: Unexpected character '${ch}'`);
  }

  if (tokens.length > 0 && tokens[tokens.length - 1].type !== "NEWLINE" &&
      tokens[tokens.length - 1].type !== "DEDENT") {
    pushTok("NEWLINE", "\n", line);
  }
  while (indentStack.length > 1) {
    indentStack.pop();
    pushTok("DEDENT", "", line);
  }
  pushTok("EOF", "", line);
  return tokens;
}

function parsePy(source) {
  const tokens = tokenize(source);
  let p = 0;
  const peek = (k = 0) => tokens[Math.min(p + k, tokens.length - 1)];
  const fail = (msg) => { throw new Error(`L${peek().line}: ${msg}`); };
  const match = (type, value) => {
    const t = peek();
    if (t.type === type && (value === undefined || t.value === value)) {
      p += 1;
      return t;
    }
    return null;
  };
  const expect = (type, value) => {
    const t = match(type, value);
    if (!t) fail(`Expected ${value ?? type}, got '${peek().value || peek().type}'`);
    return t;
  };

  function parseBlock() {
    expect("OP", ":");
    expect("NEWLINE");
    expect("INDENT");
    const body = [];
    while (peek().type !== "DEDENT" && peek().type !== "EOF") {
      if (match("NEWLINE")) continue;
      body.push(parseStmt());
    }
    expect("DEDENT");
    return body;
  }

  function parseIfChain() {
    const kw = expect("KW");
    const test = parseExpr();
    const body = parseBlock();
    let orelse = [];
    if (peek().type === "KW" && peek().value === "elif") {
      orelse = [parseIfChain()];
    } else if (match("KW", "else")) {
      orelse = parseBlock();
    }
    return { type: "If", test, body, orelse, line: kw.line };
  }

  function parseStmt() {
    const t = peek();
    if (t.type === "KW" && t.value === "def") {
      p += 1;
      const name = expect("ID").value;
      expect("OP", "(");
      const params = [];
      if (!match("OP", ")")) {
        do {
          params.push(expect("ID").value);
        } while (match("OP", ","));
        expect("OP", ")");
      }
      const body = parseBlock();
      return { type: "FuncDef", name, params, body, line: t.line };
    }
    if (t.type === "KW" && t.value === "if") return parseIfChain();
    if (t.type === "KW" && t.value === "while") {
      p += 1;
      const test = parseExpr();
      const body = parseBlock();
      return { type: "While", test, body, line: t.line };
    }
    if (t.type === "KW" && t.value === "for") {
      p += 1;
      const target = expect("ID").value;
      expect("KW", "in");
      const iter = parseExpr();
      const body = parseBlock();
      return { type: "For", target, iter, body, line: t.line };
    }
    if (t.type === "KW" && t.value === "return") {
      p += 1;
      let value = null;
      if (peek().type !== "NEWLINE") value = parseExpr();
      expect("NEWLINE");
      return { type: "Return", value, line: t.line };
    }
    if (t.type === "KW" && t.value === "break") {
      p += 1;
      expect("NEWLINE");
      return { type: "Break", line: t.line };
    }
    if (t.type === "KW" && t.value === "continue") {
      p += 1;
      expect("NEWLINE");
      return { type: "Continue", line: t.line };
    }
    if (t.type === "KW" && t.value === "pass") {
      p += 1;
      expect("NEWLINE");
      return { type: "Pass", line: t.line };
    }
    // Assignment or expression statement
    if (t.type === "ID" && peek(1).type === "OP" && ["=", "+=", "-=", "*=", "%="].includes(peek(1).value)) {
      const target = p++;
      const opTok = tokens[p++];
      const value = parseExpr();
      expect("NEWLINE");
      return {
        type: "Assign",
        target: tokens[target].value,
        op: opTok.value === "=" ? undefined : opTok.value,
        value,
        line: t.line,
      };
    }
    const expr = parseExpr();
    expect("NEWLINE");
    return { type: "Expr", value: expr, line: t.line };
  }

  function parseExpr() { return parseOr(); }

  function parseOr() {
    let left = parseAnd();
    while (peek().type === "KW" && peek().value === "or") {
      const op = tokens[p++];
      left = { type: "Binary", op: "or", left, right: parseAnd(), line: op.line };
    }
    return left;
  }

  function parseAnd() {
    let left = parseNot();
    while (peek().type === "KW" && peek().value === "and") {
      const op = tokens[p++];
      left = { type: "Binary", op: "and", left, right: parseNot(), line: op.line };
    }
    return left;
  }

  function parseNot() {
    if (peek().type === "KW" && peek().value === "not") {
      const op = tokens[p++];
      return { type: "Unary", op: "not", arg: parseNot(), line: op.line };
    }
    return parseCmp();
  }

  function parseCmp() {
    let left = parseAdd();
    while (true) {
      if (peek().type === "OP" && ["==", "!=", "<", "<=", ">", ">="].includes(peek().value)) {
        const op = tokens[p++];
        left = { type: "Binary", op: op.value, left, right: parseAdd(), line: op.line };
      } else if (peek().type === "KW" && peek().value === "in") {
        const op = tokens[p++];
        left = { type: "Binary", op: "in", left, right: parseAdd(), line: op.line };
      } else if (peek().type === "KW" && peek().value === "not" && peek(1).type === "KW" && peek(1).value === "in") {
        const op = tokens[p++];
        p += 1;
        left = { type: "Binary", op: "not in", left, right: parseAdd(), line: op.line };
      } else {
        break;
      }
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek().type === "OP" && (peek().value === "+" || peek().value === "-")) {
      const op = tokens[p++];
      left = { type: "Binary", op: op.value, left, right: parseMul(), line: op.line };
    }
    return left;
  }

  function parseMul() {
    let left = parseUnary();
    while (peek().type === "OP" && ["*", "//", "/", "%"].includes(peek().value)) {
      const op = tokens[p++];
      left = { type: "Binary", op: op.value, left, right: parseUnary(), line: op.line };
    }
    return left;
  }

  function parseUnary() {
    if (peek().type === "OP" && peek().value === "-") {
      const op = tokens[p++];
      return { type: "Unary", op: "-", arg: parseUnary(), line: op.line };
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
        const kwargs = [];
        if (!match("OP", ")")) {
          do {
            if (peek().type === "OP" && peek().value === ")") break;
            if (peek().type === "ID" && peek(1).type === "OP" && peek(1).value === "=") {
              const k = tokens[p++].value;
              p += 1;
              kwargs.push([k, parseExpr()]);
            } else {
              if (kwargs.length > 0) fail("Positional argument follows keyword argument");
              args.push(parseExpr());
            }
          } while (match("OP", ","));
          expect("OP", ")");
        }
        node = { type: "Call", callee: node, args, kwargs, line: node.line };
      } else {
        break;
      }
    }
    return node;
  }

  function parsePrimary() {
    const t = peek();
    if (match("NUM")) return { type: "Lit", value: t.value, line: t.line };
    if (match("STR")) return { type: "Lit", value: t.value, line: t.line };
    if (match("KW", "True")) return { type: "Lit", value: true, line: t.line };
    if (match("KW", "False")) return { type: "Lit", value: false, line: t.line };
    if (match("KW", "None")) return { type: "Lit", value: null, line: t.line };
    if (match("ID")) return { type: "Name", id: t.value, line: t.line };
    if (match("OP", "(")) {
      const expr = parseExpr();
      expect("OP", ")");
      return expr;
    }
    if (match("OP", "[")) {
      const elements = [];
      if (!match("OP", "]")) {
        do {
          if (peek().type === "OP" && peek().value === "]") break;
          elements.push(parseExpr());
        } while (match("OP", ","));
        expect("OP", "]");
      }
      return { type: "List", elements, line: t.line };
    }
    if (match("OP", "{")) {
      const entries = [];
      if (!match("OP", "}")) {
        do {
          if (peek().type === "OP" && peek().value === "}") break;
          const k = parseExpr();
          expect("OP", ":");
          const v = parseExpr();
          entries.push([k, v]);
        } while (match("OP", ","));
        expect("OP", "}");
      }
      return { type: "Dict", entries, line: t.line };
    }
    fail(`Unexpected token '${t.value || t.type}'`);
  }

  const body = [];
  while (peek().type !== "EOF") {
    if (match("NEWLINE")) continue;
    body.push(parseStmt());
  }
  return { type: "Program", body };
}

module.exports = { parsePy, MAX_SOURCE, MAX_TOKENS };
