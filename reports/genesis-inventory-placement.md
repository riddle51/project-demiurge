# Creature 主动放置实验

基线 `83da2f2d575f65860ade324be10d2f9d1592ef08`。仅在本机离线候选场景中启用。
打开 [独立试玩页](../genesis/play/index.html)，选「离线候选 · 满包存取」。从四槽已满的 A 开始。

1. 点西边 (3,2)，看到储存格 1/4 和木枝。点背包纤维查看详情，时间不变。
2. 选「存入 材料 · 纤维 ×3」。背包变 3/4。再点该格看到 2/4，可逐件查看并拾回纤维，背包回到 4/4。
3. 对北侧 (4,1) 已占地面放下同一件物品，返回已满，双方原物不变。选脚下 (4,2) 则成功。

## 基线证据及来源

在原版「离线例景 · 拥挤」中接管 A，向东再向西，从 (3,2) 取尽四件尸内物，再拾 (5,2) 纤维 ×2。
实测 T7 指纹 `3855f067`，负载 4/4，最后拾取失败原因为 `capacity`。
可选等待、四向移动、三项拾取、吃果、制钩。吃果和制钩会消耗原物，不能无损腾位。
在基线仓库根目录可用以下程序复现，保留的 crowd 场景也可复测。

```js
const g = require("./genesis/play/session.cjs").create("crowd");
g.step("A","east");
g.step("A","west");
for (let n=0; n<4; n++) g.step("A","pick/"+g.view("A").obs.items.find(i=>i.contained).ref);
g.step("A","pick/"+g.view("A").obs.items.find(i=>i.qty===2).ref);
console.log(g.view("A"),g.record().fingerprint);
```

本项目原创候选。Compared against 基线 [早期容器](../genesis/experiments/logos-creature-boundary/world.cjs) 的
`pouch.put(item)` 和 `pouch.take(item)`。旧实验用容器实体与内部位置，当前 [slots-v3](genesis-cell-capacity.md)
的堆只有坐标。当前 Kernel 的 `drop_item`、`transfer_item` 属外源干预，原有主动拾取与制造调用无法完成反向移动。
Adapted from 基线 [Kernel](../genesis/creature-world.cjs) 的 reap 授权、pickup 争用和 freeGroundSlot，
[LOGOS](../genesis/creature-logos.cjs) 的持有物方法投影和 [接管测试](../genesis/tests/manual-control.test.cjs)。
沿用项目内部代码及其原有许可条件。无第三方实现移植，未改冻结实验、解析器、VM、模型工具、历史记录或存档格式。

## 试验约束与待确认项

- 既有 manufacturing + slots-v3 配置显式设置 `cellCapacityStudy.placement=true`，
  角色同时具备严格布尔值 `grants.place` 与 `grants.pickup`。本次保守地将放置绑定于拾取授权，正式版可讨论独立授权。
- Python 与 JS 均可提交 `return self.sense().self.items[0].place(-1, 0)`。按当前角色坐标给整数偏移。
  LOGOS 直接看到签名、物品方法和本地 tiles 的 slots 上限。检索沿用 nearby 与 `self.take(item)`。
  全览沿用可见范围。只有候选 place 和既有尸内取物受 min(1, contact, 角色 visibility) 限制。
  普通地面与储存格拾取仍只按 contact 检查距离，可直接使用已知引用。放置可选活体脚下，尸体、丛、水和越界不接收。
  是否允许脚下和其他活体下方放置，以及远处堆的可见明细，仍属候选选择。
- 一个调用转移整个持有实体，保留 ID、qty、工具来源、耐久。普通地面一槽、堆四槽、背包四槽。
  未拆分、捆绑、自动合并、扩容或新增容器。满格拒绝，不找替代地，也不触发挤移。
  死亡拥挤保留既有空位优先、有界广搜规则。
- 每次正常尝试耗一拍、一份 sliceCost，满格照付。权限或能量不足不扣能量。忙碌时保持原作业。
  观察和调查不提交。争用以目标格为键，沿用按位置轮换。暂定拾取结算前摆放，
  同拍拾取不能提前释放空格，也不能抢刚放下的物品。正式顺序尚待确认。
- 试玩 UI 经 choices 生成同一 invoke，检查及变更均在 Kernel。浏览器内其他个体仍固定巡采。
  Dispatcher 的人工与模拟 Soul 分别走 submitHumanRun 和离线 native run，测试对比完整世界状态与控制回放。
  未测真实模型是否自行理解签名，未连接外部推理，未测试其他分支整合。

## 独立 QA 复验与修订

在 `8aeab2b30b26b5003b84cca816c1eecead031cdd` 实际复现以下三例。
修订沿用离线开关，未改旧拾取、授权或死亡结算。正式合入仍待审。

1. `contact: "bad"`、视距 1 时，从 (1,2) 调用 place(3,2) 曾落到 (4,4)。
   非数值令上限变为 NaN，原大于判断未能拒绝。候选现仅接受非负安全整数的 contact、全局和角色 visibility。
   省略时分别默认 1、2、继承全局。创建和恢复同时核对配置与有效值，拒绝重算摘要后仍不一致的存档。
   放置仅在距离明确不超上限时通过。极大合法视距的观察遍历截到地图曼哈顿直径。
2. contact 2、视距 1，JS 从 (1,2) 看到 (2,2) 的 it-1，向西一步后 nearby 为空，
   `self.take(obj)` 仍于 T2 成功。相同距离的 place(2,0) 失败。调查不耗拍，也非操作的前置条件。
   本次保留差异。若希望允许盲放且保持四邻，可另审只按 min(1, contact) 判放置距离，
   仅按 place 授权放置，拾取仍按 pickup。这样视距 0 时也能向相邻格试放，
   拒绝原因可能暴露不可见格是否已满，需同时审查反馈边界。该方案未启用。
3. A 放在 B 脚下 (2,2)，B 初始 S=11、半衰期 4。同一 stepTick 内事件依次是
   T0 placed、T1 starved、T1 displaced，原纤维 ×3 被挤至 (2,1)。回执仅说明放置阶段成功，
   不承诺拍末位置。试玩提示同拍挤移的可能，实际位移以全局已有 displaced 事件及拍末观察为准。
   未给角色额外的全局事件或不可见位置。

本次短回归从 genesis 运行 `node --test tests/placement.test.cjs play/session.test.cjs`，
21 项通过（14 项候选、7 项试玩）。重新构建 HTML 后，`python play/check_placement.py`
桌面及触屏模拟均通过，含回执提示。以下 161 项为修订前记录，本轮未重跑全套。

## 初版离线复验

Windows，Node v24.22.3，Python 3.11.9，Playwright 1.64.1，Chromium 159.0.8154.112。
从仓库根目录执行，若使用本机 Chromium 可将 PLAY_CHROME 指向其可执行文件。

```
node genesis/play/build.cjs
python genesis/play/check_placement.py
cd genesis
node --test play/session.test.cjs tests/placement.test.cjs tests/cell-capacity.test.cjs tests/creature-manufacture.test.cjs tests/manual-control.test.cjs tests/native-run.test.cjs tests/persistent-runtime.test.cjs tests/unified-runtime.test.cjs tests/hunger-projection.test.cjs tests/manual-ledger.test.cjs tests/durable-history.test.cjs
```

Node 共 161 项通过，零失败、零跳过，含 10 项主动放置测试。
浏览器 1366×850 和 390×850 触屏模拟均通过，检查了原始历史只读页、调查不走时、存取与满格失败。
另从基线 git show 载入原 world 和 session 模块，在 legacy、cross、crowd 各执行四拍默认策略，
用基线 replay 后 saveCheckpoint，候选 loadCheckpoint 再保存逐字节一致，原事件回放相等。
两边再执行一次 stepTick 空策略，存档仍相同，T5 指纹依次为 bd40a423、f9185241、8e1d048f。
这些检查覆盖指定场景，无法证明所有外部历史存档都兼容。
