# G20 三 Creature 合成闭环：未达到编译入口

2026-12-28，冻结 [726a463](https://github.com/riddle51/project-demiurge/commit/726a463f58c909af3bd0af3a224556e2f7a60002)，[CI](https://github.com/riddle51/project-demiurge/actions/runs/52299943797) 通过，协调端 12 项离线测试通过，三初始请求和五文件指纹与 CI 完全一致。按冻结合同在唯一私有目录一次运行至 T12，不重试、不补写、不修改模型、提示、语法或 Kernel。三 Creature 每人 12 份独立真实 Wake，共同结算同一工作台状态。

## 实测
- 36/36 Flash HTTP 200 和完整合法 usage；34/36 原生调用结构合法，2 次 mixed_content 格式错误并照常计错。模型身份及输入、输出和费用门禁均通过。
- 三 Creature 均在 T1 自主提交合成。全程 6 次 invent（A 3、B 2、C 1），使用当前有权访问的正确材料 ID；6 次均在 strict Python AST 语法门禁拒绝（SyntaxError），无一次进入语义裁决。
- 2 次公共材料成功收集，12 次 unavailable（3 次 collect、2 次 take、5 次 put、2 次 make），14 次 wait、2 次 miss。第 9 拍全部三颗珠被风吹走。保护 0/3，取回 0/3。无有效制造、登记、分享、异体复用，不存在传播分母。
- Luna High 实际编译 calls=0/12；不能推断编译器能力、澄清反馈效果或真实合成后使用情况。

|Creature|Wake|invent|成功 collect|wait|原生格式 miss|
|---|---:|---:|---:|---:|---:|
|A|12|3|0|5|1|
|B|12|2|1|5|0|
|C|12|1|1|4|1|

## 原因
六份原始工艺均为 `def build(first, second):` 加自然语言描述，而非 Python 合法表达式。例：`fold first into a pouch; seal with second; return pouch`。A 的两次请求还包含字面反斜杠 n，后续改成实际换行仍语法不合法。六份均用冻结代码复查得到 SyntaxError，不能简单归咎于 JSON 格式，也未进入是否可行的语义判断。两种材料均可操作，却多次用原料 ID 调用 put/take；两次 make 使用未经登记的字符串（build / m05_m06）。这是可见的行为错误，不是模型内部机制证明。

重要：G18/G19 的手工构造合法 Python 伪代码上的语义能力，不等价于真实 Creature 能够自主生成这种语法。将工艺伪代码强制为可解析 Python 的门禁现在是实测阻塞点，建议考虑明确区别“语义工艺描述”与“可执行程序语法/编译输出”，但本轮不放宽、不重跑或替模型重写。下一阶段按用户要求先调查外界交互系统，尤其工具语言、物品类型/引用与真实失败反馈；此失败作为输入。场景是真实模型参与的封闭模拟，并非物理验证，调度也不是异步实时。

## 用量
P=59,151；H=33,984；O=10,381；R=9,216（包含在 O）；T=69,532。按 [Qwen3.7-Flash 官方公开费率](https://platform.qianwenai.com/docs/models/qwen3-7-flash)（≤32K输入，未缓存/缓存/输出按每百万 ¥0.20/0.04/0.80）计算 ¥0.01469756，确认估算累计 ¥0.28329180。历史未决 ¥3.6582912 与安全预留 ¥1.8291456 分列；本轮无新增未决。无 Luna 调用。仅估算不代表实际账单。

## 归档
- [脱敏 audit.json](audit.json)，25434 字节，SHA256 a15a318bcd17819a7d8641e3d46f0a56b8224adad4d9f943fc930ed68a5c1b08。
- [6 份语法拒绝原始工艺](rejected-inventions.json)，不包含任何私有完整历史或凭据。
