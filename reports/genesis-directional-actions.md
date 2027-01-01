# 零视距下直接尝试采摘或拾取

仅限研究分支，基线 `5c73ea9bf8a42f701875483548dd97eaac65ab2b`。正式命名、同格多件时是否允许盲取及失败提示粒度待定。没有改动已交付版、默认提示或操作页面。

## 可复现反例

- 同一 5×5 场景，A 在 (1,2)，视距 0，contact 1，东侧 (2,2) 是一棵有一枚果子的灌木或一束三单位纤维，世界 ID 特意取 east。旧 Kernel 两种动作都能凭 dir 成功。旧 LOGOS 的 `self.take("east")` 两次都提交 pickup 和 itemRef east，返回 no_target。知道世界 ID 不等于拥有本地引用。
- 无布局研究开关及 slots-v1 接受数字 1 作为 harvest 和 pickup 授权。slots-v2、v3 仅对其中的 pickup 要求严格 true。四种配置均拒绝 false。实验中两种动作连同按引用操作均要求有效授权严格为 true，默认授权继承不变。
- 已知普通地面物引用能在视野外按 contact 拾取。已见后向西走一步，视距 1，contact 2 成功，contact 1 失败。没有修改摆放或尸体的视距条件。

## 最小试验

在 manufacturing 和 slots-v3 的 cellCapacityStudy 中另设 `directionalTake: true`。Python 和 JS 子集都可直接提交以下两段之一（JS 末尾加分号）。

```python
return self.take("bush", "east")
```

```python
return self.take("ground", "east")
```

- 原单参数继续接受本地引用或含 ref 的对象。将方向塞进单个字符串既改变旧程序含义，也无法明确选择要行使的授权。仅给坐标仍有相同问题。类别加相对坐标也可行，但需再约定坐标系、整数及斜向边界。两个独立动词更直白，需增加方法。这里试用一个现成方法的两个位置参数，避免新增查询、自动寻物和自由字段字典。没有模型偏好证据。
- 仅接受东南西北一步，地面另可 here。两个位置参数不会解析实体引用。类别或参数类型错误是 VM 调用错误。合法类别下的错误方向按尝试收费。沿用原动作校验和结算顺序，包括收集后撤权、同拍争用、容量及工具规则。命中单个物品取整束。多件沿用 Kernel 的 ambiguous 拒绝，不按 ID、类别或顺序选一件。不存在第二次尝试。重叠灌木在该模式下拒绝载入，避免原 bushAt 取首个。
- 该开关同时将两种动作按方向及引用失败的局部 lastResult 和返回值统一为 unavailable，保留只取决于自己的 unauthorized、no_energy。满包可从自己的 bagUsed/bagLimit 判断。代价是已看见目标也失去具体失败原因。内部事件、回放、全局统计仍含信息，只供审计，不能发给角色。成功自然暴露所得物品。只检验所列观察和回执，未证明所有侧信道均无泄漏。
- [专项测试](../genesis/tests/directional.test.cjs) 用真实子集解析器和 VM、SQLite 人工接管及离线模拟 Soul 的 run 回复，比较完整控制回放状态。另将 journal 经 JSON 往返后比较 Kernel 全状态。覆盖反向争用、物料、真实离线配方制钩及与徒手竞争、同拍摆放、失效引用、尸体和检查点。未连接模型，未验证自然语言可发现性或长期行为。

## 复跑与来源

Windows，Node v24.22.3，在 genesis 目录运行。首行 16 项，第二行 151 项全部通过（含首行）。

```powershell
node --test tests/directional.test.cjs
node --test tests/directional.test.cjs tests/manual-control.test.cjs tests/native-run.test.cjs tests/creature-manufacture.test.cjs tests/cell-capacity.test.cjs tests/placement.test.cjs tests/persistent-runtime.test.cjs tests/kernel.test.cjs
```

本项目原创设计。Compared against 基线 [VM](../genesis/experiments/logos-creature-boundary/vm.cjs) 的 move 双参数与 take 引用归一化，保留原引用解析。Adapted from 本项目 [LOGOS](../genesis/creature-logos.cjs) 的意图翻译、[Kernel](../genesis/creature-world.cjs) 方向结算及范围验证和 [placement 测试](../genesis/tests/placement.test.cjs) 的离线接管夹具，复用同一争用和回放路径以减少行为差异。只复用本仓库代码，沿用原项目许可，未移植第三方代码。

## 复审补记 · 反馈和执行版本

上文的 151 项结果和机制锁定 commit `8dbd4e34505f6d8073cfc46008a45de5168e6de7`、tree `fea8cc784013af824540f1c2efdd164d388280bf`。本次仅补报告和[离线对照](../genesis/tests/directional-feedback.test.cjs)，未改运行逻辑。Node v24.22.3 在 genesis 目录执行 `node --test tests/directional-feedback.test.cjs`，新增两项通过，未重跑原 151 项。Adapted from 同项目 directional.test.cjs 的离线制钩与 journal 夹具，改为先看见再走远，比较两条分支。反馈草案为本项目原创。

**反例。** A 制钩后背包 4/4，北行记住灌木引用，退回两格距离，视距 1。B 等待或摘走最后一果。A 提交相同的 hook.reap，整份行动前局部观察相同，tick 7 实际回执分别是 capacity、depleted。两个世界各自均能完整回放。这是原有工具通路泄漏的余量信息。上文的失败收敛仅覆盖裸手 harvest、pickup，没有修复 reap。在测试过的 take 对照中未见这种差异。

**建议先区分结算结论与当拍可见事实。** 实际权限、能量拒绝直接显示并停止。其余失败先说“未取到”，再给提交时已知的事实。背包满是独立事实，不能据此声称目标存在，也不能反推 Kernel 在哪一步终止。以下为测试内的终端提示建议，运行版仍只给原回执。

| 条件 | 锁定版 | 建议显示 |
| --- | --- | --- |
| 可见东格为空 | unavailable | 未取到。提交时东格没有地面物品。 |
| 可见东格有两件 | unavailable | 未取到。东格有多件，可用具体引用指定。 |
| 满包、可见单件 | unavailable | 未取到。背包已满，4/4。 |
| 满包、不可见，空格、单件或两件 | unavailable | 三者都只提示未取到及背包已满。 |
| 有空位、不可见，空格或两件 | unavailable | 两者都只提示未取到。 |
| 满包、已记住但看不见的钩取目标 | capacity 或 depleted | 两者都只提示未取到及背包已满。 |

视距提高到 2 后，若当前观察明确显示同一灌木已空，可同时提示“背包已满”和“提交时该灌木已无果实”。旧引用本身不证明可见。失败草案只读收集阶段已有的自身和目标格信息，不调用额外调查、不读审计事件、不自动选物或重试。示例只覆盖东格拾取与已持有效钩子的两个场景。真正上线前需决定同拍撤权、物品移走、争用等情况下如何表述当拍事实，及是否同时更改工具、lastResult 和 VM 回执。仅改终端文字仍会泄漏。没有合入反馈机制。

**检查点能加载不保证结算相同。** 实测以锁定版 saveCheckpoint 生成初态，同一串数据分别交给锁定版和基线 `5c73ea9bf8a42f701875483548dd97eaac65ab2b` 的 loadCheckpoint，再 stepTick 一拍。基线可读取新标志但忽略其语义。复现输入如下，两个版本各自使用对应的 creature-world.cjs。

```js
const config = {map:[".."], visibility:0, manufacturing:true, contact:1,
  cellCapacityStudy:{version:"slots-v3",piles:[],directionalTake:true},
  bodies:[{id:"A",x:0,z:0,grants:{harvest:1}}],
  bushes:[{id:"b",x:1,z:0,berries:1}]};
const saved = locked.saveCheckpoint(locked.createWorld(config));
for (const kernel of [locked,baseline]) {
  const s = kernel.loadCheckpoint(saved);
  kernel.stepTick(s,{A:()=>({op:"harvest",dir:"east"})});
  console.log(s.bodies.get("A").lastResult);
}
```

上例锁定版 unauthorized，基线成功取得 it-1。改为 contact 0、harvest 布尔 true 后重新生成，锁定版 unavailable，基线 inaccessible。研究复跑请把配置、检查点和 journal 与上述执行 commit 一起保存并核对，不能只看开关或加载成功。当前没有强制版本门禁，不承诺旧加载器兼容。
