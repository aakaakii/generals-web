# 第五轮真实浏览器验收（2026-12-18）

- 范围：用户 15 项反馈与追加意见后的桌面终验；只测桌面 `$1440\times900$`，不做移动端适配。
- 环境：Windows； Chrome `C:/Program Files/Google/Chrome/Application/chrome.exe`（headless + SwiftShader）；生产 server `apps/server/dist/index.js` + 生产 web `apps/web/dist`；真实 WebSocket 双上下文（Alpha / Beta）；临时 `MAP_STORE_FILE`。
- 构建校验：`pnpm typecheck` 四包通过；`pnpm test` **351/351** 通过（game-core 57、protocol 13、server 70、web 211）；`pnpm build` 通过。Windows 默认临时目录对 esbuild 报 access denied 时，把 `TEMP`/`TMP` 指向已被忽略的 `.review-tools/r5-temp` 后标准命令成功，未改产品代码。产物：web JS `991.78 kB`（gzip `301.90 kB`）、CSS `155.32 kB`（gzip `28.39 kB`）、server `87.91 kB`；仅有 Vite chunk 体积提醒。
- 方法：`.review-tools/verify-r5/e2e-round5.mjs`（临时脚本，不入库）驱动真实 Chrome、真实 WebSocket 与生产构建；机器可读结果 `.review-tools/verify-r5/result.json`；原始图 `.review-tools/verify-r5/screens/`，最终副本在 `docs/visual-review/round5-*.png`。
- 结果：全部自动断言通过；房间 `XCYJ`；种子地图 `M4MHL5D / M8KVCT7 / MN9258T`；`pageerror` / `console.error` 为 0；横向溢出为 0。截图与 `.review-tools` 原始图逐文件 SHA-256 一致。

## 1. 浏览器路径与断言

### A. 首访、大厅与顶栏

- Alpha、Beta 两个全新上下文都经过首访昵称门进入大厅；昵称存储异常与持久化由 `nickname.test.ts` 覆盖。
- 顶栏同时可见“地图库”入口与画质齿轮；大厅房间列表卡内不再出现旧“地图编辑器”按钮。
- 大厅房间行显示 `房主 … · 1 人`，不显示容量分母。

### B. 地图库（`02-map-library.png`）

- 临时地图库初始显示 4 张卡片与 4 个 canvas 缩略图；删除“临时地图”后剩 3 张，三张卡片在同一行且顶部差 `< 2px`，页面横向溢出 `0`。
- 全页唯一按钮文本为 `复制agent提示词`；不存在 `复制此图` 或 `空白 Agent 提示词` 入口。点击后页面反馈包含 `已复制agent提示词`。空白提示词内容与不夹带当前地图由 `mapTransfer.test.ts` 锁定。
- 点击“删除”先打开确认框；打开时默认焦点在 `取消`。取消后仍为 4 张，确认删除后为 3 张。
- 第一张卡的“复制并编辑”进入编辑器，名称输入框包含 `副本`。

### C. 编辑器（`04-editor.png`）

- 编辑器有独立画质齿轮；不存在每图 `Agent 提示词` 入口；`撤销`、`重做` 按钮可见。
- 点击“导出”下载文件名以 `.generals-map.json` 结尾；点击“导入”可粘贴 `generals-map` v1 JSON，载入后名称变为 `导入测试岛`。
- 数字键 `3` 选择城画笔并在画布落笔后：撤销可用，点击“撤销”后重做可用，点击“重做”后恢复。
- 按 `F` 后 `.ew-fill-toggle[aria-pressed=true]`，按 `Esc` 后恢复 `false`。

### D. 房间预设图与双客户端（`03-room-preset.png`、`03b-room-guest.png`）

- 房主创建房间 `XCYJ`；选择地图 `M4MHL5D` 后公开预览 canvas 可见，显示预设图事实信息。
- 房主与加入的玩家 Beta 两侧都满足：`最大玩家数` 不存在；地图尺寸/山密度/城密度等随机控件不存在；房间头不显示 `人数/容量` 分数；预设图预览均可见。
- 把地图选择切回随机后，随机尺寸与密度控件立即恢复；再切回 `M4MHL5D` 后预览恢复。
- 玩家侧地图选择下拉不存在；双方页面与之后的游戏内都无 `初数字` / `初=` / `初N` 前缀。
- 双方点击“投票开局”后进入真实对局，排行榜出现 2 行。

### E. 对局画质、出兵与王城（`05-game-standard.png`、`06-game-low.png`）

- 标准画质 canvas backing `$1440\times900$`、CSS 宽 `1440`；切到低画质后 backing 为 `$1080\times675$`、CSS 宽仍为 `1440`；切回标准后恢复 `$1440\times900$`。`localStorage` 中 `generals-quality` 依次为 `low` → `standard`。
- 对局中画质菜单即时生效，未重建棋盘；两种画质均保留地形、迷雾、王城与 HUD。
- 点击当前己方焦点一次后 `data-split-mode=true`，再点击一次回到 `false`；按 `R` 置 `true` 且提示含 `50%`，再按 `R` 回到 `false`。`split` 真实移动 $\lfloor sourceArmy/2\rfloor$ 的语义由 game-core 与服务端单测覆盖；浏览器脚本验证的是交互状态与提示。
- 按 `G` 后出现包含“王城”的提示；镜头回己方王城的几何由 `gameViewControls.test.ts` 覆盖。
- 双客户端运行期间浏览器错误列表为空；关闭第二个页面后按既有断线宽限进入终局卡。

## 2. 最终截图映射

| 文件 | 场景 |
|---|---|
| `docs/visual-review/round5-lobby.png` | 亮色大厅、顶栏地图库与画质齿轮、线性流程 |
| `docs/visual-review/round5-map-library.png` | 地图库三列卡片、大预览入口、单提示词与导入导出 |
| `docs/visual-review/round5-room-preset.png` | 房主房间页：预设图公开预览、随机参数隐藏、无最大玩家数 |
| `docs/visual-review/round5-room-guest.png` | 玩家房间页：只读预设图、预览与隐藏随机参数 |
| `docs/visual-review/round5-editor.png` | 编辑器工作台：六画笔、填充桶 `F`、撤销/重做、导入导出 |
| `docs/visual-review/round5-game-standard.png` | 标准画质对局：王城、三轮地形对比、海洋与泛光、HUD |
| `docs/visual-review/round5-game-low.png` | 低画质对局：$0.75\times$ backing、关闭泛光/Top5/特效后仍保留语义 |

## 3. 诚实边界

- 这是 headless SwiftShader 下的受控浏览器验证，不是跨机器帧率或长时间真人试玩保证。
- 静帧不能证明动效、手感与长时间疲劳；M4 评审同样只基于少量静帧，详见 [m4-round5-review.md](m4-round5-review.md)。
- 浏览器脚本验证的是特定真实路径与 DOM/画面数值，不等同于用户主观认可；最终效果需用户亲自看图和试玩。
- 生产 web JS chunk 仍约 `$992\text{kB}$`（gzip `$302\text{kB}$`），有 Vite 体积提醒，未做路由级代码分割。