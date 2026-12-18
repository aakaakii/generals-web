# 第三轮：全站统一暗色 + 地图编辑器工作台（2026-12-18）

## 1. 用户追加要求与范围

用户：「不需要做移动端适配，把你最后说的那几版做完把」。接着第二轮末尾的建议，本轮做两版：

1. **全站统一深海军蓝暗色**：解决 M4 的 B3（原先昵称门/首页/对局暗，大厅/房间/编辑器浅色，像四个产品）。
2. **地图编辑器重排为“全屏画布 + 漂浮工具岛”的桌面工作台**：解决 M4 的 B2（原先地图是“表单里的一行”，12×9 只占屏幕 <5%）。

用户明确**不做移动端适配**：本轮只以桌面 1440×900 验收，不测 390/手机、不做双指 pinch。旧窄屏 CSS 仍保留在仓库，但不是本轮验收门。

实现由两位并行子代理完成（`dark-theme`：仅 `apps/web/src/styles.css`；`frontend-ui`：`MapEditorView.tsx`、新 `editor/editor.css`、`editor/mapEditor.ts` 常量/测试、`App.tsx`、`Icon.tsx`），主线负责前序决策、集成、全量自动化、真机复验、M4 终审与提交。没有互相等待：dark-theme 完成即冻结，编辑器独立落盘；后续接缝与截图由主线统一真机验收。

## 2. 改了什么

### 2.1 全站暗色（`apps/web/src/styles.css`，+770/−18 行）

- `:root` 改 `color-scheme: dark`，建立深海军蓝语义 token：页面 `#040a14 → #07111f → #0a182b`，面板 `rgba(10,23,40,.82)` / 强面板 `.94`，线 `rgba(139,178,219,.16/.28)`，文字 `#e8f1fb / #b8c9dd / #8ea4bf / #a8bdd5`，强调青 `#5fe3f5`，成功/提示/错误/金色暗色变体。body 改为近黑蓝渐变；隐藏浅色氛围球；背景仅低对比点阵/细网格。
- 覆盖区从 `styles.css` 末尾 `Dark theme (2026-12-18)` 起，规则限定 `.app-shell` / `.name-prompt`（不碰 `.game-screen`、`.pixi-host`、`boardExtras.css`、Pixi 画布、owner 色）。覆盖：顶栏/品牌、流程步骤、房间号、昵称输入/在线状态、大厅 hero 与面板、创建/加入、空态、所有输入/select/按钮、房间页玩家卡/投票/设置/预设图禁用/地图选择/聊天/通知/徽章/toast、昵称门卡片。**发光只留在对局画布**；这里靠明度层级、1px 细边与留白。
- 按钮层级：主按钮亮青底深字；次按钮深蓝+描边；ghost 描边；disabled 为可读的灰蓝（不再像主按钮）。语义色暗色变体（绿/琥珀/红/金）。
- 暗色初复审后的非阻断打磨：房间设置 4 项 2×2 整齐；桌面大厅两列撑满首屏（`clamp(460px, calc(100vh - 132px), 1100px)`，实测 1440×900 两列 top 108 / bottom 876，scrollHeight 900）；hero 字残影根因修复（去掉逐字 blur 入场 + 无限背景渐变动画，改为整词 0.4s 静态渐变）；说明小字提亮；聊天空态加虚线框+文案居中；发送按钮补“发送”文字（纯 CSS `::after`，逻辑未改）。
- 有意保留：对局 HUD/结算卡本已暗色未改；玩家头像白字来自内联 owner 色，保留；hero `GENERALS` 渐变字面保留。旧 `.editor-*` 浅色规则保留在历史区，被新 `.editor-workbench` 自包含样式覆盖、不生效（未来可清理，不影响当前）。

### 2.2 地图编辑器重排（`MapEditorView.tsx` 重写外观/状态，新建 `apps/web/src/editor/editor.css`）

- 根：`<div className="editor-workbench editor-grid">`，`position: fixed; inset: 0; z-index: 1` 的整视口深海军蓝工作台，自包含 `--ew-*` 变量，不读旧浅色规则；`App.tsx` 在编辑器打开时直接早返回该视图（不渲染顶栏/大厅），仅保留错误 toast；`Icon.tsx` 新增 `help`/`close`。
- **地图为主体**：`.editor-stage` 全宽大舞台（1440×900 时 x244..1400 / y78..836，1156×758）；画布按可用宽高同时 fit、上限 72px/格、居中并带世界外框/刻度。默认新稿 32×24 → **928×696**；12×9 → 864×648；64×64 → 704×704；128×128 → 1024×1024 溢出舞台可滚轮/平移。`EDITOR_CELL_LIMITS = { min: 8, max: 72, stageChrome: 48 }`，`editorCellSize` 纯函数与单测相应更新。
- **漂浮工具岛**（半透明深色底 + 1px 细边，不重阴影）：
  - 左上 `ew-topbar-left`：返回大厅（保留脏稿 confirm）+“地图编辑器”+ 名称输入内联；
  - 左侧 `ew-palette`：五画笔竖排（色标/图形 + 名称 + **该地形实时格数**，把统计 chips 合并进画笔；选中青描边；城选中显示初始兵力 1–9999 输入；当前画笔规则仍 aria-live 可见）；
  - 右上 `ew-topbar-right`：尺寸 宽×高 + 应用 + 唯一主按钮“发布地图/已发布 ✓/发布为新地图”；
  - 右上反馈栈 `ew-feedback-stack`：成功 toast（绿）、pending（琥珀）、sizeMessage、store 错误 toast 同栈，不遮挡工具岛/发布按钮；
  - 底部居中 `ew-bottom-dock`：绘制/移动画布分段 + 模式短提示 + 清空（二段确认）+「操作说明」切换；弹层 `.editor-hint` 含鼠标/键盘/移动画布/尺寸/草稿发布五段，Esc 或遮罩关闭；关闭时仍以 1×1 clip-path 作为读屏 `aria-describedby` 文本；
  - 右侧边缘 `ew-drawer-toggle`：「已发布地图 + 数量徽标」，点开右侧抽屉 `role=dialog`（刷新/关闭/空态/列表/载入副本；打开时把焦点移到关闭钮，Esc；有脏稿点载入走原 confirm）；抽屉遮罩压暗/虚化画布。
- 语义/行为保留：五画笔（空地/山/城/王城候选/海洋）、城兵 1–9999（默认45）、拖拽连续、右键擦、键盘聚焦后方向键/空格/Enter/退格、pan 模式拖动与滚轮、尺寸 4–128 + 应用保留左上重叠、缩小裁非空确认、离开/载入脏稿确认、同名拒绝文案、发布回执（已发布 ✓ + success 条，不发更新只另存新图）、`MAP_STORE_FILE`/API 语义、`editor-publish/editor-feedback/editor-map-row/editor-canvas/editor-stage` 等钩子尽量保留；没有改 server/protocol/game-core。
- `editor/mapEditor.ts` 仅改 `EDITOR_CELL_LIMITS`（max 24→72、stageChrome 22→48）及排版相关注释；`editor/mapEditorRenderer.ts` 仅注释；核心规则零改动。

## 3. 验证结果（最终构建 2026-12-18 10:41）

- `pnpm typecheck` 四包全过；`pnpm test` **225/225**（game-core 39、protocol 12、server 55、web 119；`mapEditor.test.ts` 24 条，含新几何）；`pnpm build` 通过：web `index-Cx_Qkf71.js` 919.82kB / gzip 280.07kB、`index-4pG4HbSu.css` 102.66kB / gzip 21.51kB（仅 chunk 体积告警）。
- `node tests/e2e.mjs` 最终构建真实通过：`ok:true`，roomId `GEQS`（旧暗色下创建/加入/投票/对局/聊天/断线判胜不回归）。
- 主线 Playwright 真机（1440×900，Chrome headless + 真实 server dist + WS）：
  - `lead-smoke.mjs`：workbench=1440×900、stage x244 y78 1156×758、canvas 928×696 居中、五岛互不遮挡、body 无横向溢出、console issues=0（lobby → 编辑器 → help → drawer 截图）。
  - `lead-interactions.mjs`：真实拖画 3 格山 → 计数 765/3/0/0/0；键盘 ArrowRight+Space → 764/4/0/0/0；选城显示兵力输入；城/王城/海洋/右键擦 → 762/3/1/1/1；发布「暮色群岛」成功 toast、按钮 `已发布 ✓` disabled、`/api/maps` 有图且 `MAP_STORE_FILE` 落盘；再改动显示 `发布为新地图` + pending；同名发布 **只有一条** error toast（`已有同名地图，请换个名称后再发布`）、地图仍1张；帮助弹层开→Esc 关（aria-expanded true→false，闭合 1×1 clip-path，312 字读屏文本存在）；抽屉1行→载入 confirm 接受→名称 `暮色群岛 副本`；`issues=[]`。
  - `lead-large.mjs`：128×128 应用后 canvas=1024×1024、stage scrollSize 1154×1048；滚轮 scrollTop 0→292；移动画布拖动 292→178；切回绘制落笔 16384→16383 空地 / 1 山；`issues=[]`。
- 真机详细报告：[browser-verification-round3.md](../research/browser-verification-round3.md)；终图在 `docs/visual-review/round3-*.png`。

## 4. 显式 M4 终审（workbuddy / minimax-m4）

- 暗色初复审（`docs/research/m4-dark-theme-review.md`，只看 lobby/room/room-bottom/name-prompt 4 图）：**7.7/10；B3 全站深海军蓝统一已解决，与对局同一产品，无阻断**。非阻断建议：大厅底部空白/hero 残影、设置 3 列孤行、聊天空态/说明小字——前三项中除“重复标签/昵称门垂直微调”外均已做 CSS 打磨。
- 终审（`docs/research/m4-round3-review.md`，6 张 1440×900 终稿图）：**8.4/10（上轮 7.8），无阻断；B3 已解决；B2 达标**——编辑器已是“地图 > 工具 > 说明”的桌面工作台，画笔计数/toast/抽屉/help 均可读。非阻断 3 条未做：右侧抽屉把手的竖排字挤成单字堆叠；大厅纵向留白仍偏多；已绘制空地格与画布底色对比略低。M4 明示只审静帧，不证明交互/性能，不审移动端（用户已不做）。
- 自评/评审分数都是内部参考，不等于用户主观认可。

## 5. 诚实边界与后续可选

- 本轮真机逐项点验范围见上；`clear` 二段确认、返回大厅脏稿 confirm、缩小裁格 confirm 沿用上轮真机+单测，本轮未重新逐步点按钮（本轮真机点验的是“载入覆盖 confirm”“同名拒绝”“成功发布”“Esc 帮助”等）。
- 未做移动端/窄屏/双指；未做长时间真人试玩/跨机性能测试；headless SwiftShader 只证明逻辑/状态/几何，不能证明动效手感。
- M4 的 3 条非阻断美术建议、旧 `.editor-*` 死规则清理，可留后续；它们不影响本轮交付。若要继续，优先把右侧抽屉把手改为图标/短标签并重拍终图。

## 6. 提交

- 源码/测试与 docs 分开提交；当前记录见 `git log --oneline -5`。相关文件：
  - `apps/web/src/styles.css`、`apps/web/src/components/MapEditorView.tsx`、`apps/web/src/editor/{editor.css,mapEditor.ts,mapEditor.test.ts,mapEditorRenderer.ts}`、`apps/web/src/components/Icon.tsx`、`apps/web/src/App.tsx`
  - `docs/research/{m4-dark-theme-review.md,m4-round3-review.md,browser-verification-round3.md}`、`docs/visual-review/round3-*.png`、本文件、AGENTS/HANDOFF/README
