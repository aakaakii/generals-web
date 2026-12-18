# 第八轮交付记录（2026-12-18）：硬件性能口径与最小镜像

本轮处理两项追加要求：更正 $128\times128$ 满压力地图的性能口径，确认硬件 WebGL 帧率达到 $30\text{ FPS}$ 以上；最小化 Docker 运行镜像并尝试构建/发布。

## 1. 性能：先前结论错在测试强制软件渲染

- 第七轮记录的 $3.70\to4.39\text{ FPS}$ 来自强制 `--use-angle=swiftshader` 的 headless Chrome 软件光栅化，不能作为真实设备性能结论，已在本轮正式更正。
- `tests/perf-128.mjs` 改为不指定 SwiftShader，使用浏览器实际可用的硬件 WebGL；并在结果中记录 `WEBGL_debug_renderer_info`。
- 实测环境：Windows、AMD Radeon(TM) Graphics、ANGLE Direct3D11、$1440\times900$、$128\times128$ 满 Glyph 压力图（$60\%$ City、$20\%$ Neutral、$10\%$ Mountain、$10\%$ Empty）：
  - 空闲 $225$ 帧/$3.001\text{ s}$，约 $74.97\text{ FPS}$，mean $13.34\text{ ms}$、p95 $13.4\text{ ms}$、max $14.0\text{ ms}$，long task $0$；
  - 缩放/拖动手势 $195$ 帧/$2.601\text{ s}$，约 $74.97\text{ FPS}$，p95 $13.5\text{ ms}$、max $13.9\text{ ms}$，long task $0$；
  - 空闲 WebSocket $0$ 帧/$0$ 字节，CDP task $184\text{ ms}$、script $73\text{ ms}$；
  - $75\text{ Hz}$ 附近受显示器 rAF cadence 限制，已高于 $30\text{ FPS}$ 门槛。
- 新增命令 `pnpm perf:128`（执行 `pnpm build && node tests/perf-128.mjs`）：脚本断言空闲与手势 FPS 均不低于 $30$、空闲网络为 $0$、浏览器错误为 $0$，同时把机器可读结果写到已忽略的 `test-results/perf-128.json`。
- 该结果是本机硬件单次受控样本，不是跨机器保证；请勿再以 SwiftShader 数值判断真实 FPS。

## 2. Docker 镜像最小化

- `apps/server/tsup.config.ts` 改为把服务端直接依赖全部打包进单文件 ESM（`fastify`、`@fastify/static`、`ws`、`zod` 及 workspace 包），并用 `createRequire(import.meta.url)` banner 解决打包后 CJS 依赖对 Node 内置模块的动态 `require`。
- 服务端自包含产物可在没有 `node_modules` 的目录中运行；本地冒烟已确认 `/healthz`、首页与 `/ws` 均正常，官方 E2E 也使用该产物通过。
- `Dockerfile` 的运行阶段不再复制 `node_modules`，构建阶段删掉前端 `.map`，运行阶段以 `node:22-alpine` 为基础并移除 npm/npx/corepack/yarn；复制服务端单文件、`package.json`、前端静态产物与 `/app/data`，以 `node` 用户运行。
- 运行镜像估计/实测大小：最终 Docker tar $62{,}320{,}640$ 字节（约 $59.4\text{ MiB}$），包含 Linux/amd64 `node:22-alpine` 基础层与一个应用层；相较携带完整生产依赖的镜像，运行阶段不再有 `node_modules`。
- 由于本机没有 Docker daemon，使用 `crane` 在无 daemon 条件下按相同文件布局构建并校验 Docker/OCI 镜像：
  - 基础镜像 `node:22-alpine`（linux/amd64）的 4 个层 + 应用层；
  - 配置覆盖 `NODE_ENV=production`、`HOST=0.0.0.0`、`PORT=8080`、`WEB_DIST_DIR`、`MAP_STORE_FILE`、`WORKDIR=/app/apps/server`、`USER=node`、`EXPOSE 8080`、`VOLUME /app/data`、健康检查与 `STOPSIGNAL SIGTERM`；
  - `crane validate --tarball` 返回 `PASS`；导出根文件系统确认服务端单文件、前端入口/JS/CSS、`/app/data` 存在，npm 包管理器路径已隐藏，`/app/data` 的 UID/GID 为 $1000$。
- 生成产物（已忽略，不提交 Git）：
  - `.review-tools/r8/release/generals-web-20261218-linux-amd64.tar`
  - SHA-256：`7177fb2a5e5338800d07c8c26e70b06b438ec5290207ae81906f06ad5c20348c`
  - RepoTags：`generals-web:20261218`、`generals-web:latest`、`generals-web:local`
- 仍需外部发布目标：本机没有 Docker daemon、没有 registry 登录信息，也没有服务器地址，因此**尚未推送到外部镜像仓库或部署到服务器**。推送/部署需要用户提供以下任一项：registry 仓库与登录凭据、或可 SSH 的服务器、或启动 Docker Desktop/daemon 后的本机权限。镜像 tar 已可直接用 `docker load -i` 载入。

## 3. 本轮验证

- `pnpm typecheck`：四包通过。
- `pnpm test`：**412/412**（game-core 63、protocol 13、server 82、web 254）。
- `pnpm build`：web 与自包含 server 构建通过。
- 自包含 server 冒烟：在无 `node_modules` 的临时目录中启动，`/healthz`、首页 $200$、`/ws` 握手通过。
- 官方 `tests/e2e.mjs`：房间 `8MCY`，大厅、房间、开局、聊天、键盘移动、终局流程通过，浏览器错误 $0$。
- 路径队列 E2E：房间 `FVSL`，队列 $2\to2\to3\to0$，最终焦点正确，错误 $0$。
- 本地经济 E2E：房间 `BYUT`，tick $30$ 双方兵力 $32=1+30+\lfloor30/24\rfloor$，窗口内 WebSocket $0$ 帧/$0$ 字节，错误 $0$。
- 硬件性能：`tests/perf-128.mjs` 房间 `RDHB`，AMD Radeon D3D11 下 $74.97\text{ FPS}$，断言通过。

## 4. 诚实边界

- 本机没有可用 Docker daemon，未实际执行 `docker build`、`docker load`、容器启动或容器内运行测试；上述镜像是按同一文件布局用 `crane` 无 daemon 构建并通过格式/文件系统校验的 Docker tar，部署前仍应在有 Docker 的机器上做一次真实 `docker load -i` 冒烟。
- 硬件性能只测了当前机器和 headless Chrome；不同 GPU、驱动、显示器刷新率与后台负载会有差异。脚本会在硬件 WebGL 下验证门槛，但不等于所有设备都达到同一帧率。
- 未新增视觉截图或视觉 M4 短审；本轮改动不涉及游戏内视觉设计。
