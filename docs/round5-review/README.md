# 第五轮交付记录（2026-12-18）

本轮从 `f470b9a`（第四轮亮色/编辑器/海洋/中立/镜头 WIP 已提交）继续，完成用户 15 项玩家反馈与两条追加意见：

- 去掉所有界面数字前“初”前缀，直接显示数字；
- 只保留地图库唯一空白 `复制agent提示词`，不为每张图生成提示词；
- 去掉房间“最大玩家数”选项，局域网容量由服务端固定上限处理。

## 1. 十五项反馈落点

| # | 反馈 | 实现 |
|---:|---|---|
| 1 | 地图导入导出 + Agent 可读提示词 | `apps/web/src/editor/mapTransfer.ts`：`generals-map` v1 JSON（`.`/`^`/`C`/`B`/`~`/`N` 字符行 + 稀疏兵力表）；编辑器与地图库均支持导入（文件/粘贴）与导出下载；地图库页头唯一 `复制agent提示词` 复制空白模板；详见 [map-format.md](../map-format.md)。 |
| 2 | 独立地图列表页、查看/复制编辑/删除 | 新 `MapLibraryView.tsx` + `MapPreview.tsx`；顶栏“地图库”入口，不新增伪流程步骤；三列卡片、搜索、大预览、`复制并编辑`（fork 名 `原名 · 副本`）、导出、删除确认默认聚焦取消；服务端 `deleteMap` WS + `DELETE /api/maps/:id` + `GET /api/maps/:id`；删除后等待房间自动清空选图并清票，进行中对局不受影响。 |
| 3 | 房间选自定义图隐藏随机参数 + 预览，重排 UI | `RoomView.tsx` 左列“房间头 → 地图方案卡 → 玩家与开局规则 → 投票”，右侧独立滚动聊天；预定图时房主与玩家都不渲染随机尺寸/山密度/城密度，显示公开预览（候选王城按空地显示，不泄露）与统计；切回随机立即恢复控件；地图方案卡固定 16:10 预览区。 |
| 4 | 发包与渲染优化 | 服务端无变化 tick 不发送（standings 仅在变化时附带）；客户端 `tickPrediction.ts`/`useProjectedTick` 在权威 tick 间本地推进显示回合；地图详情缓存与请求去重；`viewportCulling.ts` + `PixiBoard` 视口外裁剪（3 格安全环，平移不空白），数字/标签/泛光/特效/地形绘制限制在视口覆盖范围。 |
| 5 | 可调低画质设置（所有界面小齿轮） | `quality.ts` 全局持久化两档“标准 / 低画质”，`QualityMenu.tsx` 统一组件；大厅/房间/地图库顶栏、编辑器右上岛、对局排行榜标题行均可用；对局内即时生效不重建棋盘/不清选中。低画质在 $1\times$ 屏也把 backing resolution 降为 $0.75\times$，关闭泛光、Top5 标签、粒子/特效，保留地形/迷雾/王城/HUD。 |
| 6 | G 键回王城 | `GameView` 按 `g` 调 `findOwnBase` + `board.recenter`，轻提示“镜头已回到王城”；旁观/无己方王城忽略。 |
| 7 | virtual camera 不始终被候选框钦定 | `cameraMotion.ts` 修正回 $0.04$/帧；`PixiBoard` 移除每帧/松手/滚轮/resize 的 selection clamp，`setSelected(...,{armSelectionClamp})` 是唯一“候选框移动后复位一次”的入口，拖动或缩放后可自由停留。 |
| 8 | 被占领海洋消失后变普通地面 | 核心 `advanceTick` 归零时保留 `terrain=TileType.Ocean, owner=0, army=0`（不再改 `Empty`），淘汰与胜负判断不变；客户端仅在占领且兵力 $>0$ 时画占领叠层与数字。 |
| 9 | 编辑器油漆桶与撤回 | 左侧画笔岛保留数字键 1–6 六画笔，新增 `F` 填充桶（四连通同地形、沿用当前画笔/初始兵力、Esc 取消、右键仍单格擦）；底部新增撤销/重做（Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z，64 步，一次拖动/填充/尺寸/清空/载入/导入一步，输入框保留原生撤销）。 |
| 10 | 泛光被海吃掉 | `bloomRules.ts` / `PixiBoard` / `bloomField.ts`：可见海洋不再从 `bloomMask`/`destination-out` 中扣除，相邻领地的外向泛光可柔和落到可见海洋上；海洋自身不发光，雾/记忆/未知与中立仍完全遮罩。 |
| 11 | 高亮王城 | `boardGlyphs.ts` / `boardTheme.ts`：王城静态暖象牙/金色外环 + 深色隔离线 + 皇冠，不依赖 owner 色、不呼吸、不泛光，低画质与远景仍清楚。 |
| 12 | R 键与点击当前焦点调走 $50\%$ 兵 | 协议 `move.split?: boolean`、核心 `MoveCommand.split`、服务端待执行队列全链路支持：移动 $\lfloor sourceArmy/2\rfloor$、源格保留其余；`GameView` 再次点击当前已选己方焦点或按 `R` 切换 `splitMode`（选中框双环 + $\frac12$ 徽标与轻提示），选中格变化自动复位。 |
| 13 | 未控兵时移动候选框不被山挡住 | `movement.ts`：普通光标/旁观焦点允许进入已知山；只有真正出兵或延续路线时才把已知山当阻挡，相关单测更新。 |
| 14 | 空地与迷雾对比不够 | `boardTheme.ts`：可见空地偏灰白（`0x3f4a56`）、已探索更冷更亮（`0x142438`）、未见近黑（`0x02050a`）、海洋更偏青蓝（`0x176387`）且波纹更亮；地形板色与图标同步调整，`boardTheme.test.ts` 锁定明度阶梯与海陆差；雾侧仍不发光。 |
| 15 | 主要逻辑代码拆分 | `PixiBoard.ts` $4240\to2960$ 行，拆出 `boardGlyphs.ts`、`boardContours.ts`、`bloomField.ts`、`boardBackdrop.ts`、`boardTerritory.ts`、`boardSelection.ts`、`boardTheme.ts`、`boardGeometry.ts`、`viewportCulling.ts`；`MapEditorView.tsx` 拆出 TopBar/Palette/Dock/Drawer/Overlays/Viewport/History hooks；`styles.css` $6195$ 行拆为 `styles/*.css` 模块并用 `@import` 汇入；`GameView` 抽出 `gameViewControls.ts`/`gameViewHooks.ts`/`tickPrediction.ts`。 |

## 2. 追加意见落实

- **数字前“初”前缀全部移除**：`INTEL_NUMBER_PREFIX=''`，游戏内记忆城/中立守军只显示数值（如 `45`、`-5`、`0`）；`MapPreview` 摘要直接显示 `20–39` / 数值；`GameView` 图例改为“记忆守军=开局兵力”，说明其是预设图开局已知守军而非实时兵力（可为负）。全仓 UI 搜索确认无 `初数字` / `初=` / `初N` 残留，“初始兵力”等正常标签保留。
- **只保留一个 `复制agent提示词`**：地图库页头按钮文本精确为 `复制agent提示词`，复制不含当前图的空白模板；移除卡片“复制此图 Agent 提示词”、编辑器顶栏按钮/弹窗/状态；`buildMapAgentPrompt()` 无参并始终返回空白模板；同时修正提示词中海洋归零语义为“恢复未占领海洋，不是普通空地”。
- **移除房间“最大玩家数”选项**：`RoomSettings`/`updateRoomSettings` 删除 `maxPlayers`（发送会被 `INVALID_SETTING` 拒绝）；房间容量固定取服务端配置（默认 16、环境变量可覆盖，技术上限于 16 色上限）；RoomView 删除下拉/只读摘要，房间与大厅人数都不再显示容量分母；`LobbyView` 房间行显示 `房主 X · A 人`。

## 3. 验收结果

- 类型检查：`pnpm typecheck` 四包通过。
- 单元测试：`pnpm test` **351/351** 通过（game-core 57、protocol 13、server 70、web 211）。
- 生产构建：`pnpm build` 通过；仅 Vite chunk $>500\text{kB}$ 体积提醒。
- 真实浏览器（$1440\times900$，Chrome + 生产包 + 临时地图库 + 双上下文）：通过；详见 [browser-verification-round5.md](../research/browser-verification-round5.md)。
- 显式 `minimax-m4` 短审：无阻断；详见 [m4-round5-review.md](../research/m4-round5-review.md)。

## 4. 最终截图

均来自最终构建、真实 Chrome/WebSocket，`$1440\times900$`、DPR 1：

- `docs/visual-review/round5-lobby.png`
- `docs/visual-review/round5-map-library.png`
- `docs/visual-review/round5-room-preset.png`
- `docs/visual-review/round5-room-guest.png`
- `docs/visual-review/round5-editor.png`
- `docs/visual-review/round5-game-standard.png`
- `docs/visual-review/round5-game-low.png`

## 5. 仍留边界

- 未进行长时间真人试玩；静帧与自动测试不能证明手感、帧率或长时间疲劳。
- 生产 web chunk 仍约 $992\text{kB}$（gzip 约 $302\text{kB}$），Vite 有体积提醒，未做路由级代码分割。
- M4 只审了 6 张静帧，且复审后未读首页逐帧动效；首页艺术字动效按用户要求保留，未因“疑似残影”删除。