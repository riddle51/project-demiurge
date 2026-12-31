// Original offline bridge. Compared against the integration adapter (see SLICE.md).
// No source rewriting or host execution of guest text.
"use strict";
const readline = require("node:readline");
const { parsePy } = require("../logos-creature-boundary/parse_py.cjs");
const vm = require("../logos-creature-boundary/vm.cjs");
const { deepFreeze } = require("../creature-logos-integration-audit/adapter.cjs");

let proc;
readline.createInterface({ input: process.stdin }).on("line", line => {
  const packet = JSON.parse(line);
  if (!proc) {
    proc = vm.start(vm.compileProgram(parsePy(packet.source)), { fuel: 512, maxTicks: 12 });
  } else {
    vm.deliver(proc, packet.receipt);
  }
  const view = deepFreeze(packet.view);
  const step = vm.resume(proc, { sense: () => view, allowInvent: false });
  // Pass the entire yielded intent, including carrier, method and positional arguments.
  console.log(JSON.stringify({ ...step, result: proc.returnValue, error: proc.error }));
});
