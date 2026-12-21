# 第十三轮：记录、主页、键盘与配色

> 后续（2026-12-21）：第十四轮已按用户确认改为 CF Spectrum 混合配色，0–20 的同档渐变被连续谱取代。本文件保留为第十三轮历史记录，见 [docs/round14-review/README.md](../round14-review/README.md)。

基线：`31d05d6`（main）。本轮日期：2026-12-21。验收尺寸：桌面 1440×900，不要求移动端。

## 1. 用户要求

1. 主页记录不再固定把 `rk1` 标成蓝色：页面主人 rk 蓝，当前登录且在该局的访客 rk 绿，自己的主页只蓝；大厅只把当前登录用户的 rk 标绿。
2. 大厅左房间、右艺术字 + 排行榜；房间与排行榜都不内滚，整页滚动；已结束房间一人一行；排行榜前 20、紧凑、自己整行浅底无外圈。
3. 比赛历史参与者可点进个人主页；A → B → 返回 A 保留已加载分页和滚动。
4. Rating 曲线不常驻首尾数值；靠近数据点高亮，tooltip 显示当前 rating、较上一场增量，邀请码影响额外单列；首点和 200 场窗口首点不伪造上一场。
5. 键盘：取消 Space 与旧方向键移动；AWSD 单步且长按只一步；上下轴/左右轴各保留最后按下，松开回退；IJKL 新按下立即一步，随后按 N/s 连发；双轴每拍交替、总速率 N/s；Shift+AWSD/IJKL 只移焦点不下令，Shift 中途按下/松开取消当前连发；G 第一次只镜头回看王城，无其他操作再按聚焦王城，不下令；连发速率默认 10、可调，与渲染强度共用齿轮菜单，仅本地 `localStorage`。
6. 王城候选按颜色分组，候选色不能与塔色或玩家色相同。

## 2. 实现摘要

### 大厅

- `LobbyView.tsx` / `RatingLeaderboard.tsx` / `lobby-room.css`：`.lobby-dashboard` 两栏，右栏 `.lobby-side` 包 `Wordmark` 与排行榜；取消固定高度和内部滚动。
- 排行榜只取前 20，扁平行高 31–32px；自己的整行浅底，不加外圈；前 20 外自己用 footer 显示真实名次。
- 已结束房间每位参与者一行；`PlayerLabel` 包按钮进入公开主页；大厅 `rk` 只把当前登录用户标绿，不再有 `is-rk1` 规则。

### 个人主页与 Rating 曲线

- `ProfileShared.tsx` / `ProfileView.tsx` / `PublicProfileView.tsx` / `profileNavigation.ts`：rk 身份统一由 `rkIdentityFor(userId, ownerId, viewerId)` 决定。主人优先蓝，当前登录且非主人绿，其余中性。自己的主页 `viewerId === ownerId`，所以只蓝。
- 路由 trail 保存 `{userId, scrollY}`；返回时恢复滚动；分页缓存按 userId 保存；登出清缓存。
- 刷新窗口超过一页（>10 场新对局）时，不丢弃旧 keyset 页：`fillProfileRefreshGap` 沿独占 `before` 游标补齐缺口，旧页留在屏上，避免滚动高度被瞬间夹断。旧实例卸载/登出后递增请求代次，迟到请求不再写模块缓存。
- 管理员从任何 profile 路由走顶栏“后台”都保留 `profileTrail`，后台返回回到原主页；重复点顶栏后台不重置。
- `RatingHistoryChart.tsx`：删除首尾常驻 `.rating-chart-value` 与原生 `<title>`；透明可聚焦 `.rating-chart-hit`（role slider）覆盖绘图区，按最近 x 选点；支持 ←/→/Home/End/Esc；自定义 tooltip 显示当前 rating、较上一场、邀请码（若影响可见）、本场；首点或截断窗口首点不伪造“上一场”。reduced-motion 下关闭动画。
- 舍入统一到 `ratingColors.ts` 的 `roundRating`（半厘 `1.005 → 1.01`），tooltip、个人主页、大厅 delta 一致。

### Rating 同档深 → 亮（用户追加）

用户要求把同一 rating 档内的深 → 亮对比改得更激进。`BANDS` 的六个常规档端点改为：

| 档位 | 深端 | 亮端 | 端点对比 |
|---|---|---|---:|
| 青绿 (0,1] | `#04231f` | `#007d6f` | 3.29:1 |
| 蓝 (1,5] | `#06164a` | `#2a69d8` | 3.37:1 |
| 紫 (5,10] | `#22055e` | `#9540ee` | 3.39:1 |
| 橙 (10,13] | `#4a2000` | `#bd5000` | 2.88:1 |
| 偏红橙 (13,16] | `#5a1800` | `#cf3d0d` | 2.76:1 |
| 深红 (16,20] | `#4a0610` | `#d52540` | 3.15:1 |

- 同一档仍用 smoothstep 插值，但端点从原来的约 1.07–1.54:1 提升到 2.76–3.39:1。
- 所有插值点对亮色面板 `#f7f9fa` 的对比度最低 4.60:1；badge 白字最低 4.85:1。亮端受浅底可读性约束，没有为了拉大跨度牺牲文字对比。
- 黑红档 (>20) 仍保留“首字墨黑 + 红字”和更黑的曲线背景；其红字与深红高档同为 `#d52540`，不再另设亮红端点（再亮会低于 4.5:1）。
- `ratingColors.test.ts` 新增同档端点对比 ≥2.5:1 的回归测试。

### 键盘与设置

- `moveKeyboard.ts` 的 `MoveKeyboardController`：AWSD 单步；IJKL 新按下立即一步，随后按速率连发；每轴保留按下栈，松开回退到该轴最后仍按住的键；双轴按 `lastAxis` 交替；Shift 只移焦点并取消当前连发；`full` 暂停但不推进轴；`blocked`（山、边界、无焦点）与 `disconnected` 停止连发；`closed` 回执也停止下单连发。
- 计时改为单调时钟 deadline：首拍在按下后一个周期，step 执行耗时从下一次 delay 中扣除；主线程长时间阻塞后跳过积压拍，不突发补拍。默认 10，范围 1–20。
- `GameView.tsx`：顶层 `if (event.repeat) return;` 避免 OS 自动重复清掉 G 锁存或打断 IJKL；G 第一次只回镜头并提示，第二次才聚焦王城；任何非移动操作（Q/R/C/±、滚轮、失焦、指针、切房、菜单、聊天）清锁存并撤掉“再按 G”提示；复盘中后台 live 回执不干扰复盘巡视连发；按钮不再吞掉 Space/Enter，聚焦按钮激活时可停止连发；只读提示统一为 AWSD/点击跳转。
- `QualityMenu.tsx` / `quality.ts`：齿轮菜单两组“渲染强度”“连续移动”，默认 10、滑杆 + 步进器、仅本机 `generals-continuous-move-rate`；打开后 rAF 把焦点移入首个控件。

### 王城候选色组

- `packages/game-core/src/colors.ts` 统一 16 个玩家/塔色；`apps/server/src/config.ts` 再导出；`apps/web/src/editor/baseColors.ts` 保存 9 个候选色（古金 + 8 个分组色），与塔/玩家色无交集。
- 新候选色：古金 `#72622f`、朱砂 `#86423a`、赭石 `#8d5a36`、苔绿 `#566f4e`、石青 `#326a70`、黛蓝 `#35628c`、靛青 `#3a3f70`、紫檀 `#5c3764`、胭脂 `#8f5068`。
- `baseColors.test.ts` 用 CIEDE2000 / CIE76 校验候选对、候选↔16 塔色的最小距离与亮色对比度；`config.test.ts` 锁定全部 16 个玩家色顺序。
- `MapPreview.tsx` / `mapEditorRenderer.ts` 王冠改为实色象牙 + 深色描边，深色候选格上不再依赖细浅边；`TILE_COLORS.Base` 改为 `baseColorHex(0)`，去掉旧亮黄分叉。
- 编辑器候选色块放大为 3×3、每格显示名称；选中/焦点环改用更深的 `--ew-accent-ink`。
- `MapPreview` 公开投影用 `projectPreviewTile` 把 `Base` 候选全部投影成 `Empty`，不显示候选位置或分组色；`MapPreview.test.ts` 新增公开投影回归测试。
- `docs/map-format.md`、`AGENTS.md`、`MapEditorDock.tsx`、`MapEditorPalette.tsx` 旧“默认黄色/未染色”文案改为“不分组（古金）/候选分组色”。

### 视觉收尾

- 顶栏 sticky 增加不透明顶盖（`topbar::before`），并把顶栏底色改为不透明渐变，修复滚动时标题/排行榜首行从顶栏上方缝隙透出。
- 设置菜单字号、对比度与宽度微调；底部说明缩短，避免“标签”被拆成两行。
- Rating tooltip 日期/名次行与图例字号略增；邀请码负数用更深的红色。

## 3. 审查发现与修复

### 键盘（DeepSeek 只读对抗审查）

- 被挡/边界时 `ignored` 继续无限重试 → `StepOutcome` 增加 `blocked`，`planMove` 的 ignored 映射为 blocked，首次和后续拍都停表。
- G 锁存被按住键的 OS repeat 清掉 → handler 顶层忽略 repeat。
- 计时器 step 耗时累积漂移 → 注入单调时钟，按 deadline 计算 delay；测试覆盖 8ms step 仍 20 拍/秒。
- 复盘时后台 live 回执误停复盘连发 → `replayingRef` 分支先于 `stopRepeat`。
- G 提示陈旧 → `clearGWait` 同时清锁存与提示 ID。
- `closed` 终局回执不停连发 → 与 blocked 一起停（复盘例外保留）。
- 滚轮缩放不停连发 → 滚轮也 stopRepeat。
- 聚焦按钮 Space/Enter 被 `stopPropagation` 吞掉 → 移除守卫，原生激活保留，事件冒泡到全局停连发。
- `full` 暂停仍推进 `lastAxis` → 冻结轴；新按 IJKL 立即步为 full 时也不推进。
- 设置对话框打开后焦点留在齿轮 → rAF 移入首个控件。
- 只读提示 WASD → AWSD；点击与单步分开描述。

### 个人主页 / 曲线（DeepSeek 只读对抗审查）

- 高：卸载后的“加载更多”迟到返回仍写模块缓存，覆盖新实例；登出后还会写回缓存 → 卸载 cleanup 递增 `requestSeq`，迟到请求不 commit。
- 高：管理员从公开主页走顶栏“后台”丢 `profileTrail` → `openAdmin` 从任何 profile 路由保留 trail；重复点后台不再重置。
- 中：离开期间新增 >10 场，返回时旧 keyset 页被重置、滚动被高度夹断 → `fillProfileRefreshGap` 保留旧页并补齐缺口；旧页在屏上，滚动锚定。
- 低：tooltip 半厘舍入与全站不一致 → 共享 `roundRating`。
- 低边界：补洞超过 100 页返回 null 时 loading 不复位 → 已补复位与错误提示。

### 配色 / 预览（DeepSeek 只读审查）

- 中：深色候选格上王冠内线对比仅 1.51–2.61:1 → 实色象牙填充 + 深描边。
- 中：旧“默认黄色/未染色”文案 → 古金/候选分组色，并说明与玩家/塔色无关。
- 低：候选间最小 ΔE 余量小 → 保持测试阈值并记录；色块放大 + 名称显示提升实机辨识度。
- 低：编辑器选中/focus 环对比不足 → 改用 `--ew-accent-ink`。
- 低：`config.test.ts` 只锁前 8 色 → 锁全部 16 色顺序。
- 低：`TILE_COLORS.Base` 旧亮黄 → 改走 `baseColorHex(0)`。
- 低：公开投影缺回归测试 → 新增 `projectPreviewTile` 与公开投影测试。

### 视觉（短上下文子代理，主线不读图）

- 首轮：滚动后顶栏上方约 12px 缝隙露出列表标题/排行榜首行，顶栏半透明透字；设置菜单刻度小且“标签”拆行；编辑器候选色块小、首几枚金/赭/棕接近，画布为空无法看王冠。
- 修复后复核：顶栏缝隙与透字消失；设置菜单可读、换行自然；编辑器 9 个候选落图、九顶浅色王冠清楚，3×3 名称色块与“城”图标可区分；rating tooltip 三行仍完整不遮挡。
- 视觉子代理一度把“名字/★徽章按 rating 着色”误读成 rk 身份色；已用 DOM 逐行核对：公开页 Beta 的 `rk` 始终 `is-owner` 蓝、Alpha 始终 `is-viewer` 绿；自己页 Beta 的 `rk` 蓝、Alpha 中性灰，无 `is-viewer`。名字/★仍按 rating 档位着色，是既定设计。
- 用户追加“同档深 → 亮更激进”后已提高六档端点跨度并重拍截图；最终视觉复核见下。
- 最终梯度复核：同档深 → 亮已明显拉开（深红档从近黑酒红到鲜红，紫档从墨紫到亮紫，阶梯一眼可辨）；低端仍能读、仍带色相，高端亮红/亮紫/亮橙在浅底清楚，badge 白字与星标不发虚。轻微新现象：每个档位边界会重新拉亮，跨档时会出现“同档向下渐暗、跨档又跳亮”的节奏，暗端偏黑棕/黑红；这是激进同档渐变的取舍，不影响阅读。

## 4. 最终验证（2026-12-21）

- `pnpm typecheck`：四包通过。
- `pnpm test`：**691/691** 通过（game-core 68、protocol 16、server 130、web 477）。
- `pnpm build`：通过（server 2.33 MB；web CSS 213.68 kB / gzip 37.69 kB，JS 1,103.10 kB / gzip 335.43 kB）。构建时需把 `TEMP/TMP` 指向工作区内临时目录；临时目录不入库。
- 真实 E2E：`node tests/e2e.mjs` 通过，房间 `PNZG`，10 张截图，浏览器错误 0。覆盖设置默认 10/改 12/localStorage/刷新持久化/减回 10、两栏布局与无内滚、AWSD 单步、Shift 只移焦点、IJKL 连发、G 两次、已结束记录一人一行、rk 蓝绿、记录跳主页与返回滚动、曲线 tooltip 与邀请码行。
- 硬件性能：`node tests/perf-128.mjs` 通过，房间 `37WJ`，128×128，AMD Radeon D3D11；空闲/手势/宽视野快速拖动均 74.97 FPS，long task 0，网络 0，浏览器错误 0。
- 视觉捕获：`test-results/round13-visual/capture-report.json` 与 8 张 PNG。报告数值：排行榜 20 行、自己行 1、已结束记录 10、`boardScrollHeight = boardClientHeight = 639`、行高 31px；Alpha footer“你 · 第 26 名”；公开主页 owner 10 / viewer 10；自己主页 owner 10 / viewer 0；编辑器 9 个色块；tooltip 文本 `rating 11.63 · 较上一场 -0.50 · 邀请码 -1.00 · 本场 +0.50`。
- 最终截图：`test-results/round13-visual/round13-{lobby-beta,lobby-ended,settings,lobby-alpha-footer,public-profile,rating-tooltip,own-profile,editor-palette}.png`。图片只交给短上下文视觉子代理查看，不读入主线。
- 测试稳定性：`apps/server/src/room.test.ts` 的两个断言依赖随机地图是否在开局留下 pending 的 king-discovered 事件；测试夹具现在在替换棋盘/断言纯收入 tick 前清掉 pending 事件，连续 12 次 room.test 通过。

## 5. 边界与未做

- 未做移动端适配；未做长时间真人试玩；性能为本机 AMD D3D11 单次受控样本，不等于跨机保证。
- 视觉子代理只做静态截图复核；动效手感与真实长时间使用仍需用户验收。
- 黑红档 (>20) 的红字端点受浅底 4.5:1 约束，没有继续提亮；若用户希望黑红档也做更极端的渐变，需要先决定是否允许降低小字对比度或改用描边/底色方案。
- `.tmp-*` 日志、`test-results/`、`.review-tools/` 与运行数据库均不入库。
