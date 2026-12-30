# LOGOS Stage 1 下一轮最小诊断与复放方案（离线准备）

## 结论

只采用一个高杠杆方案：**私有保存原始生成源码 + 非侵入式观测原型输出脱敏诊断旁路**。原型 `observe_program.cjs` 读取一次提交的私有源码文件，复用冻结的 parser/VM/world 运行，不修改冻结文件、世界结算、语法或评分；输出中**不包含原始源码文本**，只包含源码 hash、静态源码特征、实际执行证据和诊断分类。

原型已在独立实验目录中用现有 **12 个见证 + 12 个负控**验证：24/24 与冻结 `eval_world.cjs` 的 16 个世界/评分字段完全一致，24/24 得到预期诊断，0 失败。无需修改 VM 正式机制；若未来独立审查希望避免对单进程 `proc.frames` 数组方法做观测包装，最小正式替代方案仅是给 `logosVm.start/resume` 增加可选 observer 回调，本次未做。

静态源码证据与实际执行证据严格分开：例如入口未调用负控的源码里存在 `self.move`（静态 tangible 调用计数为 1），但实际执行 `non_wait_intents=0`、`function_entries=[]`；顶层 `return` 的 `std_syntax_ok=true` 只表示通过冻结检查器的 `ast.parse`/函数 wrapper，不代表它是标准 Python 模块或标准 Node 脚本的合法顶层代码。

## 目标与边界

- 目标：从一次提交的原始生成源码（只保存在私有目录、无凭据、禁止公开原样内容）及其过程信息，区分：没有调用入口、程序计算后结束、主动等待、实际非 wait 调用、以及最终目标结果。
- 不修改旧实验脚本、旧矩阵、冻结状态、Kernel、LOGOS、生命周期、前端或 `main`；不改变世界结算、语法、评分。
- 不针对 5 条未知源码硬编码；不发起真实模型请求、网络探针、不绕过策略、不重发未决 slot、不启动新的付费测试。
- 本次全部为离线本地工作；未推送远端。

## 单方案设计

### 1. 私有源码保存契约（未来运行器使用，本次仅设计）

- 未来新实验的运行目录保持私有（建议 0700），每个响应在评估前把**未修改的原始生成源码**写入私有目录，文件名由请求 hash 决定；不写入公开导出，不进入 git，不需要凭据。
- 公开/审计侧只记录 `source_sha256`、`source_chars`、源码静态特征摘要和诊断旁路 JSON；任何原样源码都不进入公开报告或导出。
- 保存源码与评估解耦：即使评估崩溃、replay anomaly 或进程中断，源码仍可供独立审查复放。

### 2. 观测原型 `observe_program.cjs`

原型位于 `genesis/experiments/logos-language-stage1-diagnostics-prep/observe_program.cjs`，使用与冻结 `eval_world.cjs` 相同的 parser、`logosVm.compileProgram/start/resume/deliver`、`repairSim`、adapter、task config、horizon、fuel 与 oracle。它只额外记录：

- **源码静态证据 `source_evidence`**：`source_sha256`、`source_chars/bytes`、parse 结果、顶层函数定义、顶层语句类型、顶层非 `FuncDef` 语句数、顶层 `return` 数、AST 中 `self.*` 调用的静态计数和静态 tangible 调用数。
- **实际执行证据 `execution_evidence`**：`proc_status`、`return_value`、`vm_steps/vm_yields/vm_resume_calls`、每 tick 的 implicit wait 记录、VM intent 按 op 计数（move/acquire/consume/wait）、kernel intent 计数、`non_wait_intents`、`explicit_wait_intents`、`preempted_wait_intents`、实际函数进入/返回记录、intent trace、世界事件、oracle 结果、fingerprint/digest/replayMatch。
- **诊断 `diagnosis`**：
  - `entry_not_invoked_no_action`：源码只有函数定义，实际无函数进入、无任何 intent；
  - `computed_then_ended_no_action`：有顶层代码或函数调用但未产生 tangible intent，子类区分被调用函数提前返回、条件/路径未到达 tangible 调用、顶层 return、纯计算/空操作；
  - `explicit_wait_only`：VM 实际返回了显式 `self.wait()` intent（`awaiting_settlement`），且无非 wait intent；
  - `non_wait_call_observed`：VM 实际返回了非 wait intent（move/acquire/consume 等），并同时记录世界结算事件与最终 objective；
  - 另含 `preempted_no_tangible_call`、`execution_fault`、`parse_error` 处理；最终目标用独立的 `objective` 字段（`pass` / `oracle_ok_but_unscored` / `fail`）表达，不与动作分类混淆。

原型对 `proc.frames` 的单进程数组实例做 `push/pop` 观测包装以记录实际函数进入/返回；不修改 `vm.cjs`。若必须改 VM 正式机制，最小方案是在 `logosVm.start`/`resume` 增加可选 observer 回调，只发出 call/return/intent 事件；当前不需要，也未执行。

### 3. 验证门

`validate_controls.cjs` 在独立实验目录中运行，比较：

1. `observeProgram` 与冻结 `evalWorld.evaluateProgram` 的 16 个字段：`logosParseOk`、`parseError`、`stdJsSyntaxOk`、`stdJsSyntaxError`、`execClean`、`preemptedCount`、`faultError`、`procStatus`、`returnValue`、`oracleOk`、`oraclePass`、`oracleDetail`、`repairFingerprint`、`fullStateDigest`、`replayMatch`、`eventsSummary`；
2. 12 个见证必须全部诊断为 `non_wait_call_observed` 且 `objective=pass`；
3. 12 个负控必须得到各自预期分类、`objective=fail`、`non_wait_intents=0`；
4. 输出必须 `source_redacted=true`，不含原始源码字段。

## 验证结果

- 输入：`eval_world.cjs` 中 T1–T6 × py/js 的 12 个见证；`logos-language-stage1-noaction-audit/results.json` 中的 12 个负控。
- 结果：24/24 parity 一致；24/24 预期诊断一致；0 failures。
- 12 个见证：全部 `non_wait_call_observed` + `objective=pass`；`non_wait_intents` 为 1–5，`explicit_wait_intents=0`。
- 12 个负控：
  - 4 条入口未调用 → `entry_not_invoked_no_action`，`proc_status=done`，`function_entries=[]`，静态 tangible 调用数为 1 或 2 但实际 `non_wait_intents=0`；
  - 2 条被调用函数提前 return → `computed_then_ended_no_action` / `called_function_returned_before_tangible_call`，`function_entries=1`，`proc_status=done`；
  - 2 条运行时条件为假 → `computed_then_ended_no_action` / `tangible_call_text_not_reached_or_condition_false`，静态 tangible 调用数为 1，实际 `non_wait_intents=0`；
  - 2 条显式 wait → `explicit_wait_only`，`explicit_wait_intents=3`，`proc_status=horizon`，`non_wait_intents=0`；
  - 2 条顶层 return → `computed_then_ended_no_action` / `top_level_return`，`proc_status=return`，`non_wait_intents=0`。
- CLI 脱敏验证：用临时私有源码文件运行 `observe_program.cjs --task T1 --lang py --source-file <private> --out <json>`，输出 `source_redacted=true`，JSON 中不含源码文本，诊断为 `entry_not_invoked_no_action`；临时文件已删除。
- 冻结测试复核：直接运行 `test_stage1_prep.cjs` 6/6 通过；Python unittest 12/12 通过。
- 完整验证结果见同目录 `validation.json`（已脱敏，不含原始源码）。

## 可证明事实、限制与不混淆项

**可证明事实：**
1. 观测原型在 24 个现有 fixture 上不改变任何冻结世界结算/语法/评分字段；
2. 它结合分开记录的静态源码特征与实际执行证据区分入口未调用、计算后结束、显式 wait 和非 wait 调用，并独立给出 objective；
3. 静态源码特征与执行证据可以出现差异（入口未调用/条件为假时源码有 tangible 调用但执行无 intent），因此不能把静态源码当成已执行证据。

**限制：**
- 原型不是通用 profiler：只记录 VM 对外返回的 intent、进程状态、函数进入/返回和世界事件；不记录每条字节码/源码行号。
- `computed_then_ended_no_action` 的“条件/路径未到达”子类是基于静态 tangible 调用存在但执行无 intent 的诊断，不定位具体哪一行条件为假；如需精确定位需更重 trace，本方案不铺开。
- 顶层 `return` 在冻结检查器中 `std_syntax_ok=true`，但真实 Python `compile()` 会拒绝模块级 return；该事实仅用于避免误称“标准模块合法”，不改变冻结分类器或评分。
- 私有源码保存与运行器接入是未来设计，本次未执行 live 运行，也未创建任何真实模型源码；验证使用的是既有公开见证和公开负控字符串，仅在内存/临时文件中处理。
- 本机 `node --test` 包装器仍受 sandbox 子进程 `spawn EPERM` 限制，因此 JS 测试直接运行测试文件。

## 后续实验设计建议（供独立审查）

1. **接入方式保持单一：** 未来获授权运行时，在响应提取后先私有写源码，再调用冻结 `eval_world` 原样评分，同时调用 `observe_program.cjs` 生成非评分脱敏诊断旁路；评分逻辑完全不读取诊断结果。
2. **等待型结果先分类再解释：** 对任何 wait-only 响应，先看 `diagnosis.action_class` 与 `source_evidence`/`execution_evidence`；`entry_not_invoked_no_action`、`computed_then_ended_no_action`、`explicit_wait_only` 不得互相误归因；若证据不一致或落到 `parse_error`/`execution_fault`，报告 unresolved，不重试、不重发。
3. **预注册验证门：** 任何未来 live 运行前必须通过本次 24 fixture parity/diagnosis 门与冻结 6/6 + 12/12 测试；若修改观测原型，必须重新跑门，且不得改变 16 个冻结字段。
4. **不增加复杂跟踪架构：** 当前分类已覆盖入口、计算结束、显式 wait、非 wait 调用和 objective；不引入逐行 trace、分布式日志或额外服务。若后续确需精确条件定位，再单独提出最小 trace 方案并评审。
5. **语言/规则不因本准备改变：** 不因 5 条未知源码修改语法卡、prompt、VM 或冻结评分；顶层 return 的语义检查差异仅作为报告注记，若未来要把 Python 语法检查从 `ast.parse` 收紧到 `compile`，属于正式规则变更，需另行评审。

## 复现命令

```sh
node genesis/experiments/logos-language-stage1-diagnostics-prep/validate_controls.cjs
node genesis/experiments/logos-language-stage1-diagnostics-prep/observe_program.cjs --task T1 --lang py --source-file <private-file> --out <redacted-json>
node genesis/experiments/logos-language-stage1-prep/test_stage1_prep.cjs
python -B -m unittest discover -s genesis/experiments/logos-language-stage1-prep -p "test_*.py" -v
```

新增文件仅在 `genesis/experiments/logos-language-stage1-diagnostics-prep/` 下；旧实验脚本与冻结状态未改动。

## Coordinator review: privacy boundary

Independent rerun: all 24/24 controls match validation.json before the metadata clarification; 16 frozen world/scoring fields match. The CLI omits a full source field, but is NOT a publication sanitizer. A synthetic `return "SYNTHETIC_PRIVATE_LITERAL_123"` produces that literal in `return_value`; identifiers and error messages may also carry source-derived text. Hence source and complete diagnostics must stay private. Only reviewed aggregate fields or demonstrably synthetic fixtures may be committed. The marker `publication_requires_review` makes this explicit. No actual generated source was used or published. This remains an isolated offline prototype, not a change to the frozen evaluator.
