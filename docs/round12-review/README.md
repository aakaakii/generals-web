# 第十二轮交付与验证记录（2026-12-19）

> 本文件记录从基线提交 `b27816c` 之后、到最终交付并同步 GitHub 的第十一/十二轮改动。接手时先看 `AGENTS.md` 与 `HANDOFF.md`。

## 1. 最终仓库状态

- 仓库：`E:\generals-web`，分支 `main`，远端 `origin/main`。
- 基线提交：`b27816c docs: record round 10 fixes and performance results`。
- 最终提交：源码 `757d075 feat: deliver round 12 lobby profiles and discovery defense`；测试 `8bd4fe1 test: cover round 12 pagination settings and discovery defense`；文档提交紧随其后。三个提交均已推送到 `origin/main`。
- 最终工作树干净；`.tmp-esbuild/`、视觉测试数据库/WAL 已删除。运行数据、`dist/`、`test-results/`、`.review-tools/`、`.codex/`、根目录 `.jfif` 参考图均不入库；最终实机图保留在忽略的 `test-results/round12-visual/`。
- pnpm 固定 `8.15.6`，未升级或改锁文件。

## 2. 本轮功能

### 2.1 动态最大视野与缩放 LOD

- `boardFit.ts` 的每张地图/视口动态最低缩放为 $z_{\min}=\min(0.38,\frac{W}{1.5\cdot w\cdot T},\frac{H}{1.5\cdot h\cdot T})$，让视口长宽都至少覆盖地图边长的 $1.5\times$；128×128 @ 1440×900 理论最低约 $0.098$，绝对兜底 $0.001$。
- `PixiBoard.ts` 的滚轮、`±`、`C` 两档、fit、resize、地图尺寸变化与 clamp 都走实例 `minZoom()`；`boardSelection.ts` 不再假定 0.38 全局下限。
- 低缩放永久简化；中间缩放显示地形/城市图标但隐藏数字；更近才显示数字。`nextSimplifiedZoomLatch` 用进入 `<=0.34`、退出 `>0.36` 的迟滞避免阈值抖动。原有视口裁剪、宽视野拖动暂隐高成本层、Top5 恢复、数字 LOD 与本地经济保持。

### 2.2 画质齿轮移出排行榜

- `GameView.tsx` 不再把 `<QualityMenu variant="game" />` 放在排行榜标题区；独立右上 `.game-hud.game-quality-host` 宿主 `pointer-events:none`、菜单自身可点，右栏下移，矮窗下设置入口不被排行榜高度截断。
- 两档“标准 / 低画质”全局持久化，对局内即时切换；齿轮是亮色 38px 小图标。

### 2.3 已结束对局、玩家主页分页与 rating 曲线

- 大厅“已结束”和本人/公开玩家主页默认 10 条，显示“加载更多”并追加；服务端 `GET /api/matches/recent`、`GET /api/users/:id/matches` 支持 `before=<最旧已加载对局 id>` 独占 keyset 游标，返回 `nextBefore`；旧 `offset` 参数保留兼容，但与 `before` 同用返回 400 `INVALID_PAGINATION`。
- 大厅推送带最新 10 条与 `endedMatchesNextBefore`；客户端按窗口是否与已加载前缀相交判断连续性，全部加载后普通 `roomList` 或同主页刷新不会把按钮重新点亮。若两次刷新间新增超过 10 场导致窗口和旧页无交集，会从新窗口重启并保持游标可补齐，不会留下永久缺口。
- `/api/me` 与 `/api/users/:id/profile` 默认带 10 条记录、`matchesTotal`、`matchesHasMore`、`ratingHistory`（仅 rated，按时间升序，最多最近 200 场）与 `ratingHistoryTotal`。
- `RatingHistoryChart.tsx` 使用 Fritsch–Carlson 单调三次插值，曲线平滑且不越出数据；背景按 `0,1,5,10,13,16,20` 分档。0 分用零宽灰带画成可见灰基线，图例为 `0 灰`、`(0,1] 青绿`、`(1,5] 蓝`、`(5,10] 紫`、`(10,13] 橙`、`(13,16] 偏红橙`、`(16,20] 深红`、`>20 黑红`。端点分数用细白描边，避免被末端曲线压住。

### 2.4 rating 名字配色与卡片视觉

- `ratingColors.ts` 在各档用 smoothstep $t'=3t^2-2t^3$ 插值：0 灰；$(0,1]$ 青绿；$(1,5]$ 蓝；$(5,10]$ 紫；$(10,13]$ 橙；$(13,16]$ 偏红橙；$(16,20]$ 深红；$>20$ 黑红。
- 黑红名首字墨黑 `#15171c`、其余红字固定 `#d52540` 与深红档最亮红一致，badge 红底白字/白星/墨黑描边。rating 图背景中黑红档专用 `#111418 → #20242b`、不透明度 `0.30`，普通档 `0.12`，深红与黑红在亮面板上明显可分。
- 卡片：`--radius-xl:14px`，顶栏 12px，房间/天梯/已结束 10px，地图库/弹窗 14px；浅色渐变、顶部 inset 高光、底部细内阴影与轻投影，圆角更锋利但保持克制。

### 2.5 管理后台、正和 Elo 与邀请码确认价

- 新增 `AdminView.tsx` 与管理员 HTTP 接口：管理员可调 **ELO 权重**、**第一名加分**、**邀请码价格**，只对后续结算/生成生效，不重算历史。GET/PUT 均校验管理员角色；管理员码仍只能由运维 CLI 生成。
- `ranking.ts` 为正和 Elo：$\Delta_i=w\cdot\frac{2}{n-1}\sum_{j\ne i}(S_{ij}-E_{ij})+b\cdot[\mathrm{rank}_i=1]$；rating 不低于 0，4 位小数结算。默认权重 `0.70`、第一名 `+0.30`、邀请码 `1.00`。
- 管理员界面 ELO 百分比最多两位小数（映射 weight 四位），加分/价格保留至多四位；草稿、baseline、脏检查、摘要与提交同源，不静默改写合法四位值。摘要/输入显示至少两位、最多四位（`0.30`、`1.00`、`0.1234`）。
- `POST /api/invites` 必须带 `{expectedPrice}`。服务端在同一扣分事务中按当前价格校验；不一致返回 409 `INVITE_PRICE_CHANGED`，不扣分、不生成码。客户端遇过期价会刷新资料并更新确认框；余额不足 403 与 0 价免费码语义保留。

### 2.6 排行榜、公开主页与对战记录

- 全局 rating 排行榜行可点进公开主页；主页显示用户名、rating badge、账户类型、当前 rating/场次/胜率/最高分、rating 曲线与分页记录，本人主页另有邀请码区。
- 记录用 `rk1/rk2` 等名次展示参与者、时长、rating 增量与计分/休闲标识；已结束对局按名次展示玩家与增量，并保留房间号 `roomId`。

### 2.7 首见王城被动防御（用户收尾补充）

- 规则：观察方 A 的领地第一次把对手 B 活着的王城纳入**当前视野**时，每个有序对 `(A,B)` 每局触发一次。A 的观察领地取满足条件的相邻 A 领地中行优先（最小 tile index）的第一块，将兵力置为 1；A 自己的王城也算视野来源、会标记该对并提示，但**不参与降兵**。若只有当回合仅 A 王城可见，则只报警/提示、不降兵力。
- 时机：开局调用一次（初始相邻王城），每个权威 tick 在收入/海洋衰减、移动与正面碰撞、占领与王城吞并全部结算完成后、构建可发视图前判定。B 已被淘汰/王城已变城市或对局结束时不触发，不读取雾气记忆，只认当前 3×3 视野。
- 城市/海洋：城市保留 `TileType.City` 与归属，只把守军改 1，收入与后续战斗按新守军；A 占用中的海洋也置 1，下一 tick 按既有海洋规则降到 0 后恢复未占 `TileType.Ocean`。A 的普通土地/城市/海洋都可成为观察格，A 王城除外。
- 通知：`GameEvent` 新增 `kingDiscovered { tick, observerId, ownerId, king, triggerTile, armyBefore, armyAfter }`。A 的副本包含观察格与兵力前后值，HUD 显示“你发现了对方的王！触发被动防御”；B 的副本脱敏为 `observerId:null`、`triggerTile:null`、`armyBefore/armyAfter=0`，HUD 只闪红三次显示“你的王城已被对手发现！”。不发送给其他玩家或旁观者；`aria-live` 对红警用 `assertive`，`prefers-reduced-motion` 下关闭脉冲动画。
- 网络/性能：不新增消息类型或 HTTP/WS 包，不改回全量；一次性提示与兵力变化随当 tick 的既有 `tick.events` 与稀疏 `diffs` 下发。backpressure 沿用每席位 `pendingEvents`；开局提示留在待发队列，由第一个常规 tick 下发。`Room.discoveredKingPairs` 每局开始时清空，断线重连/回放不会重复触发；客户端只消费事件，不自行改 tile，因此没有本地预测回滚风险。只扫描尚未完成的有序对，全部发现后提前返回。

### 2.8 收尾审查修复

- 分页从“合并后长度当 offset”改为 `before` keyset；大厅/主页刷新若与已加载页重叠就保留，否则从新窗口重启，避免新增 >10 场时的永久缺口。
- 大厅“加载更多”不再直接采用最新窗口的 `endedMatchesHasMore`；按已加载连续前缀与 total 判断，全部加载后推送不会重亮。
- 后台四位小数设置不再被两位回写；保留并显示四位精度。
- 邀请码确认价变成服务端权威校验；会过期的旧确认价无法成功扣新价。
- rating 图 0 分边界/图例与 `ratingColors` 的“0 灰 → (0,1] 青绿”一致。

## 3. 用户明确需求（保持）

1. 不再调用 M4 / minimax-m4；实机成品图直接发用户看；事实/逻辑/结构问题交 DeepSeek 子代理；图片不读进主线。
2. 全站亮色；游戏内画布保持既有暗色 shader；首页 `GENERALS` 字效保留。
3. 深红与黑红 rating 背景明显区分；黑红名字红字与深红同红；smoothstep 插值；卡片圆角更锋利且有高光/阴影但不过度发光。
4. 动态最大视野至少覆盖地图边长 1.5×；缩小进拖动简略模式，放大显示城市，再放大显示数字；独立画质齿轮不被排行榜裁切。
5. 已结束对局与玩家主页默认最多 10 条，更多需“加载更多”；主页有平滑 rating 曲线和按临界分带的背景。
6. 管理员后台仅影响后续；rating 与摘要至少保留两位小数，四位输入不丢精度。
7. 首见王城：降的是 A 的观察领地（非 B 的守军），B 获红警，A 获提示；要适配城市/海洋。
8. 渲染与网络管线持续优化，最终工作区清理干净后按源码/测试/文档分开提交；用户明确要求本次完成并同步 GitHub。
9. 性能硬指标：128×128 满压力在硬件 WebGL 至少 30 FPS，不把 SwiftShader 当设备结论。

## 4. 最终验证（全部在最终代码/最终构建上重跑）

- `pnpm typecheck`：四包通过（game-core、protocol、server、web）。
- `pnpm test`：**602/602** 通过，63 个测试文件：game-core 68（2 文件）、protocol 16（1）、server 130（13）、web 388（47）。新增 30 条（相对交接 572）：首见规则 core 5、room 2、HUD 3、分页/精度/确认价等回归 20。
- `pnpm build`：通过。本机 `TEMP/TMP` 指向被限制的 Windows 临时目录会让 esbuild 无法清理自己的临时文件；按交接用工作区 `.tmp-esbuild` 作为 `TEMP/TMP` 后成功（验证后已删除），不是源码构建错误。最终产物：server `dist/index.js` 2.33 MB（map 3.93 MB）；web CSS 206.73 kB / gzip 36.56 kB，JS 1,082.09 kB / gzip 328.58 kB（仅 chunk >500 kB 提醒）。
- `node tests/e2e.mjs`：通过，最终房间 `9LRA`，10 张真实浏览器截图（lobby/room/countdown/game/spectator/replay/admin/lobby-ended/public-profile/profile），浏览器错误 0。首跑曾抓到管理员摘要去尾零导致 `+0.3 / 1` 的回归，已修为至少两位并重跑通过。
- `node tests/perf-128.mjs`：通过，最终房间 `WLFD`、地图 `M7PXDHS`，128×128，60% City / 20% Neutral / 10% Mountain / 10% Empty；`ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)`。空闲 **74.98 FPS**（mean 13.34ms、p95 13.6ms），手势 **74.97 FPS**（p95 13.5ms），宽视野快速拖动 **74.97 FPS**（390 帧、p95 13.8ms、max 14.4ms）；三阶段 long task 均 0，网络帧/字节均 0，浏览器错误 0。
- 视觉抓图 `.review-tools/round12/capture.mjs`：在最终生产构建上重拍 `test-results/round12-visual/` 8 张（大厅主页、已结束更多/加载后、主页曲线、主页记录更多、对局 LOD 近/中/远），`ok:true`、`errors:[]`。短上下文 DeepSeek 子代理只核对最终 `round12-profile-chart.png`：曲线/图例/24.10 可见，`0 灰`/深红/黑红齐全，深红浅粉与黑红中灰背景分明，白描边后端点无遮挡、无裁切加载失败；这是排版校验，不替代用户整体视觉验收。最终图已直接发用户。
- `git diff --check`：无空白错误（仅 Git LF/CRLF 提示）；最终 `git status` 干净。

## 5. 收尾记录

1. [x] 最终 rating 曲线实机图重拍并发用户；图例加 `0 灰`、端点分数白描边。
2. [x] 最终代码重跑 typecheck/test/build/E2E/perf 并记录。
3. [x] 删除 `.tmp-esbuild/` 与视觉测试数据库/WAL；保留最终 8 张图和 `capture-report.json`。
4. [x] 源码、测试、文档三个提交；推送 `origin/main`。推送会触发既有 Docker image workflow，Actions 结果另见 GitHub。
5. [x] 新规则、审查修复与网络/渲染约束已记入交接；未调用 M4，主对话未读图片。

## 6. 边界与接手注意

- 新规则未做长期真人试玩；只验证了确定性单测、房间事件/权限集成、HUD 文本/CSS 与最终构建回归。联机手感、报警节奏是否合意仍待用户实际试玩判断。
- 通知只投递给事件发生时在线的 A/B 席位；离线 A 的提示不补发。但发现对已在权威状态中消耗，离线座位重连只收到快照，不会重复触发或降第二块地。若下一轮要求离线补发，应另加持久通知队列，不能重跑规则。
- 不要为了“看起来更公平”把 A 的王城纳入降兵、把城市改成土地或让 B 的脱敏副本带 A 的格/兵力；这些是本轮明确选择/隐私边界。
- 不从合并后数组长度算 offset；也不要把 `roomList.endedMatchesHasMore` 直接当总 hasMore。`POST /api/invites` 对外契约已变为要求 `expectedPrice`，旧客户端会得到 400。
- 不恢复 M4、不重读图片进主线、不撤掉动态最低缩放/LOD 迟滞/独立齿轮/宽视野拖动优化或本地经济稀疏同步。图片路径在忽略的 `test-results/round12-visual/`，不入库。
