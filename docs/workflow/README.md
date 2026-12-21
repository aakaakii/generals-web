# 开发流程：隔离交付 + 三档门禁

目标不是“少验证”，而是**把慢验证从主线和串行链路里移走**。一轮实现的目标节奏是 20–25 分钟：worker 在独立 worktree 里实现并提交，主线只做集成和最终门禁。

## 核心规则

1. **一个 worker 一个 worktree**：用 `pnpm worktree:new <name>` 创建；worker 在自己的目录里改代码、跑定向测试、提交，返回 commit hash。主线只 `cherry-pick`，不再接管实现文件。
2. **提交即交付**：worker 的完成标准是源码 + 测试 + 定向测试证据 + commit hash + 已知限制，不是一句“完成了”。
3. **主线不阻塞等子代理**：启动后继续做文档、门禁、契约、截图脚本；没有独立工作就结束回合等完成通知，不用 `wait_agent` 干等。
4. **审查只看冻结 commit**：不审查移动中的工作树；审查者只读，只报高/中，必须给可复现步骤。
5. **三档验证**：小改走 fast，阶段稳定走 milestone，完整 E2E/perf/截图只在 release 跑一次。
6. **一轮至少保留一次完整发布门禁**：不能为了速度省掉最终全量测试、完整 E2E 和逻辑审查。

## 命令

| 命令 | 用途 |
|---|---|
| `pnpm verify:fast` | typecheck + 受影响测试（同目录 sibling test；没有则整包兜底） |
| `pnpm verify:fast -- --tests apps/web/src/components/ratingColors.test.ts` | 强制指定测试文件，逗号分隔，repo 相对路径 |
| `pnpm verify:fast -- --all` | fast 也跑完整 `pnpm test` |
| `pnpm verify:fast -- --dry-run` | 只列出将要跑的步骤，不执行 |
| `pnpm verify:milestone` | typecheck + 全量测试 + 生产构建 |
| `pnpm verify:release` | milestone + 真实 E2E + 128×128 硬件 perf |
| `pnpm verify:release -- --capture .review-tools/round13/capture.mjs` | release 额外跑本轮视觉截图脚本 |
| `pnpm test:workflow` | 验证门禁脚本自身的受影响测试选择逻辑 |
| `pnpm worktree:new <name>` | 创建 `.worktrees/<name>` 与 `worker/<name>` 分支 |
| `pnpm worktree:list` | 查看 worktree |
| `pnpm worktree:remove <name>` | 移除 worktree（分支保留；`--force` 可强制） |

`--no-cache` / `--force` 可跳过缓存强制重跑。`--capture` 只允许 release；截图脚本通常是轮次专用的、被忽略的 `.review-tools` 脚本，不入库。

## 三档门禁做了什么

### fast

- `pnpm -r typecheck`
- 从 `git diff HEAD` + 未跟踪非忽略文件选测试：
  - 改了测试文件：选它自己。
  - 改了源文件：选同目录同名的 `*.test.*`。
  - 没有 sibling test：整个所属包跑 `pnpm --filter <pkg> test`。
  - 改了根 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `tsconfig.base.json`：所有包兜底。
  - 只改 `docs/`、`scripts/`、`.gitignore` 等：不选测试，只 typecheck。
- 选不到测试时会打印 `no affected tests; typecheck only`，这是预期行为，不是失败。

### milestone

- `pnpm -r typecheck`
- `pnpm test`（根，全量）
- `pnpm build`（构建时自动把 `TEMP/TMP` 指到 `.verify/tmp`）

### release

- milestone 的全部步骤
- `node tests/e2e.mjs`（输出到 `test-results/verify-e2e`）
- `node tests/perf-128.mjs`
- 可选 `node <capture>`（只在本轮有视觉改动时传 `--capture`）

release 的 E2E 和 perf 必须串行；不要和截图或其他重任务并行，尤其不要让 perf 受 CPU 争用影响。最终 E2E 可以后台启动，同时写文档；收结果后再做最终报告。

## 缓存与报告

- 每次运行写 `.verify/reports/<mode>-<timestamp>.json`，并更新 `.verify/last-<mode>.json`。
- **只有干净工作树**的成功结果会缓存到 `.verify/cache/<hash>.json`。缓存 key 包含 HEAD、模式、`--all`、`--tests`、`--capture` 路径和脚本版本。
- 工作树有未提交改动时不读也不写缓存；失败的运行不缓存。
- 同一个干净 HEAD 上重复运行同一门禁会直接命中缓存并打印 `(cache hit)`。`--no-cache` 强制重跑。
- `.verify/` 已在 `.gitignore`；报告和缓存不入库。

## Worktree 交付

```powershell
# worker
pnpm worktree:new keyboard
cd .worktrees\keyboard
# 实现 + 测试
git add <files>
git commit -m "feat: ..."

# 主线
git cherry-pick <commit>
pnpm verify:fast
pnpm verify:milestone
```

- worker 只改自己契约里允许的文件；不要改主工作树，不要 push。
- 一个 worker 完成即提交；主线 cherry-pick 后再跑集成门禁。
- 审查者用 `git show <commit>` / `git diff <base>..<commit>` 看冻结快照。
- 不要在主工作树和多个 worker 同时改同一批文件；有重叠就拆任务或串行。

## 审查规则

- **逻辑审查**：只读、只看冻结 commit；只报高/中；给文件、行、复现和最小修法；不跑全量测试（需要验证假设时只跑定向测试）；不改文件、不提交。
- **视觉审查**：交给短上下文子代理，主线不读图；只看布局、对比度、可读性、遮挡；不要把“名字/★按 rating 着色”误报成身份色，也不要把已知的 CF Spectrum 设计当 bug。
- 审查说明必须写“已知预期 / 不要报”的清单，避免像 rk 身份色那样多跑一轮。
- 审查发现问题后先批量修完，再对冻结 commit 做一次定向复核；不要边改边让审查者追移动靶。

模板见 [worker-contract.md](worker-contract.md) 与 [reviewer-brief.md](reviewer-brief.md)。

## 一轮目标节奏

| 时间 | 动作 |
|---:|---|
| 0–2 分钟 | 写契约、开 worktree、并行启动 worker |
| 2–12 分钟 | worker 实现 + 定向测试 + commit；主线写文档、门禁、截图脚本；不等待 |
| 12–14 分钟 | cherry-pick，跑 `verify:fast` |
| 14–18 分钟 | 审查冻结 commit；主线跑 `verify:milestone` |
| 18–22 分钟 | 批量修高/中；后台跑 `verify:release`；同时写文档 |
| 22–25 分钟 | 收报告、提交、最终回复 |

## 不要做

- 不要每次小修都跑 E2E、截图、全量测试或 perf。
- 不要让审查者跑全量测试，也不要让审查者改文件。
- 不要在主线程 `wait_agent` 干等子代理；用完成通知或继续做独立工作。
- 不要把 `perf-128` 和 E2E/截图并发跑。
- 不要用“跳过最终门禁”换速度；100x 只对缓存命中或定向测试成立，完整一轮的物理下限是模型生成时间，不是脚本时间。

## 自检

```powershell
pnpm test:workflow
node scripts/verify.mjs --help
pnpm worktree:list
```
