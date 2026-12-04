# SWM Resource 引用与命名消融

**终点：READY FOR MERGE REVIEW / WAITING FOR APPROVAL。**

本轮读取了 Library 项目版修订 1 的 176 行全文。继续使用本地 `research/semantic-world-model-2026-12-04`，从审定稿 `6b02b9700642b9a9214cea3f3412e356a038b1d3` 核查并续作。远端 `main` 核对为 `30aa280aaa681bcebd3068dffc0e638bf89bb594`，同名公开归档为 `a0d523fa9be5b8b8777158ee1dc6bc037e22a899`，两者均是候选祖先。当前主线的学术账本和研究索引原样保留。公开 `source.patch` 在记录基线 `e7593cfacbfe80cccd7c19bdf2442f5ca1169380` 重建后与本地历史实现 `f03a5ce0d371db474dee6607d5bac54829a3b1b1` 比较，唯一差异为 `REFERENCES.md` 一行。补丁 SHA-256 为 `98b9d780c8e14601b280881313e4bb9670b9f32ec90c88c60f4bdc37d875b4ca`。

## 候选行为与实测门禁

- **Resource。** 世界、行动、trace 与 checkpoint 协议升为 v3。R1 实体 codec 和配方 DSL 仍为原来的版本 2。Creature 用观察中的完整 ref 提交 `{"kind":"gather","resource":"…"}`。Kernel 按确切 ref、当前观察、视野与接触范围鉴权。成功、可见且可接触节点的耗尽或容量拒绝、结构化历史与 Dream 输入都携带同一 ref。未经授权的失败没有回传目标身份。研究审计仍保留节点坐标与材料。
- **身份生命周期。** 附近同类节点分别结算，资源再生沿用原 ref。测试覆盖移动后的旧观察与超距、隐藏、猜测及改写 stem 的引用。Dream fixture 在允许的上下文中复制采集 ref；真实模型是否保留它尚待验证。
- **知识与制造。** Kernel 继续确定物理资格与配方，Demiurge 只审合法发明。授权的发明结果和阅读反馈包含配方知识，远处 Creature 的请求未见配方。 fixture 中的 Bo 从铭文、历史与 Dream 获得目标、数量和程序提示，已知制造裁定数为 0。三种子分别运行四次离线裁定，登记三条配方，结算两把石斧和四件刻写标记。同材料同工序有各自的目标与产品，保留物料账本和 job pin。
- **兼容。** 92 项测试，25 份 CLI 回放通过。包括 12 份原 v2 阶段归档、1 份原仓库 v1、9 份新 fixture 和三个 v3 演示，另在自然回放门禁中复核 seed 42。v1 与 v2 归档 checkpoint 恢复逐字节一致。v3 checkpoint 中待生产任务的配方 pin 仍为 2，续跑与连续运行状态哈希一致。三个种子的 v1/v3 共同物理操作世界哈希一致。CLI 生成了研究 viewer，JavaScript 通过语法检查。交互式浏览器尚未复核。

## 命名消融

6 张固定卡 × 6 种渲染。保持同一世界、目标、完整公开 type/label、截断后词干及真实八位 base32 后缀。采用循环顺序轮换卡与格式；同一卡在各格式中的对象顺序一致。历史、铭文和口述样例按格式编写后冻结。卡中的 oracle 是本地机械验证，覆盖识别合约、同类道具与资源区分、精确抄录、延迟历史、共享引用与后续合法观察。

| 格式 | 类别前缀 | 分词样式 | ID 语料字节 | 观察字节 | 历史字节 | Text 消息封装字节 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| N0 · R1 | 有 | snake_case | 406 | 15,804 | 3,224 | 31,912 |
| N1 | 有 | kebab-case | 406 | 15,804 | 3,224 | 31,912 |
| N2 | 有 | camelCase | 350 | 15,552 | 3,165 | 31,601 |
| N3 | 无 | snake_case | 362 | 15,624 | 3,180 | 31,688 |
| N4 | 无 | kebab-case | 362 | 15,624 | 3,180 | 31,688 |
| N5 | 无 | camelCase | 328 | 15,462 | 3,143 | 31,489 |

无前缀三组各产生相同的两组 Item/Resource 食物碰撞。四个相关身份从所有组共同排除。另用同后缀的 wood Creature/Resource 重现跨类别歧义。两个长发明类型共享截断词干仍可区分，带数字的 `field_marker7` 以固定八位后缀拆分。N0、N1、N2 保留类别及每类唯一后缀。本轮选择 N0（现行 R1），未迁移历史。

**目标 Qwen3.7-Flash tokenizer：NOT AVAILABLE。** 已核对服务与快照文档，未取得能对应目标快照及编码路径的 tokenizer。没有代理 tokenizer 报数。表格是 UTF-8 字节，独立于 tokenizer 输出、服务 prompt/completion/reasoning/cache 用量和模型识别率。[服务与快照文档](https://www.alibabacloud.com/help/en/model-studio/qwen3-7-flash)

**真实命名识别：NOT RUN。** 已发生 0 次模型 HTTP 尝试，当前授权上限为 0。单独授权后才由父线程选定具体端点、模型快照、固定 seed、temperature 和 thinking 预算。完整计划累计最多 36 次，包含任何重试，默认无重试。若只授权较小规模，优先同一卡的三种带类别格式。先逐条评分再发下一条。出现协议或权限异常、错误目标造成写入、预算耗尽或上一请求结果不明时立即停止。实时 Dream、Demiurge、Native 和 SWI 均在后续门禁之外。

## 来源与复核

命名二维设计按交接实现。Oliveira 等的综述报告了人类读者对标识符分词方式的不同结果；本实验用其作为比较维度的背景。Schmidt 等在 tokenizer 实验中检验了 token 数与下游表现的关系，本报告据此分开记录 token、字节与表现。没有把这些研究外推为 Demiurge 模型结论。[格式综述](https://arxiv.org/abs/2208.12141) · [Tokenization Is More Than Compression](https://aclanthology.org/2024.emnlp-main.40/)

交付前的静态复查见 [AUDIT.md](AUDIT.md)。发布复核已从公开基线重建，复跑测试与归档轨迹；线上可选验证及合并仍待授权。本轮未新增或修改 `AGENTS.md`。上一轮提交中已存在的文件仍由历史继承，候选保留上一轮的研究引用规则。该项不影响离线门禁，完整对主线差异已显式包含它以供审阅。

[复现说明](RUNBOOK.md) · [审计](AUDIT.md) · [SWI 冻结清单](SWI-FREEZE.json) · [完整待合并源码补丁和验证材料](repro-data.tar.gz)

**线上补记：** 另获批准后试跑，在第 2 个请求因动作 JSON 形状不合约按预定门槛停止，未形成可比较的同题配对。[线上结果与逐题日志](qwen-naming-live/)。

**正式纯 ID 对照：** 六种命名 × 五题全部精确，保留现有 N0/R1 作为待审候选。前两次 pilot 不计入正式结果，预留 4 次未用。[正式报告、日志与候选冻结](qwen-naming-formal/)。
