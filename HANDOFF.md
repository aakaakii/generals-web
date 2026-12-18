# 新对话交接（GENERALS）

> **最新状态（2026-12-18 15:26，第四轮进行中）**：用户又提了 9 项并要求转移会话。第四轮的亮色全站、编辑器数字键/滚轮/中键/六画笔/负兵力、海洋可通行衰减、中立兵力、默认 500ms、虚拟 target + 50% 虚拟窗口镜头、旁观隐藏候选框、首页艺术字动效均已**实现并测试/构建/e2e 通过，但未提交、未做真机验收与 M4 终审、文档未更新**。**下一会话先读 [HANDOFF-ROUND4.md](HANDOFF-ROUND4.md)**；本文件以下内容多为前几轮历史，其中“全站暗色”“200ms 默认”等已被第四轮覆盖。

写于 2026-12-18。第二轮十项需求（首访昵称、雾侧边界/泛光、旁观、官方规则校对、海洋、地图编辑器与预定地图、官方风格房间设置、激进与 M4 评审）已完成。当天稍后用户追加：「不需要做移动端适配，把你最后说的那几版做完」——第三轮已完成**全站统一深海军蓝暗色**与**地图编辑器全屏画布 + 漂浮工具岛桌面工作台**，验证并提交；详见 [docs/round3-review/README.md](docs/round3-review/README.md)。本文件只负责用最少上下文接上；完整证据在仓库文档。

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

1. **[AGENTS.md](AGENTS.md)**：协作方式、美术方向、产品交互、规则口径与最新验收快照，新意见覆盖旧意见。最新视觉口径在末尾「第三轮终稿」：全站深海军蓝暗色、编辑器 `.editor-workbench` 工作台；此前的雾侧边界/泛光、首访昵称、旁观、海洋、预定图/房间设置继续有效。
2. **[docs/round3-review/README.md](docs/round3-review/README.md)**：第三轮（用户追加）全站统一暗色 + 编辑器重排的交付记录、最终构建、真机结果、M4 8.4 终审与仍留的非阻断项。
3. **[docs/research/browser-verification-round3.md](docs/research/browser-verification-round3.md)**、[m4-dark-theme-review.md](docs/research/m4-dark-theme-review.md)、[m4-round3-review.md](docs/research/m4-round3-review.md)：第三轮真机数值、暗色初复审（7.7）、终审（8.4、B2/B3 解决、无阻断）。
4. **[docs/round2-review/README.md](docs/round2-review/README.md)**（历史）：第二轮 10 项功能、官方校对摘要、自动化/真机验证、激进两轮、M4 第二轮（当时 B3 未解决，已在第三轮解决）。
5. **[docs/research/rules-audit.md](docs/research/rules-audit.md)**：官方规则详细校对（`Turn 2` / `Turn 2.`、收入顺序、城兵、破王、平手、观战）。另有 `official-settings.md`、`official-maps.md`；`browser-verification.md`、`aggressive-review-round1.md` / `round2.md`、`m4-round2-review.md` / `m4-round2-final-check.md` 是第二轮证据。
6. 需要历史细节时看 `docs/logic-review/README.md`（夜间吞并/队列/回执契约）和 `docs/visual-review/README.md`（夜间九项）。终图：`docs/visual-review/round3-*.png`（最新）与 `round2-*.png`（历史）。

## 3. 当前基线

- 仓库：`E:\generals-web`，分支 `main`；**仍没有 git remote**。第三轮源码提交与随后文档提交见 `git log --oneline -5`（始终以它和 `git status` 为准）。
- 工作区应为干净；`node_modules`、`.pnpm-store` 本地；`dist/`、`data/`、`.review-tools/`、`tests` 临时输出不入库。临时验证目录（`.review-tools/`、`.tmp-build/`）在本轮收尾时已清理。
- **第三轮（最新视觉口径）**：`apps/web/src/styles.css` 全站深海军蓝暗色 token 与覆盖（大厅/房间/顶栏/昵称门/弹层/toast；`color-scheme: dark`；发光只留在对局画布）；`apps/web/src/components/MapEditorView.tsx` 重排为 `.editor-workbench` fixed inset 0 全屏工作台，新建 `apps/web/src/editor/editor.css`（自包含 `--ew-*`），`editor/mapEditor.ts` 改 `EDITOR_CELL_LIMITS max=72 stageChrome=48` 与测试，`App.tsx` 编辑器全屏早返回，`Icon.tsx` 加 help/close。1440×900：默认 32×24 画布 928×696 居中；左竖排五画笔+实时计数；右上下尺寸/应用/发布；底部 dock 绘制/移动+清空+操作说明弹层；右侧「已发布地图」抽屉；128×128 1024×1024 可滚轮/拖动。旧 `.editor-*` 浅色规则保留为历史死规则被新 CSS 覆盖。**没有改 server/protocol/game-core。**
- **第二轮新增/变化模块（功能仍全部有效）**：
  - game-core：`TileType.Ocean=5`（自定义，不可通行/占领/无收入/非领地）、`MapBlueprint/PresetIntel/GameState.presetIntel`、`createGame(..., blueprint?)`、`computeView(..., intelArmy?)`、`createViews(..., spectatorIds?)`、`createFullView`、`isImpassableTerrain`、`MapTooSmallError`。
  - protocol v3：`MapSummary/MapDetail/RoomSettings`、`publishMap/listMaps/getMap/setRoomMap/updateRoomSettings`、`mapList/mapDetail/mapPublished`、`RoomState.settings/mapId/mapName/baseTickMs`、`RoomPlayerSummary.spectating`、`gameStarted.preset`、地图 base64 nibble/uint16 编解码。
  - server：`MapStore`（JSON 持久化，`MAP_STORE_FILE` 或 `<cwd>/data/maps.json`；同名拒绝 `MAP_NAME_TAKEN`；`GET /api/maps`；200 张上限）；`Room` 可变 setting/选图/清票/预定图开局/旁观全图/`MAP_TOO_SMALL` 全员广播；16 色；WS maxPayload 256KB。
  - web：`NamePrompt`（localStorage 容错）、`MapEditorView` + `editor/`（128×128、五画笔、城兵 1–9999、绘制/移动/键盘、草稿确认、发布成功态、同名提示）、`RoomView` 6 项设置+地图选择、`SpectatorBanner` + `GameOverModal` 继续旁观 + 焦点循环 + 390 缩放按钮、`GameView` 旁观/`初` 图例/fit 地图、`PixiBoard` 雾侧边界/新泛光/海洋/记忆城 `初N`、`rememberedIntel.ts`、`boardFit.ts`、16 色（server）。`tests/e2e.mjs` 已适配首访门和本轮 UI。

### 已验证结果（终稿实测）

- `pnpm typecheck`：四包全过。
- `pnpm test`：**225/225**（game-core 39、protocol 12、server 55、web 119）。覆盖海洋、预设王城足够/不足/删余、记忆城初始兵力、旁观全图/终局 diff 顺序、MapStore 持久化/同名、房间设置/清票/8 档倍速/自动开局失败全员、16 色、128 编解码、首访存储异常、编辑/房间纯函数、`初N`、旁观焦点/zoom、预设 fit 数学等；旧 93 项不回归。
- `pnpm build` 通过（若遇本机 `TEMP` esbuild 权限，沿用把 `TEMP/TMP` 指到 `.tmp-build` 的办法）：第三轮终稿 web `index-Cx_Qkf71.js` 919.82kB / gzip 280.07kB、`index-4pG4HbSu.css` 102.66kB / gzip 21.51kB（仅 chunk 体积告警）。第三轮 `node tests/e2e.mjs` 最终构建 `ok:true`、roomId `GEQS`。
- 第三轮真机（Chrome headless + 真实 server dist + WS，1440×900；用户明确不做移动端）：workbench=1440×900、stage x244 y78 1156×758、默认 32×24 canvas 928×696 居中、五岛互不遮挡、无横溢、console issues=0；拖画山3→键盘 ArrowRight+Space→城/王城/海洋/右键擦：计数 762/3/1/1/1；发布「暮色群岛」成功 toast/已发布 ✓ disabled/API+文件落盘；同名再发布仅一条 error toast、地图仍1张；帮助弹层开/Esc 关（读屏文本保留）；抽屉1行→载入 confirm→`暮色群岛 副本`；128×128 canvas 1024×1024、滚轮 scrollTop 0→292、移动画布拖动 292→178、切回绘制落点 16384→16383+1山。详见 `docs/research/browser-verification-round3.md`。未重新逐项点验的旧确认（清空二段/返回脏稿/缩小裁格）沿用上轮真机+单测。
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
- **第三轮视觉（用户明确追加；不做移动端适配）**：全站统一深海军蓝暗色，不允许恢复浅色玻璃卡/白色面板/浅蓝大渐变；用 `styles.css` 的 `--page-* / --panel* / --ink* / --line* / --field* / --accent* / 语义色`。编辑器必须保持 `.editor-workbench` fixed inset 0 自包含暗色工作台：地图主体、左竖排五画笔+实时计数、右上尺寸发布、底部 dock+帮助弹层、右侧地图抽屉；不要退回第二轮的多行表单卡片；`.editor-hint` 关闭时仍为读屏 `aria-describedby` 文本。不改对局 Pixi 画布调色/owner 色。移动端/窄屏不作验收门。
- **官方规则差异**（本轮只报告没改）：收入顺序（官方先走后收入）、城兵 40–50（仓库 20–39）、平手原主守（仓库 ≥ 翻格）、破王半兵（仓库吞并整方）、Turn N./half-turn 显示。若以后要改，当作新规则变更并更新测试/文档，不要以为已经对齐。

## 5. 已知边界与下一步

- **第三轮 M4 终审（最新）**：暗色初复审 7.7/10、B3 已解决、无阻断；终审（6 张 1440×900 终稿图）**8.4/10（上轮 7.8）、无阻断、B3 已解决、B2 达标**——编辑器是真正的桌面工作台。此前第二轮的 B3「全站亮/暗不统一」与「编辑器彻底重排」已在第三轮完成，不要再当未完成事项。仍留的 M4 非阻断建议：右侧「已发布地图」把手竖排文字被挤成单字堆叠、大厅纵向留白偏多、已绘制空地格与画布底色对比略低；另有暗色初复审的“删重复标签/昵称门垂直微调”未做。若要继续优化，优先这些小项，且先与用户确认。
- M4 只看过指定静帧（不是全部截图），不等于用户认可；没有长时间真人试玩，静帧不能证明运动手感/帧率/双指缩放（未做 pinch，只有屏幕 −/+ 按钮）。
- 激进 round2 的唯一残留 P1-6（同名重复发布）已在终稿改为服务端拒绝同名 + 文案“另存为新地图”；最后的小修没有第三轮激进复跑，由单测/真机 final-check B4 覆盖。若要更完整的 updateMap/版本管理，是新功能。
- 官方规则差异与海洋为非官方扩展的说明见上一节与 `docs/research/*.md`；`Turn N`/`Turn N.` 是半回合点号，不是独立标识符。
- 临时脚本/浏览器 profile/原始日志不入库（`.review-tools/` 已清）；第三轮终图在 `docs/visual-review/round3-*.png`（lobby/room/room-bottom/editor-default/editor-painted/editor-drawer/editor-help/editor-large），第二轮图在 `round2-*.png`；报告与 M4/激进评审在 `docs/research/`。

## 6. 若要把项目转移到另一台电脑

- 同机新对话：完全不用迁移，见第 1 节。
- 带完整 Git 历史：在本机 `git bundle create E:\generals-web-handoff.bundle --all`，目标机 clone 后 `pnpm install; pnpm typecheck; pnpm test; pnpm build`。或者复制整个 `E:\generals-web`（必须含 `.git`）；`node_modules` 平台相关，通常应重新 `pnpm install`。
- 没有 remote 时不能 `git push`；以后要远端备份，先建仓库并加 remote。
