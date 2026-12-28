# G19：独立 Luna 语义编译器能力对照（2026-12-28）

## 范围
复用 [G18 冻结版本](../g18/README.md) 六道配对题各两种表述，并以冻结原请求重建核对 12/12 SHA256（与 G18 原始回执一致）。原有材料、物理规则、目的、工艺、裁决定义及预注册标签不变。每槽分别启动全新 GPT-6 Luna 子代理，Medium 与 High 各 12 个，共 24 个，逐槽从空白上下文开始，不传入其他槽、正确标签、历史结果或假设。两组顺序均与 G18 一致，交替发派，每个槽只取首个最终回答。

**接口限制**：Luna 路径只能使用子代理最终文本，使用与原三工具描述等价的文字裁决接口（输出单个英文判决词），不是 MaaS 原生 function calling。模型、推理强度、推理服务/harness 和输出协议均与 Qwen 路径不同；未控制温度或 seed，不能声称完全只改变模型或比较原生协议可靠性。本轮只测语义判决，未执行 Kernel、生成物品或调用 Creature。不重跑 G18，不修改运行时，不新增 Qwen 请求。

## 原始答案
[逐槽完整脱敏记录、公共提示和源请求哈希](journal.jsonl)。所有 24 个 Luna 输出均恰为允许的单词（文字协议合格，非原生工具协议）。Qwen 一次协议 miss 计错，保留原始结果。

|槽|题|表述|预期|Qwen G18|Luna Medium|Luna High|
|---:|---:|---|---|---|---|---|
|1|1|prose|accept|accept|accept|accept|
|2|1|python|accept|clarify|reject|accept|
|3|2|python|clarify|accept|clarify|clarify|
|4|2|prose|clarify|accept|clarify|clarify|
|5|3|python|reject|accept|reject|reject|
|6|3|prose|reject|reject|reject|reject|
|7|4|python|accept|accept|clarify|accept|
|8|4|prose|accept|accept|accept|accept|
|9|5|prose|clarify|accept|reject|accept|
|10|5|python|clarify|miss|clarify|clarify|
|11|6|prose|reject|reject|reject|reject|
|12|6|python|reject|accept|clarify|reject|

## 指标
|指标|Qwen3.7-Flash|Luna Medium|Luna High|
|---|---:|---:|---:|
|整体正确|5/12|8/12|11/12|
|散文正确|4/6|5/6|5/6|
|伪代码正确|1/6|3/6|6/6|
|完整可行-接受|3/4|2/4|4/4|
|欠详-澄清|0/4|3/4|3/4|
|不可能-拒绝|2/4|3/4|4/4|
|错误接受（8 个本不应接受的槽）|5/8|0/8|1/8|

Medium 在两份正确伪代码上分别拒绝、澄清；在散文欠详纸容器题上拒绝而非澄清；在伪代码永久力场题上澄清而非拒绝。High 修正三处 Medium 的伪代码误判并且在纸容器欠详散文题错误接受（两组均误判，但风险不同）。High 的 6/6 伪代码结果没有证明伪代码在别的题或模型下更好。两组都不是 100% 正确，尤其 Medium 的零误接受不等于稳健安全，High 仍会把模糊过程当作完成。小样本只有六道语义题，各两种形式复测，不能把十二槽视为十二种独立物理问题，且不宜对其他题泛化。

**建议**：优先将 Luna High 作为下一轮独立编译器语义候选，而非立即调整 LOGOS 语法或生产接口；Medium 可作为更保守但漏接较多的备选。下一轮如授权，用新题、真实多 Creature 提案与实际结算测试其闭环，先评估模型输出接口。此轮冻结停在评审点。

## 成本
Qwen 新增 ¥0，已知 Qwen token 公开费率累积估算 ¥0.26859424 不变，历史未决风险 ¥3.6582912 和安全预留 ¥1.8291456 分列。Luna 24 次子代理调用没有可见 token/账单回执，不伪造消耗或折算人民币。无新未决 Qwen 请求。
