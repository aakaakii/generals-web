# 第十七轮：每档两阶（较暗 → 较亮）

> 后续（2026-12-21）：第十八轮已按用户给的 8 色参考表改为每 2 分一档，取消深浅阶；`>16` 动态彩色并逐字延迟。本文件保留为第十七轮历史记录，见 [docs/round18-review/README.md](../round18-review/README.md)。

基线：`515f23f`（第十六轮收尾）。日期：2026-12-21。

## 1. 用户要求

第十六轮把每档分成暗 → 原色 → 亮三阶后，用户说：“算了，只分两份吧，较暗和较亮。”

- 因此保留第十六轮的第十三轮六档端点与配色族，把每档三阶简化成两阶：**较暗 / 较亮**。
- 0 灰、>20 动态彩色、白字 badge、两位小数、`roundRating` 先行、图表交互等其余规则不变。

## 2. 颜色规则

每档 `(lower, upper]`，`value = roundRating(rating)`，`p = (value − lower) / (upper − lower)`：

| p | 阶 | 颜色 |
|---|---|---|
| `p < 0.5` | 较暗 `dimmer` | 第十三轮 `from` 端点 |
| `p >= 0.5` | 较亮 `brighter` | 第十三轮 `to` 端点 |

- 原色（RGB 中点）删除；不再有 `original` 阶。
- 六档端点：
  - 青绿 `#04231f → #007d6f`
  - 蓝 `#06164a → #2a69d8`
  - 紫 `#22055e → #9540ee`
  - 橙 `#4a2000 → #bd5000`
  - 偏红橙 `#5a1800 → #cf3d0d`
  - 深红 `#4a0610 → #d52540`
- 常规档 `name = nameLead = badgeBg = chartBg = identityColor =` 对应端点色；`badgeText = badgeStar = #ffffff`，`badgeEdge = null`，`chartOpacity = 0.12`。
- 0 仍灰 `#5b636c`；>20 仍动态色相 `hue = 408 + (rating − 20) × 36`（S95、L59），不拆两份；>20 名字/badge 继续走可读派生。

## 3. 图表与图例

- `RATING_STEP_BANDS` 现为 **12 个子带**，`RATING_STEP_EDGES` 13 边界：`[0, 0.5, 1, 3, 5, 7.5, 10, 11.5, 13, 14.5, 16, 18, 20]`。
- `RatingStep = 'dimmer' | 'brighter'`，`RatingStepLabel = '较暗' | '较亮'`；`RatingColorBand` 字段改为 `dimmer/brighter`，删除 `original`、`mixRatingColor`、`smoothstepUnit`。
- 图表色带为 12 子带（+ 0 灰零宽与 >20 带），节点/active 仍用 `identityColor`；`ratingBandLabel` 输出如 `青绿 (0,1] · 较暗`。
- 图例保持六档分组，每组 **2 个** 10px 色块（`dimmer/brighter`，`title`/`aria-label` 如 `青绿 (0,1] · 较暗/较亮`），前缀「每档 较暗 → 较亮」；保留 `0 灰` 与末尾渐变 `>20 彩色`。
- `PlayerLabel` title 如 `青绿 0–1 · 较暗` / `青绿 0–1 · 较亮`。

## 4. 验证

- worker `rating-two-step-worker` 在独立 worktree `.worktrees/rating-steps17`：source `6e2724d`、test `005faf3`；主线 cherry-pick `db28a1b`、`887387e`。
- 定向 5 文件 **107/107** 通过（ratingColors 50、ratingColorMath 6、PlayerLabel 3、RatingHistoryChart 26、ProfileShared 22）；主线 `verify:fast` PASS 13.1s。
- 全量 **740/740**（game-core 68、protocol 16、server 130、web 526）；`pnpm verify:milestone` PASS 36.0s，typecheck/build 通过（web CSS 213.90 kB，JS 1,105.24 kB）。
- 真实截图 `test-results/round17-visual/` 8 张 + `capture-report.json`，errors 0；所有检查的 badge 文字纯白；图例六组各两个色块，DOM 颜色与六个端点逐一一致。
- 业务行为/交互未改，仅 rating 颜色、title 描述与图表图例；白字 badge、0 灰、>20 动态、两位小数、键盘、王城预警等沿用原实现。

## 5. 边界与取舍

- 两阶中点按 `p < 0.5 → 较暗，p >= 0.5 → 较亮`，中点归较亮；先 `roundRating`，因此如蓝 2.99 较暗、3.00 较亮，橙 11.49 较暗、11.50 较亮。
- 删除“原色”后，两阶直接使用第十三轮的 from/to 端点，对比更明确，档内只有一次跳变。
- 18 个端点对比：对浅底最低 4.596:1、白字最低 4.854:1，均达标；>20 仍用动态可读派生。
- 本轮是小改，按用户反馈不再额外做子代理视觉评审或重复发布门禁；已用实机截图与 computed style 核对，最终观感由用户验收。
