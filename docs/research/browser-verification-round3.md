# 第三轮真实浏览器桌面复验：全站暗色 + 编辑器工作台（2026-12-18）

- 范围：用户追加要求「不需要做移动端适配，把全站统一暗色 + 编辑器全屏工作台做完」。**只测桌面 1440×900**，不测手机/390，不做双指 pinch。
- 构建：最终生产构建 web `index-Cx_Qkf71.js`（919.82kB / gzip 280.07kB）+ `index-4pG4HbSu.css`（102.66kB / gzip 21.51kB）、server `apps/server/dist/index.js`；`pnpm typecheck` 四包通过、`pnpm test` **225/225**（game-core 39、protocol 12、server 55、web 119）、`pnpm build` 通过。
- 方法：真实 Chrome（`C:/Program Files/Google/Chrome/Application/chrome.exe`，headless + SwiftShader）＋真实生产 server dist + 真实 WebSocket；主线写的临时 Playwright 脚本 `.review-tools/lead-smoke.mjs` / `lead-interactions.mjs` / `lead-large.mjs`（不入库，验证后已清）＋ dark-theme 代理的 Vite 真机自测 + `node tests/e2e.mjs`。M4 图审另见 `m4-dark-theme-review.md`、`m4-round3-review.md`。
- 结果：**所有本次声明的自动真机断言通过；console issues=0；无 pageerror / console.error / 失败请求**。M4 终审 **8.4/10、无阻断**，B2/B3 均解决。`tests/e2e.mjs` 最终构建再次真实通过（`ok:true`，roomId `GEQS`）。

## A. 全站统一深海军蓝暗色

- dark-theme 真机自测（1440×900，临时 Vite dev + server）：昵称门、大厅、房间（含滚动到投票/设置/聊天底部、模拟预设图锁定态）均深海军蓝；`scrollWidth=1440`，无横向溢出；pageerror / console.error = 0；DOM 计算样式审计未发现浅色背景（仅内联 owner 色头像白字与透明渐变按钮被审计脚本误报，非正文）。4 张原图留在 `.review-tools/dark-theme/`（temp），终图已复制 `docs/visual-review/round3-{lobby,room,room-bottom}.png`。
- 对比度（计算值）：`--muted` 页面 8.69:1 / 面板 7.93:1，`--note` 9.28:1，聊天空态 9.95:1，placeholder 6.02:1，禁用主按钮 6.33:1，禁用次按钮 7.02:1，禁用下拉 6.36:1，主按钮文字 9.75:1，房主金徽章 10.58:1。
- 已按 M4 暗色初复审（7.7/10、B3 解决、无阻断）做非阻断打磨：房间设置 2×2、桌面大厅撑满首屏（`clamp(460px, calc(100vh - 132px), 1100px)`，1440×900 实测 hero/rooms top 108 bottom 876、scrollHeight 900）、hero 字残影（移除无限渐变与逐字 blur，整词 0.4s 入场）、说明小字提亮、聊天空态。
- M4 终审看 10:36 终稿暗色图（`round3-lobby` / `round3-room-bottom` / `room.png` 对照）结论：**B3 已解决**，大厅/房间/编辑器与对局同一深海军蓝语汇；无阻断。非阻断留白类建议见 `m4-round3-review.md`。
- e2e 回归（真实双浏览器 context）：昵称门、创建/加入房间、投票、对局帧、聊天、断线判胜全链路通过（`node tests/e2e.mjs` → `ok:true`、`roomId:GEQS`，截图 `.review-tools/e2e-round3/` temp）。旧的 game/Pixi 画面未改。

## B. 编辑器桌面工作台几何（主线 `lead-smoke.mjs` 真机；1440×900）

| 元素 | 实测 bbox/值 |
|---|---|
| `.editor-workbench` | 1440×900（fixed inset 0，深海军蓝自包含，旧浅色规则不生效） |
| `.editor-stage` | x=244 y=78 w=1156 h=758（client 1154×756） |
| 默认新稿 32×24 `.editor-canvas` | x=358 y=109 **928×696**，在舞台内居中；默认计数 768/0/0/0/0 |
| 左上岛 `.ew-topbar-left` | x=20 y=16 361×46（返回大厅 + 地图编辑器 + 地图名称 input） |
| 右上岛 `.ew-topbar-right` | x=1115 y=16 305×46（宽×高 + 应用 + 发布） |
| 左侧画笔岛 `.ew-palette` | x=20 y=74 216×350（五画笔 + 计数 + 当前画笔规则） |
| 底部 dock `.ew-bottom-bar` | x=471 y=838 498×50（绘制/移动画布 + 清空 + 操作说明） |
| 右侧已发布地图把手 | x=1400 y=378 40×144（抽屉关闭时） |
| body 滚动尺寸 | 1440×900 视口内无横向溢出；console issues=[] |

- 12×9 尺寸按纯函数推算为 72px/格 → 864×648（`editorCellSize` 单测覆盖 4×4 / 8×8 / 12×9 / 32×24 / 64×64 / 128×128）。实际默认新稿切尺寸为 **128×128 → 1024×1024** 见 D。
- 旧选择器保留：`canvas.editor-canvas[role=application]`、`aria-label="地图名称"`、画笔 role=group aria-label=画笔 + aria-pressed、`aria-label=城的初始兵力`、`.editor-publish`、`.editor-feedback success/pending`、`.editor-map-row` 等；画布 `aria-describedby="editor-keyboard-hint"` 指向始终存在的读屏文本（关闭时 1×1、`clip-path: inset(50%)`，文本 312 字）。

## C. 编辑器真实交互（`lead-interactions.mjs`，最终构建）

全部经真实 pointer/keyboard/WS/文件落盘，`issues=[]`：

1. **画笔拖画与计数**：初始 `[768,0,0,0,0]`；选「山」在 (2,2)→(4,2) 真实拖动 3 格 → `[765,3,0,0,0]`；选「城」时 `input[aria-label="城的初始兵力"]` 可见（值 45）；点城/王城/海洋各一格、空地右键擦一格 → `[762,3,1,1,1]`（此轮含键盘多画一格山）。
2. **真实键盘**：聚焦 canvas → `ArrowRight` → `Space` 落笔（当前山）→ `[764,4,0,0,0]`；随后右键擦一格山、加城/王城/海洋 → `[762,3,1,1,1]`。
3. **发布**：名称填「暮色群岛」→ 点 `.editor-publish` → `.editor-feedback.success` 文本 `已发布《暮色群岛》 · 32×24 · 城 1 · 王城 1 · 山 3 · 海洋 1 · 空地 762`；按钮 `已发布 ✓`、disabled、带 `published` class；`/api/maps` 返回该图（id 示例 `MBR94B2`，宽度 32 高度 24）；`MAP_STORE_FILE` 文件存在且落盘。截图（上一等价运行，地图 ID/计数略不同）：`round3-editor-painted.png`。
4. **同名拒绝 + 不重复 toast**：继续改一格 → 按钮变 `发布为新地图`、`.editor-feedback.pending`=1；点发布 → 全页 `.toast.error-toast` **count=1**，文本 `已有同名地图，请换个名称后再发布`；`/api/maps` 仍 1 张。被 M4 审阅的 `round3-editor-painted.png` 是上一等价运行（当时计数 763/2/1/1/1）；最终含键盘的运行计数为 762/3/1/1/1，二者同一最终构建、同一已发布状态。
5. **操作说明弹层**：点「操作说明」→ `#editor-keyboard-hint` 可见、`aria-expanded=true`；按 Esc → `aria-expanded=false`、元素回到 1×1 且 `clipPath: inset(50%)`、文本 312 字仍供 `aria-describedby` 读取。图 `round3-editor-help.png` 是打开态。
6. **地图库抽屉 + 载入副本**：点右侧把手 → `.ew-drawer` 打开，`.editor-map-row` 1 行（`暮色群岛 / 32×24 · 12/18 10:52 / 载入`），有刷新/关闭/说明；点载入 → 真实 `confirm('当前草稿有未发布的修改，载入《暮色群岛》会覆盖它。仍要载入吗？')` → 接受后名称变 `暮色群岛 副本`，未覆盖原图。图 `round3-editor-drawer.png` 为打开态（含已发布条目；M4 审阅的图是 10:50 等价运行）。
7. **清空二段确认 / 返回大厅脏稿 confirm / 尺寸缩小确认**：逻辑与单测沿用上一轮（`clearArmed`、`shouldConfirmLeave`、`shouldConfirmResize`），代码未改语义；本轮真机逐项点验的是「载入覆盖 confirm」，三者未另做单独真机断言，列为边界。

## D. 128×128 大图滚动/平移/落笔（`lead-large.mjs`，最终构建）

- 改尺寸 128×128 + 应用 → canvas aria `地图画布，128×128 格；当前模式：绘制`，canvas **1024×1024**；stage 1156×758（client 1154×756），scrollSize 1154×1048 → 纵向可滚 292px。
- 鼠标在舞台滚轮 → `scrollTop 0 → 292`。
- 切「移动画布」→ 真实拖动（在 max 位置向下拖）→ `scrollTop 292 → 178`，模式=`移动画布`，未落笔。
- 切回「绘制」选山，在可见区域点击 → 计数 `16384格 / 0山` → `16383格 / 1山`（平移后坐标换算正常）。
- `issues=[]`。截图 `round3-editor-large.png`（128×128 落笔后）。
- 初测时拖动方向恰好在 max 位置继续向外（0 变化），随后改为向回拖动确认 292→178，非产品问题。

## E. 视觉终审（显式 `workbuddy / minimax-m4`）

- 初复审仅看 4 张暗色图：**7.7/10，B3 全站暗色已解决，无阻断**（`docs/research/m4-dark-theme-review.md`）。其非阻断建议中，设置 2×2 / 大厅撑满 / hero 残影 / 小字对比 / 聊天空态已采纳；“删重复标签、昵称门垂直微调”未做。
- 终审（`m4-round3-review.md`，6 张 1440×900 终稿图：lobby、room-bottom、editor-painted、editor-drawer、editor-help、editor-default）：**8.4/10（上轮 7.8），无阻断；B3 已解决；B2 达标**——“地图是主体，工具全漂浮，克制高级的桌面工作台；画笔计数/toast/抽屉/help 均可读”，不再定位于表单。非阻断 3 条：右侧抽屉竖排文字挤、单字堆叠；大厅纵向留白偏多（hero 单字与空房间列）；空地格与画布底色对比略低。均未阻塞交付，如实保留为后续可做项。
- 诚实边界：M4 只审 1440×900 静态图，不证明交互/动态/性能；不审移动端（用户已明确不做）。

## F. 终图清单（`docs/visual-review/`）

- `round3-lobby.png`、`round3-room.png`、`round3-room-bottom.png`（暗色终稿；room-bottom 含投票/设置/聊天底部；`room.png` 为 M4 未强制审的补充）
- `round3-editor-default.png`（默认新稿空白工作台）
- `round3-editor-painted.png`（32×24 已发布成功态+成功 toast，M4 主图）
- `round3-editor-drawer.png`（地图库抽屉，含已发布条目）
- `round3-editor-help.png`（操作说明弹层）
- `round3-editor-large.png`（128×128 平移后落笔）

## G. 未覆盖 / 边界

- 用户明确不做移动端：本次不测 390 窄屏、不测双指 pinch；旧窄屏样式仍留在 CSS 中，未作为验收门。
- 无长时间真人试玩/跨机器性能；所有浏览器为 headless SwiftShader；静帧不能证明动效与手感。
- 旧编辑器移动端长按/触屏平移提示文案仍在新 UI 的 title 中残留（桌面验收范围外）；`clear` 二段、返回大厅脏稿、缩小确认仅单测/旧版真机覆盖，本轮未重新逐项点验（见 C-7）。
- M4 非阻断 3 条（抽屉把手竖排、大厅留白、空地/底色对比）与初复审两项（重复标签、昵称门垂直）未做，留作后续。
- 旧 `.editor-*` 浅色 CSS 规则仍在 `styles.css` 历史区（被新 `.editor-workbench` 覆盖、不生效）；没有迁移为纯 token 的编辑器样式（新 `editor/editor.css` 自包含），不影响当前页面但会增加未来维护成本。
