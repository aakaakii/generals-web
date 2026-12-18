# 浏览器端到端验证报告（真实构建 · 2026-12-18）

> 角色：browser-verifier（只读产品源码；仅改 `tests/e2e.mjs`、写 `.review-tools/verify/**` 与本报告）。
> 本文件中文记录真实 Chrome 无头浏览器对本轮构建的验证结果；所有结论来自实际执行日志/截图，不合成。
>
> **构建口径（重要）**：第 2–6 节的主体验证针对 **2026-12-18 08:49 构建**（`apps/server/dist/index.js` 08:49:26、`apps/web/dist/assets/index-Bd7pL5cg.js` + `index-DmcvQQ5R.css` 08:49:32）。09:00 后其他代理/lead 又做了多项修复（16 色、`MAP_TOO_SMALL` 全员反馈、localStorage 容错、**旁观条居中**、结果卡焦点、移动端缩放、城初始兵力“初”前缀、编辑器等）。**09:39 生产构建（web `index-B3pTrjs5.js` / `index-qwLE0FxD.css` 09:39:14，server `dist/index.js` 09:39:03）已完整复验，全部 PASS（见第 7 节）**；08:49 构建遗留的唯一视觉瑕疵 BUG-1（390 旁观条未居中）已在 09:39 构建复验修复。**其后 2026-12-18 09:58 又完成一次生产构建（web `index-BXHO_Wss.js` / `index-DLGb1Frp.css` 09:58:36、server `dist/index.js` 09:58:30，含预定图首帧 fit、编辑器新舞台/发布态、同名发布拒绝等）；该构建复验见第 8 节，为本报告最终结论。**
>
> **证据保全事故**：09:21:30 左右另一子代理收尾误清了共享 `.review-tools/verify`：脚本、A–E 的 raw JSON 与全部 A–E 截图丢失，仅保留最后一次 F 运行的 7 张截图与 `f-raw.json`/`f.json`。下面 A–E 的断言数值来自当次执行日志（本报告完整抄录），截图标注「已被清理」；不伪造文件。随后重建了 `final-check.mjs`，并在 09:39 最终生产构建上重拍全部关键截图（09:42–09:44，见第 7 节），`docs/visual-review/round2-*.png` 已用新图覆盖。第 3 节的 A–E 数值仍是 08:49 当次日志，只作历史记录；终稿以第 7 节为准。

## 1. 环境与命令

- 工作目录：`E:\generals-web`；OS：Windows；Node v25.8.1；pnpm 8.15.6。
- 浏览器：`playwright-core` 1.66 驱动本机 **Google Chrome**（`C:/Program Files/Google/Chrome/Application/chrome.exe`），headless；启动参数 `--ignore-gpu-blocklist --use-angle=swiftshader --enable-webgl --disable-dev-shm-usage`。
- 启动服务（每次脚本自带，结束 `kill`，均先轮询 `/healthz`）：
  ```
  PORT=18123 HOST=127.0.0.1 WEB_DIST_DIR=E:\generals-web\apps\web\dist \
  DISCONNECT_GRACE_MS=1200 MAP_STORE_FILE=E:\generals-web\.review-tools\verify\data\maps.json \
  node apps/server/dist/index.js
  ```
  不同场景用独立端口/地图文件：18123（A/B/C）、18125（D/E）、18126（协议）、18127（F + G）；e2e 用 18080。
- 每场景新建独立 browser context（1440×900，deviceScaleFactor=1），窄屏用 `setViewportSize(390×844)`；同一 context 内刷新/新开页用于 token 重连与首访验证（A8 用第二个全新 context，A9 用第三个 context + 预置 localStorage）。
- 控制台收集：每页 `pageerror`、`console.error/warning`、`requestfailed`、HTTP≥400、`page.on('crash')`；同时用 `page.on('websocket')` 抓收发帧并**独立重建客户端视角**（snapshot 替换 + tick diffs 应用），用来核对服务端实际下发的地形/归属/兵力/可见字段（不依赖 canvas 像素猜测）。
- **WebSocket 协议探针（Node 原生 WebSocket）**：独立于 UI，用于发布 128×128 与 F 的 6×4 小图（协议 v3 `publishMap`，标准 base64 nibble/uint16 编解码与仓库 protocol 一致）。
- e2e 适配：只改 `tests/e2e.mjs`——首访先过 `#name-prompt-input` 再等 `.app-shell` 上线；对局行选择器改 `.leaderboard-table tbody tr`；游戏内聊天改开 `.chat-toggle` 后的 `#game-chat-drawer input[aria-label="聊天消息"]`；焦点变化读 `.player-dock`、回合读 `.turn-counter strong`。未改产品源码。
- 运行命令（脚本在 `.review-tools/verify/`，事故后丢失，可按本报告“断言”复现）：
  - `node tests/e2e.mjs`（E2E_OUTPUT_DIR=`.review-tools/verify/e2e`）
  - `node .review-tools/verify/run-protocol-128.mjs`、`run-abc.mjs`、`run-d-e.mjs`、`run-f.mjs`

## 2. 逐项结果总表（除非备注，均为 08:49 构建）

| 项 | 结果 | 摘要 |
|---|---|---|
| A 首访昵称门 | **PASS**（A1–A9） | 仅 NamePrompt、不可 Esc/遮罩关闭、空/空白拒绝、Enter 写存储、reload 不再弹、第二 context 仍弹 |
| B 地图编辑器（UI） | **PASS**（B1–B12） | 12×9 绘制、拖拽/右键擦除/城兵 73/4 王城/海洋/空地、发布提示与列表、`/api/maps`、落盘逐格一致、载入副本 |
| B 128×128 与错误输入（协议） | **PASS**（P1–P8） | 32 字符标题发布/读回、落盘、重启持久、14 类非法输入被拒且不落库、4×4 最小图、32 中文标题 |
| C 房间设置/选图 | **PASS**（C1–C5） | 2×/5 人/18×11/20%/15% 第二人只读摘要与 chips 同步；改设置清票回未准备；预定地图双方可见；非房主无控件 |
| D 预定图开局/静态情报 | **PASS**（D1–D7） | 全图记忆情报无未知格、无 owner/动态兵力泄漏、城 73 中立记忆值、王城候选不泄露、3 人 3 个不同王城；4 候选多余删去规则、2 候选补位到原空地 |
| E 海洋 | **PASS**（E1–E2） | Ocean(5)/无归属；朝海洋按 S 被忽略：焦点停邻格、无命令帧、无 commandResult、无提示 |
| F 旁观核心 | **PASS**（F1–F17） | 淘汰自动旁观无阻塞模态；24/24 全图；旁观输入 0 网络帧；刷新重连全图不丢；第三家断线→胜利卡→继续旁观→结束旁观条 |
| G 响应式/控制台 | **PASS（主体）/ 1 个窄屏旁观条 bug（BUG-1）** | 各页 1440/390 无 `scrollWidth>clientWidth`；1440 HUD 无重叠；console/pageerror/失败请求全 0；**390 旁观条未居中且右缘溢出 1.5px（源码 09:00 后已声明修复，待新构建复验）** |
| `tests/e2e.mjs` | **PASS** | 适配后 `node tests/e2e.mjs` 退出 0，`ok:true`，截图 4 张；roomId 9XUY（当次） |

## 3. 详细记录

### A. 首访昵称（全新 context，PASS）

原始 observed（当次日志）：
- **A1** 门：`role=dialog`、`aria-modal=true`、标题「先报上名号」；`.app-shell` 0、`.connection-pill` 0、`.nickname-field` 0（没有可绕过的背景控件）。
- **A2** `document.activeElement.id === 'name-prompt-input'`；门内按钮仅 `["进入大厅"]`；关闭类控件计数 0。
- **A3** 按 Esc + 点击遮罩 (8,8) 后：prompt 仍可见、app-shell 仍 0。
- **A4** 空提交：`.name-prompt-error` =「先输入一个昵称，才能进入大厅」；`aria-invalid="true"`；焦点仍在输入框；app-shell 0。
- **A5** 纯空白（3 空格）提交：同一提示，仍不进入。
- **A6** 输入 `Alpha` 后 Enter：prompt 消失、`.app-shell` 可见、`.connection-pill` 在线；`localStorage['generals-nickname']==='Alpha'`、顶栏昵称输入值 `Alpha`、大厅可见「地图编辑器」入口、步骤 `01集结 02备战 03对局`。
- **A7** reload：prompt 0、app-shell 1、stored 仍 `Alpha`，不弹门直接大厅。
- **A8** 第二个全新 context：prompt 1、app-shell 0、stored null。
- **A9** 第三 context 预置 `generals-nickname='   '`：仍弹门（不把空白算已确认）。
- 截图（**已被清理，待重拍**）：`name-prompt.png`、`name-prompt-empty-error.png`、`lobby-editor-entry.png`、`lobby-narrow.png`。

### B. 地图编辑器（真实大厅入口，PASS）

- **B1** 大厅 `.editor-entry`（文本「地图编辑器」）点击 → `.editor-grid`；标题「地图编辑器」；画布 aria-label `地图画布，32×24 格`；画笔 `["空地","山","城","王城","海洋"]`；初始统计 空地 768。
- **B2** 宽高输入 12/9 + 应用 → `地图画布，12×9 格`，空地 108。
- **B3** 山画笔从 (2,3) 拖到 (9,3)（8 格，鼠标拖动连续落笔）→ 空地 100 / 山 8。
- **B4** 右键拖拽 (6,3)→(7,3) 擦除 → 空地 102 / 山 6。
- **B5** 海洋：拖拽 y=7 全行、y=8 全行、y=6 x=6..11 → 空地 72 / 山 6 / 海洋 30。
- **B6** 城画笔显示「初始兵力」输入框，填 `73`，拖 (3,2)→(5,2) → 空地 69 / 山 6 / 城 3 / 海洋 30，`armyInput=73`。
- **B7** 王城画笔点 (1,1)、(10,1)、(1,4)、(10,4) → 空地 65 / 山 6 / 城 3 / 王城 4 / 海洋 30。
- **B8** 空地画笔点 (9,3) 覆盖山 → **空地 66 / 山 5 / 城 3 / 王城 4 / 海洋 30**。
- **B9** 名称 `群岛前哨`、「发布地图」→ `.editor-feedback.success` 精确文本：`已发布《群岛前哨》 · 12×9 · 城 3 · 王城 4 · 山 5 · 海洋 30 · 空地 66`。
- **B10** 侧栏 `.editor-map-row` 文本 `群岛前哨 12×9 · 12/18 08:59 载入`；`GET /api/maps` 返回 `{id:"MGP2JM6", name:"群岛前哨", width:12, height:9}`。
- **B11** `MAP_STORE_FILE=.review-tools/verify/data/maps.json`：`version:1`，maps 1 条；解码后 `tilesMatch=true, armiesMatch=true`；计数 `{1:66,2:5,3:4,4:3,5:30}`；`cityArmies=["3,2=73","4,2=73","5,2=73"]`（其余 0）。
- **B12** 点该行「载入」→ info `已载入《群岛前哨》 · 12×9，可继续修改后发布`；名称输入变 `群岛前哨 副本`；画布 `12×9`；统计同 B8。
- 截图（**已被清理，待重拍**）：`editor-painted.png`、`editor-published.png`、`editor-reloaded.png`、`editor-narrow.png`、`editor-open`（无单独）。

**B 第二部分：128×128 与错误输入（协议层，PASS）**。测试文件 `proto-maps.json`（已被清理，结果如下）：
- **P1** 发布 128×128、标题 `'A'*32`（32 字符）：`mapPublished` → id `M42N6QH`，name.length 32、128×128；`tiles` base64 长度 10924（8192 字节）、`cityArmies` 长度 43692（32768 字节）；地图含 5 类地形、Base 候选、City 城兵 100–999。
- **P2** `GET /api/maps` 含该 id/name/128×128。
- **P3** `getMap` → `mapDetail` 解码 nibble 地形和 uint16 城兵与发布**逐格相等**。
- **P4** 落盘文件 `{version:1,maps:[…]}` 中内容与发布一致（解码逐格相等）。
- **P5** 停服→重启（同文件）后 `/api/maps` 仍列出、`getMap` 仍可读且逐格一致。
- **P6** 非法输入 14 例全部被拒且 `/api/maps` 条目数 1→1 未增：
  - `name 33 chars`→`INVALID_MESSAGE`；`name empty`→`INVALID_MESSAGE`；`name whitespace`→`INVALID_MESSAGE`；`width 129`→`INVALID_MESSAGE`；`width 3`→`INVALID_MESSAGE`；`non-integer width`→`INVALID_MESSAGE`；
  - `tiles length mismatch`→`MAP_INVALID`；`unknown tile 6`→`MAP_INVALID`；`all mountain (0 standable)`→`MAP_INVALID`；`only 1 standable cell`→`MAP_INVALID`；`city army 10000`→`MAP_INVALID`；`cityArmies length mismatch`→`MAP_INVALID`；`army on non-city cell`→`MAP_INVALID`；`getMap missing id`→`MAP_NOT_FOUND`。
- **P7** 最小合法 4×4（2 可站立格、其余山、无城兵）→ id `MD5GEKZ`，读回逐格一致，`cityArmies=undefined`。
- **P8** 32 个中文字符标题（`'海'*32`）可发布，nameChars=32。
- 说明：128×128 的**发布/读取**走真实服务协议（题目允许“UI 或协议”）；UI 编辑器仅实测到 12×9 的 UI 绘制与发布，**未用 UI 实际画 128×128**（见未覆盖）。

### C. 房间设置 / 选图（PASS）

场景：`Alpha` 建「设置与选图验证」，`Beta` 加入；等待双方 2 张 `.player-card`。
- **C1** 房主操作：倍速 `2×`（chip `2× · 100 毫秒/回合`，tick 100ms）、最大玩家数 `5`、随机宽 `18`、高 `11`（回车提交）、山密度 `20%`、城密度 `15%`。**第二人只读摘要**文本：
  `游戏倍速2× · 100 ms/回合相对本服基础 200 ms/回合最大玩家数5 人随机地图尺寸18 × 11山密度20%城密度15%`。
- **C2** 第二人 meta chips：`2/5 人`、`2× · 100 毫秒/回合`、`随机地图 18×11`、房主 Alpha。
- **C3** 第二人无任何可编辑控件：`select[aria-label="选择对局地图"]` 0、`#room-max-players` 0、`.speed-option` 0、`#room-mountain-ratio` 0、随机宽高输入 0；只有 `.settings-summary` 1 个，`.config-badge.readonly`=「仅房主可调」，`.config-readonly`=「由房主选择 · 当前为 随机生成 18×11」。
- **C4** 清票：Alpha 点「投票开局」→ 双方 `.vote-header h3` = `1/2 已准备`，Alpha 按钮「取消投票」，marks `[已准备, 等待]`；随后房主把倍速改 `3×` → 双方 `0/2 已准备`，按钮回「投票开局」，marks `[等待, 等待]`，chips 变 `3× · 67 毫秒/回合`。再切回 `2×`。
- **C5** 房主在下拉选择刚发布的《群岛前哨》(value=MGP2JM6)：双方 `.config-current` 均 `群岛前哨 · 12×9`、chips 均含 `预定地图 12×9`；第二人 `.config-readonly`=`由房主选择 · 当前为 《群岛前哨》 12×9`，其地图 select 仍 0 个；房主 select 值等于 mapId；清票仍 `0/2 已准备`。
- 截图（**已被清理，待重拍**）：`room-settings-wide.png`、`room-settings-readonly.png`、`room-settings-narrow.png`、`room-settings-narrow-guest.png`。

### D. 预定地图开局与静态情报（PASS）

两张图均用协议 v3 `publishMap` 发布（真实服务落盘后可被房间页选择）：
- **D1 图《群岛前哨》12×9**：4 个王城候选 (1,1)、(10,1)、(1,4)、(10,4)；城 (3,2)、(4,2)、(5,2) 初始 73；山 (2,3),(3,3),(4,3),(5,3),(8,3)；海洋 30 格（y=7,8 全行 + y=6 x=6..11）；其余空地。
- **D2 图《双王补位图》6×5**：王城候选 (0,0)、(5,0)（仅 2 个）；城 (2,2) 初始 50；山 (1,1),(3,2)；海洋 (4,4),(5,4)；其余空地。
- 三 context 入房（`D1-甲/乙/丙`），房主选 D1，三人依次点「投票开局」→ 自动开局（每页 `.pixi-host canvas`、3 行 `.leaderboard-table tbody tr`、各自收到 `snapshot` 6×4/12×9 尺寸正确）。

**D1（4 候选 + 3 人）**，用每页第一条 `snapshot` 的 view 逐格核对（不依赖截图）：
- **D1** 3 页共同结果：`visible=9`、`unknown=0`（全图 108 格均已知静态地形）、地形计数 `{1:69,2:5,3:1,4:3,5:30}`（69 空地 = 66 空地 + 4 候选读作空地 − 1 己方王城变 Base；30 海洋、5 山、3 城、1 己方王城）；`hiddenOwnerLeaks=0`；非可见格 army>0 的**只有 3 座城，值均 73**；`nonCityHiddenArmy=0`；Base 地形仅 1 格（己方），4 个候选坐标中只有己方那格是 `terrain=3,owner=自己,visible=1`，其余 3 个候选在快照里均为 `terrain=1(空地),owner=0,army=0`。即：**全图静态已知、记忆态无 owner/无当前兵力/无泛光来源，王城候选不泄露，只显示自己的王城**。
- **D2** 记忆态城：各页均 3 座非可见城、army `[73,73,73]`，owner=0、visible=0。
- **D3/D4** 三页 ownBase（各页自己快照中 `terrain=3,owner=自己` 的格）：当次 `[{1,4},{10,1},{1,1}]`（另一轮 `[{10,1},{1,4},{1,1}]`、`[{10,4},{1,4},{1,1}]`）→ 3 个互异、均在 4 个候选内；ids=[1,2,3]。即 3 人随机分到不同的正式王城；第 4 个候选按规则置空地（客户端情报本就把它显示为空地；规则端由 game-core 已有单测与 `map.ts` 代码约束，见“未覆盖”说明）。
- **D5** 对局 HUD 排行榜 3 行（三页均有己方/其余两名）。
- 截图（**已被清理，待重拍**）：`preset-start-overview.png`（整张 12×9 俯视：记忆态海洋/山/城、城初始数字待新构建“初”前缀）。

**D2（2 候选 + 3 人 → 自动补位）**：新建 3 个 context（`D2-甲/乙/丙`）、新房间选《双王补位图》、三人投票开局；6×5 图：
- **D6** 三页 ownBase：`[{0,0},{5,0},{5,1}]`（另一次运行 `[{0,0},{5,0},{4,0}]`）；3 个互异；原始 2 个候选 `(0,0),(5,0)` 全部被启用（occupiedOriginal=2）；第 3 个在 `(5,1)`/`(4,0)`，该格在蓝图中原为**空地(1)** → 随机补位成立（autoWasEmpty=true）。
- **D7** 该局快照：`unknown=0`、`hiddenOwnerLeaks=0`、`nonCityHiddenArmy=0`、`hiddenBaseCells=0`、`visibleOwnBaseArmy=1`；P1/P2/P3 visible=4/4/6；非可见格仍只有城(2,2) army=50。注：补位王城可能与原王城相邻（(4,0) 与 (5,0)），相邻格会因**当前可见**而显示对方 Base（baseCells=2、owner 为对方）——这是合法可见信息，不是泄露；`hiddenBaseCells` 为 0 才是“记忆态不泄露”的正确断言。
- 截图（**已被清理，待重拍**）：`preset-shortage-start.png`。

### E. 海洋（PASS）

- **E1** 数据层：D1 图海洋格（当次 (1,7)；另一次 (10,6)）在开局快照中 `terrain=5, owner=0, army=0, visible=0`（已探索记忆态，无归属/兵力）。
- **E2** 行走阻断（真实键盘）：选到被分配到临海王城的页面。当次该页 base=(1,4)，连按三次 `S`：
  - 第 1 步：焦点 (1,4)→(1,5)，发送 move 1、commandResult 1、无提示；
  - 第 2 步：焦点 (1,5)→(1,6)，发送 move 1、commandResult 1、无提示；
  - 第 3 步：前方 (1,7) 是 Ocean(5) → **焦点仍停 (1,6)**，`sentMoveDelta=0`、`commandResultDelta=0`、`.game-notice` 不存在。
  - 另一轮 base=(10,4)：第 1 步 S →(10,5)（move 1）；第 2 步朝 (10,6) 海洋 → 焦点停 (10,5)、发送 0、commandResult 0、无提示。语义一致。
- 视觉：D1/E 截图 `ocean-near.png`（当前已清理，待重拍）；F 的 6×4 图在 `spectator-reloaded.png`/`spectator-narrow.png`（仍保留）中可肉眼看到海洋格的**深蓝底 + 波纹线条**（(2,1) 与 (4,3)），海格无归属泛光/无兵力数字。E2 的 `ocean-near.png` 待重拍。

### F. 旁观（核心，三个真实浏览器 context，PASS F1–F17）

测试图 `三王短局` 6×4（协议发布，id=M…；当次发布 id=MDGR6TG；实际每次随机新 id）：
```
y=0: Base Base 空  空  City50 空
y=1: 空   空   Ocean 空  空  Mountain
y=2: 空   Mountain 空 City50 空 空
y=3: 空   空   空   空  Ocean Base
```
（王城候选 (0,0),(1,0),(5,3)；城 (4,0)、(3,2)，初始 50；山 (5,1)、(1,2)；海洋 (2,1)、(4,3)。）`DISCONNECT_GRACE_MS=1200`。

三页（F-甲/F-乙/F-丙）建「旁观三王实战」→ 加入 → 房主选《三王短局》→ 依次投票 → 开局。**王城随机分配**：当次 `attacker=F-甲(id1)@(0,0)`、`victim=F-丙(id3)@(1,0)`、`third=F-乙(id2)@(5,3)`（每轮随机，脚本按落位动态认角色）。四连 `+` 放大到约 2.6× 便于看图和点击。

- **F1** 三页 ownBase 互异且分别为 (0,0)/(1,0)/(5,3)，角色如上。
- **F2** 受击者：等到自己王城兵力≥2 后按 `D` → 发出 `move {routeId, seq:1, from:(1,0), to:(2,0)}`；`commandResult {status:"ok", tick:11}`；结算瞬间（tick 11）王城 `(1,0) army=1, owner=自己`，`(2,0) army=11, owner=自己`（随后每 tick 收入使兵力继续增长）；队列 UI 回 `0`。
- **F3** 攻占前受击者视角：`visibleCount=8/24`；远处 (5,3) 第三家王城 `{terrain:1, owner:0, army:0, visible:0}`（记忆态空地，不可见）。
- **F4** 攻方（兵力≥2）按 `D` 发出 `(0,0)→(1,0)` 后：受击者页自动进入旁观——**耗时约 886ms**（含一个 200ms tick + 轮询/动画等待；非“模态确认”）；`.spectator-banner` 文案 `已阵亡 · 旁观中 点击或方向键巡视焦点 · C 回焦点 · 滚轮缩放 返回大厅`；`data-spectating="true"`；`.game-over-card`=0、`.modal-backdrop`=0（**无阻塞弹窗**）；`.pixi-host canvas`=1；dock 文本 `已阵亡 旁观视角 范围 全图 焦点 X 2 焦点 Y 0 只移动焦点，不出兵 回合 25`。
- **F5** `.control-strip` 计算样式 `display:none`；`document.body.innerText` 不含“队列”“待执行”；dock aria-label=`旁观视角`，含「只移动焦点，不出兵」。WebSocket `roomState` 中该玩家 `{eliminated:true, spectating:true}`。
- **F6** 同一 tick 后受击者 view 变全图：`visible=24/24`、`unknown=0`；远处 (5,3) 变为 `{terrain:3, owner:2, army:27, visible:1}`（此前完全看不到的第三家王城，现在含真实地形/归属/当前兵力）；山/海洋/城全部可见。
- **F7** 吞并语义（全图权威输出）：原受击者王城 `(1,0)` 变 `{terrain:4(城), owner:attacker, army:14}`；旧领地 `(2,0)` 归 attacker（`army:12`）。
- **F8 旁观无副作用**：在受击者页依次按 `s,d,w,a,a,s,s,q` 并对画布点击（离中心 +120px）后：
  - `framesSent` 总增量 **0**；`move` 增量 **0**；`commandResult` 接收增量 **0**；全程无 `.game-notice`；无“队列/待执行”。
- **F9 焦点行为**（初始焦点 (2,0)，来自移动后选择）：
  - `s` → 朝海洋 (2,1) **忽略**（停 (2,0)）；`d` → (3,0)；`w` → 越界忽略；`a` → (2,0)；`a` → (1,0)；`s` → (1,1)；`s` → 山 (1,2) 忽略（停 (1,1)）；`q` → 忽略。
  - 点击画布：焦点 `(1,1)→(3,0)`（仅移动焦点）。全部无网络帧、无提示。
- **F10 刷新重连**：旁观中 `page.reload()`（同 tab，`sessionStorage` 保 `generals-room-id`/`generals-token-*`）：`joinedCount` 1→2、`snapshotCount` 1→2；重连后 `data-spectating=true`、旁观条 `已阵亡 · 旁观中`；view `visible=24/24`、远处 (5,3) 仍 Base/owner=2/army=177；初始焦点回到地图中心 `(3,2)`；画布仍 1 个。**全图旁观不丢**。
  - 环境观测：**canvas 出现耗时 21794ms**（headless SwiftShader、3 个全屏 WebGL 棋盘并发时重载页面重新创建 canvas 很慢；HUD/全图数据早已就绪，非功能失败）。
- **F11** 关闭第三家 context（真实断线）→ 3.49s 后胜者页收到 `gameEnded {winnerId:1, winnerName:"F-甲", tick:226, reason:"lastPlayerStanding"}`；`roomState.phase="ended"`。耗时包含 1200ms grace + 200ms tick + 轮询；**在 1200ms grace 下成立**（<8s 阈值）。
- **F12** 胜者页 `.game-over-card`：`role=dialog`；h2 `胜利`；winner-line `F-甲 掌控了信号`；`.end-reason` `最后存活的指挥官`；按钮 `["继续旁观","返回大厅"]`。
- **F13** 对局结束后胜者页也获得全图：可见 `8/24 → 24/24`；此前不可见格 `(3,2)={terrain:4,owner:0,army:50,visible:1}`（中立城 50）、`(4,3)={terrain:5,owner:0,army:0,visible:1}`（海洋）。
- **F14** 已淘汰的受击者页此时也弹出终局结果卡：h2 `对局结束`，winner-line `F-甲 掌控了信号`，按钮 `["继续旁观","返回大厅"]`。
- **F15** 胜者页点「继续旁观」→ 结果卡关闭（`.game-over-card`=0）、`.spectator-banner` 出现并含 `对局结束 · 旁观中`、`data-spectating=true`、view 仍 `24/24`、dock `对局结束 旁观视角 范围 全图 焦点 X 1 焦点 Y 0 只移动焦点，不出兵 回合 226`；画布 1。
- **F16** 终局旁观点击后再按 `d,s`：焦点 (1,0)→(2,0)，`framesSent` 增量 0、无提示。
- **F17** 受击者页点「继续旁观」后同样显示 `对局结束 · 旁观中`、`24/24` 全图（截图 `spectator-ended-victim.png`）。
- 说明：角色名随机，每轮不一定“玩家1=攻方/玩家2=受击者”，但脚本按真实落位验证了相同的状态机；3 个角色由三页各自真实 context 承担。
- 截图：
  - **仍保留**（当次最终 F 运行）：`spectator-reloaded.png`、`victory-card.png`、`spectator-victory-card.png`、`spectator-after-dismiss.png`、`spectator-ended-victim.png`、`spectator-narrow.png`、`game-playing-narrow.png`。
  - **已被清理、待重拍**：`spectator-eliminated.png`、`spectator-focus.png`、`mini-before-attack.png`。

### G. 响应式 / 控制台 / 性能（主体 PASS，1 个窄屏 bug）

- **控制台**：A–C 场景 `issues=0`；D/E 场景 `issues=0`；F 场景（最终完整跑到的 F1–F17 内）`pageerror/console.error/failedRequests/badResponses/crashes` 均 0。`console.warn` 也无关键项。即所测 08:49 构建的真实浏览器流程**没有页面错误与失败请求**。
- **横向溢出**（`document.documentElement.scrollWidth > clientWidth`）：
  - 大厅 1440×900 `1440/1440`；390×844 `390/390`，越界元素 0。
  - 编辑器 1440×900 `1440/1440`；390×844 `390/390`，越界元素 0。
  - 房间（房主/非房主）1440×900 `1440/1440`；390×844 `390/390`，越界元素 0。
  - 对局（playing）1440×900 与 390×844 均 `1440/1440`、`390/390`，越界元素 0。
  - 旁观（eliminated/ended）1440×900 `1440/1440`；390×844 `390/390`，但**越界元素 1**（见 BUG-1）。
- **HUD 重叠**（bbox 相交面积 >1px² 记；判定阈值 area≥400 且 ≥较小框 5%）：
  - 对局 1440×900：无任何相交（turn/leaderboard/dock/controls/actions 5 框）。
  - 淘汰旁观 1440×900：无任何相交（turn/leaderboard/dock/actions/banner 5 框）。
  - 终局旁观 1440×900：无任何相交。
  - 对局 390×844：turn(10,10,219×57.5)、leaderboard(8,80,374×153.5)、dock(10,711,198×122.8)、actions(299,796,81×38)，**相交 0**。
  - 旁观 390×844：turn、leaderboard、dock(10,724,198×110)、actions(299,796,81×38)、banner(195,686,196.5×36)，**相交 0**（banner 底 722 与 dock 顶 724 仅差 2px 但不相交）。
  - **BUG-1（窄屏旁观条未居中/右缘出视口）**：390×844 下 `.spectator-banner` bbox = `{x:195, y:686, w:196.48, h:36, right:391.48}`；`left:50%` 后 **没有生效的 `translateX(-50%)`**（或宽度计算导致），所以条从视口中线向右铺、右缘超出 1.48px，`返回大厅` 按钮右半被裁；截图 `spectator-narrow.png`（仍保留，肉眼可见条挤在右半侧）。`doc.scrollWidth` 仍 390（不影响文档滚动），但属于真实视觉瑕疵。**lead 说明 09:00 后源码已修「旁观条居中」，08:49 构建未包含** → 需新构建复验。
- **性能（可选，仅本机 headless SwiftShader，不代表真实 GPU/手感）**：
  - 旁观者（全图、比赛进行中，3 页并发时采样失败/超时：15s 只出 18 帧，均值 796.64ms、p95 973.7ms，`timedOut=true`）→ 环境算力不足，不能作为结论。
  - 终局旁观（仅 1 个剩余页面，120 帧）：`frames=120, mean=70.03ms, p95=80.1ms, max=93.4ms, >50ms=119`（≈14fps；headless SwiftShader 全屏 WebGL）。
  - 对局 2 页并发采样：本脚本在此步等待 canvas 时超时（脚本缺陷：先等 A 页 canvas 再给 B 投票，非产品问题），未取得完整结果；**对局 rAF 本轮无有效数据**。
  - 重载 canvas 出现 21.8s（F10）同属 headless SwiftShader 慢，不作为产品性能结论。
- 截图（**仍保留**）：`game-playing-narrow.png`、`spectator-narrow.png`；其他窄屏图已被清理（`lobby-narrow.png`、`editor-narrow.png`、`room-settings-narrow.png` 等）。

### e2e（`node tests/e2e.mjs`，PASS）

适配后（首访昵称门 + 新对局 DOM）运行成功（exit 0）：
```json
{
  "ok": true,
  "browser": "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "roomId": "9XUY",
  "screenshots": [
    "…/.review-tools/verify/e2e/generals-web-lobby.png",
    "…/.review-tools/verify/e2e/generals-web-room.png",
    "…/.review-tools/verify/e2e/generals-web-game.png",
    "…/.review-tools/verify/e2e/generals-web-game-over.png"
  ]
}
```
覆盖：首访设昵称→大厅→建房→第二人加入→投票→开局→2 行排行榜→聊天（真输入并第二页看到 `signal check`）→方向键改变焦点→tick 递增→对手关页→胜者 `.game-over-card h2` = `胜利`；最终 `browserErrors` 为空。e2e 输出目录 `E2E_OUTPUT_DIR=.review-tools/verify/e2e`（事故中被清理）。
修改文件：仅 `tests/e2e.mjs`（见第 1 节）。

## 4. 问题 / 缺陷清单

| ID | 严重度 | 构建 | 状态 | 复现与证据 |
|---|---|---|---|---|
| BUG-1 | 低（视觉/响应式） | 08:49 | **已在 09:39 最终生产构建复验修复（PASS）** | 390×844、任意旁观态（淘汰/终局）下，08:49 构建 `.spectator-banner` 的 bbox x=195→right=391.48（视口 390），未居中、右缘被裁。09:39 构建复验：390×844 时 banner `{x:105.19,w:179.63,center:195,right:284.81}`；1440/1024/900/800/390 五档中心均=视口宽/2（±1px），且与 dock/controls/leaderboard 无交叠。旧证据（08:49）：`f-raw.json → hud.spectatorNarrow.boxes.banner`、`overflow.spectatorNarrow.offenders=1`（旧 `spectator-narrow.png` 已被 09:44 新图覆盖）。 |
| OBS-1 | 观察项（非判定 bug） | 08:49 headless | 环境限制 | 3 页并发 + SwiftShader 时 120 帧 rAF 采样超时（18 帧/15s）；刷新重连时 canvas 出现 21.8s。功能状态（全图/旁观条/HUD）在等待前后都正确。需真实 GPU 或终稿环境复验性能/首帧。 |

未发现其他功能性 bug（A–F 全部断言通过）。

## 5. 未覆盖与限制

1. 第 2–6 节基于 08:49 构建（不含 09:00 后的修复）。**第 7 节已在 09:39 最终生产构建上完整复验核心 A–F/G、旁观条居中、缩放按钮、结果卡焦点，全部 PASS**；但 16 色、`MAP_TOO_SMALL` 全员反馈、localStorage 容错细节等不在 `final-check.mjs` 的逐项断言里（局部修复仅由源码改动说明/其他代理单测覆盖），如需逐项证据请以相应子代理报告为准。
2. **128×128 仅验证协议发布/读取**；未在 UI 编辑器实际切 128×128 画布并绘制发布（UI 实测上限为 12×9 绘制）。128 图的内存/渲染性能未测。
3. 未测真实移动端触控/软键盘；窄屏只验证 390×844 视口 CSS 响应与截图（桌面 Chrome 模拟）。
4. 未实测房间设置（倍速/宽高/密度）对**随机图对局实际生效**（只验证了设置同步、UI、清票、预定图选择及 tickMs/chip 显示；随机图 tick 速率没有以房间 2× 实际跑一局来计数）。
5. 非房主只验证了 UI 无编辑控件；未另用原始 WS 以非房主身份发 `updateRoomSettings`/`setRoomMap` 验证 `NOT_HOST` 拒绝（服务端单测已覆盖，但本浏览器轮未测）。
6. 4 候选/3 人中“多余候选被删为空地”在浏览器快照中无法直接看到（情报本就对候选显示空地，且该格开局不在任何人的视野内）；本轮浏览器只验证了“3 人各得 3 个不同候选正式王城”。删除规则由 `packages/game-core/src/map.ts` 及已有单测保证，本轮未额外做独立节点断言。
7. 未做长时 soak（多分钟/长时间动画/内存）与多浏览器内核（只 Chrome；Edge/firefox 未测）。
8. 旁观期间仅测试了方向键/点击/刷新/断线/终局/继续旁观；未测旁观时的聊天抽屉、缩放手势、移动端触摸；未测“其他玩家重连”与多局复用同一页面实例。
9. 刷新重连只验证了“已淘汰旁观者 token 重连”；未验证普通存活玩家刷新重连后的正常视野。
10. 性能只用 headless + SwiftShader，不具真实 GPU 代表性（见 G）。
11. 事故导致 A–E 的原始 JSON/脚本/截图丢失，本报告中这些数值来自当次控制台日志；其余复验需重建脚本。

## 6. 截图清单（`.review-tools/verify/shots/`）

**最终生产构建复验重拍（09:42–09:44，09:39 构建；全部当前保留）**
- 首访/大厅：`name-prompt.png`、`name-prompt-empty-error.png`、`lobby-editor-entry.png`、`lobby-narrow.png`
- 编辑器：`editor-painted.png`、`editor-published.png`、`editor-reloaded.png`、`editor-narrow.png`
- 房间：`room-settings-wide.png`、`room-settings-readonly.png`、`room-settings-narrow.png`
- 开局/海洋：`preset-start-overview.png`、`ocean-near.png`
- 旁观：`spectator-eliminated.png`、`spectator-focus.png`、`spectator-reloaded.png`、`victory-card.png`、`spectator-victory-card.png`、`spectator-after-dismiss.png`、`spectator-ended-victim.png`、`spectator-narrow.png`
- e2e 四图：`e2e/generals-web-lobby.png`、`e2e/generals-web-room.png`、`e2e/generals-web-game.png`、`e2e/generals-web-game-over.png`
- 仅 08:49 保留：`game-playing-narrow.png`。事故丢失且未重拍：`preset-shortage-start.png`、`mini-before-attack.png`、`reload-debug.png`、`room-settings-narrow-guest.png`。

**M4 推荐 5 张（已复制到 `docs/visual-review/`，09:42 新构建）**
- `docs/visual-review/round2-name-prompt.png`、`round2-editor-published.png`、`round2-room-settings-wide.png`、`round2-preset-overview.png`、`round2-spectator-eliminated.png`（备选：`round2` 未含的 `spectator-after-dismiss.png`、`spectator-narrow.png`）
- 09:58 构建重拍（第 8 节）：`shots/` 于 10:05–10:08 刷新（新增 `editor-name-taken.png`）；`docs/visual-review/round2-*.png` 5 张保持 10:01–10:02 版本（lead 确认的最终截图）。

## 7. 最终生产构建复验（终稿，2026-12-18 09:39 构建）

- **被验构建**：web `apps/web/dist/assets/index-B3pTrjs5.js`（914366 B）+ `index-qwLE0FxD.css`（66612 B），`index.html` 09:39:14；server `apps/server/dist/index.js` 09:39:03（84716 B）。`final-check.mjs` 加载默认 dist，独立端口 18128、`DISCONNECT_GRACE_MS=1200`、`MAP_STORE_FILE=.review-tools/verify/data/final-maps.json`（启动前清空）。Chrome headless + SwiftShader（同第 1 节）。
- **结果：全部 PASS（`FINAL_OK true`，exit 0；`final-results.json` / `final-run.log`）**。同一脚本此前还在“当前源码 in-process Vite 包 `webdist-latest` + 旧 server dist”跑过一遍，结果同样全 PASS；该次因旧 server 不发 `baseTickMs` 使只读摘要缺“200”，换 09:39 生产 server 后显示 `相对本服基础 200 ms/回合`——确认是混用旧 server 的假象，不是 web 缺陷。
- 逐项（均来自 `final-results.json`）：
  - **A** 首访昵称门 PASS：仅按钮 `["进入大厅"]`、Esc/遮罩无效、空提交「先输入一个昵称，才能进入大厅」、Enter 后写 `Alpha` 并进入大厅。
  - **B** 编辑器 PASS：12×9 真实拖拽/右键擦除/五画笔 → `{空地66,山5,城3,王城4,海洋30}`；提示 `已发布《群岛前哨》 · 12×9 · 城 3 · 王城 4 · 山 5 · 海洋 30 · 空地 66`；`/api/maps` + `MAP_STORE_FILE` 逐格一致（城 3,2/4,2/5,2 各 73）；「载入」→ `群岛前哨 副本`。编辑器 aria-label 现为「地图画布，12×9 格；当前模式：绘制」（新增绘制/移动画布模式与未发布返回确认；脚本自动接受确认框）。
  - **C** 房间 PASS：第二人只读摘要 `游戏倍速2× · 100 ms/回合 相对本服基础 200 ms/回合 最大玩家数5 人 随机地图尺寸18 × 11 山密度20% 城密度15%`；非房主无 select/速度/尺寸输入、徽标「仅房主可调」；投票 1/2 → 房主改 3× → 0/2、按钮回「投票开局」、marks 均「等待」；选《群岛前哨》后双方 `群岛前哨 · 12×9`；1440/390 无横向溢出（1440/1440、390/390、非房主 390/390）。
  - **D** 3 人预定图开局 PASS：各页快照 `visible=9/108`、`unknown=0`、地形计数 `{1:69,2:5,3:1,4:3,5:30}`；非可见城 3 座 army 均 73；4 候选仅己方为 Base（`terrain3,owner自己,visible1`），其余候选 `terrain1,owner0,army0`；3 人 ownBase `[[1,1],[10,4],[1,4]]` 互异且均在候选位。
  - **E** 海洋 PASS：朝海 S，`blockedTowards [10,6]`，焦点 `[10,5]→[10,5]`、sent Δ0、commandResult Δ0、notice 0。
  - **F** 旁观全链路 PASS：受击者 D 留 1 兵（(1,0) army1 owner自己；(2,0) army12 owner自己）；淘汰前 (5,3) `{terrain1,owner0,army0,visible0}`、visible 8/24 → 攻方 D 后约 899ms 自动旁观：banner「已阵亡 · 旁观中…」、card 0、modal 0、canvas 1、control-strip display none、无“队列/待执行”；全图 24/24，(5,3) `{terrain3,owner1,army17,visible1}`；旁观序列 `s,d,w,a,a,s,s,q` 焦点 `[2,0]→[2,0]→[3,0]→[3,0]→[2,0]→[1,0]→[1,0]→[1,1]→[1,1]→[1,1]`，点击后 [3,0]，sent Δ0、cmdResult Δ0、notice 全 0；刷新（token 重连）后 24/24、远处王城仍在、旁观条仍在（headless canvas 出现 22823ms，仅环境慢）；第三家断线 → **1302ms** 后胜者结果卡 `胜利 / F-乙掌控了信号 / 最后存活的指挥官 / [继续旁观,返回大厅]`，`gameEnded {winnerId:2, tick:340, reason:lastPlayerStanding}`，胜者可见 8→24/24；已淘汰旁观者端也收到「对局结束」卡；关闭后两端均「对局结束 · 旁观中」+24/24。
  - **VG1 旁观条居中/无重叠 PASS**：1440/1024/900/800/390 五档 banner 中心 = 720/512/450/400/195（=视口宽/2，±1px），与 dock-actions/player-dock/leaderboard-panel/control-strip 交叠全 0；`.spectator-banner-slot` 全宽 `[0,vw]`。390×844 banner `{x:105.19,y:684,w:179.63,h:38,right:284.81}`，offenders 0（BUG-1 修复）。
  - **VG2 旁观缩放按钮 PASS（390×844）**：`.spectator-zoom-button` 2 个各 44×44——`缩小地图 {x:286,y:742,right:330,bottom:786}`、`放大地图 {x:336,y:742,right:380,bottom:786}`；均在视口内、高≥36、不与 banner/dock-actions/player-dock/leaderboard 重叠；点击放大/缩小后 canvas 截图 SHA1 前缀 `b8f376878b22→fe03e7254407→00e74e62232e`（像素变化）、sent Δ0、无错误；chat 打开时 `.spectator-zoom` 为 `visibility:hidden`。
  - **VG3 结果卡焦点 PASS**：打开即 `button.primary-button.large.game-over-spectate`（继续旁观）；Tab→`game-over-secondary`（返回大厅）；Tab→回继续旁观；Shift+Tab→返回大厅；Shift+Tab→继续旁观；Escape 后卡关闭、旁观条「对局结束 · 旁观中」、activeElement=`button.spectator-banner-leave`（返回大厅）；在另一端用鼠标点「继续旁观」后卡关闭、activeElement 同样是 `spectator-banner-leave`（非 body），打开时焦点在继续旁观。
  - **G** 全程 `issues=0`（无 pageerror/console.error/失败请求/≥400 响应/crash）；大厅、编辑器、房间、终局旁观在 1440×900 与 390×844 均无横向溢出；终局旁观 1440 HUD 交叠 `[]`。
  - **e2e**：`node tests/e2e.mjs` 在 09:39 构建再次通过（exit 0，`ok:true`，`roomId:"SB9B"`，4 张新截图在 `.review-tools/verify/e2e/`）。
- **重拍截图**（09:42–09:44）：见第 6 节；`docs/visual-review/round2-*.png` 5 张当时由本次新图覆盖（09:42）。**注：该 5 张此后已在 10:01–10:02 被 09:58 构建的复验重拍覆盖（见第 8 节）。**
- **未重拍**：`preset-shortage-start.png`（D6/D7 补位局只在 08:49 跑过，结论保留、无图）、`mini-before-attack.png`、`reload-debug.png`。
- **环境注意**：F 刷新重连时 canvas 出现约 22.8s（headless SwiftShader + 3 并发 WebGL；状态数据与 HUD 早已恢复），不作为产品性能结论。

## 8. 最终构建复验（二）（2026-12-18 09:58 构建，最终结论）

- **被验构建**：web `apps/web/dist/assets/index-BXHO_Wss.js`（915783 B）+ `index-DLGb1Frp.css`（67138 B），`index.html` 09:58:36；server `apps/server/dist/index.js` 09:58:30（85110 B）。`final-check.mjs` 默认加载该 dist；独立端口 18128，启动前清空 `.review-tools/verify/data/final-maps.json`（`{version:1,maps:[]}`），`DISCONNECT_GRACE_MS=1200`；Chrome headless + SwiftShader（同第 1 节）。本节主记录：`final-run3.log` + `final-results.json`（run2 阈值版本另存 `final-run2.log` / `final-results-threshold-bbox.json`；第 7 节 09:39 构建记录为 `final-run.log`）。
- **结果：自动 32 项 PASS + 1 项 MANUAL_PASS（D-fit），0 FAIL（共 33 项；`final-results.json` 记 `ok:true`、`autoPassCount:32`、`manualPassCount:1`、`failCount:0`）**。除 D-fit 外其余 32 项均按 run3 自动断言为准；D-fit 不伪造自动 PASS，见下。
- **本轮新改动专项**：
  - **编辑器新布局 / 发布成功态（B-layout、B1、B2）PASS**：12×9 `.editor-canvas` 实测 `576×432`（±2px；`.editor-stage` 856.83×504、scrollH 502 = clientH 502 无内部纵向滚动）；真实拖拽/右键擦除/五画笔后统计 `{空地66,山5,城3,王城4,海洋30}`；发布后按钮 `{text:"已发布 ✓", cls:"primary-button editor-publish published", disabled:true, title:"当前内容已发布；修改后可再次发布"}`，成功条文本 `已发布《群岛前哨》 · 12×9 · 城 3 · 王城 4 · 山 5 · 海洋 30 · 空地 66`；`/api/maps` 与 `MAP_STORE_FILE` 逐格一致（城 3,2/4,2/5,2 各 73，version 1）。截图 `editor-painted.png`、`editor-published.png`、`editor-reloaded.png`、`editor-narrow.png`。
  - **同名发布拒绝（B4，`MAP_NAME_TAKEN`）PASS**：载入副本→名称改回「群岛前哨」→点「发布地图」：WS 收到 `error {code:"MAP_NAME_TAKEN", message:"已有同名地图，请换个名称后再发布"}`；页面 `.toast.error-toast`（role=alert）可见，文本含「已有同名地图，请换个名称后再发布」；`/api/maps` 数量 1→1 未变。截图 `editor-name-taken.png`（10:05:57）。
  - **预定图开局 fit 整图入视口 + “初”图例（D-fit / D-legend）**：3 页 `gameStarted` 帧均 `{preset:true, width:12, height:9}`；`.intel-legend` 文本 `初=开局城初始兵力`，title `「初」：开局已知的城初始兵力（预设地图）`。几何：画布 1440×900，`defaultZoom=1.4375`、`fitZoom=1.4375`，期望世界 12×48×1.4375=**828**、9×48×1.4375≈**621**（x 306..1134、y 139.5..760.5，中心 720,450）。
    - **D-fit 状态：`MANUAL_PASS`（自动像素启发式 `INCONCLUSIVE`，非产品失败）**。run3 自动结果：canvas 中线列 x=720 亮段 `y=138..761`（624px ≈ 理论 621 与 139.5..760.5，中心 449.5 vs 450）吻合；中线行 y=450 亮段仅 `x=444..1134`（691px）——暗记忆格亮度/阈值造成断续，不是地图边界。独立复核 10:02 页面截图（HUD 不落中线）：行 y=450 亮段 `x=305..1134`（**830px ≈ 828**）、列 x=720 亮段 `y=138..761`（**624px ≈ 621**），中心 (719.5,449.5) vs (720,450)。lead 与显式 M4 直接查看 10:02 的 `preset-start-overview.png`（= `docs/visual-review/round2-preset-overview.png`）确认 12×9 整图含外框完整入视口、居中；M4 将 B1 记为已解决（`docs/research/m4-round2-final-check.md`）。故 `final-results.json` 中 D-fit 记 `status:"MANUAL_PASS"`，同时保留 `autoStatus:"FAIL"`、`autoHeuristic:"INCONCLUSIVE"` 与 `manualBasis` 说明；`ok:true` 为人工复核后的总判定。截图 `preset-start-overview.png`（run3，10:06）、审计用 `preset-start-canvas.png`。
  - **房间样式（C1–C4）PASS**：第二人只读摘要 `游戏倍速2× · 100 ms/回合 相对本服基础 200 ms/回合 最大玩家数5 人 随机地图尺寸18 × 11 山密度20% 城密度15%`；非房主无 select/速度/尺寸输入、徽标「仅房主可调」；投票 1/2→房主改 3×→0/2 且按钮回「投票开局」、marks 均「等待」；选图后双方 `群岛前哨 · 12×9`；1440/390（房主与非房主）无横向溢出。截图 `room-settings-wide.png`、`room-settings-readonly.png`、`room-settings-narrow.png`。
  - **其余回归（A、B3、D1/D2、E、F1–F8、VG1–VG3c、G-narrow-banner、G1–G2）PASS**：A 首访昵称门（仅「进入大厅」、Esc/遮罩无效、空提交提示、Enter 写 `Alpha`）；D1 各页 `visible=9/108、unknown=0、terrain{1:69,2:5,3:1,4:3,5:30}`、记忆城 73×3、候选仅己方为 Base，D2 三人 ownBase 互异 `[[1,4],[1,1],[10,1]]`；E 朝海 S 被忽略（焦点不动、sent Δ0、cmdResult Δ0、notice 0）；F 受击者留 1 兵→攻方夺王→约 901ms 自动旁观（banner「已阵亡 · 旁观中…」、card 0、modal 0、controls none、无「队列/待执行」）→全图 24/24（远处 (5,3) `{terrain3,owner2,army17}`）→旁观键鼠 0 帧/0 commandResult/0 提示→刷新重连仍 24/24（headless canvas 出现 21486ms）→第三家断线约 1585ms 后胜者卡 `胜利 / F-丙掌控了信号 / 最后存活的指挥官 / [继续旁观,返回大厅]`、胜者 8→24/24→两端「对局结束 · 旁观中」；VG1 五档旁观条中心=vw/2、无重叠；VG2 390 下两个 44×44 缩放按钮无重叠、点击后画布像素变化、chat 打开时 `.spectator-zoom` `visibility:hidden`；VG3 结果卡焦点循环与 Esc/点击后均落 `.spectator-banner-leave`；G1 无横向溢出/无 HUD 重叠；G2 `issues=0`（无 pageerror/console.error/失败请求/≥400/crash）。
- **截图 / 交付**：
  - `docs/visual-review/round2-*.png` 5 张 = **10:01–10:02 版本**（`round2-name-prompt.png` 10:01:28、`round2-editor-published.png` 10:01:44、`round2-room-settings-wide.png` 10:01:56、`round2-preset-overview.png` 10:02:10、`round2-spectator-eliminated.png` 10:02:29），是 09:58 构建第一次复验（run2）产出，lead 确认作为最终截图保留；run3 重拍的 `shots/`（10:05–10:08）未覆盖 `docs/visual-review/round2-*`。
  - `.review-tools/verify/shots/` 现为 run3 重拍（10:05–10:08）：`editor-name-taken.png` 为本轮新增；其余 `name-prompt*`、`lobby-*`、`editor-*`、`room-settings-*`、`preset-start-overview.png`、`ocean-near.png`、`spectator-*`、`victory-card.png` 等均刷新；`game-playing-narrow.png` 仍为 08:49 保留图。
- **诚实边界**：`tests/e2e.mjs` 本轮未在 09:58 构建上重跑（09:39 构建上 `ok:true`，roomId SB9B，见 `e2e-final-run.log`）；run4（把 D-fit 改对整页截图中线阈值）在 lead 叫停后未作为结果，结论仍以 run3 + 几何/M4 图审为准；headless SwiftShader 刷新重建 canvas 约 21.5s 属环境慢，不作产品性能结论；09:58 构建的 16 色/暗态海洋提亮/编辑器说明字号等纯视觉调整只由截图与 M4 目视覆盖，不在自动断言中。
