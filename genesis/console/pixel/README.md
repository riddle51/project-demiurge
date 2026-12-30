# Genesis 像素控制台评审记录

[单文件入口](../../index.html) · [工作台操作指南](../../README.md) · [术语草案](TERMS.md) · [验收输出](checks.txt)

## 在地图上看懂结果

打开页面后点 **播放**。第 2 幕，甲先到。第 3 幕，浆果从枝上移到甲身旁。第 5 幕，甲带走了最后一颗，乙一颗也没摘到。点击乙，再点 **查看甲采摘**，可以倒回发生变化的一幕。选中甲乙时用同一圈格线，不靠动画传递结果。

[![河岸初始画面，1440 × 920](river.png)](river.png)

| 甲已摘到，乙面对空果丛 | 手机上点乙查看结果 |
| --- | --- |
| [![放大到 1.5 倍，打开棋子甲的对象窗](pawn.png)](pawn.png) | [<img alt="触屏竖向布局，乙没有摘到浆果" src="phone-object.png" width="235">](phone-object.png) |

[手机开场](phone.png) · [甲采摘的瞬间](harvest.png) · [桌面结局](result.png) · [手机结局](phone-result.png)

这五幕是独立脚本。地图上的位置、果实和说明均由画面脚本给出。切换幕次不会调用会话、写入存档或发起模型请求。这里没有新的世界物品、采摘规则、Creature 感知或自主决策。现有运行时无法结算这次采摘。

## 在工作台里核对实际事件

点击右上角 **工作台**，或在单文件或本机服务网址后加 `#workbench`。入口会保留当前会话。在新的默认会话，种子 42 已经运行到 T4。切回河岸会暂停工作台并退出编辑工具，返回后仍可继续查阅、分叉和导出。离线刷新会重建会话。

- **看地图**　默认收起对象窗。点对象后出现状态、端口、程序和记录。桌面标题栏的叠窗按钮可切换浮动与停靠。浮窗支持拖动和改变大小。手机竖屏把对象窗放在地图下方，可展开阅读全文。短横屏宽度达到 620 像素时并排显示。
- **核对移动**　T4 的“装置结算”显示移动装置 003 按 LOGOS/0 程序移动。工具栏的重定位由研究者指定，结果标为“研究者干预”。当内核只返回受阻时，界面说明原因未记录。
- **核对灯光**　先导出需要保留的分支，再从 **+ → 历史回归 · 灯与电池（T4）** 开始。选择灯，以 `cell.energy === 0` 条件暂停。T100 的常驻结果栏会同时显示电池耗尽和信标灯熄灭。点结果查同拍原始消息，退一拍即可对比。
- **核对记录**　结果栏只取当前拍的已提交事件，依次优先显示命中的暂停记录、研究者干预、需关注的结果和常规事件。在同拍没有干预且存在明确供电关系时，可合并显示耗尽和相连灯的灯光记录。点击结果可查最近 90 条中的关联事件。同拍出现的两件事未必互为因果。

| 默认地图 | 选中灯，T4 |
| --- | --- |
| [![打开工作台的实际地图](workbench.png)](workbench.png) | [![对象窗内电量为 96 / 100](lamp.png)](lamp.png) |
| **灯与电池，T100** | **程序卡传递，T2** |
| [![电池耗尽，灯在同一拍熄灭](blackout.png)](blackout.png) | [![点击底部事件可查程序卡的读写记录](transfer.png)](transfer.png) |

[手机工作台](phone-workbench.png) · [手机端口与四邻读数](phone-ports.png)

## 测量范围

对照同库 [e874dc2](https://github.com/riddle51/project-demiurge/tree/e874dc2cacf1befb32a5bc07d2daa9ab32ea3204/genesis)。两版工作台都从完整 HTML 进入，按各自的默认布局测量。Chromium 156.0.8078.79，1440 × 920，DPR 1，Node.js 24.22.3。下面的面积指工作台，未把河岸示例算在内。

| 指标 | e874dc2 | 本轮 |
| --- | ---: | ---: |
| 工作台画布 | 1102 × 749 | 1440 × 714 |
| 画布占窗口面积 | 62.3% | 77.6% |
| 指针直接命中地图的面积 | 53.9% | 68.9% |
| 离线文件字节 | 196,113 | 238,341 |
| T4 / T5 往返，下一帧 p95 | 57.6 ms | 46.2 ms |
| T5 至 T100 前进，下一帧 p95 | 49.7 ms | 39.0 ms |

[布局与短测试](profile.json)在整窗每隔 8 CSS 像素检查指针命中，浮动控件会扣除。关闭默认常驻的检查器腾出横向空间，新标题栏与结果栏占用一部分纵向空间。

[长测试](latency.json)使用静态单文件 Worker，每版各跑三次，顺序为旧新、新旧、旧新。每次预热 20 次，再往返 180 次，随后从 T5 开始向前 95 次。表中取三轮各自 p95 的中位数。从点击计时，直到观察到拍号变化后的下一个动画帧回调。此方法无法测量实际显示器呈现时刻，也不能代表其他设备。

首次短测中，旋转帧间隔 p95 从 33.1 ms 增至 60.5 ms。[另外三轮](orbit.json)的两版中位数分别为 44.8 和 43.7 ms，单轮波动较大。另试过在拖动时跳过地形缓存写入，未得到稳定收益，交付代码保留原缓存路径。复测时使用的 `wide-v1.html` 已与定稿单文件逐字节核对。没有据此推断所有交互都更快。

## 代码边界与复现

- [art.js](../../art.js) 保留本地已选稿 `24af343` 的 16 × 16 点阵与八色原稿。甲乙只有第八行颈环换色。没有添加其他棋子造型。原来的 `rover` 仍是确定性装置。
- [meadow.js](../../meadow.js) 绘制河道、木桥、草地和林缘。[river.js](../../river.js) 管理幕次、棋子、镜头和对象窗。地形、棋子和工具栏图标由项目自行绘制。没有新增外部素材或运行时依赖。
- [observation.js](../../observation.js) 和 [panels.js](../../panels.js) 只读取会话投影。[renderer.js](../../renderer.js) 与 [atlas.js](../../atlas.js) 调整配色。原有空间、端口、结算、存档、模型参数、生命周期、回归夹具和实验结果不变。
- [river-browser.cjs](../../tests/river-browser.cjs) 在单文件与服务两条路径上从首页进入，检查逐格位置、逆序像素复原、拖动、双指缩放、窗口、回放和导出。示例首轮未请求会话。工作台重定位后，切换来回再导出的完整记录与独立 Session 一致。
- 图像取自实际本机服务页面，使用鼠标和触控交互截图。手机为 Chromium 390 × 844、DPR 2 触控模拟。受管浏览器禁止直接访问本地文件，验收使用临时回环静态站点读取同一份 HTML。没有实测手机硬件、Safari 或直接双击文件的行为。

从仓库根目录运行。浏览器检查需要可用的 Chromium、playwright-core 和可选的 axe-core，本轮为 1.62.1 和 4.10.3。只有浏览器测试使用这些工具。

```sh
node genesis/build.cjs --check
node --test genesis/tests/*.test.cjs
export CHROME_BIN=/usr/bin/chromium
export GENESIS_STATIC_HTTP=1
export GENESIS_AXE="$(node -p 'require.resolve("axe-core/axe.min.js")')"
out="$(mktemp -d)"
GENESIS_SHOTS="$out" node genesis/tests/river-browser.cjs
node genesis/tests/console-entry.cjs
node genesis/tests/browser.cjs
node genesis/tests/console-browser.cjs
node genesis/tests/console-layout.cjs
node genesis/tests/console-limits.cjs
node genesis/tests/console-capture.cjs "$out/session"
git show e874dc2:genesis/index.html > "$out/e874dc2.html"
node genesis/tests/console-profile.cjs "$out/e874dc2.html" genesis/index.html
node genesis/tests/console-latency.cjs "$out/e874dc2.html"
```

上一轮控制台的截图和测试仍在[原目录](../README.md)。研究机制的来源见[既有说明](../../README.md#设计来源)。
