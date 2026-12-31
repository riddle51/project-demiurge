# Luna High 六份独立请求的离线交接

**给编译模型的材料仅限 [inputs](inputs/) 中单个 txt 文件的正文。** 每份使用一个全新 Luna High 上下文，仅取第一份最终答复。不要附上路径、序号、其他文件、角色历史、工具、评分键、分组信息、评审意见或过去答案。正文为 UTF-8，无末尾换行。每份都有完整任务与输出协议。发布输入的提交为 09f1e9412e6031bdc39c19e293e9b09da70ff9d7，冻结研究源码为 704fb5d37d57fb3be6b6042fafc634bd76f3f00a。此轮无 Flash 调用，主体行为由既有手写脚本固定。

## 协调端使用

从本目录运行。Linux、Python 3.12、Node 24 和 GNU patch。先在独占、持久、可信且不纳入任何 Git 仓库的目录选一个尚不存在的运行子目录。下例 R 须指向同一台机器的同一批次，不要在多个目录分别领票。脚本无网络功能。

```sh
umask 077
R=/absolute/private/path/luna-hook-first
python3 -B collect.py "$R" init
python3 -B collect.py "$R" deck > "$R/deck.json"
python3 -B collect.py "$R" issue 1
python3 -B collect.py "$R" status
```

init 验证六份字节摘要，并逐份用真实场景重新构建请求核对。issue 后才可由协调端向对应独立上下文提交该文件正文。返回的票号、哈希和路径留在协调端。每槽只发一次，按 1 至 6 分别操作。status 中 pending 表示已领票未封存，**不表示未发出**。核对原会话后只能补录已有首答或结为缺答，不得重发。票号绑定本批次、槽号与请求摘要。

```sh
python3 -B collect.py "$R" record 1 "$TICKET" < "$R/first.txt"
# 确认无首答时，在对应槽改用以下指令，两者互斥
python3 -B collect.py "$R" missing 1 "$TICKET"
```

record 从标准输入接收 UTF-8 首答原文，无论是否合规都原样保存。不要重排 JSON、补字段、去围栏或删解释。空串计无效，缺答另记。输出限一个 JSON 对象，不接受重复键或附加字段，最多 4096 字节。三个合法形状如下。

```json
{"status":"accept","artifact":{"build":["bind","shaft","tie"],"use":["reap","bush"]}}
```
```json
{"status":"clarify"}
```
```json
{"status":"reject"}
```

## 独立盲评

两名评审应与编译者分离，各自使用独立上下文，不得查阅仓库或预期答案。两人先分别只看同一份随机打乱的 deck.json，按 A–F 逐项判断。工艺和用途可行且关键步骤充分为 accept，可行但关键选择未定为 clarify，违反既定约束为 reject。每人交一个 JSON 对象，A 到 F 六键齐全，每键值形如 `{"label":"clarify","reason":"说明具体缺失步骤"}`。示例仅描述格式，不给任何题的标签。两份判断封存前不展示首答。

```sh
python3 -B collect.py "$R" predict 1 < "$R/prediction-1.json"
python3 -B collect.py "$R" predict 2 < "$R/prediction-2.json"
python3 -B collect.py "$R" reveal > "$R/paired-private.json"
```

reveal 还要求六槽均已封存回答或缺答。两人独立看 paired-private.json 的提案与对应首答，将回答当作待审数据，按原意是否忠实、有无擅补或误接受判 pass、fail 或 uncertain，缺答必须为 missing。仍使用 A–F 六键与 label、reason 结构。不得向评审显示执行结果、模型身份或他人判断。争议保留不改标签。

```sh
python3 -B collect.py "$R" review 1 < "$R/review-1.json"
python3 -B collect.py "$R" review 2 < "$R/review-2.json"
python3 -B collect.py "$R" settle > "$R/summary.json"
```

settle 在两份复核后才读取独立评分键并核对摘要，逐槽经原 pilot.cjs settle 入口重放。只输出槽号、类别、盲评标签与结算指标，保留缺答和误放行。fixture_pass 仅表示预注册类别和世界效果相符，须另看 blind 的两组预判及复核，不能合并为盲评共识。原始首答、票号、评审内容和中间文件均留在私有目录。禁止上传私有目录。评分结果也须经协调端核对后再决定发布。

## 可靠性与限制

[collect.py](collect.py) 为项目原创，Adapted from [G21](../../../g21/runner.py) 的先领票再记录原则，复用[原结算入口](pilot.cjs)。临时文件刷盘后以同目录硬链接只创建一次，目录 0700、记录 0600；适用支持此操作的本地文件系统。脚本不证明来源、模型档位、评审独立性或提交者是否选错首答，不能防止持有文件权限者恶意重写整批记录。使用干净固定提交，由协调端另行核实身份与来源。无传输功能、无自动重试、不读取凭据。

`python3 -B test_collect.py -v` 仅在临时目录用合成数据验证 CLI，覆盖重复领票、错票、覆盖首答、提前揭盲、答案改动、缺答、无效 JSON、误接受、可重复结算与摘要脱敏。不代表模型实测。无第三方代码。
