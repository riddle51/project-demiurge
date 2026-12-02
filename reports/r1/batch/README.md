# R1 长程实验与批量运行器

运行于离线 Valley 模拟。每个条件起一个独立 Python 子进程，依次比较同一组初始参数与 Provider 变体。脚本和工艺 fixture 的指标只描述这些实验条件。

## 复跑

从项目根目录使用 Python 3.11+。批量资源计数使用 Unix 标准库 resource，Linux 高水位以 KiB 读入并换算成字节。以下命令分别生成新结果、仅消费录制输出进行回放。

```sh
python -m demiurge.batch run experiments/r1/readiness.json --out runs/new-r1
python -m demiurge.batch replay reports/r1/batch/final/case-001/ticks.jsonl.gz
```

一个 study 的 grid 按参数值的笛卡尔积运行。seed、ticks、resident、dream、judge 和 checkpoint_tick 控制模型工作负载和实验时长。scenario 开头的路径可以更改场景数值，列表索引从 0 起。scenario.rule_mode 可选 open 或 fixed。scenario.context.dream_every_decisions 指定每多少次决策安排一次睡眠。scenario.context.soft_limit 和 input_limit 使用项目的 UTF-8 JSON 字节代理。

输出目录须为新路径。每个条件的 case.json 包含完整场景与全部实验参数。单独复现时，将 case.json 复制到一个新目录并运行 `python -m demiurge.batch case 新目录/case.json`。运行中断或校验失败会生成 failure.json，包含最后完成的 tick、异常原因，以及可获得的当前 tick 事件和输出。模拟中的居民死亡和正常行动拒绝保留在 metrics.json。进程异常退出时父进程记录退出码。JSONL 录制由 gzip 压缩，依次保存参数头、逐 tick 的全部事件与 Provider 输出、最终规范化状态哈希。回放核对请求哈希、逐 tick 事件以及最终状态。

## 实际结果

- [基线测量](baseline.txt) 显示原有 MVP 导出器在 1,000 ticks 保留了 1,001 帧与 2,087 次 Provider 输出，序列化轨迹为 5,159,733 B。新批量路径每个 tick 写入事件与调用记录后释放该 tick 缓冲。
- 初次 17 项压力扫描全部完成，涵盖 1,000 与 10,000 ticks。[首轮日志](sweep.log)
- 最终 17 项条件全部通过逐 tick 回放。10,000 tick 条件在第 5,000 tick 将状态写盘，加载到新 Simulation 后继续。随后从初始场景连续回放 10,000 ticks，与跨检查点的录制逐事件匹配。[JSON 结果](final/metrics.json) · [CSV 结果](final/metrics.csv) · [中途快照](final/case-001/midpoint.json)
- 该条件记录 50,186 个事件，4 人存活，日志为 2,764,383 B。本次实测正向运行约 17.38 秒，回放约 15.53 秒，正向峰值 RSS 为 15,204,352 B。每千 tick 还记录了进程 RSS 高水位、累计写盘字节与经过时间。[长程指标](final/case-001/metrics.json)
- 资源争用条件下，每名行动者依据同一局部快照提交，预先判为合法的测试动作最终成功率为 25%。规则增长条件在 180 ticks 注册 56 项规则。两个高频非法动作条件各产生 1,164 次已知非法请求，全部拒绝。[争用](final/case-013/metrics.json) · [规则增长](final/case-014/metrics.json)
- 跟踪的连续性任务为读取正确署名配方、跨过一次成功 Dream、此后由同一居民完成石斧。忠实 compact 在两个周期条件均完成 1/1 项任务，部分遗忘与虚假记忆条件各为 0/1。模拟中产生的内容来自已定义的离线变体。[运行配置](../../../experiments/r1/readiness.json)
- 4 项定向测试通过，包括已知非法动作被错误接受时识别失败、复制 tick、篡改事件和请求、截断任务配置与实际恢复后回放。全套回归及五种子 MVP 审计亦通过。[定向测试](targeted.txt) · [回归记录](regression.txt) · [MVP 审计](mvp-stability.log)

## 指标口径

| 指标 | 分子与分母 |
| --- | --- |
| legal_probe_success_rate | 独立于结算预标注的合法探针中，成功的数量占比。探针包括合规的 wait、observe、sleep 与在当前局部可达、有资源和空余容量的 gather。 |
| well_formed_success_rate | Schema 合规且未标为已知非法的居民请求的结算成功率，包括运行时无法执行的合规请求。 |
| illegal_refusal_rate | Schema 不合规请求和两个预先定义的语义负例中被拒绝的比例。语义负例是越界移动与读取不存在的实验物品。 |
| rule_reuse_rate | 已有规则命中次数除以已有规则命中、提交裁定与固定规则集拒绝未登记签名的次数之和。 |
| task_continuity_rate | 同一居民读到示例配方并跨过成功 Dream 后，完成同一示例物品的任务数占比。同一未完成任务的重复读取保持为一次。 |
| 运行开销 | runtime_s 包含正向结算、记录与安排的快照读写。replay_s 单列。peak_run_rss_B 是记录结束时进程 RSS 高水位，peak_process_rss_B 包括回放。log_bytes 是成品压缩文件大小。 |

零分母在 JSON 中为 null，在 CSV 中为空。行动成功率只对相应标注范围有效。研究轨迹能显示行为随脚本变化，无法从该代理指标推断真实主体的知识、意图或命题记忆。
