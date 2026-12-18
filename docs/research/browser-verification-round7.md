# 第七轮真实浏览器与性能验收（2026-12-18）

- 范围：路径队列焦点修复、本地收入预测及零收入包、渲染/网络优化；同时回归第六轮地图库/编辑器/预览/排行榜路径。
- 环境：Windows；Chrome `C:/Program Files/Google/Chrome/Application/chrome.exe`；headless + SwiftShader；生产 server `apps/server/dist/index.js` 与生产 web `apps/web/dist`；真实 WebSocket；临时 `MAP_STORE_FILE`。
- 代码校验：`pnpm typecheck` 四包通过；`pnpm test` **412/412** 通过（game-core 63、protocol 13、server 82、web 254）；`pnpm build` 通过。Windows 上把 `TEMP` / `TMP` 指向工作区临时目录以避开 esbuild 权限问题，未改产品代码。
- 临时脚本与原始数据均在 `.review-tools/r7/`，不入库；本轮没有读取或提交新截图。

## 1. 路径队列真机回归

脚本：`.review-tools/r7/e2e-path-queue.mjs`（临时）。

- 房间 `UXKV`，随机图 $24\times16$，山地/城市密度均为 $0$，tick 间隔 $2000\text{ ms}$。
- 初始焦点 $(13,6)$；第一段路径执行中切焦点到己方王城，队列保持 $2$；再从新焦点追加方向，队列变为 $3$；原路径和追加步全部执行完后队列为 $0$。
- 最终焦点为 $(14,6)$，没有 `.game-notice-blocked`，`errors: []`。
- 队列读数序列：$2\to2\to3\to0$。

## 2. 本地经济与零增量包真机回归

脚本：`.review-tools/r7/e2e-local-economy.mjs`（临时）。

- 临时发布 $12\times12$ 地图 `M7GAJE8`，只保留四个 Base 候选；两玩家房间 `MZ6W`，服务端 `TICK_MS=50`。
- 等待到 turn $31$，读取页面 DOM 中排行榜两行：Alpha、Beta 的兵力均为 $33$，土地均为 $1$；与服务端规则期望值 $1+31+\lfloor31/24\rfloor=33$ 一致。
- 在页面 WebSocket 同时记录 Network frame：从等待窗口开始到 tick $31$，收到 $0$ 帧、$0$ 字节。纯收入 tick 的逐格值和 standings 没有占用网络。
- 浏览器错误列表为 $0$。另外，路径脚本在首个收入 tick 后才能从 Base 出兵，这一交互本身也验证了客户端本地收入能让实测门继续工作。

## 3. 性能基准

**更正**：此前本文件的 $3.70\to4.39\text{ FPS}$ 测量强制启用了 `--use-angle=swiftshader`，它是软件光栅化压力结果，不代表真实设备 FPS。改用本机 AMD Radeon D3D11 硬件 WebGL，在 $128\times128$、$60\%$ City/$20\%$ Neutral/$10\%$ Mountain/$10\%$ Empty 满 Glyph 压力图、$1440\times900$、双客户端、$\texttt{pnpm perf:128}$ 下测得单次受控结果：

| 指标 | 本轮优化后（硬件 D3D11） |
|---|---:|
| WebGL renderer | `ANGLE (AMD, AMD Radeon(TM) Graphics ... Direct3D11 ...)` |
| 空闲 rAF | $225$ 帧 / $3.001\text{ s}$，$74.97\text{ FPS}$，mean $13.34\text{ ms}$ |
| 缩放/拖动手势 rAF | $195$ 帧 / $2.601\text{ s}$，$74.97\text{ FPS}$，p95 $13.5\text{ ms}$ |
| 空闲 long task | $0$ 个 / $0\text{ ms}$ |
| 空闲 WebSocket | $0$ 帧 / $0$ 字节 |
| CDP task / script | $184$ / $73\text{ ms}$ |

$75\text{ Hz}$ 附近受 rAF 显示器刷新节奏限制；这证明当前机器在满 Glyph 压测中超过 $30\text{ FPS}$ 目标，但不能替代其他 GPU/机器的测试或长时间真人试玩。

## 4. 第六轮路径回归

脚本：`.review-tools/r6/e2e-round6.mjs`（临时；上下文显式启用 `acceptDownloads`）。

- 房间 `S3UM`，地图 `MTXBC58 / M6JKL6Q / M7MAX8H`。
- 地图库预览初始 $100\%$，按钮到 $125\%$，滚轮后到 $189\%$；染色缩略图与预览像素、$9$ 个色块编辑器、导出 $7$ 个 `baseColors` 均通过。
- 房间预设图公开预览隐藏候选王城颜色，编辑器与排行榜路径通过；横向溢出为 $0$，浏览器错误为 $0$。
- 该回归证明本轮渲染和网络改动没有破坏上一轮已验收的地图库、编辑器、预览与排行榜。

官方冒烟 `tests/e2e.mjs` 也通过（房间 `4JM4`）：大厅、房间、开局、聊天、键盘移动与对手断线后的终局流程均正常，浏览器错误 $0$。

## 5. Docker 与未验证边界

- `docker compose config`、`docker compose --profile https config`、Caddy 配置检查均通过；用生产产物在本地做 `/healthz`、首页与 `/ws` 冒烟通过。
- 本机没有 Docker daemon，因此未实际执行 `docker build`、`docker compose up`、容器内健康检查、SIGTERM 停止或真实 Caddy TLS 流程；部署指南见 `docs/deployment-docker.md`。
- 未做长时间真人试玩、后台标签页恢复、移动端或不同 GPU/DPI 的完整矩阵验证。
