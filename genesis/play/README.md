# Genesis · 十字果林

可选[满包存取实验](../../reports/genesis-inventory-placement.md)在场景菜单末尾。接管 A，点左侧 (3,2) 储存格调查，按「存入」再点该格拾回。只有提交动作才推进一拍。

双击 [index.html](index.html) 打开离线试玩。无需安装、服务器、凭据或网络。刷新会重开，在「交还 · 全局」下展开研究记录可以导出本局 JSON。

- 开局接管 A，暂停在 T0。点方向或按方向键走一步，点金色按钮向世界提交动作并结算一拍。棋盘点格检查，同格多实体按列表逐个选，持有物单列。
- 试走路线为北、采果、吃果、南、拾纤维、拾木枝、制造采果钩、一步、一步。T9 已持钩。此时向北钩取空丛会收到「钩取失败 · 无果」。
- 「一步」让玩家等一拍。「继续」每 1.2 秒推进一拍，玩家等待，其他个体按初始轴线固定巡采。切换角色、查看格子或页面失焦转入后台时暂停。全局交还所有个体给固定策略。无自动寻路或脱困保证。
- 接管只改变下一次可提交的动作。忙碌时保留原工作，推进至可行动边界，已结算动作不回滚。当前未接入运行中的 LOGOS 程序、中断或新模型请求。强行取消和程序抢占尚待决策。
- 默认「十字果林 · 新规则」启用 slots-v3 和 hungerProjection。储存格位于 (3,2)、(2,3)、(6,3)，在场景中用可通行的 P 标记，和 cellCapacityStudy.piles 来自同一组坐标。局部地图只读取 observe 的 tiles。点格可看地面、储存格或尸体占用，点选有可拾取物的格子会筛选拾取按钮。普通地面 1 槽，储存格、背包和尸体各 4 槽。显示的占用按实体数计，qty 是每件数量。地面和尸体分开列出。死亡挤移、拒绝、拾取全部由世界处理。没有主动丢弃、自动合堆或尸体衰减。
- 「离线例景 · 拥挤」中，A、B、C 以外无其他角色，未接管者固定等待。先按一步，B 因初始 S=11 自然死亡，原地木枝沿北侧挤移两次。点 (3,2) 调查，取尸内纤维 ×3，再点 (5,2) 拾纤维 ×2。A 背包从 0/4 变为 1/4、2/4。交还全局查看挤移事件。若先接管 B 吃果则可改变结果。全程无干预注入。
- 新场景直接读取世界返回的 hungry，恢复时提示消失。角色视图只显示精力 E、有效上限 C 及实际变化，S 仅在研究者全局可见。「初版 · 旧规则」保留原场景、原世界开关和固定巡采，沿用世界 isHungrySatiety 做旧观察兼容。三个场景各自保留进度，切回试玩默认接管仍存活的 A。
- 历史选择器保留当前试玩，按记录索引读取 start、rounds[].world、end，连续记录从 T6 跳 T13，单次记录从 T2 跳 T13。研究区可查看原始帧和区间，导出完整原记录。

## 来源和边界

本项目原创玩家控制、巡采、观察投影及表现分层。Implemented from 本仓库 cf6a3e355469fcdca9876c83c3c8f2d7560d638a 的 creature-world.cjs 观察、策略、stepTick 与 journal 接口。构建嵌入下列合并后的世界源码。固定场景使用 fbf6dc22a8003a51a0ed50768cfdf9d51535cafd 的 candidateCrossConfig() 默认数据，离线审批 Adapted from 同文件 mockAcceptHook，仅处理木枝与纤维绑钩，实际材料检查、时间、争用、成败和产物均由世界结算。

构建器 Adapted from 同项目 5f597be5658aa6ef31e2d7f5fd11011f441264f9 的 promoted-browser.cjs，仅为固定配方使用 Node 预计算摘要，其他输入报错。无通用浏览器检查点支持。旧档直接来自本仓库 experiments/multicreature-{continuous,one-action}/replay.json，7×7 地形取对应 world.cjs。均为仓库内复用，沿用项目原有许可条件，无新增第三方运行时代码。

## 依赖和变更

初版 bde08b23d7fe4ff6263c02546e24c9b587cb42f8。Implemented from 同仓库容量 380808cb4e4c0406df1e841d95db68acf4fb4015 和饥饿投影 f547ea28bf7dd3c5eedbc48e345e56dca5853c08。自动合并 8347e6ce1cf617301d613fda8e46584f79d0fe53 无冲突，三份运行时文件与两候选直接合并一致。另合入 9c78b6ae71363d65ee3c465ce6c046c06a57c729，仅追加可信宿主边界测试和文档。此处验证范围是本地正常交互路径，不主张宿主归档防篡改，也未独立确认饥饿候选已发布。

| 文件 | 相对初版变更 |
| --- | --- |
| genesis/creature-world.cjs | +343 −18，合入容量、尸体、拥挤与饥饿投影 |
| genesis/creature-logos.cjs | +32 −3，候选的观察与行为接口 |
| genesis/creature-dispatcher.cjs | +11 −9，候选的宿主边界，页面未启动 dispatcher |
| genesis/tests/cell-capacity.test.cjs 和 hunger-projection.test.cjs | 新增上游测试，分别 537 和 712 行 |
| reports/genesis-cell-capacity.md 和 genesis-hunger-projection.md | 新增上游说明，分别 169 和 65 行 |
| session.cjs | 场景配置、投影和容器关系 |
| ui.js 和 shell.html | 场景切换、点格调查、状态反馈与事件显示 |
| session.test.cjs 和 check.py | 逐拍世界对照和浏览器操作 |
| index.html 和 evidence-v3/ | 可直接打开的构建、截图和浏览器实录 |

## 复验

在仓库根目录运行以下命令。浏览器检查需要 Python Playwright，可设 PLAY_CHROME 为本机 Chromium 可执行文件。check.py 会重新生成 evidence-v3 下截图和操作记录。

```
node genesis/play/build.cjs
python genesis/play/check.py
node --test genesis/tests/cell-capacity.test.cjs genesis/tests/hunger-projection.test.cjs genesis/play/session.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/native-run.test.cjs
```

本轮使用 Node 24.22.3、Python 3.11.9 和本机 Helium。1366×850 鼠标与键盘、390×844 Chromium 触屏模拟均通过，未在手机真机上测试。100 项 Node 测试通过。浏览器实录在 Node 世界中逐拍复验，10 拍新规则指纹 afc5f2ae，3 拍拥挤例景 98250106，初版 269a62d6 仍可复现。两份旧回放的每帧都与来源比对。

[全局](evidence-v3/global.png) · [移动](evidence-v3/mobile.png) · [制造](evidence-v3/crafted.png) · [尸体](evidence-v3/corpse.png) · [挤移](evidence-v3/crowding.png) · [十字果林实录](evidence-v3/play.json) · [拥挤实录](evidence-v3/crowd.json) · [初版实录](evidence/play.json)

后续按已确认的抢占语义接入持久后端。更换表现层时保留 session.cjs 的 create、view、step 和 record 接口。
