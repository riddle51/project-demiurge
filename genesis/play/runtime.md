# 果园工作台

## 可选的库存取放

双击 **Inventory.cmd** 或从仓库根目录运行 `python genesis/play/orchard.py inventory`。单独保存到 `genesis/play/.local-saves/inventory.sqlite`，关闭窗口后再次启动会续玩。另开一局可在命令末尾添加新的空目录。Play.cmd 仍启动 cross，crowd 入口不变。

接管 A，点西侧沙色堆位，再点「存入 纤维×3」。推进一拍让程序收尾，点「取纤维×3」取回。背包四槽，整组占一槽。普通地面一槽，堆位四槽。开局北格已满，尝试放下会耗一拍并收到失败回执。交还后固定脚本恢复巡采，编译使用本地模拟。没有真实模型。

成功只说明放置阶段成立。同拍死亡可挤移物品。局部提示只按当前视野内相同引用显示相对位置，未见时不推测去向。研究者可展开全局，对照 placed、displaced 和当前 items 的 loc。研究者与角色共用本机页面，全局数据不参与动作生成，也没有用户间保密隔离。

原项目集成，基于 c9d9acb9。Adapted from 本项目 5c73ea9b 的 placement 场景，按原项目条款沿用世界、LOGOS 和 placement 测试原文。仅把已验证的能力接入人工程序菜单，不带入该分支的 dispatcher、账本或离线页面。未引入第三方代码。复验用 `node --test genesis/play/runtime.test.cjs genesis/play/session.test.cjs genesis/tests/placement.test.cjs` 和 `python genesis/play/runtime_check.py`。移动端为浏览器模拟。拍末挤移由世界测试覆盖，浏览器走普通取放与满格路径。

直接双击同目录的 **Play.cmd**，或在仓库根目录运行 `python genesis/play/orchard.py`。关闭游戏标签页即可停止服务和独立浏览器。启动器需要 PATH 中的 Node、Python、Python Playwright 和已安装的 Helium。默认查找 `%LOCALAPPDATA%\imput\Helium\Application\chrome.exe`，可用 PLAY_CHROME 指定现有 Chromium 可执行文件。临时配置仅对这个窗口禁用扩展、代理和外部域名解析，页面只允许本机 127.0.0.1 的 HTTP 请求。不会更改日常浏览器设置。
选 A → 接管 → 北 → 推进一拍 → 取果丛 → 推进一拍 → 吃果。动作后通常有一拍程序收尾。交还只撤回人工请求。选其他角色只切视角，可以同时接管多个角色。点推进一拍会推进所有主体，空闲的人工角色不会自动出招。世界没有后台时钟。

存档位于项目内的 `genesis/play/.local-saves/`，Git 已忽略整个目录。再次启动会继续同一场景。用 `python genesis/play/orchard.py crowd` 进入另存的拥挤场景，接管 A 推进一拍即可检查 B 的遗体。可显式指定目录，例如 `python genesis/play/orchard.py cross .\genesis\play\.local-saves\second`。旧版用户主目录下的 .genesis-play 不会被自动读取或迁移。如需继续旧档，可手动指定原目录。

仅启动本机服务可运行 `node genesis/play/serve.cjs`，参数同上。把终端打印的完整链接粘贴到浏览器。此模式关闭网页仅暂停操作，终端输入 quit 回车或 Ctrl+C 退出。用管道启动请保留标准输入，关闭输入也将退出。重开使用新链接。原有 [单 HTML](index.html) 及两段历史回放仍可离线直接打开。
## 边界

- 本机可信单人研究工具。只监听 127.0.0.1 随机端口。随机路径是本次会话的通行证，请勿分享，浏览器历史可能保存它。POST 还检查 Host、Origin、命令头和修改版本。无 CORS。研究者与玩家共用授权，浏览器收到全局数据，折叠仅便于阅读。LOGOS 和脚本选动作只使用局部投影。界面只提交动作名，由主机按当前投影生成有界程序。
- 同一存档的工作台进程通过 SQLite 伴随文件 .owner 的排他事务互斥。不要移动打开中的库、删除锁文件或用别的调度器同时打开。每次操作可能包含多个独立提交。连接中断后刷新检查，不自动重试。异常退出后重开执行原 recover。未知请求维持隔离，不做补发、强制取消、替换或记忆写入。暂不支持迁移、长期归档或多用户。完整日志增长会增加单步延迟。
- 十字果园脚本优先吃果、采果，否则沿各自初始轴每六拍换向，越界则等。拥挤场景脚本固定等。模拟动作经过 native mock run，人工动作经过 submitHumanRun，两者共享 tick、LOGOS 与 Kernel。离线编译只提议已有采果钩配方。没有真实模型。研究区展示最近 12 条 settledLog 与 10 条世界事件。前者可能缺少死亡结算，不作完整历史。没有增加 ledger。
- 原创本机工作台和测试。Implemented from 本项目 9e9e8f96 的手控接口与 manual-control.test.cjs，沿用同一 mock 回执和恢复约定。Adapted from bd5ae21 的 session.cjs 和 check.py，直接复用场景与编译函数来避免容量和投影分叉，改为逐拍持久调度及可重开的无记忆固定脚本。代码按本项目原条款复用，无新增第三方运行依赖。合并基线 d6d9d8aa742b86304ec452f801dc30b282bf98d1。

## 验证

Windows，Node 24.22.3，Python 3.11 和 Playwright。使用独立临时目录。

```powershell
node --test genesis/tests/cell-capacity.test.cjs genesis/tests/hunger-projection.test.cjs genesis/play/session.test.cjs genesis/tests/creature-manufacture.test.cjs genesis/tests/unified-runtime.test.cjs genesis/tests/native-run.test.cjs genesis/tests/manual-control.test.cjs genesis/tests/persistent-runtime.test.cjs genesis/play/runtime.test.cjs
python genesis/play/runtime_check.py
```

隔离 Helium 159.0.8154.112 在 1366×850 桌面及 390×844 触控模拟通过接管、移动、重启、交还、遗体取物及无横向溢出检查。测试浏览器拦截非回环请求。HTTP 测试拒绝错路径、缺失或错误来源、错主机、预检和重复版本。早期直接访问曾超时，观察到额外脚本注入，未确定单一根因。未测实体手机。旧 check.py 在临时副本中同样通过两个尺寸与两个旧回放，十字果园指纹 afc5f2ae。
基线 68b3333 的九组 Node 测试 143/143 通过。新增四项覆盖接管期间同伴推进、人工与模拟来源、制作中重开、拥挤满包拒绝、未知请求隔离和回放世界一致性。

启动修订沿用同项目 68b3333 runtime_check.py 的子进程管理和浏览器验证，新增独立窗口入口。在临时副本运行 Play.cmd，确认打开可见游戏窗口、创建项目内默认存档、关闭后返回 0 且无子进程残留。另测管道未关闭时发送 quit、输入 EOF、存在未完成请求时停止和重新打开同一临时存档。复测 `node --test genesis/play/runtime.test.cjs` 四项通过。

## Optional archive inventory experiment

Run Archive.cmd or node genesis/play/serve.cjs archive TEMP_FOLDER with a new
temporary folder. The placement scenario uses archive.sqlite (manual.v3).
Inventory.cmd keeps its existing slot. No migration is performed.
The original project research projection verifies the archive on each read
and returns the last ten events in chronological order alongside twelve recent
settlements from the same SQLite snapshot. Verification still scans history.
Event coordinates describe the event, while the map shows current positions.
This is a single-owner research view, with no isolation between actors.

Run node --test genesis/play/runtime.test.cjs from the repository root.
