# Genesis · 十字果林

双击 [index.html](index.html) 打开离线试玩。无需安装、服务器、凭据或网络。刷新会重开，在「交还 · 全局」下展开研究记录可以导出本局 JSON。

- 开局接管 A，暂停在 T0。点方向或按方向键走一步，点金色按钮向世界提交动作并结算一拍。棋盘点格检查，同格多实体按列表逐个选，持有物单列。
- 试走路线为北、采果、吃果、南、拾纤维、拾木枝、制造采果钩、一步、一步。T9 已持钩。此时向北钩取空丛会收到「钩取失败 · 无果」。
- 「一步」让玩家等一拍。「继续」每 1.2 秒推进一拍，玩家等待，其他个体按初始轴线固定巡采。切换角色、查看格子或页面失焦转入后台时暂停。全局交还所有个体给固定策略。无自动寻路或脱困保证。
- 接管只改变下一次可提交的动作。忙碌时保留原工作，推进至可行动边界，已结算动作不回滚。当前未接入运行中的 LOGOS 程序、中断或新模型请求。强行取消和程序抢占尚待决策。
- 玩家投影隐藏 S。沿用当前 computeCapacity 开始降低上限的边界 S < 50 显示饥饿，恢复即清除。仅为呈现约定，Kernel 和现有模型观察契约保持原样。观察者可查 S。旧档只显示实存字段，没有背包记录的帧不补造物品。
- 历史选择器保留当前试玩，按记录索引读取 start、rounds[].world、end，连续记录从 T6 跳 T13，单次记录从 T2 跳 T13。研究区可查看原始帧和区间，导出完整原记录。

## 来源和边界

本项目原创玩家控制、巡采、观察投影及表现分层。Implemented from 本仓库 cf6a3e355469fcdca9876c83c3c8f2d7560d638a 的 creature-world.cjs 观察、策略、stepTick 与 journal 接口。构建直接嵌入该世界源码。固定场景使用 fbf6dc22a8003a51a0ed50768cfdf9d51535cafd 的 candidateCrossConfig() 默认数据，离线审批 Adapted from 同文件 mockAcceptHook，仅处理木枝与纤维绑钩，实际材料检查、时间、争用、成败和产物均由世界结算。未引入新槽位、储存或堆叠规则。

构建器 Adapted from 同项目 5f597be5658aa6ef31e2d7f5fd11011f441264f9 的 promoted-browser.cjs，仅为固定配方使用 Node 预计算摘要，其他输入报错。无通用浏览器检查点支持。旧档直接来自本仓库 experiments/multicreature-{continuous,one-action}/replay.json，7×7 地形取对应 world.cjs。均为仓库内复用，沿用项目原有许可条件，无新增第三方运行时代码。

## 复验

在仓库根目录运行以下命令。浏览器检查需要 Python Playwright，可设 PLAY_CHROME 为本机 Chromium 可执行文件。check.py 会重新生成 evidence 下截图和操作记录。

```
node genesis/play/build.cjs
python genesis/play/check.py
node --test genesis/play/session.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/native-run.test.cjs
```

本轮使用 Node 24.22.3、Python 3.11.9 和本机 Helium。1366×850 鼠标与键盘、390×844 Chromium 触屏模拟的导出一致，10 拍指纹 269a62d6。未在手机真机上测试。证据见 [全局](evidence/global.png)、[移动](evidence/mobile.png)、[制造](evidence/crafted.png) 和 [操作记录](evidence/play.json)。

后续可先适配经确认的 Kernel 容量与死亡掉落投影，再按已决定的抢占语义接入 dispatcher。更换表现层时保留 session.cjs 的 create、view、step 和 record 接口。
