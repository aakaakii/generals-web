# 第七轮交付记录（2026-12-18）

本轮在第六轮基线上完成路径队列修正、可推算经济的本地结算与稀疏发包、渲染性能优化，以及 Docker 部署准备。UI 没有重新设计版式，也没有读取参考图或新增截图。

## 1. 交付映射

| 反馈 | 实现与验证 |
|---|---|
| 移动路径执行中切换焦点 | `apps/web/src/game/movement.ts` 新增 `refocusMovePlan()`：只替换焦点并保留原 `steps`、`routeId`、`nextSeq`，后续方向输入追加到同一 FIFO 队列；`GameView.tsx` 不再调用 `cancelMoves()`。单测覆盖原路径先完成、焦点不被回写、新步距按序追加。 |
| Base/City 收入与 Fixed Global 奖励本地推算 | 服务端继续执行权威 `advanceTick()`，但按“最后成功送达视图 + 送达 tick”预演客户端可见收入后再做差量；纯可推算收入 tick 不发送 `tick`。客户端 `localEconomy.ts`、`store.ts` 以 `room.tickMs` 驱动本地时钟，应用可见且已占领的 Base/City 收入与每 $24$ 回合全局 $+1$，并推进所有玩家 standings。 |
| 排行榜与迷雾对账 | 每次占领变化下发轻量 `income` 摘要；客户端本地推进 standings，非可推算变化、战斗、占领、海洋衰减或摘要变化时附权威 standings 对账。摘要只含聚合输入，不包含迷雾中具体格位。 |
| 渲染与发包性能 | 服务端改为同一大厅/地图列表字节缓存、无移动时不调用 `resolveMoves()`、真实发送成功才更新客户端基线、背压时合并事件。渲染侧增加逐格状态差量、纯数字更新快路径、视口外跳过、选择框缓存、泛光 scratch/烘焙 stamp/run 合并、Top5 静止死区与特效/背景裁剪。 |
| Docker 部署 | 多阶段 `Dockerfile`、Compose 默认局域网与可选 `caddy` HTTPS profile、`.dockerignore`、`.env.example` 与 `docs/deployment-docker.md`。镜像以非 root `node` 运行，地图写入命名卷，不再依赖源码目录。 |

## 2. 方案判断

- **收入不逐格发包**：服务端仍掌握权威兵力、移动、战斗与胜负；客户端只预测规则中可精确复算的收入部分。下一次非可推算变化以最后成功送达的视图为基线生成差量，避免客户端被本地时钟带偏后重复叠加。
- **迟到包与重连**：若本地时钟已超前，客户端先回退本地收入预测，再应用权威差量和 standings，最后按新占领/摘要重放到当前 tick；`snapshot` 直接重置预测基线。背压、重连和旁观全图沿用同一套基线规则。
- **排行榜不能假装精确**：只靠迷雾中的可见格无法推导对手的基地/城市数量，因此收入摘要和 standings 对账是本地连续排行榜的必要输入；这比每 tick 发送完整逐格收入包轻得多，但会暴露对手的聚合收入能力，这是当前局域网场景接受的信息边界。
- **性能优先做“不改变结果的工作少做”**：纯收入 tick 不再生成逐格网络差量；客户端只更新数字和必要状态。渲染侧将静态图层/数字/泛光/选择框拆开，静止或视口外不反复重建，而非降低画质掩盖问题。

## 3. 验证结果

- `pnpm typecheck`：四包（game-core、protocol、server、web）全部通过。
- `pnpm test`：**412/412** 通过（game-core 63、protocol 13、server 82、web 254）。
- `pnpm build`：通过；web JS `$1{,}014.72\,\mathrm{kB}$`（gzip `$308.64\,\mathrm{kB}$`）、CSS `$159.10\,\mathrm{kB}$`（gzip `$28.93\,\mathrm{kB}$`）、server 构建产物 `$103.24\,\mathrm{kB}$`；仅有 Vite chunk 体积提醒。
- 真实浏览器（$1440\times900$、headless Chrome + SwiftShader、生产包、真实 WebSocket、临时 `MAP_STORE_FILE`）摘要：
  - 路径队列：房间 `UXKV`，焦点 $(13,6)$，队列序列 $2\to2\to3\to0$，最终焦点 $(14,6)$，无错误提示、无浏览器错误。
  - 本地经济：房间 `MZ6W`、地图 `M7GAJE8`，$50\text{ms/tick}$ 下走到 tick $31$；双方 Base 兵力均为 $33$，精确等于 $1+31+\lfloor31/24\rfloor$，整个窗口收到 $0$ 帧、$0$ 字节 WebSocket 数据。
  - 第六轮回归：地图库、染色预览与编辑器、房间公开预览、导出、排行榜全部通过；房间 `S3UM`，横向溢出 $0$、`pageerror`/`console.error` 为 $0$。
  - 官方 `tests/e2e.mjs` 冒烟：房间 `4JM4`，大厅、房间、开局、聊天、键盘焦点与终局全流程通过，浏览器错误 $0$。
- 同一 $128\times128$ 压力图的 headless SwiftShader 对比（单次受控样本）：

| 指标 | 基线（轮前构建） | 本轮优化后 |
|---|---:|---:|
| 3 秒空闲 rAF | $12$ 帧，约 $3.70\text{ FPS}$，mean $270.11\text{ ms}$ | $14$ 帧，约 $4.39\text{ FPS}$，mean $227.71\text{ ms}$ |
| 空闲 long task | $5$ 个，$442\text{ ms}$ | $0$ 个，$0\text{ ms}$ |
| 2.6 秒手势 rAF | $11$ 帧，约 $4.06\text{ FPS}$，mean $246.16\text{ ms}$ | $11$ 帧，约 $4.21\text{ FPS}$，mean $237.67\text{ ms}$ |
| 3 秒空闲 WebSocket | $7$ 帧，$554$ 字节 | $0$ 帧，$0$ 字节 |
| 统计窗口 task 时间 | $651\text{ ms}$ | $63\text{ ms}$ |

## 4. 验证边界

- 上述浏览器数据来自 Windows 上 headless Chrome + SwiftShader 的单次受控样本；该环境本身帧率很低，不能当作真实 GPU 的帧率上限或跨机器保证。
- 本轮没有进行长时间真人试玩、后台标签页恢复 soak 或跨浏览器触控/手感验收。
- 本轮没有新增视觉稿或视觉 M4 短审；最近一次视觉交付仍是第六轮 `docs/visual-review/round6-*.png`，不要把内部脚本通过等同于用户主观认可。
- 本机只有 Docker CLI，没有可用的 Docker daemon；`docker compose config`、Caddy 配置校验与生产产物冒烟通过，但没有实际执行 `docker build`、`docker compose up`、容器内健康检查或真实 TLS 证书申请。
- `PixiBoard.ts` 和 `room.ts` 仍保留较大的主类；本轮已把差量、泛光规则、视口、选择框、背景/特效、收入预测等纯逻辑拆出，但没有把整个渲染器和房间类做彻底重构。后续若继续拆分，应保持现有测试与真机基线不变。
