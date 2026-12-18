# 新对话交接（GENERALS）

> **最新状态（2026-12-18，第八轮已完成）**：已更正性能口径——此前 $3.70\to4.39\text{ FPS}$ 是强制 SwiftShader 软件渲染，不能作为硬件结论；使用本机 AMD Radeon D3D11 硬件 WebGL 对 $128\times128$ 满 Glyph 压力图实测 $74.97\text{ FPS}$（空闲与手势均通过 $30\text{ FPS}$ 断言）。服务端已打成自包含单文件，Docker 运行镜像去掉 `node_modules`/包管理器，镜像 tar 为 $62{,}320{,}640$ 字节并已通过 `crane validate` 与根文件系统校验；由于本机无 Docker daemon，外部发布仍需目标仓库/凭据或服务器 SSH。`pnpm typecheck`、**412/412** 单测、生产构建、自包含 server 冒烟、官方冒烟、路径队列、本地经济零包与硬件性能验收均通过。详见 [docs/round8-review/README.md](docs/round8-review/README.md)。

## 1. 接手必读顺序

1. **[AGENTS.md](AGENTS.md)**：用户偏好与最新口径（亮色全站、对局暗色 shader、无“初”前缀、无最大玩家数、单个空白 Agent 提示词、虚拟相机仅候选框移动后复位、海洋归零恢复海洋、出生点同色互斥、排行榜按兵力、相向移动碰撞、路径队列不中断、可推算收入本地结算等）。
2. **[docs/round8-review/README.md](docs/round8-review/README.md)**、**[docs/research/browser-verification-round8.md](docs/research/browser-verification-round8.md)**：硬件性能更正、$30\text{ FPS}$ 验收、Docker 最小镜像与打包后真机回归。
3. **[docs/round7-review/README.md](docs/round7-review/README.md)**、`docs/research/browser-verification-round7.md`、**[docs/deployment-docker.md](docs/deployment-docker.md)**：第七轮网络/渲染交付、历史验收与 Docker 部署流程。
4. **[docs/round6-review/README.md](docs/round6-review/README.md)**、`docs/research/browser-verification-round6.md`、`docs/research/m4-round6-review.md`：上一轮出生点染色、预览缩放、排行榜与 M4 短审。
5. **[docs/map-format.md](docs/map-format.md)**：地图导入/导出 JSON 契约、`baseColors` 与空白 Agent 提示词。
6. 历史细节按需看：`docs/round5-review/`、`docs/round2-review/`、`docs/round3-review/`、`docs/logic-review/README.md`；第三轮暗色已被第四轮亮色取代，仅作历史。

## 2. 当前基线

- 仓库 `E:\generals-web`，分支 `main`，无 remote；以 `git log -5 --oneline` 与 `git status --short` 为准。源码/测试、Docker 配置与文档分提交。运行数据 `apps/server/data/maps.json`、`dist/`、`.review-tools/` 不入库；根目录用户参考图 `.jfif` 与 `.codex/` 不提交。
- **全站亮色 + 对局暗色画布**：`apps/web/src/styles.css` 仅 `@import` `styles/*.css` 分模块。首页 `GENERALS` 艺术字动效必须保留，不要恢复第三轮暗色。
- **外壳/导航**：`App.tsx` 管理 `ShellRoute`（library/editor + returnTo）。顶栏右侧有“地图库”和 `QualityMenu`；大厅房间列表卡不再有编辑器按钮；从房间进地图库再返回保留房间/投票；编辑器返回“地图库”。
- **地图库与预览**：`MapLibraryView.tsx`、`MapPreview.tsx`、`mapPreviewView.ts`、`baseColors.ts`。三列卡片、搜索、导入（文件/粘贴）、唯一空白 `复制agent提示词`、新建、大预览、复制并编辑（fork）、导出、删除确认默认聚焦取消。**缩略图静态**；地图库大预览与房间公开预览开启缩放，支持滚轮锚点缩放、放大后左键拖动、双击适应、右下角 `− / 百分比 / + / 适应` 与边界 clamp。大预览与缩略图显示出生点颜色和图例；房间公开预览仍隐藏候选王城位置及颜色。
- **出生点染色**：`BASE_COLOR_COUNT = 8`，`0` 为不分组（默认黄色），`1..8` 为互斥色组。编辑器按数字键 `4` 切到王城画笔后，左侧工具岛显示 $9$ 个色块（不分组色块写“无”）；画笔、拖动、直线、油漆桶、撤销/重做、resize/clear、导入导出、发布详情均携带 `baseColors`。协议/`MapStore`/`wsServer`/`Room.resolveBlueprint()` 全链路透传；旧地图缺字段时全部不分组。
- **随机选王城规则**：同色候选最多同时选中 $1$ 个；候选不足时只能从原始空地补位，不能把同色落选候选重新当空地补入；仍不足则整房 `MapTooSmallError` 报错，不能带病开局。`baseColors` 仅允许标在王城候选格。
- **房间页**：`RoomView.tsx` 左列“房间头 → 地图方案卡 → 玩家与开局规则 → 投票”，右侧独立滚动聊天。预设图时房主与玩家都不渲染随机尺寸/山密度/城密度，显示公开预览与统计，预览可缩放；随机图时显示随机参数。房主规则区只保留八档倍速，**没有最大玩家数**；服务端容量固定取 `config.maxPlayers`（默认 16，可环境覆盖）。
- **地图编辑器**：全屏画布工作台 + 漂浮工具岛；六画笔数字键 `1–6`；`F` 四连通油漆桶（沿用当前画笔、初始兵力与出生点颜色，Esc 取消，右键单格擦）；撤销/重做（Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z，最多 64 步，一次拖动/填充/尺寸/清空/载入/导入一步）；导入/导出 `.generals-map.json`、发布、同名拒绝、草稿确认、地图抽屉；右上岛含 `QualityMenu variant="editor"`；不再有每图/编辑器 Agent 提示词入口。
- **核心规则**：`DEFAULT_GAME_CONFIG` 默认 500ms tick（本服 $1\times$，不是官方默认）、默认容量 16。海洋可通行可占领，占领每 tick 掉 1，归零恢复 `TileType.Ocean`（不是 `Empty`）；中立守军静态；城/中立初始兵力允许负数。`move` 支持 `split?: boolean`：移动 $\lfloor sourceArmy/2\rfloor$，源格保留其余；普通移动保留 $1$。
- **相向碰撞**：`resolveMoves()` 用 tick 开始状态校验全部命令，再检测相邻敌对格的相向 pair。比较实际 `troopsMoved`：大者保留兵力差并继续结算目标，小者 `result: 'repelled'`；平手双方都取消。胜方抵达后仍要正常战胜目标格留下的守军，分裂出兵留下的守军不会被绕过；相向撞王城时按既有吞并/遗产逻辑结算。
- **排行榜**：`apps/web/src/game/leaderboard.ts` 按 `army DESC → land DESC → id ASC`；`GameView.tsx` 使用该排序，`兵力` 表头带 `aria-sort="descending"`、`↓` 与 `.is-sorted` 高亮。
- **镜头/输入**：`CAMERA_FOLLOW_PER_FRAME=0.04`。`setSelected(..., {armSelectionClamp})` 是唯一候选框窗口复位入口；`onFrame`、松手、滚轮、resize、拖动结束均不自动拉回。`G` 回己方王城；`R` 或再次点击当前己方焦点切换 $50\%$ 出兵；未控兵时方向键/旁观焦点可进入山，只有真正出兵/续路线才被已知山阻挡。路径执行中切换焦点不得取消原队列：原步距继续按 FIFO 执行，新方向步距从新焦点追加到同一 route。
- **网络/本地经济**：服务端仍执行权威 `advanceTick()` 与战斗/移动/胜负；对每个在线玩家，以“最后一次成功送达的视图及 tick”预演可见收入的确定性增量，再用 `diffViews(predicted, authoritative)` 产生稀疏差量。纯 Base/City/固定全局收入 tick 不发 `tick`，也不更新送达基线；真实成功发送后才更新 `views`/`viewTicks`，背压合并事件并从最后确认基线恢复。`localEconomy.ts` 在客户端按 `room.tickMs` 推进可见且已占领格子的 Base/City 收入及每 $24$ 回合全局 $+1$，同时本地推进 standings；服务端在占领/摘要变化时携带轻量 `income` 摘要及权威 standings 对账。`GameView` 直接显示已本地推进的 `game.tick`，不要重新叠加旧的 `useProjectedTick`。
- **渲染/性能**：保持视口外裁剪、3 格安全环、低画质 $0.75\times$ backing、关闭泛光/Top5/粒子/特效；可见海洋接收相邻领地泛光但不自发光；雾/记忆/中立仍遮罩；王城静态暖金/象牙双环+皇冠；空地偏灰白、已探索更冷更亮、未见近黑、海洋偏青蓝。`diffBoardState()` 区分地图/泛光/纯数字变化；`PixiBoard` 支持数字快路径、选择框缓存、泛光 scratch/烘焙 stamp/run 合并、Top5 静止死区、特效/背景裁剪与重复变换跳过。性能验收统一用 `pnpm perf:128`（硬件 WebGL，不用 SwiftShader），满 Glyph 图目标不低于 $30\text{ FPS}$。
- **Docker 部署**：`apps/server/tsup.config.ts` 把 `fastify`、`@fastify/static`、`ws`、`zod` 与 workspace 包打进自包含 ESM 单文件，并用 `createRequire(import.meta.url)` banner 兼容 CJS 内置 `require`；运行镜像基于 `node:22-alpine`，不复制 `node_modules`，删除前端 `.map`/npm/npx/corepack/yarn，以非 root `node` 运行。`MAP_STORE_FILE=/app/data/maps.json`、`/healthz` 健康检查与 `SIGTERM`；`docker-compose.yml` 默认局域网 HTTP，`--profile https` 启用 Caddy；`.env.example` 与 `docs/deployment-docker.md` 覆盖本机导出 tar、仓库推送、服务器载入、HTTPS、防火墙、备份恢复与升级回滚。房间/进行中对局/重连计时器只在内存，重启/升级会清空；单实例，不支持水平扩展。
- **数字口径**：所有界面记忆城/中立守军数字直接显示数字，不加“初”前缀；图例解释为开局已知守军。保留“初始兵力”等正常词语。

## 3. 本轮验证快照

- `pnpm typecheck`：四包通过（game-core、protocol、server、web）。
- `pnpm test`：**412/412**（game-core 63、protocol 13、server 82、web 254）。
- `pnpm build`：通过（server tsup + web vite；仅 chunk >500kB 提醒）。产物：web JS `$1{,}014.72\,\mathrm{kB}$`（gzip `$308.64\,\mathrm{kB}$`）、CSS `$159.10\,\mathrm{kB}$`（gzip `$28.93\,\mathrm{kB}$`）、自包含 server `$2.24\,\mathrm{MB}$`；Docker 构建阶段会删除 `.map`。
- 自包含 server 无 `node_modules` 冒烟：`/healthz`、首页 $200$、`/ws` 握手通过；官方 `tests/e2e.mjs` 房间 `8MCY` 通过。
- 路径队列真机 E2E：房间 `FVSL`，队列 $2\to2\to3\to0$，最终焦点 $(5,9)$，`errors: []`。
- 本地经济零包真机 E2E：房间 `BYUT`、tick $30$，双方 Base 兵力 $32=1+30+\lfloor30/24\rfloor$，窗口内 WebSocket $0$ 帧/$0$ 字节。
- 硬件性能（`pnpm perf:128`，AMD Radeon D3D11，$128\times128$ 满 Glyph 图）：空闲 $74.97\text{ FPS}$（mean $13.34\text{ ms}$、p95 $13.4\text{ ms}$、long task $0$），手势 $74.97\text{ FPS}$，空闲网络 $0/0$，task $184\text{ ms}$/script $73\text{ ms}$；高于 $30\text{ FPS}$ 目标。
- Docker 无 daemon 构建：`crane` 生成 Linux/amd64 Docker tar 并通过 `crane validate`、本地 registry 配置检查、根文件系统检查（服务端/前端/数据目录存在，npm 路径隐藏，`/app/data` UID/GID $1000$）；产物 `.review-tools/r8/release/generals-web-20261218-linux-amd64.tar`，SHA-256 `7177fb2a5e5338800d07c8c26e70b06b438ec5290207ae81906f06ad5c20348c`。本机无 Docker daemon，未执行真实 `docker build`/`docker load`/容器启动/TLS。

## 4. 不要回退/已知边界

- 不要恢复“初”前缀、最大玩家数 UI、每图独立 Agent 提示词或第三轮暗色；不要移除首页艺术字动效。
- 不要把候选框 clamp 恢复成每帧/松手自动拉回；不要恢复海洋归零变 `Empty`；不要把中立守军做成增长。
- 不要允许同色出生点在随机开局同时选中 $2$ 个或以上；不要把落选同色候选重新作为补位空地；房间公开预览不要泄露候选王城颜色。
- 不要把地图库缩略图做成可缩放；不要把预览缩放条挤出大预览底部；大预览在 $1440\times900$ 下不得裁掉底部操作按钮。
- 不要恢复“土地优先”的排行榜；不要让相向移动双方交换位置；平手时必须双方挡回；路径执行中切换焦点不得取消原路径。
- 不要把 Base/City 收入或固定全局奖励重新改为逐 tick 逐格发包；不要恢复每 tick 都推送 standings；收入摘要与对账是本地连续排行榜的必要输入，但不应泄露迷雾中的具体格位。
- 未做长时间真人试玩、跨机器真实 GPU 帧率保证、后台标签页恢复 soak 或移动端适配；硬件性能仅为本机 AMD D3D11 单次受控样本。此前 SwiftShader $3.70\to4.39$ 数据已撤回为软件诊断，不得再作为硬件性能结论。
- 实际 Docker 镜像构建/运行仍需有 daemon 的环境；当前镜像 tar 已经 `crane validate` 和文件系统校验，但未实际 `docker load` 运行。外部发布需要 registry 仓库与登录凭据，或可 SSH 的服务器。
- `PixiBoard.ts` 与 `room.ts` 仍是较大的主类；本轮已拆出差量、泛光规则、视口/选择框、背景/特效、收入预测等纯逻辑，但没有做完整结构重写。后续继续拆分时不要破坏已通过的队列、经济、渲染和 Docker 边界。
- 用户参考图 `.jfif` 在根目录未提交；后续无需主线读图，需要视觉评审时用短上下文 `minimax-m4` 子代理只看少量指定截图并回短结论，最终图集中展示给用户。
