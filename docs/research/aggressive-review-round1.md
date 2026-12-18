# 激进对抗性交互 / 流程评审 · Round 1

日期：2026-12-18（Asia/Shanghai）  
角色：激进对手 / 挑刺玩家视角，不承担最终视觉签收（视觉终审仍应走 M4）。  
范围：本轮昵称首访、房间设置与选图、地图编辑器、预定地图情报与海洋、淘汰/终局旁观、整体流程与键盘/窄屏。

## 0. 复核基准与方法

- 本轮源码最后的改动时间为 **08:53:57**（`GameView.tsx`；此前 `PixiBoard.ts` 08:53:41、`rememberedIntel.ts` 08:53:06）。我在 09:06 用该工作区源码另建 Web 包到 `.review-tools/aggressive/webdist`（入口 `index-DDwYN4bb.js`，CSS 仍为 `index-DmcvQQ5R.css`），下面的“新构建复核”都针对这份包；没有改任何产品源码，也没有提交。
- 服务端：`apps/server/dist/index.js`（08:49:26 构建；服务端源码最后改动 08:29，早于该构建），用独立端口 **18124**、独立数据文件 `.review-tools/aggressive/data/maps.json`、`DISCONNECT_GRACE_MS=900` 运行。浏览器用 `playwright-core` + 本机 Chrome（headless，SwiftShader WebGL）；多客户端用 `ws`。`browser-verifier` 的截图没有用于本报告。
- 证据目录（均不入库）：
  - 截图：`E:\generals-web\.review-tools\aggressive\shots\`
  - 输出：`E:\generals-web\.review-tools\aggressive\*.out.txt`
  - 脚本：`.review-tools/aggressive/*.mjs`
- 关键实测：`ws-attacks.mjs`、`browser-name.mjs`、`browser-editor.mjs`、`browser-room.mjs`、`room16-ui.mjs`、`preset-intel.mjs`、`browser-spectator-lite.mjs`、`browser-winner.mjs`。它们在上述新构建上全部跑过；中途一次三个 WebGL 页面同时开的浏览器挂起，改用只含一个 WebGL 页面的 `browser-spectator-lite.mjs` 复验通过，故不把那次挂起归因给产品。

**计数：P0 = 4，P1 = 10，P2 = 4。**

## 1. P0 —— 阻断或错误数据

### P0-1 localStorage 不可用 / 写入失败时，首访昵称门直接变成死路

**现象与复现**

1. 新浏览器上下文里用 `addInitScript` 让 `Storage.prototype.getItem` 抛 `SecurityError`（等价于禁用站点数据/存储不可读），打开主页：`#root` 下 0 个子节点、`body.innerText` 为空，只抛 `Storage read blocked for test`；连昵称输入框都不会出现。  
   截图：`E:\generals-web\.review-tools\aggressive\shots\name-03-storage-read-blocked.png`
2. 让 `Storage.prototype.setItem` 对 `localStorage` 抛 `QuotaExceededError`（存储被禁用或配额满）：首访昵称卡正常出现，输入「阿明」点“进入大厅”后仍停留在昵称卡，**没有错误文字**，输入框失焦但没进入大厅，页面抛异常。  
   截图：`E:\generals-web\.review-tools\aggressive\shots\name-04-storage-write-blocked.png`

**代码位置**：`apps/web/src/store.ts:85-106` 在模块初始化时直接调用 `savedNickname(localStorage)` 两次；`store.ts:193-199` 的 `setNickname` 先 `localStorage.setItem` 再更新状态；`store.ts:136-137,160-162,328-329` 还对 `sessionStorage` 直接读写，没有保护。`NamePrompt.tsx:20-30` 的 `submit` 没有异常兜底。

**为什么是问题**：首次访问只能走这道门。只要存储抛异常，用户要么永远白屏、要么永远点不进大厅；这是产品入口完全不可用，不是边缘样式问题。现实触发包括“阻止所有 Cookie/站点数据”、隐私模式/配额满、部分嵌入式 WebView。

**最小修法**：统一封装 `readStorage/writeStorage`（try/catch，失败返回 null/false）；初始化为“读不到→没有已存昵称”，但不要因此阻断；`setNickname` 无论存储是否成功都更新内存状态并进入大厅，失败时用非模态 toast/状态提示“无法保存昵称，本次会话有效”。`sessionStorage` 读写同样包住。加两条 jsdom/浏览器测试覆盖读写抛异常。

**新构建复核**：两条均在最新包复现。脚本输出见 `browser-name.out.txt` 第 3、4 节。

### P0-2 房间允许 16 席，但玩家颜色只有 8 个：1/9…8/16 完全同色

**现象与复现**

1. 新建房间→房主把“最大玩家数”设到 16→另外 15 个真实 WebSocket 客户端加入，房间正常显示 16 张玩家卡。
2. 房间返回及页面计算样式的颜色为：`1=9=#1cc8e8`、`2=10=#6c4cff`、`3=11=#38d39f`、`4=12=#ff6b8b`、`5=13=#ffb84d`、`6=14=#4d8dff`、`7=15=#e45cff`、`8=16=#2dd4bf`。16 个头像只有 **8 种颜色**。
3. 截图：`E:\generals-web\.review-tools\aggressive\shots\room16-01-top.png`；证据输出：`room16-ui.out.txt`、`ws-attacks.out.txt` 的 `duplicate colors`。

**代码位置**：`apps/server/src/config.ts:5-14` 的 `PLAYER_COLORS` 只有 8 项；`apps/server/src/room.ts:471` 用 `(id - 1) % 8` 循环取色；新允许的 16 人是 `apps/web/src/components/roomSettings.ts:10-20` 与 `room.ts:200-205`。棋盘 `PixiBoard`、排行榜和头像都读这个 `player.color`。

**为什么是问题**：两个同色玩家一旦相邻或各自占地，领地填充色完全相同；排行榜颜色条也相同，单凭棋盘无法知道哪块青色属于 1 号还是 9 号。边界线虽会分开两个 owner，仍不能把颜色与玩家名对应起来，属于对局显示数据本身错误。

**最小修法**：补足 16 个彼此可辨的色值并加“前 16 个颜色唯一”的单测；同时验证色弱/相近色（特别是青蓝、蓝、青绿、紫）。若做不到 16 个稳定可辨的颜色，就把房间上限改回 8 并把文案/选项同步，不能继续暴露 16 席。

**新构建复核**：16 席真实加入+页面计算样式再次确认 16 个头像仅 8 种颜色。

### P0-3 4×4 / 高密度 / 16 人的合法房间设置能开局，但有人从一开始就没有王城

**现象与复现**

1. 房主在房间内设 `maxPlayers=16`，再设随机图 `width=4, height=4, mountainRatio=0.4, cityRatio=0.2`（全部是房间 UI 允许的值）；15 人加入后全员投票。
2. `gameStarted` 返回 16 名玩家、4×4 地图；等 tick 的 standings：只有 6 人各有 1 块领地，**10 人土地=0**（同一脚本上一次随机种子得到 11 人/5 人无地——取决于种子）。0 地玩家没有被标为 eliminated，房间仍是 playing。
3. 证据：`ws-attacks.out.txt` 第 A 节（本次 `players with zero land: [7..16]`）。

**代码位置**：`packages/game-core/src/map.ts:172-214` 先按密度随机铺山/城，再逐个玩家找空地放王城；找不到时第 209 行 `if (chosen < 0) continue;` **静默跳过玩家**，从未抛 `MapTooSmallError`。这个错误检查只存在于预设图分支 `map.ts:120-125`。`room.ts:626` 创建游戏后不检查“每个玩家是否都有王城”。4×4/40%+20%/16 人分别都被 `room.ts:200-245` 接受。

**为什么是问题**：这是“合法设置→错误对局”：无王城玩家拥有 0 兵 0 地、无法出兵也无法被正常淘汰，仍占在局名单里；如果极端情况生成 0 个王城，所有人一开始就无地且游戏可能永远不结束。用户没有提示，只会看到自己像旁观一样看别人的地，且排行 0/0。与“最多 16 人”的新功能直接冲突。

**最小修法**：随机图生成也必须在“放不下全部王城”时失败而不是 `continue`：可在生成山/城前先保证 / 放好王城，或生成后检查每个玩家是否都获地，缺一个就抛 `MapTooSmallError`。`Room.startGame` 同样应做“每个入局玩家有一块 Base”的断言；房间在设置变更时给出容量预检（警告或禁止），错误走 P0-4 的广播/回滚路径，且把种子和可用格数说清。

### P0-4 开局失败（如 MAP_TOO_SMALL）后票数被服务端清零但界面仍显示 3/3，全员卡在“正在启动对局…”

**现象与复现**

1. 3 人房间选择一张只有 2 个可站立王城格的 4×4 已发布地图（发布合法，≥2 可站立）。
2. 前两人投票→2/3；第 3 人点“投票开局”触发自动开局。第 3 人收到一次 `MAP_TOO_SMALL: 地图可站立格不足：需要 3 个王城，但只有 2 个可用格（2 个王城候选 + 0 个空地）` 的 toast；房主与另一人**完全没收到任何错误**。
3. 三个页面的房间 UI 都仍显示 **“3/3 已准备”“所有指挥官已准备，正在启动对局...”**、按钮“取消投票”、canStart 样式可用。4.5 秒后 toast 消失，画面不变。
4. 房主此时点“开始对局”，只得到一秒 toast “需要所有玩家投票后才能开始”，页面仍显示 3/3；没有恢复路径提示。  
   截图：`room-03-stale-room.png`（房主），`room-04-smallmap-error.png`（第 3 人/末票者，有唯一 toast），`room-05-vote-required.png`（房主再点开始）；均在 `E:\generals-web\.review-tools\aggressive\shots\`。输出：`browser-room.out.txt` 第 2 节、`ws-attacks.out.txt` 第 B 节。

**代码位置**：`apps/server/src/room.ts:592-645` 的 `startGame` 在 `createGame` **之前**就把所有 `player.voted=false`（612 行）；创建失败 catch 分支只清 game/phase/eliminated 并重新抛错，**没有恢复票、没有 `broadcastRoomState()`**。自动开局入口 `room.ts:542-552` 与 `550-551`，错误只沿 WebSocket 请求返回给发起者；客户端 `App.tsx:55-59` 的 toast 4.2 秒后自动清除。UI 的“已准备”来自最后一条旧的 `roomState`（`RoomView.tsx:426-431`）；“开始对局”按钮仍按旧 `canStart` 启用。

**为什么是问题**：这是 P0 级流程死锁。试图开启新局的人得到“地图太小”的可用信息，但其他参与者完全不知道；即使知道，页面也再也无法正常重新投票（服务端票已全为 0，而客户端以为还都是已投）。只有房主换地图/设置触发一次新 `roomState` 广播，或有人退出/重进，才可能脱困；玩家没有任何说明。

**最小修法**：把开局当原子事务——`createGame` 成功后再清票；或失败时恢复原票并 `broadcastRoomState()`。新增 `startFailed` / 直接向房间所有人广播带 code 的错误，让所有客户端都清掉“正在启动”并显示**持久、可操作**的内联错误（例如“此图只有 2 个可用王城，3 人无法开局。请减少玩家或更换地图；点此前往地图编辑器”）；在房间选择地图时预检并显示“需 N 个王城 / 可用 M 个”。客户端收到 `VOTE_REQUIRED/ MAP_TOO_SMALL` 时强制刷新房间状态，别只弹 toast。

## 2. P1 —— 明显摩擦 / 误导 / 可被误操作

### P1-1 旁观条的入场动画覆盖了 `translateX(-50%)`：不居中，1024/900/800 宽时“返回大厅”压住“战地通讯”

**现象与复现**：在新构建旁观页测不同视口（`browser-spectator-lite.out.txt` 的 HUD 节）：

- 1440×900：旁观条 rect 为 `left=720, right=1151`（宽度 431）——**左边缘卡在 50vw，中心在 935.5 而不是 720**；本该从约 504 开始。
- 1024×768：旁观条 `512..836`，`.dock-actions` `800..1008`；矩形重叠 1368 px，`.spectator-banner-leave`（返回大厅）与背景的“战地通讯”按钮重叠。
- 900×800：`450..774` 对 `676..884`，重叠 3724 px，同样由“返回大厅”压住“战地通讯”。
- 800×800：`400..603` 对 `576..784`，重叠 1026 px；截图 `spectator-lite-800.png` 可见两条底栏挤在一起。
- 390×844：不重叠，但旁观条左上=195 右=380，仍是右贴边而非居中。

**代码位置**：`apps/web/src/game/boardExtras.css:15-39` 先写 `transform: translateX(-50%)` 又挂 `animation: hud-enter-up ... both`；`styles.css:2457-2460` 的 keyframes 在 `to` 把 `transform` 设为 `translateY(0)`。动画的 transform 优先级覆盖了原声明，`fill-mode: both` 把最终 `translateY(0)` 留住。

**为什么是问题**：桌面上偏离设计位置；在常见 1024/900/800 窗口，旁观条的带交互“返回大厅”反而覆盖在有 `z-index:9 > game-hud:8` 的上层，点击“战地通讯”的左侧会被判成“返回大厅”而直接退出观战。这是真实误触退出，不只是不好看。

**最小修法**：不要让共用 `hud-enter-up` 改掉 `transform` 的 X：给旁观条单独 keyframes，同时写 `translate(-50%, 10px)` → `translate(-50%, 0)`；或把入场动画放内层 wrapper；或改成 `left:0; right:0; width:max-content; margin-inline:auto`，只动画 `translateY`。补一条 800–1024 视口“旁观条与 dock-actions / leaveButton 不重叠”的回归检查。

**新构建复核**：是；多个宽度与截图同上。`browser-spectator-lite.mjs` 会检查 `leaveOverlapsButton`，结果在 1024/900/800 都为 `['战地通讯']`。

### P1-2 房主改设置/选图会清空所有人的投票，但没有任何明确反馈

**现象与复现**：3 人房间，房主和客人各投一票→两页均显示 `2/3 已准备`、按钮“取消投票”。房主把最大玩家数 3→4（或改倍速/宽高/密度/选图）：两页立刻变回 `0/3 已准备`、按钮“投票开局”；**0 个 toast、0 个 `[aria-live]` 区域**，只有静态提示“所有在线玩家都投票后，对局才会开始。”。客人只感觉自己的准备凭空消失。证据：`browser-room.out.txt` 第 1 节；截图可对照 `room-01-desktop-preset.png`。

**代码位置**：`apps/server/src/room.ts:168-169,247-248,268` 对所有设置/地图变更无条件 `resetVotes()`，随后仅广播新的 roomState；协议无“为什么被重置”的字段。`RoomView.tsx:426-431` 的票数/提示不是 live region；`RoomView.tsx:235` 反而写“房主可调 · 修改即生效”。

**为什么是问题**：投票是承诺。被清票的人没有动作却看到自己的“已准备”消失，会以为丢包或误点；在 3 人以上房间可能导致“都点过了怎么还不开”。这是本轮新设立即生效 + 清票语义下最常发生的摩擦。

**最小修法**：在服务端 `RoomState` 增加 `lastChange`（`by`/`kind`/`seq`）或直接广播房间事件，前端弹一次非模态、可读屏的 `role=status`（如“房主修改了倍速，所有准备已重置，请重新投票”），并让投票区在至少 3–4 秒内显示这一行解释；房主徽标文案改为“修改即生效并清空投票”。给票数/提示加 `aria-live=polite`。

### P1-3 选中已发布地图后，随机宽高与山/城密度仍可操作、可改值，却不生效

**现象与复现**：房主选中 32×24 已发布地图后，`随机地图宽度`、`随机地图高度`、山密度、城密度四个控件仍是 enabled；把宽改成 60、山密度改成 20% 都成功写入并显示，但当前地图仍是 `… · 32×24`，下一次广播后这些值只是保存到随机设置。UI 唯一说明在尺寸下方：“宽高各 4–128，回车或失焦生效；选用已发布地图时以地图尺寸为准。” 密度下只写“山与城合计不超过 60%”，没有任何“仅随机图”说明。证据：`browser-room.out.txt` 的 `controls`/`currentMapAfterEdits`；截图 `room-01-desktop-preset.png`。

**代码位置**：`RoomView.tsx:293-371` 始终按 `isHost` 渲染这四项；`map.ts:49-100,149` 的 `createPresetMapState` 只使用 `blueprint` 的宽高和地形，完全忽略 `config.width/height/mountainRatio/cityRatio`；`room.ts:156-165` 仍把它们放进 `effectiveConfig()`，所以更新不报错，进一步强化“生效了”的错觉。

**为什么是问题**：房主按界面提示调完密度/宽度，得到的地图却没有按这些值变化，会认定地图生成器/地形有问题；这是设置项与效果直接矛盾，不是单纯“少个提示”。

**最小修法**：`mapId !== null` 时把随机图的 4 个控件隐藏或 disabled，并在同一组标题写“仅随机生成使用”；重置回随机图时再显示并保留此前值。至少密度区也要写明只对随机图生效，同时把“最大玩家数/倍速仍生效”与“仅随机图项不生效”清晰区分。服务端可忽略无效项，但不要让它看起来可调。

### P1-4 合法 32 字地图名在 390px 房页把整列撑到约 564px，卡片、速度按钮、文字被裁出屏

**现象与复现**：1440 房页选中 32 个“长”的合法地图名后，把视口调到 390×844：`document.documentElement.scrollWidth` 仍是 390（因为 overflow hidden 掩盖了溢出），但 `.config-current` 的 rect 是 `left=170,right=564`，`select` 宽 471；截图里右侧玩家卡、`0.75×`/`3×` 速度档和地图横幅都从 390 处被硬裁掉。截图：`E:\generals-web\.review-tools\aggressive\shots\room-02-mobile-longname.png`；数据：`browser-room.out.txt` 的 `room mobile 390 metrics`。地图名 32 字是协议上限（`mapEditor.ts` 的 `maxName=32`），并非脏数据。

**代码位置**：`RoomView.tsx:189-212` 的 `.config-heading` 里放整段名字，并在同区渲染带长 option 的 `<select class=setting-select>`；移动端 `styles.css:1439-1441` 把 `.room-grid` 设为 `1fr`（不是 `minmax(0,1fr)`），父级最小宽度被长文字/原生 select 撑开。`RoomView.tsx:191` 的 `.config-current` 没有可断行/省略约束。

**为什么是问题**：只改一个允许的名称，整页在手机宽度不可用；`overflow:hidden` 让用户甚至不能横向滚到被裁掉的地图名或速度按钮。属于合法数据触发布局崩溃。

**最小修法**：`.room-grid` 移动端用 `minmax(0,1fr)`；`.lobby-panel`/`.config-section`/`.config-heading`/`.map-select-row` 设 `min-width:0`；`.config-current` 用 `min-width:0; overflow-wrap:anywhere`（或 `text-overflow:ellipsis` 加完整 title）；给 select 限制 `width:100%; min-width:0` 并让选项截断而非撑宽。补 32 字名 + 390px 的截图测试。

### P1-5 编辑器退出/缩小尺寸/载入别图会无确认丢失已有手稿

**现象与复现**：

1. 打开编辑器，选“山”拖动画 16 格，统计为 `山16`；点左上“大厅”→重新点“地图编辑器”：本次无任何 dialog，重开后 `山0`，整张稿消失。
2. 重开后选山，在 32×24 的 `(8,6)` 点 1 格→`山1`；把尺寸改 8×8 点“应用”：没有确认，`山0`，被裁掉的 1 格直接丢。只有“清空”按钮有两段式保护（`clearArmed`），更常用的离开/缩小反而没有。  
   输出：`browser-editor.out.txt` 第 1 节（`dialogs ... 0`、`mountainsBefore:1, mountainsAfter:0`）。

**代码位置**：`MapEditorView.tsx:369-370` 的“大厅”直接 `onClick={onBack}`；`MapEditorView.tsx:284-303` 的 `handleApplySize` 直接 `resizeDraft`；`MapEditorView.tsx:346-354` 载入别图同样直接切换；手稿仅存在组件 state，`App.tsx:45,69-70` 的 `editorOpen=false` 使组件卸载。

**为什么是问题**：创作工具最不能接受静默丢稿。用户花时间画到 100×100 或 128×128，误点“大厅”或把宽高输错一个数就全没；没有撤销、没有自动保存、没有离开前确认。相比“清空”已有二次确认，这种保护分布会让人误以为编辑器已防误操作。

**最小修法**：维护 dirty 状态；在“大厅/载入/缩小/刷新/关闭页面”前做一次明确确认（“当前草稿未发布/未保存，仍要离开吗？”）；缩小时若会裁掉非空地形，提示“将丢弃 N 个非空格”。能加“撤销”更好，至少把草稿暂存到 sessionStorage/memory，让返回编辑器能恢复；载入别图先确认覆盖。

### P1-6 发布后的“成功”与当前草稿脱节：旧回执常驻、再点即重复发布、32 字名副本没有“副本”后缀

**现象与复现**：

1. 画 14 格山→点“发布地图”→成功条报 `山14`。继续画到 `山35`，成功条仍原样显示 `山14 · 空地754`，没有“已修改/未发布”的提示；截图 `editor-02-stale-success.png`。
2. 此时不改名再点一次“发布地图”：列表新增第二条完全同名地图（本轮重复跑后同一 32 字名有多条）；房间的 `<select>` 也只显示名字和尺寸，无法区分，选错版本只能靠猜。
3. 发布/载入 32 字名地图后，名字输入仍为原 32 字、**不以“副本”结尾**（`“${name} 副本”.slice(0,32).trim()` 把追加的副本后缀全部截掉），所以“载入副本后改名再发”会再次得到同名重复项，信息架构上无法区分原件与副本。

证据：`browser-editor.out.txt` 第 2 节；截图 `editor-02-stale-success.png`。

**代码位置**：`MapEditorView.tsx:132-148` 成功后把回执文本固定在 `feedback`；之后绘制不触达它。`:325-344` 发布前只清反馈，无“自上次发布后改动”标记；`:163` 用 `mapDetail.name + " 副本"` 后 `.slice(0,32)`。服务端 `mapStore` 允许同名（没有唯一性约束），`MapSummary` 不含候选数/版本说明。

**为什么是问题**：“已发布”绿色成功条在编辑后仍在，等于对当前画布给出错误确认；重复点击又会产生无法分辨的同名版本，让发布与房间选图都变成盲选。

**最小修法**：在 `feedback` 外维护 `dirtySincePublish`，任何绘制/尺寸/名字变化后把绿色条转为“已修改，尚未发布”，按钮文案/确认也要相应区分“发布新副本”与覆盖更新；明确版本策略：同名禁止、自动生成“（副本 2）”、或真正支持 `updateMap`。追加后缀时先截原名到 `32 - suffix.length`，并显示短 id 或更新时间让用户能辨认。若允许覆盖则需确认与撤销。

### P1-7 128×128 的手机编辑：在画布里滑动只画不滚，只有 6px 舞台内边距能滚动

**现象与复现**：390×844、DPR2、`hasTouch`，编辑器设 128×128→画布 CSS 1024×1024（8px/格），`.editor-stage` 内部视口 326×471、`scrollWidth/Height=1036`、padding 四边均 6px。用 CDP 真实触摸：

- 从画布内中部向下滑 10 步：山数 `0→16`，`scrollTop` 仍 0、`scrollLeft` 0——**手势被吃成绘画，不滚动**。
- 只有从舞台最左 2px 的 padding 缝隙起手滑，才滚动 `scrollTop 0→147`、山数不变。

截图：`editor-03-mobile-128-top.png`（128×128 初始只看到左上）、`editor-04-mobile-128-after.png`；输出：`browser-editor.out.txt` 第 3 节。

**代码位置**：`MapEditorView.tsx:480-511`、`styles.css:3029-3047`（`.editor-canvas { touch-action:none; cursor:crosshair }` 且 `pointerdown/move` 全部落笔）；`.editor-stage` 的 6px padding 是唯一可在触摸时交给浏览器滚动的区域。桌面鼠标滚轮可用，所以这个问题在手机/平板上暴露。

**为什么是问题**：128×128 是编辑器的最大卖点之一；在手机上，用户实际只能摸到左上约 `(326/8)×(471/8)≈40×58` 格的范围，想画右下角必须把手指精准落在 6px 边条反复拖。画与滚没有互斥模式，触屏上等于半张图不可达。这也直接影响“1 分钟内完成一张可用小图”的移动端达成。

**最小修法**：给编辑器明确的“绘制/平移”模式切换（或双指平移/缩放），并在 `.editor-stage` 提供加大滚动条/方向键/小地图导航；如果保留单指绘制，就必须有一个始终可见的“移动画布”按钮而不是依赖 6px 边条。补触摸手势回归测试（画布内滑动不能既绘画又滚动，反之亦然）。

### P1-8 画笔规则几乎只存在于 hover `title`；海洋“无收入”“王城随机补位”不说明，键盘不能编辑

**现象与复现**：编辑器可见说明书只有“左键或拖动连续落笔 · 右键擦除 · “空地”画笔也可擦除，尺寸调整保留左上重叠区域。”；可见文本检索 `收入 / 不可占领 / 补位 / 不足` 全部为 false。规则只在每个 `.brush-button` 的 `title` 里：海洋是“自定义水域：不可通行、不可占领”（连“无收入”都没有），王城是“候选王城，开局按人数选取”（不说候选不足会从空地随机补、其余候选变空地）。触屏没有 hover title；`<canvas>` 无 `tabIndex`，只有 pointer 事件，没有键盘落点或单元格输入替代。截图：`editor-01-desktop-fresh.png`、`editor-03-mobile-128-top.png`；输出 `browser-editor.out.txt` 的 `brush labels/titles`、`visible rule text checks`。

**代码位置**：`apps/web/src/editor/mapEditor.ts:45-51` 的规则文案；`MapEditorView.tsx:437-455` 仅 `title={entry.hint}`、`:480-511` canvas 的 pointer-only 处理与 `aria-label`（无 role/键盘）；`:533` 的可见 hint。海洋规则在 `packages/game-core/src/map.ts:28-30` 与 `game.ts:39-51`，王城随机补位在 `map.ts:118-135`。

**为什么是问题**：海洋是非官方扩展，且它“不可占领、无收入”与一般“水能通行”的直觉相冲突；编辑器不说，玩家进游戏只能试错。王城候选的随机补位也直接影响“我选了几个王城为什么开局位置不在那”，预期不透明。对触屏和键盘用户，这些规则完全不可发现，键盘用户甚至不能作图。

**最小修法**：在画笔组下方放一行随选中画笔变化的可见规则文本（选中海洋：“自定义水域：不可通行、不可占领、无收入”；选中王城：“候选王城；不足时从空地随机补位，多余候选会变回空地”）；保留 title 作为补充。为 canvas 增加键盘操作路径（方向键移动画笔、空格/回车落笔）或至少可聚焦的帮助说明，声明键盘限制。房间选图时也显示“可用王城数 / 需要人数”。

### P1-9 观战时触屏/小屏没有任何缩放手段，且 ≤880px 连操作提示都被隐藏

**现象与复现**：旁观页在 1024×768 时 `.spectator-banner-hint` 的 `display` 仍为 block，但到 800×800、390×844 变为 `none`；`.control-strip` 在观战时始终 `display:none`；页面 DOM 中具有“放大/缩小/zoom”语义的按钮始终 **0 个**（仅有“战地通讯”“返回大厅”×2）。实测交互只测到 `wheel` 事件和 `+/-` 键盘监听，没有触屏缩放入口；Pixi 画布 `touch-action:none` 且没有双指手势处理。输出：`browser-spectator-lite.out.txt` HUD 各节。

**代码位置**：`boardExtras.css:185-189` 在 `max-width:880px` 隐藏 `.spectator-banner-hint`；`boardExtras.css:11-13` 无条件隐藏 `.control-strip`；`styles.css:2565-2567` 在 `max-width:1080px` 隐藏 `.control-strip`；`GameView.tsx:360-368` 只有 `+/-` 键盘缩放；`PixiBoard.ts` 只有 `wheel` 事件与 `pointerdown/up`（`PixiBoard.ts:598,673-676`），无 pinch。

**为什么是问题**：本轮宣称“点击或方向键巡视焦点 · C 回焦点 · 滚轮缩放”，但在手机和平板（没有滚轮、虚拟键盘通常不提供 +/-；提示又被隐藏），旁观者只能看默认缩放范围。50×50 地图默认缩放下手机只能看到一小块，无法俯瞰全图，恰好破坏“全图旁观”的价值；普通玩家在手机上也无法缩放。

**最小修法**：加常驻的 `＋/－` 屏幕按钮（带 aria-label 和 ≥44px 触控区），并在 canvas 上实现双指 pinch；在 `max-width:880px` 不要把全部 hint 删掉，改成保留一条短的“点选巡视 · 双指缩放”或图标提示。桌面宽度的“C 回焦点”和滚轮提示已实测可读，这一项是小屏专属缺陷。

### P1-10 对局结果卡没有接管焦点：`aria-modal` 弹窗打开后第一次 Tab 落在背景“战地通讯”

**现象与复现**：胜利结果卡出现时（`browser-winner.out.txt`）或所有指挥官断线后的结果卡出现时（`browser-spectator-lite.out.txt`），`document.activeElement` 均为 `BODY`；按一次 Tab 后落到 `BUTTON.game-action.chat-toggle`（文字“战地通讯”），**它在遮罩后面**，不是弹窗里的“继续旁观/返回大厅”。背景的“离开”等按钮同样在顺序中；`aria-modal=true` 但无 `inert`、无焦点陷阱。

**代码位置**：`apps/web/src/components/GameOverModal.tsx:41-46` 只设 `role="dialog" aria-modal="true"`，没有 `autoFocus`/ref focus；`GameView.tsx:590-598` 弹出时没有焦点管理；`GameOverModal.tsx:42-47` 遮罩后背景仍在同一 DOM。

**为什么是问题**：键盘/读屏用户打开结果卡后，Tab 会在遮罩后可交互的 HUD 里走，容易误触离开或聊天，且要更多次 Tab 才能找到主要的“继续旁观”。`aria-modal` 在这种实现下对辅助技术做出了不真实的承诺。

**最小修法**：打开时自动聚焦“继续旁观”（或 dialog 容器），Tab/Shift+Tab 在卡内循环，背景容器设 `inert`（或 `aria-hidden` + 焦点禁用）；关闭后把焦点还给打开前元素。结果卡出现时继续用 `showResultCardRef` 屏蔽棋盘快捷键的做法是对的，保留。

## 3. P2 —— 打磨 / 次级设计风险

### P2-1 16 人房首屏只见玩家墙，房间设置与投票在 y=1242 以下

**现象与复现**：1440×900、16 人房间：`.players-grid` 顶 262 底 702（440 高、3 列）；`.room-config` 顶 **718**（首屏只露出顶部），`.vote-panel` 顶 **1242**（首屏 900 以下 342px）；页面高 1506。截图：`room16-01-top.png`（首屏）、`room16-02-vote-panel.png`（滚下去才看到投票）；输出 `room16-ui.out.txt`。

**为何是问题**：新加的设置与开局按钮被玩家墙挤到首屏之外，房主要开局或改设置都要滚过 16 张卡；移动端更长。这是“按钮层级”而非阻断。

**最小修法**：把“开始/投票”做成房间头部或底部 sticky 操作条；玩家卡片可折叠/显示成紧凑名册（超 8 人默认折叠）；至少让投票进度和主按钮在首屏可见。

### P2-2 3× 倍速回算基础回合为 201ms，而不是服务器的 200ms，导致整排倍速文案偏移

**现象与复现**：`tickMsForSpeed(200,3)=67`；`baseTickMsFor(67,3)=201`；于是选 3× 后 `speedChoices(201)` 显示 `1×=201 ms/回合`、0.25×=804、0.5×=402…，说明文字也写“相对本服基础 201 ms/回合”。用 `pnpm exec tsx -e "...baseTickMsFor..."` 直接复核得到 `{"tick":67,"base":201,"labels":["0.25×=804 ms/回合",…,"1×=201 ms/回合",…]}`。 

**代码位置**：`apps/web/src/components/roomSettings.ts:50-54` 用 `tickMs * speed` 反推 base；`RoomView.tsx:76-77,267-269` 用它渲染说明和档位；`room.ts:152-153` 正向取整丢失信息。`roomSettings.test.ts` 甚至把 `67` 作为期望值写进测试，但未测反推。

**为何是问题**：本轮的明确目标是诚实说明“1× 不是官方 1×，而是相对本服基础”；结果用户选到 3× 时，界面自己把基础说成 201ms，且所有档位读数与真实 200ms 基准错 1–4ms。是数据准确性问题，属 P2。

**最小修法**：由服务端 `RoomState` 显式携带 `baseTickMs`（配置不会因房变而变，成本最低）；或客户端维护已知基准候选并选取与 `tickMs` 一致且最接近的值，不要从已舍入值反推。加 `baseTickMsFor` 的往返测试（200/3×→67→200）。

### P2-3 记忆城的“静态初始兵力”用数字显示但无“初始”语义标记，可能被当作当前兵力

**现象与依据**：新构建里预设图开局快照中，A/B 双方均看到远处城 `777`：`terrain=4, army=777, owner=0, visible=0`；另一端 `123` 同。截图 `preset-01-start.png` 中 777/123 显示为较暗的灰蓝数字，确实与当前可见的白色兵力区分（这点成立）；但没有任何文字/图标说明这是“初始记忆值”。如果该城后来被占领、增兵，而玩家离开视野，`computeView` 会按 `intelArmy` 回填初始 777——数字仍会出现但已不代表当前城防。与此同时，王城候选隐藏验证通过：两方快照中 `visible=0 && terrain==Base` 为 0、`visible=0 && owner>0` 为 0，所有未见候选都显示为 Empty，Ocean 记忆为 5/owner0/可见0；没有从 `gameStarted` 或帧里发现 `presetIntel`/候选泄漏。

**代码位置**：`packages/game-core/src/fog.ts:58-65` 的静默回填；`apps/web/src/game/rememberedIntel.ts:27-32` 的分类规则；`PixiBoard.ts` 的新 `intel` 数字样式；`MapEditorView`/游戏内都没有“初始/记忆”文字图例。

**为何是问题**：设计口径是“静态情报不泄当前兵力”，技术上没泄；但 UX 上“一个看起来像当前守军的数字”会诱导玩家按 777 估算当前战力。这是信息语义风险，不是数据泄漏；应降低误读。

**最小修法**：在城图标/提示（或首次进入带说明的图例）标出“初始 777 · 非当前守军”；如玩家曾见过该城归属变化，离开视野后只保留“旧情报”标记或不再显示过时数值。首选在城内 hover/focus 的 `aria-label` 和可见 legend 同步说明。

### P2-4 宽限期有玩家短暂断线时，提示会说“至少邀请一名好友”，而卡片明明在“重连中…”

**现象/依据（源码推导，未单独跑浏览器复测）**：2 人等待房，其中一人网络断开的宽限期间，`disconnect()` 保留玩家并置 `connected=false`（30s 默认宽限）；`room.state()` 的 `total=connected.length` 因此为 1；`RoomView.tsx:426-431` 的 `room.votes.total < 2` 分支渲染“至少邀请一名好友，才能开始对局。”，而玩家卡（`RoomView.tsx:176-177`）同时显示“重连中...”。`room.ts:1064-1075` 先广播这个状态，宽限计时器之后才移除。 

**为何是问题**：用户会以为房间只有自己/客人离开，而不会知道对方还在宽限重连；容易误操作退出或改设置。属于文案误导，但只持续宽限期，故 P2。

**最小修法**：提示分支先判断 `room.players.length > connectedPlayers.length`，显示“等待 X 名玩家重连…”；如果服务端能提供宽限截止时间，可显示秒数。只有房间确实总人数 <2 时才说“至少邀请一名好友”。

## 4. 已复核通过 / 未发现问题的关键路径

- **正常首访昵称**：首次焦点在 `#name-prompt-input`；空提交/全空格提交均显示“先输入一个昵称，才能进入大厅”，保持焦点且 `aria-invalid=true`；输入 `  阿明  `→保存 `阿明`→顶栏 `阿明`；刷新不再弹。23 个 a + emoji 的 25 UTF-16 粘贴被浏览器截为 23 个 a，没有留下半截代理项。
- **房间主/客层级**：房主有控件、非房主只有“仅房主可调”只读摘要；实测 `控件数 host=1, guest=0`。房主设置 `maxPlayers` 16 等后确实广播给所有人。
- **编辑器主路径可用**：32×24 默认图拖画 16 格山成功；仅填名字后发布成功并出现带统计的成功条，操作到回执约 0.17–0.25s，0→可用图在 1 分钟内没有问题；本地校验/错误反馈（role=alert）代码在位。
- **预定地图与王城隐私**：见 P2-3 的实测数据，候选位、未见表地形与 owner 未泄漏；`gameStarted` 帧无 `presetIntel` 字段；城初始兵力只在 `visible=0, owner=0` 的记忆 City 上回填；海面记忆为 5、owner=0。`Top5`/泛光只基于可见 owner 领地。海洋被 `movement.planMove` 与 `isCursorMove` 当作已知阻挡（源码+单测），实际状态中未出现占用/收入。
- **淘汰→旁观**：真实对局（3 人中第 3 人断线超过宽限）重连后，`data-spectating=true`，无结果卡，条为“已阵亡 · 旁观中”，dock 为“范围 全图 / 只移动焦点，不出兵”，`.control-strip` 隐藏；`snapshot.visible` 2500/2500 全 1；点击画布+方向键只改变焦点 25,25→26,26；客户端发送队列中无 `move`/`cancelMoves`。
- **胜者结算→继续旁观**：2 人局对手断线后房主结果卡标题“胜利”、胜者名“胜者甲”、理由“最后存活的指挥官”；点“继续旁观”卡消失，条变“对局结束 · 旁观中”；从旁观条点“返回大厅”回到 lobby 且 `sessionStorage` 的房间 id 被清除。全断线结局同样显示“对局结束/所有指挥官均已断线”，可继续旁观。
- **旁观 HUD 扫描**：1440/1024/900/800/390 宽度下除 P1-9 所述提示隐藏与 P1-1 所述旁观条/动作区重叠外，未观察到旁观条与玩家 dock、排行榜重叠；tick 重绘/全图 2500 格在本次无页面错误。390/844 及 800 截图分别见 `spectator-lite-390.png`、`spectator-lite-800.png`。
- **首访截图证据**：`name-01-fresh.png`、`name-02-empty-error.png`；编辑初始：`editor-01-desktop-fresh.png`；预设图：`preset-01-start.png`；16 人房：`room16-01-top.png`/`room16-02-vote-panel.png`。

## 5. 未测 / 仅源码或纯函数复核（不冒充已验证）

- **输入法组合（IME）**：未在真实中文输入法下按组合过程/回车验证；源码只依赖 React `onChange` + form `onSubmit`，未发现确定缺陷，故不计入 P0/P1。
- **编辑器右键擦除、触笔/手写笔、高 DPI 清晰度**：未单独跑真机；读过 `onContextMenu` 和 DPR≤2 的设置，`editor-03-mobile-128-top.png`（DPR2）未见布局问题；这不算完整像素/笔迹验收。
- **129 等越界输入的 UI 体验**：只读校验函数 `parseRoomDimensionInput`/`parseCityArmyInput`；未用浏览器逐一输入 129、0、NaN、`1e3`；未据此下结论。
- **128 地图编辑器桌面端的滚轮滚动与右下角落笔精度**：没有逐格最远角验证；手机触摸冲突已实测（P1-7）。
- **Top5/泛光/海洋的像素级隐藏泄漏**：只做了状态/DOM/网络载荷层面的核查和一张预设图截图（`preset-01-start.png`），未做全缩放级别的 M4 视觉终审；海洋“无收入”只有源码/规则依据，没有在 UI 中实际试打。
- **多人 16 色在真实有领地棋盘上的可读性**：颜色重复已由房间数据确证；没有跑长局对局统计同色接壤时的具体误读率。
- **断线宽限提示**：P2-4 仅源码推导，尚未真机复测；其余问题均经过新构建真实浏览器或 WebSocket 实测。

## 6. 如果只改 5 件事

1. **先修开局事务（P0-3 + P0-4）**：随机图也必须保证/验证每个玩家有王城，失败时走 `MapTooSmallError`；失败回滚票数、向全房广播、客户端持久显示可操作错误。  
2. **给所有 localStorage/sessionStorage 访问加 try/catch 与内存兜底（P0-1）**：读失败也能进首访页，写失败仍能进入大厅并告知本次会话有效。  
3. **补足 16 个可辨玩家色（P0-2）**；做不到就立即把房上限改回 8，别让 16 席“看起来支持”。  
4. **修旁观条动画覆盖 `translateX`（P1-1）**：不然 800–1024 窗口的“返回大厅”会压在“战地通讯”上，点错直接退出。  
5. **给编辑器止血（P1-5 + P1-7）**：离开/缩小/载入前确认（或撤销/暂存），并给触屏提供真正的画布平移方式；当前在手机上 128×128 等于画不到右下角。  

其余 P1（静默清票、随机专属控件、长名手机溢出、发布版本语义、规则提示与键盘、移动端缩放、结果卡焦点）建议在下一轮修复后请我用同一批脚本复验。
