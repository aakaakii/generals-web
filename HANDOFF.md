# 新对话交接（GENERALS）

> **最新状态（2026-12-21，第十八轮，已 push）**：基线 `ff01b17`。用户给定 8 色参考表，要求“不要深浅了，八个区间 (0,2],(2,4]…，>16 直接动态彩色，每个字母分别用不同 delay”。当前为每 2 分一档八档：翡翠绿 `#2DDD7C`、电光青 `#16E0F3`、极光蓝 `#1C7EF5`、深紫晶 `#963AF2`、洋红 `#F435E1`、猩红 `#F62839`、熔焰橙 `#F96521`、耀眼金 `#FAD233`；0 灰；>16 动态彩色。raw 用于图表/节点/图例，名字用同色相可读色，白字 badge 底色压深到 4.5:1。>16 玩家名逐字母 span，独立负 animation-delay（Beta 为 0/-0.28/-0.56/-0.84s），badge 流动渐变；图表带/节点/图例也动态。source `c008112`、test `da1e2e4`。详见 [docs/round18-review/README.md](docs/round18-review/README.md)。

> 上一状态（2026-12-21，第十七轮，已 push）：两阶“较暗 → 较亮”，12 子带；已被第十八轮八档取代，保留于 [docs/round17-review/README.md](docs/round17-review/README.md)。

## 0. 第十八轮交接（先看这里）

- 用户最终口径：每 2 分一档八档 + >16 动态彩色 + 每字母不同 delay；以本轮为准，不再恢复三阶/两阶/CF Spectrum。
- 八档 raw：翡翠绿 `#2DDD7C`、电光青 `#16E0F3`、极光蓝 `#1C7EF5`、深紫晶 `#963AF2`、洋红 `#F435E1`、猩红 `#F62839`、熔焰橙 `#F96521`、耀眼金 `#FAD233`；边界 `[0,2,4,6,8,10,12,14,16]`；0 灰 `#5b636c`；>16 over。先 `roundRating`。
- raw 用于图表色带/节点/图例；名字用同色相可读色（`RATING_OVER_NAME_COLORS`）；badge 底同色相压到白字 4.5:1（`RATING_OVER_BADGE_COLORS`），badge 文字/星标固定白。
- >16 `PlayerLabel` 逐字 span `.player-label-letter`，内联 `animationDelay=-index*0.28s`；CSS `rating-over-letter` 在 8 个可读彩色循环；badge `rating-over-badge` 流动渐变；图表带/节点动态；reduced-motion 停动画但保留静态多色。首页 Wordmark 原有逐字 delay 未改。
- 图例 `0 灰` + 八档 `颜色名 (lower,upper]` + `>16 彩色`。旧 step/组/较暗/较亮 API 删除。
- 验证：web 484/484、tsc、build 通过；`test-results/round18-visual/` 8 张 errors 0；DOM 确认八档色、白字 badge、Beta 逐字 delay 0/-0.28/-0.56/-0.84s。未跑 E2E/perf（小改，用户要最快出图）。
- source `c008112`、test `da1e2e4`，文档随后提交并 push。

## 0.1 第十七轮交接（历史）

- 用户最新要求：“算了，只分两份吧，较暗和较亮。”本轮只改 rating 配色与图例，其他规则不变。
- 两阶：`value = roundRating(rating)`，`p = (value - lower)/(upper-lower)`；`p < 0.5` → 较暗 `dimmer` = 第十三轮 from；`p >= 0.5` → 较亮 `brighter` = to；中点归较亮。端点：青绿 `#04231f/#007d6f`、蓝 `#06164a/#2a69d8`、紫 `#22055e/#9540ee`、橙 `#4a2000/#bd5000`、偏红橙 `#5a1800/#cf3d0d`、深红 `#4a0610/#d52540`。
- 原色/中点/`mixRatingColor`/`smoothstepUnit` 已删除；`RatingStep = dimmer|brighter`，标签“较暗/较亮”；常规档 name/nameLead/badgeBg/chartBg/identityColor 用同一端点色，badgeText/Star 白色，>=4.59/4.85 对比度达标；0 灰；>20 仍动态彩色不拆两份。
- `RATING_STEP_BANDS` 12 子带、`RATING_STEP_EDGES` 13（`[0,.5,1,3,5,7.5,10,11.5,13,14.5,16,18,20]`）；图例分组每组 2 个色块、前缀“每档 较暗 → 较亮”，`0 灰` 与 `>20 彩色` 保留；PlayerLabel title e.g. `青绿 0–1 · 较暗`。
- worker `rating-two-step-worker` 在 `.worktrees/rating-steps17`，source `6e2724d`、test `005faf3`；主线 cherry-pick `db28a1b`、`887387e`。定向 107 tests、全量 740 tests、milestone 36.0s 通过。
- 视觉捕获 `test-results/round17-visual/` 8 张，errors 0；所有 badge 白字，图例六组 2 色块逐项 computed style 与端点一致。按用户反馈小改不再加子代理评审/重复 release；观感由用户验收。
- 后续文档见 [docs/round17-review/README.md](docs/round17-review/README.md)。

## 0.2 第十六轮交接（历史）

- 用户新要求：“别的规则不变，重新用十三轮版的配色，但是每档均分三档，分别是暗->原色->亮，改完给我看图。”本轮只改 rating 配色呈现，其他交互/规则不变。
- 颜色：六档端点用第十三轮 `from/to`；中点原色 `mixRatingColor(from,to,0.5)` → 青绿 `#025047`、蓝 `#184091`、紫 `#5c23a6`、橙 `#843800`、偏红橙 `#952b07`、深红 `#901628`。18 色对浅底 ≥4.60:1、白字 ≥4.84:1。
- 判定：先 `roundRating`；常规档 `(lower,upper]`，`p=(value-lower)/(upper-lower)`，`p<1/3` 暗，`<2/3` 原色，否则亮。0 灰 `#5b636c`；>20 动态不拆三阶。常规档 `name=identity=badgeBg=chartBg=三阶色`，`badgeText/Star=#ffffff`；>20 沿用可读深色名字 + 压深白字 badge。
- 代码：`ratingColors.ts` 恢复 `RATING_BANDS`/18 子带 `RATING_STEP_BANDS`/19 边界；删除 `cfSpectrum.ts` 及 `cfSpectrum.test.ts`，新增纯数学模块 `ratingColorMath.ts`（只留 >20 需要的 HSL/可读派生/对比度）。`PlayerLabel` title 显示如 `青绿 0–1 · 暗`；`RatingHistoryChart` 色带按 18 子带、图例前缀「每档 暗 → 原色 → 亮」并按六档分组各 3 个色块，末尾 `>20 彩色` 渐变小色块；主刻度仍 `[0,1,5,10,13,16,20]`。
- 流程：worker `rating-steps-worker` 在 `.worktrees/rating-steps16` 提交 `fc54815`（feat）、`5171bcf`（test）；主线 cherry-pick `efd22b3`、`12fa8f7`。worker 的 milestone 32.8s / 747 tests 通过；主线 fast 10.7s / 114 tests 通过。
- 后续见 [docs/round16-review/README.md](docs/round16-review/README.md) 与本文末节。

## 0.3 第十五轮交接（历史）

- 流程基建：`pnpm worktree:new <name>`、`verify:fast/milestone/release`、`docs/workflow/README.md`。本轮 worker 在 `.worktrees/spectrum15` 工作，提交 `1362b71`（源码）、`1ef08d8`（测试）后由主线 cherry-pick 为 `c026e39`、`58a1083`；worker 在完成后触发 RATE_LIMIT，但两次提交均已落地并验证无丢失。未 push。
- 用户问题“为什么 badge 里有黑字”：第十四轮在亮谱色上自动选墨字以保对比。现在 **badgeText/badgeStar 固定 `#ffffff`**；`badgeBg` 对白字不足 4.5:1 的桶沿同 hue/saturation 压深（二分 lightness），identityColor/chartBg/曲线节点保持原谱色；0 灰 `#5b636c` 也白字。名字仍用同色相、浅底 4.5:1 的最近可读深色。
- >20：移除 blackred 固定红；`tier` 改名 `over`，图例 `>20 彩色`。动态公式 `hue = 408 + (rating − 20) × 36`（S=95、L=59），20.00 与 20.01 连续；20.5、25、30 不同，120 等任意大值有确定色且不抛错。名字/badge 用同一套可读派生，不再有墨黑首字/黑红描边/更黑图表带。
- AGENTS.md 从 76 行/约 11 KB 精简到 21 行；细节按需加载到 `docs/agents/{README,workflow,visual-and-performance,gameplay-and-controls,editor,accounts-rooms-rules}.md`，索引在 `docs/agents/README.md`。提交 `18f700a`（docs）。
- 王城被发现预警：`kingAlertCamera.ts` 纯 helper + `GameView` 接线；danger 预警时 `stopRepeat`、`board.recenter(ownBase)`、`gLatch.clear(); gLatch.press()`、清 gWait 提示；不聚焦、不下令、不改路径。worker 提交 `a94b295`/`bde3ae5`，主线 `a2f8b5f`/`7ae63a5`。
- `verify:fast --tests a,b` 在本机 pnpm 会把逗号列表变成一个空格拼接的 argv，已改为 `/[\s,]+/` 分隔并加 `pnpm test:workflow` 回归测试。
- 最终验证见 [docs/round15-review/README.md](docs/round15-review/README.md) 及本文末节。

## 0.4 第十四轮交接（历史）

- 第十四轮分开提交：源码 `5f0f371`、测试 `22f476d`、文档 `d643711`；未 push，工作树临时物已清。
- CF Spectrum：`apps/web/src/components/cfSpectrum.ts`。stops 见 [docs/round14-review/README.md](docs/round14-review/README.md)；0.01–20 共 2000 桶，HSL 插值后 973 个重复桶按 L∞ 最近未占用 RGB 消解，2000/2000 唯一。3 = `#0de995`，15 = `#f52738`。
- 规则：先 `roundRating` 再分档/取桶；`1.005 → 1.01`，`20.004 → 20.00`（crimson），`20.005 → 20.01`（blackred）；0/负数/NaN/±Infinity 回退 `#5b636c`；>20 保持黑红 `#d52540` + 墨黑首字 + 更黑图表背景。
- 混合：`identityColor` 原始谱色用于曲线节点/活动点；`chartBg` 原始谱色用于色带（opacity 0.12）；`badgeBg` 默认原始谱色，**128/2000 个中间亮度桶**做最小 lightness 守卫以保证白/墨字 ≥4.5:1（identity 不变）；`badgeText`/`badgeStar` 取对比更高的白或墨色；名字文本用同 hue/saturation、沿 lightness 二分到刚好满足 `#f7f9fa` 上 4.5:1 的最近点。
- 分档范围仍按原阈值；图例标签改为中性范围 `0 灰`、`(0,1]`、`(1,5]`、`(5,10]`、`(10,13]`、`(13,16]`、`(16,20]`、`>20 黑红`，不再用与连续谱错位的旧颜色名；`data-rating-tier` 与图例语义保留。
- 用户确认“名字用能满足条件的最接近颜色”：这里的“最接近”是同色相/饱和度、沿 lightness 轴的最近可读点，不是跨 hue 的全局 CIEDE2000 搜索；这样保住谱色身份。
- 影响文件：`cfSpectrum.ts`、`ratingColors.ts`、`PlayerLabel.tsx`、`RatingHistoryChart.tsx`、`ratingColors.test.ts`、`cfSpectrum.test.ts`、`AGENTS.md`、`HANDOFF.md`、`docs/round14-review/README.md`。
- 最终验证与边界见 [docs/round14-review/README.md](docs/round14-review/README.md) 及本文末节。

## 0.5 第十三轮交接（历史）

- 第十三轮分开提交：源码 `4df7945`、测试 `294f35d`、文档 `16f874e`；未 push，工作树临时物已清。
- 大厅：`.lobby-dashboard` 两栏，左房间/已结束记录、右艺术字 + 前 20 排行榜；整页滚动，无内滚；自己整行浅底；前 20 外 footer 显示真实名次；已结束一人一行。
- 主页：rk 主人蓝 / 当前登录且非主人绿 / 自己主页只蓝；名字与 ★badge 仍按 rating 着色，不要混为身份色。记录跳主页、A→B→A 保留分页与滚动；卸载迟到请求不写缓存；顶栏“后台”保留 profileTrail。
- 曲线：去掉常驻首尾数值；透明可聚焦选点、←/→/Home/End/Esc；tooltip 显示当前 rating、较上一场、邀请码（若可见）、本场；首点/200 场窗口首点不伪造上一场；半厘舍入统一 `roundRating`。
- 同档深 → 亮（第十三轮曾实施；**已被第十四轮 CF Spectrum 覆盖**）：六档端点对比由约 1.07–1.54:1 提到 2.76–3.39:1；浅底所有插值点对比最低 4.60:1；跨档边界会重新拉亮，暗端偏墨色，这是激进渐变的取舍。
- 键盘：AWSD 单步（长按只一步）；IJKL 立即一步后按 N/s 连发，默认 10、1–20 可调、仅本机 localStorage，与渲染强度共用齿轮；双轴交替总速率不变；Shift 只移焦点并取消连发；G 第一次回镜头、第二次聚焦王城，任何非移动操作清锁存；被挡/边界/closed 停表；deadline 计时；OS repeat 顶层忽略；复盘后台回执不误停。
- 候选色：9 色（古金 `#72622f` + 8 个低饱和分组色），与 16 个玩家/塔色最小 ΔE00 17.57；王冠改实色象牙 + 深描边；编辑器 3×3 名称色块；公开预览投影隐藏 Base；旧“默认黄色”文案已改。
- 视觉：顶栏 sticky 加不透明顶盖，滚动不再透字；设置菜单与 tooltip/图例字号对比略增；编辑器选中/焦点环改深色。
- 最终验证与边界见 [docs/round13-review/README.md](docs/round13-review/README.md) 及本文末节。

## 0.6 第十二轮交接（历史）

- 源码提交 `757d075`，测试提交 `8bd4fe1`，文档提交随后；已推送 `origin/main`。最终工作树干净，`.tmp-esbuild/` 与视觉测试数据库已删除，最终截图保留在忽略的 `test-results/round12-visual/`。
- rating 曲线：黑红档背景更黑（`#111418 → #20242b`，不透明度 `0.30`），深红/黑红背景明显区分；黑红名字红字固定 `#d52540`。图例为 `0 灰`、`(0,1] 青绿`…`>20 黑红`；末端分数用细白描边防曲线遮挡。最终实机图已重拍并直接发给用户验收。
- 首见王城规则：每个 `(A, B)` 每局一次；在权威移动/战斗结算后判定 A 领地首次进入 B 王城视野，把 A 的观察领地（排除 A 自己的王城；同 tick 取行优先小坐标）兵力置 1。城市保留类型/归属，海洋下一 tick 按既有衰减恢复。A 收到“你发现了对方的王！触发被动防御”，B 收到脱敏红色警报；旁观/其他玩家不接收，重连/回放不重触发。事件随既有 tick 事件与稀疏差量下发，不新增包型或逐 tick 发包。
- 收尾审查五项已修：大厅/主页改 keyset `before`/`nextBefore`；正常推送不重亮已加载到底的按钮；后台四位小数不再被回写成两位；生成邀请码须带确认价 `expectedPrice`（过期返回 409 且不扣分）；0 分灰基线/图例对齐。
- 最终验证见下方历史记录与 [docs/round12-review/README.md](docs/round12-review/README.md)。不再调用 M4；图片只由短上下文子代理核对，不读进主线。

## 1. 接手必读顺序

1. **[AGENTS.md](AGENTS.md)**：用户最新偏好与规则口径，新意见覆盖旧意见。
2. **[docs/agents/README.md](docs/agents/README.md)**：按任务加载的细节索引（视觉/操作/编辑器/账号房间/流程）；AGENTS.md 只保留所有 agent 必看的原则与红线。
3. **[docs/workflow/README.md](docs/workflow/README.md)**：隔离 worktree、提交即交付、三档验证（fast/milestone/release）与审查规则。
4. **[docs/round18-review/README.md](docs/round18-review/README.md)**：参考表八档每 2 分一档、>16 动态彩色逐字延迟、图例、验证与截图；[round17](docs/round17-review/README.md) 两阶被覆盖。
5. **[docs/round15-review/README.md](docs/round15-review/README.md)**：白字 badge、>20 动态彩色谱、AGENTS 精简、新流程实测与 release 验证。
6. **[docs/round14-review/README.md](docs/round14-review/README.md)**：CF Spectrum 混合配色历史；其 0–20 连续谱已被第十六轮三阶配色覆盖。
7. **[docs/round13-review/README.md](docs/round13-review/README.md)**：第十三轮大厅/主页/键盘/候选色与审查修复；其端点现在是第十六轮三阶配色的来源。
8. **[docs/round12-review/README.md](docs/round12-review/README.md)**：第十一/十二轮改动、首见王城、keyset 分页与 rating 曲线。
9. **[docs/round10-review/README.md](docs/round10-review/README.md)**：全隐藏地情、全局 Rating 排行榜、宽视野拖动优化与验证。
10. **[docs/round9-review/README.md](docs/round9-review/README.md)** 与 **[docs/round9-review/deployment-verification.md](docs/round9-review/deployment-verification.md)**：V4 主体功能、Docker/CI 与视觉收口。
11. **[docs/deployment-docker.md](docs/deployment-docker.md)**、**[README.md](README.md)**：部署、环境变量、GHCR 自动发布与运维 CLI。
12. **[docs/map-format.md](docs/map-format.md)**：地图 JSON 导入导出、`baseColors` 与空白 Agent 提示词契约。
13. 历史细节按需看：`docs/round8-review/`（硬件性能与最小镜像）、`docs/round7-review/`（网络/渲染优化）、`docs/round6-review/`（出生点染色与 M4 评审）、`docs/round5-review/`、`docs/round2-review/`、`docs/round3-review/`、`docs/logic-review/README.md`；第三轮暗色已被第四轮亮色取代，仅作历史。

## 2. 当前基线

- **仓库与环境**：仓库 `E:\generals-web`，分支 `main`，远端 `origin` 为 GitHub `aakaakii/generals-web`。运行数据 `apps/server/data/generals.db`、`maps.json`、`dist/`、`test-results/`、`.review-tools/`、`.codex/` 不入库；根目录用户参考图 `.jfif` 不提交。pnpm 固定在 `8.15.6`，不要升级或改锁文件。
- **全站视觉**：全站亮色、对局画布保持暗色 shader；首页 `GENERALS` 艺术字动效必须保留，保持现有墨色刻印 + 逐字入场 + 薄荷扫光/错版影，并在 `prefers-reduced-motion` 下静止可读。不要恢复第三轮暗色。
- **外壳/导航**：`App.tsx` 管理 `ShellRoute`（library/profile/editor + returnTo）；主页是线性大厅 → 房间 → 对局。顶栏含房间号、地图库、画质齿轮、个人主页入口、退出与连接状态；切页时重置滚动，`.topbar` 为真正 sticky 且底色不透明、带顶盖，`.app-background` 仅横向裁剪、不建立纵向滚动容器。
- **账号与邀请**：首页为用户名 + 密码登录/注册；注册必须一次性邀请码，用户名不可改。普通邀请码 6 位字母数字、一次性，生成消耗 1 rating（不足 1 分禁用）。管理员一次性邀请码为 `ADM-XXXXXXXX`，只能由运维 CLI `node dist/index.js --generate-admin-invite` 生成，不能经 HTTP/WS 生成；管理员无特殊颜色/badge，可删除任意地图。
- **rating**：初始 0，所有 UI 保留两位小数；名字按 rating 着色，紧跟 `★x.xx` badge；badge 严格中线对齐，排行榜字号 $13.25\,\mathrm{px}$ / badge $0.88\,\mathrm{em}$，dock 同步放大。0–16 每 2 分一档八档（翡翠绿/电光青/极光蓝/深紫晶/洋红/猩红/熔焰橙/耀眼金），raw 用于图表/节点/图例，名字用同色相可读色，badge 底压深保白字；0 灰；>16 动态彩色，玩家名每字母单独动画并带不同 animation-delay；两位小数。计分对局按排名 Elo 结算且不低于 0；休闲对局不改变 rating。个人主页显示账户类型、rating、场次/胜负/胜率/最高分、邀请码和对战记录。
- **rated/unrated 视觉**：必须同时用颜色 + 形状区分，不只靠文字或小字：计分使用薄荷实心点，休闲使用中性灰空心点。覆盖大厅房间标签、房间头部 chip 与模式选择卡、对局 HUD、终局/复盘时间轴、个人对战记录。
- **大厅与房间**：大厅按“正在进行的游戏 / 等待中”动态刷新，行只显示 `[编号]` + 用户名，无房间名、按编号加入、刷新按钮；创建按钮在房间面板右上。主页两栏：左房间/已结束记录，右艺术字 + 前 20 紧凑排行榜（含 0 场新用户，按 rating/胜场/场次/userId 稳定排序；自己整行浅底无外圈，前 20 外 footer 显示真实名次）；已结束记录一人一行；房间列表与排行榜都不内滚，整页滚动。进行中点击直接旁观，等待中点击加入。房主可二次点击玩家确认转让；开局阈值 $\lceil 0.7n\rceil$；修改设置/地图/模式会清票。房主可调八档倍速、随机尺寸/山城密度；**没有可见的最大玩家数选项**。预设图隐藏随机参数并显示公开地图预览（隐藏候选王城）；随机图恢复随机参数。
- **初始隐藏地形/守军**：`RoomSettings.hideMountainsCities` 默认 false，字段名兼容旧协议但语义已统一。false 时预定图保留完整静态地形记忆，随机图只额外揭示 Mountain/City；true 时随机图与预定图都从全 Unknown 的初始记忆开始，山脉、城、海洋、中立兵力与守军均不预先泄露，只有当前可见与之后探索得到的记忆正常显示。
- **开局倒计时**：票数达标后进入默认 $5{,}000\,\mathrm{ms}$ 准备态（`RoomState.countdownRemainingMs`，可由 `READY_COUNTDOWN_MS` 覆盖），保持 `phase='waiting'`，广播 `roomState`。倒计时期间禁止加入、投票、改设置/地图/计分/转让；玩家离开/断线或地图删除会取消倒计时并清票；结束后才 `startGame()`。前端 `StartCountdown` 用 `performance.now()` 锚定剩余毫秒，显示不透明全屏近黑遮罩（`#04070b`）与 $5\to1$ 大号倒计时，覆盖顶栏且不依赖客户端系统时钟。
- **地图库与预览**：`MapLibraryView.tsx`、`MapPreview.tsx`、`mapPreviewView.ts`、`baseColors.ts`。三列卡片、搜索、导入（文件/粘贴）、唯一空白 `复制agent提示词`、新建、大预览、复制并编辑（fork）、导出、删除确认默认聚焦取消；删除权限为创建者或管理员。缩略图静态；大预览与房间公开预览支持滚轮锚点缩放、放大后拖动、双击适应、缩放条与边界 clamp。预览显示出生点颜色和图例；房间公开预览仍隐藏候选王城。
- **出生点分组色与随机开局**：`BASE_COLOR_COUNT = 8`，`0` 为不分组（默认古金 `#72622f`），`1..8` 为互斥分组色；9 个候选色与 16 个玩家/塔色无交集，颜色不能表示归属；编辑器数字键 `4` 切到王城画笔后显示 9 个带名称的 3×3 色块；填充沿用当前颜色。随机选王城时同色候选最多同时选中 1 个；候选不足只能从原始空地补，不能把落选同色候选当空地补入；仍不足整房报错且不能带病开局。
- **地图编辑器**：全屏画布工作台 + 漂浮工具岛；六画笔 `1–6`；`F` 四连通油漆桶，但区域判定必须是**相同地形 + 相同兵力数**（王城重染按当前颜色）；`Esc` 取消填充态、数字键回普通画笔；右键单格擦；`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z` 撤销重做，一次拖动/填充/尺寸/清空/载入/导入算一步，最多 64 步；导入导出 `.generals-map.json`、发布、同名拒绝、草稿确认、地图抽屉；不再有每图/编辑器 Agent 提示词入口。城/中立初始兵力允许负数；中立守军不增长、无泛光；海洋可通行可占领，每 tick 掉 1，归零恢复 `TileType.Ocean`（不是 `Empty`）。
- **对局规则**：默认 500ms/tick（本服 1×，不是官方默认）；`DEFAULT_GAME_CONFIG` 默认容量 16。`move` 支持 `split`（移动 $\lfloor sourceArmy/2\rfloor$）；相向移动同 tick 正面碰撞，出兵多者继续、平手双方挡回；排行榜按 `army DESC → land DESC → id ASC`。淘汰/终局直接进入只读旁观，无阻塞模态框；旁观不渲染候选框、不能出兵、可自由拖动缩放，保持全图视野。**首见王城被动防御**：每个 `(A, B)` 每局一次；A 当前可见 B 活着的王城时，在权威结算后把 A 第一块符合条件的相邻观察领地（非 A 王城，行优先）置 1；若只有 A 王城看得到，只提示不降王城。A 的事件包含降兵格与前后兵力，B 只收到脱敏警报；事件随常规 tick 只发一次。
- **复盘**：右侧时间轴保存每名玩家王城被攻占前一刻的全图快照（同一 tick 多人共享快照）及终局快照；点击节点读取快照并冻结实时棋盘，支持返回实时/终局。回放使用独立检视焦点，不破坏真实 `MovePlan`；复盘中收到的移动回执静默更新真实队列。游戏结束/淘汰自动旁观，不再弹 `GameOverModal`。
- **镜头/输入**：`CAMERA_FOLLOW_PER_FRAME=0.1`。`setSelected(..., {armSelectionClamp})` 是唯一候选框窗口复位入口；`onFrame`、松手、滚轮、resize、拖动结束均不自动拉回；拖动时虚拟 target 跟手。AWSD 单步（长按只一步）；IJKL 新按下立即一步后按 N/s 连发，默认 10、范围 1–20，仅本机 localStorage，与渲染强度共用齿轮菜单；每轴保留最后按下、松开回退；双轴每拍交替、总速率 N/s；Shift+AWSD/IJKL 只移焦点并取消连发；`G` 第一次只回镜头、无其他操作再按聚焦王城，不下令；任何非移动操作/滚轮/指针/失焦/切房清锁存并撤掉提示。`R` 或再次点击当前己方焦点切换 $50\%$ 出兵；未控兵时移动候选框不被山挡住。`C` 保留回焦点并在 20%/80% 缩放间切换。路径执行中切换焦点不得取消原队列：原步距先按 FIFO 走完，新方向从新焦点追加。逃生/旁观缩放按钮保留。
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

## 7. 第十三轮最终验证（2026-12-21）

- `pnpm typecheck`：四包通过。
- `pnpm test`：**691/691** 通过（game-core 68、protocol 16、server 130、web 477）。新增覆盖：AWSD/IJKL 状态机与 deadline 计时、blocked/full/closed、rk 身份、分页补洞、卸载迟到请求、半厘舍入、同档渐变跨度、候选色与公开投影。
- `pnpm build`：通过（server 2.33 MB；web CSS 213.68 kB / gzip 37.69 kB，JS 1,103.10 kB / gzip 335.43 kB）；本机仍需把 `TEMP/TMP` 指到工作区内临时目录，验证后已清。
- `node tests/e2e.mjs`：通过，最终房间 `PNZG`，10 张真实浏览器截图，错误 0。覆盖设置默认 10/改 12/localStorage/刷新持久化/减回 10、两栏布局、无内滚、AWSD 单步、Shift 只移焦点、IJKL 连发、G 两次、已结束记录一人一行、rk 蓝绿、记录跳主页与返回滚动、曲线 tooltip/邀请码行。
- `node tests/perf-128.mjs`：通过，房间 `37WJ`、128×128、AMD Radeon D3D11；空闲/手势/宽视野快速拖动 74.97 FPS，long task 0，网络 0，浏览器错误 0。
- 视觉捕获 `test-results/round13-visual/`：排行榜 20 行、自己行 1、已结束记录 10、board 内高=外高=639px、行高 31px；Alpha footer“你 · 第 26 名”；公开页 owner 10/viewer 10；自己页 owner 10/viewer 0；编辑器 9 色；tooltip 文本 `rating 11.63 · 较上一场 -0.50 · 邀请码 -1.00 · 本场 +0.50`。
- 同档渐变最终复核：深红从近黑酒红到鲜红、紫从墨紫到亮紫，阶梯一眼可辨；低端可读、高端清楚；跨档边界会重新拉亮、暗端偏墨色，是激进渐变的取舍。
- `apps/server/src/room.test.ts` 的随机地图 pending 首见王城事件已由测试夹具清掉，连续 12 次 room.test 通过；不改变生产逻辑。
- 本轮源码、测试、文档分开提交；未 push。详细设计与审查清单见 [docs/round13-review/README.md](docs/round13-review/README.md)。

## 8. 第十四轮最终验证（2026-12-21）

- `pnpm typecheck`：四包通过。
- `pnpm test`：**700/700** 通过（game-core 68、protocol 16、server 130、web 486）。新增 `cfSpectrum.test.ts` 6 项，`ratingColors.test.ts` 增补 0/>20/舍入/连续谱/中性图例标签断言。
- `pnpm build`：通过；server 2.33 MB；web CSS 213.68 kB / gzip 37.69 kB，JS 1,105.11 kB / gzip 336.27 kB（CF Spectrum 表与派生逻辑约 +2 kB gzip）。
- `node tests/e2e.mjs`：通过，房间 `M2BA`，10 张真实浏览器截图，错误 0；大厅/主页/键盘/候选色等第十三轮布局与交互未回归。
- 视觉捕获 `test-results/round14-visual/`：8 张 PNG + `capture-report.json`。排行榜 20 行从 19.57 的金/橙/红/粉/紫/蓝/青连续过渡；公开主页名字为对应谱色的可读深色，badge 为亮谱色 + 墨字/白字；rk 身份、tooltip、编辑器均正常。
- 视觉复核：连续谱平滑、名字深色可读、badge 可读、曲线协调；首轮发现的图例旧颜色名已改为中性范围标签并重拍，复核确认无旧色名、色点与曲线顺序一致（详见 `docs/round14-review/README.md` 的“视觉复核”）。
- 本轮只改配色/文本色，未改渲染管线；沿用第十三轮 128×128 AMD D3D11 74.97 FPS 样本。
- 本轮源码、测试、文档分开提交；未 push。详细规则与边界见 [docs/round14-review/README.md](docs/round14-review/README.md)。

## 9. 开发流程基建（2026-12-21）

- 目标：把慢验证从主线和串行链路移走；一轮目标 20–25 分钟，不再每改一行都跑 E2E/截图/全量测试。
- 三档门禁：`pnpm verify:fast`（typecheck + 受影响测试）、`pnpm verify:milestone`（typecheck + 全量测试 + build）、`pnpm verify:release`（milestone + E2E + perf-128 + 可选 `--capture`）。
- 缓存：只有干净工作树会读写 `.verify/cache`；同一 HEAD + 模式 + 选项成功结果直接命中并打印 `(cache hit)`；`--no-cache` 强制重跑。报告在 `.verify/last-<mode>.json` 与 `.verify/reports/`，均忽略。
- `fast` 选测试：同目录 sibling `*.test.*`；没有则整包兜底；根 `package.json`/锁文件/workspace/tsconfig 变更兜底所有包；`docs/`、`scripts/` 只 typecheck。可用 `--tests` 强制、`--all` 跑全量、`--dry-run` 只看步骤。
- Worktree：`pnpm worktree:new <name>` 创建 `.worktrees/<name>` + `worker/<name>` 分支；`pnpm worktree:list` / `remove`。worker 完成即 commit，主线只 cherry-pick。
- 模板：`docs/workflow/worker-contract.md`、`docs/workflow/reviewer-brief.md`。审查只读冻结 commit，只报高/中，不跑全量测试；视觉审查用短上下文子代理。
- 构建的 `TEMP/TMP` 指向 `.verify/tmp`；测试保留系统临时目录，避免 Windows SQLite 临时目录清理 EPERM（首次 release 试跑曾触发，已修）。
- 自检：`pnpm test:workflow`（8 项）、`node scripts/verify.mjs --help`、`pnpm worktree:list`。
- 本轮验证：`verify:fast` 通过（强制 ratingColors 测试）；`verify:milestone` 通过（typecheck 7.7s、全量测试 9.9s、build 11.0s，总计 28.8s）；`verify:release -- --capture .review-tools/round14/capture.mjs` 首次通过（dirty，120.9s），提交后干净树最终 release 通过（119.6s：typecheck 7.5s、全量测试 9.7s、build 10.9s、E2E 61.4s、perf 22.6s、截图 7.4s；全量 **700/700**；E2E 房间 `U674`；perf 房间 `MC5M`，74.96–74.97 FPS）。随后同一干净树再次运行 release，命中缓存 **0.0s**；干净树 fast 也验证了缓存命中 0.0s。
- 提交：源码/工具 `c8fca9f`、测试 `9b0cc70`、文档 `afdcec7`（本行补记随后一个 docs commit）；未 push。文件：`scripts/verify.mjs`、`scripts/verify.test.mjs`、`scripts/worktree.mjs`、`package.json`、`.gitignore`、`docs/workflow/`、`AGENTS.md`、`HANDOFF.md`。

## 9. 第十五轮最终验证（2026-12-21）

- `pnpm verify:release -- --capture .review-tools/round15/capture.mjs`：**PASS in 144.6s**（typecheck 9.1s、full test 11.7s、build 13.0s、e2e 79.6s、perf-128 22.9s、visual capture 8.2s）。
- `pnpm test`：**704/704**（game-core 68、protocol 16、server 130、web 490）。
- 真实 E2E 房间 `9Q3Z`；128×128 硬件 perf 房间 `YC92`、AMD Radeon D3D11、空闲/手势/快速拖动 74.97 FPS、long task 0、errors 0。
- 构建：web CSS 213.68 kB / gzip 37.69 kB，JS 1,104.68 kB / gzip 336.04 kB；server 2.33 MB。
- 视觉捕获 `test-results/round15-visual/`：errors 0；Ladder01 ★26.50 紫、Ladder02 ★23.50 青绿；检查的 badge 文字均为 rgb(255,255,255)；图例 `>20 彩色`；20 行、行高 31px、board 内高=外高=639。
- `pnpm test:workflow`：9/9（包含 `verify --tests` 空格分隔回归）。
- 视觉复核子代理中途触发一次 RATE_LIMIT，随后返回：四图 badge 数值与星标全白且可读；压深后仍保留绿/红橙/品红/紫/蓝色相，19.57 变铜金/赭金未塌黑；>20 的 26.50 紫、23.50 青绿可区分；布局无新回归；深紫/深红与低 rating 压深色略近是已知代价。
- 新流程实测见 [docs/round15-review/README.md](docs/round15-review/README.md) 第 3 节：worker 实现+提交约 5 分钟；之后 RATE_LIMIT 等待约 36 分钟；verify 本体 milestone 35.4s、release 144.6s。

### 9.1 最终发布门禁（集成王城发现预警后）

- `pnpm verify:release`：**PASS in 125.3s**（typecheck 8.7s、full test 11.5s、build 12.3s、e2e 66.2s、perf-128 26.5s）。
- `pnpm test`：**721/721**（game-core 68、protocol 16、server 130、web 507）。
- 真实 E2E 房间 `2H4B`；128×128 硬件 perf 房间 `9AVR`、AMD Radeon D3D11、74.97 FPS、long task 0。
- 定向集成测试 55 tests；`verify:fast -- --tests` PASS 10.6s（验证修复后的空格/逗号分隔）。
- 预警行为由 `kingAlertCamera.test.ts` 15 项 + `GameView.test.tsx` 接线断言覆盖；E2E 不触发首次发现事件，未做真实双人发现场景的端到端，这是本轮测试边界。
- 本轮所有源码、测试、文档分开提交；用户要求完成后直接 push `origin/main`（推送结果见最终回复/远端）。

## 10. 第十六轮最终验证（2026-12-21）

- worker `rating-steps-worker`：source `fc54815`、test `5171bcf`；主线 cherry-pick 为 `efd22b3`、`12fa8f7`。worker 的 milestone PASS 32.8s / 747 tests；主线 fast PASS 10.7s / 114 tests；主线 milestone PASS 31.4s。
- `pnpm verify:release`：**PASS in 122.6s**（typecheck 9.2s、full test 12.3s、build 13.3s、e2e 64.9s、perf-128 22.8s）。
- 全量 **747/747**（game-core 68、protocol 16、server 130、web 533）。
- 真实 E2E 房间 `TH9L`；128×128 硬件 perf 房间 `7ZQY`、AMD Radeon D3D11、采样 74.97/74.2/74.78 FPS、long task 0、errors 0。
- 视觉捕获 `test-results/round16-visual/` 8 张、errors 0；18 色 legend DOM computed style 与 §2.1 表逐项一致；所有 badge 白字，常规档 name 与 badgeBg 相同。
- 视觉复核：同档三阶逐行可辨（橙/偏红橙/紫等），暗端仍可读，badge 白字清楚，图例六组三色+0灰+>20 彩色整齐；深红档榜单只出现暗/亮样本，缺原色行，但图例完整显示三色。曲线区细色条略大于旧六带，节点/tooltip 无遮挡。
- 本轮只改 rating 颜色呈现与对应图例/测试，保留白字 badge、>20 动态彩色、0 灰与全部交互。详细设计见 [docs/round16-review/README.md](docs/round16-review/README.md)。
