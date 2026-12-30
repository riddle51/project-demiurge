# LOGOS Stage 1 零动作（wait-only）离线负控调查

## 结论

这 5 条失败的 `logic_fail` 只能证明“在冻结 evaluator/VM/世界里没有记录任何非 wait 的世界行动，所有 tick 都落成 wait”，**不能证明程序没有执行、不能证明入口函数没被调用，也不能证明模型主动选择了 wait**。

源代码与 `procStatus`/`returnValue` 都没有被 Stage 1 导出保留。本次用真实 evaluator 入口 `eval_world.cjs eval` 和冻结 `stage1.py` 分类器做了 12 条无网络、可重复的负控，证明以下互不相同的合法程序都会产生**与对应失败样本完全相同的审计可见签名**（`logic_fail`、`exec_clean=true`、`preempted_count=0`、`std_syntax_ok=true`、`replay_match=true`、事件全为 `wait`、世界 digest 相同）：入口函数已定义但未调用、被调用函数提前 return、运行时条件为假、每 tick 显式 `self.wait()`、以及顶层 `return`。因此对 5 条样本的具体归因目前是欠定的；应把“程序结束/未调用入口”产生的隐式 wait 与“程序主动 wait/条件不成立”区分开，并在下一阶段保留生成程序后再做可证伪分类。

## 调查对象与冻结条件

- 目标远端提交：`a465272e358f52546f99c6b9a4540338e40223b6`，分支 `research/genesis-logos-language-stage1-prep-2026-12-30`。
- 在隔离工作区检出该提交；未修改旧矩阵、Kernel、LOGOS、生命周期、前端或 `main`。
- 审计导出的 `source_commit`：`fd37d843012ef3208d700b4f3adca09c44e51f5b`。
- 读取文件：`genesis/experiments/logos-language-stage1-prep/STAGE1_PARTIAL_REPORT.md`、`STAGE1_PARTIAL_AUDIT.json`、`eval_world.cjs`、`stage1.py`，以及冻结的 `vm.cjs`、`parse_py.cjs`、`parse_js.cjs`、`adapter.cjs`。
- 未发送任何 Qwen/MaaS 请求、探针或重试；未获取凭据；未绕过网络策略；未推送远端。
- 冻结离线测试复核：直接运行 `node genesis/experiments/logos-language-stage1-prep/test_stage1_prep.cjs` 为 6/6 通过；`python -B -m unittest discover ... -p "test_*.py"` 为 12/12 通过。`node --test` 包装器在本机 sandbox 下因 `spawn EPERM` 无法启动子进程（环境限制，不是仓库失败）。

## 审计中可证明的事实

10 条 HTTP 200 响应全部通过格式、语法解析、执行与 replay；5 条 pass，5 条 `logic_fail`。5 条失败为：

| slot | task | arm | horizon | 事件 | `exec_clean` | `preempted_count` | `std_syntax_ok` | `logos_parse_ok` | `replay_match` | `repair_fingerprint` | `full_state_digest` |
|---:|---|---|---:|---|---|---:|---|---|---|---|---|
| 1 | T1 | py_fence | 3 | 全 wait | true | 0 | true | true | true | `b8cb27d9` | `fba0eba9780a5b95fee12052d2a69a453a862b935bedd2df9559a0ee70d196b5` |
| 2 | T1 | js_fence | 3 | 全 wait | true | 0 | true | true | true | `b8cb27d9` | `fba0eba9780a5b95fee12052d2a69a453a862b935bedd2df9559a0ee70d196b5` |
| 4 | T1 | js_json | 3 | 全 wait | true | 0 | true | true | true | `b8cb27d9` | `fba0eba9780a5b95fee12052d2a69a453a862b935bedd2df9559a0ee70d196b5` |
| 8 | T2 | py_fence | 3 | 全 wait | true | 0 | true | true | true | `c19cd7dd` | `4ddc23a9c58772f0d0760aea8dc53787691bf50f46235199541de6ec24bb7f20` |
| 9 | T3 | py_json | 4 | 全 wait | true | 0 | true | true | true | `2a1e8b53` | `5713558e903313ca96c08b437403e757301312a737d0868fc1e5154d511650b1` |

5 条失败的 `oracle_detail` 也显示世界状态未发生动作性改变：T1 为 `pos=[1,1], moves=0, E=50`；T2 为 `bag=[], bushBerries=1, fiberLoc=ground`；T3 为 `harvested=0, consumed=0, bag=[], S=26.525`（S 从 35 随 tick 衰减）。

但 `export.results` 与 `export.journal` 都没有保存生成代码，也没有保存 evaluator 实际返回的 `procStatus`、`returnValue`、tangible intent 计数或入口调用信息；因此仅凭审计 JSON 无法在“未调用入口 / 早退 / 条件不成立 / 显式 wait / 顶层 return / 其他无动作路径”之间做归因。

## 离线负控：输入与结果

复现脚本：`genesis/experiments/logos-language-stage1-noaction-audit/run_controls.py`。它通过 `stage1.node_cmd(["eval"], ...)` 调用真实 evaluator CLI `node eval_world.cjs eval`，并把结果交给冻结的 `stage1.classify_response`；没有 mock VM，也没有网络调用。完整精确输入/输出见同目录 `results.json`。

12 条控制均满足：`logosParseOk=true`、`std_syntax_ok=true`、`execClean=true`、`preemptedCount=0`、`replayMatch=true`、`oracleOk=false`、`eventsAllWait=true`、`stage1` 分类为 `logic_fail`。

| 控制 | 任务/语言 | 机制 | 精确输入代码 | `procStatus` | 与审计失败 slot 世界状态一致 |
|---|---|---|---|---|---|
| `py_T1_entry_not_called` | T1/py | 定义入口但未调用 | `def act():\n    self.move("east")` | `done` | 1, 2, 4 |
| `js_T1_entry_not_called` | T1/js | 定义入口但未调用 | `function act() {\n  self.move("east");\n}` | `done` | 1, 2, 4 |
| `py_T1_early_return` | T1/py | 被调用函数提前 return | `def act():\n    return\nact()` | `done` | 1, 2, 4 |
| `js_T1_early_return` | T1/js | 被调用函数提前 return | `function act() {\n  return;\n}\nact();` | `done` | 1, 2, 4 |
| `py_T1_condition_false` | T1/py | 运行时条件为假（T1 视野为空） | `v = self.sense()\nif len(v.nearby) > 0:\n    self.move("east")` | `done` | 1, 2, 4 |
| `js_T1_condition_false` | T1/js | 运行时条件为假（T1 视野为空） | `let v = self.sense();\nif (len(v.nearby) > 0) {\n  self.move("east");\n}` | `done` | 1, 2, 4 |
| `py_T1_explicit_wait` | T1/py | 每 tick 显式 wait | `while True:\n    self.wait()` | `horizon` | 1, 2, 4 |
| `js_T1_explicit_wait` | T1/js | 每 tick 显式 wait | `while (true) {\n  self.wait();\n}` | `horizon` | 1, 2, 4 |
| `js_T1_top_level_return` | T1/js | 顶层 return | `return;` | `return` | 1, 2, 4 |
| `py_T1_top_level_return` | T1/py | 顶层 return（冻结语法检查接受） | `return` | `return` | 1, 2, 4 |
| `py_T2_entry_not_called` | T2/py | 定义入口但未调用 | `def act():\n    v = self.sense()\n    for o in v.nearby:\n        if o.kind == "stick":\n            return self.take(o)` | `done` | 8 |
| `py_T3_entry_not_called` | T3/py | 定义入口但未调用 | `def act():\n    v = self.sense()\n    for o in v.nearby:\n        if o.kind == "bush" and o.takeable:\n            b = self.take(o)\n            if b.ok:\n                return self.eat(b)` | `done` | 9 |

补充事实：

- `vm.cjs` 只把顶层非 `FuncDef` 语句编译进 `main`；仅定义函数时 `main` 只有 `HALT`，所以 `procStatus=done` 且无 intent。
- 函数内 `return` 只返回调用者，主程序随后 `HALT`，因此 `procStatus` 仍可能是 `done`；顶层 `return` 才是 `procStatus=return`。
- 显式 `self.wait()` 与程序结束/未调用入口产生的隐式 wait，在 `sim.cjs` 中都记录 `{ok:true, op:"wait"}` 和 `wait` 事件，因此世界 digest 完全相同；但前者 `procStatus=horizon`，后者可能是 `done` 或 `return`。
- 冻结 `stage1.py` 的 Python 标准语法检查使用 `ast.parse`。在本机 Python 3.11 上 `ast.parse("return")` 成功而 `compile("return", "<x>", "exec")` 失败，因此顶层 `return` 会通过 `std_syntax_ok=true` 并被分类为 `logic_fail`，而不是 `syntax_error`/`subset_gap`。JS 检查则把代码包在函数 wrapper 中，顶层 `return` 同样通过 `stdJsSyntaxOk=true`。所以审计中的 `std_syntax_ok=true` 不能排除顶层 return。

## 可证明事实、假设与误归因

**可证明事实：**
1. 5 条失败响应在冻结 evaluator 中均无非 wait 的世界行动记录，所有 tick 都是 wait；世界 digest 与同任务的无动作基线完全一致。
2. 导出数据没有生成代码、`procStatus`、`returnValue` 或入口调用记录，因此无法从审计 JSON 唯一确定零动作原因。
3. 多种不同源代码（上述 12 条负控）都能产生与失败样本相同的审计可见字段；因此“全 wait”不是单一行为机制的充分证据。
4. 现有 `std_syntax_ok` 是语法检查而非语义/可执行模块检查；顶层 return 在冻结检查下可通过。

**假设（尚未被这 5 条证明）：**
- 模型把程序写成“定义入口函数但未调用”；
- 程序在调用函数中提前 return；
- 程序运行后因条件/视野为空未触发动作；
- 程序每 tick 显式 wait；
- 程序顶层 return 或仅做 sense/计算；
- prompt/语言卡中“program runs once”与“def/function top-level only”之间的入口约定不明确，导致模型误解。以上均需保留源代码后才能逐一验证。

**误归因风险：**
- 把“只有 wait 事件”说成“模型选择了 wait”是不成立的：它可能是程序已结束、入口未调用或提前返回后的 evaluator 隐式 wait。
- 反过来，把“只有 wait 事件”说成“程序没运行”也不成立：显式 `self.wait()` 的控制程序确实运行到 horizon，但审计可见结果与 no-op 相同。
- 把这 5 条归因于语言、传输形式或语法差异也不成立：它们全部通过格式/语法/执行/replay，且样本量只有 5，且缺少源代码。
- 不应针对这 5 条小样本硬编码提示词或修改正式规则/冻结评分；当前证据只支持改进诊断与保留源码。

## 下一阶段最小成本、可证伪的对照设计（仅提出，不执行）

1. **保留生成程序供复放（零额外模型调用）：** 在未来的新实验目录中，评估前把未修改的模型生成源码以私有、只追加方式保存（记录请求 hash、响应 hash、源码 hash），公开导出仍只放 hash 和脱敏元数据。这样任何 wait-only 结果都可离线复放并检查源代码。
2. **非评分诊断旁路（不改正式规则/冻结评分）：** 在旁路评估器中记录 `procStatus`、`returnValue`、tangible intent 计数（move/take/eat/wait 分开）、入口是否被调用、以及是否只有隐式 wait。原冻结评分字段保持不变；诊断字段只用于研究归因。
3. **离线分类器与回归门（零模型成本）：** 对保留的源码运行确定性分类器，把 wait-only 分为：入口未调用/空 main、提前 return、条件或循环体未执行、显式 wait、其他无动作、以及 fault/preempt（非 logic_fail）。用本次 12 条负控 + 现有 12/12 witness 做回归测试；任何分类器若把显式 wait 与未调用入口混为一类，即失败。
4. **可证伪的对照：** 预注册正控（12/12 witness 必须 pass）与负控（上述控制必须得到预期 outcome、digest 和 `procStatus`）；对保留源码的每条新 wait-only 响应，先由分类器给出唯一机制，再检查是否与 `procStatus`/intent 记录一致。若不一致，停止归因并报告，不重试模型请求。
5. **如确需更高复杂度：** 只提出一个小型、预注册的 Stage 1b 设计：保留源码 + 非评分诊断字段，并加入一个镜像/偏移 rival 的 T6 对照来检验 receipt-driven branching；不扩大当前矩阵、不重发 slot 11、不修改默认语法或正式评分。是否执行需另行授权。

## 复现命令与限制

在隔离仓库根目录运行（零网络）：

```sh
python -B genesis/experiments/logos-language-stage1-noaction-audit/run_controls.py genesis/experiments/logos-language-stage1-noaction-audit/results.json
node genesis/experiments/logos-language-stage1-prep/test_stage1_prep.cjs
python -B -m unittest discover -s genesis/experiments/logos-language-stage1-prep -p "test_*.py" -v
```

限制：
- 本调查没有恢复或猜测 5 条失败响应的源代码；所有负控均为人工构造的合法程序，不代表模型实际写出的代码。
- 本机 `node --test` 因 sandbox 子进程 `spawn EPERM` 失败，故 JS 测试直接执行测试文件；Python unittest 12/12 正常。
- `stage1.py` 的 `classify_response` 通过 synthetic fence reply 调用，但 evaluator 调用的是真实 CLI 入口 `eval_world.cjs eval`；传输层本身不是本次零动作归因的变量。
- 未执行任何 live 请求、探针或重试；未修改任何冻结文件、旧矩阵或评分规则；新增文件仅在 `genesis/experiments/logos-language-stage1-noaction-audit/` 下。

## 独立复核

协调者在原提交上复跑全部 12 个负控，与 results.json 逐字段相同。这里的“无行动”仅指没有非 wait 的世界行动；显式 self.wait() 本身是一次主动接口调用，不应被称作没有 intent。匹配的是列出的分类、事件与世界状态字段，并非证明生成程序完全相同。顶层 return 通过冻结分类器，不代表在标准 Python 模块中可执行。此轮没有新增模型请求。
