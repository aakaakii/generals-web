# Generals Web

基于 TypeScript 的网页版 Generals 风格在线策略游戏，支持账号注册/登录（邀请码）、rating 与对战记录、等待/进行中房间、旁观与复盘、地图库及地图编辑器。

## 技术栈

- `apps/web`：React + Vite + PixiJS + Zustand
- `apps/server`：Node.js 22.24.0 + Fastify + WebSocket (`ws`) + Zod + Node 内置 `node:sqlite`
- `packages/game-core`：纯 TypeScript 规则核心（地图、移动、增长、视野、胜负）
- `packages/protocol`：前后端共享消息类型与 Zod 校验
- Docker Compose：单实例部署，可选 Caddy 自动 HTTPS；GHCR 自动构建发布

## 开发运行

```powershell
cd E:\generals-web
pnpm install
pnpm dev
```

- 网页：http://localhost:5173
- 服务端：http://localhost:8080
- WebSocket：`ws://localhost:8080/ws`

Vite 会把 `/api` 与 `/ws` 代理到服务端。首次开发运行会在 `apps/server/data/generals.db` 创建 SQLite 数据库，并把 $10$ 个初始普通邀请码打印到服务端日志；地图写入 `apps/server/data/maps.json`。

## 生产运行

```powershell
pnpm build
pnpm start
```

构建后由 Node 服务同时托管静态网页、`/api`、`/ws` 与 `/healthz`，访问 `http://localhost:8080`。生产环境应设置：

- `DATABASE_FILE`：SQLite 文件路径，默认 `<cwd>/data/generals.db`；
- `MAP_STORE_FILE`：已发布地图 JSON 路径，默认 `<cwd>/data/maps.json`。

首次在全新数据库上启动会打印 $10$ 个普通邀请码；后续重启不会再次打印。管理员的 `ADM-XXXXXXXX` 邀请码只能由运维 CLI 生成（Docker 中为 `docker compose exec -T app node dist/index.js --generate-admin-invite`）：它使用当前持久化 `DATABASE_FILE`，stdout 只输出一行管理员码，不是 HTTP/WS 路由，管理员账号也不能在应用内自行生成或提升他人。不要对 `:memory:` 或临时数据库生成正式管理员码。浏览器登录成功后会收到 `generals_session` Cookie（`HttpOnly`、`SameSite=Lax`；HTTPS 下带 `Secure`）。

账号运维同样使用持久化 `DATABASE_FILE`：`node apps/server/dist/index.js --ban-user <用户名>` 会永久封禁账号（`rating=-1`、撤销全部会话、在线连接断开），`node apps/server/dist/index.js --set-rating <用户名> <rating>` 可手工调整未封禁账号的当前 rating。网页端只有管理员在他人公开主页上的二次确认封禁入口，没有通用改 rating 或解禁入口；Docker 中的用法见 [部署文档](docs/deployment-docker.md#54-封禁账号与手工-rating运维)。

## Docker 与 GHCR 部署

仓库提供多阶段 `Dockerfile`、Compose（默认局域网 HTTP + 可选 `caddy` HTTPS profile）、`.env.example`、`docker/Caddyfile` 与 `.github/workflows/docker.yml`。运行镜像与 CI 固定为 Node `22.24.0`（Docker 为 `node:22.24.0-alpine`）；Node `22.13.0` 起 `node:sqlite` 已无需 `--experimental-sqlite`，但 Node 22 仍会将其标为实验性 API。服务端由 `tsup` 打成自包含单文件，不携带 `node_modules`，并移除非运行时包管理器；以非 root 用户 `node` 运行，`/app/data` 命名卷保存 SQLite 与已发布地图。

- 本地/服务器构建并运行：

```powershell
docker build --pull -t generals-web:local .
```

```bash
cp .env.example .env
docker compose up -d --no-build
```

- 推送 `main` 或 `v*` 标签时，GitHub Actions 会自动检查、测试并发布 `ghcr.io/<owner>/<repo>`；Pull Request 只构建不推送。同仓库发布使用自动提供的 `GITHUB_TOKEN`，无需额外自定义 Secrets，工作流需要 `packages: write` 权限；私有 GHCR 包在服务器侧需要具备 `read:packages` 权限的登录。部署时建议在 `.env` 中固定 `APP_IMAGE` 到 `sha-...` 或版本标签。
- 公网 HTTPS 使用 `docker compose --profile https up -d --no-build`，并设置 `APP_BIND=127.0.0.1` 与 `SITE_ADDRESS=<域名>`。

完整步骤、环境变量、邀请码初始化/运维命令、Cookie 与 HTTPS、健康检查、SQLite WAL 备份恢复、升级回滚和单实例边界见 [docs/deployment-docker.md](docs/deployment-docker.md)。本地构建结果以有 Docker daemon 的构建机或 CI 日志为准。

## 测试

Node 22.24.0 可直接加载内置 `node:sqlite`；最短冒烟命令（本机或 CI 均可运行）：

```powershell
node -e "const { DatabaseSync } = require('node:sqlite'); new DatabaseSync(':memory:').close()"
```

```powershell
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
pnpm perf:128
```

具体测试数量、浏览器验收与性能结果以当前提交对应的 CI 日志和硬件 WebGL 验收记录为准；性能目标仍要求 $128\times128$ 满压力地图在真实硬件 WebGL 下至少 $30\text{ FPS}$。若 Windows 上 Vite 报 esbuild 临时文件权限错误，可先把 `TEMP` / `TMP` 指向工作区临时目录再构建。

## 常用环境变量

- `DATABASE_FILE`：SQLite 文件路径，默认 `<cwd>/data/generals.db`
- `MAP_STORE_FILE`：已发布地图 JSON 路径，默认 `<cwd>/data/maps.json`
- `PORT`：服务端口，默认 `8080`
- `HOST`：监听地址，默认 `0.0.0.0`
- `WEB_DIST_DIR`：静态网页目录，默认 `apps/web/dist`
- `DISCONNECT_GRACE_MS`：断线重连宽限期，默认 `30000`
- `MAP_WIDTH` / `MAP_HEIGHT`：随机地图尺寸，默认 `50 × 50`
- `TICK_MS`：权威 tick 基础间隔，默认 `500`（这是本服 $1\times$，不是官方默认值）
- `MAX_PLAYERS`：服务端固定房间容量，默认 `16`（$2$ 到 $16$；房间界面不提供可调的“最大玩家数”选项）

## 当前功能

- 全站账号密码登录与邀请码注册；用户名不可修改；用户主页显示账号类型、rating（界面保留两位小数）、胜/负/场次/最高分、对战记录与普通邀请码生成入口。
- Rating 初始 $0$、下限 $0$，按排名版 Elo 结算；rated 对局改变 rating，unrated 不变。玩家名按 rating 段位着色，名字后显示两位小数 badge；管理员身份不附加特殊颜色。
- 大厅实时展示等待房间与正在进行的游戏，按时间排序；房间只显示编号和参与用户名，进行中的游戏可直接点击旁观。创建房间位于房间面板标题右侧，不再提供房间名输入、按编号加入或刷新按钮。
- 房间支持房主转让（玩家列表内二次确认）、`rated / unrated` 选择、房主倍速与随机图尺寸/密度设置；设置改动清票；开局要求至少 $2$ 人且同意票达到 $\lceil 0.7n\rceil$，取消强制开始。
- 地图库独立成页，支持静态缩略图、大预览缩放/拖动/适应、复制并编辑（fork）、JSON 导入导出、删除确认与权限控制；只保留一个空白“复制agent提示词”；已发布地图显示 owner，创建者或管理员可删除。
- 地图编辑器（最高 $128\times128$）：全屏画布工作台 + 漂浮工具岛；六画笔、数字键 `1–6`、`F` 四连通油漆桶、`Ctrl+Z` / `Ctrl+Y` 撤销重做、滚轮缩放、中键拖动、JSON 导入导出、发布、同名拒绝与草稿确认；王城候选支持 $8$ 个色组，城与中立初始兵力支持负数。
- 规则：默认 $500\text{ms/tick}$ 为 $1\times$；随机选王城时同色候选最多同时选中 $1$ 个；占领海洋每 tick 掉 $1$ 兵、归零恢复为未占领海洋（本作自定义地形，非官方）；中立守军固定不增长不产收入；相邻敌对格相向移动时按实际出兵量碰撞，大者继续、平手双方退回。
- 对局操作：排行榜按总兵力优先排序（同兵力再比土地）；`G` 回己方王城；`R` 或再次点击当前已选焦点切换 $50\%$ 出兵；未控兵时方向键候选框可进入山；虚拟相机只在候选框每次移动后做一次窗口复位；路径执行中切换焦点不清空原队列。
- 终局/被攻占默认自动旁观，不弹阻塞模态；右侧复盘时间轴保存每名玩家王城被攻占前的快照并支持切换；实时旁观可自由拖动且不渲染候选框。
- 全站画质齿轮支持“标准 / 低画质”即时切换与持久化；低画质降低分辨率并关闭高成本效果。渲染包含视口外裁剪、逐格差分、数字快路径与海洋/泛光修复；Base/City 收入与每 $24$ 回合全局奖励由客户端本地结算，纯收入 tick 不重复发包。
- 公网部署使用 SQLite 持久化用户、会话、邀请码、rating 与战绩；已发布地图保存在 JSON 文件。房间与进行中对局仍在单进程内存中，重启会清空，且不支持多实例。

## 规则资料与评审记录

- `docs/research/rules-audit.md`：官方规则校对（`Turn 2` / `Turn 2.` 半回合语义、收入顺序、城兵、破王等差异）
- `docs/round9-review/deployment-verification.md`：第九轮部署与文档侧检查记录、Docker daemon/Compose 阻塞项
- `docs/round8-review/README.md`、`docs/research/browser-verification-round8.md`：第八轮硬件 WebGL 性能更正、满压力 $30\text{ FPS}$ 验收与 Docker 回归
- 历史轮次：`docs/round6-review/`、`docs/round7-review/`、`docs/round2-review/`、`docs/round3-review/` 等保留作历史记录

## 后续扩展方向

- 多实例房间协调与将 SQLite 迁移到独立数据库
- 更完善的观战控制、回放导出与锦标赛模式
- 音效、皮肤与更多官方规则可选模式
