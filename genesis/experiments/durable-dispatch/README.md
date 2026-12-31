# 离线出站与结算边界

原型以 96a822b6a119dbf822f601d71a6a9cdc7446e75e 为基线。只研究单个 A 的 wake_intent，沿用 permissionContentionScenario 的地图和单果灌木，移除 B、C。每条命令均为独立进程。没有可插入的外部 worker、模型或网络路径。

## 取舍

- 单独替换 JSON 快照仍允许旧文件覆盖新决策。另加文本日志需要处理尾部截断、互斥和世界重放。
- 选 Node 内置 SQLite，单个权威 head 保存队列已有的完整 jobs、消费记录和世界。BEGIN IMMEDIATE 串行写者，FULL 同步。整份快照的写入成本随历史增长。暂不拆表、不做通用消息系统。
- init 排他创建新文件。dispatch 必须给出当前 revision，防止旧客户端在结算后重新发起同一轮。恢复只从 head 读取，不能导入外部旧快照。每次修改都用默认恢复策略换代，保留旧任务身份。摘要覆盖版本及完整序列化内容，仅用于检测意外损坏。
- 队列无 worker，先跑一步，将任务和世界一起提交。仅生成任务的进程在提交成功后执行一次固定模拟接单。mock 表在同一文件内另行提交，每次调用均追加，无去重。任何遗留 in_flight 在 status 视作 unknown，恢复时进入隔离。没有扫描重发、超时解锁或自动结算。即使实际零接单也可能永久等待。
- settle 要求显式提交回执。先绑定原任务七个字段，再比对模拟服务记录的完整回执（含 receiptId 和动作），再走原队列对账与物理结算。消费记录与世界同事务提交。合法决策不保证取得果实。模拟记录是测试见证，不能代替真实服务的独立可信查询。

## 复现与脱敏记录

Linux，Node v24.24.0，SQLite 3.54.1，无新增依赖。仓库根目录执行

```sh
cd genesis/experiments/durable-dispatch
node --test test.cjs ../async-runtime-queue/test_async_runtime.cjs
db=$(mktemp -d)/demo.db
node cli.cjs "$db" init
node cli.cjs "$db" dispatch 0
node cli.cjs "$db" recover
receipt=$(node cli.cjs "$db" status | node -pe 'JSON.stringify(JSON.parse(require("node:fs").readFileSync(0)).receipts[0])')
node cli.cjs "$db" settle "$receipt"
node cli.cjs "$db" status
```

本次复验 25/25（新增 8，原队列 17），约 5.2 秒。test.cjs 通过 DEMIURGE_OFFLINE_CRASH 在 CLI 内触发 SIGKILL，断言子进程信号后另起进程读库。观察如下。

| 断点或挑战 | 结果 |
| --- | --- |
| dispatch-before-commit | 原状态，零接单，可显式重新开始 |
| dispatch-committed | 零接单，重复恢复仍保留完整未知身份 |
| accepted | 一次接单，响应丢失，重复恢复不重发，显式对账采收一次 |
| settle-before-commit | 消费与世界均回滚，原回执仍可结算 |
| settle-committed | 一次决策、一次采收，重放被拒 |
| 逐字段置空、旧回执 | 拒绝，状态不变，新任务身份不同 |
| 双进程争抢同一版本及同一回执 | 各一次成功 |
| 重复初始化、直接损坏版本 | 拒绝覆盖或继续 |

未验证断电、文件系统故障、多主、恶意篡改或整库回滚。若把数据库连同记录恢复到旧备份，或复制成两个可写分支，本地无法识别丢掉的历史。需另有不可回滚的权威才能覆盖该情形。无外部 exactly-once 承诺。未覆盖活跃 VM、Compact、长期吞吐或并行多角色。

## Provenance

Original project design. Adapted from 项目内 [async-runtime-queue](../async-runtime-queue/) 同一基线的 queue.cjs、checkpoint.cjs 和 frozen_samples.cjs。直接引用其调度、恢复、物理结算与场景构造函数，以保留已验收语义。新增事务顺序和故障注入，未复制第三方代码。仓库根目录未见独立许可文件，不推定额外授权。
