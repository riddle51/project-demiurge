# 复现说明

目标提交基线为 `8855fbd336f6b9ff4528eee0c89554fb79322e28`。在隔离副本应用源码补丁，或使用本次独立研究分支。Python 3.11 与标准库；在线还需要 curl。

```bash
python -B -m unittest discover -s tests
python -B -m tools.combination_study --out /tmp/demiurge-combination-offline
gzip -dc /tmp/demiurge-combination-offline/7-A7.trace.json.gz > /tmp/demiurge-combination-A7.json
python -B -m demiurge replay --input /tmp/demiurge-combination-A7.json
```

`cards.json` 保存 18 道冻结诊断题 × 10 个 profile 的完整局部输入、期望原子动作、允许或拒绝结果、系统及输入组合哈希；`schemas.json` 是冻结的诊断 Schema。每种表示提供 14 个示例，实际目标 ID 与例子 ID 分开。真实运行的环境里以相同卡片比较；T0 结果只从相同输入哈希复用。本地测试中注入的服务响应只验证流程。

## 在线小样本入口

由持有已授权 stdin 凭据的父线程运行。将同一授权输入通过 stdin 交给每条命令。不要把密钥写入命令行或新文件。三阶段使用同一输出目录，选定一个累计上限，以下用 120 表示交接允许的硬上限。不同终端并行运行同一目录会被锁拒绝。

```bash
python -B -m tools.combination_study --out "$DEMIURGE_COMBINATION_OUT" --phase smoke --max-attempts 120
python -B -m tools.combination_study --out "$DEMIURGE_COMBINATION_OUT" --phase screen --max-attempts 120
python -B -m tools.combination_study --out "$DEMIURGE_COMBINATION_OUT" --phase full --candidate A7 --max-attempts 120
```

- Smoke 四道 T0 单题须全部正确，随后完成 T0 的 18 道全题与七个单组合并各五题，累计 53 道唯一请求。相同哈希 smoke 结果计入 T0，不重复调用。
- 查看单组汇总、对应 T0 和逐题轨迹再选候选。完整组可用 `--candidate A7`、`--candidate B8` 或同时指定。每组 18 道，双候选时累计 89 道唯一请求。任一组成组达到停止条件，该候选不进线上完整组。
- 每题最多两次 HTTP 尝试，失败重试也入账。剩余不足两次时停止发新请求。T0 达到两题不正确就停批；单组达到两题不正确停止该组，任何应拒绝题出现意外可执行效果时停止整批。若中断时有 `in-flight.json`，请求结局未定，先以已授权侧用量核对并结清这两次潜在尝试。新目录不是继续原预算的方式。
- 沿用 `qwen3.7-flash`、seed 42、temperature 0、thinking budget 128、max completion 500。单题只有决定调用，不启动 Dream 或线上裁定。裁定和当场 Kernel 后果均用冻结夹具在本地求值。没有生成线上多步、长程、多种子任务。
- `live.jsonl` 保存逐题原始结构化提议、期望、映射、Kernel 结果、HTTP 状态、尝试数与服务用量。相同题可按 case 配对。输出 token 包含服务方的 reasoning 口径，reasoning 单列，勿加两次。若请求重试或缺用量，无法完整计算每正确一题 token，用量摘要将该项留空。系统性失败、账单口径不全和未登记短链的范围应在发布报告中单列。

筛查后的短链最小计划是 T0 与最多一个候选，各尝试请求→采集→交付、读取→制造→书写、短等待→另一行动→显式睡眠三组顺序，每场 3–5 步，使用可见反馈和原子的真实结算。保持累计 120 次或更低，仅在本轮单题表现和余量足够时另行授权。若不同决定让世界状态分叉，逐步报告分叉。Stage 0 轨迹已机械覆盖上述读写、社交、睡眠边界，未检验模型跨步理解。

## 从公开归档还原实验基线

检出公开仓库 `ca05ab12438f45962bb5a00ce7d25be104bda97a`。先应用 [Selective Context Persistence 归档](https://github.com/riddle51/project-demiurge/tree/research/selective-context-persistence-2026-12-03/reports/research/2026-12-03-selective-context-persistence/) 里的 `implementation.patch`，再应用本轮压缩包的 `source.patch`。压缩包内 `reports/combination/offline/` 包含冻结题库、Schema 和逐轨记录；本次在线证据见同目录 `live.jsonl`、`smoke-summary.json` 和 `screen-summary.json`。筛查在 S 的应拒绝题出现实际转移时停止，不应把剩余配置当成已测。解包后运行 `python matched.py /path/to/live.jsonl` 可重算同题配对。
