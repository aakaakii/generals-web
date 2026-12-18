# 第六轮交付记录（2026-12-18）

本轮延续第五轮基线，完成四项玩家反馈与一条预览交互补充：

- 王城候选（出生点）支持染色，随机开局时同色候选最多同时选中 $1$ 个；
- 地图库大预览与房间公开预览支持缩放、拖动和适应，缩略图保持静态；
- 对局排行榜改为按总兵力优先排序；
- 两个相邻敌对格在同一 tick 相向移动时改为正面碰撞，出兵多的一方继续移动，平手双方被挡回。

## 1. 交付映射

| 反馈 | 实现与验证 |
|---|---|
| 出生点染色与同色互斥 | `packages/game-core/src/types.ts` 新增 $0..8$ 色组模型（$0$ 为不分组）；`map.ts` 每组随机只取至多 $1$ 个候选，补位只从原始空地取，绝不把同色落选候选重新当空地补入；不足时抛出 `MapTooSmallError`，错误信息明确提示同色王城最多同时选 $1$ 个。协议、`MapStore`、房间蓝图解析与旧地图读取全链路兼容 `baseColors`。 |
| 编辑器与预览显示颜色 | `apps/web/src/editor/baseColors.ts` 定义不分组黄色与 $8$ 个色组；编辑器王城画笔岛显示 $9$ 个色块，不分组色块标记“无”；画笔、拖动、直线、油漆桶、撤销/重做、缩放尺寸、清空、导入导出、发布详情均携带颜色。地图库缩略图与大预览显示出生点颜色，大预览提供色组图例；房间公开预览把候选王城按普通空地绘制，不显示其位置或颜色。 |
| 地图预览缩放 | `mapPreviewView.ts` 提供适应、步进、滚轮锚点缩放、平移边界与百分比纯函数；`MapPreview.tsx` 在可缩放场景提供右下角 `− / 百分比 / + / 适应`，支持滚轮、放大后左键拖动、双击适应；缩略图保持静态，房间公开预览与地图库大预览共用同一交互。 |
| 排行榜按兵力排序 | `apps/web/src/game/leaderboard.ts` 按 `army DESC → land DESC → id ASC` 排序；`GameView.tsx` 改用该排序，表头增加 `aria-sort="descending"`、`兵力 ↓` 与高亮样式，说明文字同步改为“按兵力与土地”。 |
| 相向移动碰撞 | `packages/game-core/src/game.ts` 的 `resolveMoves()` 先按 tick 开始状态校验全部命令，再检测相邻敌对格的相向 pair；比较双方实际 `troopsMoved`：大者保留兵力差继续结算目标格，小者被挡回；平手双方均取消。若胜方仍留有守军，胜方到达后继续按正常规则与其交战，不会绕过分裂出兵留下的守军。 |
| 导出与 Agent 提示词 | `docs/map-format.md` 与 `mapTransfer.ts` 增加 `baseColors` 字段、范围、互斥规则和空白模板说明；旧地图缺少该字段时全部按不分组处理，保持向后兼容。 |

## 2. UI 方案判断

- **编辑器**：染色属于“王城候选”画笔的属性，不另开弹窗或二级页面；颜色组直接放在现有左侧工具岛中，数字键 `4` 切到王城画笔即出现。首个色块保留默认黄色并明确写“无”，避免与橙色城、默认王城黄混淆；选中态用现有青绿描边与“当前 · 颜色名”提示。
- **地图库**：缩略图只负责扫视，不抢滚轮和点击；大预览才启用缩放条。颜色图例做成一行轻量色块，放在地形与城堡统计上方，不新增面板。
- **房间公开预览**：为了不提前泄露候选王城位置与颜色，公开投影只显示隐藏后的地形；缩放只改变观察尺度，不改变信息隐藏规则。缩放控件放在预览右下角，和左下统计标签分区。
- **排行榜**：维持现有 HUD 表格，不改变列顺序；只在“兵力”表头加降序箭头与浅色高亮，用户一眼能看出当前第一排序键。

## 3. 验证结果

- `pnpm typecheck`：四包通过。
- `pnpm test`：**373/373** 通过：game-core 63、protocol 13、server 72、web 225。
- `pnpm build`：通过；web JS `$1{,}002.34\,\mathrm{kB}$`（gzip `$304.96\,\mathrm{kB}$`）、CSS `$159.10\,\mathrm{kB}$`（gzip `$28.93\,\mathrm{kB}$`）、server `$91.86\,\mathrm{kB}$`；仅保留 Vite chunk 体积提醒。
- 真机 E2E：$1440\times900$、真实 Chrome + 生产包 + 临时地图库、双客户端；房间 `4GPN`，地图 `M5EDA8U / MDG2J5Y / MP97WXF`；全部自动断言通过，`console.error` / `pageerror` 为 $0$，横向溢出为 $0$。详见 [browser-verification-round6.md](../research/browser-verification-round6.md)。
- M4 短审：显式 `workbuddy / minimax-m4` 子代理 `Schrodinger` 首轮无阻断，提出 $3$ 条非阻断；三条均已修复并由第二轮复核确认，无新视觉阻断。详见 [m4-round6-review.md](../research/m4-round6-review.md)。

## 4. 截图映射

| 文件 | 场景 |
|---|---|
| `docs/visual-review/round6-map-library.png` | 地图库三列卡片、出生点颜色摘要与静态缩略图 |
| `docs/visual-review/round6-map-library-preview-zoomed.png` | 大预览放大后拖动，缩放百分比与颜色图例 |
| `docs/visual-review/round6-map-library-preview.png` | 大预览适应视图，底部操作按钮完整可见 |
| `docs/visual-review/round6-editor-spawn-colors.png` | 编辑器王城画笔岛、$9$ 个色块与“无”标记 |
| `docs/visual-review/round6-room-preset-zoom.png` | 房间预设图公开预览、缩放条与不泄露候选颜色 |
| `docs/visual-review/round6-game-leaderboard.png` | 对局排行榜按兵力排序与列头降序标记 |

## 5. 已知边界

- 未做长时间真人试玩与跨机器帧率保证；E2E 与 M4 静帧不等于用户主观验收。
- 预览缩放只覆盖地图库大预览与房间公开预览；卡片缩略图按设计保持静态。
- 相向碰撞的规则由 `game-core` 单测覆盖，包括出兵多者推进、平手双方挡回、相向撞王城与目标守军；浏览器 E2E 未专门构造长时间多回合碰撞场景。
- M4 认为排行榜降序箭头在 $1440\times900$ 下可辨但偏小，属可选打磨、非阻断。
