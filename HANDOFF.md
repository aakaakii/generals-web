# 新对话交接（GENERALS）

> **最新状态（2026-12-19，第十二轮已收尾并同步 GitHub）**：从 `b27816c` 起完成第十一/十二轮改动：动态视野/缩放 LOD、独立画质齿轮、keyset 分页与 rating 曲线、rating 配色与卡片视觉、管理后台/正和 Elo/邀请码确认价、公开主页与排行榜跳转，以及用户补充的**首次发现对方王城的被动防御**。收尾时按 DeepSeek 只读审查修复了分页缺口、推送重亮按钮、后台小数精度、邀请码过期价格与 0 分图例边界。最终验证：四包 typecheck、**602/602** 单测、生产构建、真实 E2E（房间 `9LRA`）、硬件 WebGL（AMD D3D11，约 $74.98$ FPS）全部通过。详见 [docs/round12-review/README.md](docs/round12-review/README.md)。

## 0. 第十二轮交接（先看这里）

- 源码提交 `757d075`，测试提交 `8bd4fe1`，文档提交随后；已推送 `origin/main`。最终工作树干净，`.tmp-esbuild/` 与视觉测试数据库已删除，最终截图保留在忽略的 `test-results/round12-visual/`。
- rating 曲线：黑红档背景更黑（`#111418 → #20242b`，不透明度 `0.30`），深红/黑红背景明显区分；黑红名字红字固定 `#d52540`。图例为 `0 灰`、`(0,1] 青绿`…`>20 黑红`；末端分数用细白描边防曲线遮挡。最终实机图已重拍并直接发给用户验收。
- 首见王城规则：每个 `(A, B)` 每局一次；在权威移动/战斗结算后判定 A 领地首次进入 B 王城视野，把 A 的观察领地（排除 A 自己的王城；同 tick 取行优先小坐标）兵力置 1。城市保留类型/归属，海洋下一 tick 按既有衰减恢复。A 收到“你发现了对方的王！触发被动防御”，B 收到脱敏红色警报；旁观/其他玩家不接收，重连/回放不重触发。事件随既有 tick 事件与稀疏差量下发，不新增包型或逐 tick 发包。
- 收尾审查五项已修：大厅/主页改 keyset `before`/`nextBefore`；正常推送不重亮已加载到底的按钮；后台四位小数不再被回写成两位；生成邀请码须带确认价 `expectedPrice`（过期返回 409 且不扣分）；0 分灰基线/图例对齐。
- 最终验证见下方历史记录与 [docs/round12-review/README.md](docs/round12-review/README.md)。不再调用 M4；图片只由短上下文子代理核对，不读进主线。

## 1. 接手必读顺序

1. **[AGENTS.md](AGENTS.md)**：用户最新偏好与规则口径，新意见覆盖旧意见。
2. **[docs/round12-review/README.md](docs/round12-review/README.md)**：当前未提交的第十一/十二轮改动、最新 UI 配色、用户需求和收尾清单。
3. **[docs/round10-review/README.md](docs/round10-review/README.md)**：上一轮增量（全隐藏地情、全局 Rating 排行榜、宽视野拖动优化与验证）。
4. **[docs/round9-review/README.md](docs/round9-review/README.md)** 与 **[docs/round9-review/deployment-verification.md](docs/round9-review/deployment-verification.md)**：V4 主体功能、Docker/CI 与视觉收口。
5. **[docs/deployment-docker.md](docs/deployment-docker.md)**、**[README.md](README.md)**：部署、环境变量、GHCR 自动发布与运维 CLI。
6. **[docs/map-format.md](docs/map-format.md)**：地图 JSON 导入导出、`baseColors` 与空白 Agent 提示词契约。
7. 历史细节按需看：`docs/round8-review/`（硬件性能与最小镜像）、`docs/round7-review/`（网络/渲染优化）、`docs/round6-review/`（出生点染色与 M4 评审）、`docs/round5-review/`、`docs/round2-review/`、`docs/round3-review/`、`docs/logic-review/README.md`；第三轮暗色已被第四轮亮色取代，仅作历史。

## 2. 当前基线

- **仓库与环境**：仓库 `E:\generals-web`，分支 `main`，远端 `origin` 为 GitHub `aakaakii/generals-web`。运行数据 `apps/server/data/generals.db`、`maps.json`、`dist/`、`test-results/`、`.review-tools/`、`.codex/` 不入库；根目录用户参考图 `.jfif` 不提交。pnpm 固定在 `8.15.6`，不要升级或改锁文件。
- **全站视觉**：全站亮色、对局画布保持暗色 shader；首页 `GENERALS` 艺术字动效必须保留，保持现有墨色刻印 + 逐字入场 + 薄荷扫光/错版影，并在 `prefers-reduced-motion` 下静止可读。不要恢复第三轮暗色。
- **外壳/导航**：`App.tsx` 管理 `ShellRoute`（library/profile/editor + returnTo）；主页是线性大厅 → 房间 → 对局。顶栏含房间号、地图库、画质齿轮、个人主页入口、退出与连接状态；切页时重置滚动，`.topbar` 为真正 sticky，`.app-background` 仅横向裁剪、不建立纵向滚动容器。
- **账号与邀请**：首页为用户名 + 密码登录/注册；注册必须一次性邀请码，用户名不可改。普通邀请码 6 位字母数字、一次性，生成消耗 1 rating（不足 1 分禁用）。管理员一次性邀请码为 `ADM-XXXXXXXX`，只能由运维 CLI `node dist/index.js --generate-admin-invite` 生成，不能经 HTTP/WS 生成；管理员无特殊颜色/badge，可删除任意地图。
- **rating**：初始 0，所有 UI 保留两位小数；名字按 rating 分段着色，紧跟同色 `★x.xx` badge；badge 严格中线对齐，排行榜字号 $13.25\,\mathrm{px}$ / badge $0.88\,\mathrm{em}$，dock 同步放大。计分对局按排名 Elo 结算且不低于 0；休闲对局不改变 rating。个人主页显示账户类型、rating、场次/胜负/胜率/最高分、邀请码和对战记录。
- **rated/unrated 视觉**：必须同时用颜色 + 形状区分，不只靠文字或小字：计分使用薄荷实心点，休闲使用中性灰空心点。覆盖大厅房间标签、房间头部 chip 与模式选择卡、对局 HUD、终局/复盘时间轴、个人对战记录。
- **大厅与房间**：大厅按“正在进行的游戏 / 等待中”动态刷新，行只显示 `[编号]` + 用户名，无房间名、按编号加入、刷新按钮；创建按钮在房间面板右上；主页三栏显示全局 Rating 排行榜（含 0 场新用户，按 rating/胜场/场次/userId 稳定排序，当前用户有轻量高亮）。进行中点击直接旁观，等待中点击加入。房主可二次点击玩家确认转让；开局阈值 $\lceil 0.7n\rceil$；修改设置/地图/模式会清票。房主可调八档倍速、随机尺寸/山城密度；**没有可见的最大玩家数选项**。预设图隐藏随机参数并显示公开地图预览（隐藏候选王城）；随机图恢复随机参数。
- **初始隐藏地形/守军**：`RoomSettings.hideMountainsCities` 默认 false，字段名兼容旧协议但语义已统一。false 时预定图保留完整静态地形记忆，随机图只额外揭示 Mountain/City；true 时随机图与预定图都从全 Unknown 的初始记忆开始，山脉、城、海洋、中立兵力与守军均不预先泄露，只有当前可见与之后探索得到的记忆正常显示。
- **开局倒计时**：票数达标后进入默认 $5{,}000\,\mathrm{ms}$ 准备态（`RoomState.countdownRemainingMs`，可由 `READY_COUNTDOWN_MS` 覆盖），保持 `phase='waiting'`，广播 `roomState`。倒计时期间禁止加入、投票、改设置/地图/计分/转让；玩家离开/断线或地图删除会取消倒计时并清票；结束后才 `startGame()`。前端 `StartCountdown` 用 `performance.now()` 锚定剩余毫秒，显示不透明全屏近黑遮罩（`#04070b`）与 $5\to1$ 大号倒计时，覆盖顶栏且不依赖客户端系统时钟。
- **地图库与预览**：`MapLibraryView.tsx`、`MapPreview.tsx`、`mapPreviewView.ts`、`baseColors.ts`。三列卡片、搜索、导入（文件/粘贴）、唯一空白 `复制agent提示词`、新建、大预览、复制并编辑（fork）、导出、删除确认默认聚焦取消；删除权限为创建者或管理员。缩略图静态；大预览与房间公开预览支持滚轮锚点缩放、放大后拖动、双击适应、缩放条与边界 clamp。预览显示出生点颜色和图例；房间公开预览仍隐藏候选王城。
- **出生点染色与随机开局**：`BASE_COLOR_COUNT = 8`，`0` 为不分组（默认黄色），`1..8` 为互斥色组；编辑器数字键 `4` 切到王城画笔后显示 9 个色块；填充沿用当前颜色。随机选王城时同色候选最多同时选中 1 个；候选不足只能从原始空地补，不能把落选同色候选当空地补入；仍不足整房报错且不能带病开局。
- **地图编辑器**：全屏画布工作台 + 漂浮工具岛；六画笔 `1–6`；`F` 四连通油漆桶，但区域判定必须是**相同地形 + 相同兵力数**（王城重染按当前颜色）；`Esc` 取消填充态、数字键回普通画笔；右键单格擦；`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z` 撤销重做，一次拖动/填充/尺寸/清空/载入/导入算一步，最多 64 步；导入导出 `.generals-map.json`、发布、同名拒绝、草稿确认、地图抽屉；不再有每图/编辑器 Agent 提示词入口。城/中立初始兵力允许负数；中立守军不增长、无泛光；海洋可通行可占领，每 tick 掉 1，归零恢复 `TileType.Ocean`（不是 `Empty`）。
- **对局规则**：默认 500ms/tick（本服 1×，不是官方默认）；`DEFAULT_GAME_CONFIG` 默认容量 16。`move` 支持 `split`（移动 $\lfloor sourceArmy/2\rfloor$）；相向移动同 tick 正面碰撞，出兵多者继续、平手双方挡回；排行榜按 `army DESC → land DESC → id ASC`。淘汰/终局直接进入只读旁观，无阻塞模态框；旁观不渲染候选框、不能出兵、可自由拖动缩放，保持全图视野。**首见王城被动防御**：每个 `(A, B)` 每局一次；A 当前可见 B 活着的王城时，在权威结算后把 A 第一块符合条件的相邻观察领地（非 A 王城，行优先）置 1；若只有 A 王城看得到，只提示不降王城。A 的事件包含降兵格与前后兵力，B 只收到脱敏警报；事件随常规 tick 只发一次。
- **复盘**：右侧时间轴保存每名玩家王城被攻占前一刻的全图快照（同一 tick 多人共享快照）及终局快照；点击节点读取快照并冻结实时棋盘，支持返回实时/终局。回放使用独立检视焦点，不破坏真实 `MovePlan`；复盘中收到的移动回执静默更新真实队列。游戏结束/淘汰自动旁观，不再弹 `GameOverModal`。
- **镜头/输入**：`CAMERA_FOLLOW_PER_FRAME=0.1`。`setSelected(..., {armSelectionClamp})` 是唯一候选框窗口复位入口；`onFrame`、松手、滚轮、resize、拖动结束均不自动拉回；拖动时虚拟 target 跟手。`G` 回己方王城；`R` 或再次点击当前己方焦点切换 $50\%$ 出兵；未控兵时移动候选框不被山挡住。`C` 保留回焦点并在 20%/80% 缩放间切换。路径执行中切换焦点不得取消原队列：原步距先按 FIFO 走完，新方向从新焦点追加。逃生/旁观缩放按钮保留。
- **网络/本地经济**：服务端执行权威 `advanceTick()`、战斗、移动与胜负；对每个在线玩家用最后送达视图与 tick 预演可见收入，再用 `diffViews()` 发稀疏差量。纯 Base/City/固定全局收入 tick 不发包；客户端 `localEconomy.ts` 按 `room.tickMs` 推进 Base/City 收入与每 24 回合全局 +1，并本地推进 standings；服务端只在占领/摘要变化时携带轻量 `income` 与 standings 对账。首见王城的兵力下降走同 tick 稀疏差量，提示/红警复用 `events` 与积压队列，不新增包型或逐 tick 流量。不要恢复逐 tick 全量或逐格收入包。
- **渲染/性能**：视口外不渲染、宽视野自适应 3–12 格安全环、低画质 $0.75\times$ backing 并关闭泛光/Top5/粒子/特效；宽视野快速拖动时临时暂隐最贵细节、停稳后完整恢复；可见海洋接收相邻领地泛光但不自发光；雾/记忆/中立遮罩正确；空地偏灰白、已探索更冷更亮、未见近黑、海洋偏青蓝；王城静态暖金/象牙双环 + 皇冠。`PixiBoard` 支持数字快路径、选择框缓存、泛光 scratch/烘焙 stamp/run 合并、Top5 静止死区、特效/背景裁剪与重复变换跳过。性能验收统一用 `pnpm perf:128`（硬件 WebGL），$128\times128$ 满压力图目标至少 $30\text{ FPS}$。
- **游戏 HUD 布局**：游戏根容器 `.game-screen` 使用 `overflow: clip`，绝不能再变回可被 focus/scrollIntoView 滚动的容器；`.turn-cluster`/`.player-dock`/`.game-right-rail` 在 1440×900 必须完整在视口内。HUD 纸面为不透明 `#f7f9fa` 一类亮色，不能重新透出棋盘数字。房间玩家卡固定为“名字 + rating / 连接状态 + 房主徽章”两行结构，房主徽章不能挤进名字行或把名字压成单字。
- **Docker/CI**：Dockerfile 构建/运行阶段固定 `node:22.24.0-alpine`，运行阶段不复制 `node_modules`，删除 npm/npx/corepack/yarn，并执行 `node:sqlite` 冒烟；`DATABASE_FILE=/app/data/generals.db`、`MAP_STORE_FILE=/app/data/maps.json`，非 root `node`，`/healthz`、`SIGTERM`；Compose 默认局域网 HTTP，`--profile https` 启用 Caddy。`.github/workflows/docker.yml` 在 `main`/`v*` push 时 typecheck + 全部测试 + Buildx 并推 `ghcr.io/<owner>/<repo>`，PR 只构建不推；使用内置 `GITHUB_TOKEN`。
- **数字口径**：所有界面记忆城/中立守军数字直接显示数字，不加“初”前缀；图例说明为开局已知守军。

## 3. 第九轮验证快照（历史）

- `pnpm typecheck`：四包通过。
- `pnpm test`：**500/500**（game-core 63、protocol 15、server 110、web 312）。
- `pnpm build`：通过（server tsup + web vite；仅 chunk >500kB 提醒）。web CSS $192.08\,\mathrm{kB}$（gzip $34.42\,\mathrm{kB}$）、JS $1{,}047.81\,\mathrm{kB}$（gzip $318.41\,\mathrm{kB}$）；自包含 server $2.31\,\mathrm{MB}$。
- 真实 E2E（`node tests/e2e.mjs`）：通过，房间 `ZNJ7`。覆盖注册/登录、邀请码、个人主页、rating badge 中线/尺寸、计分/休闲切换与视觉区分、房主二次确认转让、隐藏山城开关、5 秒不透明黑幕倒计时断言、开局、聊天、键盘移动、本地 tick、第三方旁观 HUD 五项可见与视口边界断言、断线终局、复盘时间轴与快照、胜者 rating $1.00$；浏览器错误 $0$。最终截图位于 `test-results/generals-web-{lobby,room,countdown,game,spectator,replay}.png`（不入库）。
- 硬件性能（`node tests/perf-128.mjs`）：通过，房间 `3WHK`，AMD Radeon D3D11，$128\times128$ 满 Glyph 压测图（60% City / 20% Neutral / 10% Mountain / 10% Empty）：空闲 $74.97\text{ FPS}$（mean $13.34\,\mathrm{ms}$、p95 $13.7\,\mathrm{ms}$、long task $0$），手势 $71.89\text{ FPS}$（p95 $13.8\,\mathrm{ms}$）；空闲网络 $0$ 帧/$0$ 字节；浏览器错误 $0$。
- 最终 M4 视觉复核：通过。首轮指出倒计时底图透出、旁观抓帧落在 HUD 入场前两项硬伤；修复后复用 `minimax-m4` 复核 3 张变动截图，确认倒计时为完全不透底的全屏近黑幕、旁观 HUD 五项完整可见、房间页与房主徽章排布无遮挡，无硬伤。
- 本地 `apps/server/data/generals.db` 已初始化：10 个普通邀请码与 1 个管理员一次性长码均为未使用状态；码只在本地数据库/控制台输出，不写入 Git 或文档。

## 4. 不要回退/已知边界

- 不要恢复“初”前缀、可见最大玩家数、每图独立 Agent 提示词、昵称门、房间名、按编号加入、刷新按钮或第三轮全站暗色；不要移除首页艺术字动效或现有字形/扫光。
- 不要恢复“土地优先”的排行榜；不要让相向移动双方交换位置；平手必须双方挡回；路径执行中切换焦点不得取消原路径；未控兵时候选框不能被山挡住。
- 不要把 Base/City 收入或固定全局奖励改回逐 tick 发包；不要恢复每 tick 全量 standings；不要把随机图初始山城情报做成泄露 owner/守军。
- 不要把游戏根容器 `.game-screen` 改回 `overflow: hidden` 可滚动状态；不要把 HUD 面板改回半透明透底；不要移除倒计时期间对加入/投票/设置的锁定。
- 不要允许同色出生点在随机开局同时选中 2 个或以上；不要把落选同色候选重新当空地补位；房间公开预览不要泄露候选王城颜色/位置。
- 不要恢复地图编辑器每图提示词、移动端适配、旧 `GameOverModal` 阻塞弹窗或第三轮暗色；油漆桶必须继续比较地形 + 兵力。
- 不要把首见王城降兵改回降 B 的土地、扩大到 A 王城、改城市地形或重复触发；B 的副本不暴露 A 身份/观察格/兵力（`observerId:null`、`triggerTile:null`、起止兵力 0），旁观/其他玩家不发送。初始相邻王城只在下一常规 tick 提示，不在首帧额外发通知包。
- `room.ts` 已拆出 `roomProjection.ts` / `roomSettings.ts` / `roomSupport.ts`，但仍有约 $1{,}763$ 行；`PixiBoard.ts`、`TopFiveLayer.ts`、`GameView.tsx` 仍是较大文件。后续按低风险边界继续拆，不要破坏已通过的队列、经济、渲染、倒计时和复盘边界。
- 未做长时间真人试玩、跨机器 GPU 帧率保证、后台标签页恢复 soak 或移动端适配；硬件性能仅为本机 AMD D3D11 单次受控样本。此前 SwiftShader $3.70\to4.39$ 数据已撤回为软件诊断，不得再当硬件性能结论。
- 本机无 Docker daemon 且无 Compose 插件，未执行本地 `docker build` / `docker load` / `docker compose up` / Caddy TLS；GitHub Actions run `50440558453` 已在 `ubuntu-latest` 上成功完成 Typecheck and test 与 Build and publish image，真实 Buildx 构建并推送 GHCR 已通过。容器内 `/healthz`、Compose 运行态与 Caddy TLS 仍需在带 daemon 的机器上补跑。
- 根目录 `.jfif` 参考图、`.codex/`、`.review-tools/`、`test-results/` 与运行数据不入库；不再调用 M4 评审，实机成品截图直接用 Markdown 链接给用户看，不把图片读进主线上下文；事实/逻辑/结构问题交 DeepSeek 子代理审查。

## 5. 第十轮增量与历史验证快照（2026-12-19）

- **隐藏地情修复**：预设图隐藏模式不再只抹掉 Mountain/City；`hideMountainsCities=true` 统一返回全 Unknown 初始记忆，避免 Ocean、Neutral、守军及地形空洞泄露。单测新增隐藏预设图覆盖，房间 UI 文案改为“初始隐藏地形/守军”。
- **全局 Rating 排行榜**：新增 `RatingLeaderboardEntry`、`GET /api/leaderboard/rating`、Persistence 聚合查询、web API/store latest-wins 与 `RatingLeaderboard.tsx`；主页恢复桌面三栏，排行榜卡、房间卡、主视觉等高。M4 复看确认底边对齐、行无溢出、亮色层级正常。
- **宽视野快速拖动优化**：`viewportSafetyTilesForZoom` 自适应预绘环，宽视野持续拖动暂停最贵细节层，数字层严格 LOD，Top5 暂停/恢复，路径不再随地图重绘重复构建。硬件 WebGL $128\times128$ 最宽视野快速拖动：$23.80\to74.01$ FPS，long task $39$ 次 / $3355$ ms $\to$ $1$ 次 / $90$ ms，script $3385\to306$ ms，网络 $0$。
- **当前验证**：`pnpm typecheck` 四包通过；`pnpm test` **514/514**（game-core 63、protocol 16、server 113、web 322）；`pnpm build` 通过（CSS $196.44$ kB / gzip $34.98$ kB，JS $1{,}053.75$ kB / gzip $319.95$ kB，server $2.31$ MB）；真实 E2E 房间 `8FU5` 通过；硬件 perf 房间 `Z2LH` 通过；浏览器错误 $0$。
- **不要回退**：不要只隐藏 Mountain/City 而重新暴露 Ocean/Neutral/守军；不要把隐藏模式改回保留 Empty 产生的空洞线索；不要撤掉排行榜的 0 场用户覆盖、两位小数与 latest-wins；不要在宽视野拖动中重新开启每帧全量 `Text`/`Graphics`/Top5/bloom 重建。

## 6. 第十二轮最终验证（2026-12-19）

- `pnpm typecheck`：四包通过。
- `pnpm test`：**602/602** 通过（game-core 68、protocol 16、server 130、web 388）；交接时为 572，净增 30 条覆盖分页/精度/确认价和首见王城规则。
- `pnpm build`：通过；本机需把 `TEMP/TMP` 设为工作区内临时目录（沿用交接 workaround，验证后已删除），最终 web CSS 206.73 kB / gzip 36.56 kB，JS 1,082.09 kB / gzip 328.58 kB，server 2.33 MB。
- `node tests/e2e.mjs`：通过，最终房间 `9LRA`，10 张真实浏览器截图，错误 0。
- `node tests/perf-128.mjs`：通过，房间 `WLFD`、128×128、AMD Radeon D3D11；空闲 74.98 FPS，手势/宽视野快速拖动 74.97 FPS，long task 0，网络 0，浏览器错误 0。
- 最终 rating 曲线实机图（`test-results/round12-visual/round12-profile-chart.png`）已重拍并发给用户；端点白描边后 `24.10` 清晰，`0 灰`/深红/黑红图例与背景齐全。完整记录见 [docs/round12-review/README.md](docs/round12-review/README.md)。
