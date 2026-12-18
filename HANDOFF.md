# 新对话交接（GENERALS）

写于 2026-12-18 上午。前一晚的九项夜间精修已经完成、验证并提交；本文件只负责让新对话用最少上下文接上，不重复抄写全部规则与证据。

## 1. 最快用法（同一台电脑）

1. 在 DeepSeek Harness Web GUI 开新对话时，继续选择同一个工作区 `E:\generals-web`（工作区没有变，文件、Git 与图片都在磁盘上）。
2. 把下面这段粘到新对话第一句，并把最后一行换成你真正想做的事：

```text
继续维护 E:\generals-web 的 GENERALS。
请先读 E:\generals-web\AGENTS.md、E:\generals-web\HANDOFF.md、docs/visual-review/README.md 和 docs/logic-review/README.md；用 git log -3 --oneline 和 git status --short 核对当前基线。
上一轮九项夜间精修已完成并提交，不要重做或回退已定稿的口径。涉及 UI 请先讨论方案；视觉评审必须显式用 workbuddy / minimax-m4，不要拿默认 DeepSeek 子代理冒充 M4。真机截图先存磁盘，不要整批塞进主线。
我这次想继续做：<写你的新需求；如果只是接手，就写「先确认当前状态，暂不改代码」>
```

不需要把旧聊天全文、旧摘要里的临时脚本或旧截图复制过去；旧对话只是过程，权威状态已经落在仓库里。不要一并带上已经清理的 `.review-tools`、测试临时产物或浏览器 profile——它们不存在，也不该入库。

## 2. 接手必读顺序

1. **[AGENTS.md](AGENTS.md)**：用户偏好与最新口径的备忘录。新意见覆盖旧意见；尤其旧的「山同色归底」「封闭孔洞全部静默」「拖拽平移」「队列满清整条路」已被覆盖，不要照旧实现。
2. **本文件**：现状、命令、已做/未做与陷阱。
3. **[docs/visual-review/README.md](docs/visual-review/README.md)**：夜间九项改动的对应落点、5 张最终真机图、性能数据、M4 辩论/采纳和已知非阻断。
4. **[docs/logic-review/README.md](docs/logic-review/README.md)**：攻王吞并、地形记忆、方向键真值表、128 队列、routeId/seq、私有回执与测试覆盖。

## 3. 当前基线

- 仓库：`E:\generals-web`，当前分支 `main`；**没有配置 git remote**，所以目前是本地 Git，不是已推送备份。
- 写本交接前的最终源码/文档基线：`7ea5673`。本交接文件随后单独作一次 docs 提交，因此始终以 `git log -1 --oneline` 与实际 `git status` 为准。
- 同轮提交：`8ca4841` 队列上限 128；`77b60bb` 镜头/失败反馈/泛光/标签与选中框；`c377c30` 偏好与评审文档；`7ea5673` 清理旧测试图；之前基线 `07522f2`。
- 工作区应为干净；`node_modules`、`.pnpm-store` 已在本地，构建产物 `dist/` 不入库。
- **没有待收尾的夜间实现**。如果新对话只是接手，不需要重新跑完夜间九项，更不要推倒旧特例后按旧文档恢复。

### 已验证结果（终稿时实测）

- `pnpm typecheck`：四包全过。
- `pnpm test`：**93/93**（game-core 28、protocol 4、server 25、web 36）。
- `pnpm build`：通过（server tsup + web vite；web JS 809.61kB / CSS 43.42kB，仅有 chunk 体积告警）。本机直接跑若遇 `TEMP\esbuild-… Access is denied`，只是构建临时目录权限，不改产品代码；在 PowerShell 中把 TEMP/TMP 定向到仓库内临时目录后再跑即可：
  ```powershell
  New-Item -ItemType Directory -Force .tmp-build | Out-Null
  $env:TEMP=(Resolve-Path .tmp-build).Path; $env:TMP=$env:TEMP
  pnpm build
  # 验证后删除 .tmp-build
  ```
- 真实浏览器（最终 bundle，真实 WebSocket，8 人房间 M2HH）：选格/缩放/方向追踪、正反向、真实 `repelled` 失败后回位且 queue 0、顶边 `(24,0)` 焦点居中/世界框完整；存活座位空闲/连续缩放各 181 帧均值 13.31/13.29ms，p95 13.8/13.5ms，无 >50ms、无页面错误。
- 最后 M4 `m4-final`（显式 `workbuddy / minimax-m4`）复核最终 hero 与六帧标签追踪：**可交付，无阻断**。此前内部 8.3/10 等只是内部参考，不是用户已认可，也不能代替真人长时间试玩。

## 4. 不要改回/不要误做的口径

- 移动队列服务端与客户端同为 **128**，必须同步；满队只拒第 129 条，保留旧步骤、活动 route 与 nextSeq。
- 镜头焦点始终在屏幕中心；点击只选格/放弃，已无拖拽平移；选格、取消、切格、失败回退还都走 smooth `follow`。临界阻尼 k=196/d=28，另有加速度 12000、速度 864 的远距保护。
- 失败镜头位移是单次轻外弹（3.4px repelled / 2.8px blocked，总 188ms），不要恢复 7–10px 二次横摆；提示 `.game-notice` 入场 0.18s，不改其准确语义为虚假即时成功。
- Top5 标签是持久对象；4.25 格聚类，合并代表卡后缀 **`+N支`** 并动态加宽，间距 **14px**，仅实际绘制卡参与碰撞。不要恢复为易误读的 `+4`、缩字号或让隐藏成员参与碰撞。
- 山是普通中性石板 + 图标；旧 `terrainVisual`、山铺 owner 底色、封闭孔洞泛光豁免都已删除。泛光基于真实可见领地 footprint；仅不同 owner 的可见真实接边静默。不是「所有孔洞静默」。
- 泛光参数保留 `20+24×strength`、峰值系数 `0.30`、glow 混白 12%、τ .14；不要恢复曾经过强版本。
- 主页保持唯一线性 `大厅 → 备战 → 对局` 与极简 `GENERALS` 字标，不加回假侧栏、装饰文案堆。攻王吞并整方、迷雾三档与私有回执按逻辑文档。

## 5. 已知边界与下一步验证

- 尚未有用户亲自看完最终稿/长时间试玩后的手感确认；M4 是内部视觉评审，只看过指定静帧；静帧不能证明运动手感、帧时间或疲劳。
- 反向移动早期，标签弹簧会短暂经过选中区域，随后落定离开；M4 判过渡非阻断，但若用户明确希望连过渡也不能经过，应重新设计避让并复验，不能直接关掉弹簧造成跳边。
- 多山密集处泛光仍可能局部略深，M4 判非阻断；不要用旧孔洞特例掩盖。
- 新需求改了源码或视觉后，仅跑单测不够：应重新按真实浏览器构建/房间截图验证，M4 显式身份只看少量指定新图；证据放进 `docs/visual-review`，临时脚本放 gitignore 的 `.review-tools` 并在结束清理。不要复用旧 tick 图冒充新构建。
- 本次清理后没有保留浏览器探针脚本。需要真机复验时新建临时验证工具与 fixture，不要把 token/profile/截图脚本提交。构建、测试数值也应以你新跑的结果为准，不照抄历史。

## 6. 若要把项目转移到另一台电脑

- 同机新对话：完全不用迁移，见第 1 节。
- 要带完整 Git 历史和文档去另一台机器：先在本机运行下面命令生成单文件 bundle，再复制 bundle；目标机安装依赖即可：
  ```powershell
  git bundle create E:\generals-web-handoff.bundle --all
  # 把 bundle 复制到新机器后：
  git clone <bundle路径> generals-web
  cd generals-web
  pnpm install
  pnpm typecheck; pnpm test
  ```
  或者直接复制整个 `E:\generals-web`（必须含 `.git`）；`node_modules` 大且平台相关，目标机通常应重新 `pnpm install`，`.review-tools` 等本来就不应存在。没有 remote 时不能用 `git push`；若以后要远端备份，先建仓库并添加 remote，再推送 `main`。
- 到新机器开新对话时仍粘第 1 节提示词；若路径变了，替换 `E:\generals-web`。不需要把本对话的隐藏推理或脚本日志带过去。
