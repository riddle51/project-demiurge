# 三 Creature 同世界验证：先别花真实编译额度

**目前能让手里的浆果响应一次已有动作，无法让这个世界制造一件工具。** 两张冻结地图都只有四颗可采浆果。即使编译器给出完美的 G21 容器定义，repair 也没有对应的原料、实例注册或把物品放进另一件物品的结算路径。建议先让一个固定合法定义在同一世界产生可观察的新效果，再测试真实语义编译。

[连接验证](transfer.cjs) 只在感知投影给可吃的持有物展示 consume()。程序通过 LOGOS 的外物调用路径发出实例、方法和参数，适配器核对当前持有物和零参数签名，再交回原 eat。它没有改变能量、存放位置或权限。程序看到的是局部引用，观察器在宿主侧核对采摘事件、引用表、持有者和最终消耗或死亡掉落的同一实物 ID。**这是已有动作的另一种调用方式，没有生成工具 ID，也没有证明工具价值。**

## 实测

|每张地图各跑一次|结果|
|---|---|
|手写三主体争中央果、输者改道，调用 fruit.consume()|三人各吃一颗。三个局部引用同名，实际绑定三个不同 ID。逐拍意图日志和完整回放状态均与冻结 episode 中 self.eat(fruit) 一致|
|初态只关闭 A 的 eat 授权|A 收到 unauthorized，果子未消耗，死亡后原 ID 落地。另两人各吃一颗。与相同授权下冻结入口一致|
|保留 VM 的完整 invoke 直接交给 repair|三次 invalid_op，无人吃到。证明即使保留参数，底层仍不识别该操作|
|两拍争抢后注入带目标、工艺、三个材料参数的 make|真实持有物仅一颗果，故意重复引用三次。日志完整保留请求，世界在操作分派处报 invalid_op，收 1 E，物品表逐项不变。另在审计副本上把位置改为容器内，原守恒检查报 Invalid loc|

前三行各运行 13 拍，每拍调用原世界守恒检查，并额外核对灌木余额和全部浆果实体合计四颗（含已消耗记录）。最后一行是直接注入的非法请求，未给主体虚构工作台。它只验证分派边界，未触发 G21 材料校验。全部八个场景以原 sim.replay 核对完整状态。权限对照从初态禁用，未模拟实时撤权。

## 下一次值得付费的前提

1. **先在宿主做可执行性预检。** 目前 [sim.cjs](../creature-bootstrap-repair/sim.cjs) 的可执行集合为 wait、move、harvest、pickup、eat。两张地图无初始物品，唯一生成路径为采摘浆果。移动、吃、拾取和死亡均不能产生片材、连接件或使用函数。当前无法发出合法 G21 制造声明；不能把浆果改名，也不能额外开一个账本来代做。无匹配材料或无结算操作时，建议零编译请求。此预检建议没有改变冻结 runner 的扣费。
2. **先选一种真实效果。** 若目标仍是容器，需要在隔离研究版本内明确合法材料来源和加工，沿用材料实物 ID 绑定方法，并让同一账本表示唯一父位置及其负重、权限、死亡掉落和回放。若仅测试已有行为组合，本次别名能作对照，但没有制造证据。不能凭本试验决定材料转换、容量或配方权。
3. **最小验收**：固定定义成功制造一次，原 ID 可以通过新方法改变同一世界的状态，撤权后不再改变，去除工具后同预算下失去相应效果，全状态重放一致。届时才让真实编译器替换固定定义，分别统计声明、裁决与执行。

## 复现与来源

研究分支基线 fa016da，Node 24.24.0、Git。若本地缺少冻结对象，先从 owner 仓库取历史，核对下列固定提交存在。网络仅用于取得 Git 对象。随后从仓库根离线运行：

```sh
git fetch origin research/genesis-multicreature-transfer-2026-12-31
git cat-file -e e45e24c5f076d1bb97d0ee00b081194fa3e842ee^{commit}
node genesis/experiments/structural-gaps/transfer.cjs
```

项目原创对照。Adapted from [冻结 episode](https://github.com/riddle51/project-demiurge/blob/e45e24c5f076d1bb97d0ee00b081194fa3e842ee/genesis/experiments/multicreature-transfer/episode.cjs) 的同步观察与结算，以及[原离线路线](https://github.com/riddle51/project-demiurge/blob/e45e24c5f076d1bb97d0ee00b081194fa3e842ee/genesis/experiments/multicreature-transfer/offline.test.cjs) 的争抢与备选寻路。保留地图、席位 ABC、偏移 0、每拍 512 fuel。程序用 git show 取固定 episode，校验摘要后临时写入本目录并在加载后删除，因此目录需可写。直接调用原 config 和 episode，不导入网络 runner。Compared against [G21 切片](SLICE.md) 的制造及调用需求。未引入第三方代码、真实模型、私人记录或第二套物理。结论限该版本、两地图及手写路径。
