# 第九轮交付记录（2026-12-19）：公网 v4、Rating、复盘、倒计时与视觉收口

本轮完成 v4 账号/邀请/rating/大厅/复盘体系，补上 5 秒开局准备倒计时、随机与预定地图统一的山城初始情报开关、地图编辑油漆桶兵力边界、rating badge 中线对齐与放大、rated/unrated 全链路视觉区分，并由 `minimax-m4` 重做大厅/登录页 `GENERALS` 艺术字。全站仍为亮色，对局画布保持既定暗色 shader。

## 1. 功能交付

### 账号、邀请与 rating
- 首页改为用户名 + 密码登录/注册；注册必须使用一次性邀请码，用户名注册后不可改。
- 普通邀请码为 6 位字母数字，生成消耗 1 rating；不足 1 分时按钮禁用。管理员一次性邀请码为 `ADM-XXXXXXXX` 长码，只能通过运维 CLI 生成，不能经 HTTP/WS 生成；管理员无特殊名字颜色或 badge，可删除任意地图。
- 所有界面 rating 显示保留两位小数；名字按 rating 分段着色并紧跟同色 `★x.xx` badge。badge 使用中线对齐，排行榜与 dock 字号放大到可读尺寸。
- 个人主页显示用户名、rating、账户类型（管理员只显示文本）、场次/胜/负/胜率/最高分、邀请码与对战记录。
- 计分对局按排名 Elo 结算，rating 不低于 $0$；0 分玩家战胜 0 分玩家得 $1$ 分。休闲对局不改变 rating。

### 大厅、房间与开局流程
- 大厅按“正在进行的游戏 / 等待中”动态分区刷新；房间行只显示 `[编号]` + 用户名，无房间名、无按编号加入、无刷新按钮；创建按钮位于房间面板右上。
- 进行中房间点击直接旁观；等待中房间点击加入。房主可在玩家名单中二次点击确认转让；开局同意阈值为 $\lceil 0.7n\rceil$；修改设置/地图/模式会清票。
- 房主可设置“初始隐藏山脉/城”，对随机图与预定图都显示并可切换：
  - 关闭（显示）：初始情报直接标出所有 Mountain / City；预定图继续保留全部静态地形记忆，随机图只额外标出山/城，不泄露其他地形、归属或随机城守军。
  - 开启（隐藏）：初始不提供任何山/城情报；预定图仍保留其余静态地形记忆，随机图保持普通迷雾；当前可见格与探索后记忆正常显示。
- 票数达标后进入 $5\,\mathrm{s}$ 不透明全屏近黑准备倒计时（$5\to1$，底色 `#04070b`，不透露房间底图），倒计时期间禁止加入、投票、改设置/地图/模式/转让；玩家离开/断线或地图删除会取消倒计时并清票。倒计时结束后才真正开局。
- rated/unrated 在各处使用颜色 + 形状双重区分：大厅房间标签、房间头部与选择卡、对局 HUD、终局/复盘时间轴和个人对战记录均使用实心/空心标记与不同底色，不只靠小字。

### 对局、旁观与复盘
- 终局或淘汰后直接进入只读旁观，不弹阻塞模态框；旁观可自由拖动、缩放与查看全图，不渲染候选框、不能出兵。
- 右侧时间轴为每个玩家王城被攻占前一刻保存全图快照；同一 tick 多人共用快照；支持点击切换复盘并返回实时/终局。
- 对局内始终显示计分/休闲标识；排行榜、dock、聊天与复盘中的玩家名统一接入两位小数 rating badge。
- 同时修复多项布局硬伤：游戏根容器从 `overflow: hidden` 改为不可滚动的 `clip`，防止焦点切换把整个 HUD 横向拖出视口；房间页顶栏改为真正 sticky；房间玩家卡固定为“名字 + rating / 连接状态 + 房主徽章”两行结构，避免名字被挤成单字或房主徽章独占一行；HUD 面板改为不透明纸面，避免棋盘数字透底。

### 地图编辑器
- 油漆桶现在按“四连通 + 相同地形 + 相同兵力数”判定填充区域；不同兵力相邻格互为边界；王城仍按当前颜色重染。帮助文案同步更新。
- 编辑器已拆出交互与文档操作 hook；render 逻辑拆出 `TopFiveLayer`、`BloomLayer` 等模块。

## 2. 验证记录

| 项目 | 结果 |
| --- | --- |
| `pnpm typecheck` | 四包全部通过 |
| `pnpm test` | **500/500**：game-core $63$、protocol $15$、server $110$、web $312$ |
| `pnpm build` | server tsup + web vite 通过；web CSS $192.08\,\mathrm{kB}$（gzip $34.42\,\mathrm{kB}$），JS $1{,}047.81\,\mathrm{kB}$（gzip $318.41\,\mathrm{kB}$）；自包含 server $2.31\,\mathrm{MB}$ |
| 真实 E2E（`node tests/e2e.mjs`） | 通过，房间 `ZNJ7`；覆盖注册/登录、邀请、主页、rating badge 中线与尺寸、大厅计分/休闲双行、房间隐藏山城开关、房主转让、计分/休闲切换、不透明黑幕倒计时断言、开局、旁观 HUD 五项可见与视口边界断言、聊天、键盘移动、本地 tick、终局复盘与胜者 rating $1.00$ |
| 硬件 WebGL 性能（`node tests/perf-128.mjs`） | 通过，房间 `3WHK`；AMD Radeon D3D11，$128\times128$ 满压力图：空闲 $74.97\text{ FPS}$（mean $13.34\,\mathrm{ms}$、p95 $13.7\,\mathrm{ms}$），手势 $71.89\text{ FPS}$（p95 $13.8\,\mathrm{ms}$）；空闲网络 $0$ 帧/$0$ 字节；错误 $0$ |
| 最终截图 | `test-results/generals-web-{lobby,room,countdown,game,spectator,replay}.png`（不入库） |

### 最终 M4 复核
- 首轮由显式 `minimax-m4` 子代理只读最终 6 张截图，指出两项硬伤：倒计时黑幕仍透出房间底图；旁观截图在 WebGL 页面切后台、HUD 入场动画尚未推进时抓帧，导致 HUD 看似缺失。另有房间吸顶栏压住滚动卡片与房主徽章换行两个小问题。
- 修正为不透明 `#04070b` 倒计时背景；E2E 在旁观页切到前台并等待回合牌、排行榜、观察者 dock、旁观提示条、缩放按钮五项动画完成后断言其可见且在视口内；房间截图前回到页首；房主徽章移到连接状态行。
- 修复后复用同一 `minimax-m4` 子代理复核 3 张变动截图（倒计时、房间、旁观）：倒计时完全不透底，旁观 HUD 全部可见无裁切，房间页与房主徽章排布正常，无硬伤，全部通过。

## 3. Docker 与自动发布

- Dockerfile 构建/运行阶段固定为 `node:22.24.0-alpine`，运行镜像删除 npm/npx/corepack/yarn 并内建 `node:sqlite` 冒烟；`/app/data` 持久化 `generals.db` 与 `maps.json`。
- `.github/workflows/docker.yml` 在 `main` 与 `v*` 推送时执行 typecheck、500 项测试与 Docker Buildx，推送 `ghcr.io/<owner>/<repo>`；PR 只构建不推送，使用内置 `GITHUB_TOKEN`，无需自定义 Secrets。
- Node 官方口径：`node:sqlite` 自 v22.13.0 起无需 `--experimental-sqlite`，Node 22 仍会输出实验性 warning；已用精确 Node 22.24.0 实测直接 import/require 与构建产物 CLI。
- 本机无 Docker daemon 且无 Compose 插件，未执行本地 `docker build`/`docker load`/容器启动；GitHub Actions run `50440558453` 已在 `ubuntu-latest` 上真实完成 Typecheck and test、Docker Buildx（`linux/amd64`）与 GHCR push 并成功结束。其余静态与无 daemon 检查见 [deployment-verification.md](deployment-verification.md)。

## 4. 维护拆分与诚实边界

- `room.ts` 已拆出 `roomProjection.ts`、`roomSettings.ts`、`roomSupport.ts`；加入倒计时与山城情报后主线文件仍约 $1{,}763$ 行，未做高风险完整重写。`PixiBoard.ts`、`TopFiveLayer.ts`、`GameView.tsx` 仍是较大的工作文件，后续继续按低风险边界拆分。
- 未做长时间真人试玩、跨机器 GPU 帧率保证、后台标签页恢复 soak 或移动端适配；硬件性能仅为本机 AMD D3D11 单次受控样本。
- 云端真实 Docker 构建与 GHCR 发布已通过；容器内启动、`/healthz`、Compose 运行态与 Caddy TLS 仍需在有 daemon 与 Compose v2 的机器上补跑。
- 管理员邀请码与普通邀请码属于运行数据，只保存在本地数据库/控制台输出，不写入源码、文档或 Git。