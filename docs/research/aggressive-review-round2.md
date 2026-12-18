# 激进对抗性交互 / 流程评审 · Round 2 修复复核

日期：2026-12-18 09:39–09:49（Asia/Shanghai）  
复核对象：lead 提供的重建生产包 `apps/web/dist`（JS `index-B3pTrjs5.js`、CSS `index-qwLE0FxD.css`，09:39）与 `apps/server/dist/index.js`（09:39）。  
环境：生产 `apps/web/dist` 由独立服务 `127.0.0.1:18124` 提供，独立数据文件 `.review-tools/aggressive2/data/maps.json`；不复用、不清理 `.review-tools/verify`。证据留在 `.review-tools/aggressive2/`，测试结束只停止自己的 server。

**结论：P0 4/4 PASS；P1 9/10 PASS、1 项部分（P1-6 保留一个同名重复发布残留）；P2 4/4 PASS。没有本轮新确认的 FAIL。**

PASS 表示该条 round1 问题的主要表现在新构建上已不再出现；每项均注明是浏览器、协议/WS、纯源码还是只读他人截图。未做的细节在“边界/未测”明确标出。

| 编号 | round1 问题摘要 | 结论 | 本轮关键证据 |
|---|---|---|---|
| P0-1 | localStorage 异常白屏/卡门 | **PASS** | 读写抛异常均正常进大厅 |
| P0-2 | 16 席仅 8 色 | **PASS** | 16 人 16 色；UI 16 个头像色 |
| P0-3 | 随机 4×4+16 人开局有人无城 | **PASS** | 16 人全房收到 `MAP_TOO_SMALL`，无人开局，票清零 |
| P0-4 | 开局失败票态不同步、仅末票者知道 | **PASS**（协议层；页面 toast 未另跑） | 3 个客户端全收到错误；所有人 `0/3 waiting` |
| P1-1 | 旁观条动画吞 translateX、压 HUD | **PASS** | 1440..390 全部几何居中，0 重叠 |
| P1-2 | 清票无反馈/无 aria-live | **PASS** | `.room-notice[role=status][aria-live]` + h3/hint live |
| P1-3 | 预设图随机参数仍 enabled | **PASS** | 四控件 disabled，出现仅随机图提示 |
| P1-4 | 32 字名在 390px 撑破房页 | **PASS** | 390 下 current 51..339，页面无横溢 |
| P1-5 | 编辑器退出/缩小/载入丢稿无确认 | **PASS**（缩小确认仅源码） | 退出/覆盖载入均 confirm，取消仍留稿 |
| P1-6 | 旧成功条、重复发布、副本名被截 | **部分** | 旧成功条/副本名已修；同名重复发布仍可发生 |
| P1-7 | 128 手机画布无法平移 | **PASS** | 移动画布模式滑动 scrollTop 0→200；绘制不滚 |
| P1-8 | 规则藏 title、无键盘编辑 | **PASS** | 选中画笔可见规则；canvas 键盘落笔成功 |
| P1-9 | 移动端旁观无缩放/提示隐藏 | **PASS**（未测双指） | 各宽度出现缩小/放大地图按钮，390 截图可见 |
| P1-10 | 结果卡焦点落背景 | **PASS** | 打开即聚焦“继续旁观”，Tab/Shift+Tab 自循环 |
| P2-1 | 16 人首屏只见玩家墙 | **PASS** | 投票面板移首屏 304–515，设置 669–907 |
| P2-2 | 3× 反推基础 201ms | **PASS** | baseTickMs=200；800/400/267/200… 全部正确 |
| P2-3 | 记忆城初始兵力无“初”语义/图例 | **PASS**（源码+只读 verify 截图） | `初73` 灰亮数字 + `初=开局城初始兵力` 图例 |
| P2-4 | 宽限期错误说“至少邀请一名好友” | **PASS** | 客人断线宽限时 hint：`等待 1 名玩家重新连接…` |

证据文件：`E:\generals-web\.review-tools\aggressive2\r2-ui.out.json`、`r2-ws.out.json`、`r2-editor.out.json`；截图目录 `E:\generals-web\.review-tools\aggressive2\shots\`；脚本 `r2-ui.mjs`、`r2-ws.mjs`、`r2-editor.mjs`、`helpers.mjs`。

## P0 复核

### P0-1 PASS — 存储异常不再阻断首访

- **复现**：在独立浏览器上下文由 `addInitScript` 把 `Storage.prototype.getItem` 改为抛 `SecurityError`，打开 `http://127.0.0.1:18124`：`#root` 子节点 1、昵称输入 `#name-prompt-input` 存在，body 正常显示“先报上名号…进入大厅”，0 个 pageerror。截图 `r2-storage-read.png`。
- 另一上下文把 `Storage.prototype.setItem` 改为抛 `QuotaExceededError`：填写昵称点“进入大厅”后 `prompt=0`、`#room-name` 存在；同时出现可见提示“**昵称无法保存在本设备，本次会话有效**”。截图 `r2-storage-write.png`。
- **判定**：读、写两种失败都能进门且写入失败有解释；round1 P0-1 已修。`r2-ui.out.json` 的 `p0_1_read`、`p0_1_write`。

### P0-2 PASS — 16 人 16 色

- `r2-ws.mjs`：房主设 `maxPlayers=16`，15 个真实 WS 客户端加入；`room.players` 16 人，`new Set(colors).size = 16`，无 error。色值：`#1cc8e8 #6c4cff #38d39f #ff6b8b #ffb84d #4d8dff #e45cff #2dd4bf #ff4d4f #bae637 #ffd23f #ff7ad9 #7fd1ff #b197fc #c49a6c #f2f4f7`。
- 浏览器 16 人房（首屏量测同次）：16 个 `.player-avatar` 的 computed background 有 **16** 种唯一值。截图 `r2-room16-top.png`。
- **判定**：round1 的 1/9…8/16 同色不再存在。本轮不复测长局中相邻同色可读性（现在已不重复）。

### P0-3 PASS — 4×4/16 人随机图不再带病开局

- `r2-ws.mjs` 中房主设置 `maxPlayers=16,width=4,height=4,mountainRatio=.4,cityRatio=.2` 仍被服务端接受；16 人全部加入并全部 `voteStart`。
- 结果：`startedCount=0`（没有任何 snapshot/gameStarted），**16 个客户端全部收到** `MAP_TOO_SMALL: 地图空位不足：需要 16 个王城，只有 7 个可用空位`；最后 `phase=waiting`、`votes.voted=0,total=16`，0 人有地（因为没开局）。
- **判定**：不会再出现“开局 16 人、10 人 0 地仍 playing”的错误数据；失败变成全房可见的拒绝。设置本身未在变更时预检（仍可保存 4×4+16），但不带病开局，属可接受的修复层次。证据 `r2-ws.out.json → randomSmall`。

### P0-4 PASS（协议层） — 预设图不足，全房广播 + 票态回滚

- 发布 4×4、`2 Base + 14 Mountain` 的地图 `Round2 两王城4x4`（`M6B84EK`），3 人房选图并依次投票。
- 结果：`startedCount=0`；**甲/乙/丙三客户端全部收到** `MAP_TOO_SMALL: 地图可站立格不足：需要 3 个王城，但只有 2 个可用格（2 个王城候选 + 0 个空地）`；三方最后 `roomState` 均为 `phase=waiting, votes=0/3, canStart=false`。房主在 error 后再点 `startGame` 得到 `VOTE_REQUIRED`（没有旧票误报 canStart）。证据 `r2-ws.out.json → presetTooSmall`。
- **边界**：本轮验证到协议层全房广播与回滚；没有另开 3 个 Playwright 页面逐一抓 toast。round1 中唯一错误 toast 的根因（只发 call 方）已消失，客户端错误窗口仍会把全房错误显示为 toast。

## P1 复核

### P1-1 PASS — 旁观条布局居中，不再压 dock-actions

在胜者终局后实际进入“对局结束 · 旁观中”，视口扫描（`r2-ui.out.json → p1_1_p1_9_spectator`）：

| 视口 | banner 左右 | 视口中心 | 与 `.dock-actions` 重叠 / “返回大厅”压按钮 |
|---|---|---|---|
| 1440×900 | 498..942（中心 720） | 720 | 0 / 无 |
| 1024×768 | 344..680（中心 512） | 512 | 0 / 无 |
| 900×800 | 342..558（中心 450） | 450 | 0 / 无 |
| 800×800 | 296..504（中心 400） | 400 | 0 / 无 |
| 390×844 | 99..291（中心 195） | 195 | 0 / 无 |

console 确认用 `.spectator-banner-slot` flex lane 做居中，动画不再碰水平 transform。`390` 截图 `r2-spectator-390.png` 可见居中的“对局结束 · 旁观中”和独立右下 zoom/dock；`800` 截图 `r2-spectator-800.png`。round1 P1-1 已修。

### P1-2 PASS — 清票有可见说明 + aria-live

浏览器 2 人房：房主投票后 1/2，把最大人数 8→9：h3 回 `0/2 已准备`。页面显示可见 `.room-notice`：

> 你更新了房间设置/地图，所有准备已重置，请重新投票。

属性实测：`.room-notice.visible role=status aria-live=polite`；`.vote-header h3 aria-live=polite`；`.vote-hint aria-live=polite`；设置徽标改“修改即生效（会清空所有人准备）”。截图 `r2-room-vote-notice.png`。输出 `p1_2_voteNotice`。round1 P1-2 已修（4 秒后 notice 收起是明确的临时提示，不再静默）。

### P1-3 PASS — 预设地图时随机专属参数禁用并说明

选中 32×24 已发布地图后实测：`input[aria-label="随机地图宽度"]`、`随机地图高度`、`#room-mountain-ratio`、`#room-city-ratio` 的 `disabled` 全为 `true`；出现 `.settings-preset-note`：“已选预定地图：宽高与密度由地图决定，随机参数在切回随机生成后生效。” current 仍 `长… · 32×24`。输出 `p1_3_presetLock`。round1 P1-3 已修（最终 `room-ui` 截图未单拍预设锁定态，数据来自页面 DOM）。

### P1-4 PASS — 32 字地图名不再撑破 390px 房页

同一房仍是 32 个“长”的合法地图名；选该图后设视口 390×844：

- `innerWidth=390`，`document.documentElement.scrollWidth=390`，无横向滚动。
- `.config-current` 矩形 `left=51,right=339,width=288`，**右缘在视口内**；`height=30`（长名折行而不是撑宽）。地图 select `51..297`、`.players-grid` `37..353`、`.settings-grid` `51..339`（宽 288），都在 390 内。
- 截图 `r2-room-longname-390.png`；数据 `p1_4_longMobile`。round1 中 right=564 的整列裁切不再出现。

### P1-5 PASS（缩小确认仅源码核对） — 退出与载入前有确认

- 桌面编辑器在山画笔拖画后，统计 `空地762 山6`；点“大厅”触发原生 confirm：“当前草稿有未发布的修改，返回大厅后将丢失。仍要返回大厅吗？”。点取消后仍停留编辑器（`.editor-canvas` 仍 1 张）。数据 `r2-editor.out.json → p1_5_dirtyLeave`。
- 在脏稿状态点已发布地图“载入”，触发 confirm：“当前草稿有未发布的修改，载入《长…》会覆盖它。仍要载入吗？”；接受后才换图（`p1_6_copy.loadDialog`）。
- “缩小尺寸且会裁掉空格时 confirm”由 `MapEditorView.tsx:473-478` 源码确认，本轮没有单独点一次缩尺寸按钮；按“主路径实测、余项源码”标 PASS。

### P1-6 部分 — 成功条/副本名已修；同名重复发布未修

**已修（PASS 部分）**

1. **旧成功条**：第一次发布后绿色条 `已发布《Round2过期条复核》 · 32×24 · 城 0 · 王城 0 · 山 6 · 海洋 0 · 空地 762`（画布当时山 6）。再画到 `山 12` 后 `.editor-feedback.success` 数变 **0**，改为 `.editor-feedback.pending`：“有未发布修改 · 当前草稿已不同于已发布版本（上次发布：《Round2过期条复核》）。重新发布后更新。”发布按钮恢复可点。截图 `r2-editor-after-edit.png`；输出 `p1_6_publish`。
2. **副本名**：点 32 字长名字图的“载入”后，名称输入框变成 `长长…长长 副本`（实测 endsWith('副本')=true、不再等于原 32 字原名、≤32 字节/字上限）；截图与 `p1_6_copy`。原 `.slice(0,32)` 吃掉后缀的问题不再出现。

**残留 FAIL/部分**

- 改名后重新发布同一名称仍不会更新原地图，而是**新建同名条目**。本轮重复调用发布接口/重跑发布同一名称后，`GET /api/maps` 里 `Round2 空白128` 有 **3 条**、`Round2过期条复核` 有 **3 条**（含各轮测试重复，但 API 未拒绝或去重；编辑器载入列表的 `getByTitle('载入《Round2 空白128》到画布')` 实测解析到 2+ 个同名按钮）；同时 pending 条却对用户承诺“重新发布后更新”，实际点发布会新增一份同名地图。服务器 `publishMap` 仍无同名更新语义/唯一约束。
- **最小修法**：二选一并让文案一致——① 同名发布改成真正的 updateMap（写现有 id，版本号更新）；或 ② 发布前检查同名，弹“同名地图已存在：另存为副本 / 取消”，并禁止“更新”措辞；至少把“重新发布后更新”改成真实行为提示（当前是另存一份）。此残留不影响“旧成功条/副本名”两项已修，但 P1-6 整条仍不能标全 PASS。

### P1-7 PASS — 128×128 手机可切换“移动画布”，绘制与平移分开

390×844、DPR2、`hasTouch` 新上下文加载“Round2 空白128”（128×128，`空地16384`）：

- 工具栏出现“绘制 / 移动画布”两枚带 `aria-pressed` 的模式按钮。切到“**移动画布**”后，用 CDP 真实触摸在画布内从下往上滑：`.editor-stage.scrollTop 0→200`，`scrollLeft 0`，统计仍 `空地16384 山0`（没有误画）。截图 `r2-editor-mobile-pan.png`。
- 切回“绘制”（选“山”画笔）后在画布内下往上滑：`山0→11`、`空地16384→16373`，`scrollTop` 保持 200（不滚动）。截图 `r2-editor-mobile-draw.png`。
- 输出 `r2-editor.out.json → p1_7_mobile`。round1 的“只有 6px 边缝能滚、画布内只能画”已修。未测双指手势（本轮修法是显式模式按钮）。

### P1-8 PASS — 画笔规则可见，支持键盘落笔

- 依次选五枚画笔后读取新加的 `.editor-brush-rule`（可见、`aria-live=polite`）：
  - 空地：`可通行、可占领；也用于擦除。`
  - 山：`不可通行、不可占领。`
  - 城：`中立城，开局按下方“初始兵力”驻守；可被攻占。`
  - 王城：`候选王城按人数随机选取；多余候选变空地，不足时从空地随机补位。`
  - 海洋：`自定义水域：不可通行、不可占领、无收入。`
  不再只存在 hover title。输出 `p1_8_brushRules`。
- canvas `tabIndex=0`，`#editor-keyboard-hint` 可见说明“方向键移动笔位，空格/Enter 落笔，退格擦除”。实测聚焦 canvas → `ArrowRight` → `Space`，统计由 `山12` → `山13`，`空地756→755`。输出 `p1_8_keyboard`。截图 `r2-editor-desktop.png`。
- round1 P1-8 已修（规则文本可见 + 键盘可落点）。

### P1-9 PASS（控件已可点；未测双指 pinch） — 旁观/移动端有屏幕缩放按钮，提示隐藏不再是唯一问题

- 旁观页面在 1440/1024/900/800/390 全部能查到两个 `button` 的 aria-label：`缩小地图`、`放大地图`；390×844 截图 `r2-spectator-390.png` 右下角可见并排的“− / +”方形按钮（与聊天/离开 dock 同列），1440 也有一组。旧版为 0 个。
- `.spectator-banner-hint` 在 ≤900（实测 900/800/390 `display:none`，1024/1440 仍 block）依然隐藏文字提示，但缩放已由可见按钮提供，故不再构成 round1 的“完全无触屏缩放手段”。未实际点击 +/- 验证 zoom 数值，也未测双指 pinch；如需可下一轮补。

### P1-10 PASS — 结果卡接管焦点，Tab 循环，Esc 回旁观

真实 2 人胜者局（`r2-ui.out.json → p1_10_focus`、截图 `r2-result-focus.png`）：

- 结果卡刚出现时 `document.activeElement` 为 `BUTTON.primary-button.large.game-over-spectate`，text“继续旁观”（不再是 BODY）。
- 连续 Tab：`继续旁观 → 返回大厅 → 继续旁观`；Shift+Tab 从“继续旁观”回“返回大厅”，只在卡内两按钮循环，不会落到背景的 `.chat-toggle`。
- 按 `Escape`：结果卡消失，进入“对局结束 · 旁观中”；焦点落在 `.spectator-banner-leave`（“返回大厅”），符合“非破坏性继续旁观并移交给旁观条”的设计。
- round1 P1-10 已修。

## P2 / 重点补充

### P2-1 PASS — 16 人房把投票与设置抬回首屏

1440×900，16 人真实加入后：

- `.vote-panel` 顶 **304**、底 **515**，开始按钮 `top=449..492`，`voteVisible=true`；玩家墙 `.players-grid` 被放到下方 `top=940..1130`（高 190，不再是 440 的首屏大墙）。
- `.settings-grid` top **669**、bottom **907**：`#room-max-players` 823..859 可见，倍速/人数在首屏内；`.settings-grid` 最后约 7px 超出 900，需要极短滚动才能看到最后一点密度区。页面总高从 1506 降到 1183。截图 `r2-room16-top.png`；`r2-ui.out.json → p2_1_16room`。
- 判定：投票与主要设置首屏可见，round1 的“投票在 y=1242 首屏看不到”已修；不是阻断。

### P2-2 PASS — 真实 baseTickMs=200，3× 不再反推出 201

房主选 3× 后实测（`p1_…` 同文件 `p2_2_tick`）：

- speedNote：`相对本服基础 200 ms/回合换算；当前每回合 67 ms。`
- 档位按钮：`0.25× 800 ms/回合`、`0.5× 400`、`0.75× 267`、`1× 200`、`1.5× 133`、`2× 100`、`3× 67`、`4× 50`。旧版 1×=201、0.75×=268、1.5×=134 等已不见。
- 判定：round1 P2-2 已修。依据来自真实页面 DOM，不仅是纯函数。

### P2-3 PASS（源码 + 只读 verify 截图；本代理未另起预设局） — “初”前缀与图例

- 源码：`rememberedIntel.ts:13,40` 定义 `INTEL_NUMBER_PREFIX='初'`；`PixiBoard.ts:207-211,617` 把记忆城兵力标成灰色较小的 `初<数值>`（不读 owner/当前值）；`GameView.tsx:548-550` 提供可见/可读 legend：“初=开局城初始兵力”，title “「初」：开局已知的城初始兵力（预设地图）”。
- 只读最新构建截图 `.review-tools/verify/shots/preset-start-overview.png`（未改动/未清理 `.review-tools/verify`）：画面内三座记忆城显示灰色 `初73`，当前自己王城是白色 `19`，底部焦点信息区有“初=开局城初始兵力”；记忆城不与当前兵力同亮度。
- **边界**：本代理本轮没有重新自行搭一张带城预设图并截一张新图；视觉印证来自上述既有最新构建截图 + 源码。因此本项 PASS 的验证强度是“源码确定 + 他方最新截图佐证”，不是本轮独占实跑。round1 的“无初语义/无图例”已消除。

### P2-4 PASS — 宽限重连期间提示正确

2 人房，Raw 客人连上后立即关闭 socket；在 900ms 宽限内 180ms 读取房主页：

- `.vote-hint`：`等待 1 名玩家重新连接…`（不再是“至少邀请一名好友，才能开始对局。”）。
- 玩家卡仍 2 张，客人卡显示“重连中...”；notice 仍是此前设置变更的提示，与本次断线无关。输出 `p2_4_reconnect`。
- round1 P2-4 已修（这次是浏览器实测，不再是源码推导）。

## 未测 / 验证边界（均如实标注）

- **P0-4 的 3 个浏览器页面 toast**：只做了 3 个真实 WS 客户端收错、回滚；未再开 3 个页面逐页抓 toast/截图。全房广播链路已由三客户端收包成立。
- **P1-5 的缩小尺寸确认**：只源码核对 `handleApplySize` confirm 分支；点“大厅”和“载入覆盖”均真实触发并取消/接受。未单独把尺寸从 32×24 改小并按确认。
- **P1-6 的同名重新发布**：只确认仍可创建同名条目（`/api/maps` 多条以及载入按钮重复）与文案“重新发布后更新”冲突；未再逐项统计重复对房间下拉的最终排序/误选率。**这是本轮唯一 FAIL/部分残留**。
- **P1-9 的 +/− 点击与双指 pinch**：只验证按钮 DOM/aria-label/截图可见；未点按钮测 zoom 数值、未测双指（原 round1 无按钮的问题已由按钮解决）。
- **P2-3 的独占截图**：见上，只读 verify 最新构建图 + 源码，未自行起图。
- 其余项目（P0-1/2/3，P1-1/2/3/4/7/8/10，P2-1/2/4）均由本轮自己的浏览器或 WS 脚本实测输出支持。
- 测试过程中多次发布同名夹具导致 `Round2 空白128×3`、`Round2过期条复核×3` 等数据出现在自己的临时 `maps.json`；这只影响 own test data，不写生产 `apps/server/data`、不动 `.review-tools/verify`。自己的 18124 server 进程在测试结束已停止。

## 给 lead 的下一步建议

唯一需要修的产品残留是 **P1-6 的同名重新发布**：要么实现 update，要么阻止同名并在文案/按钮上改成“另存为新地图”；同时更新 `.settings`/提交确认，不改其它 PASS 项。修完点名复验一条即可（发布→编辑→再发布同名→确认不会产生无法区分的第二个同名版本）。

## 收尾补充：终稿前的后续改动（未测）

本报告仅对应 09:39 的生产构建（`index-B3pTrjs5.js` / `index-qwLE0FxD.css`）。收尾时 lead 告知 visual/frontend 随后又做了 M4 建议的微小 CSS/常量调整（暗态海洋提亮、编辑器说明字号/发布按钮态、房间密度去重/禁用按钮样式）。这些**未包含在本轮验证内，未测**，不列为问题；建议以终稿构建再做一次快速目视/回归（尤其是 P1-3 预设时密度行是否只剩禁用样式而非重复项、P1-8 说明字号、P2-3 海洋暗态可辨性）。
