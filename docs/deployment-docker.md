# Docker 部署指南（SQLite / 公网 HTTPS / GHCR）

本文对应仓库当前部署方式：`app` 容器内的同一个 Node 进程同时托管静态网页、`/api`、`/ws` 与 `/healthz`；域名 HTTPS 由可选的 `caddy` profile 提供。应用本身不依赖外部数据库或 Redis。

## 1. 部署形态与边界

- **局域网 / 直接访问**：默认只启动 `app`，通过 `${APP_BIND}:${APP_PORT}` 访问，默认 `0.0.0.0:8080`。
- **公网域名 / HTTPS**：启用 `--profile https`，额外启动 Caddy，自动申请并续期证书，并把 HTTP 与 WebSocket 反向代理到 `app:8080`。
- **单实例部署**：房间、WebSocket 连接、进行中的对局和断线重连计时器都在 Node 进程内存中。重启、重建容器或升级 `app` 都会清空当前房间和对局。不要执行 `docker compose up --scale app=2`，也不要在多个主机上共享同一个数据目录。
- **持久化数据**：
  - `DATABASE_FILE=/app/data/generals.db`：SQLite 数据库，保存用户、密码哈希、会话、邀请码、rating 与对战记录。
  - `MAP_STORE_FILE=/app/data/maps.json`：已发布地图 JSON。
  - 两者都位于命名卷 `app_data` 的 `/app/data` 下。SQLite 文件数据库启动时强制开启 WAL、外键约束与 `busy_timeout = 5000ms`，并在启动时自动执行事务化迁移。
  - WAL 模式还会在 `/app/data` 生成 `generals.db-wal` 与 `generals.db-shm`。备份时不能只复制运行中的 `generals.db`，见第 9 节。
- **SQLite 边界**：`node:sqlite` 是本地文件数据库，适合单机单实例；不适合多实例并发写入，也不建议放在 NFS/SMB 等网络文件系统上。未来需要水平扩展时，应改用独立数据库并增加房间状态协调层。
- **镜像最小化与 Node 版本**：多阶段构建，构建阶段使用 `pnpm@8.15.6`；构建、CI 测试与运行阶段统一固定为 Node `22.24.0`（Docker 标签 `node:22.24.0-alpine`，Actions `node-version: 22.24.0`）。运行阶段只保留 `dist/index.js`、`package.json`、前端静态产物与 `/app/data`，不携带 `node_modules`，并移除 npm、npx、corepack、yarn。Node `22.13.0` 起 `node:sqlite` 已无需 `--experimental-sqlite` 即可直接加载；Node 22 仍将其标记为实验性 API，并可能在 stderr 输出一次 `ExperimentalWarning`。容器使用非 root 用户 `node`，通过 `SIGTERM` 平滑退出。具体体积以实际 CI/构建日志为准。
- **鉴权**：用户名不可修改，密码使用 scrypt 哈希；会话 token 只把 SHA-256 摘要保存进 SQLite。登录成功设置 `generals_session` Cookie，默认有效期 $30$ 天；HTTP 下为非 `Secure`，HTTPS（包括 Caddy 转发 `X-Forwarded-Proto: https`）下自动加 `Secure`。公网部署必须使用 HTTPS。

## 2. 服务器准备

服务器需要 Docker Engine 与 Docker Compose v2 插件。应用镜像已经包含 Node.js 运行时，服务器不需要安装 Node.js 或 pnpm。

```bash
docker --version
docker compose version
sudo mkdir -p /opt/generals-web/docker
sudo chown -R "$USER":"$USER" /opt/generals-web
```

如果从私有 GHCR 镜像拉取，服务器还需要能访问 `ghcr.io`，并配置只读包权限的登录凭据，见第 3.1 节。

## 3. 上线方式

### 3.1 推荐：由 GitHub Actions 构建并发布到 GHCR

仓库已包含 `.github/workflows/docker.yml`，流程如下：

1. 在 `main` 分支 push，或在 `v*` 标签 push，自动构建并发布镜像。
2. Pull Request 只做类型检查、测试和镜像构建，不推送镜像。
3. 也可以在 GitHub Actions 页面手动运行 `Docker image` 工作流。
4. 工作流先执行 `pnpm typecheck` 与 `pnpm test`，通过后再构建 `linux/amd64` 镜像。

服务器部署目录需要 `docker-compose.yml`、`.env.example` 与（启用 HTTPS 时）`docker/Caddyfile`；可以直接克隆仓库，或只上传这些文件。首次部署先把 `.env.example` 复制为 `.env` 再编辑。

镜像地址为 `ghcr.io/<owner>/<repo>`，常用标签包括：

- `latest`：默认分支的最新构建；
- `sha-<commit>`：按提交锁定，适合生产回滚；
- 分支标签（例如 `main`）；
- 版本标签与次版本标签（推送 `v*` 标签时由 metadata-action 生成）。

**GitHub Secrets 与权限**：

- 同仓库构建发布不需要手动新增自定义 Secrets；`docker/login-action` 使用 Actions 自动提供的 `secrets.GITHUB_TOKEN` 登录 GHCR。
- 工作流已声明 `contents: read` 与 `packages: write`。请确认仓库或组织的 Actions 策略允许工作流向 GHCR 写入包，例如仓库 **Settings → Actions → General → Workflow permissions** 不被限制为只读；若组织有额外包权限策略，也需要放行。
- 首次发布后，确认 GHCR 包已关联当前仓库，并设置合适的可见性：公开包可以由服务器匿名拉取；私有包需要在服务器上用具备 `read:packages` 权限的 PAT 登录：

```bash
echo "$GHCR_READ_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
```

不要把 PAT 写进 `.env`、Compose 文件、GitHub Actions 日志或仓库。服务器 `.env` 推荐把镜像固定到具体版本或 `sha-...` 标签，不要长期使用浮动 `latest`：

```dotenv
APP_IMAGE=ghcr.io/<owner>/<repo>:sha-<commit>
APP_BIND=127.0.0.1
APP_PORT=8080
DATABASE_FILE=/app/data/generals.db
MAP_STORE_FILE=/app/data/maps.json
SITE_ADDRESS=play.example.com
```

然后执行：

```bash
docker compose pull app
docker compose --profile https up -d --no-build
```

### 3.2 备选：在服务器或本机构建并导出镜像

在有 Docker daemon 的机器上：

```powershell
cd E:\generals-web
$version = Get-Date -Format 'yyyyMMdd-HHmm'
$image = "generals-web:$version"
docker build --pull -t $image .
docker save $image -o "generals-web-$version.tar"
```

把 `docker-compose.yml`、`.env.example`、`docker/Caddyfile` 和镜像 tar 上传到服务器后：

```bash
cd /opt/generals-web
cp -n .env.example .env
# 编辑 .env，使 APP_IMAGE=generals-web:<version>
docker load -i generals-web-<version>.tar
docker compose up -d --no-build
```

服务器只需要保留 `docker-compose.yml`、`.env`、`docker/Caddyfile` 和镜像 tar；不需要源码或 Dockerfile。若在服务器源码目录直接构建，则使用：

```bash
cp .env.example .env
docker compose build --pull
docker compose up -d --no-build
```

不要在未实际执行 `docker build` 的环境中把“构建成功”写进发布记录。

## 4. 环境变量

复制 `.env.example` 为 `.env` 后按部署场景修改。Compose 为应用提供以下默认值。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_IMAGE` | `generals-web:local` | 镜像标签；GHCR 场景改为 `ghcr.io/<owner>/<repo>:<tag>` |
| `APP_BIND` | `0.0.0.0` | 宿主机监听地址；配合 Caddy 对外服务时建议改为 `127.0.0.1` |
| `APP_PORT` | `8080` | 宿主机端口；容器内固定为 `8080` |
| `DATABASE_FILE` | `/app/data/generals.db` | SQLite 文件路径；容器内必须位于 `/app/data` 才受 `app_data` 卷保护 |
| `MAP_STORE_FILE` | `/app/data/maps.json` | 已发布地图 JSON 路径；同样必须位于 `/app/data` |
| `DISCONNECT_GRACE_MS` | `30000` | 断线重连宽限期，范围 $0$ 到 $3600000\text{ms}$ |
| `MAP_WIDTH` / `MAP_HEIGHT` | `50` | 随机地图默认尺寸，范围 $3$ 到 $256$ |
| `TICK_MS` | `500` | 本服基础 tick；$500\text{ms/tick}$ 是 $1\times$，范围 $20$ 到 $10000$ |
| `MAX_PLAYERS` | `16` | 服务端固定房间容量，范围 $2$ 到 $16$；房间界面不显示“最大玩家数”选项 |
| `SITE_ADDRESS` | `:80` | 仅 `https` profile 的 Caddy 使用；公网填域名，如 `play.example.com` |
| `HTTP_PORT` / `HTTPS_PORT` | `80` / `443` | Caddy 映射到宿主机的端口 |

容器内固定设置 `NODE_ENV=production`、`HOST=0.0.0.0`、`PORT=8080`、`WEB_DIST_DIR=/app/apps/web/dist`。`DATABASE_FILE` 与 `MAP_STORE_FILE` 在 Dockerfile 中也有 `/app/data/...` 默认值，Compose 会优先使用 `.env` 中的值。

只运行 Node 而不使用容器时，服务端默认把两者解析为 `<cwd>/data/generals.db` 与 `<cwd>/data/maps.json`（见 `apps/server/src/config.ts`）。Docker 运行目录是 `/app/apps/server`，因此镜像和 Compose 必须显式固定到 `/app/data`，不要删除这两个环境变量。

## 5. 首次启动与邀请码

### 5.1 启动

局域网直接访问：

```bash
docker compose up -d --no-build
```

公网 HTTPS：

```bash
docker compose --profile https up -d --no-build
```

浏览器访问 `http://<服务器 IP>:8080`（局域网），或 `https://play.example.com`（HTTPS）。系统没有默认账号或默认密码；第一个用户必须使用邀请码注册。

### 5.2 第一次启动的 $10$ 个普通邀请码

在全新的 SQLite 数据库上，应用首次创建时会生成并打印 $10$ 个 6 位普通邀请码；它们只能使用一次，并会记录在数据库中：

```bash
docker compose logs --tail=200 app
```

日志中会有一行形如：

```text
[bootstrap] 初始邀请码（只显示一次，共 10 个）：XXXXXX YYYYYY ...
```

这是“每个数据库只执行一次”的初始化：`app_meta` 中的标记确保后续重启、重建容器或升级不会再次生成。请立即把日志内容保存到受控位置；不要提交到 Git，也不要贴在公开聊天或截图中。

若日志已被轮转覆盖，可以用运行时镜像内置的 `node:sqlite` 只读查询尚未兑换的初始化邀请码：

```bash
docker compose exec -T app node -e 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.env.DATABASE_FILE || "/app/data/generals.db"); const rows = db.prepare("SELECT code FROM invite_codes WHERE kind = ? AND created_by_user_id IS NULL AND redeemed_by_user_id IS NULL ORDER BY created_at, code").all("normal"); console.log(rows.map((row) => row.code).join(" ")); db.close();'
```

不要通过删除 `generals.db` 来“重新生成”邀请码：那会同时清空用户、会话、邀请码和战绩。已登录玩家可以在个人主页消耗 $1$ rating 生成普通邀请码；普通码的额度和扣分逻辑在服务端执行。

### 5.3 管理员邀请码（只允许运维生成）

管理员码格式为 `ADM-XXXXXXXX`（前缀 `ADM-` 加 $8$ 位无歧义大写字母/数字），同样是一次性邀请码。约束如下：

- HTTP 与 WebSocket **没有**生成管理员码的路由；`POST /api/invites` 只能生成普通邀请码并扣除 $1$ rating。管理员账号也不能在应用内自行生成管理员码或把别人提升为管理员。
- 管理员码只能通过自包含运行镜像的运维 CLI 生成：

```bash
docker compose exec -T app node dist/index.js --generate-admin-invite
```

该命令使用服务端当前解析出的持久化 `DATABASE_FILE`（容器默认 `/app/data/generals.db`），在启动 HTTP/WS 服务前执行并立即退出；stdout 只输出一行 `ADM-XXXXXXXX`，不经过任何 HTTP/WS 路由。

不要对 `:memory:` 或临时数据库生成正式管理员码：`:memory:` 会被 CLI 拒绝，临时数据库中的邀请码不会进入生产 `app_data` 卷，重启或换容器后不可用。若 `app` 当前未运行，使用一次性容器时也必须挂载同一个 `app_data` 卷：

```bash
docker compose run --rm --no-deps app node dist/index.js --generate-admin-invite
```

源码环境也可在构建后执行 `pnpm --filter @generals/server exec node dist/index.js --generate-admin-invite`，同样必须让 `DATABASE_FILE` 指向当前持久化数据库。该命令不启动 HTTP/WS 服务，也不会通过 HTTP/WS 暴露管理员码生成能力。

兑换后该管理员码立即失效；管理员身份只影响地图管理权限，不会在用户名旁显示特殊颜色或 badge。

**保管与轮换**：

- 管理员码等价于管理员账号的首次入口凭据，应逐个管理员单独生成，不要复用；生成后立即交给本人并尽快兑换。
- 不要写入 `.env`、GitHub Secrets、Compose 文件、源码、工单或群聊。建议放入密码管理器或受控的离线记录。
- 当前版本没有管理员码过期时间、HTTP 吊销接口或自动轮换任务。若未兑换的管理员码泄露，应在维护窗口备份数据库后，直接删除 `invite_codes` 中对应的 `ADM-...` 行，再生成新码。例如：

```bash
docker compose exec -T app node -e 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.env.DATABASE_FILE || "/app/data/generals.db"); db.exec("PRAGMA busy_timeout = 5000"); const result = db.prepare("DELETE FROM invite_codes WHERE code = ? AND kind = ? AND redeemed_by_user_id IS NULL").run(process.argv[1], "admin"); console.log("deleted=" + result.changes); db.close();' ADM-XXXXXXXX

### 5.4 封禁账号与手工 rating（运维）

管理员也可以在别人的公开主页点「封禁用户」并二次确认；该入口只对管理员显示，不能封禁自己，也没有解禁界面。运维需要直接处理账号时，使用与运行服务相同的 `DATABASE_FILE`：

```bash
docker compose exec -T app node dist/index.js --ban-user <用户名>
docker compose run --rm --no-deps app node dist/index.js --ban-user <用户名>

docker compose exec -T app node dist/index.js --set-rating <用户名> <rating>
```

- `--ban-user` 是永久封禁：把 `rating` 设为哨兵 `-1`、`banned` 置 1，并在同一事务删除该用户全部会话。重复执行是幂等的（不会解禁）。该账号不能再次登录，旧 Cookie、`/api/me` 与 WebSocket 升级会被拒绝；在线用户由服务端封禁接口立即以 4001 断开并移出/淘汰房间。若服务运行中通过 CLI 直接改库，在线 socket 会在后续房间同步或心跳时发现封禁（通常 30 秒内）并断开，建议在维护窗口执行。
- `--set-rating` 只改当前 rating（非负有限，按服务端 4 位小数精度保存；网页仍按两位小数显示），不会撤销会话，也不修改历史战绩、最高分或匹配记录。已封禁账号的 rating 固定为 -1，该命令会拒绝；应先使用 `--ban-user` 而不是把封禁当作普通扣分。
- 两条命令都沿用 `DATABASE_FILE`（未设置时默认 `<cwd>/data/generals.db`），拒绝 `:memory:`。执行前应备份 SQLite；不要直接删库或绕过服务手工改 `users`，尤其在服务运行时。当前版本没有解禁 UI/CLI，解禁需停服并备份后由运维直接处理数据库。
```

- 若已兑换的管理员码泄露，按管理员账号失陷处理：立即停止对外服务、保留数据库副本、由运维核查并撤销可疑会话/处理账号，再恢复服务。不要只更换邀请码而保留已泄露的管理员会话。

## 6. 公网 HTTPS、Caddy 与 Cookie

### 6.1 启用 `--profile https`

前置条件：

1. 域名的 `A` 记录指向服务器公网 IPv4；若配置 `AAAA`，同时确认 IPv6 可达服务器。
2. 云安全组和主机防火墙允许公网访问 TCP $80$ 与 $443$，并允许 Caddy 出站访问 ACME 服务。
3. `.env` 中设置 `APP_BIND=127.0.0.1`、`SITE_ADDRESS=play.example.com`，并保持 `HTTP_PORT=80`、`HTTPS_PORT=443`。

启动：

```bash
docker compose --profile https up -d --no-build
```

Caddy 使用仓库内的 `docker/Caddyfile`，把 HTTP 与 WebSocket 反向代理到 `app:8080`，并保留原始 `Host`；`reverse_proxy` 会自动处理 WebSocket Upgrade。证书和 Caddy 配置保存在 `caddy_data`、`caddy_config` 卷中。启用 profile 后，后续 `logs`、`down`、`up` 命令请保持一致携带 `--profile https`。

页面使用 `http://` 时客户端连接 `ws://<host>/ws`；页面使用 `https://` 时自动连接 `wss://<host>/ws`，不需要额外开放 WebSocket 端口。使用外部 Nginx 或其他代理时，不要启动 `caddy` profile，并确保代理保留 `Host`、转发 `X-Forwarded-Proto` 并为 `/ws` 配置 Upgrade。

### 6.2 登录 Cookie 与安全边界

- Cookie 名：`generals_session`。
- 属性：`Path=/`、`HttpOnly`、`SameSite=Lax`、`Max-Age=2592000`（$30$ 天）；请求为 HTTPS 或代理传入 `X-Forwarded-Proto: https` 时追加 `Secure`。
- Cookie 不设置 `Domain`，按当前主机生效；服务端 Session 记录保存在 SQLite，注销会撤销会话。
- `/healthz`、静态页面与 `/api/auth/login`、`/api/auth/register` 无需登录；`/api/me`、`/api/rooms`、`/api/maps`、`/api/invites` 与 `/ws` 需要有效会话。
- 公网直接暴露 `app:8080` 时，密码、Cookie 和 WebSocket 都以明文传输；必须通过 Caddy/HTTPS，或仅在可信局域网内使用直接 HTTP。

## 7. 上线验证

### 7.1 容器与健康检查

```bash
docker compose ps
docker compose logs --tail=100 app
curl -fsS http://127.0.0.1:8080/healthz
```

`docker compose ps` 中 `app` 应显示 `healthy`（启用 HTTPS 时可用 `docker compose --profile https ps` 同时查看 Caddy）；`/healthz` 返回类似：

```json
{"ok":true,"rooms":0,"protocolVersion":4}
```

`rooms` 随当前等待中/进行中的房间数变化。容器健康检查由镜像内 Node 的 `fetch` 请求 `/healthz`，不依赖额外安装 `curl`。

### 7.2 鉴权与 Cookie 冒烟

未登录访问应返回 $401$：

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/rooms
```

在浏览器中登录后，开发者工具 Network 应看到：

- `/api/auth/login` 返回 $200$，响应包含 `Set-Cookie: generals_session=...`；
- 页面使用的 `/ws` 握手返回 $101$，升级请求带有同一 Cookie；
- 未登录时 `/ws` 握手应被拒绝并返回 $401$。

公网域名场景再执行：

```bash
curl -I http://play.example.com
curl -fsS https://play.example.com/healthz
```

HTTP 应重定向到 HTTPS，HTTPS 应返回健康 JSON。

### 7.3 持久化与权限验证

```bash
docker compose exec -T app id
docker compose exec -T app ls -la /app/data
```

正常运行时应看到 `node` 用户（通常 UID/GID 为 `1000`），且 `/app/data` 可由该用户写入。随后：

1. 注册一个使用邀请码的账号；
2. 发布一张地图；
3. 重启 `app`：`docker compose restart app`；
4. 重新登录，确认账号、邀请码状态、rating/战绩与发布地图仍在。

重启会清空当前房间与对局，这是内存模型的预期行为。检查 SQLite 日志模式：

```bash
docker compose exec -T app node -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.env.DATABASE_FILE || '/app/data/generals.db'); console.log(db.prepare('PRAGMA journal_mode').get()); db.close();"
```

应看到 `journal_mode` 为 `wal`。

### 7.4 Node 22.24.0 与 `node:sqlite` 冒烟

Dockerfile 在移除包管理器后会在运行镜像内执行同一条检查，CI 也在 Node 22.24.0 的测试任务中执行它。本机或 CI 可直接运行（不需要 `--experimental-sqlite`）：

```bash
node -e "const { DatabaseSync } = require('node:sqlite'); new DatabaseSync(':memory:').close()"
```

退出码应为 $0$。Node 22 可能向 stderr 输出 `ExperimentalWarning`；这不代表需要添加 flag，也不能把它误判为 stdout 中的管理员邀请码。 升级 Node 22 补丁版本时，同步修改 Dockerfile 的两处 `FROM` 与工作流的 `node-version`，并重新执行该命令与镜像构建。

## 8. 日志

所有服务使用 Docker `json-file` 驱动，Compose 默认限制为每个容器 $10\text{MB} \times 3$ 个文件。

```bash
docker compose logs -f --tail=200 app
docker compose --profile https logs -f --tail=200 caddy
```

应用标准输出和错误输出都进入 `docker compose logs app`。`[bootstrap]` 邀请码日志只出现一次；地图或 SQLite 持久化失败时，以应用日志中的具体错误为准。

## 9. 备份与恢复

### 9.1 备份对象

`/app/data` 中至少包含：

- `generals.db`、`generals.db-wal`、`generals.db-shm`（SQLite 及 WAL 文件）；
- `maps.json`（已发布地图）。

SQLite 使用 WAL 时，运行期间只复制 `generals.db` 可能漏掉最新事务，或得到不一致的快照。优先使用 SQLite 在线一致性备份；地图文件由服务端以临时文件加原子重命名写入，可以单独复制当前文件。

### 9.2 在线备份 SQLite 与地图

以下命令假设 `app` 正在运行：

```bash
cd /opt/generals-web
stamp=$(date +%F-%H%M%S)
mkdir -p backups
docker compose exec -T app rm -f /tmp/generals-backup.db
docker compose exec -T app node -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.env.DATABASE_FILE || '/app/data/generals.db'); db.exec('PRAGMA busy_timeout = 5000'); db.prepare('VACUUM INTO ?').run('/tmp/generals-backup.db'); db.close();"
docker compose cp app:/tmp/generals-backup.db "backups/generals-$stamp.db"
if docker compose exec -T app test -f /app/data/maps.json; then
  docker compose cp app:/app/data/maps.json "backups/maps-$stamp.json"
fi
docker compose exec -T app rm -f /tmp/generals-backup.db
cp .env "backups/env-$stamp.bak"
```

`VACUUM INTO` 会产生一致的独立 SQLite 快照，不依赖直接复制 `-wal`/`-shm`。尚未发布过地图时 `/app/data/maps.json` 可能不存在，上面的条件判断会跳过地图复制。把备份复制到服务器之外，并定期做恢复演练；备份文件中的会话 token 摘要、密码哈希和邀请码仍是敏感数据，按生产数据保管。

### 9.3 恢复

恢复前先停止 `app`，避免运行中的连接继续写入；同时清理旧的 WAL/SHM，避免把旧事务叠到恢复文件上。使用同一个 Compose 服务挂载 `app_data` 卷的临时容器完成替换：

```bash
cd /opt/generals-web
docker compose stop app
docker compose run --rm --no-deps \
  -v "$PWD/backups:/backup:ro" \
  --entrypoint sh app -c \
  'rm -f /app/data/generals.db-wal /app/data/generals.db-shm && cp /backup/generals-<时间戳>.db /app/data/generals.db && if [ -f /backup/maps-<时间戳>.json ]; then cp /backup/maps-<时间戳>.json /app/data/maps.json; else rm -f /app/data/maps.json; fi'
docker compose start app
```

上述命令把 `/app/data` 恢复到备份时刻：若备份中没有 `maps-<时间戳>.json`，会删除当前 `maps.json`，表示当时尚未发布地图。恢复后执行第 7.1 与 7.3 节检查。若使用 `--profile https`，后续完整启动命令保持一致。

> `docker compose down` 会保留命名卷；`docker compose down -v` 会删除 `app_data`、`caddy_data`、`caddy_config`，等于删除账号、战绩、地图和证书。生产环境禁止随意执行 `down -v`。

## 10. 升级与回滚

### 10.1 升级步骤

1. 按第 9.2 节备份 SQLite、地图和 `.env`，并记录当前镜像标签。
2. 获取新镜像：GHCR 场景执行 `docker compose pull app`；本地 tar 场景执行 `docker load`。
3. 修改 `.env` 的 `APP_IMAGE` 为目标版本或 `sha-...` 标签。
4. 重建容器：

```bash
docker compose up -d --no-build
# 公网 HTTPS：
docker compose --profile https up -d --no-build
```

5. 检查 `/healthz`、登录/Cookie、WebSocket、SQLite 与地图持久化。

升级会重建 `app` 并中断当前房间/对局，请安排在维护窗口。SQLite 迁移由应用启动时自动执行；升级前备份不可省略。

### 10.2 回滚

镜像回滚只需要把 `.env` 的 `APP_IMAGE` 改回旧标签并重新 `docker compose up -d --no-build`，`app_data` 卷保持不变。但如果新版本已经执行了不兼容的数据库迁移，旧镜像可能无法安全打开新数据库；此时应停止 `app`，按第 9.3 节恢复升级前的 SQLite 快照，再启动旧镜像。不要为了回滚删除 `app_data`。

## 11. 常见故障排查

| 现象 | 排查与处理 |
| --- | --- |
| `docker compose` 命令不存在 | 安装 Docker Compose v2 插件；旧版独立 `docker-compose` 不保证兼容 |
| `app` 一直 `unhealthy` 或反复重启 | 执行 `docker compose logs --tail=200 app`；检查数字环境变量范围、`/app/data` 权限、SQLite 文件是否损坏 |
| 局域网无法打开页面 | 公网 HTTPS 配置中的 `APP_BIND=127.0.0.1` 只允许本机访问；局域网直连改为 `0.0.0.0` 或指定内网 IP，并检查防火墙 |
| 浏览器 WS 握手失败或返回 $401$/$403$ | 先确认已登录且保留 Cookie；公网场景确认使用 HTTPS 与随项目 Caddyfile，外部代理保留 `Host`、转发 Upgrade/Connection 与 `X-Forwarded-Proto` |
| 登录响应没有 `Secure` Cookie | 直接 HTTP 不会加 `Secure`；通过 Caddy 时必须确认 HTTPS 终止并转发 `X-Forwarded-Proto: https`。公网不要直接使用明文 HTTP |
| 重启后账号、rating 或地图消失 | 检查 `DATABASE_FILE` 与 `MAP_STORE_FILE` 是否仍为 `/app/data/...`，以及 `app_data` 卷是否被 `down -v` 删除 |
| 重启后地图在但账号/战绩不在 | 检查 `DATABASE_FILE` 是否被改到 `/app/data` 之外；`DATABASE_FILE` 与 `MAP_STORE_FILE` 是两套独立存储 |
| 启动报 SQLite WAL/数据库错误 | 确认数据目录在本地可写卷，不使用不支持 WAL/共享内存的网络文件系统；允许 `node` 用户（UID $1000$）写入 `/app/data` |
| 首次启动日志找不到邀请码 | 用第 5.2 节的只读查询找回未兑换的初始化码；不要删除数据库重新初始化 |
| 管理员码无法通过网页生成 | 预期行为：HTTP/WS 不提供管理员码入口，只能按第 5.3 节在运维终端生成 |
| 多实例后房间/数据异常 | 当前版本只支持单实例；不要 `--scale app=2`，也不要把 SQLite 放到多主机共享盘 |
| HTTPS 证书申请失败 | 确认域名解析到本机、入站 $80/443$ 可达、出站 ACME 可达；查看 `docker compose --profile https logs caddy`，并确认宿主机没有其他服务占用 $80/443$ |

## 12. 最小化现状与后续扩展

当前镜像方向是自包含、单进程、最小运行时：SQLite 使用 Node 内置 `node:sqlite`，地图使用 JSON 文件，Caddy 仅作为可选 TLS 反代。这样可以在一台小服务器上用 Docker Compose 完成部署，不需要额外组件。

若未来需要高可用或跨主机水平扩展，需要同时解决两类状态：把用户/战绩/邀请码迁移到独立数据库，并把房间、WebSocket 与断线计时器迁移到共享协调层；在此之前保持单实例部署。
