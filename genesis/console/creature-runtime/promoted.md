# 离线脚本 · 争果与制造

打开 genesis/index.html，选择「离线脚本 · 争果与制造」，按 → 或「+1 实算」逐拍计算到 T3。播放和回退只读已算帧。重新选择预设可从头运行。点棋子查看身体、Soul · LOGOS 或局部感知。默认真实六拍仍是冻结脱敏回放，T6 到 T13 是被动时间跳跃。

## 来源和边界

Original project design on console 09ca2410a2ce529c6621401368db5aa4305d4d40.
Adapted from genesis/tests/unified-runtime.test.cjs at a5b184f3ffd5c6b198d9b3709e1bb040d876b0c5 for its three-body scene, workshop request and deterministic mock acceptance. B and C run the same local LOGOS Py loop to exercise contention and retargeting while A is busy. Reused creature-world.cjs, creature-logos.cjs and their two test suites verbatim at that commit, retaining their provenance. Uses existing repository VM, parsers and console assets under their original project terms. No new third-party code.

每拍调用 stepRuntime。地图与事件来自世界，局部感知来自副本上的 observe 和 projectView，避免分配引用影响执行。局部感知是该时刻可见的投影，不能推断忙碌期间实际调用了 sense。只给 A 制造材料。全局登记由内核处理，未将登记表传给其他 Creature。单次成功不能单独证明去重。

浏览器只为固定配方提供构建时由 Node 计算的 SHA-256，拒绝其他输入。只支持本例，未接通通用编译、持久化、在线模型或调度。两种入口均在页面内实算。校验回放检查当前算到的末拍世界指纹。导出仅含快照，重新导入不重算。T3 是见证截止点，没有增加世界规则。

## 复现

在 genesis 目录用 Node 24.22.3 执行以下命令。浏览器测试需要本机 playwright-core 和 CHROME_BIN 指向 Chromium。本机 Edge 159.0.4402.78 通过 file 和 loopback，1440×920 与 390×844。Helium 159 的 file 通过，拦截外部请求时 loopback 初始化超时，原因未确定。

    node build.cjs --check
    node --test tests/creature-console.test.cjs tests/creature-manufacture.test.cjs tests/unified-runtime.test.cjs tests/promoted.test.cjs
    node tests/promoted-browser.cjs

T0–3 指纹依次为 62689f77、0d2fbb91、8ed38432、f72d0bd9。T1 B 采果、C 收到 depleted。T2 B 吃果、C 改采 plant1。T3 C 吃果、A 制成 harvest_hook。异常测试注入编译错误，T2 冷却结束，材料保留。截图见本目录 promoted-*.png。
