# 新对话交接（GENERALS）

写于 2026-12-18。第二轮十项需求（首访昵称、雾侧边界/泛光、旁观、官方规则校对、海洋、地图编辑器与预定地图、官方风格房间设置、激进与 M4 评审）已实现、验证并提交。本文件只负责用最少上下文接上；完整证据在仓库文档。

## 1. 最快用法（同一台电脑）

1. 在 DeepSeek Harness Web GUI 开新对话时仍选工作区 `E:\generals-web`（文件、Git、图片都在磁盘上）。
2. 把下面这段粘到新对话第一句，把最后一行换成你真正想做的事：

```text
继续维护 E:\generals-web 的 GENERALS。
先读 E:\generals-web\AGENTS.md、HANDOFF.md、docs/round2-review/README.md 和 docs/research/ 下的关键报告；用 git log -5 --oneline 和 git status --short 核对当前基线。
第二轮十项需求已完成并提交，不要重做或回退已定稿口径。重上下文（搜索/读图）交子代理；视觉终审必须显式 workbuddy / minimax-m4；对抗性交互评审用激进子代理；主线保持简洁。
我这次想继续做：<写你的新需求；若只是接手，就写「先确认当前状态，暂不改代码」>
```

不需要带旧聊天全文或临时脚本；权威状态已经落在仓库里。

## 2. 接手必读顺序

1. **[AGENTS.md](AGENTS.md)**：协作方式、美术方向、产品交互、规则口径与最新验收快照，新意见覆盖旧意见。注意 2026-12-18 的新口径：雾侧要画边缘但不发光；泛光新参数；首访昵称门；旁观；海洋是自定义地形；地图编辑器/预定地图/房间设置。
2. **[docs/round2-review/README.md](docs/round2-review/README.md)**：本轮 10 项交付、官方校对摘要、自动化/真机验证、激进两轮、M4 终审与未做项（B3 全站暗色、编辑器彻底重排）。
3. **[docs/research/rules-audit.md](docs/research/rules-audit.md)**：官方规则详细校对（`Turn 2` / `Turn 2.`、收入顺序、城兵、破王、平手、观战）。另有 `official-settings.md`、`official-maps.md`。
4. **[docs/research/browser-verification.md](docs/research/browser-verification.md)**：真实生产构建 + 三浏览器 context 的端到端验证（含最后一轮复验与启发式说明）；[aggressive-review-round1.md](docs/research/aggressive-review-round1.md) / [round2.md](docs/research/aggressive-review-round2.md)；[m4-round2-review.md](docs/research/m4-round2-review.md) / [m4-round2-final-check.md](docs/research/m4-round2-final-check.md)。
5. 需要历史细节时看 `docs/logic-review/README.md`（夜间吞并/队列/回执契约，顶部已加本轮增补指针）和 `docs/visual-review/README.md`（夜间九项）。`docs/visual-review/round2-*.png` 是本轮终稿真机图。

## 3. 当前基线

- 仓库：`E:\generals-web`，分支 `main`；**仍没有 git remote**。本轮源码提交与随后文档提交见 `git log --oneline -5`（始终以它和 `git status` 为准）。
- 工作区应为干净；`node_modules`、`.pnpm-store` 本地；`dist/`、`data/`、`.review-tools/`、`tests` 临时输出不入库。临时验证目录（`.review-tools/`、`.tmp-build/`）在本轮收尾时已清理。
- **本轮新增/变化模块**：
  - game-core：`TileType.Ocean=5`（自定义，不可通行/占领/无收入/非领地）、`MapBlueprint/PresetIntel/GameState.presetIntel`、`createGame(..., blueprint?)`、`computeView(..., intelArmy?)`、`createViews(..., spectatorIds?)`、`createFullView`、`isImpassableTerrain`、`MapTooSmallError`。
  - protocol v3：`MapSummary/MapDetail/RoomSettings`、`publishMap/listMaps/getMap/setRoomMap/updateRoomSettings`、`mapList/mapDetail/mapPublished`、`RoomState.settings/mapId/mapName/baseTickMs`、`RoomPlayerSummary.spectating`、`gameStarted.preset`、地图 base64 nibble/uint16 编解码。
  - server：`MapStore`（JSON 持久化，`MAP_STORE_FILE` 或 `<cwd>/data/maps.json`；同名拒绝 `MAP_NAME_TAKEN`；`GET /api/maps`；200 张上限）；`Room` 可变 setting/选图/清票/预定图开局/旁观全图/`MAP_TOO_SMALL` 全员广播；16 色；WS maxPayload 256KB。
  - web：`NamePrompt`（localStorage 容错）、`MapEditorView` + `editor/`（128×128、五画笔、城兵 1–9999、绘制/移动/键盘、草稿确认、发布成功态、同名提示）、`RoomView` 6 项设置+地图选择、`SpectatorBanner` + `GameOverModal` 继续旁观 + 焦点循环 + 390 缩放按钮、`GameView` 旁观/`初` 图例/fit 地图、`PixiBoard` 雾侧边界/新泛光/海洋/记忆城 `初N`、`rememberedIntel.ts`、`boardFit.ts`、16 色（server）。`tests/e2e.mjs` 已适配首访门和本轮 UI。

### 已验证结果（终稿实测）

- `pnpm typecheck`：四包全过。
- `pnpm test`：**225/225**（game-core 39、protocol 12、server 55、web 119）。覆盖海洋、预设王城足够/不足/删余、记忆城初始兵力、旁观全图/终局 diff 顺序、MapStore 持久化/同名、房间设置/清票/8 档倍速/自动开局失败全员、16 色、128 编解码、首访存储异常、编辑/房间纯函数、`初N`、旁观焦点/zoom、预设 fit 数学等；旧 93 项不回归。
- `pnpm build` 通过（若遇本机 `TEMP` esbuild 权限，沿用把 `TEMP/TMP` 指到 `.tmp-build` 的办法）：web `index-BXHO_Wss.js` 915.78kB / gzip 278.97kB、`index-DLGb1Frp.css` 67.14kB / gzip 14.92kB（仅 chunk 体积告警）。
- 真机：`docs/research/browser-verification.md` 第 7/8 节。最终构建 + 真实 WebSocket + 三浏览器 context 覆盖首访门、编辑器（12×9 拖拽/发布/同名拒绝/副本）、房间设置同步/只读/清票/选图/390 无横溢、3 人预定图开局（全图 108 格无未知/无 owner 泄漏/记忆城 73/4 候选仅己方 Base/随机正式王城）、海洋阻挡、淘汰自动旁观（24/24 全图、输入 0 帧、刷新重连）、胜者结果卡→继续旁观、旁观条五档居中无重叠、390 缩放按钮、焦点循环、e2e 在最终构建再次真实跑通（roomId `GU4B`）、console issues 0。最终一轮为 **32 项自动 PASS + 1 项 `MANUAL_PASS`（D-fit），0 FAIL**：`D-fit` 自动像素 bbox 启发式因 HUD/暗记忆阈值不稳定（`colRun 138..761` 与理论 `139.5..760.5` 吻合；行扫描被 HUD 干扰），由显式 M4 读图确认 **B1 已解决**，报告将该项标为 `MANUAL_PASS` 而非产品失败；不要重跑或把它当回归。
- 已知 headless SwiftShader 下刷新重建 canvas 约 21–22s，仅环境慢，不是产品帧率；未做跨机器性能与长时间真人试玩。

## 4. 不要改回/不要误做

- 128 移动队列；镜头 k=196/d=28 + 加速度/速度保护；失败回弹 3.4/2.8px 单次 188ms；Top5 4.25 格聚类/`+N支`/14px/只绘制卡碰撞；山为中性普通地形；这些夜间口径继续有效。
- **边界/泛光**：可见领地所有异色/中立/山/海洋/雾/地图外邻边都画连续轮廓；只有同 owner 可见邻接不画。雾侧（未见与记忆）绝不发泛光，异色可见接边双向静默。泛光新参数 `26+40×strength`（world 8–64）/峰值 0.17/16 段/采样 R/5/τ .14/glow 混白 12%；不要退回 20+24/0.30。
- **首访昵称**：无 localStorage 有效昵称时整页只显示必填门，不能绕过；写入 `generals-nickname`；存储异常按容错处理，不能白屏/卡死。
- **旁观**：淘汰自动全图旁观，不弹阻塞模态；服务端淘汰 tick 的 diff 直接变全图、终局先发全图 diff tick 再 `gameEnded`；旁观只能移动焦点（0 条 move/cancel），不能出兵/回弹；`Q` 禁用；重连保持全图与焦点 seed；结果卡“继续旁观”+焦点循环+Esc；手机 44px 缩放。
- **海洋**：官方无此地形，是本作扩展，不能称官方规则；不可通行/占领/无收入/非领地/无数字泛光；随机图默认 `oceanRatio=0`，仅预设/显式配置出现；记忆/可见两档都明显可辨（暗色海对比已提亮）。
- **预定地图**：`presetIntel.terrain` 里所有 Base→Empty（不泄露候选）；记忆城显示暗色 `初N`（N=初始中立兵力，不是当前兵力）+ dock 图例；未见格不出现 owner/当前兵力/泛光；候选王城≥人数随机选人、余者删空地；不足全选+全图空地随机补；再不足 `MAP_TOO_SMALL` 全房错误、票清零、绝不带病开局。开局首帧 `fitMapOnStart` 整图入视口（`gameStarted.preset`），首次选 ownBase 但 `motion='none'` 不要 snap 回王城；用户操作/滚轮/C 后交还镜头。128×128 受 `MIN_ZOOM=0.38` 限制不能全图 fit，是已知边界。
- **房间设置**：仅 6 项；speed 官方 8 档但相对本服 baseTickMs（默认 200ms）诚实换算，不能称 1× 官方默认；`baseTickMs` 不要从取整 tickMs 反推；仅房主 waiting 可改，改设置/选图清票 + aria-live 提示；预设图时随机宽高/密度禁用；`maxPlayers` 不能低于当前人数；16 人 16 色；随机图空位不足必须 `MAP_TOO_SMALL` 全房反馈，不允许有人无王城开局。
- **地图编辑器/存储**：上限 128×128；五画笔+城兵 1–9999（UI 默认 45）；同名发布拒绝（没有 updateMap；文案是“另存为新地图”，不要写“更新原图”）；`MapStore` 历史坏/重复数据加载容错，但新发布不能同名；不把 `data/` 入库。
- **官方规则差异**（本轮只报告没改）：收入顺序（官方先走后收入）、城兵 40–50（仓库 20–39）、平手原主守（仓库 ≥ 翻格）、破王半兵（仓库吞并整方）、Turn N./half-turn 显示。若以后要改，当作新规则变更并更新测试/文档，不要以为已经对齐。

## 5. 已知边界与下一步

- **M4 最终复看**：B1 已解决、B2 编辑器主体性实质改善不再阻断、无新阻断，内部 **7.8/10（编辑器约 7.5）**；但 **B3 全站亮/暗不统一仍未做**——大厅/房间/编辑器仍是亮色、对局/昵称门暗色；M4 两次提到编辑器彻底重排（全屏画布 + 漂浮工具岛 + 右侧抽屉）与统一暗色 token。按用户“先讨论再优化 UI”的偏好，这些属于需要用户拍板的设计项，不要擅自全局换肤；若要接着做，先征求用户意见并做少量真机对比。
- M4 只看过指定静帧（不是全部截图），不等于用户认可；没有长时间真人试玩，静帧不能证明运动手感/帧率/双指缩放（未做 pinch，只有屏幕 −/+ 按钮）。
- 激进 round2 的唯一残留 P1-6（同名重复发布）已在终稿改为服务端拒绝同名 + 文案“另存为新地图”；最后的小修没有第三轮激进复跑，由单测/真机 final-check B4 覆盖。若要更完整的 updateMap/版本管理，是新功能。
- 官方规则差异与海洋为非官方扩展的说明见上一节与 `docs/research/*.md`；`Turn N`/`Turn N.` 是半回合点号，不是独立标识符。
- 临时脚本/浏览器 profile/原始日志不入库（`.review-tools/` 已清）；真机终图在 `docs/visual-review/round2-*.png`，报告与 M4/激进评审在 `docs/research/`。

## 6. 若要把项目转移到另一台电脑

- 同机新对话：完全不用迁移，见第 1 节。
- 带完整 Git 历史：在本机 `git bundle create E:\generals-web-handoff.bundle --all`，目标机 clone 后 `pnpm install; pnpm typecheck; pnpm test; pnpm build`。或者复制整个 `E:\generals-web`（必须含 `.git`）；`node_modules` 平台相关，通常应重新 `pnpm install`。
- 没有 remote 时不能 `git push`；以后要远端备份，先建仓库并加 remote。
