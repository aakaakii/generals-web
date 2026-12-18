# Generals Web

基于 TypeScript 的网页版 Generals 风格局域网联机策略游戏。

## 技术栈

- `apps/web`：React + Vite + PixiJS + Zustand
- `apps/server`：Node.js + Fastify + WebSocket (`ws`) + Zod
- `packages/game-core`：纯 TypeScript 规则核心（地图、移动、增长、视野、胜负）
- `packages/protocol`：前后端共享消息类型与 Zod 校验
- Docker Compose：本地/局域网部署，Caddy 可选 HTTPS

## 开发运行

```powershell
cd E:\generals-web
pnpm install
pnpm dev
```

- 网页：http://localhost:5173
- 服务端：http://localhost:8080
- WebSocket：`ws://localhost:8080/ws`

Vite 会把 `/api` 与 `/ws` 代理到服务端。

## 生产运行

```powershell
pnpm build
pnpm start
```

构建后由 Node 服务同时托管静态网页和 WebSocket，访问 `http://localhost:8080`。

## Docker 部署

仓库提供多阶段 `Dockerfile`、Compose（默认局域网 HTTP + 可选 `caddy` HTTPS profile）、`.env.example` 与 `docker/Caddyfile`。服务端使用 `tsup` 打成自包含单文件，运行镜像不携带 `node_modules`，并移除 npm/npx/corepack；Linux/amd64 产物约 $59.4\text{ MiB}$。本机构建镜像并导出到服务器的最小流程：

```powershell
docker build --pull -t generals-web:local .
docker save generals-web:local -o generals-web-local.tar
```

服务器载入后，复制 `.env.example` 为 `.env`，按需修改 `APP_IMAGE`、`APP_BIND`、`APP_PORT` 或 `SITE_ADDRESS`，再执行 `docker compose up -d --no-build`；启用公网 HTTPS 时使用 `docker compose --profile https up -d --no-build`。完整步骤、环境变量、HTTPS、防火墙、健康检查、备份与升级回滚见 [docs/deployment-docker.md](docs/deployment-docker.md)。

## 测试

```powershell
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
pnpm perf:128
```

当前基线：四包类型检查通过；`pnpm test` 共 **412** 项（game-core 63、protocol 13、server 82、web 254）；生产构建通过；$1440\times900$ 双客户端真机 E2E、官方冒烟、路径队列回归、本地经济零包验收与第六轮页面回归通过。`pnpm perf:128` 在本机 AMD Radeon D3D11 上对 $128\times128$ 满压力图测得约 $74.97\text{ FPS}$（空闲与手势均通过 $30\text{ FPS}$ 断言），不能拿 SwiftShader 软件渲染结果代替硬件结论。若 Windows 上 Vite 报 esbuild 临时文件权限错误，可先把 `TEMP` / `TMP` 指向工作区临时目录再构建。

## 常用环境变量

- `PORT`：服务端口，默认 `8080`
- `HOST`：监听地址，默认 `0.0.0.0`
- `DISCONNECT_GRACE_MS`：断线重连宽限期，默认 `30000`
- `MAP_WIDTH` / `MAP_HEIGHT`：随机地图尺寸，默认 `50 × 50`
- `TICK_MS`：权威 tick 基础间隔，默认 `500`（这是本服 `$1\times$`，不是官方默认值）
- `MAX_PLAYERS`：服务端固定房间容量，默认 `16`（2–16；房间界面不提供可调的“最大玩家数”选项）
- `WEB_DIST_DIR`：静态网页目录，默认 `apps/web/dist`
- `MAP_STORE_FILE`：发布地图 JSON 持久化文件，默认 `<cwd>/data/maps.json`（运行数据不入库）

## 当前功能

- 线性流程：大厅 → 备战 → 对局；全站亮色，对局内保留暗色 shader 画布与亮色浮岛 HUD；首页 `GENERALS` 艺术字动效保留。
- 首访昵称门与本地持久化；存储异常不白屏。
- 大厅房间列表、创建/加入房间、房主八档倍速与随机图尺寸/密度、显式投票开局、改设置清票提示；无“最大玩家数”选项。
- 独立地图库页面（顶栏入口）：三列地图卡片与轻量 canvas 缩略图、大预览缩放/拖动/适应、复制并编辑（fork）、导出 JSON、删除确认（默认聚焦取消）；只保留一个空白 `复制agent提示词`；缩略图保持静态，预览显示出生点颜色与图例。
- 预定地图方案：房间内房主与玩家都显示公开地图预览（隐藏候选王城及其颜色，支持滚轮/按钮缩放与拖动），隐藏随机尺寸/密度控件；切回随机即恢复。
- 地图编辑器（最高 $128\times128$）：全屏画布工作台 + 漂浮工具岛；六画笔（空地/山/城/王城候选/海洋/中立兵力）、数字键 `1–6`、`F` 四连通油漆桶（`Esc` 取消）、`Ctrl+Z` / `Ctrl+Y` 撤销重做、滚轮缩放、中键拖动、JSON 导入导出、命名发布、同名拒绝、草稿确认、已发布地图抽屉；王城候选支持不分组与 $8$ 个色组染色，城与中立初始兵力支持负数。
- 地图传输 JSON 契约（含 `baseColors` 出生点颜色）与 Agent 提示词见 `docs/map-format.md`。
- 规则：默认 `$500\text{ms/tick}$` 为 `$1\times$`；随机选王城时同色候选最多同时选中 $1$ 个；占领海洋每 tick 掉 1 兵、归零恢复为未占领海洋（本作自定义地形，非官方）；中立守军固定不增长不产收入；记忆城/中立守军直接显示数值，不加“初”前缀；相邻敌对格相向移动时按实际出兵量碰撞，大者继续、平手双方退回。
- 对局：排行榜按总兵力优先排序（同兵力再比土地）；G 回己方王城；R 或再次点击当前已选焦点切换 $50\%$ 出兵；未控兵时方向键候选框可进入山；虚拟相机只在候选框每次移动后做一次窗口复位，拖动/缩放/松手后不再持续拉回；路径执行中切换焦点不清空原队列，后续步距追加执行。
- 低画质两档（“标准 / 低画质”）全站画质齿轮入口、全局持久化、对局内即时切换；低画质降低渲染分辨率并关闭泛光/Top5/粒子等。
- 渲染与网络优化：视口外裁剪、逐格状态差量与数字快路径、泛光/选择框/Top5/特效缓存、海洋不再吞掉相邻领地泛光、王城静态暖金/象牙双环高亮、空地/已探索/迷雾三档对比提高；Base/City 收入与每 $24$ 回合全局奖励由客户端本地结算，纯收入 tick 不发 `tick` 包，排行榜以稀疏收入摘要及权威 standings 对账。
- 淘汰/胜利自动旁观、断线宽限与 token 重连；Docker 部署配置见 [docs/deployment-docker.md](docs/deployment-docker.md)。

## 规则资料与评审记录

- `docs/research/rules-audit.md`：官方规则校对（`Turn 2` / `Turn 2.` 半回合语义、收入顺序、城兵、破王等差异）
- `docs/round8-review/README.md`、`docs/research/browser-verification-round8.md`：第八轮硬件 WebGL 性能更正、满压力 $30\text{ FPS}$ 验收、最小 Docker 镜像构建与真机回归
- `docs/round7-review/README.md`、`docs/research/browser-verification-round7.md`：第七轮路径队列、本地经济零包、渲染/网络性能优化与真机验收
- `docs/round6-review/README.md`、`docs/research/browser-verification-round6.md`、`docs/research/m4-round6-review.md`：第六轮出生点染色、预览缩放、排行榜排序与相向碰撞交付、真机与 M4 短审
- `docs/visual-review/round6-*.png`：第六轮最终真机截图（地图库/缩放/编辑器染色/房间预览/排行榜）
- 历史轮次：`docs/round2-review/`、`docs/round3-review/`（第三轮暗色已被第四轮亮色取代，仅作历史）

## 后续扩展方向

- 账号、战绩与持久化后端
- 回放、观战房间、官方扩展地形
- 音效、皮肤、更多模式配置
