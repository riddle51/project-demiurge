# R1 独立复审

复审读取运行产物，并在独立 Python 进程重跑模拟入口。复审程序集中在本目录，可从项目根目录复现。

## 复审 A · 回归与确定性

原始归档在现行代码下通过全部 120 ticks 的回放，状态 SHA-256 仍为 `1c373bc4cb8dbc8baa6649b43fa68e2c56f6f69687fd0ccf33ec543f40acccb0`。5 个原始种子通过独立的世界盘点和回放。分别设置三种 PYTHONHASHSEED 运行时，种子 42 的轨迹哈希与状态哈希均一致。[回归日志](final-pass-a.txt) [跨进程记录](process-determinism.txt)

## 复审 B · 恢复与认知隔离

分别在种子 7 和 42 的 12 个边界写盘并恢复，包括 tick 0、制造在途、睡眠、笔记、规则复用与终点。每个切点都从录制的后缀输出重新结算，消费记录的调用逐项匹配，后续每一帧事件及最终状态哈希完全一致。在另一项干预实验中，四位居民始终选择睡眠，仅向 Ada 植入虚假的 Dream 文本。21 个 tick 的客观世界快照逐一相同，只有 Ada 收到该私有文本。[恢复程序](check_continuations.py) [恢复结果](continuations-final.txt) [隔离程序](check_isolation.py) [隔离结果](isolation-final.txt)

## 复审 C · 长程实验、指标与研究边界

从压缩事件记录重跑 10,000 ticks，最终状态哈希与中途从 tick 5,000 检查点恢复的原实验一致。审查程序绕过汇总器，读取 17 份运行原始日志，共 16,560 ticks、85,375 个事件。逐案核对事件计数、裁定调用、规则拒绝原因、compact 前后字节数、注入非法行为和跨 Dream 任务结局，并对照 JSON 与 CSV。两个非法动作实验各含 1,164 次已知非法请求，拒绝率均为 100%。缺粮实验分别剩余 3 名与 0 名居民，这两例的世界不变量违规计数都为 0。离线 Chromium 另行检查了居民 Context、Dream 输入、裁定和物品历史。[记录重放](long-replay-final.txt) [独立核算程序](compare_metrics.py) [核算结果](independent-metrics.txt) [浏览器记录](viewer-independent.txt)

本轮较早的独立审查发现两处影响实验解释的反例。复用调用方配置对象会改写已生成轨迹，深复制后已用原反例重放验证。醒来与死亡落在同一个 tick 时会在死亡事件后对死者执行 compact，最终回归验证了相应修正。[配置反例](baseline-counterexample.txt) [修复验证](scenario-alias-green.txt) [死亡反例](wake-at-starvation.txt)

通过标准以本地离线 Provider 和录制输出为条件。合法探针成功率使用独立可判定的动作子集，跨 Dream 连续性指标只跟踪读到特定笔记、经过 Dream 并完成对应石斧的可观测任务。运行时长和 RSS 来自实际工作进程。真实模型响应分布、分词器预算、语义可靠性与真实服务延迟仍需获授权端点。

冻结候选版本后，按 A、B、C 顺序重跑，59 项测试全部通过，三轮复审均未发现新的实质性问题。三轮结束时，逐文件 SHA-256 与开始时一致。[版本指纹](candidate-sha256.txt) [终点核对](freeze.txt)
