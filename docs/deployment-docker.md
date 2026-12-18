# Docker 部署指南（局域网 / 公网 HTTPS）

本文对应仓库当前实际运行方式：`app` 容器内同一个 Node 进程同时托管静态网页、`/api`、`/ws` 与 `/healthz`。域名 HTTPS 由可选的 `caddy` profile 提供，不引入数据库、Redis 等额外组件。

## 1. 部署形态与边界

- **局域网 / 直接 IP**：默认只启动 `app`，通过 `${APP_BIND}:${APP_PORT}` 访问。完整默认值是 `0.0.0.0:8080`。
- **公网域名 / HTTPS**：启用 `--profile https`，额外启动 Caddy，自动申请和续期证书，并将 HTTP 与 WebSocket 反向代理到 `app:8080`。
- 镜像为多阶段构建；服务端由 `tsup` 打成自包含 ESM 单文件，运行阶段不携带 `node_modules`、`npm` 或 pnpm，只保留 Node.js 22 Alpine 运行时、服务端单文件、前端静态产物与地图数据目录。容器以非 root 用户 `node` 运行。
- 服务端监听 `SIGINT` 与 `SIGTERM`：收到停止信号后关闭 WebSocket、销毁全部房间计时器并关闭 Fastify。Compose 为它保留 $15\text{s}$ 的停止宽限期。最终镜像已剥离 npm/npx/corepack，运行期不执行包管理器。
- 发布地图固定写入 `/app/data/maps.json`（`MAP_STORE_FILE`），由命名卷 `app_data` 持久化。
- **房间、进行中的对局和断线重连计时器只在内存中**。重启或升级 `app` 会断开所有玩家并清空当前房间；只有已发布地图会保留。
- 当前服务端状态在单进程内存中，不支持多副本水平扩展；请保持 `app` 单实例，不要用 `--scale app=2`。

## 2. 服务器准备

服务器需要 Docker Engine 与 Docker Compose v2 插件；如果采用“本机打包镜像并上传”，服务器不需要安装 Node.js 或 pnpm。

```bash
docker --version
docker compose version
sudo mkdir -p /opt/generals-web/docker
sudo chown -R "$USER":"$USER" /opt/generals-web
```

## 3. 从零上线：本机打包并上传（推荐）

### 3.1 在本机构建并导出镜像

在 Windows PowerShell 中执行：

```powershell
cd E:\generals-web
$version = Get-Date -Format 'yyyyMMdd-HHmm'
$image = "generals-web:$version"
docker build --pull -t $image .
docker save $image -o "generals-web-$version.tar"
```

把配置文件和镜像上传到服务器：

```powershell
ssh user@server 'sudo mkdir -p /opt/generals-web/docker && sudo chown -R "$USER":"$USER" /opt/generals-web'
scp .\docker-compose.yml .\.env.example .\generals-web-$version.tar user@server:/opt/generals-web/
scp .\docker\Caddyfile user@server:/opt/generals-web/docker/
```

服务器只需保留 `docker-compose.yml`、`.env`、`docker/Caddyfile` 和镜像 tar，不需要源码或 Dockerfile。

### 3.2 在服务器载入并首次启动

```bash
cd /opt/generals-web
cp -n .env.example .env
# 编辑 .env，令 APP_IMAGE=generals-web:<version>
docker load -i generals-web-<version>.tar
docker compose up -d --no-build
```

若选择“在服务器上从源码构建”，把完整仓库放到 `/opt/generals-web` 后执行：

```bash
cd /opt/generals-web
cp .env.example .env
docker compose build --pull
docker compose up -d
```

两种方式的最终容器布局相同；使用本地镜像 tar 时，升级命令始终加 `--no-build`。

运行镜像只复制自包含服务端单文件、`package.json`、前端静态产物和 `/app/data`，不复制 `node_modules`，构建阶段也会删除前端 `.map`；最终 Linux/amd64 镜像层合计约 $59.4\text{ MiB}$（具体大小随基础镜像版本略有变化）。

### 3.3 推送到镜像仓库

有 Docker daemon 且已登录目标仓库时，可以将同一镜像直接推送供服务器拉取：

```bash
docker login
docker tag generals-web:<version> <registry>/<namespace>/generals-web:<version>
docker push <registry>/<namespace>/generals-web:<version>
```

然后在服务器的 `.env` 中把 `APP_IMAGE` 设置为 `<registry>/<namespace>/generals-web:<version>`，执行：

```bash
docker compose pull app
docker compose up -d --no-build
```

公网 HTTPS 场景的最后一条命令加上 `--profile https`。若运行镜像来自本机 `docker save` 的 tar，则不需要推送，直接在服务器执行 `docker load -i` 并保持 `APP_IMAGE` 与 tar 内标签一致即可。

## 4. 环境变量配置

复制 `.env.example` 为 `.env` 后按部署场景修改。Compose 默认值已经可以完成最简单的局域网启动。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `APP_IMAGE` | `generals-web:local` | 构建时打上的镜像标签，也是回滚依据 |
| `APP_BIND` | `0.0.0.0` | 宿主机监听地址；公网套 Caddy 时建议改为 `127.0.0.1` |
| `APP_PORT` | `8080` | 宿主机端口；容器内 `PORT` 固定为 `8080` |
| `DISCONNECT_GRACE_MS` | `30000` | 断线宽限期，合法范围 $0$ 至 $3600000\text{ms}$ |
| `MAP_WIDTH` / `MAP_HEIGHT` | `50` | 随机地图默认尺寸，合法范围 $3$ 至 $256$ |
| `TICK_MS` | `500` | 基础 tick 间隔；$500\text{ms/tick}$ 是本服 $1\times$，合法范围 $20$ 至 $10000$ |
| `MAX_PLAYERS` | `16` | 服务端固定房间容量，合法范围 $2$ 至 $16$ |
| `SITE_ADDRESS` | `:80` | 仅 `https` profile 的 Caddy 使用；公网填域名，如 `play.example.com` |
| `HTTP_PORT` / `HTTPS_PORT` | `80` / `443` | Caddy 映射到宿主机的端口 |

容器内部固定使用 `HOST=0.0.0.0`、`PORT=8080`、`WEB_DIST_DIR=/app/apps/web/dist` 与 `MAP_STORE_FILE=/app/data/maps.json`，无需在 `.env` 中重复设置。`${VAR:-default}` 由 Compose 插值，`app` 实际读取的配置与 `apps/server/src/config.ts` 一致。

### 4.1 局域网直连示例

```dotenv
APP_IMAGE=generals-web:20261218-1530
APP_BIND=0.0.0.0
APP_PORT=8080
```

如果服务器有多张网卡，也可以把 `APP_BIND` 写成指定内网地址，例如 `192.168.1.20`。

### 4.2 公网域名 HTTPS 示例

```dotenv
APP_IMAGE=generals-web:20261218-1530
APP_BIND=127.0.0.1
APP_PORT=8080
SITE_ADDRESS=play.example.com
HTTP_PORT=80
HTTPS_PORT=443
```

此时直接端口只监听本机回环地址，外部只能经 Caddy 的 $80/443$ 访问。公网自动 TLS 依赖标准 $80/443$ 入站，建议保持 `HTTP_PORT=80`、`HTTPS_PORT=443`。

## 5. 启动与访问

### 5.1 局域网 / 直接 HTTP

```bash
docker compose up -d --no-build
```

浏览器访问 `http://<服务器 IP>:8080`。若在服务器源码目录首次构建，使用：

```bash
docker compose up -d --build
```

### 5.2 公网域名与自动 HTTPS

先完成两项前置条件：

1. 域名的 `A` 记录指向服务器公网 IPv4；若配置 `AAAA`，同时确认 IPv6 可达服务器。
2. 云安全组和主机防火墙允许公网访问 TCP $80$ 与 $443$，并允许 Caddy 出站访问 ACME 服务。

然后执行：

```bash
docker compose --profile https up -d --no-build
```

浏览器访问 `https://play.example.com`。Caddy 会在启动后自动申请证书，并自动续期；证书和 Caddy 配置保存在命名卷 `caddy_data`、`caddy_config` 中。启用后，后续 `up`、`down`、`logs` 命令请保持一致携带 `--profile https`。

HTTP 与 WebSocket 使用同一来源：页面是 `http://` 时客户端连接 `ws://<host>/ws`，页面是 `https://` 时自动连接 `wss://<host>/ws`。Caddy 的 `reverse_proxy` 默认保留原 `Host` 并自动处理 WebSocket Upgrade，满足服务端的 `Origin` 与 `Host` 一致性检查，不需要额外开放 WebSocket 端口。

如果使用外部 Nginx 或其他反向代理，则不要启动 `caddy` profile；代理 `/` 到 `127.0.0.1:8080` 时必须保留原 `Host`，并为 `/ws` 配置 WebSocket Upgrade。

## 6. 防火墙

仅使用 Caddy 对外提供公网服务时：

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw status
```

只做局域网直连时，可按需放行应用端口：

```bash
sudo ufw allow 8080/tcp
sudo ufw status
```

同时在云厂商安全组中应用同样的入站规则。不要把 `APP_PORT` 暴露到公网后再指望它在应用层鉴权；它是完整应用入口。

## 7. 上线验证

### 7.1 容器与健康检查

```bash
docker compose ps
docker compose logs --tail=100 app
curl -fsS http://127.0.0.1:8080/healthz
```

`docker compose ps` 中 `app` 应显示 `healthy`；`/healthz` 返回类似：

```json
{"ok":true,"rooms":0,"protocolVersion":3}
```

`rooms` 会随当前房间数变化。

### 7.2 公网入口验证

```bash
curl -I http://play.example.com
curl -fsS https://play.example.com/healthz
```

HTTP 应重定向到 HTTPS，HTTPS 应返回健康 JSON。

### 7.3 WebSocket 验证

运行镜像不携带 npm 或 `ws` 包，但 Node.js 22 自带全局 WebSocket，可直接检查 `/ws` 握手：

```bash
docker compose exec -T app node -e "const ws = new WebSocket('ws://127.0.0.1:8080/ws'); const timer = setTimeout(() => process.exit(1), 5000); ws.addEventListener('open', () => { clearTimeout(timer); console.log('WebSocket OK'); ws.close(); }); ws.addEventListener('error', () => process.exit(1));"
```

公网侧最终用浏览器验证：打开 `https://play.example.com`，在开发者工具 Network 中确认 `/ws` 返回 $101$，再用两个窗口创建并加入同一房间，确认移动、聊天和刷新重连正常。

### 7.4 持久化验证

在地图编辑器中发布一张地图，然后执行：

```bash
docker compose restart app
```

重启后地图库应仍能看到该地图。注意该操作会清空进行中的房间和对局，这是当前单进程内存模型的预期行为。

## 8. 日志

所有服务使用 Docker 的 `json-file` 驱动，并在 Compose 中限制为每个容器 $10\text{MB} \times 3$ 个文件。

```bash
docker compose logs -f --tail=200 app
docker compose --profile https logs -f --tail=200 caddy
```

应用的标准输出和错误输出会进入 `docker compose logs app`。地图持久化失败时，日志会出现 `[mapStore] 地图持久化失败`；配置非法时，应用会在启动阶段退出并在日志中打印具体环境变量错误。

## 9. 数据备份与恢复

### 9.1 备份发布地图

地图文件是 `/app/data/maps.json`，采用临时文件加原子重命名写入。可以用 Compose 的容器文件复制命令在线备份；建议在首次发布地图后定期执行：

```bash
cd /opt/generals-web
mkdir -p backups
docker compose cp app:/app/data/maps.json "backups/maps-$(date +%F-%H%M%S).json"
cp .env "backups/env-$(date +%F-%H%M%S).bak"
```

同时把备份文件复制到服务器之外。Caddy 证书可以自动重新签发，通常不必单独备份；若希望保留，可额外备份 `caddy_data` 卷。

### 9.2 恢复发布地图

恢复前先停止 `app`，避免内存中的旧 `MapStore` 覆盖恢复文件：

```bash
cd /opt/generals-web
docker compose stop app
docker compose cp backups/maps-<时间戳>.json app:/app/data/maps.json
docker compose up -d app
curl -fsS http://127.0.0.1:8080/api/maps
```

如果使用 HTTPS profile，确保后续完整启动仍带 `--profile https`。

> `docker compose down` 会保留命名卷；`docker compose down -v` 会删除 `app_data`、`caddy_data`、`caddy_config`，等于删除发布地图和证书，禁止在生产环境随意执行。

## 10. 升级与回滚

### 10.1 升级

1. 先备份 `maps.json`，并保留当前镜像标签和对应的 `generals-web-<旧版本>.tar`。
2. 在本机或服务器构建新标签，例如 `generals-web:20261219-1000`。
3. 上传并 `docker load` 新镜像，修改 `.env` 的 `APP_IMAGE` 为新标签。
4. 重新创建容器：

```bash
docker compose up -d --no-build
# 使用域名 HTTPS 时：
docker compose --profile https up -d --no-build
```

5. 重新执行第 7 节健康检查、WebSocket 验证和地图持久化验证。

升级会重建 `app` 容器并结束当前房间/对局，请安排在维护窗口或提前通知玩家。

### 10.2 回滚

只要旧标签镜像仍在本地（或重新 `docker load` 对应 tar），把 `.env` 的 `APP_IMAGE` 改回旧标签并执行：

```bash
docker compose up -d --no-build
# 或
docker compose --profile https up -d --no-build
```

命名卷 `app_data` 不会被替换。若升级后地图文件被错误写入，再按第 9.2 节恢复升级前备份。不要为了腾空间删除仍有用的旧版本镜像；可只清理无标签悬空镜像。

## 11. 常见故障排查

| 现象 | 排查与处理 |
| --- | --- |
| `docker compose` 不存在 | 安装 Docker Compose v2 插件，而不是旧版独立 `docker-compose` |
| 端口冲突或 `address already in use` | 先执行 `sudo ss -lntp` 查看占用，再修改 `APP_PORT`、`HTTP_PORT` 或 `HTTPS_PORT` |
| `app` 一直 `unhealthy` 或反复重启 | 执行 `docker compose logs --tail=200 app`；检查 `MAP_WIDTH`/`MAP_HEIGHT`、`TICK_MS`、`MAX_PLAYERS`、`DISCONNECT_GRACE_MS` 是否越界，以及 `/app/data` 是否可写 |
| 局域网无法打开页面 | 公网 HTTPS 配置中的 `APP_BIND=127.0.0.1` 只允许本机访问；局域网直连需改为 `0.0.0.0` 或指定内网 IP，并检查防火墙 |
| 浏览器 WebSocket 握手失败或返回 $403$ | 反向代理改写了 `Host`，导致页面 `Origin` 与转发后的 `Host` 不一致；使用随项目的 Caddyfile，或在外部代理中保留 `Host` 并转发 Upgrade/Connection |
| HTTPS 证书申请失败 | 确认域名解析到本机、入站 $80/443$ 可达、出站 ACME 可达，并查看 `docker compose --profile https logs caddy`；宿主机不能同时有 Nginx/Apache 占用 $80/443$ |
| 发布地图在重启后消失 | 确认使用默认命名卷 `app_data`、`MAP_STORE_FILE` 仍为 `/app/data/maps.json`；可用 `docker compose cp app:/app/data/maps.json ./maps-check.json` 检查。若改成 bind mount，宿主机目录需要允许 UID $1000$ 写入 |
| 地图文件损坏 | 应用启动时会忽略损坏条目或整个损坏文件并继续运行；从备份恢复后重启 `app`，再查看 `/api/maps` |
| 升级后房间消失或掉线 | 预期行为：房间与对局只在内存中；升级前安排维护窗口并通知玩家重新创建房间 |
