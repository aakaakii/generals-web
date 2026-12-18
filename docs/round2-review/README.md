# 第二轮需求交付与验证记录（2026-12-18）

> 后续（2026-12-18 当天稍后，用户追加「不需要做移动端适配」）：本文第 6 节列为未完成的 B3 全站暗色统一与 B2 编辑器彻底重排已在 [第三轮](../round3-review/README.md) 完成，终稿见该文档与 `docs/visual-review/round3-*.png`。本文保留第二轮当时的事实与记录，不追溯改写。

本轮从 `500f4f5`（接手上轮夜间精修）开始，完成用户列出的 10 项需求。主线负责契约与整合，检索/实现/验证由并行子代理完成（核心与协议、前端全局 UI、Pixi 渲染与旁观、真实浏览器验证、激进交互评审；视觉终审显式使用 `workbuddy / minimax-m4`）。源码、文档与验证记录分开提交。

## 1. 交付了什么

| # | 用户需求 | 落点与行为 |
|---|---|---|
| 1 | 首访输入名字并本地持久化 | `NamePrompt` 全屏必填门（自动聚焦、Enter 提交、遮罩/Esc 不可绕过）；写 `localStorage['generals-nickname']`，reload 不再弹；顶栏仍可改名；存储抛异常时读按首访、写仍放行并提示，不白屏。 |
| 2 | 雾侧边界与雾侧不发光 | `shouldOutlineOwnedSide`：只对“同 owner 且当前可见的相邻领土”不画线，其余（异色/中立/城/山/海洋/未见/记忆雾/地图外）一律平滑连续轮廓；`isBloomOuterEdgeAt` 对雾侧（visible!=1 或 Unknown）静默，异色可见接边仍双向静默。 |
| 3 | 泛光更轻、更远、更平滑 | 屏半径 `26+40×strength`（世界夹 8–64）、单源峰值 `0.17`、径向 16 段、采样间距 `R/5`；边界积分亮度约 1.13（旧约 2.0）；glow 混白 12%、τ .14 保留。 |
| 4 | 淘汰/胜利后旁观 | 淘汰自动全图旁观：无阻塞模态，只显示不挡 HUD 的旁观条；点击/方向键只移焦点，不出兵/清队列/失败回弹；胜者终局结果卡“继续旁观”，全图 diff 先于 `gameEnded`；重连保持全图与焦点 seed；手机端 44×44 `−/+` 缩放；结果卡焦点循环 + Esc 回旁观。 |
| 5 | 与官方规则详细校对 | `docs/research/rules-audit.md`（另见 settings/maps 报告）。详见第 2 节。 |
| 6 | 海洋地形 | `TileType.Ocean=5`：自定义扩展（官方无 Ocean），不可通行/不可占领/无收入/非领地；三档渲染（live/memory/unknown），深水蓝石板+波纹，无 owner/数字/泛光；方向键当已知阻挡；编辑器可画；随机图 `oceanRatio` 默认 0。 |
| 7 | 地图编辑器（≤128×128） | 大厅真实入口；五画笔（空地/山/城/王城候选/海洋）、城初始兵力 1–9999（UI 默认 45）、城中右键擦、绘制/移动画布模式、键盘落笔、规则可见、草稿离开/缩小确认、载入已发布图副本；canvas 舞台增大且居中、小图更大单元格（12×9 在 1440×900 约 576×432）；命名发布到服务端 `MapStore` JSON（`MAP_STORE_FILE` / `<cwd>/data/maps.json`），`GET /api/maps` 可见摘要；同名发布拒绝 `MAP_NAME_TAKEN`。 |
| 8 | 房间选随机/预定地图与预定规则 | 等待房主可选随机生成或已发布地图，非房主只读；修改清票并提示。预设图开局：全图静态地形记忆（**所有** Base 候选及正式王城在记忆里先记成普通空地，不泄露候选），记忆城显示 `初N` 暗色+图例（初始中立兵力、不是当前兵力、无 owner/无泛光）；候选王城≥人数：确定性随机选若干、其余删空地；不足：全选再从全图空地随机补齐；仍不足：全房 `MAP_TOO_SMALL` + 票清零回 waiting；开局首帧 fit 整图（`gameStarted.preset` + `fitMapOnStart`，用户操作后交还镜头）；`初9999` 仍不溢出格子。 |
| 9 | 官方风格房间设置（倍速等） | 6 项精简：官方 8 档倍速 `0.25/0.5/0.75/1/1.5/2/3/4×`（相对本服基础 `tickMs` 200ms 诚实换算，不称 1× 为官方默认；`RoomState.baseTickMs` 防 3× 反推 201ms）、人数上限 2–16（不低于当前人数）、随机宽/高 4–128、山/城密度 0–40% 合计≤60%；仅房主等待阶段可改，改设置/选图清票且有 aria-live 提示；16 人 16 色；随机图放不下所有王城则 `MAP_TOO_SMALL` 全房提示。 |
| 10 | 对抗性提升与重上下文委派 | 3 个检索子代理 + 3 个并行实现 + 真实浏览器 verifier + 激进 UX 两轮复核 + 显式 M4 视觉评审；详见第 4–6 节。 |

协议升至 **v3**；新增消息 `publishMap/listMaps/getMap/setRoomMap/updateRoomSettings` 与 `mapList/mapDetail/mapPublished`；`RoomState` 增 `settings/mapId/mapName/baseTickMs`、玩家摘要增 `spectating`、`gameStarted` 增 `preset`；地图用 base64 打包 nibble / uint16 城兵，WS `maxPayload` 提到 256KB。详见 `packages/protocol/src/index.ts`。

## 2. 官方规则校对摘要（详细报告：`docs/research/rules-audit.md`）

- **`turn2` 与 `turn2.`**：官方界面把一整个完整回合显示为 `Turn N`，点号 `Turn N.` 表示同一完整回合的**后半回合（half-turn）**，不是独立标识符。官方每人每半步可行动一次；默认 1× = 1000ms/完整回合。
- 官方**先移动后收入**；偶数 raw 时城/王 +1，每 50 raw 领地 +1。仓库是“先收入后行动、200ms/tick”，属有意简化。
- 官方平地原主守赢、城初始兵 40–50；仓库≥翻格、20–39。官方破王逐格半兵、互破可交换；仓库“破王吞并整方含兵力、成环中立”是上轮已定稿的自定义契约。**本轮只校对报告，没有擅自改旧规则。**
- 官方视野/记忆与仓库三档实现不同（仓库有持久地形记忆）；观战是官方行为，本轮按用户需求实现为本作旁观。
- **官方 v31.4.6 没有 Ocean/Water**（`o` 是 Observatory 天文台）。所以海洋不是“按官方规则”，而是本作自定义扩展；已在代码注释、报告与本文件诚实注明。官方编辑器上限 50、候选王城不足从空地补、城守军可指定（±9999）；仓库按用户要求支持 128×128、城兵 1–9999。官方大厅确有 speed/maxPlayers/宽高/密度等，仓库只上其中 6 项，不把扩展项冒充官方。

## 3. 自动化与构建（终稿实测）

- `pnpm typecheck`：四包全过。
- `pnpm test`：**225/225** —— game-core 39、protocol 12、server 55、web 119；新增覆盖海洋、预设王城足够/不足/删余、城市初始兵力情报、旁观全图与终局 diff 先于 gameEnded、MapStore 持久化/校验/同名、房间设置权限与清票、8 档倍速、自动开局失败全房反馈（含 `RoomError.broadcasted` 防双 toast）、16 色、地图 128 编解码、首访存储异常、编辑/房间纯函数、记忆城“初N”语义、旁观焦点/zoom、预设 fit 数学等；既有 93 项不回归。
- `pnpm build` 通过（TEMP/TMP 指向 `.tmp-build` 的既有环境处理）：server tsup + web vite；web JS 915.78kB（gzip 278.97kB）/ CSS 67.14kB（gzip 14.92kB），仅有 chunk 体积告警（`index-BXHO_Wss.js` / `index-DLGb1Frp.css`）；最终构建后 `node tests/e2e.mjs` 再次真实跑通（roomId `GU4B`）。
- 本轮最后源码/构建基线见 git 日志（源码、验证文档各自提交）。

## 4. 真实浏览器端到端验证（详细：`docs/research/browser-verification.md`）

- 真实生产构建 + 真实 WebSocket + 三个浏览器 context（Chrome/Edge headless + SwiftShader）；临时数据与脚本只在 `.review-tools/verify`（不入库）。
- 09:39 构建终验 `FINAL_OK true`：A 首访昵称门（仅入口、Esc/遮罩无效、空提交提示、Enter+localStorage）；B 编辑器 12×9 拖拽/右键擦/五画笔统计、发布成功、`/api/maps` 与 `MAP_STORE_FILE` 逐格一致（城 73）、载入副本；C 房主设置同步/非房主只读/改设置清票/选图双方显示/1440 与 390 无横溢；D 三人预定图：全图 108 格无未知、无 owner 泄漏、仅 3 座记忆城 `army=73`、4 候选仅己方为 Base（其余 `terrain=1,owner=0,army=0`）、3 人随机分到不同正式王城；E 朝海按键被忽略（焦点不动、0 帧、0 回执）；F1–F17 旁观全链路（受击者 0.9s 内自动旁观、24/24 全图、远处王城显露、旁观输入 0 move 帧、刷新 token 重连仍全图、第三方断线→胜者结果卡→继续旁观→结束旁观条、双方一致）；旁观条 1440/1024/900/800/390 五档几何居中且 0 HUD 重叠、390 端点 44×44 缩放可点、结果卡焦点循环/Esc/焦点落回旁观条、console issues=0；`tests/e2e.mjs` 已适配首访门与本轮 UI 并真实跑通（roomId SB9B）。
- 本轮最后一次视觉微调（预定图 fit 整图、编辑器舞台、海洋提亮、发布按钮成功态、同名拒绝等）之后的重建复验见 `docs/research/browser-verification.md` 第 8 节：**自动 32 项 PASS + 1 项 `MANUAL_PASS`（D-fit），0 FAIL**；新增验证包括 12×9 编辑器画布 576×432、发布 `已发布 ✓` 成功态、同名 `MAP_NAME_TAKEN` toast、`gameStarted.preset=true`、设施禁用态。D-fit 的自动像素 bbox 启发式因暗记忆格/阈值断续而不稳（`colRun 138..761`≈理论 139.5..760.5，行扫描受 HUD 干扰），没有伪造自动 PASS——由显式 M4 直接读 10:02 `preset-start-overview.png` 确认“B1 已解决：12×9 整图含外框完整居中入视口”；`docs/visual-review/round2-*.png` 为 10:01–10:02 终稿新构建实拍（不是旧 tick/合成图）。
- 诚实边界：headless SwiftShader 刷新重建 canvas 约 22s，仅说明环境慢，不是产品帧率；静帧/探针不能替代长时间真人手感验收。

## 5. 激进对抗评审两轮（`docs/research/aggressive-review-round1.md` / `round2.md`）

Round1 真机+源码发现并全部交修：**P0 4 项**（localStorage 异常白屏/卡门、16 席仅 8 色、4×4 高密度 16 人有人无王城仍开局、自动开局 `MAP_TOO_SMALL` 仅末票者收到且 UI 票态不同步）；**P1 10 项**（旁观条动画吞 translateX 不居中且压 HUD、清票无说明/无 aria-live、预设图随机参数仍可改却不生效、32 字地图名撑破 390 房页、编辑器丢稿/副本名截断/成功条 stale、128 手机画布不能平移、规则藏 title 且键盘不能编辑、移动端旁观无缩放、结果卡焦点落背景等）；P2 4 项（16 人首屏看不到投票设置、3× 反推基础 201ms、记忆城无“初”语义、断线宽限提示语错误）。

Round2 复核（09:39 构建）：**P0 4/4 PASS；P1 9 项 PASS、P1-6 部分**（旧成功条/副本名已修；“同名重新发布仍新增重复”）；**P2 4/4 PASS**。随后按复核建议在终稿改为**同名发布拒绝 `MAP_NAME_TAKEN`**、文案改为“另存为新地图”，并修掉循环告知；该最后小修未再由激进代理复跑（由单测/协议测试覆盖）。

## 6. M4 视觉终审（显式 `workbuddy / minimax-m4`，`docs/research/m4-round2-review.md`）

- 首轮只读 5 张 09:42 终稿图：内部参考 **7.5/10，可交付、无阻断**；指出暗态海洋与空地过近、编辑器说明小字过淡/发布按钮状态不呼应、房间密度数值重复与禁用按钮像主按钮。
- 复看（加入“地图应是主体/全站明暗统一”标准）：内部参考下调 **7.0/10，其中编辑器约 5/10**，提出三项：
  - **B1 预定图开局取景未把整图放进视口** → 已修：`gameStarted.preset` + `fitMapOnStart`，12×9 在 1440×900 fit 到 1.4375 整图居中加入视口；50×50 fit 到 0.38 显示整图（1440×900 略触 MIN_ZOOM），128×128 居中显示更大范围。
  - **B2 编辑器地图不是主体** → 本轮做了可做的结构改善：舞台最小高度（56vh/560px）、画布双轴居中、小图更大单元格（12×9→576×432、32×24→608×456、128×128→1024×1024 滚动）、说明字号与成功态、城/王城色差；但**没有**重排为“全屏画布+漂浮工具岛+右侧抽屉”，该方向留待用户决定。
  - **B3 全站亮/暗不统一** → **未在本轮执行**全站换肤（大厅/房间/编辑器仍亮色、对局/昵称门暗色）。AGENTS 原有美术方向以对局深海军蓝为主；本轮没有收到明确“统一暗色”的用户指令，擅自全局改肤风险大，故诚实保留为待讨论项，不冒充已解决。
- 其它已采纳的小修：暗态/可见海洋提亮（记忆海洋亮度约为记忆空地 1.48×，live 为 memory 1.62×）；编辑器规则文案可见 + 键盘编辑 + 绘制/移动模式；房间密度去重、禁用“开始对局”改灰；“初”前缀与图例；旁观条居中、缩放按钮、焦点循环；`初9999` 尺寸适配（14–15px 档）；预设图 dock 图例。
- **M4 终稿改动复看（`docs/research/m4-round2-final-check.md`，显式 M4，只看 10:01–10:02 新图）**：**B1 已解决**（12×9 整图含外框完整居中入视口、无 HUD 遮挡）；**B2 实质改善、不再阻断**（画布约 576×432、舞台撑满、层级清晰、发布成功态可读；仅剩少量右侧空白/舞台底边裁切，非阻断）；无新阻断/回退，海洋明暗可辨、设置禁用态清楚；内部参考 **7.8/10（编辑器约 7.5）**。**B3 全站明暗统一仍未做，继续列为未解决。**
- **诚实结论**：M4 的终稿改动复看已撤销 B1/B2 阻断（7.8/10）；剩下唯一未解决的设计项是 B3（全站亮/暗不统一）与编辑器彻底改为“全屏画布+漂浮工具岛+抽屉”的方向。我们采纳并修了 B1、部分 B2 与全部小修，B3/彻底重排需要用户拍板后再做，不冒充已完成。M4 评分只是内部参考，不等于用户认可。静帧不能证明动效、交互手感与性能。

## 7. 已知边界 / 未做

- B3 全站暗色统一、编辑器“画布全屏 + 漂浮工具岛 + 抽屉”重排：未做，待用户取舍。
- 官方规则差异（收入顺序、城兵 40–50、平手规则、破王半兵、Turn N. 显示）只校对未改；若要对齐属新一轮规则变更。
- 同名发布改为拒绝而非 updateMap；要“更新已有地图”需后续加版本/更新协议。
- 海洋是本作自定义扩展，不可宣称官方规则；随机图默认不生成海洋（只来自预设图/显式配置）。
- 真实长时间试玩、跨机器帧率、手机真实触摸手势（仅真实浏览器窄屏/键盘+按钮，不含双指 pinch）未验证。
- M4 未审全部截图（只审指定几张），不能替代真人审美/验收。

## 8. 相关文件

- 研究：`docs/research/rules-audit.md`、`official-settings.md`、`official-maps.md`
- 验证：`docs/research/browser-verification.md`、`aggressive-review-round1.md`、`aggressive-review-round2.md`、`m4-round2-review.md`
- 真机图：`docs/visual-review/round2-name-prompt.png`、`round2-editor-published.png`、`round2-room-settings-wide.png`、`round2-preset-overview.png`、`round2-spectator-eliminated.png`
- 代码入口：`packages/game-core/src/{types,map,fog,game}.ts`、`packages/protocol/src/index.ts`、`apps/server/src/{room,roomManager,mapStore,wsServer}.ts`、`apps/web/src/components/{NamePrompt,MapEditorView,RoomView,GameView,GameOverModal,SpectatorBanner}.tsx`、`apps/web/src/game/{PixiBoard,bloomRules,movement,rememberedIntel,boardFit}.ts`
