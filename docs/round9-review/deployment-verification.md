# 第九轮部署与文档侧检查记录

本记录对应 `E:\generals-web` 第九轮部署与文档收尾，覆盖 Docker 配置、SQLite 持久化、邀请码、鉴权 Cookie、HTTPS/Caddy 与 GHCR 工作流说明。

## 1. 配置口径核对

- `apps/server/src/config.ts` 读取 `DATABASE_FILE`，未设置时解析为 `<cwd>/data/generals.db`；读取 `MAP_STORE_FILE`，未设置时解析为 `<cwd>/data/maps.json`。
- `Dockerfile` 构建/运行阶段与 GitHub Actions 统一固定为 Node `22.24.0`（`node:22.24.0-alpine` / `node-version: 22.24.0`），运行阶段固定 `DATABASE_FILE=/app/data/generals.db`、`MAP_STORE_FILE=/app/data/maps.json`，并把 `/app/data` 声明为卷、赋权给非 root 用户 `node`。
- Docker Hub 在本次核验时把 `node:22-alpine` 与 `node:22.24.0-alpine` 的 `linux/amd64` 配置都标记为 `NODE_VERSION=22.24.0`（镜像创建时间 `2026-12-16T02:46:32Z`）。Node 官方 `v22.x` 文档记载 `v22.13.0` 起 `node:sqlite` 不再位于 `--experimental-sqlite` 后，但仍标记为实验性 API。
- `docker-compose.yml` 把两个路径继续挂载到 `app_data:/app/data`，默认值与 Dockerfile、`.env.example` 一致；同时保留 `caddy` 的 `https` profile 与 `depends_on: app: service_healthy`。
- `apps/server/src/persistence/database.ts` 对文件数据库启用 `PRAGMA journal_mode = WAL`、`PRAGMA foreign_keys = ON`、`busy_timeout = 5000ms`，并在启动时按 `schema_migrations` 执行事务化迁移。WAL 还会产生 `generals.db-wal` 与 `generals.db-shm`，因此部署文档明确禁止只复制运行中的主数据库文件。
- `apps/server/src/app.ts` 在首次创建数据库时调用 `ensureBootstrapInviteCodes()` 打印 $10$ 个普通邀请码，且用 `app_meta` 标记保证每个数据库只初始化一次；`NODE_ENV=test` 时抑制日志。
- 管理员码只通过自包含运行镜像的 `node dist/index.js --generate-admin-invite` 运维分支生成：使用当前持久化 `DATABASE_FILE`，stdout 只输出一行 `ADM-XXXXXXXX`，不启动 HTTP/WS 服务。`POST /api/invites` 只能生成普通邀请码；管理员账号也不能通过应用内生成管理员码。CLI 会拒绝 `:memory:`，正式码不得生成到临时数据库。
- 登录 Cookie 名为 `generals_session`，属性为 `Path=/`、`HttpOnly`、`SameSite=Lax`、`Max-Age=2592000`；HTTPS 或 `X-Forwarded-Proto: https` 时追加 `Secure`。WS 升级同样要求该 Cookie 对应的有效会话。
- `.github/workflows/docker.yml` 在 `main`/`v*` push 时执行类型检查、测试、构建并推送到 `ghcr.io/<owner>/<repo>`，PR 只构建不推送；测试任务固定 Node `22.24.0` 并执行 `node:sqlite` 冒烟，Docker 构建使用同一 Node 版本的 `Dockerfile`；工作流声明 `contents: read` 与 `packages: write`，使用自动提供的 `GITHUB_TOKEN`，不依赖自定义 Secrets。

## 2. 已执行检查

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| Docker 客户端版本 | `docker --version` | 通过：`Docker version 29.9.2, build a82e528` |
| Compose v2 插件 | `docker compose version` | 阻塞：`docker: unknown command: docker compose` |
| Docker daemon | `docker info --format '{{.ServerVersion}}'` | 阻塞：无法连接 `npipe:////./pipe/docker_engine`，本机无运行中的 daemon |
| 独立 `docker-compose` | `Get-Command docker-compose` | 未安装 |
| GitHub Actions 真实构建与发布 | run `50440558453`（提交 `c8f6f39`） | 通过：`Typecheck and test` 与 `Build and publish image` 均 `success`；Docker Buildx `linux/amd64` 构建并推送 GHCR |
| Docker Hub 基础镜像版本 | 读取 Docker Hub Registry 的 `node:22-alpine` 与 `node:22.24.0-alpine` 清单配置 | 通过：二者 `linux/amd64` 均为 `NODE_VERSION=22.24.0` |
| Node 22.24.0 `node:sqlite` 冒烟 | `npx --yes node@22.24.0 -e "require('node:sqlite') ..."`、ESM `import { DatabaseSync } from 'node:sqlite'` 与 `--experimental-sqlite` 变体 | 通过：直接 require/import 无需 flag；显式 flag 也接受；Node 输出实验性警告 |
| 构建产物实际启动 | 用 Node 22.24.0 执行已生成的 `apps/server/dist/index.js --generate-admin-invite`，使用隔离的临时持久数据库 | 通过：退出码 $0$，stdout 恰为一行 `ADM-XXXXXXXX`；`:memory:` 退出码 $1$ 且 stdout 为空 |
| Compose YAML 解析 | Python `yaml.safe_load('docker-compose.yml')` | 通过：`app`/`caddy` 服务、`app_data:/app/data`、`caddy.profiles=['https']`、三个命名卷均可解析 |
| 环境变量样例 | Node 脚本检查 `.env.example` 的 13 个键 | 通过：`DATABASE_FILE=/app/data/generals.db`、`MAP_STORE_FILE=/app/data/maps.json` |
| 管理员 CLI 分支与守卫 | 隔离验证（非生产操作）：分别以 `DATABASE_FILE=:memory:` 与临时持久文件执行 `node node_modules/tsx/dist/cli.mjs apps/server/src/index.ts --generate-admin-invite` | 通过：`:memory:` 退出码 $1$ 且 stdout 为空；持久文件退出码 $0$，stdout 恰为一行匹配 `ADM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}` 的管理员码 |
| 服务端类型检查 | `pnpm --filter @generals/server typecheck` | 通过 |
| 配置单元测试 | `pnpm --filter @generals/server exec vitest run src/config.test.ts` | 通过：$6$ 项测试 |
| 持久化单元测试 | `pnpm --filter @generals/server exec vitest run src/persistence/database.test.ts src/persistence/invites.test.ts` | 通过：$2$ 个测试文件、$9$ 项测试 |
| SQLite 文档片段 | 在本地 Node `v25.8.1` 的临时数据库上执行初始化码只读查询、管理员码删除、`VACUUM INTO ?`、`PRAGMA journal_mode` 检查 | 通过：查询结果正确、删除影响 $1$ 行、备份可读、WAL 模式为 `wal` |
| Dockerfile 静态检查 | Node 断言 Node 22.24.0 构建/运行阶段、`node:sqlite` 构建期冒烟、`DATABASE_FILE`、`MAP_STORE_FILE`、非 root 用户、卷、健康检查与 `SIGTERM` | 通过 |
| Markdown 代码围栏 | Node 检查 `README.md` 与 `docs/deployment-docker.md` | 通过：围栏数量均为偶数 |
| 差异空白检查 | `git diff --check -- Dockerfile docker-compose.yml .env.example .github/workflows/docker.yml docs/deployment-docker.md README.md docs/round9-review/deployment-verification.md` | 通过（仅存在仓库 LF/CRLF 提示） |

说明：本地 SQLite 片段测试使用 Node `v25.8.1`；另用 `npx node@22.24.0` 对精确 Node 版本、ESM/CJS `node:sqlite` 加载以及生成的 `dist/index.js` 做了实测。GitHub Actions 已在 Ubuntu 构建机上完成真实 Buildx 构建与 GHCR 推送；本机因没有 Docker daemon，仍未在本地 Alpine 容器内启动服务。`Dockerfile` 已在运行阶段加入相同的 `node:sqlite` 构建期冒烟。

## 3. 未执行项与阻塞

- 本机没有可用的 Docker daemon，且没有 `docker compose` 插件，因此未在本地执行 `docker build`、`docker compose config`、`docker compose up`、容器内 `/healthz`、镜像体积测量、容器非 root 权限实测与真实 Caddy TLS 申请；GitHub Actions run `50440558453` 已完成真实 Buildx 构建并成功推送 GHCR。
- 云端构建成功不等于容器运行态已验证；容器启动、Compose 编排、健康检查和 Caddy TLS 仍需在有 Docker daemon 与 Compose v2 的机器上补跑。
- 部署文档已给出这些检查的完整命令；在具备 Docker daemon 的环境中应至少执行：`docker compose config`、`docker compose --profile https config`、`docker compose build`、`docker compose up -d --no-build`、`docker compose ps`、`curl /healthz` 与一次浏览器登录/Cookie/WS 检查。
