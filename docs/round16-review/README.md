# 第十六轮：回到第十三轮分档配色，每档三阶（暗 → 原色 → 亮）

> 后续（2026-12-21）：第十七轮已按用户要求把每档三阶简化为两阶（较暗/较亮），删除“原色”。本文件保留为第十六轮历史记录，见 [docs/round17-review/README.md](../round17-review/README.md)。

基线：`6f500fb`（第十五轮收尾）。日期：2026-12-21。

## 1. 用户要求

“别的规则不变，重新用第十三轮版的配色，但是每档均分三档，分别是暗->原色->亮，改完给我看图。”

- 回到第十三轮六个常规档（青绿/蓝/紫/橙/偏红橙/深红）及其 deep/bright 端点；不再用 CF Spectrum 2000 桶作为 0–20 颜色来源。
- 每个常规档按 **rating 区间**均分三等份，每份一个固定颜色：**暗 → 原色 → 亮**。
- 其他规则不变：0 灰；>20 保持第十五轮动态彩色谱；badge 文字与星标始终白色；`roundRating` 先行；两位小数；名字与 badge 可读；分档语义与曲线交互不变。

## 2. 颜色设计

### 2.1 六个常规档的端点

| 档位 | 区间 | 暗（from） | 原色（中点） | 亮（to） |
|---|---|---|---|---:|
| 青绿 | (0,1] | `#04231f` | `#025047` | `#007d6f` |
| 蓝 | (1,5] | `#06164a` | `#184091` | `#2a69d8` |
| 紫 | (5,10] | `#22055e` | `#5c23a6` | `#9540ee` |
| 橙 | (10,13] | `#4a2000` | `#843800` | `#bd5000` |
| 偏红橙 | (13,16] | `#5a1800` | `#952b07` | `#cf3d0d` |
| 深红 | (16,20] | `#4a0610` | `#901628` | `#d52540` |

- **暗** = 第十三轮 `from` 端点。
- **原色** = 第十三轮 `from` 与 `to` 在 RGB 通道的中点（`mixRatingColor(from,to,0.5)`；smoothstep(0.5)=0.5）。不是新的 hue，也不是 CF 的某个桶。
- **亮** = 第十三轮 `to` 端点。

### 2.2 每档均分三份

对 `value = roundRating(rating)`，常规档 `(lower, upper]`：
`p = (value − lower) / (upper − lower)`：

| p | 子档 | 颜色 |
|---|---|---|
| `p < 1/3` | 暗 `dark` | 暗端 `from` |
| `1/3 <= p < 2/3` | 原色 `original` | 中点 |
| `p >= 2/3` | 亮 `bright` | 亮端 `to` |

- 每个常规档的 rating 跨度三等分，而不是让三色等面积堆叠；低/中/高分数各占 1/3。
- 0 为灰 `#5b636c`；>20 保持动态色相循环（不拆三档）。
- 18 个普通三阶颜色对浅底 `#f7f9fa` 对比 ≥4.60:1、对白字 ≥4.84:1；因此常规档 `name = identityColor = badgeBg = 三阶颜色`，`nameLead = name`，`badgeText = badgeStar = #ffffff`，`badgeEdge = null`，`chartOpacity = 0.12`。
- >20 仍走同 hue/saturation 的可读名字深色 + 白字压深 badge；0 灰白字。

### 2.3 与前后轮的区别

- 第十三轮：每档连续渐变（smoothstep），不是三档离散。
- 第十四轮：换成 CF Spectrum 0.01–20 的 2000 桶连续谱；名字与 badge 分离、badge 自动白/墨字；>20 固定黑红。
- 第十五轮：badge 文字全部白色；>20 动态色相环。
- 第十六轮（本轮）：0–20 回到第十三轮端点，但每档离散成暗/原色/亮三阶；保留第十五轮白字 badge、>20 动态与其余交互。

## 3. 图表与图例

- `ratingColors.ts` 新增 `RATING_BANDS`（六档端点与三阶色）、`RATING_STEP_BANDS`（18 子带，每档 dark/original/bright）、`RATING_STEP_EDGES`（19 边界）、`ratingStepFor` 与 `ratingPaletteDescriptor`。
- `RatingPalette` 保留全部旧字段并新增 `colorName`、`step`、`stepLabel`；`label` 保持中性范围（`0–1`…`16–20`/`20+`），`PlayerLabel` title 变为 `青绿 0–1 · 暗` 这类描述。
- `buildRatingBands` 绘制 18 个三阶子带（加 0 灰零宽基线与 >20 一个带），按可见 y 域裁剪；`RATING_BAND_EDGES` 只给主刻度线用。节点与 active 点用 `identityColor`。
- 图例紧凑分组：前缀「每档 暗 → 原色 → 亮」；`0 灰`；六组 `青绿 (0,1]`…`深红 (16,20]`，每组三个相邻 10px 色块 `data-step=dark|original|bright`，`title`/`aria-label` 带完整主档与三阶名；末尾 `>20 彩色` 用一个渐变小色块。保持 11px 风格，不堆 18 个长标签。
- >20 图表背景仍按一个动态带（取 20.5 的色相），节点与图例体现动态；这是沿用第十五轮的 >20 规则。
- `ratingColorMath.ts` 只保留 >20 所需 `hslToHex`、`contrastRatio`、`accessibleNameColor`、`whiteTextBadgeBg` 与常量；`cfSpectrum.ts` 与 2000 桶表/测试已删除。

## 4. 验证

### 4.1 阶段验证

- worker `rating-steps-worker` 在独立 worktree `.worktrees/rating-steps16`：source `fc54815`、test `5171bcf`；主线 cherry-pick `efd22b3`、`12fa8f7`。
- 定向测试 5 文件 **114/114**（ratingColors 57、ratingColorMath 6、RatingHistoryChart 26、PlayerLabel 3、ProfileShared 22）。
- `pnpm --filter @generals/web test`：54 文件 / **533** tests 通过（worker）。
- worker 的 `pnpm verify:milestone`：PASS 32.8s；全量 **747/747**（game-core 68、protocol 16、server 130、web 533），build 通过。
- 主线 `pnpm verify:fast -- --tests ...`：PASS 10.7s / 114 tests；主线 `pnpm verify:milestone`：PASS 31.4s。
- `pnpm test:workflow`：9/9。
- 视觉捕获：`test-results/round16-visual/` 8 张 + `capture-report.json`，errors 0；top20 中常规档 name 与 badge 底色均相等、所有 badge 文字 `rgb(255,255,255)`；图例 6 组×3 色块正确（DOM computed style 如下）。
  - 青绿 dark `rgb(4,35,31)` / original `rgb(2,80,71)` / bright `rgb(0,125,111)`
  - 蓝 `(6,22,74)` / `(24,64,145)` / `(42,105,216)`
  - 紫 `(34,5,94)` / `(92,35,166)` / `(149,64,238)`
  - 橙 `(74,32,0)` / `(132,56,0)` / `(189,80,0)`
  - 偏红橙 `(90,24,0)` / `(149,43,7)` / `(207,61,13)`
  - 深红 `(74,6,16)` / `(144,22,40)` / `(213,37,64)`

### 4.2 视觉复核（短上下文子代理，主线不读图）

1. 阶梯可辨：橙档 12.80 亮橙 → 12.10 橙 → 11.40/10.70 深赭，偏红橙 15.60 亮朱 → 14.90 红橙 → 14.20/13.50 深赭，逐行看得出暗→原色→亮。深红档榜单只出现暗端 17.00/16.30 与亮端 19.57，缺原色样本；图例仍完整显示六组三色。
2. 暗端可读：暗端名字仍读得清、不糊成正文黑；深红是褐红、橙是赭橙、紫是墨紫，仍带色相；暗端行间及与正文黑的差别较小。
3. badge 清楚：数值与星标白字，深底自然清晰；亮端 12.80 亮橙、15.60 亮朱白字余量最小但仍可读；表头、记录行 badge 同样清楚。
4. 图例整齐：六组各三色块、「每档 暗→原色→亮」、`0 灰`、彩虹 `>20 彩色` 同行对齐、无溢出；色块与文字偏小但可读。曲线区新增细色条后比纯六带略花，节点与 tooltip 仍清楚、无遮挡。

### 4.3 最终发布门禁

- `pnpm verify:release`：**PASS in 122.6s**（typecheck 9.2s、full test 12.3s、build 13.3s、e2e 64.9s、perf-128 22.8s）。
- 全量 **747/747**（game-core 68、protocol 16、server 130、web 533）；build 通过（web CSS 213.90 kB / gzip 37.72 kB，JS 1,105.63 kB / gzip 336.25 kB；server 2.33 MB）。
- 真实 E2E 房间 `TH9L`，通过、errors 0。
- 128×128 硬件 perf 房间 `7ZQY`，AMD Radeon D3D11；三个采样 74.97 / 74.2 / 74.78 FPS 量级（最低 74.2，遠高于 30 FPS 红线），long task 0、errors 0。
- 视觉捕获 8 张位于 `test-results/round16-visual/`，errors 0；截图对应最终代码。图例 DOM 像素与 §2.1 表一致。
- `pnpm verify:fast`（本次集成）：PASS 10.7s / 114 tests；`pnpm verify:milestone`：PASS 31.4s。

## 5. 边界与取舍

- “原色”定义为第十三轮两端 `from/to` 的 RGB 中点（smoothstep(0.5)=0.5），不是第十三轮 `to`，也不是另一个新色相；如用户认为原色应取其他亮度，只需改中点取值。
- 每档按 rating 跨度三等分，不是按三色面积或感知均匀三等分；边界用舍入后的 rating；曲线色带边界用未舍入的精确 1/3、2/3 点绘制，边缘最多 0.005 rating 的视觉差。
- 18 个三阶色对浅底最低 4.596:1（四舍五入 4.60），白字最低 4.854:1（4.85），满足现有可读性阈值；亮端白字余量最小的是橙/偏红橙亮端，仍一眼可读。
- 暗端接近墨色，跨档之间暗端彼此更接近；这是“每档从暗端重新开始”的必然结果。图例分组与分档范围仍提供语义。
- >20 未拆三档、仍动态彩色，这是用户“别的规则不变”的要求；0 仍为单灰。
- 未做长时间真人试玩；颜色观感最终由用户验收。
