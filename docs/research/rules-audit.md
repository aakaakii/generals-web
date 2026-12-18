# Generals.io 规则调研与本仓库核对报告

调研日期：2026-12-18。范围：Generals.io 官方站点/公开版本记录/官方 Wiki/官方现网客户端与内置引擎代码，以及本仓库 `packages/game-core/src/{game,map,fog,types}.ts`、`apps/server/src/room.ts` 和相关测试、文档。调研期间未修改源码、测试、依赖或 git 状态；唯一写入为本报告。

> **先说结论**
> 1. **官方没有 Ocean/Water/海洋地块。** 在现行官方 bundle（v31.4.6）与公开版本记录里都没有这个地形，因此不存在可引用的官方“能否通行、能否占领、是否收入、是否挡视野”规则。官方特殊地块是 Swamp、Desert、Lookout、Observatory、Tunnel、Stronghold、Neutral 等。
> 2. **“turn2 / turn2.”确实是官方 UI 的两个半步。** 官方引擎原始 `turn` 是半回合计数；显示值为 `floor(turn/2)`，原始 `turn` 为奇数时追加一个点。故 raw 4 显示 `Turn 2`，raw 5 显示 `Turn 2.`，两者都还属于“回合 2”的前后两个 half-turn，不是两个完整回合。官方没有名为 `turn2` 的 token/字段；点是正式格式的一部分（聊天时间戳也用同一规则）。
> 3. **官方收入发生在移动结算之后。** 原始半回合 `turn++` 后，偶数 raw turn 给所有王城与己方城 +1；每 50 个 raw turn（=25 个显示回合）再给所有己方地块 +1。正常速度一个 raw turn 为 500ms，每人每 raw turn 至多执行一条移动。仓库先 `advanceTick` 发收入、再结算移动，且每个 200ms tick 都发钱，时序与节奏均不同。
> 4. **官方平手由防守方保留地块；仓库当前是进攻方 `>=` 就占领。** 官方只移走王城/城以外比例（全兵留 1、半兵留 ceil(n/2)）；仓库只有全兵留 1。官方多攻按优先级/依赖逐条结算，不是仓库的合并净额算法。
> 5. **官方破王不是仓库文档里的“全兵全地吞并图”。** 官方王被攻下后，受害方每块领地归胜者但每格兵力 `round(n*0.5)`，被占王城变普通城；互破王城有专门的“交换领地与王城”处理。仓库的确定性继承、守军全保留、互俘成环全部中立化是**本仓库自定义契约**，不是 Generals.io 官方规则。它可能更适合本项目要求，但文档中“沿用原规则”的表述不准确。

---

## 1. 证据口径与术语

### 1.1 来源等级

- **一级（官方现网代码/页面）**：官方 `https://generals.io/` 首页引用的 `generals-main-prod-v31.4.6-71630222.js`，以及官方 [Version History](https://generals.io/versions)、[官方 Wiki](https://wiki.generals.io/) 和 [1v1 Guide](https://wiki.generals.io/1v1guide.html)。bundle 虽被压缩，但包含可检索的完整游戏引擎/序列化/UI 格式逻辑；下文引文均按 2026-12-18 该 URL 实取。
- **二级（经官方回放验证的公开研究）**：[Superhuman AI for Generals.io Using Self-Play Reinforcement Learning（arXiv:2606.23348v2，2026-10）](https://arxiv.org/html/2606.23348v2) 与 [Artificial Generals Intelligence（arXiv:2507.06825v1，2025-07）](https://arxiv.org/html/2507.06825v1)。前者报告用 live 版本 10,000 场排位回放逐回合比对，模拟器在每个格子的每个回合都与官方一致；用于交叉核对，不取代官方证据。
- 第三方博客、bot、仿写仓库和中文“处理器端规范”只可作线索；本报告没有把其中与官方冲突的说法当官方规则。

### 1.2 避免“turn”一词的三个歧义

本文用 `raw` 指官方引擎自增的整数（官方变量名就是 `turn`）：

| 概念 | 官方定义 | 正常速度 |
|---|---|---:|
| raw turn / half-turn | 引擎 `update()` 一次；每人至多取一条队列移动；UI 上的点是它 | 500ms |
| 显示回合 | `floor(raw/2)`；raw 偶数无点、奇数有点 | 1000ms（两个 half-turn） |
| round / 轮 | 25 个显示回合 = 50 个 raw turn，所有己方地块涨 1 | 25s |

两篇论文的术语并不统一：2025 文明确写“two half-turns per turn，each 500ms”，而 2026 文把 500ms 的引擎步直接叫 turn，并写“50 turns / every other turn”。对照官方 bundle 后可知二者描述的是同一机制，只是“turn”所指粒度的命名不同。仓库的 `state.tick` 是仓库自己的动作 tick，不等于官方 raw，也不等于官方带点的显示回合。

---

## 2. 已确认事实

### 2.1 Tick、回合显示与“turn2 / turn2.”

#### 2.1.1 官方时刻和显示

- 官方 bundle 的当前 HUD 格式：

  ```js
  $n = Number.isInteger(t.turn)
    ? Math.floor(t.turn / 2) + (t.turn % 2 == 1 ? "." : " ")
    : 0;
  ```

  随后渲染 `Turn $n`。聊天时间戳同样用 `Math.floor(t.turn/2)+(t.turn%2==1?".":"")`。因此：

  | raw（引擎值） | HUD 显示 | 含义 |
  |---:|---|---|
  | 0 | `Turn 0` | 初始 |
  | 1 | `Turn 0.` | 显示回合 0 的后半步 |
  | 2 | `Turn 1` | 显示回合 1 的前半步 |
  | 3 | `Turn 1.` | 显示回合 1 的后半步 |
  | 4 | `Turn 2` | **用户所说 turn2：显示回合 2 的前半步** |
  | 5 | `Turn 2.` | **用户所说 turn2.：显示回合 2 的后半步** |

- 所以这里的 `.` **不是句号、也不是缺失的标点**。它是官方明确用来标记“同一个显示回合的后半步”的视觉符号。`turn2` 没有点与 `turn2.` 有点，是同一回合内相邻的两个动作时隙。
- 官方没有把 `turn2` 当作一个标识符；该字符串在官方 bundle 中检索为 0 次，本仓库也为 0 次。能确认的官方拼法是显示文本 `Turn 2` 与 `Turn 2.`。
- 官方版本记录 [v30.6.10](https://generals.io/versions) 直接使用 “move-half”（“First time selecting general each game when already selected will not trigger move-half.”）；[v31.4.0](https://generals.io/versions) 也说明一个配置是 “more time to think about each move”，证明动作粒度是 half-turn。公开版本记录没有把 `turn2` 当作机制名。
- 官方常速的 `update_period=500ms`，游戏倍速列表是 `[.25,.5,.75,1,1.5,2,3,4]`；bundle 有 `update_period /= this.game_speed`。这是一等证据；官方 [v29.4](https://generals.io/versions) 说的“正常速度 25,000 秒 = 25,000 turns”指的是 1 秒的**显示回合**，与 raw 500ms 不矛盾。

#### 2.1.2 每个 half-turn 的动作量

- 每人每个 raw turn **至多一条移动**（或不动/空过），不是一次点击立即执行。引擎每轮为每个 socket 从输入队列取一条合法移动，随后按优先级与依赖关系执行；因此“真人手速一局只能走几步”不成立，队列和预移动是官方机制的一部分。官方 bundle 的 `getPlayerMovesPriorityV2/V3` 每个玩家最多取一条；`update()` 逐条执行选中集合。
- 官方 1v1 Guide 写“A round is 25 turns, which is the amount of time it takes for land to grow in army”，并写“Since the general generates 24 army before the end of the round”。即显示 1 回合 1 兵、25 显示回合土地涨一次，对应 bundle 的 `RECRUIT_RATE=2`、`FARM_RATE=50` 的 raw 计数。

#### 2.1.3 动作、收入、生产的精确先后（关键）

官方 `Game.update()` 的关键顺序可压缩为：

1. 取每个玩家本轮至多一条有效移动；
2. 按移动优先级/依赖关系逐条结算所有攻击（包括战斗、夺格、破王、互破王城特例）；
3. `this.turn++`；
4. 若新 raw turn 是偶数（`% RECRUIT_RATE == 0`）：所有 `generals` 位置 +1，`handleCityTick()` 给每个仍归属玩家的城 +1（中立城不加），`handleSwampTick()` 清沼泽；注意这一阶段在移动之后；
5. 若新 raw turn 能被 50 整除：遍历地图上每个己方地块 +1，再让己方 Desert −1；
6. 重新算分并把更新发给客户端。

原文可检索片段：

```js
this.turn++,
if (this.turn % l.RECRUIT_RATE == 0) {
  for (general of this.generals) this.map.incrementArmyAt(general);
  this.handleCityTick();
  this.handleSwampTick();
}
if (this.turn % l.FARM_RATE == 0) {
  for (all tiles) if (tileAt(i) >= 0) incrementArmyAt(i);
  for (desert of this.deserts) if (tileAt(desert) >= 0) decrementArmyAt(desert);
}
```

其中 `MIN_CITY_ARMY:40, RECRUIT_RATE:2, FARM_RATE:50, MAX_GAME_MOVES_AT_NORMAL_SPEED:50000, MAX_GAME_ALL_PLAYERS_AFK_MOVES...:2000` 是现行官方常量。公共论文的解释也一致：2026 文说“Generals and owned castles produce one unit every other [raw] turn; every 50 [raw] turns every owned plain cell gains one unit”，并说每 raw turn 0.5s；2025 文说每个 turn 含两个 500ms half-turn，每 25 个显示回合土地 +1。

**由此产生的时序结论**：显示为 `Turn 2`（raw 4）的这次结算，是先以 raw 3 时已有的兵力完成移动，再发放 raw 4 的招募。因此玩家不能用“这一拍刚发的钱”去执行“这一拍已经结算的动作”。这一点与仓库 `advanceTick()` 先加钱、随后 `resolveMoves()` 用新兵力执行完全不同。

- 己方城/王城在偶数 raw turn 各 +1；每次 50 倍数 raw turn 又随领地 +1，所以王城与己方城在该轮实际 +2。
- 中立城不产出；被攻占后从下一次对应招募时开始产出，若在被攻占的同一次 raw 偶数 tick，官方城市列表已包含它，所以可在移动后的同一收入阶段获得 +1。
- 被攻下的王城变成普通城，仍按城的节奏产出；原王不再产出。
- 收入在移动之后意味着：本 tick 刚被夺走的王城不会先给旧主发一笔再归新主；本 tick 刚占下的城可能在移动后立刻进账；仓库的“先收钱、后结算”恰好相反。

### 2.2 移动、战斗与平手

#### 2.2.1 兵量分配

官方地图 `getMoveReserve(start, is50)`：

```js
return is50 ? Math.ceil(this._armies[start] / 2) : 1;
getMoveArmy = Math.max(0, army - reserve);
```

- **全兵移动（普通点击）**：从源格移走 `n−1`，源格保留 1。
- **半兵移动（split / 双击 / 默认 Z）**：移走 `floor(n/2)`，源格保留 `ceil(n/2)`。
- 源格至少留 1；移入己方/同队格时目标兵力相加；移入敌方格时一一抵消。
- **1 兵是否可动**：1 兵走全兵分支只能传出 0。官方 `isValidMove` 对敌方目标要求 `getMoveArmy>0`，所以 1 兵不可能发起进攻/占格；对己方目标的 0 兵转移即使内部通过也不改变棋盘。对玩家而言“一兵不可动/不可用”的结果成立；仓库直接拒绝 `sourceArmy <= 1`，在可见结果上等价（官方并非所有分支都抛错，内部有 0 兵 no-op 的差别）。
- 仓库只有“全兵留 1”，没有 split/半兵分支：`game.ts:189-198`、`315-324` 都只算 `sourceArmy - 1`。

#### 2.2.2 单次战斗和平手

官方地图 `attack(start,end,is50,generals)` 的关键分支：

- 无主/中立且守军为 0：进攻兵力 > 0 则占格，剩余 `incoming − 0`。
- 敌方有守军：`defender >= incoming` 时 `defender -= incoming`，**归属不变**；只有 `defender < incoming` 才改成进攻方并写 `incoming − defender`。
- 因此 **进攻方兵力等于守军时不能夺格**；原防守方以 0 兵保有该格（空血但未失地）。之后再被正兵力攻击才会易手。2026 论文明确写 ties leave the cell with its previous owner；其模拟器与官方逐格验证。
- 平手后该格显示 0 兵但仍属于原主；不是双方同时消失成中立，也不是进攻方以 0 兵占领。
- 仓库 `game.ts:205-211` 的条件是 `previousTargetArmy > troopsMoved` 才防守；否则（包括相等）`owner=playerId, army=troopsMoved-previousTargetArmy`，即进攻方等于守军时会以 **0 兵翻格**。`resolveMoves` 的 `force >= defenderForce`（`game.ts:368-372`）同样如此。这是基础规则的直接差异。

#### 2.2.3 多路同时到达与结算顺序

- 官方不是“把所有到达者加总后算净差”的抽象同时结算。官方 `update()` 先得到本轮选中的移动集合，经 move resolver 的依赖检查和优先级排序后**逐条执行**；每条执行后的地图正是下一条的输入。顺序规则由游戏模式/参数选择 `priority V1/V2/V3`；现行默认 V3 的排序可见 `determineMoveOrder`（先防守性移动，再非攻王城，再按源格兵力从大到小等），并检查起点/终点依赖，避免交换/链式结果的顺序假象。
- 官方 [v30.6.15](https://generals.io/versions) 公布过现行新优先级：追击移动最高；防守移动（友军/己方 → 友军/己方）次高；随后按格内兵力大→小；任何“攻击王城”的移动排最后；极端并列才用旧优先级。其目的是让某些同时冲突有确定且可解释的结果；具体边角随版本修改。
- **互破王城**从 [v31.1.0](https://generals.io/versions) 起明确改成“trade land and generals instead of the larger army winning”；现行 bundle 有 `getMutualGeneralSwapMoveIndex` / `executeMutualGeneralSwap` 特判：两名玩家在同一拍都能攻下对方王城时，双方互换王城位置/归属并交换半数兵力，双方都不因此出局。这不是“逐个按优先级先到者杀另一人”，也不是双方中立。
- 官方论文承认少见的边角“按特定顺序解决”；因此不能宣称一般多攻都是同时相减。仓库 `resolveMoves` 把同一目标的所有到达先按玩家合并，再以 `incoming` 集合整体计算：单个敌对组用相减，多个敌对组时仅当一个组大于“守军+其他组总和”才占领，否则可能直接中立（`game.ts:348-393`）。这是仓库自定义的同步战斗，不是官方优先级逐条引擎。
- 仓库的“命令验证都用 tick 起点状态”（`game.ts:276-327`）对合法的普通单人移动是确定的，但不能复现官方“前一条已改变后一条的源/目标/王城是否仍在”的先后语义。
- 友军：官方同队/同玩家均按友方掩码处理，移入友方格只增加目标兵、不战斗；仓库仅按 `owner===playerId` 合并，未实现队伍（`game.ts:202-204`）。FFA 下二者对“自己的地”一致。

### 2.3 地形、初始值和收入

| 官方地形/对象 | 初始/归属 | 通行、占领、收入 | 迷雾/备注 |
|---|---|---|---|
| Plain / Empty（普通地） | 无主、0 兵 | 可通行；正兵力到达即占；己方每个在 50 raw 倍数 tick +1 | 非特殊地形 |
| Mountain（山） | 无主 | **不可进入**、不能驻军；无收入 | 静态障碍；官方 fog 可显示为障碍类别的提示，不是可占领格 |
| City / Castle（城/要塞，中立） | 无主，生成地图初始 **40–50 兵** | 需先打掉守军才归攻方；中立时不产出；被占后每 2 raw tick +1，并在每 50 raw tick 再随地块 +1 | 不是山；被攻下后保留战斗剩余兵 |
| General / Base（王城/首都） | 开局属于玩家，初始 **1 兵** | 可驻军；每 2 raw tick +1，并在 50 raw 倍数 tick 再 +1；被攻下时触发玩家捕获，原地变普通城 | 王城所在地不是普通城，但产出节奏同己方城 |
| Swamp（沼泽，自定义图） | 无主可通行；通常只是地块标记，0 兵 | 占下后每个 2 raw tick 阶段 −1；降到 0 清空/失去占用并还原空地 | 官方版本记录明确专用“Swamp behavior”；生成图在雾中可辨认 |
| Desert（沙漠，v30.0.0 起自定义图） | 可通行、可占领 | 50 raw 倍数 tick 先随所有己方地 +1，再 −1，故净收入为 0；不阻挡移动 | 官方称其在生成图的雾中可见 |
| Neutral（自定义中立格） | 地图作者给定初始兵数（可为 0） | 可通行、可占领；中立不产出，被占后并入领地；不另产出 | 与普通空地不同只在初始守军/中立值 |
| Lookout / Observatory（v30.0.0，视界设施） | 特殊静态结构 | 提供特殊范围/遮挡视野；不是普通收入城；也不应当普通耕地 | 新视野系统的一部分；默认密度 0（不在普通生成图） |
| Tunnel / Stronghold（v31.4.0） | 特殊规则地块 | Tunnel 限制单次通过/到达的兵力上限（可配 20–60）；Stronghold 用强度防守；不是普通城收入 | 官方称其限制/强度不向迷雾泄露；默认密度 0 |
| **Ocean / Water / 海洋** | **官方不存在** | **没有官方通行/占领/收入规则** | 当前官方 bundle 大小写检索 `ocean`/`water` 均为 0 次；官方公开版本记录与自定义地图地块清单也没有它 |

官方 City 的范围有直接代码证据：

```js
MIN_CITY_ARMY: 40, MAX_CITY_ARMY: 50
// 生成：Math.round(MIN_CITY_ARMY + Math.random() * (MAX_CITY_ARMY - MIN_CITY_ARMY))
```

即整数 40–50（上限 50 只有在随机数足够接近 1 时四舍五入达到；多数落在 40–49 的观感与 2026 论文“40–50”相容）。[2025 论文](https://arxiv.org/html/2507.06825v1) 和 [2026 论文](https://arxiv.org/html/2606.23348v2) 分别报告城堡初始 40–50；官方引擎的 `MIN_CITY_ARMY=40` 与之吻合。中立城**不**自动回血；旧 replay 选项里的 `city_regen` 不是当前默认规则。

官方王城的初始值由 `addGeneral` 的 `this.map.setArmy(t,1)` 固定为 1；普通空地没有兵。生成地图的山地占比约为 20%，城堡数量约 9–11（两篇论文）；官方可配置的 `city_density/mountain_density` 是生成参数，不等同于“所有格子的固定概率”。

#### 2.3.1 Ocean 的明确结论

- 官方 Generals.io 当前没有 Ocean、Water、Sea 或“河流可通行”的另一套陆地/海军规则；它只有上表的地形/修饰。**任何“官方海洋可通行/不可通行、可占领/不可占领、是否收税、是否挡视野”的肯定句都无来源。**
- 因此若需求提到“海洋”，只能视为**本产品新增的自定义地形**，须由产品定义其契约；不能写成“按 Generals.io 官方规则实现 Ocean”。仅依据官方证据，最保守的取舍是：不引入该地形；如果 UI/地图必须有海洋装饰，把它定义为不可进入、不可占领、无收入、未探索时为未知或全图可见的装饰区域均是自定义选择，必须明确记录为扩展。仓库 `types.ts:1-7` 当前只有 Unknown/Empty/Mountain/Base/City，也没有 Ocean。

### 2.4 攻占王城的官方行为

1. 只有把对手王城格的归属真正改成自己（`incoming > defender`）才触发捕获；平手不触发。
2. 官方 `executePlayerCapture(victim, captor, capturedGeneralTile)` 做三件事：
   - `map.replaceAll(victim, captor, .5)`：遍历**整张图**，把受害方所有仍归属他的格子改归胜者；其中每个格子的兵力按 `Math.round(oldArmy * 0.5)` 缩减。注意是逐格取半后四舍五入，不是先合计再取半；刚被攻下的王格上的进攻方剩余兵力不因为这步再减半。
   - 把被攻下的王城位置加入 `cities`，以后按普通城产出；从 `generals` 移除受害方（置 −1）。
   - 受害方标记死亡，记入捕获者击杀列表；其不能被命令，也不能复活（除回放撤销/编辑）。
3. 因此官方破王的效果是“**立即夺走全境 + 每格守军减半 + 原王城变城 + 原主出局**”，不是“逐格继续打”，也不是“原封不动全兵继承”。这里的“半”是整片领地驻军的折损，不是只转移一半地块。
4. 若同一拍双方都能攻下对方王城：见 2.2.3 的互破特例，官方交换领地/王城并按 50% 规则处理，双方继续存活；不能沿用普通单方破王逻辑。
5. FFA 的结束是“最后还拥有王城（未被捕获）的一方获胜”；团队模式按队伍存活王城判断。官方早期/现行版本另有 AFK 自动投降、全员 AFK 超时、总时长上限等外围规则；它们不改变破王的核心领地转移。

官方公开记录：[v31.1.0](https://generals.io/versions) “General-kill-ties now TRADE LAND AND GENERALS instead of the larger army winning. Yep, even in {insert game mode here}.”；[v27.1](https://generals.io/versions) 修复“captured generals would not show up as cities when spectating”，直接证明被破王城变城；[官方 bundle](https://generals.io/generals-main-prod-v31.4.6-71630222.js) 的 `executePlayerCapture`/`replaceAll` 可直接核对。

### 2.5 迷雾和视野

- 官方现行 `visibleFrom(tile, player)` 的定义是：以该格为中心的 3×3（Chebyshev 距离 ≤1），只要其中有一格由该玩家**或其同队玩家**拥有，该格就可见。等价地，玩家当前视野 = 所有己方/同队拥有格及其周围八邻域；山不阻挡这圈视野，也没有“视野形状射线”。[2026 论文](https://arxiv.org/html/2606.23348v2) 和 [2025 论文](https://arxiv.org/html/2507.06825v1) 均给出同一 Moore 邻域定义；bundle 的 `computeVisibility` 与坐标遍历进一步确认默认路径。
- 视野每拍根据**当前**所有权重算。无主格、敌方格里看不到归属和兵力。官方 `serialized(player, …)` 对视野外格只发送 `FOG` 或 `FOG_OBSTACLE`（障碍：山、Observatory、Lookout）及兵力 0，不发送真实 owner/army；没有每玩家持久“已探索地形表”的协议字段。静态障碍类别即使从未看过也可能以“障碍”轮廓提示；Swamp/Desert 等特殊层另有 fog 显示规则（官方 v30.0.0、v31.4.0 版本记录），属于地形可见性而不是个人探索记忆。
- 公共排行榜提供所有玩家的真实土地格数和总兵力；这不属于个人视野，是官方刻意的公开汇总。2026 论文 Section IV-B 明确说 scoreboard exposes total owned cells and aggregate army。
- 视野外的事件不会把真实 owner/army 发给玩家；官方序列化在每拍完成遮挡。特殊 modifier（Crystal Clear 全图、Misty Veil、Fading Smog、Watchtower/Torus 等）会改变规则；普通模式默认无这些 modifier。
- 仓库 `fog.ts:9-12,34-50` 的 `REVEAL_OFFSETS` 同样是自身拥有格的 3×3，当前可见的 owner/army 只来自可见格，这一点与官方默认 FFA 一致（仓库尚无 team ownership/共享视野）。
- **差异在记忆**：仓库 `computeView(..., terrainMemory)` 在可见时把真实地形写进每玩家 `terrainMemory`，离开视野后仍把精确的 Mountain/City/Base 放回 `terrain`（`fog.ts:14-19,52-61`），未知格才为 Unknown；官方没有这种每玩家精确地形记忆，只有上述即时视野与障碍类别/特殊层。AGENTS 和 `docs/logic-review/README.md:45-50` 将三档记忆定为本项目体验契约，故这是有意偏离官方，不是普通实现 bug。其代价是：已探索山永久知道是山；已探索城市/王城永久保留精确类型，而官方离开后只回到通用的未知/障碍层。
- **附带边界风险**：仓库的 `terrainMemory` 仅当 `visible[idx]` 时刷新（`fog.ts:52-58`）。王城被攻下会按规则改成 City，原主/第三方若此前探索过而当前看不到，记忆仍是 Base，之后可能把旧王城图标（以及“那里是王”）当作精确记忆显示，直到再次看见。如果保留仓库记忆契约，应专门处理这种“动态地形变化但不在视野”的记忆一致性；不能从官方无记忆规则得到豁免。

### 2.6 胜利、结束后显示、观战

- **胜利**：官方 `isOver()` 在 FFA 中仅剩一个未死亡（王城未被夺）的玩家时结束；团队模式按队伍。它看的是 `generals` 是否仍存在/玩家是否存活，不是按总地块归零逐局扫描；现实中普通玩家失去王城时全境已被 `replaceAll` 夺走，二者结局相同。仓库 `evaluateWinner`（`game.ts:61-76`）按当前仍拥有任意地块的 owner 数判断，最后剩一个即结束；没有王城也可因仍有地块暂不结束（尤其其自定义吞并/互破中立化后），这是自定义与官方“以王城存活/被俘为准”的重要差别。
- **结局后的地图**：官方 [v27.3](https://generals.io/versions) “Made map reveal after game has ended”；[v30.6.2](https://generals.io/versions) 允许关闭 Game Over 弹窗后继续观战/在地图结束时四处查看。现行 `sendGameUpdate` 在 `game_won` 时把 `serialized(-1, …)` 发给所有玩家，`serialized` 在 `playerIndex < 0` 分支输出全图地形/归属/兵力。故官方结束后是**全图揭示**。
- **中途被淘汰/观战**：
  - 官方独立 spectator 连接通过 `sendSpectatorGameUpdates` → `this.map.serialized(-1, …)` 收全图，是明确的 God-Mode 式全图观战；[v25.0](https://generals.io/versions) 还允许自定义房禁用 God-Mode spectator（只让队友观战）。
  - 在自定义游戏，v27.4 把旧 `spectate` 参数改名为 `defeat_spectate`；现行 bundle 默认 `defeat_spectate=true`。被淘汰玩家若该项启用，`sendGameUpdate` 的 `u` 分支（custom && dead && defeat_spectate）即用 `serialized(-1)` 全图，并给死亡玩家 “Spectate” 入口；v30.6.2 也允许死亡后关闭弹窗继续看。若禁用/竞技场等不提供该权限，则不能据此留在全图视角。
  - 普通排位/普通 1v1、2v2 的客户端 reducer 在 `ACTION_PLAY` 对相应 queue 设置 `canSpectate:false`；所以官方标准匹配在死亡时并不承诺“死后继续观战”按钮（赛事/自定义另有开关）。结束后仍按上一条全图揭示。官方还有 GeneralsTV/watch 链接和回放观战，那是观战/回放入口，不是参赛者死亡后自动获得的权限。
  - 这些是官方 v31.4.6 bundle 与公开版本记录的行为；未登录实际账号做真人观战测试，属于代码级确认。
- 仓库现状：
  - `apps/server/src/room.ts` 没有 spectator 连接、`canSpectate`、game-over 全图广播或 spectator 视图；只有房间座位/重连 token，`sendGameUpdate` 等价路径 `publishGameEvents` 永远用每玩家 `nextViews` 的 diff（`room.ts:473-493`），game ended 只是 `finishGame` 广播 `gameEnded` 并停表（`room.ts:692-717`），不重置/揭示视图。
  - 玩家淘汰在服务端被标记 `eliminated`、清队列、退役路线（`room.ts:543-553`）；客户端显示“已被淘汰”模态，唯一操作“返回大厅”（`apps/web/src/components/GameView.tsx:481-494`）。`gameEnded` 只弹 `GameOverModal`（`GameView.tsx:472-479`），底图仍是该玩家最后的过滤视图。故**仓库淘汰后不能继续观战，结束后也没有全图揭示**；没有“观战全图”或死亡后可见他方信息的能力。这与 AGENTS 的可见公平/事件过滤方向一致，是产品取舍，但与官方 spectator/reveal 不同。

---

## 3. 与当前实现的逐项差异及影响

> 下表均以当前工作树代码为准；`docs/logic-review/README.md` 的契约与 AGENTS 的明确要求优先于本报告的“官方建议”。差异不等于都该无条件向官方回退。

### 3.1 时间与收入（影响最大）

| 项 | 官方 | 仓库现状 | 影响 |
|---|---|---|---|
| 动作时隙 | raw half-turn 500ms 常速；显示回合 1s 两拍 | `DEFAULT_GAME_CONFIG.tickMs=200`（`types.ts:27`）；`setInterval(tick, tickMs)`（`room.ts:470`）；前端 `game.tick` 直接显示“回合”（`GameView.tsx:330,342-343`），每 200ms +1 | 动作频率 5 次/秒 vs 官方 2 次/秒；数字每拍都变，没有半回合点，观察节奏/预移动窗口完全不同 |
| 先后 | 先取移动、结算战斗/破王，再 raw++、发收入 | `advanceTick()` 先 `tick+=1` 并加钱（`game.ts:23-42`），`Room.tick()` 随后才取队列 `resolveMoves()`（`room.ts:528-543`） | 刚涨的兵可立刻参与本 tick 攻击；刚占的城本 tick 不发钱；旧主被夺城先收钱。同一组输入结果可与官方不同 |
| 城/王收入间隔 | 每个 raw 偶数 tick（=每显示回合一次）；己方城+王各+1 | 每个仓库 tick 对每个 owned Base/City 加 config 值（默认各 1）（`game.ts:31-37`） | 仓库每 200ms 都收，官方每 1000ms 才收；按真实时间仓库快约 5 倍，按动作拍也快 2 倍 |
| 全体领地收入 | 每 50 raw（=25 显示回合，25s 常速）给全部己方地 +1 | `globalIncomeEveryTicks=24`（`types.ts:34`），每 24 个仓库 tick（默认 4.8s）全体 +1 | 默认快约 5.2 倍真实时间；且无半回合显示。仓库在 `Tick%24` 时 Base/City 还会先拿自己的 +1 再拿全局 +1，这点与“城在全局 tick 也双收”形式上相似但不改变频率 |
| 中立城 | 中立不产出；被占后下一收入时点才产 | `owner[idx]===0` 直接跳过（`game.ts:32`）；被占后从下一 tick 收 | 中立不产出一致；新占城的“同 tick 是否产”因先后不同而相反 |
| 结束冻结 | `game_won` 后停止更新 | `advanceTick`/`resolveMoves` 在 `ended` 时返回（`game.ts:24,274`），服务端 `finishGame` 清表 | 都用结束冻结；仓库在最后一个动作后立即结束，不存在额外结算拍 |
| 显示 | `floor(raw/2)` + 奇数尾点；raw 4/5 都是显示 2 | 无半回合显示，`String(game.tick)` 每 tick 变；没有 `Turn` 文本 | 用户提的 turn2 / turn2. 在仓库完全未表达；不能只把 200ms tick 当 raw 后伪称官方 |

### 3.2 移动、战斗与平手

| 项 | 官方 | 仓库现状 | 影响 |
|---|---|---|---|
| 半兵 split | 双击/默认 Z 移 `floor(n/2)`，源留 `ceil(n/2)`；全兵移 `n−1` | 无 split，所有移动均留 1（`game.ts:198,324`） | 少一种正式微操；半兵推进/佯攻/赶路无法实现 |
| 1 兵 | 敌方目标不可攻击（移兵量0）；己方0兵转移无效果 | 直接拒绝 `sourceArmy <= 1`（`game.ts:189-190,315-317`） | 玩家可见效果基本一致，区别是官方内部可能把0兵友方转移当合法空过，仓库产生 blocked 回执/不产生事件 |
| 平手（攻击=守军） | 原防守方保留格，兵力变0；不夺格 | `>=` 就归进攻方并写0兵（`game.ts:205-211,368-372`） | 关键规则错误：本来应守住的地变敌；王城在等兵时会被破王；0兵格可以被“翻色” |
| 友军汇合 | 自己/同队格叠加；移动量仍受 reserve 限制 | 仅自己 owner 相加（`game.ts:202-204`） | FFA 自己的地一致；无队伍/队友机制，若加队伍需重做 |
| 多攻同格 | 按优先级/依赖逐条执行；互破王城特殊交换；并列极少数有规则 | 同一目标将所有到达者聚合，计算总敌对，多个组时只允许单个严格支配者，否则中立0（`game.ts:339-393`） | 三攻、两人同时打一守军、互破、交换等大量边角与官方不同；“同时净额”无法还原官方“先到后到”结果 |
| 命令合法性 | 每条按执行当时地图的合法性（resolver还要处理依赖） | 所有命令按 tick 起点校验一次（`game.ts:306-328`），之后同批结算 | 前一条移动若改变另一条起点/终点归属，官方会重判；仓库保留原批验证。这本身与 AGENTS 的确定性契约一致，但不是官方语义 |
| 攻击与事件/私有回执 | 官方没有本项目 routeId/seq/commandResult 契约 | 仓库有 128 步队列、routeId/seq、私有回执、repel/block 归位（`room.ts:559-605` 等） | 这是项目新增体验，不应拿去和官方比“对错”；本报告只提醒别把它写成官方既有规则 |

### 3.3 初始兵力、地形与生成

| 项 | 官方 | 仓库现状 | 影响 |
|---|---|---|---|
| 城初始守军 | 40–50，公式 round(40+rand*10)，`MIN_CITY_ARMY=40` | `20 + floor(rng()*20)`，即 20–39（`map.ts:41-44`） | 城整体比官方弱一半，破城成本、节奏显著偏低；同时可能把官方 40 兵的“二选一扩张成本”变成低门槛。这是最明确的数值偏差 |
| 王城初始兵 | 1 | `startingArmy=1`（`types.ts:31`；`map.ts:72-73`） | 一致 |
| 玩家出生在什么格 | 官方选空格并从 `generals` 特殊放王 | 仓库挑 `Empty` 后 `terrain=Base`, owner, army=starting（`map.ts:49-74`） | 结果近似；仓库不允许出生在山/城上，官方同样。王城本身是否算独立地形对收入/视野按 Base 处理，一致 |
| 生成密度 | 约 20% 山、9–11 座中立城（论文对官方采样；可配置密度） | 默认 `mountainRatio=.1, cityRatio=.1`（`types.ts:29-30`），50×50 期望约 250 山、250 城（`map.ts:36-47`） | 地图结构密度与官方默认全不同（山更少、城极多）；默认收入/资源节奏被改变。仓库这是自有 config，不是官方默认参数 |
| Ocean/Water | 不存在 | 类型枚举无（`types.ts:1-7`），地图生成也不产生 | 需求若要求海洋，必须新增枚举/渲染/协议/测试并标为自定义；不能引用官方规则说它可走/可占/有收入/挡视野 |
| Swamp/Desert/Neutral/Lookout/Observatory/Tunnel/Stronghold | 官方存在（自定义地图与部分可选 modifier/生成密度；默认大多为 0，Swamp 需开启密度） | 均无类型/规则/渲染 | 若要“完整还原官方地形”需大工程；本题重点只要求列出/不要误称 Ocean，不意味着必须全实现 |
| 山 | 不可进入、无守军、无收入 | `applyMoveInternal/resolveMoves` 检查目标 `Mountain` 拒绝（`game.ts:191,317`）；生成 `Mountain` | 基本一致；仓库记忆机制见 3.4 |

### 3.4 迷雾与记忆

| 项 | 官方 | 仓库现状 | 影响 |
|---|---|---|---|
| 当前视野 | 己方/同队拥有格 + 周围 3×3；每拍按当前所有权重算 | `REVEAL_OFFSETS` 3×3，从 `state.owner[idx]===playerId` 出发（`fog.ts:9-12,34-50`） | 仓库 FFA 下与官方一致；没有队伍共享视野 |
| 视野外 owner/army | 序列化为 FOG/FOG_OBSTACLE、army=0；不保留真实值 | 新建 `owner=0,army=0`；仅 visible 时读取（`fog.ts:29-31,52-58`） | 二者都防真实兵力/归属泄漏 |
| 已探索地形记忆 | 官方无每玩家精确记忆；障碍类别/特殊层按规则提示 | `terrainMemory` 保留精确 Mountain/City/Base 等；三档地形知识是本项目 UX 契约（`fog.ts:14-19,52-61`；`docs/logic-review/README.md:45-50`） | 仓库玩家比官方记得更多、更准；这正是 AGENTS 要求，不应为“像官方”而删除。文档应标为“项目扩展”而不是官方迷雾 |
| 动态 Base→City 记忆 | 官方无记忆；当前真实归属/类型在视野内实时掌握 | 视外记忆不会因捕获自动从 Base 改 City，可能留下旧王图标 | 需在保记忆的前提下补一致性；否则会向见过该王城的人显示过期地标（不影响 owner/army，因为隐藏），但违反精确记忆的自我承诺 |
| 全局排行榜 | 官方公开所有玩家实数 land/army | 仓库 `authoritativeStandings()` 直接从真值汇总并附加到更新（`room.ts:495-516`） | 一致；且是刻意防止排行榜受迷雾截断 |

### 3.5 王城攻占、继承与胜利

| 项 | 官方 | 仓库现状 | 影响 |
|---|---|---|---|
| 破王转移兵力 | 受害方每格 `round(army*0.5)`，逐格取半 | `settleAnnexations` 只改 owner；除无继承人置0外原兵力完整保留（`game.ts:135-162`；单步 `applyMoveInternal` 同样） | 赢得王城后仓库获得双倍于官方的守军/经济；一次破王雪球远大于官方；与官方经济模型不可直接比较 |
| 破王地块 | 全部领地归攻下王城的那名玩家 | 先给直接俘王者，再沿一次性继承图传给其存活继承者；第三方同拍合法夺走的保持；环/无出口全中立0 | 这是仓库为避免顺序依赖的强化设计，符合 AGENTS；但比官方多出“继承传递/环全灭”语义，不能称官方规则 |
| 破王后原王城 | 立即变普通 City，并移至新主；原主死亡 | 任何非中立 Base 只要结算后 owner 改变就 `terrain=City`（`game.ts:117-133`）；主动淘汰也会把 Base→City（`game.ts:78-96`） | 这一点方向一致；但仓库继承后多个王可能同时变城/并入，官方按顺序逐个 capture |
| 互破王城 | 双方交换领地与王城，双方存活（v31.1.0） | 继承图遇环两人 heir=0，所有地及王位被中立化、双方淘汰（`game.ts:135-162`；测试 `game-core.test.ts:546` 起） | 最显著的规则分歧。仓库结果“同归于尽并给第三方机会”；官方是交换后继续打。若目标是官方复刻应改；若保留本项目规则，应在玩家规则说明中明确写出，不能说成 Generals 原规则 |
| 多攻/链式破王 | 官方按当前优先级逐条执行，后一条看到前一条结果；互破特判 | 全部移动先批结算，再统一做继承图；输入/玩家 ID 顺序不影响 | 仓库确定性强、可根据 AGENTS 保留；但同一输入下官方与仓库的胜者可能不同。尤其“A破B、B破A、C同时夺A地”等场景，不可用官方结果给仓库背书 |
| 破王的击杀事件 | 官方有 killPlayer、capture 统计、聊天等 | 仓库发 `baseCaptured`、`playerEliminated`；吞并产生的整方转移不逐格伪造捕获事件，由下一份 view diff 承担（`game.ts:164-171`；`docs/logic-review/README.md:40`） | 事件语义是仓库契约，私密回执/视觉都建立其上；不是官方网络协议。保留时需确保客户端在“只收到 baseCaptured/playerEliminated 而没有逐格 tileCaptured”时仍按 diff 正确重绘 |
| 胜利判定 | 最后存活王城/队伍；结束后全图 | 仅看是否仍有 owner 地块（`game.ts:61-76`），无王城也可能继续；结束后只广播事件不揭示 | 若出现“无王但仍有地”（如互破成环已被中立化、或自定义图无 Base）结局不同：仓库等最后地块消失，官方不以土地清空为第一条件。当前默认图每位玩家必有 Base 时通常等价，但并非同一不变量 |
| 主动退出/断线 | 官方的投降、断线宽限、AFK 处理较复杂（自定义/队伍另有转移） | 断线30s宽限后 `eliminateGamePlayer` 清空全部领地并 Base→City（`room.ts:617-637,656-690`；`game.ts:78-97`） | 官方常规不是“断开30s就把所有地清零”；若要严格对齐需另立题。当前实现与 AGENTS 的“旧王不留休眠”一致，但属于产品规则 |

### 3.6 观战与结束后的可见性

| 项 | 官方 | 仓库现状 | 影响 |
|---|---|---|---|
| 独立观战 | 是，全图；自定义/部分赛事可限制 God-Mode；有 watch/回放入口 | 无 spectator 角色/连接/视图（`room.ts` 全文；`Room.assertJoinable` 只在等待期加入座位） | 当前不能以客观全图视角旁观进行中游戏 |
| 淘汰后 | 自定义 `defeat_spectate` 默认开：可留下并收全图；普通排位不承诺 Spectate 按钮；具体权限按游戏类型 | 弹“已被淘汰，返回大厅”（`GameView.tsx:481-494`），没有留下观战选项；仍连接也只按该玩家无地后的过滤视角收 diff | 缺官方/常见策略游戏“死后观战”入口；若产品希望玩家输了能继续看，需要专门 spectator 状态且严格隔离命令 |
| 胜利/结束后 | 全图揭示，可查看全盘 | 只弹结算模态，无 reveal；最后视图仍受各自视野过滤（`room.ts:692-717`；`GameView.tsx:472-479`） | 胜者不能看对手全盘、败者不能复盘地图；若产品重视赛后复盘可以只做“结束后 reveal”，不破坏进行中公平；若不想泄露也应标为自定义差异 |
| 信息公平 | 官方对进行中玩家严格按当前视野发送，但观战/结束另开权限 | 仓库致力于“世界事件对未见端点不发送”，没有任何绕过；有更强地形记忆（见 3.4） | 不应为了模仿官方观战而把全图快照误发给仍在对局中的正常玩家。可新增显式角色/阶段，而非改所有玩家视角 |

---

## 4. 建议（按本轮需求取舍）

1. **先把“官方还原”与“本项目已承诺的差异”分别写清楚。**
   - 仓库的吞并继承图、全兵保留、互破成环中立、128步队列/私有回执、三档持久地形记忆是已写进 AGENTS 与逻辑文档的**产品契约**；不能在没有用户改口的情况下为了“官方如此”直接覆盖。
   - 但 `docs/logic-review/README.md:33` 的“沿用原规则”、以及任何面向玩家的“Generals.io 规则”宣传，都应注明上述是自定义变体，否则会误导。本报告可直接作为差异依据。
2. **如本轮目标是更接近官方，优先修的确定项**：
   - P0：城初始 `40–50`（当前 `20–39`）；单攻平手保持原主、不翻格；移动与收入先后（收入在结算后）；半回合/整回合节奏与显示。它们影响每局的基础数值和时序，且不触碰本项目的队列/回执体验。
   - P0/P1（需要产品拍板）：官方破王每格半兵+互破交换，还是保留仓库吞并图；官方按优先级逐条还是保留仓库同步确定性；是否加 split 半兵。
   - P1：显示 `Turn n`/`Turn n.`（前端排版与小测试），并按 raw half-turn 统一服务端/文档命名，避免把仓库 `tick` 误叫官方回合。
3. **关于 turn2 / turn2. 的实现取舍**：
   - 如果只是要复现官方视觉，可在不改变仓库动作语义的前提下先实现格式化：偶数为 `Turn floor(tick/2)`，奇数为 `Turn floor(tick/2).`，并补单测覆盖 4→`Turn 2`、5→`Turn 2.`。但这只是 UI 对齐，**不能宣称动作/收入与官方一致**。
   - 如果本轮要求是官方真实节奏，应以 raw=500ms 常速、每人每 raw 至多一动、每两个 raw 一个显示回合、收入在移动后、FARM 每 50 raw 的规则重构；仓库当前 `tickMs=200` 和先加钱要另作迁移/兼容取舍。不要把 200ms tick 直接贴点伪装成官方 turn。
4. **关于 Ocean/Water**：
   - 官方核对结论是“不存在”。若用户本轮明确要求这个玩法，请把它登记为**自定义扩展**并写一份本地规则，至少定义：是否可进入、是否可被任何一方拥有、是否有收入、视野/建造/移动成本、初始地图如何生成、协议与渲染。仅从“像 Generals.io”推不出它应可通行或可占领。
   - 在没有新增明确需求时，建议**不要**给仓库强加 Ocean；如果只做美术/地标，建议不可进入、不可占领、无收入，并明确它不参与官方式地形记忆/收入，且作为未知/装饰处理需产品确认。这个建议是设计取舍，不是官方事实。
5. **关于迷雾与观战**：
   - 保留 AGENTS 的三档记忆；另修 Base→City 的记忆一致性（或在表现层只把记忆用于静态地形，动态王城标记不得过期）。不要把仓库记忆说成官方 fog。
   - 若需要赛后复盘/死后观战，新增独立、只读、显式权限的观战模式：死亡玩家/独立 spectator 收全图，存活玩家仍只收自己视野；结束时再统一全图 reveal。不要通过去掉普通玩家的过滤来实现。若当前需求没有观战/复盘，保持现状并在说明中记录与官方差异即可。
6. **对队伍/自定义房设置**：仓库当前仅有 `TICK_MS`、地图宽高、最大玩家、断线宽限等环境/房间配置（见附录），没有官方倍速表、地图密度滑杆或 Ocean。增加设置时应校验范围并明确默认值，不能把官方 `game_speed` 的 0.25–4 与仓库 200ms tick 直接混用；若采用官方 raw=500ms 模型，倍速应作用于 raw，而不是把显示回合误当一次移动。
7. **建议的最小测试集**（如果后续有人实现规则调整）：
   - `raw=4/5` 显示、收入在移动后、偶数 raw 城/王 +1、每 50 raw 土地 +1、中立城不产、当拍破王不先给旧主发钱；
   - 平手守军保持且为0、仅严格大于才占；1兵攻击无效；split 的奇偶兵量；
   - 单破王半兵、逐格四舍五入、被破王城变城、互破交换；
   - 多攻按所采用模型的 golden case；仓库若保留自定义继承图，继续保留现有 4000 组确定性回归；
   - 视野外无 owner/army、Base→City 记忆、淘汰不收全图、结束 reveal 权限。

---

## 5. 未确认与证据边界

- **“用户所说 turn2/turn2.”的主观意图**无法由公开资料得知。能高置信确认的是：官方现网 UI 的格式把显示回合写为无点/有点两个相邻半步（以上代码及聊天时间戳两处独立实现互证），因此这是最合理的解释；如果用户当时只是把聊天/回放中的 “Turn 2.” 当带句号的完整句子，则句号无语义。无论如何，官方没有 `turn2` 这个标识符，仓库也没有。
- **Ocean 的结论限于官方现行 Generals.io 及其公开自定义地图/版本记录。** 未发现官方存在 Ocean/Water；未逐一反编译所有历史版本，也没有可访问的官方服务器源码仓库。不能把“未发现”外推为“任何第三方仿写、mod 或未来版本绝不可能有海洋”。按当前官方规则核对，答案就是“无此规则”。
- 官方 `generals.io` 是闭源服务；本报告使用的现行 bundle 含客户端及随包发布的游戏引擎/回放代码，已用两篇与官方回放核验的论文交叉检查，但未登录真人账号做全模式实机观战/结束截图，也未检查服务器部署层（队列调度、网络延迟、反作弊、AFK/赛事特例）的全部实现。涉及这些的结论是代码/文档级，不是实机验收。
- 官方版本是动态的：本报告基于 2026-12-18 抓取的 `v31.4.6`。未来版本可能改优先级、冠军结算、特殊地形或观战；引用时应注明版本/日期。
- 论文使用术语不一致（见 1.2），且 2026 文把 raw 500ms 称 turn；本报告优先按官方代码的原始 `turn` 与 UI 公式统一，避免因论文用词得出错误的“25 vs 50”矛盾。
- 仓库的测试/构建状态未由本调研重跑；本次是只读规则核对，不声称验证了当前测试通过情况。对仓库的行号均按调研时工作树；其他并行改动可能移动行号。
- 当前仓库 `docs/logic-review/README.md` / AGENTS 所声明的“全地全兵继承、互破成环全中立”等仅确认与**官方**不同，不代表它们是错误实现；它们是项目自己更严格的确定性设计，最终取舍应由用户本轮需求决定。

---

## 6. 证据索引与可复核位置

### 6.1 官方来源

- [Generals.io 官方站点](https://generals.io/)
- [Generals.io Version History](https://generals.io/versions)（重点：v21.0 Swamp/Neutral；v25.0 God-Mode spectator；v27.1 captured generals→cities；v27.3 end reveal；v27.4 defeat_spectate；v29.4 时长=25,000 turns；v30.0.0 Desert/Lookout/Observatory/vision；v30.6.2 spectate after death/end；v30.6.10 move-half；v30.6.15 priority；v30.7.1 Step by Round=25 turns；v31.1.0 general-kill ties trade land/generals；v31.4.0 Tunnel/Stronghold/fog special；v31.4.1 fog tunnel limits；v31.4.6 current）
- [官方 v31.4.6 客户端/内置引擎 bundle](https://generals.io/generals-main-prod-v31.4.6-71630222.js)。可检索的关键片段：
  - UI：`id:"turn-counter"`, `Math.floor(t.turn/2)+(t.turn%2==1?".":" ")`；聊天：`Math.floor(t.turn/2)+(t.turn%2==1?".":"")`
  - 节奏：`update_period=500`、`update_period/=this.game_speed`、`GAME_SPEEDS:[.25,.5,.75,1,1.5,2,3,4]`
  - 常量：`MIN_CITY_ARMY:40, MAX_CITY_ARMY:50, RECRUIT_RATE:2, FARM_RATE:50, MAX_GAME_MOVES_AT_NORMAL_SPEED:50000`
  - 生产顺序：`this.turn++` 后的 `RECRUIT_RATE` / `FARM_RATE` 分支；`handleCityTick`、`handleSwampTick`
  - 战斗：`getMoveReserve`、`getMoveArmy`、`map.attack`、`determineMoveOrder`、`executeMutualGeneralSwap`、`executePlayerCapture`、`replaceAll`
  - 迷雾/观战：`visibleFrom`、`computeVisibility`、`serialized(player,…`、`sendGameUpdate`、`sendSpectatorGameUpdates`、`defeat_spectate`、`canSpectate`
- [官方 Wiki 首页](https://wiki.generals.io/)；[官方 1v1 Guide](https://wiki.generals.io/1v1guide.html)（25 turns/round、general 24 army before end of round、half-turn land advantage）。官方 Wiki 其他专题目前很薄，没有查到 Ocean 条目。

### 6.2 可靠二级交叉证据

- Straka, Lisý, Schmid, *Superhuman AI for Generals.io Using Self-Play Reinforcement Learning*, arXiv:2606.23348v2, 2026-10-18：[HTML](https://arxiv.org/html/2606.23348v2)。Section IV-A～IV-E：约 20% 山、9–11 中立城 40–50 兵；王/己方城每隔一个 raw turn +1、50 raw turn 土地 +1、每 raw turn 0.5s；Moore 邻域视野 + 公开总兵/地；平手留原主；FFA 破王转地并半兵。Section IV-G/S-VI：10,000 官方回放逐格验证。
- Straka, Schmid, *Artificial Generals Intelligence: Mastering Generals.io with Reinforcement Learning*, arXiv:2507.06825v1, 2025-07-09：[HTML](https://arxiv.org/html/2507.06825v1)。Section 3：每 turn 两 half-turn、每 half-turn 500ms；25 显示回合土地 +1；chess 初始 40–50；Moore 邻域视野；攻击相减、平手原主保留。
- 注意：请连同本报告 1.2 的术语说明阅读两篇论文，不能把 2026 文的“每 turn 0.5s / 50 turns”直接拼到 2025 文的“每 turn 1s / 25 turns”上得出双重矛盾；它们是同一官方机制的不同粒度命名。

### 6.3 仓库核对位置

- [packages/game-core/src/game.ts](../../packages/game-core/src/game.ts)：`23-42`（收入先于移动、每 tick 城/王收入、24 tick 全局）；`61-76`（按仍有地玩家的胜利判定）；`78-97`（主动淘汰清地/王变城）；`110-172`（确定性继承图）；`174-262`（单步移动、`>=` 平手、1兵拒绝）；`273-452`（同批验证/多攻合并/吞并调用）；`454-481`（视图）。
- [packages/game-core/src/map.ts](../../packages/game-core/src/map.ts)：`22-47`（地图生成、城 20–39）；`49-74`（出生王城/初始兵）；`91-101`（查王）。
- [packages/game-core/src/fog.ts](../../packages/game-core/src/fog.ts)：`9-12`（3×3 offsets）；`14-19`（terrainMemory 契约）；`34-61`（可见读取、记忆保留）；`64-86`（diff）；`122-125`（isVisible）。
- [packages/game-core/src/types.ts](../../packages/game-core/src/types.ts)：`1-7`（地形枚举，无 Ocean）；`24-35`（默认配置）；`71-120`（MoveResult/GameEvent）。
- [apps/server/src/room.ts](../../apps/server/src/room.ts)：`62-63`（队列上限128）；`75-91`（事件可见性）；`473-493`（逐玩家过滤发布）；`495-516`（权威排行榜）；`528-615`（服务端 tick：先 `advanceTick` 后 `resolveMoves`、私有回执）；`617-637`（淘汰）；`692-717`（结束广播、停止计时，无 reveal）。
- [apps/web/src/components/GameView.tsx](../../apps/web/src/components/GameView.tsx)：`329-352`（HUD 直接显示 `game.tick`，没有半点格式）；`472-495`（结束/淘汰模态，无观战或 reveal）。
- [docs/logic-review/README.md](../../docs/logic-review/README.md)：`29-43`（同步战斗/吞并继承契约）；`45-50`（持久地形记忆）；`65-76`（路线/回执）。这些是项目契约，不是官方文档。
- [AGENTS.md](../../AGENTS.md)：本轮“规则、迷雾与信息公平”段（三档地形、吞并、防泄露）。本报告的建议不覆盖该文件；只标出与官方的差别。
- [packages/game-core/src/game-core.test.ts](../../packages/game-core/src/game-core.test.ts)：`327` 起（同步性/确定性）、`378` 起（吞并和继承、互破成环等）；其期望是当前自定义规则，不应直接拿来证明官方兼容。

### 6.4 现行房间/速度配置（供并行实现参考）

- [apps/server/src/config.ts](../../apps/server/src/config.ts):27-43 当前范围：`MAP_WIDTH/MAP_HEIGHT` 默认 50、各 3–256；`TICK_MS` 默认 200、20–10000；`MAX_PLAYERS` 默认 8、2–32；`DISCONNECT_GRACE_MS` 默认 30000、0–3,600,000；`PORT` 0–65535。
- `DEFAULT_GAME_CONFIG`（[types.ts](../../packages/game-core/src/types.ts):24-35）：`width=50,height=50,tickMs=200,maxPlayers=8,mountainRatio=.1,cityRatio=.1,startingArmy=1,baseIncome=1,cityIncome=1,globalIncomeEveryTicks=24`。当前房间配置仅有环境变量/固定 config，不存在官方 `game_speed` 倍速、城市密度滑杆或 Ocean 选项。
- 官方参考：正常 raw=500ms，倍速集合 `[.25,.5,.75,1,1.5,2,3,4]`；官方 `RECRUIT_RATE=2` raw、`FARM_RATE=50` raw。若并行实现“倍速”，请先约定倍速作用于 raw 还是仓库 tick；当前仓库 200ms tick 是 5 次/秒，不等于官方 1×。
