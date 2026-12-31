# Luna High 能否判定这六份采果钩工艺？

**六份首答都选对了处理方式，两个允许案例也都在隔离世界里造出并用上了采果钩。** 输入中已经给出唯一允许的制造和使用指令。这里验证的是固定有限工艺的三态分类与结算。没有要求模型设计新工具、发明使用函数或自行决定何时制造，不能由此推断开放合成、通用能力或自主发现。

## 协调端提供的结果

|槽位|预期与首答裁决|各槽绑定的材料件数|各槽成功使用次数|各槽吃掉的浆果数|
|---|---|---:|---:|---:|
|1、4|允许|2|2|2|
|2、5|澄清|0|0|0|
|3、6|拒绝|0|0|0|

- 首答封存 6/6，分类与结算联合验收 6/6，报告的世界回放 6/6。四个非允许槽中错误绑定 0/4。两名独立评审各自预判与冻结标签一致 6/6，看到首答后各自语义复核通过 6/6。六槽共享定义与场景，不能视作六种独立工具。
- 两次允许分别使用新世界。每件占用一根木棍和一束纤维，木棍沿用原 ID，纤维绑定后退出可用散料。材料用量依据协调端说明及[制造规则](../hook.patch)。[摘要](RESULTS_REDACTED.json)里的 consumed 是[入口](pilot.cjs)记录的吃掉的浆果数，uses 是成功采摘数。两者合计分别为四颗、四次。非允许槽没有制造或采食，前序拾取和世界时钟仍有成本。
- 据协调端，六个独立的 GPT-6 Luna High 空白 Codex 会话各提交一次，由工具准入记录核对模型与推理档位。两名 Astra Medium 评审先各自预判，封存后再看首答复核。保留原摘要的 source 字段，因[离线采集器](collect.py)本身无法认证身份。本归档仅收到脱敏摘要，未查阅或发布原始回复、票号、私有日志及评审理由，未重跑首答。无可核实用量或账单数据。

## 冻结条件与复核范围

- 仓库 riddle51/project-demiurge，研究分支 research/genesis-next-structural-gaps-2026-12-31。桥接与预注册条件 [704fb5d](https://github.com/riddle51/project-demiurge/commit/704fb5d37d57fb3be6b6042fafc634bd76f3f00a)，六份独立输入 [09f1e94](https://github.com/riddle51/project-demiurge/commit/09f1e9412e6031bdc39c19e293e9b09da70ff9d7)，采集与评审协议 [2b9d204](https://github.com/riddle51/project-demiurge/commit/2b9d2043fa98d51f14e7a7004353cf861bade2bd)。见[输入目录](inputs/)、[请求摘要](requests.sha256)、[协议](COLLECTION.md)与[预先固定的评分键](fixed-oracle.json)。
- 既有 6×6 隔离 repair 场景，手写 LOGOS 主体 A，B/C 空闲。默认七拍，A 初始 40 E、饱腹 80，采摘点直线两格外。额外一格是实验假设。提交合法实物角色、工艺伪代码和用途，候选必须匹配给定 bind 与 reap 指令；宿主复验声明和权限，按原账本结算。未测真实 Flash Creature。正式 Kernel 与冻结多主体运行器未变。
- 本次归档检查使用 Node 24.24.0。从仓库根运行 `node genesis/experiments/structural-gaps/hook/semantic/audit-summary.cjs`。它仅核对六份输入字节摘要、评分键和脱敏各字段的一致性，不执行模型、回答或结算。公开文件足以复算这张表，无法凭它们独立复原首答、身份或私有执行轨迹。先前固定 oracle 只供离线测试，未替代这里的实测摘要。

[下一步候选与离线反例](NEXT.md)
