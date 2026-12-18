# 第六轮真实浏览器验收（2026-12-18）

- 范围：出生点染色、地图预览缩放、排行榜按兵力排序后的桌面终验；只测桌面 $1440\times900$，不做移动端适配。
- 环境：Windows；Chrome `C:/Program Files/Google/Chrome/Application/chrome.exe`（headless + SwiftShader）；生产 server `apps/server/dist/index.js` + 生产 web `apps/web/dist`；真实 WebSocket 双上下文；临时 `MAP_STORE_FILE`。
- 构建校验：`pnpm typecheck` 四包通过；`pnpm test` **373/373** 通过（game-core 63、protocol 13、server 72、web 225）；`pnpm build` 通过。Windows 默认临时目录对 esbuild 报 access denied 时，把 `TEMP` / `TMP` 指向已忽略的 `.review-tools/r6-temp` 后标准命令成功，未改产品代码。产物：web JS `$1{,}002.34\,\mathrm{kB}$`（gzip `$304.96\,\mathrm{kB}$`）、CSS `$159.10\,\mathrm{kB}$`（gzip `$28.93\,\mathrm{kB}$`）、server `$91.86\,\mathrm{kB}$`；仅有 Vite chunk 体积提醒。
- 方法：`.review-tools/r6/e2e-round6.mjs`（临时脚本，不入库）驱动真实 Chrome、真实 WebSocket 与生产构建；机器可读结果 `.review-tools/r6/result.json`；原始图 `.review-tools/r6/screens/`，最终副本在 `docs/visual-review/round6-*.png`。
- 结果：全部自动断言通过；房间 `4GPN`；种子地图 `M5EDA8U / MDG2J5Y / MP97WXF`；`pageerror` / `console.error` 为 $0$；横向溢出为 $0$。

## 1. 浏览器路径与断言

### A. 地图库与染色缩略图

- 地图库显示三张种子地图卡片，卡片文字包含染色组摘要；缩略图内不存在 `.map-preview-zoom`，确认缩略图不抢滚轮与点击。
- “染色群岛”卡片的色组摘要为“染色 $4$ 组”，缩略图同时渲染不分组、红、蓝、绿、紫等出生点颜色。

### B. 地图库大预览与缩放

- 大预览初始为 `100%`；点击 `+` 后为 `125%`；在预览上滚动滚轮后由脚本记录为 `189%`。
- 放大后按住左键拖动，预览根节点进入 `is-panning` 状态；点击“适应”回到 `100%`。
- 采样 $12\times9$ 地图的红色出生点格得到 `[217, 93, 104, 255]`，空地格得到 `[239, 237, 230, 255]`，确认颜色真实绘制而非只显示图例。
- 图例包含 `红 × 2`、`蓝 × 2`、`绿 × 1`、`紫 × 1`，与地图数据一致。
- 在 $1440\times900$ 下，`复制并编辑` / `关闭` 所在的 `.map-modal-footer` 底边不超过视口，确认大预览底部按钮不再被裁切。

### C. 编辑器出生点颜色

- 从染色地图“复制并编辑”进入编辑器，按数字键 `4` 切到王城画笔；`.ew-base-colors` 出现且恰好有 $9$ 个色块（$1$ 个不分组 + $8$ 个色组）。
- 首个不分组色块可见文字为“无”；点击“红色组”后 `aria-pressed` 切换，颜色选择生效。
- 在画布上落笔后，“撤销”按钮变为可用；导出下载的 `.generals-map.json` 含 $7$ 个 `baseColors` 项，覆盖至少 $4$ 个不同颜色组，确认编辑、撤销历史与传输格式全链路携带颜色。

### D. 房间公开预览与缩放

- 房主选择预定的染色地图后，房间预览显示缩放条，初始为 `100%`；点击 `+` 到 `125%`，点击“适应”回到 `100%`。
- 房间公开预览对候选王城采样得到 `[239, 237, 230, 255]`（普通空地色），未泄露红/蓝/绿/紫色组。
- Beta 以第二浏览器上下文加入同一房间，房间公开预览同样存在且可见；随后双方投票进入真实对局。

### E. 对局排行榜

- 对局画布出现后，排行榜渲染 $2$ 行；隐藏说明文字包含“按兵力与土地排序”。
- “兵力”表头带 `aria-sort="descending"`、`.is-sorted` 样式与可见文本 `兵力 ↓`。
- 从 DOM 读取每行实际显示的兵力与土地数值，断言按“兵力降序 → 土地降序”排列，且不出现旧的土地优先顺序。

## 2. 最终截图映射

| 文件 | 场景 |
|---|---|
| `docs/visual-review/round6-map-library.png` | 地图库三列卡片、缩略图颜色摘要 |
| `docs/visual-review/round6-map-library-preview-zoomed.png` | 大预览 $189\%$ 放大与拖动状态 |
| `docs/visual-review/round6-map-library-preview.png` | 大预览适应视图与完整底部操作区 |
| `docs/visual-review/round6-editor-spawn-colors.png` | 编辑器王城画笔岛、色块与“无”标记 |
| `docs/visual-review/round6-room-preset-zoom.png` | 房间预设图公开预览与缩放条 |
| `docs/visual-review/round6-game-leaderboard.png` | 对局排行榜兵力降序标记与完整 HUD |

## 3. 诚实边界

- 这是 headless SwiftShader 下的受控浏览器验证，不是跨机器帧率或长时间真人试玩保证。
- 浏览器脚本验证的是特定真实路径与 DOM/画面数值，不等于用户主观认可；最终观感需用户亲自看图与试玩。
- 相向移动碰撞由 `game-core` 单测与 `resolveMoves()` 逻辑覆盖，本轮 E2E 未制造多人长时间碰撞战斗；纯逻辑测试比静帧更能证明该规则。
- 地图预览缩放为轻量 canvas 交互，不启动 Pixi；其锚点、边界与按钮状态由纯函数和 DOM 断言验证，不证明不同 DPI 下的手感完全一致。
