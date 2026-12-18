# 新对话交接（GENERALS）

> **最新状态（2026-12-18，第五轮已完成）**：本轮 15 项玩家反馈及两条追加意见（去掉所有数字前“初”前缀、只保留地图库唯一空白“复制agent提示词”、去掉房间“最大玩家数”选项）均已实现；类型检查、351 项单测、生产构建、$1440\times900$ 双客户端真机 E2E 与显式 `minimax-m4` 短审均通过，M4 无阻断。最终图见 `docs/visual-review/round5-*.png`。第四轮亮色/海洋/中立/负兵力/500ms/基础镜头已并入本基线；[HANDOFF-ROUND4.md](HANDOFF-ROUND4.md) 仅作过程快照，以本文件为准。

## 1. 接手必读顺序

1. **[AGENTS.md](AGENTS.md)**：用户偏好与最新口径（已更新：无“初”前缀、无最大玩家数、单个空白提示词、虚拟相机仅候选框移动后复位、海洋归零恢复海洋等）。
2. **[docs/round5-review/README.md](docs/round5-review/README.md)**：本轮 15 项 + 追加意见的交付映射、真实浏览器验证与 M4 记录索引。
3. **[docs/research/browser-verification-round5.md](docs/research/browser-verification-round5.md)** 与 **[docs/research/m4-round5-review.md](docs/research/m4-round5-review.md)**：真机数值、截图说明、M4 两轮短审。
4. **[docs/map-format.md](docs/map-format.md)**：地图导入/导出 JSON 契约与空白 Agent 提示词口径。
5. 历史细节按需看：`docs/round2-review/`、`docs/round3-review/`（暗色历史）、`docs/round4` 无独立目录（已并入本轮）；`docs/logic-review/README.md` 为夜间吞并/队列/回执历史。

## 2. 当前基线

- 仓库 `E:\generals-web`，分支 `main`，无 remote；以 `git log -5 --oneline` 与 `git status --short` 为准。本轮源码/测试与文档分提交。
- 运行数据 `apps/server/data/maps.json`、`dist/`、`.review-tools/` 不入库；根目录用户参考图 `.jfif` 与 `.codex/` 不提交。临时验证脚本在 `.review-tools/verify-r5/`（已忽略）。
- **全站亮色 + 对局暗色画布**：`apps/web/src/styles.css` 仅 `@import` `styles/*.css` 分模块（foundation/lobby/room/game-shell/battlefield/tools-editor/theme-round4/game-hud-round4 + 新增 map-preview/map-library/room-round5/quality/shell-round5）。首页 `GENERALS` 艺术字动效保留；不要恢复第三轮暗色。
- **外壳/导航**：`App.tsx` 管理 `ShellRoute`（library/editor + returnTo）。顶栏右侧有“地图库”和 `QualityMenu`；大厅房间列表卡不再有编辑器按钮；从房间进地图库再返回保留房间/投票；编辑器返回“地图库”。
- **地图库**：`MapLibraryView.tsx` + `MapPreview.tsx`（轻量 canvas，不启动 Pixi）。三列卡片、搜索、导入（文件/粘贴）、`复制agent提示词`（唯一入口，空白模板）、新建、大预览、复制并编辑（fork 名称 `原名 · 副本` 截 32 字）、导出 JSON、删除确认（默认聚焦取消）。房间预览使用 `projection="public"`，候选王城按普通空地显示；地图库使用 `projection="library"` 显示候选。
- **房间页**：`RoomView.tsx` 左列“房间头 → 地图方案卡 → 玩家与开局规则 → 投票”，右列独立滚动聊天。预设图时房主与玩家都不渲染随机尺寸/山密度/城密度，显示公开预览与统计；随机图时在地图卡内显示随机参数；房主规则区只保留八档倍速（**没有最大玩家数**）；顶部/名单只显示当前人数。服务端容量固定取自 `config.maxPlayers`（默认 16，环境变量可覆盖，不可通过房间设置修改；`updateRoomSettings({maxPlayers})` 返回 `INVALID_SETTING`）。
- **地图编辑器**：`MapEditorView.tsx` + `editor/*` 子组件/hook。六画笔数字键 1–6；`F` 四连通油漆桶（保留当前画笔与初始兵力、Esc 取消、右键单格擦）；底部撤销/重做（Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z，最多 64 步，一次拖动/填充/尺寸/清空/载入/导入一步）；导入/导出 `.generals-map.json`、发布、同名拒绝、草稿确认、地图抽屉；右上岛含 `QualityMenu variant="editor"`；不再有每图/编辑器 Agent 提示词入口。
- **核心规则**：`DEFAULT_GAME_CONFIG`：默认 500ms tick（本服 1×，不是官方默认）、默认容量 16。海洋可通行可占领，占领每 tick 掉 1，归零恢复 `TileType.Ocean`（`owner=0,army=0`），不是 `Empty`；中立守军静态；城/中立初始兵力允许负数。`move` 协议与核心支持 `split?: boolean`：移动 `floor(sourceArmy/2)`、源格保留其余；普通仍移动 `sourceArmy-1`。
- **镜头/输入**：`CAMERA_FOLLOW_PER_FRAME=0.04`（已修过 0.08 回归）。`setSelected(..., {armSelectionClamp})` 是唯一候选框窗口复位入口；`onFrame`、指针松开、滚轮、resize、拖动结束均不自动拉回。`G` 回己方王城；`R` 或再次点击当前己方焦点切换 50% 出兵（`data-split-mode`，选中框双环+½徽标）；未控兵时方向键/旁观焦点可进入山，只有真正出兵/续路线才被已知山阻挡。
- **渲染/性能**：`PixiBoard.ts` 已从 4240 行拆至约 2960 行，新增 `boardGlyphs/boardContours/bloomField/boardBackdrop/boardTerritory/boardSelection/boardTheme/boardGeometry/viewportCulling` 等模块与测试。低画质在 1x 屏也降为 0.75× backing resolution，并关闭泛光/Top5/粒子/特效；视口裁剪+3 格安全环，平移不空白；可见海洋接收相邻领地泛光但不自发光，雾/记忆/中立仍遮罩；王城静态暖金/象牙双环+皇冠；空地偏灰白、已探索更冷更亮、未见近黑、海洋偏青蓝，boardTheme 测试锁定对比；无变化 tick 包跳过、standings 去重、客户端 `useProjectedTick` 本地推算显示回合。
- **数字口径**：所有界面中记忆城/中立守军数字直接显示数字（`displayArmyNumber`/`INTEL_NUMBER_PREFIX` 空串，MapPreview 不再有 `初` 前缀）；图例为“记忆守军=开局兵力”。保留“初始兵力”等正常词语。

## 3. 本轮验证快照

- `pnpm typecheck`：四包通过。
- `pnpm test`：**351/351**（game-core 57、protocol 13、server 70、web 211）。
- `pnpm build`：通过（server tsup + web vite；仅 chunk >500kB 提醒；Windows 下 TEMP/TMP 需指向工作区临时目录避免 esbuild 临时文件权限错误）。
- 真机 E2E（`$1440\times900$`，真实 Chrome + 生产包 + 临时 `MAP_STORE_FILE`，双上下文）：房间 `XCYJ`，地图 `M4MHL5D/M8KVCT7/MN9258T` 等；覆盖首访昵称、地图库三列无溢出、唯一 `复制agent提示词`、删除确认默认聚焦取消、fork/编辑器导入导出/填充/撤销重做、房间预设图双侧隐藏随机参数与预览、无“最大玩家数”、开局、低画质切换（标准 1440×900 → 低 1080×675 → 恢复 1440×900）、点击当前焦点与 R 键切 50%、G 回王城、console/pageerror 0。最新截图见 `docs/visual-review/round5-*.png`。
- 显式 `minimax-m4` 短审：首轮无阻断，提 3 条非阻断；已修“房间重复人数徽章”和“已探索/海洋对比偏弱”，保留首页艺术字动效；复审确认三条均已落实、无新阻断。M4 只看静帧，不等于用户认可。

## 4. 不要回退/已知边界

- 不要把“最大玩家数”加回房间 UI；不要为每张图生成单独 Agent 提示词；不要把 `初` 前缀加回数字；不要恢复第三轮暗色或移除首页艺术字动效。
- 不要把候选框 clamp 恢复成每帧/松手自动拉回；不要再把低画质做成仅关闭泛光而不降分辨率。
- 海洋归零必须保持 `Ocean`；不能退回 `Empty`。海洋是自定义地形，不称官方规则。
- 未做长时间真人试玩与跨机器帧率保证；headless SwiftShader 静帧/脚本只证明路径与 DOM/数值，不证明手感。生产 web chunk 约 992kB（gzip 302kB）有体积提醒。
- 用户参考图 `.jfif` 在根目录未提交；后续无需主线读图，需要视觉评审时用短上下文 `minimax-m4` 子代理只看少量指定截图并回短结论，最终图集中展示给用户。