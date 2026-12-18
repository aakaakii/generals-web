# 第八轮硬件性能与打包后真机验收（2026-12-18）

## 1. 性能基准更正

- 环境：Windows、Chrome headless（不使用 SwiftShader 参数）、AMD Radeon(TM) Graphics、ANGLE Direct3D11、$1440\times900$、双客户端、生产构建。
- 压力地图：$128\times128$，$60\%$ City、$20\%$ Neutral、$10\%$ Mountain、$10\%$ Empty，约 $13{,}000$ 个带数字的 Glyph；地图 `MNNQVQN`，房间 `RDHB`。
- 脚本：`tests/perf-128.mjs`（本轮新增，`pnpm perf:128`）。记录 WebGL renderer 与 rAF 间隔，并断言空闲/手势 FPS $\ge30$、空闲网络为 $0$、浏览器错误为 $0$。
- 结果：
  - WebGL renderer：`ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)`；
  - 空闲：$225$ 帧/$3.001\text{ s}$，$74.97\text{ FPS}$，mean $13.34\text{ ms}$、p95 $13.4\text{ ms}$、max $14.0\text{ ms}$，long task $0$；
  - 缩放/拖动手势：$195$ 帧/$2.601\text{ s}$，$74.97\text{ FPS}$，p95 $13.5\text{ ms}$、max $13.9\text{ ms}$，long task $0$；
  - 空闲 WebSocket：$0$ 帧/$0$ 字节；
  - CDP task/script：$184$ / $73\text{ ms}$。
- 结论：该机器在满 Glyph 压力图上达到 $75\text{ Hz}$ 附近的 rAF cadence，明显高于 $30\text{ FPS}$ 门槛。此前 $3.70\to4.39$ 的记录强制使用了 SwiftShader，是软件光栅化诊断，不能代表硬件性能；已从有效结论中撤回。

## 2. 打包后 E2E

- 服务端使用自包含 `apps/server/dist/index.js`（无 `node_modules`）启动。
- 官方 `tests/e2e.mjs`：房间 `8MCY` 通过；大厅→房间→开局→聊天→键盘移动→对手断线终局流程正常；`pageerror` / `console.error` 为 $0$。
- 路径队列 E2E：房间 `FVSL`，队列 $2\to2\to3\to0$，最终焦点 $(5,9)$，错误 $0$。
- 本地经济 E2E：房间 `BYUT`，tick $30$，双方兵力 $32=1+30+\lfloor30/24\rfloor$，WebSocket $0$ 帧/$0$ 字节，错误 $0$。
- 自包含 server 无 `node_modules` 冒烟：`/healthz`、首页 $200$、`/ws` 握手全部通过。

## 3. 未验证项

- 没有 Docker daemon，无法执行真实 `docker build` / `docker load` / 容器运行；已用 `crane` 构建并校验等价的 Linux/amd64 Docker tar，详见 [round8 交付记录](../round8-review/README.md)。
- 未做别的 GPU、其他浏览器、长时间真人试玩或后台标签页恢复测试。
