# Generals Web

基于 TypeScript 的网页版 generals.io 风格联机策略游戏骨架。

## 技术栈

- apps/web：React + Vite + PixiJS + Zustand
- apps/server：Node.js + Fastify + WebSocket (ws) + Zod
- packages/game-core：纯 TypeScript 游戏规则（地图、移动、增长、视野、胜负、确定性回放）
- packages/protocol：前后端共享消息类型和 Zod 校验
- Docker Compose：本地/服务器部署，Caddy 可选 HTTPS

## 开发运行

```powershell
cd E:\generals-web
pnpm install
pnpm dev
```

- 网页：http://localhost:5173
- 服务端：http://localhost:8080
- WebSocket：ws://localhost:8080/ws

Vite 会把 /api 和 /ws 代理到服务端。

## 生产运行

```powershell
pnpm build
pnpm start
```

构建后由 Node 服务同时托管静态网页和 WebSocket，访问：

http://localhost:8080

## Docker

只启动应用（映射 8080）：

```powershell
docker compose up -d --build
```

带 Caddy（默认监听 80，适合局域网直连；绑定域名后按 Caddyfile 注释启用 443）：

```powershell
docker compose --profile https up -d --build
```

WebSocket 会校验同源 `Origin` 并限制单连接消息频率；使用反向代理时请保留原始 `Host` 头（仓库默认 Caddy 配置已保留）。

## 测试

```powershell
pnpm test
pnpm typecheck
pnpm test:e2e
```

`test:e2e` 会先构建生产包，再启动临时服务，用本机 Chrome/Edge 开两个独立会话验证：创建/加入房间、显式投票、Pixi 棋盘、聊天、键盘操作、断线超时判胜。可用 `BROWSER_PATH` 指定浏览器，`E2E_OUTPUT_DIR` 指定截图目录。

## 常用环境变量

- `PORT`：服务端口，默认 `8080`
- `HOST`：监听地址，默认 `0.0.0.0`
- `DISCONNECT_GRACE_MS`：对局中断线重连宽限期，默认 `30000`（30 秒）；超时后清空领地并判负
- `MAP_WIDTH` / `MAP_HEIGHT`：地图尺寸，默认 `50 × 50`（3–256 的整数）
- `TICK_MS`：权威 tick 间隔，默认 `200`（20–10000 的整数）
- `MAX_PLAYERS`：房间人数上限，默认 `8`（2–32 的整数）
- `WEB_DIST_DIR`：静态网页目录，默认自动定位 `apps/web/dist`
- `MAP_STORE_FILE`：发布地图的 JSON 持久化文件，默认 `<cwd>/data/maps.json`（运行数据不入库）

## 目录结构

```text
generals-web/
  apps/
    server/          Fastify + WebSocket 房间服务
    web/             React + PixiJS 客户端
  packages/
    game-core/       纯规则核心
    protocol/        消息协议与校验
  docker/
    Caddyfile
  docker-compose.yml
```

## 当前骨架已接通

- 创建 / 加入房间，房间号分享
- 至少两名玩家，显式投票后开局
- 首访昵称门（必填、localStorage 持久化；顶栏仍可改名）
- 5Hz 权威 tick，服务端计算视野并发送 diff
- 移动、聊天、断线宽限期保留与 token 重连
- 断线宽限期内保留座位，超时淘汰，剩余玩家自动获胜
- 语义事件流（capture / city / base / gameEnded）
- PixiJS 分层渲染和事件驱动特效调度
- 淘汰后自动全图旁观；终局结果卡可“继续旁观”（只移动焦点、不出兵）
- 等待房间可选「随机生成」或已发布预定地图；可调 8 档游戏倍速、人数上限、随机尺寸、山/城密度（改设置会清准备票）
- 地图编辑器（最高 128×128）：空地/山/城/王城候选/海洋五画笔、城初始兵力、命名发布、服务端持久化（`GET /api/maps`）
- 预定地图开局全图静态情报：山/城位置、记忆城“初N”初始中立兵力；候选王城隐藏，按人数随机分配并在不足时从空地补齐
- 自定义海洋地形：不可通行、不可占领、无收入（官方无此地形，属本作扩展）
- 胜利判定：只剩一名玩家拥有领地时结束
- Docker 部署配置

## 规则资料与评审记录

- `docs/research/rules-audit.md`：官方规则详细校对（含 `Turn 2` / `Turn 2.` 半回合语义、收入顺序、城兵、破王等差异）
- `docs/research/official-settings.md` / `official-maps.md`：官方大厅设置与地图格式调研
- `docs/visual-review/round2-*.png` 与 `docs/round2-review/README.md`：本轮真机图、验证与 M4/激进评审采纳记录
- `docs/round3-review/README.md`、`docs/research/browser-verification-round3.md`、`docs/visual-review/round3-*.png`：全站深海军蓝暗色 + 地图编辑器桌面工作台（全屏画布/漂浮工具岛）的终稿与真机验证

## 后续扩展方向

- 账号、战绩和 SQLite/PostgreSQL
- 回放、观战房间、官方扩展地图地块（swamp/observatory 等）
- 更多特效、音效、皮肤
- 更多模式配置（队伍/fairness 等）
- 房间匹配与排行榜
