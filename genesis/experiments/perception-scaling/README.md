# Creature 大地图感知的成本与可达性

**保留默认。优先试验无损行段和可按区域取回的精确观察。** 固定视距扩大地图，先解决全表扫描。扩大视距，先解决重复地形和历史。对高密度地图，直接按方向合并会抹掉重要差异。没有可靠的逐级调查路径前，不应把它接到默认 Wake。

## 可复现条件

在仓库根运行 `node genesis/experiments/perception-scaling/probe.cjs`。基线 83da2f2d575f65860ade324be10d2f9d1592ef08，Windows x64 Node 24.22.3，标准库，临时 SQLite ledger，本地固定回复。无联网推理。原始输出见 [sample.txt](sample.txt)。可另跑 `node --test genesis/tests/native-run.test.cjs genesis/tests/cell-capacity.test.cjs genesis/tests/manual-ledger.test.cjs`。

单 A 居中、平地、曼哈顿半径 r、contact 1，间距 s 表示相对原点横纵均为 s 倍数的格各一株，原点除外，0 表示空场。没有高度、遮挡、注意强度假设。每行使用同一 projectLocalView，首轮按 dispatcher 的 py、空 sensed、run 工具及 canonicalJson 内容构造。两个五轮场景用 dispatchNativeWake → deliverNativeWakeReply → tick 校验首轮整个对象相等、后续真实回执值与上一观察首实体相等。其余网格行是同构估算。B 为 JSON.stringify(request) 的 UTF-8 字节，包含工具、消息、转义，不含 HTTP 或假设的提示指南。**没有测 token、缓存命中、账单或模型理解**。先前 wide90 的约 30 MB 是存储量，本次另建夹具，不能换算。

## 传输与计算

|边长 / r / s|可见格 / 实体|原请求 B|行段 B|行段与分组 B|概览 B|
|---|---:|---:|---:|---:|---:|
|21 至 365 / 4 / 4|41 / 4|3,393|3,011|3,261|2,199|
|183 / 2 / 2|13 / 4|1,801|1,856|1,896|1,892|
|183 / 16 / 8|545 / 12|33,394|6,762|5,920|2,202|
|183 / 90 / 8|16,381 / 264|997,265|91,677|55,779|2,216|
|183 / 90 / 2|16,381 / 4,140|1,545,390|1,206,240|626,656|2,784|
|183 / 90 / 1|16,381 / 16,380|3,284,661|2,323,455|17,943|3,842|

- 三种影子表示只读授权视图。保留 self、库存、结果、tick、sensed 以及距离 ≤2 的全部格和实体。接触更远时须至少扩大至 max(contact, 2)，只取本来可见部分。制造工具 reap 可延伸至轴向 2，仍受中间格、占用与授权约束。精确范围是保守上界，不宣称每个目标可取。
- 行段保留全部实体，按 dz、起止 dx（含端点）、terrain、walkable 合并连续同值格，逐行解码验证。可逆性仅覆盖当前格字段 dx、dz、terrain、walkable。稀疏 r90 节省 90.8%，间距 2 仅 21.9%，因为通行状态频繁切换。小视野会增大，应按实际字节择小。若将来选用，行段仅作传输表示，LOGOS 原始数组仍须可用。
- 分组按远处实体的主方向（平手取横轴）、kind、takeable 给出实体数和最近原行。概览再把远处地形改成 terrain、walkable 联合计数，失去路线。两者有损。对远处实体，verify 只检查总数和代表来自原视图，未逐桶核验成员、计数和最近性。东侧距离 3、6 各一株，远株 1→9 果，概览完全相同；改为 0 则另分组。64 个同方向同类物品换成 64 种，概览从 1,557 增至 11,702 B。不能承诺固定上限或用最近代表代替所有精确信息。
- [observe](../../creature-world.cjs) 扫 (2r+1)² 方框，中心有效格 1+2r(r+1)。遍历全体灌木、物品、身体，另扫库存、排序可见对象。[projectLocalView](../../creature-logos.cjs) 还复制引用表并排序。固定 r4，总株数 24→8,280，投影 0.057→0.282 ms。影子静态灌木索引逐格查询并比对完整投影，末行 0.046 ms，建表 1.75 ms，按该静态样本 1.7488 ÷ (0.2823 − 0.0463) 向上取整约需 8 次查询摊销，未证明动态更新后的收益。r90 间距 2 时反而 13.62→17.69 ms。只在窄视野多次采样时考虑索引，动态物品、角色、历史引用、移动更新和失效仍未覆盖。
- 时间为预热一次后七批中位数，r≤4 每批 30 次，其余与建表每批一次。encodeMs 从已有视图组装原请求并编码，rewriteMs 从已有请求解析、改写概览再编码。均不含 SQLite、tick 或推理，不能相加当作端到端加速。全量投影后再摘要仍支付扫描和排序。
- sample 的 wake 列依次为 r、轮次、真实请求、只替换末条 user、替换全部 user。每次提交 `return self.sense().nearby[0]`。41²/r16/s4 第五轮 187,136 / 152,085 / 11,881 B，183²/r90/s8 为 4,987,175 / 3,992,126 / 11,930 B。后二者仅对副本计量，保留 assistant/tool 原文，不改账本。全部替换假定从首轮采用同一投影且行为不变，不能据此改写历史或声称等价。即使每帧很小，长历史仍线性增长。若程序直接回传完整 self.sense()，工具回执及后续历史可能再次携带全量成本。本次未测这种回传或权限变化后的历史处理。

## 操作与调查分开验证

1. 真实 runCreatureLogos 单 tick + replay。r0 可直接 self.move(0,1)。相邻可见时不调用 sense，self.take("b-1") 成功，因为 stepTick 已生成观察者本地引用。r0 新场景同一猜测为 no_target。建场时已设 harvest:false，显式 sense 后采摘仍得到 unauthorized，未测试动态撤权，距离 2 普通取果得到 inaccessible，相邻授权成功。takeable 不能当权限。slots-v2 尸体在邻格可见，pickup 禁用时其内容在概览中也不可见。视距外加一株不改变视图或概览。
2. Kernel 可按方向 harvest（实测 r0 east 成功），源码也有 pickup.dir。当前 LOGOS translateIntent 将 self.take("east") 解释成物品引用，实测 no_target。操作独立性仍有缺口。若要开放方向操作，单独决定如何无歧义表达采摘和拾取，保留 Kernel 对空格、多物、距离、权限的裁决。不可让调查生成的票据成为操作前提。
3. 已有 Python 风格 LOGOS 可用 self.sense().nearby 循环按 dx/dz 匹配后 return。93²/r45 静态目标取列表末行，60、1,012、4,140 个可见对象分别在第 2、17 tick 返回和第 20 tick 达到 horizon（fuel 512）。这是已知坐标的查找，未证明发现能力。跨 tick 还可能过时。VM 的 sense 目前不接收位置参数。
4. **待决策**：是否允许同一 LOGOS 中按区域选择当前已授权格和实体，沿用普通坐标、列表和返回值，无需另建 DSL。inspectVisible 仅是离线影子函数，VM 无法调用。它从完整授权视图筛选局部或单格，半径 0 可读远株真值，过大请求返回可见交集及简短原因，不给完整语法，不区分地图外与不可见。它仍遍历已投影视图，巨大合法交集也可能很大。接入前需决定查询成本、分页、快照 tick、边界反馈及是否允许远景丢失数量和路径。继续用同一授权来源，按邻格、密集堆叠、稀有目标、路线和盲操作比较正确率与整段交互成本。当前没有新增语法或世界规则。

### 区分 VM 与世界结算

在仓库根用 Node 运行下段。两次 VM 均为 `fault`，同 tick Kernel 均记录 `{ok:true, op:"wait"}`。等待成功不代表调查成功。此检查直接运行 VM，未验证模型工具协议或非法调查自动回退。

```js
const logos = require("./genesis/creature-logos.cjs");
for (const source of ["return self.sense(1,0,0)", "return self.inspect(1,0,0)"]) {
  const rt = logos.createCreatureRuntime({map:["..."], bodies:[{id:"A", x:1, z:0}]});
  logos.stepRuntime(rt, () => ({source}));
  console.log(source, rt.procs.get("A").status, rt.state.bodies.get("A").lastResult);
}
```

## 研究来源

按 [REFERENCES](../../../REFERENCES.md) 键记录。旧分支不在此 checkout 的本地 Git 对象中，通过 GitHub 读取原始裁定与报告，未解包旧实验档或复跑旧 Valley。当前世界、LOGOS、VM、dispatcher 和测试源码在本地可读。

- Compared against ATT_DELTA、ATT_DYNAMIC。前者可逆持久差量仍给 Wake 完整当前帧，后者用有期 focus 做影子事件筛选。本次分离当前帧和历史，不引入目标偏置或调度。
- Inspired by ATT_FOVEA。沿用自身与邻域保真、外围降级和完整请求核算。旧 F3 在 276 B 档当前观察减 35.78%，另一组原生固定意图 Journal 却增 12.88%。这里按距离和同值行段处理，不继承焦点预算或模型结论。
- Compared against SWM_V2_LOCAL、SWI_POST、CACHE_STAGE0。沿用 Kernel 权威、真实调用回执配对、历史与缓存成本分列的检验原则。这里测 Genesis 的原生 run 字节和结算，不移植 Valley 协议、Dream 或价格模型。
- 原创离线探针和夹具，调用本仓库模块，无外部代码复制。熟悉的 JSON 字段和 Python 风格循环只代表与现有接口一致，模型可学性、决策质量及新表示的提示开销均未验证。
