# AGENTS.md — 所有 agent 必看的原则

> 这里只放所有 agent 都必须知道的原则与红线。细节按任务加载到 `docs/agents/`；实现、参数、测试数字与轮次历史放 `HANDOFF.md` 与 `docs/`。用户新意见覆盖旧意见。

## 协作与交付（必看）

- 用中文，直接、诚实；没做完就明说，不拿内部评审分数代替用户实际验收。
- **绝对不要把图片（参考图、截图、拼图）读进主线上下文**。需要看图时交给短上下文、任务单一的子代理，只让它回短结论；看图结果也不贴回主对话。
- **不再调用 M4 / minimax-m4 做评审**。事实/逻辑/结构问题交给 DeepSeek 子代理审查；视觉整体由用户验收。实机截图用 Markdown 本地链接发给用户。
- 先讨论再优化 UI：先给判断和取舍，不要只报“已改完”或堆文件清单。
- **新流程：隔离交付 + 三档门禁**。一个 worker 一个独立 worktree，提交即交付；主线只 cherry-pick，不接管实现文件；审查只看冻结 commit；主线不阻塞等待子代理；`pnpm verify:fast` / `verify:milestone` / `verify:release` 三档，完整 E2E、perf、截图只在 release 跑一次。不要每次小修重复全量验证。详见 [docs/agents/workflow.md](docs/agents/workflow.md) 与 [docs/workflow/README.md](docs/workflow/README.md)。
- 源码、测试、文档分开提交；临时脚本、浏览器 profile、构建垃圾与运行数据不入库；未明确要求不要 push。
- 结论要有实证；实机验收用真实运行画面，不用合成图或旧构建冒充终稿。

## 产品红线

- **全站亮色**；对局已定好的暗色 shader 保持，不要改。**首页 `GENERALS` 艺术字动效必须保留**。极简、同色连通、有能量感但不糊；不要逐格圆角卡片、廉价立体感或到处发光。
- **Rating 配色**：CF Spectrum 连续谱（0 灰，0.01–20 连续，>20 动态彩色谱）；badge 文字与星标始终白色且可读，名字用同色相、浅底可读的深色；两位小数与分档范围标签保留。
- 不要为了美术或重构弄坏用户已认可的移动动画/手感。性能红线：128×128 满压力图在硬件 WebGL 下 ≥30 FPS，大视野快速拖动也流畅。
- 当前验收尺寸是桌面 1440×900；**不做移动端适配**。未做长时间真人试玩，静帧不能证明动效、手感或性能。

## 细节按需加载

- [视觉与性能](docs/agents/visual-and-performance.md)：全站视觉、rating、对局视觉、雾/地形、预览、性能与网络。
- [镜头与操作](docs/agents/gameplay-and-controls.md)：镜头/选中、键盘、规划路径、首见王城、旁观。
- [地图编辑器](docs/agents/editor.md)：画笔、油漆桶、撤销重做、候选王城分组色、海洋/中立。
- [账号、房间与规则](docs/agents/accounts-rooms-rules.md)：账号邀请、大厅/房间、开局、地图规则、同时移动、排行榜、官方口径。
- [协作与流程](docs/agents/workflow.md)：worktree、提交即交付、三档验证、审查规则。
