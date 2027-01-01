# 三个 Creature 共用一张桌子，先把接管和回放接对

**建议从可保存库存版开始玩，用当前分区版承接长期存档。** 今天要看 A 被接管、B/C 继续活动、关掉再回来，直接用 a70f60a 的 Inventory.cmd 就有这个闭环。三个身体由本地脚本驱动，人工操作或点推进才走拍。要换成能查历史的下一版，在 3e24dd3 上只接一次 a70f60a 的增量，另开新档。先别把睡眠、盲取或感知压缩放进来。

**最容易漏的错误是动作成功了，研究区却看不到。** 我让 A 往满格放东西，再往西放三单位纤维，关库重开，取回原来那组，交还给脚本。只改建库选项，三条路径都走到第 7 拍。分区版把事件移到了归档，旧页面仍从活体状态取最近十条。这会让人误判为没有发生放置或挤移。

|临时新库|放置后工作台可见事件数|第 7 拍完整回放 / 活体事件数|完整回放与当前 state 深比较|
|---|---:|---:|---|
|manual.v1，现有入口|6|13 / 13|相等|
|manual.v2，增加 ledger|6|13 / 13|相等|
|manual.v3，再增加 partitioned|0|13 / 0|不等，符合分区表示|

v3 放置当拍 world_events 末条是 placed。第 7 拍倒序取十条再反转，逐条等于完整回放末十条。verifyWorldArchive 通过，full 和 streaming 指纹同为 222235b6。旧 token / tick 的推进被拒，第二个工作台打不开同一库，重开快照一致，A 的回执来源恢复 mock_model，最近十二条结算依次为 ABC 重复四次。只核过这条短路径，指纹也不能独立证明守恒。

## 最少改动的接法

1. **先保住已能玩的版本。** 在独立集成分支以 3e24dd3 为底，取 a70f60a 相对共同祖先 d6d9d8a 的差异。保留分区版 dispatcher 和 live-store，三方合并 world / logos，带上 play、placement 测试和本地存档忽略规则。先原样跑 manual.v1 的库存路径作对照。若只需要短局，到这里就够。无需再叠加 c9d9acb、83da2f2 或 5c73ea9。
2. **让读界面兼容两种历史位置，再启用新档。** genesis/play/runtime.cjs 的 open 只在 fresh 时 initStore。新目录按格式分槽，v3 显式传入 `{manualControl:true,historyStorage:"ledger",worldStorage:"partitioned"}`。旧槽保留原入口，先核 head.format 与场景再 recover，未知组合拒开。相同 config 不能识别格式。v2 仅作定位问题的中间对照，无需发布过渡档。禁止改 header 冒充迁移。
3. **在 dispatcher 里一次读出同一快照。** v3 校验归档后，按游标在同一读事务取 world_events 尾页、当前位置、控制状态和结算，旧档仍读内联事件。明确区分放置时和拍末位置，退役物品按需查 archived_items。settledLog 是行动摘要，不能补齐死亡史。把 runtime.test.cjs 中依赖活体事件和整个 state 相等的断言分格式处理。保留原 v1 测试，v3 用归档、回放和可见状态交叉检查。若适配未过，继续用独立 v1 槽，不让旧程序打开 v3。
4. **保持接管边界。** 切视角不转权。主机从当拍局部投影重建程序，人工走 submitHumanRun，脚本走 dispatchNativeWake / deliverNativeWakeReply，最后统一 tick。保留忙碌等待、未知请求隔离和单所有者锁。研究者浏览器能看到全局，不能当作多用户隔离。未来接真实响应器前单独解决阻塞、迟到回执与计费授权。

## 哪些可以共用，哪些先留在实验里

|证据|判断|
|---|---|
|d6d9d8a → c9d9acb → a70f60a，另一侧 d6d9d8a → 83da2f2 → 3e24dd3|前者提供主机、页面与程序菜单，后者已有 manual.v2 与 v3。v2 在控制之外引入 native_history，v3 另用 liveRuntimeCheckpoint 和世界归档。manual.v1、manual.v2、manual.v3 是独立格式。场景 slots-v3 只管格子容量，不能说明存档版本。|
|83da2f2 → 5c73ea9 → 6d2db85|5c73ea9 与 a70f60a 的 creature-world.cjs、creature-logos.cjs 和 tests/placement.test.cjs 完全相同。二者共享物理规则，前者另有离线页面。不要整棵覆盖 dispatcher，也不用重复搬运。|
|方向动作与 a70f60a 在 creature-world.cjs 冲突|冲突覆盖开关、范围检查、视距和指纹。若再试，只移植 5c73ea9..6d2db85 的 VM、LOGOS、世界和测试。区分局部引用与按方向尝试，严验授权和同格歧义。旧读者可能读得进 checkpoint 却忽略新标志，必须拒绝语义不兼容的档。见 reports/genesis-directional-actions.md 的反例。|
|83da2f2 → e0f56ae 与分区版在 creature-dispatcher.cjs 冲突|sleep-study.v2 及其 .world 有独立协议。建库格式、reserve、结算、容量检查和 finishTick 都要重新设计，不能二选一解决。可沿用 Kernel 权限、先记 sent、未知不重发及回放夹具。mockCompact 仅绑定历史前缀，不替换 Context，尚未证明 Dream 记忆语义。见 genesis/SLEEP-STUDY.md。|
|83da2f2 → f27780e 只增研究资料和探针|可复用请求字节和可达性对照。保留精确局部投影，先测无损行段和按区域取回。概览可能抹掉可操作目标。字节数不能推断 token、费用或模型会不会选对。见 genesis/experiments/perception-scaling/README.md。|

上述候选均不建议原样进入正式线。尤其是睡眠和方向动作，单独保留实验格式或显式开关，感知探针只作度量。这里没有执行正式合并。

## 下一次只跑能改变判断的测试

- **P0 防丢物和越权。** 复跑下方短局，补一例放置同拍死亡挤移。逐 ID 核对持有、地面、遗体和退役归档无重复，按种类核算生成、消耗与制作转化。满格耗拍但物品不移。伪造世界 ID、过期票据、同拍撤权不能成功。人工操作不增加该体原生消息，B/C 正常推进。
- **P0 防重复提交。** 在提交人工程序后、tick 前中断并重开，另测 sent 未知。不得重复扣物、补发或凭空写入记忆。并发重放一次相同 HTTP 版本，只能接受一次。另用两个 SQLite 连接在首次校验后篡改旧归档并竞争推进，要求锁内复核失败且 head、账本和游标不前进。.owner 仅覆盖合作主机。
- **P0 防假回放。** 同一初态分别跑直达和中途重开，核对 A/B/C 的局部视图、结算来源、位置和数量，验证 full / streaming 指纹与归档尾页。加一条跨十事件窗口的死亡记录。旧场景无 place，错误格式拒绝且原库不变。
- **P1 看人能不能用。** 本机浏览器只走一次接管、满格、放置、取回、交还和重开。让观察者指出谁在控制、为何等待、东西最后在哪。另行获准后再用真实模型盲测能否发现取放、理解失败和恢复行动。本轮没有做这些验收或长程性能承诺。

**需要用户定的边界** 是是否承诺旧档无损迁移，以及未来是否允许不可见目标盲取、失败能透露多少信息、Dream 是否有权覆盖记忆和故障后由谁解锁。后两组仅在启用相应功能前决定。当前默认保留旧槽、只用可见引用、不替换记忆。取放语法、名称、反馈文案、视距和刺激阈值先做可逆试验，不阻塞工作台。

## 离线复核

Windows，Git 2.48.1.windows.1，Node v24.22.3 内置 SQLite。原创集成分析，Compared against 下列本地源码与同提交研究文档。探针 Adapted from a70f60a 的 genesis/play/runtime.test.cjs 库存用例，沿用项目条款，改为从临时树读取模块、只替换新库选项。未引入第三方代码。未访问网络、真实模型或私人日志。未跑浏览器及全量套件。

本地 commit 与 tree 按行配对，依次为可玩、库存、可保存库存、账本、分区、睡眠、方向、感知。

```text
c9d9acb9b01250a7224cd598d12df50acff2e431 4f99f188d65897ff91553f5f4b780733b5aff512
5c73ea9bf8a42f701875483548dd97eaac65ab2b a905f2acbe975c09c1647ff25da7917f655bdb8f
a70f60a30d5a3575187c1d913920742cf40ae9ea cf0c7c393e7d9dfadcb3ccaa0805bf0088cd4ccf
83da2f2d575f65860ade324be10d2f9d1592ef08 9f6230933de66e8bdfc0406673ff2b1df8f579b9
3e24dd3314f0b41ab954b03d6d3c1ec182674953 1096c91ab7ff7d32ff246c893f70caa536d2af6f
e0f56aed77d60b5bd78c3feebe42fea5cd60e1a9 6de50a0f716e003404d47a6200d3339f847ef994
6d2db8593856c537b9d5263650f2402fe806913d a87634d92543b11ad31852cb2f46d6ff36458287
f27780e948f60baeb65dd54774a2ad59072c7cf1 812303021b5294b8ad532ebcb70ed6cb9894fcab
```

评审库加下列六个对象库中未解析到对应公开短号 2e2b534、9f53a917、355c395、0a6c490d、d4232548、f2e79311、2e335870、223cf176。不推断远端树相等。只在独立评审目录的临时 PowerShell 进程执行，关闭后不保留对象路径。merge-tree 只生成 Git 对象，不更新分支或检出文件。六个端点两两试合，15 对中仅表述过的两对退出 1，余下 13 对退出 0。组合运行仅测 3e24dd3 + a70f60a，树 cb92362153a9947712577623438d0e798b10f641。

```powershell
$env:GIT_ALTERNATE_OBJECT_DIRECTORIES=(@('playable-runtime','inventory-placement','playable-inventory','sleep-bridge','directional-actions','perception-scaling') | ForEach-Object { (Resolve-Path "../genesis-$_/.git/objects").Path }) -join ';'
git merge-base 3e24dd3 a70f60a
git merge-base 5c73ea9 6d2db85
git diff --name-only 5c73ea9 a70f60a -- genesis/creature-world.cjs genesis/creature-logos.cjs genesis/tests/placement.test.cjs
$ids='3e24dd3','a70f60a','5c73ea9','e0f56ae','6d2db85','f27780e'
foreach($a in $ids){foreach($b in $ids){if($a -lt $b){
  $lines=git merge-tree --write-tree --name-only --no-messages $a $b
  "$a $b $LASTEXITCODE $lines"
}}}
```

在同一进程运行以下短局。使用新建临时目录，结束时只清理其中本次 SQLite 文件。输出中的 full/live equal 只作观察。

```powershell
@'
const git=p=>require('child_process').execFileSync('git',['show','cb923621:'+p],{encoding:'utf8'});
const path=require('path').posix, cache={}, assert=require('assert/strict');
function load(p){
 if(cache[p])return cache[p];
 let src=git(p);
 if(p.endsWith('.json'))return cache[p]=JSON.parse(src);
 let m={exports:{}};cache[p]=m.exports;
 new Function('require','module','exports',src)(k=>k.startsWith('.')?load(path.join(path.dirname(p),k)):require(k),m,m.exports);
 return cache[p]=m.exports;
}
const d=load('genesis/creature-dispatcher.cjs'), init=d.initStore, {open}=load('genesis/play/runtime.cjs');
const fs=require('fs'),dir=fs.mkdtempSync('./scratch-review-');
for(const v of [1,2,3]){
 let host;
 try{
 d.initStore=(f,c,o)=>init(f,c,{...o,...(v>1?{historyStorage:'ledger'}:{}),...(v===3?{worldStorage:'partitioned'}:{})});
 const f=dir+'/'+v+'.sqlite';host=open(f,'inventory');
 console.log(d.inspectStore(host.db).head.format);
 let s={id:'A'}; const act=op=>s=host.command({...s,op});
 act('view');act('takeover');const old=s;act('place/0/0,-1');assert.equal(s.view.self.last.reason,'full');act('step');assert.throws(()=>host.command({...old,op:'step'}),/Stale/);
 const ref=s.view.self.items[0].ref;act('place/0/-1,0');console.log('events at place',s.global.events.length);
 if(v===3)assert.equal(JSON.parse(host.db.prepare('SELECT entry FROM world_events ORDER BY seq DESC LIMIT 1').get().entry).kind,'placed');
 assert.throws(()=>open(f,'inventory'),/locked/);host.close();host=open(f,'inventory'); const before=s;assert.deepEqual(act('view'),before);
 act('step');act('take'+s.view.nearby.findIndex(n=>n.ref===ref));assert.equal(s.view.self.items.find(i=>i.ref===ref).qty,3);
 act('release');act('step');act('step');assert.equal(s.global.settlements.findLast(r=>r.actor==='A').source,'mock_model');
 const full=d.replayControl(host.db),state=d.inspectStore(host.db).runtime.state;
 console.log('tick',s.tick,'full/live equal',require('util').isDeepStrictEqual(full.state,state),'events',full.state.events.length,state.events.length);
 if(v===3){const stream=d.replayControl(host.db,{mode:'streaming'});console.log('fp',full.fingerprint,stream.fingerprint,'events',stream.state.events.length);d.verifyWorldArchive(host.db);
 assert.deepEqual(host.db.prepare('SELECT entry FROM world_events ORDER BY seq DESC LIMIT 10').all().reverse().map(r=>JSON.parse(r.entry)),full.state.events.slice(-10));
 console.log('matched',Object.keys(state.partition),s.global.settlements.map(r=>r.actor).join(''))}
 }catch(e){console.log(e.stack.slice(0,520))}finally{host?.close()}
}
for(const n of fs.readdirSync(dir)){if(/^[123]\.sqlite(\.owner)?(-journal|-shm|-wal)?$/.test(n))fs.unlinkSync(dir+'/'+n)}
fs.rmdirSync(dir)
'@ | node -
```
