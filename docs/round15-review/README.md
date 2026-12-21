# 第十五轮：白字 badge、>20 动态彩色谱、精简 AGENTS

> 后续（2026-12-21）：第十六轮已按用户要求把 0–20 从 CF Spectrum 连续谱改回第十三轮六档、每档三阶（暗/原色/亮）。白字 badge、>20 动态彩色谱、AGENTS 精简与流程修复保留。0–20 配色见 [docs/round16-review/README.md](../round16-review/README.md)。

基线：`cf30d45`（含第十四轮 CF Spectrum 与流程基建）。日期：2026-12-21。

## 1. 用户要求

1. 为什么有的 badge 里是黑字？不能一直是白字吗？
2. `>20` 改成动态彩色渐变。
3. 按新的 workflow 路线来，看看能有多快。
4. `AGENTS.md` 仍然太大，只留最原则性、所有 agent 都必须看的内容；不相关细节按类别拆到 `docs/`。

## 2. 实现

### 2.1 badge 文字全部白色

- 第十四轮为了让 badge 底色保留原始亮谱色，在浅底上自动选墨字（`readableOn`），所以 0.01–20 的亮色桶出现了黑字。
- 第十五轮：`badgeText` / `badgeStar` **固定 `#ffffff`**，不再在墨字/白字之间切换。
- `badgeBg`：若原始 CF Spectrum identity 与白字对比 ≥4.5:1，原样使用；否则沿同 hue/saturation 二分降低 lightness，取刚好达到 4.5:1 的最近点。0 的 `#5b636c` 灰也白字（≈6.3:1）。
- `identityColor`、`chartBg`、曲线节点、tooltip 活动点**仍是原始谱色**，不因 badge 压深而改变；名字文本仍是同色相、浅底 4.5:1 的最近可读深色。
- 典型：3 的 identity `#0de995` 仍用于图表，badge 底色压深；15 红、19.57 金、20 金黄的 badge 都白字。
- 2000 桶 + 0 + >20 样本全部断言 `badgeText === '#ffffff'` 且白字对比 ≥4.5:1。

### 2.2 >20 动态彩色谱

- 删除固定黑红档：不再有 `#d52540` 红字、墨黑首字、黑红描边或 `#111418 → #20242b` 更黑图表带。`RatingTier` 的 `blackred` 改名 `over`，label `20+`，图例 `>20 彩色`。
- 动态公式（先 `roundRating`，再计算）：
  - `hue = 408 + (rating − 20) × 36`
  - `S = 95`、`L = 59`
  - 每 +10 rating 色相转一整圈；20.00 的 CF Spectrum 末桶与 20.01 的 `408.36°` 连续。
- 20.5 / 25 / 30 颜色不同；120 等任意大值有确定颜色且不抛错。
- >20 的 `identityColor`（节点/色带）用动态原色；名字用同一 hue/saturation 的可读深色；badge 底色压深到白字 4.5:1。缓存按舍入后的 rating 值。
- 图例 `>20 彩色`；中低档范围标签仍为中性范围。
- 测试覆盖：20.00/20.01 连续，20.5=426°、25=588°、30=768°、120；tier/legend、名字与白字对比度。

### 2.3 workflow 与 AGENTS 精简

- 使用新流程：worker 在独立 worktree `.worktrees/spectrum15`（分支 `worker/spectrum15`）实现、定向测试、提交即交付；主线只 cherry-pick，不接管实现。
  - worker 提交：`1362b71`（feat）、`1ef08d8`（test）。
  - 主线 cherry-pick：`c026e39`、`58a1083`。
  - worker 收尾时遇到 RATE_LIMIT（没有 closing message），但两次提交已落地且无未提交改动；主线 cherry-pick 后完整验证通过，无工作丢失。
- 本轮第一次实际使用 `pnpm verify:fast -- --tests a,b,c` 时发现：本机 pnpm 把逗号列表变成**空格拼接的单个 argv**，脚本按逗号 split 后当成一个不存在的测试路径，Vitest 报 `No test files found`。已把分隔改为 `/[\s,]+/`，加 `pnpm test:workflow` 回归测试（9/9），提交 `367a16f`（fix）、`84425f1`（test）。随后 `verify:release` 通过。
- 精简 `AGENTS.md`：76 行 / 约 11 KB → 21 行；只保留协作红线（图片不进主线、不调用 M4、先讨论再改 UI）、新 workflow、产品红线（全站亮色/首页艺术字/rating 配色/性能/桌面验收）。
- 细节按类拆到 `docs/agents/`（提交 `18f700a`）：
  - `README.md` 索引
  - `workflow.md` 协作、worktree、三档门禁、审查规则
  - `visual-and-performance.md` 视觉、rating、雾/地形、预览、性能/网络
  - `gameplay-and-controls.md` 镜头/键盘/首见王城/旁观
  - `editor.md` 编辑器
  - `accounts-rooms-rules.md` 账号、大厅/房间、规则
- `HANDOFF.md` 的“接手必读”把 `docs/agents/README.md` 与 `docs/workflow/README.md` 放在 round 文档之前。

### 2.4 用户追加：王城被发现预警拉回镜头

- 需求：“王被敌方发现时的预警，同时把镜头拉回王城。相当于按下一次 g。”
- 在 `GameView.tsx` 的 `onGameEvents` 回调里：仍先显示 `kingDiscoveryNoticeFor` 的 danger 预警；只有 `tone === 'danger'` 才额外调用 `applyOwnKingDiscoveryAlert`。
- 新 helper `apps/web/src/game/kingAlertCamera.ts` 只在实时、非旁观、非回放、有 own base、board 已挂载时执行：
  1. `stopRepeat()` 取消当前 IJKL 连发（第一次 G 的副作用）；
  2. `boardRef.current.recenter(base.x, base.y)` 把镜头拉回自己的王城（第一次 G 的镜头行为）；
  3. `gLatch.clear(); gLatch.press()` 把两按 G 锁存置为“已按一次 G”，下一次 G 只聚焦王城；
  4. 清 `gWaitNoticeIdRef`，不显示“再按 G”提示、不覆盖 danger 预警。
- 不调用 `refocusMovePlan`、不改 selection/focus/plan/routeId/nextSeq、不发送 cancel/move 包：不是第二次 G，也不下令。
- `tone === 'discovery'`（我方发现敌王）不拉镜头、不停连发、不动 G 锁存；readOnly/replaying/无 own base/board 为空时零副作用（原有提示仍显示）。
- 事件回调改为读最新 refs（`playerIdRef`、`gameRef`、`readOnlyRef`、`replayingRef`、`boardRef`、`showNoticeRef`），effect 依赖为空，避免切房/模式后的旧 closure。
- 新测试：`kingAlertCamera.test.ts` 15 项 + `GameView.test.tsx` 接线断言 +51 行；覆盖 danger/discovery、真实 MoveKeyboardController 连发停止、无后续 step、latch fresh/armed 两种下一次 G、旁观/回放/缺 base/board 等。集成后定向 55 tests 通过；`verify:fast` PASS 10.6s（28 tests）。
- 提交：worker `a94b295`（feat）、`bde3ae5`（test）；主线 cherry-pick `a2f8b5f`、`7ae63a5`。

## 3. 工时口径（“能有多快”）

- worker 在 12:53 左右建立 worktree，12:58 已产生两次提交并跑过定向测试；**实现+测试实际约 5 分钟**。
- 之后模型服务端出现 RATE_LIMIT，主线约 13:34 才收到失败通知；cherry-pick、fast、milestone、release 与文档在这个时间之后完成。这段等待是运行时/模型调用问题，不是实现或验证步骤耗时。
- 门禁实测：`verify:milestone` **35.4s**（typecheck 8.9s + 全量测试 12.2s + build 14.2s）；第一次 `verify:release`（配色/AGENTS 阶段）**144.6s**（typecheck 9.1s + 全量测试 11.7s + build 13.0s + E2E 79.6s + perf 22.9s + visual capture 8.2s）；集成王城预警后的最终 `verify:release` **125.3s**。修复 `--tests` 后的 `verify:fast` 定向门禁 **10.6s**。
- 新流程确实把主线的实现文件改动降为 cherry-pick；慢的 E2E/perf/截图只在最后 release 跑一次。本轮必须诚实说明：端到端墙钟时间没有压到 20–25 分钟内，主要因为子代理完成后触发了限流等待；不是 `verify` 本身慢。
- 并行：release 运行期间主线写文档；另一个 worker `king-alert-worker` 在独立 worktree 实现用户追加的“王被敌方发现时镜头拉回王城”，主线随后集成。

## 4. 验证（release 门禁）

### 4.1 配色/AGENTS 阶段（王城预警集成前）

- `pnpm verify:release -- --capture .review-tools/round15/capture.mjs`：**PASS in 144.6s**。
- `pnpm test`：**704/704**（game-core 68、protocol 16、server 130、web 490）。
- `pnpm typecheck`：四包通过。
- `pnpm build`：通过；web CSS 213.68 kB / gzip 37.69 kB，JS 1,104.68 kB / gzip 336.04 kB；server 2.33 MB。
- 真实 E2E：通过，房间 `9Q3Z`。
- 128×128 硬件 perf：通过，房间 `YC92`，AMD Radeon D3D11；空闲/手势/快速拖动 74.97 FPS，long task 0，errors 0。
- 视觉捕获：`test-results/round15-visual/` 8 张 + `capture-report.json`，errors 0。
  - 排行榜 20 行、行高 31px、board scrollHeight=clientHeight=639。
  - DOM 像素：Ladder01 ★26.50 名字紫 RGB(180,21,249)、badge RGB(185,34,249) 白字；Ladder02 ★23.50 名字青绿、badge RGB(3,133,120) 白字；Beta ★19.57 金、Ladder05 ★15.60 红；全部检查的 badge 文字均为 `rgb(255, 255, 255)`。
  - 图例：`0 灰 | (0,1] | (1,5] | (5,10] | (10,13] | (13,16] | (16,20] | >20 彩色`。
- `pnpm test:workflow`：9/9；`verify --tests` 空格分隔回归覆盖。
- 视觉复核：短上下文子代理读取新截图后回报见下（中途曾触发一次 RATE_LIMIT，随后正常返回）。

### 4.2 最终发布门禁（含王城发现预警）

- `pnpm verify:release`：**PASS in 125.3s**（typecheck 8.7s、full test 11.5s、build 12.3s、e2e 66.2s、perf-128 26.5s）。
- `pnpm test`：**721/721**（game-core 68、protocol 16、server 130、web 507；新增 `kingAlertCamera.test.ts` 15 项 + `GameView.test.tsx` 4 项等）。
- 真实 E2E：最终房间 `2H4B`，通过；本次 E2E 不触发发现王城事件，因此预警拉镜头靠单测与 GameView 接线覆盖，未做真实双人首次发现场景的 E2E。
- 128×128 硬件 perf：最终房间 `9AVR`，AMD Radeon D3D11，74.97 FPS，long task 0。
- 集成后的定向测试：55 tests（kingAlertCamera 15、GameView 13、moveKeyboard 24、kingDiscoveryNotice 3）；`pnpm verify:fast -- --tests "apps/web/src/game/kingAlertCamera.test.ts,apps/web/src/components/GameView.test.tsx"` PASS 10.6s，验证了修复后的 `--tests` 路径。

### 视觉复核

- 白字通过：所看四图中 rating badge 的数值与星标都是白字，未见亮底托白字；较亮的绿、青绿、紫、橙底也读得清，小号记录行同样可辨。
- 压深后不脏：色相关系仍鲜明（绿、红橙、品红、紫、蓝）；19.57 由亮金黄变为铜金/赭金，仍明显偏金，未塌成黑灰。
- >20 可区分：Ladder01 ★26.50 紫、Ladder02 ★23.50 青绿，彼此不同，也与下面铜金 19.57、橙、红分开；图例已写“>20 彩色”。
- 布局通过：榜首变长后仍对齐，Beta 高亮行、左侧记录与个人主页无新重叠/裁切/溢出，tooltip 三行完整。轻微代价：深紫、深红与低 rating 压深色较接近，但跨档仍有红橙/粉红/紫蓝过渡，不影响扫读。
- DOM 实证：排行榜 20 行中检查的 badge 文字全部 `rgb(255, 255, 255)`；>20 的 26.50/23.50 分别为紫/青绿。真实观感仍由用户验收。

## 5. 已知取舍与边界

- badge 底色不再等于原始 identity 色：为了固定白字，亮谱色桶被压深；图表/节点保留原始亮谱色。名字文本也仍是可读深色，因此同名 rating 的名字、badge、图表节点可能三个明度不同（同色相）。
- >20 每 +10 转一圈，因此 21、31、41 等可能落在相近色相；这是连续色相环的预期。名称中的两位小数与分档标签仍是主要区分。
- 120 等极端值有确定色，但没有任何 UI 截断；配色计算是 O(1) 加缓存。
- 旧 `blackred` tier 已改名 `over`；任何外部依赖 `tier === 'blackred'` 均需更新。当前仓库内无残留。
- 未做长时间真人试玩；静帧与 DOM 色值不等于用户最终验收。
