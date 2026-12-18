# 第四轮交接快照（2026-12-18 15:26，会话转移用）

> 这是**未完成**的一轮。源码、测试、构建、e2e 已通过，但**真机验收、M4 视觉终审、文档更新、清理与提交尚未完成**。下一会话先读 `AGENTS.md`（只记用户偏好）和本文件。

## 1. 用户本轮原话与状态

用户 11:19 提 9 项（见 §2）。中途追加/纠正：

- **默认 500ms/tick，以这个作为 1×**（已改）。
- 镜头不是 75% 边距触发，而是：**虚拟 target**（鼠标按住拖动按相对 diff 跟手）+ **视口中心、宽高各为视口一半的虚拟窗口**；选中框在窗口外时虚拟 target **立刻 clamp 到恰好包含选中框**（突变）；真实相机每帧按 0.04 向虚拟 target mix；按住鼠标时不 clamp；旁观不渲染候选框、自由拖动、不 clamp（已按此重构）。
- 提到“看起来像横着相间一暗一明的复古显示屏 shader，应该全局启用”；主线查了 PixiBoard/styles/boardExtras/editor 没找到明确来源，**用户随后说“算了，找不到也没关系了，把剩下的改完再说吧”**——此项目前不做，不要再找。
- 用户两次不满：主线把参考图/截图读进了上下文（已写入 AGENTS 禁止）；AGENTS.md 堆技术细节（已重写为 45 行只记偏好，提交 `37c093c`；本轮又更新了镜头模型与 500ms 两条，**未提交**）。

## 2. 九项要求落地情况（全部实现，代码在工作区未提交）

1. **编辑器**：数字键 1–6 切画笔（空地/山/城/王城/海洋/中立兵力）；滚轮以指针为锚缩放 25%–800%，底部 −/百分比/＋/适应窗口；中键拖动平移（画布与舞台都可起拖）；**模式切换 UI/状态全部删除**，左键画、右键擦、中键拖、滚轮缩。aria-label 为 `地图画布，W×H 格`。见 `apps/web/src/components/MapEditorView.tsx`、`editor/editor.css`、`editor/mapEditor.ts`、`mapEditorRenderer.ts`、`mapEditor.test.ts`。
2. **海洋**：可通行、可被占领；每 tick（`advanceTick` 开头、本 tick 移动之前）`army -= 1`，`<=0` 时 `terrain=Empty, owner=0, army=0`；未归零不产任何收入/不增长；多攻平局产生的 owner=0 海洋保留 Ocean（不衰减）。`isImpassableTerrain` 只挡 Mountain。
3. **中立兵力**：`TileType.Neutral = 6`；预设图 `cityArmies[idx]` 即守军（正/负/0 原样），不增长、不产收入、无泛光、非城；被玩家攻占后地形变 Empty（多攻平局保留 Neutral、army 0）。**城与中立初始兵力均允许 −9999..9999**；协议 `encodeCityArmies/decodeCityArmies` 改为 signed int16 LE（旧 0..9999 数据兼容）；MapStore 校验地形 1..6、非零兵力只许 City/Neutral；城 0 仍表示随机 20–39。见 `packages/game-core/src/{types,map,game,fog}.ts`、`packages/protocol/src/index.ts`、`apps/server/src/{mapStore,room}.ts`。
4. **首页艺术字特效**：恢复并重做在亮色主题里（`wordmark-letter-rise` 逐字 0.72s 错峰 + `wordmark-letter-light` 8.4s 扫光 + `wordmark-aura` 9s 呼吸；`prefers-reduced-motion` 降级）。见 `apps/web/src/styles.css`。
5. **镜头**：`cameraMotion.ts` 一阶 mix，60Hz 每帧 0.04（`alpha=1-(1-0.04)^frames`，delta 以 60Hz 帧计，单步上限 6 帧）；旧 spring/velocity 删除。
6. **拖动与虚拟窗口**：`cameraFraming.ts` 重写——虚拟窗口为居中 50%×50%（x∈[25%W,75%W]，y∈[25%H,75%H]）；按选中格矩形 + 6px 屏幕外扩（覆盖选中框括号外沿）判断，每轴独立、最小量 clamp；拖动/按住/旁观不 clamp，松开后立即 clamp；`PixiBoard.ts` 字段 `virtualTarget`（被拖动/约束）、`camera`（真实渲染，逐帧 mix）、`zoomTarget`；旧 `cameraTarget/edgePull*/edgeFollowArmed` 已移除。`GameView.tsx` 的 `applyPlan` 不再无条件居中，`setSelected` 选项 `armSelectionClamp/snap`（`gameViewCamera.ts`）。
7. **C 回焦点 + 两档缩放**：按 `MIN_BOARD_ZOOM=0.38..MAX_BOARD_ZOOM=2.7` 线性插值，低档 0.844（20%）、高档 2.236（80%）；当前 zoom ≥1.54 切低档否则切高档；C 同时把 virtualTarget 设回选中格中心并 `fitMapActive=false`。Space 仅回焦点不改缩放。
8. **旁观**：`setSpectating(true)` → `redrawSelection` 经 `shouldShowSelectionFrame` 不画候选框；不 arm 约束、不自动拉镜头；仍可拖动/滚轮/C/方向键（内部 focus 保留）。淘汰即时切换用 `useLayoutEffect`。
9. **全站亮色**：`styles.css` 重做亮色（冷灰 `#E9ECEF`/`#EEF1F3` 纸白底、墨 `#15171C`、面板 `#F4F6F7`、1px 线、圆角 14–20、轻阴影、薄荷青 `#2FBFBEA` 点缀 <5%）；`boardExtras.css` 全量亮色浮岛（暗 shader 画布上的亮色半透明白胶囊/条）。对局 canvas、owner 色、地形色、shader 未改；对局 HUD 由 `styles.css` 末尾 “In-game HUD islands / Round 4b” 覆盖。参考图风格摘要：`docs/research/reference-style-round4.md`（显式 M4 短上下文只读图后写）。**编辑器也是亮色**（`editor/editor.css`）。
10. **AGENTS.md 精简**：已提交 `37c093c`（24.4KB/120 行 → 6.9KB/45 行，只记要求/偏好）；本轮后追加“虚拟 target/50% 窗口/0.04 mix”和“默认 500ms=1×”两条（未提交）。

### 默认速度（追加）
- `DEFAULT_GAME_CONFIG.tickMs` 200→**500**；server `TICK_MS` 未设默认 **500**（范围仍 20–10000）；`effective = max(20, round(base/speed))`。档位：0.25×=2000、0.5×=1000、0.75×=667、1×=500、1.5×=333、2×=250、3×=167、4×=125 ms。UI 动态读 `room.baseTickMs`；`roomSettings.ts/RoomView.tsx` 注释示例改 500。
- **文档里旧的“200ms 默认”还没改**：`README.md:70`、`HANDOFF.md:56`、`docs/**` 若干；`docs/round3-review` 等历史轮次应保留历史事实，不要追溯篡改，只更新“当前默认”处。

## 3. 验证结果（最终构建，2026-12-18 12:06 后）

- `pnpm typecheck` 四包全过。
- `pnpm test`：**283/283** —— game-core 53、protocol 12、server 60、web 158（17 文件）。新增/重写：Ocean/Neutral/负兵/预设情报/淘汰、int16、MapStore、500ms 档位、mix、50% 虚拟窗口/框边 clamp/拖动/旁观、C 档位、armyNumbers、editor 29 条等。
- `pnpm build`（`TEMP/TMP=.review-tools/buildtmp`）：web **`index-BZlhHaqS.js` 935.73kB / gzip 284.91kB**、**`index-HWUIEvK7.css` 129.68kB / gzip 24.57kB**；server `dist/index.js` 85.27kB。仅 chunk 体积告警。
- `node tests/e2e.mjs` 最终构建 **ok:true，roomId `DKLJ`**，截图 `.review-tools/e2e-r4/`（4 张）。
- 其他已有截图（**均未人工/M4 审**）：`.review-tools/light-theme2/`（10 张：昵称门/大厅/房间房主/错误 toast/2 人房/访客/对局/对局聊天/结果卡/旁观；其 `audit-report.json` 报告 9 状态 1440×900 无横溢、低对比<3:1 为 0、无可见 blur、errors=0；首页 hero 实测逐字 opacity 与扫光位置变化）；`.review-tools/light-theme/`（前任代理过程图）；`.review-tools/e2e-r4/`。**未复制到 `docs/visual-review/`**。
- 未完成：**真机验收代理 `verify-r4` 被用户停止，没有落盘任何文件**（`.review-tools/verify-r4/` 不存在）。因此本轮没有主线/验收代理的 1440×900 真实交互复验（亮色、数字键、滚轮缩放、中键拖动、负兵力发布、500ms 房间文案、对局亮 HUD 等），也没有 **显式 M4 终审**。上轮 3 条非阻断（抽屉竖排字/大厅留白/空地对比）未处理（且亮色重做已改变画面）。

## 4. 当前 Git 与文件状态

- 分支 `main`，无 remote。HEAD `37c093c`（仅 AGENTS 精简）；之前 `5d307b4`、`d6a73a2` 是第三轮暗色+编辑器（已被本轮亮色覆盖，保留历史）。
- **本轮所有代码改动未提交**（36 files changed，+5224/−1466 左右）。未跟踪新增：`apps/web/src/game/{armyNumbers,cameraFraming,gameViewCamera}.ts` 及 `.test.ts`、`docs/research/reference-style-round4.md`；用户参考图 `HYi-lyTasAEGq2l.jfif`、`HYwhE97WQAI6aCx.jfif` 在根目录（用户提供，建议不提交；转 PNG 的副本在 `.review-tools/refs/`）。`.review-tools/` 被 gitignore。
- 已写入的文档只有 `AGENTS.md`（未提交改动）与 `docs/research/reference-style-round4.md`。**HANDOFF.md / README.md / docs/round4-review / docs/research/browser-verification-round4.md 等尚未写**。
- 临时目录（gitignore，可清）：`.review-tools/{buildtmp,e2e-r4,light-theme,light-theme2,refs}`。
- 后台无我们的监听（18488 是 WorkBuddy 自身）；无运行中子代理（verify-r4 已被用户停止）。

## 5. 下一步（按顺序）

1. **不要读任何图片**（用户红线）。看图/评图只给短上下文子代理或显式 `workbuddy/minimax-m4`。
2. 真机验收（1440×900，真实 Chrome + 最新 dist server + WS，参考 `tests/e2e.mjs` 的启动方式，自选空闲端口/临时 `MAP_STORE_FILE`，用完杀自己的 server）：亮色昵称门/大厅/房间（默认 1× 显示 500 ms/回合）、编辑器（亮色、无模式切换、1–6 数字键、滚轮缩放百分比、中键拖动不改计数、城 −23/中立 −7/海洋发布成功并从 API 确认存到负值与 Neutral）、对局/旁观亮 HUD + 暗画布、首页艺术字动效、console/pageerror=0、无横向溢出。截图存 `.review-tools/verify-r4/final/` 并挑终稿复制到 `docs/visual-review/round4-*.png`。可重跑 `tests/e2e.mjs`。
3. **显式 M4 视觉终审**（`workbuddy/minimax-m4` 短上下文，只给风格摘要 + 少量最终截图路径，不让主线读图）：确认亮色是否“按参考图提取风格而非照抄”、首页艺术字是否活、对局暗画布+亮浮岛是否可读、编辑器亮色是否与全站一致；记录分数/阻断/非阻断到 `docs/research/m4-round4-review.md`。若阻断再修。
4. 文档：`HANDOFF.md`（当前基线/必读/已做/边界，含本轮 500ms、虚拟 target 模型、Neutral/Ocean 新规则、亮色、编辑器操作、未做项；**删改旧的 200ms 默认口径**）、`README.md`（默认 tick 500、功能/目录一句）、`docs/round4-review/README.md`（交付记录）、`docs/research/browser-verification-round4.md`（真机数据）；在 `docs/round3-review/README.md` 顶部加“第三轮暗色已被第四轮亮色覆盖，历史保留”。`AGENTS.md` 保持简洁只记偏好，不要把细节回灌。
5. 清理：`.review-tools`、临时 store JSON；确认无 `data/` 入库；参考图 `.jfif` 不提交（或问用户）。`git diff --check`。
6. 提交：源码/测试一提交（如 `feat: light theme, editor controls, ocean/neutral rules and new camera model`），文档/截图/评审一提交；`git status` 干净，`git log --oneline -3`。
7. timeline（`tree-988a85c03687005a`）与 goal `goal-fd549d81-585a-4515-8e33-f4d954198ce0`：标 `camera-virtual-r2`、`verification`、`docs-commit` 等完成；完成时 `get_goal` → `update_goal complete`。

## 6. 关键语义提醒（防回归）

- `advanceTick` 现在返回 `GameEvent[]`（海洋衰减可淘汰玩家），`Room.tick` 已合并这些事件；`evaluateWinner` 会在 tick 内被调用。
- Neutral 平局（多攻无人占领）**保留 Neutral 地形、army=0**；只有玩家实际占领才 `terrain=Empty` 并报 `tileCaptured.terrain=Empty`；不发 cityCaptured/baseCaptured。
- `cityArmies`：City 的 0/缺省 → 默认随机 20–39；负/正显式；Neutral 的 0 是真实 0 守军。全 0 数组编码为空串（解码 undefined）。
- 镜头：`camera` 是真实渲染相机（逐帧 0.04 mix），`virtualTarget` 才被拖动/clamp；不要恢复旧 `cameraTarget` 直控渲染或 75% 安全框。
- 亮色：`styles.css` 里仍留旧暗色基础规则在末尾亮色层之前被覆盖；`boardExtras.css` 已全亮色；不要动 canvas/owner 色/shader。编辑器 CSS 独立在 `editor/editor.css`（亮色）。
- 编辑器缩放 25%–800%、100%=适应窗口；画布 backing 上限每边 4096 / 面积 12M / dpr≤2；中键拖动不改计数；数字键在输入框/Ctrl/Meta/Alt 时不触发。
