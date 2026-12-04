# 合并前复查记录

实现者完成单独静态复查，父线程独立人员复核待完成。

| 边界 | 路径 | 复查结论 |
| --- | --- | --- |
| Resource 身份 | `Kernel.gather_target` | 先匹配授权起拍观察，再解码候选、精确重编码、校验当前视野和接触范围。位置与材料只由 Resource 自身提供。无模糊匹配 |
| 可见反馈 | `Kernel.do_gather`，`Simulation.record_interaction` | 仅已鉴权的目标进入结果。传入的无权 ID 可原样留在自己的动作历史，失败结果不会返回隐藏记录。研究事件另有坐标 |
| 配方权限 | `Kernel.produce`，`Kernel.do_invent`，`job_rule` | 配方 DSL 仍为 2。未修改材料审查、匹配策略、类型不变量与后置登记规则。已知执行仍为零裁定 |
| Creature 认知 | `ScriptedResidentProvider`，`Simulation` | 只有授权结果、铭文、消息及历史/Dream。没有新增持久知识存储、广播、技能字段或熟练度 |
| 兼容 | `actions`，`experiment`，`checkpoint` | v1/v2 保留坐标 gather 路径，v3 明确标记。旧档案真实回放与 checkpoint 字节比对通过。旧文本不转换 |
| 消融 | `tools.swm_naming_ablation` | 统一碰撞排除集合；投影只作用于指定的结构化字段与按 arm 编写的 fixture；本地 scorer 检出无权、错误目标效果及拼写错误 |
| 发布 | Git ancestry 和文件对照 | 两个已核对远端提交都在候选历史内；主线的学术账本与索引原样保留。发布及汇入主线待另行授权 |
