# 第十八轮：参考表八档配色 + >16 动态彩色逐字延迟

基线：`ff01b17`（第十七轮收尾）。日期：2026-12-21。

## 1. 用户要求

用户给出 8 色参考表并说：“也不要深浅了，就改成按这个来。八个区间对应 (0,2],(2,4],(4,6] 等等等，以此类推。>16直接动态彩色，注意每个字母分别用不同delay。用最快速度完成，给我截图看看，包括主页。”

## 2. 配色

- 0 保持灰 `#5b636c`。
- 每 2 分一档，共八档，raw 严格用参考表：
  - `(0,2]` 翡翠绿 `#2DDD7C`
  - `(2,4]` 电光青 `#16E0F3`
  - `(4,6]` 极光蓝 `#1C7EF5`
  - `(6,8]` 深紫晶 `#963AF2`
  - `(8,10]` 洋红 `#F435E1`
  - `(10,12]` 猩红 `#F62839`
  - `(12,14]` 熔焰橙 `#F96521`
  - `(14,16]` 耀眼金 `#FAD233`
- `>16` 直接动态彩色，不再按 rating 分段。
- 先 `roundRating` 再分档：16.00 仍是耀眼金，16.01 起为动态彩色；1.995→2.00 属翡翠绿，2.005→2.01 属电光青。
- raw 原色用于图表色带、节点、图例/身份标记；名字用同色相、浅底 4.5:1 的可读色；badge 底色同色相压到白字 4.5:1，`badgeText/badgeStar` 仍固定 `#ffffff`。这是为了满足“白字可读”，不是新的分档。

## 3. >16 动态与逐字 delay

- `PlayerLabel` 对 `tier === 'over'` 的名字拆成逐字母 `span.player-label-letter`，每个字母：
  - 静态回退色按序取 8 个可读彩色（也是 reduced-motion 的静态多色）；
  - `animation: rating-over-letter` 在 8 个可读彩色间循环；
  - 内联 `animation-delay: -index * 0.28s`（负延迟错开相位，如 Beta 为 `0s / -0.28s / -0.56s / -0.84s`），不是整名同步。
- badge 用 8 个白字可读底色的横向渐变并流动（`rating-over-badge`），白字保持清楚。
- 图表 >16 带与节点用 raw 八色做 `fill` 动画；节点也按 index 错开 delay；图例 `>16 彩色` 用渐变条。
- `prefers-reduced-motion` 下停止所有新动画，保留静态多色字母/渐变，不影响可读性。
- 首页 `GENERALS` 的逐字动效与 delay 未改，保留原实现。

## 4. 实现与验证

- `ratingColors.ts`：`RATING_BANDS` 8 档、`RATING_BAND_EDGES [0,2,4,6,8,10,12,14,16]`、raw/name/badge 三套色、`getRatingPalette`、`ratingPaletteDescriptor`。删除旧三阶/两阶 step API 与 `>20` 色相函数。
- `RatingHistoryChart.tsx`：8 个 raw 色带 + 0 灰零宽 + >16 动态带；图例 `0 灰` + 八档 + `>16 彩色`。
- `PlayerLabel.tsx` / `auth-profile.css`：逐字渲染与动画、badge 流动、图表动态与 reduced-motion。
- 本地全量 web 测试 **484/484** 通过；`tsc --noEmit` 通过；web build 通过；实机截图 `test-results/round18-visual/` 8 张 errors 0。
- DOM 核对：top20 覆盖八档全部颜色 + 0 灰 + >16；所有 badge 文字 `rgb(255,255,255)`；Beta 四个字母 computed `animation-delay` 为 0/-0.28/-0.56/-0.84s、animationName `rating-over-letter`，badge animationName `rating-over-badge`。
- 未跑完整 E2E/perf（小改，用户要求最快出图）；视觉最终由用户验收。

## 5. 提交

- source `c008112`、test `da1e2e4`；文档随后提交并 push `origin/main`。
