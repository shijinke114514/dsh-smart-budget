# 变更记录

## v1.1.0 — 2026-12-29

> **当前版本；已发布为 GitHub Release `v1.1.0`**：资产 `dsh-smart-budget-1.1.0.tgz`，[`market/entry.yml`](market/entry.yml) 的 tarball 指向该资产。`package.json` 的 version 为 `1.1.0`（保持 `private: true`，**不发布 npm**），`engines.dsh` 为 `^0.4.0-rc.1`，**只面向 DSH 0.4.0-rc.1 及以上**。上一版 `v1.0.0-thunder.1` 仅适用于 DSH 0.3，保留为历史 Release。市场条目 PR 已提交，尚待审核/合并，未声称已合并。

- **DSH 0.4 工具表适配**：`inject` 改为 `['tools', 'agents']`，按 agent 作用域调用 `tools.getAll(agent)` / `getRegistration`，移除对已删除接口 `tools.schemas()` 的依赖。PTC 根工具单独识别并缓存，PTC 绑定情况用 `getRegistration` 实测，未知绑定不夸大推断。`run_code` 始终不被隐藏、限制，也不会进入原生工具菜单。
- **PTC-only 与原生根分流**：两类根工具走不同处理路径；菜单回退仍保持旧行为。此次是宿主 API 兼容，不改变插件定位：仍是缓存优先工具预算与请求时决策/预算层，**不是上下文压缩器，也不是通用账单仪表盘**；没有新增模型/供应商切换或上下文压缩，不依赖 `agent/request`、`tools/post-execute`，不做压缩、裁剪或历史改写。
- **DSH 0.4 事件时序**：`agent/inbox/inserted` 在 DSH 0.4 下不再等待 safe 手动计划或 Thunder 日志同步；默认方案在宿主采集工具表前同步应用，仅有待定的手动切换时才等待。Thunder 的 `beginTask` 在后台同步之后启动。新增被动的 `agent/request-finish` 监听：失败/中止请求的 usage 按 `attemptId` 最多补记一次；成功请求仍由 `assistant/message` 结算，避免重复计数。分叉会话按 `inheritedEventCount` 只读取子会话自有事件。
- **客户端兼容**：移除对旧宿主内部类的依赖，改用插件自有 CSS；浮层相对触发按钮/输入区定位并监听视口变化；切换会话取消未完成请求；页面隐藏时暂停 2 秒轮询，恢复可见后立即刷新。行为不变：点击打开即刷新、可见时每 2 秒轮询、浮层展示、点击外部或 Esc 关闭，面板 `aria-label="省钱小账本"`（打开按钮 `aria-label="查看省钱小账本"`），沿用大白话精简卡片、可选建议和默认折叠的高级设置。
- **验证**：`node --test test/*.test.mjs` 离线 **50 项全部通过**（`thunder.test.mjs` 32，含 4 项新增 DSH 0.4 契约；`client-04-compat.test.mjs` 3；`benchmark.test.mjs` 7；另 8 个测试文件各 1 项）。`test/budget.test.mjs` 修复设置文件隔离，避免用户持久化的 `thunderEnabled:true` 污染离线测试。离线重生成 `test/benchmark-report.json`：`meta.version` 6、`meta.pluginVersion` 1.1.0、10 个场景 A–J、`index.js` 268363 bytes / sha256 `d72c890487ca3dffd045dc4b883d55d666f8b7b77ff74bbd131bab2262f59749`；所有数字均为离线静态价表模拟估算，**不是供应商账单**，未手改。**真实 host 冒烟**：在隔离 `DSH_HOME` 的临时 web profile 用安装版 DSH 0.4.0-rc.1 冷启动，插件成功加载；带认证 GET `/smart-budget/auto` 返回 200，POST `{"thunder":true}` 后 GET `enabled:true`，POST `{"thunder":false}` 后恢复 `balanced`。该冒烟只覆盖版本接纳、插件 apply 与 HTTP 开关；桌面端真实会话内的 usage 读取、事件顺序、工具切换和客户端浮层仍需实机确认。
- **兼容性与命令**：Thunder 仍是实验性、默认关闭的 opt-in 预设，safe 策略与手动切换语义保持不变；`/smartbudget thunder on|off|status`、`budget`、`continue-once`、`continue`、`replan`、`stop`、`outcome`、`engine` 及旧命令均不变。`THUNDER_VERSION` 仍是 `1.0.0-thunder.1`（线协议/审计常量，不随插件版本改名）。
- **文档与历史**：README、GUIDE、locale、`market/entry.yml`、`market/README.md`、`market/promo.md` 同步到 v1.1.0/DSH 0.4；下方 v1.0.0-thunder.1 条目保留为 DSH 0.3 历史记录，其中「当前」「未发布」等字眼仅描述当时状态。

## v1.0.0-thunder.1 — 2026-12-27

> **历史版本（仅适用于 DSH 0.3；非当前）**：以下为 v1.0.0-thunder.1 当时的发布记录，当前版本为顶部 v1.1.0（DSH 0.4）。本节中的测试数、tarball 指向及「未发布」等状态仅代表当时口径。

> **已发布为 GitHub Release（实验性 opt-in 预发布版本）**：`package.json` 的 version 为 `1.0.0-thunder.1`（保持 `private: true`，不发布 npm）；对应 GitHub Release 标签 `v1.0.0-thunder.1` 已上传资产 `dsh-smart-budget-1.0.0-thunder.1.tgz`，v0.11.0–v0.14.0 没有 Release 产物。[`market/entry.yml`](market/entry.yml) 的 tarball 已指向本版 Release 资产。本版只在离线测试、离线假 host 与离线模拟中验证，**未做真实 DSH 宿主的端到端验证**。

- **新增实验性 opt-in Thunder 预设（默认关闭，不影响默认行为）**：`/smartbudget thunder on` 显式开启、`/smartbudget thunder off` 可逆关闭；开启状态与引擎开关持久化到插件设置文件（`~/.dsh/storages/smart-budget/settings.json`，可用 `DSH_SMART_BUDGET_SETTINGS_FILE` 覆盖）。默认仍保持 v0.14.0 的 `cachePolicy: 'safe'`、`reasoning.lockedJudge: 'rules'` 与按组路由；未开启时不注册 `thunder_router`、不记 Thunder 账本。**没有上下文压缩、历史/工具结果改写、模型或供应商切换、数据上传，也没有自动硬停。**
- **统一 `ThunderRuntime` / 控制器**：所有 Thunder 动作经同一运行时；每个决策有 `decisionId`、`taskId`、`phase`（`preflight` / `execute` / `settle`）、`action`（`menu.load` / `menu.drop`、`lane.pick` / `lane.park` / `lane.create`、`stop.warn` / `stop.pause` / `stop.continue`、`budget.grant` / `budget.settle`、`task.outcome`、`schema.switch`（计划/预设真正应用后的结算行，缓存惩罚为估算）等）、`choice`、`reasonCodes`、`estimates`、`actual`、`source`、`applied`、`outcome`。`applied` 严格为 `true` 才表示真的写入了宿主状态，`outcome` 默认 `unknown`。账本按 `ledgerLimit`（默认 40）有界裁剪；`recordUsage` 以去重键（`actualKeys`，256 环）保证同一 usage 只结算一次，并只在那里累加实际花费。`estimates` 与 `actual` 分开；`avoidedSpendEstimateCny` 是 `estimates` 里的「预计避免」估计字段（运行时默认算出 0，离线脚本 H/J 的反事实估计如 J 的 0.0062 只单列在报告汇总），**永不计入 actual / saved / spent / totals**。schema token 按字符 / 3.5 估算（近似），缓存惩罚与额外一步成本按静态价表估算。`assistant/message` 缺可用 `usage` 且 `stopLoss` 开启时，按字符估算（输出 字符 / 3.5、输入取上次已知或当前上下文）以 cache-miss 静态价保守结算一次（`source:'character-estimate'`）；该估算不带 `usage`，不调用 `observeCacheUsage`、不作为 cacheGuard 证据，也不覆盖已测得的命中率基线。
- **引擎 A：能力菜单（`thunder_router`）**：仅 Thunder 开启时注册的薄目录工具（name / group / 一行 about / token 估算），不返回完整 schema；`menu` / `search` / `load` / `drop` / `handoff` / `status` 动作；搜索完全本地；`load` / `drop` 按精确名字，受 `maxLoadPerCall`（4）、`maxLoadedTools`（8）等上限约束；未知名字返回最近候选；`smart_budget` / `thunder_router` / `run_code` 始终可见；已装载名字在工具变化后裁剪失效项；目录文本脱敏（Bearer/Basic、常见 token、用户路径等）并截断。策略收益按**净**隐藏 schema 计算：始终可见工具（如 PTC 的 `run_code`、`neverHide`）的 schema 不计为节省，还要扣掉 `thunder_router` 自身的 schema（约 180 tokens）与两步目录/装载往返的保守输出估算（320 tokens × `outputPerM`）。工具不足（`minTools: 6`）、PTC-only、无正节省或额外一步成本高于节省时回退按组路由（含明确 `reasonCodes`）；手动 `/smartbudget minimal|standard|full|auto|off` 离开菜单；`tools/pre-execute` 对被菜单隐藏的工具返回 deny 并提示调用 `smart_budget` 的 `load` 精确装载。
- **引擎 B：缓存车道（仅 advisor）**：`lanes.mode='advisor'`、`live=false`，无公开分支/停放 API，不实际切换会话或改缓存前缀；`handoff` 生成本地确定性、有界的交接胶囊（`modelUsed:false`，`source:'local-deterministic'`），`lane.create` 记 `applied:false`；`simulateLaneRouting` 只用于离线基准 I。修正前缀归属后的离线 I 结果是：lane 0.248372（命中率 49.4897%）只胜过原地 dynamic 0.4296（0%），仍贵于 safe 0.143211（92.5510%）；`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`regression:true`、`laneBenefitVsSafeCny:-0.105161`——不能宣称车道最省或比 safe 便宜，也不代表线上收益。
- **引擎 C：边际收益止损（仅 advisory）**：被动只读 `assistant/message`、`tool/call`、`tool/result` 事件；相同参数签名重复、相同错误、无新证据/进展的警告阈值默认 2、暂停请求阈值默认 3；budget 达到 80% 警告、100% 请求暂停。因没有公开硬暂停 API，`stop.pause` 为 `applied:false`（原因含 `advisory-only`、`no-hard-pause-api`），**不会实际阻断下一次工具/模型调用**；任务预算同样只是提示。用户用 `continue-once`（一步宽限并清零计数）、`continue` / `replan`（清零计数，可追加预算）、`stop`（保留会话与历史）、`budget <CNY>` 接管；`outcome succeeded|failed|unknown` 只能显式写入，绝不因没有报错自动判成功；新任务重置任务级状态但保留累计账本。
- **旧判定不成为第二套付费策略**：Thunder 开启期间，旧 hint judge 在 Thunder 菜单激活时以 `thunder-menu` 跳过，其余旧 hint / effort 判定（含 `group-fallback`）由统一 gate 以 `thunder-mode` 拒绝；客户端跳过标签新增「Thunder 已接管决策，不调用旧小模型判定」。因此 Thunder 对这些判定是确定性的，任何旧 judge 都不会在 Thunder 运行时被调用；`recordThunderJudgeCost` 仍为未来/旧 judge 的结算保留，但正常 Thunder 运行时真实 judge 调用保持 0。基准 J 的 `judge` 字段（1 次、0.00307 CNY）只是离线对账脚本建模的模拟用量，不代表运行时 Thunder 真的发起了 judge 调用。
- **缓存回归守卫（`cacheGuard`，默认开启，advisory 锁存）**：在会改前缀的菜单变化（激活/自动回退、被接受的 `load` / `drop`、注册表刷新剪掉失效装载）后布防，取最近一次真实主模型 usage 的命中率 / 上下文 token 作为基线；下一次主模型 usage 结算时若基线命中率 ≥ `minBaselineHitRate`（0.5）、基线上下文 ≥ `minContextTokens`（1024）且新命中率低于 `baseline × (1 − dropRatio)`（`dropRatio` 0.5），则锁存 `cacheRegression`（`tripped` / `locked`、`reason:'cache-hit-drop'`）并记一条 `applied:false` 的 `lane.park` / `cacheRegression` 决策（`estimates.cachePenaltyCny` 为估算，`source:'provider-usage'`）。锁存后不再自动改变前缀：菜单未激活则不再自动激活，已激活则保持当前装载；后续 `load` / `drop` / `handoff` 返回 `applied:false, reason:'cacheRegression'`；不回退 schema、不暂停主模型、不阻断调用，也不会自动过期（会话级锁存，新任务不清除）。无 usage、无基线或 cold 上下文时不触发。配置：`cacheGuard {enabled:true,dropRatio:0.5,minBaselineHitRate:0.5,minContextTokens:1024}`。
- **命令**：`/smartbudget thunder status|on|off`、`budget <CNY>`、`continue-once [amount]`、`continue [amount]`、`replan [amount]`、`stop`、`outcome succeeded|failed|unknown`、`engine menu|lanes|stopLoss on|off`；旧 `/smartbudget stats|minimal|standard|full|auto|off` 全部保留。`thunder` 配置默认值：`enabled:false`、三引擎 `true`、`taskBudgetCny:0.5`、`ledgerLimit:40`、`menu {minTools:6,maxLoadedTools:8,maxLoadPerCall:4,searchLimit:8,catalogMaxChars:1200}`、`lanes {maxLanes:3,ttlTurns:12,maxCapsuleChars:600}`、`cacheGuard {enabled:true,dropRatio:0.5,minBaselineHitRate:0.5,minContextTokens:1024}`、`stopLoss {repeatedSignatureWarn:2,repeatedSignaturePause:3,sameErrorWarn:2,sameErrorPause:3,noProgressWarn:2,noProgressPause:3,budgetWarnRatio:0.8,budgetPauseRatio:1}`。注意 `budget` / `continue` 等是 `thunder` 的子命令，不是顶层 `/smartbudget` 命令。
- **HTTP 增量字段**：`GET /smart-budget/auto` 新增 `thunder`（策略快照，含当前会话视图）与 `thunderPolicy`（不含会话的副本）；既有 `session` 快照新增 `session.thunder`，v0.14 字段全部保留。`POST /smart-budget/auto` 新增 `{thunder:'on'|'off'|'status'}`、`{thunderEngine:{engine,enabled}}`、`{sessionId,thunder:{action:'budget'|'continue-once'|'continue'|'replan'|'stop'|'outcome',amount?,outcome?}}`，旧 body 不变。
- **界面（后续大白话简化）**：右下角入口改为「省钱小账本」，仍每 2 秒轮询、点开立即刷新、点外面或 Esc 关闭。主面板只保留两张基础卡（少读 token / 每轮折算约省、合计净省 = 少读省下 − 小帮手花费）、「它现在怎么帮你省」三行（自动换挡与工具包、哪些工具说明没给模型看、动脑程度及由谁决定）、一行「上一次小帮手的建议（已用上 / 只是建议）」和底部雷霆实验开关；引擎开关、追加任务预算、继续/重新规划/停止收进默认折叠的「高级设置」。调用拆分、思考原文、单价、熔断、跳过统计、预算账本与完整 Thunder 账本不再堆在主面板，保留在命令/API；旧版服务端缺少 Thunder 字段时按未开启显示。
- **文档**：README、CHANGELOG、`locale/en.json`、`locale/zh.json`、`market/entry.yml` 的 description、`market/README.md`、`market/promo.md` 同步为 v1.0.0-thunder.1 / Thunder 实验性 opt-in 口径；README 新增 Thunder 章节（架构、三引擎、命令/配置表、HTTP/UI 增量、限制），并将基准快照更新为包含 A–J 的新报告（G 能力菜单策略估算、H 无进展止损离线回放、I 缓存车道离线模拟、J 菜单 + 车道规划 + 止损 + judge 的混合对账；全部为离线模拟/回放/对账，不代表真实账单、真实车道切换或硬停；I 按修正后的前缀归属重算：dynamic 0.4296（0%）/ safe 0.143211（92.5510%）/ lane 0.248372（49.4897%），`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`regression:true`——lane 只胜过原地 dynamic，仍贵于 safe，不能宣称车道最省）。`market/entry.yml` 的 tarball 仍指向 v0.10.0。新增 [`docs/THUNDER_API_AUDIT.md`](docs/THUNDER_API_AUDIT.md) 记录宿主 API 审计与缺口。
- **白话教程（2026-12-27 补充）**：新增 [`GUIDE.md`](GUIDE.md)——面向第一次用的人，用“操作手册/提前备好的底料/副驾驶”等比喻解释 token、缓存、小帮手、雷霆三引擎、五毛任务提醒线与五分小帮手硬上限的区别，以及面板每个数字、自动推理/聊天模式、`/smartbudget` 与 thunder 命令表、常见问题和可复制给朋友的短简介。README 顶部、`market/promo.md` 开头、`market/entry.yml` 与 `locale/*.json` 卡片描述改为“省钱小管家”白话简介；`GUIDE.md` 已加入发布文件清单。技术细节与原始基准保留。
- **测试与基准（当时口径）**：新增离线回归覆盖 Thunder 运行时（菜单装载/裁剪/策略回退、本地搜索与脱敏、胶囊确定性、usage 去重结算、预算/警告/暂停 advisory、continue-once / continue / replan / stop / outcome、跨任务重置）、HTTP 增量接口与命令；benchmark 增加 G–J 场景并重新生成 `test/benchmark-report.json`（实际结果以报告为准）。当时 `node --test test/*.test.mjs` **43 项全过**（`thunder.test.mjs` 28、`benchmark.test.mjs` 7，其余 8 个原有测试文件各 1 项），`test/benchmark-report.json` 含 10 个场景（A–J，`meta.version: 6`）。当时只在离线测试与假 host 中验证，未做真实 DSH 宿主端到端验证。
- **升级注意**：默认行为与 v0.14.0 相同，Thunder 默认关闭，不改变现有配置/工具/判定策略；仅增加 `thunder` 配置键、`session.thunder`、`GET`/`POST` 增量字段、面板紧凑区与 `docs/` 文档。未发布，无升级包可安装；发布前不要使用带版本号的 Release 下载链接。

## v0.14.0 — 2026-12-27

> **尚未发布**：`package.json` 的 version 已升到 0.14.0（保持 `private: true`，不发布 npm），但本版没有上传 GitHub Release（当时最新 Release 为 v0.10.0；其后最新 Release 为 v1.0.0-thunder.1，现为仅面向 DSH 0.4 的 v1.1.0），v0.11.0 / v0.12.0 / v0.13.0 / v0.14.0 都没有 Release 产物。[`market/entry.yml`](market/entry.yml) 的 tarball 当时指向 v1.0.0-thunder.1（该历史版本当时指向 v0.10.0；现指向 v1.1.0）。本版只在离线测试与离线假 host 模拟中验证，**未做真实 DSH 宿主的端到端验证**。

- **右下角「判定」浮层改成一眼能看懂的实时视图**：
  - 点开即重新请求 `GET /smart-budget/auto`；组件本身每 2 秒自动刷新，所以面板开着时也会持续更新，不再只沿用打开前的旧状态。点外面或 Esc 关闭。
  - 顶部「省了什么」卡：当前隐藏的 schema token、每步按 cache-hit 下界估算的节省、净收益（盈/亏）、累计少带 tokens、小模型真实调用次数与费用；没有隐藏或没有调用时给出明确状态。
  - 新增「机制现在做了什么」：当前路由（自动/固定/关闭）、档位与预设、推理等级及来源（小模型判定/规则判定/手动锁定/默认值）、工具表是否锁定、已走步数与累计少带 tokens、轮次/本轮判定次数/是否正在判定，以及隐藏/保留的工具组（搜索/办公/动效/桌面/团队/日常）。
  - 最近一次小模型判定（还没发出的草稿）继续显示 mode/effort/groups，并给每项标注「已应用」/「未应用（仅记录）」；后端 `hintDecisions` 新增 `effortApplied`，让 effort 的写入结果可核查。模型思考原文、真实调用拆分、最坏预留预算、熔断与最近跳过仍保留在下方可展开明细。
  - 判定浮层的 `aria-label` 为「判定与省钱明细」；chip 的 tooltip/无障碍文案也指向省钱明细。
- **后端新增只读会话视图**：`GET /smart-budget/auto` 增加顶层 `session` 快照（由 `sessionView()` 生成）：`mode`, `tier`, `cacheLocked`, `cacheLockReason`, `groupKeys`, `visibleGroups`, `hiddenGroups`, `hiddenTokens`, `savedTokens`, `steps`, `effort`, `effortSource`, `forcedEffort`, `turnSeq`, `judgeCallsThisTurn`, `judgeInFlight`, `preset`（`{ id, why, applied }`）。`effortSource` 标识 `judge`/`rule`/`forced`/`default`；`hiddenGroups`/`visibleGroups` 按当前 `groupKeys` 过滤，尚未有可见组时返回 `null`。该快照只读，不改变预算/缓存/计费逻辑；`hiddenTokens` 是当前隐藏的 schema token，`savedTokens` 是累计值，金额仍是插件静态估算。
- **判定条目的可核查性**：`hintDecisions` 每条带 `effortApplied`；客户端据 `applied` / `effortApplied` 分别标注模式、工具组或推理等级有没有真的写入。
- **版本与文档**：版本升至 0.14.0；README 的浮层说明与基准 meta（`index.js` 192042 bytes、sha256 `275f688742a0aa8816b9733875acdc407fec4d805a0efef99b5b5a7cf140ae87`、`pluginVersion: 0.14.0`）同步；`locale/en.json`、`locale/zh.json`、`market/entry.yml`、`market/promo.md`、`market/README.md` 更新版本口径并补充判定浮层说明。
- **测试与基准**：`test/accounting-contract.test.mjs` 新增 I 组回归：从 hint/effort judge 的真实事件断言 `GET session` 的隐藏/可见组、隐藏 token 与静态节省、effort 来源、最近提示的 `effortApplied`、`cacheLocked` 只读快照；原有用例全部通过。全量 `node --test test/*.test.mjs` 通过；重跑离线 benchmark 后 `test/benchmark-report.json` 与本版一致（`meta.version: 5`、6 场景 A–F，全部 `reservationOverruns=0`）。
- **升级注意**：仅新增 UI 与只读 API 字段；判定/预算/熔断策略及默认配置未变。组件原本就每 2 秒发起一次本地 `GET /smart-budget/auto`（不调用模型；只访问本机插件服务），本版在点开面板时额外立即请求一次。

## v0.13.0 — 2026-12-26

> **尚未发布**：`package.json` 的 version 已升到 0.13.0（保持 `private: true`，不发布 npm），但本版没有上传 GitHub Release（当时最新 Release 为 v0.10.0；其后最新 Release 为 v1.0.0-thunder.1，现为仅面向 DSH 0.4 的 v1.1.0），v0.11.0 / v0.12.0 / v0.13.0 都没有 Release 产物。[`market/entry.yml`](market/entry.yml) 的 tarball 当时指向 v1.0.0-thunder.1（该历史版本当时指向 v0.10.0；现指向 v1.1.0）。本版只在离线测试与离线假 host 模拟中验证，**未做真实 DSH 宿主的端到端验证**。

- **修复 judgeInFlight 泄漏与 hint 异常处理**：
  - `presetFromHint` 用 `try/catch/finally` 包住真实 hint 调用；`judgeHint` 抛出的异常被捕获，`state.presetJudgeError` 记录 `hint judge failed: ...`，HTTP 返回 200 与 `skipped: 'no-model'`、`error`（不再变成 500）。`finally` 仅在 token 匹配时清除 `state.judgeInFlight` 并释放仍持有的预留；成功、解析失败、超时、异常、stale 都会清理，之后同一会话可再次发起 hint。
  - 新请求与已有 hint 重叠时预检返回 `reason: 'judge-in-flight'`，`skipped` 同为 `'judge-in-flight'`（不是 `throttled`）。`throttled` 只用于 `maxJudgePerSession` / `maxJudgePerTurn`。
  - POST `/smart-budget/auto` 的跳过响应体只有 `{ skipped, reason }`；结构化 `detail`（如 `worstCaseCost` / `committed` / `maxJudgeCostPerSession`）在随后 `GET /smart-budget/auto` 的 `judge.skips[]` / `judge.lastSkip.detail` 中。
- **`reasoning.maxJudgeCostPerSession` 成为派发前最坏成本预留硬上限**（默认 `0.05`，币种随 `reasoning.judgePricing.currency`，默认 `CNY`；`0` 表示拒绝全部真实 judge 调用，不是不限）：
  - 每次真实调用派发前估算最坏成本：hint 输出上界固定 `maxTokens: 1024`，effort 输出上界为 `reasoning.maxJudgeTokens`（默认 8）；输入上界为 prompt UTF-8 字节数 + 256 开销 tokens；输入单价取 judge 价表 `cacheHitPerM` / `cacheMissPerM` / `cacheWritePerM` 三者最大值；`worstCaseCost = (inputBound × inputRate + maxOutputTokens × outputPerM) / 1e6`。
  - 派发前原子预留（`state.judgeReservations`、`judgeReservedCost`、`judgeReservedPeak`）：`committed = spent + reserved`；若 `cap === 0`、`committed >= cap` 或 `committed + worstCaseCost > cap + 1e-12`，则不调用 `llm.stream`，记 `reason: 'maxJudgeCostPerSession'`。并发 hint/effort、同轮多次调用共享同一预算，不会重复花同一笔额度。
  - 结束后幂等释放预留，按实际 usage（优先真实 usage）计入 `judgeCost`。若实际 usage 成本超过该次预留上界（provider 超出 `maxTokens` 或输入字节推导上界），记 `reservationOverrun` 并立刻熔断 `reason: 'judge-reservation-overrun'`，此后本会话不再发新 judge。因此口径是「按最坏成本预留；预算不足不会开始调用；实际记账优先用真实 usage；超出预留上界会熔断」——依赖 provider 遵守 `maxTokens`/usage，不是绝对不可能超支的承诺。该上限只覆盖 judge 费用，不是主模型费用上限。
  - `GET /smart-budget/auto` 的 `judge` 新增 `budget`：`{ currency, maxCost, spent, reserved, committed, available, activeReservations, peakReserved, reservationOverruns, reservationOverrunCost }`，以及 `reservedCost` / `reservedPeak` 别名。`/smartbudget stats` 与输入框「判定」面板新增最坏预留预算行（spent + reserved / max、committed、available、peak、active、overruns）。
- **比例熔断增加观察窗 `reasoning.judgeBreakerMinCalls`（默认 3，非负整数）**：只有 `judgeCalls >= judgeBreakerMinCalls`、`steps > 0` 且 `schemaSavings > 0` 时，才在 `judgeCost > schemaSavings × judgeCostRatioLimit` 时锁存 `judge-cost-ratio-exceeded`。零 schema 节省（例如首个 effort-only 调用、首轮尚未隐藏 schema）不再立刻锁存；`0` 允许从第 1 次真实调用起评估。硬预算 `maxJudgeCostPerSession` 从第一通就生效，是主要安全网。熔断锁存后本会话不再发真实 judge（`circuit-breaker`）；没有运行时清除入口，只能开新会话或重载插件。`GET judgePolicy` 与 `judge` 摘要同步暴露 `judgeBreakerMinCalls`。
- **effort 晚到判定守卫（策略 epoch）**：`effortJudgePolicySnapshot` 在 await 前捕获策略快照（`autoPolicyEpoch`、`state.judgePolicyEpoch`、`autoReasoning`、`chatBranch`、`mode`、`cachePolicy`、`lockedJudge`、`effortPermitted`、`forcedEffort`、`judge`/`judgeModel`/`maxJudgeTokens`、`judgePricing`）；`askJudge` 在模型解析后、预留前若快照已变化就直接放弃（不花钱），`refineWithJudge` 在 await 后再比较一次，晚到的 verdict 不写 effort。`setAutoReasoning` 每次调用 `autoPolicyEpoch++`；`setAllowChat` 分支变化 `autoPolicyEpoch++`；`runCommand` 的 off/auto 变更 bump `state.judgePolicyEpoch`。覆盖 auto off→on、`/smartbudget off`→auto、safe 锁定/策略变化等情形。
- **`safe` + `lockedJudge: 'rules'`（默认）下 effort 兜底从首轮起不再发起小模型**：首轮结束即将锁定且 `rules` 禁止之后判定，避免付费后必被丢弃；`lockedJudge: 'auto'` 才允许 safe 下 effort-only 的晚到路径（仍受 gate、预算与熔断约束）。首轮前（未锁定）的 hint 仍可运行。
- **文档与版本**：版本升至 0.13.0；README、CHANGELOG、`locale/*.json`、`market/entry.yml` description、`market/promo.md`、`market/README.md` 同步 v0.13.0 口径（最坏成本预留硬预算、观察窗、release 未发布说明、真实宿主未验证限制）。删除「首次超比值立即熔断」「最后一次允许的调用可能略超」「soft/调用前检查」等旧说法。
- **测试与基准**：新增/更新离线回归用例覆盖 in-flight 泄漏与异常路径、并发预留与超预留熔断、比例熔断观察窗、epoch 晚到丢弃、safe+rules 首轮不发起 effort judge 等（以 `node --test test/*.test.mjs` 为准）。`node --test test/benchmark.test.mjs` 6 tests / 6 pass / 0 fail；bench-v3 最终报告为 `test/benchmark-report.json`（`meta.version: 5`、6 个场景 A–F、插件 0.13.0、全部 `reservationOverruns = 0`），README 的「基准快照：v0.13.0（当前报告）」已写入同源数字（默认配置用于 A/B/C 等；D 为演示高输入价下 worst-case 准入把 `maxJudgeCostPerSession` 覆盖为 0.25 并覆盖 judge 价表，E 覆盖为 0.001 以展示首通预拒绝，F 覆盖 `lockedJudge: 'auto'`；B/F `dynamic` 在第 3 次真实调用后比例熔断；B `dynamic` `schemaSavings=0.0215892`、judge-only `netBenefit=+0.0162402` 但相对 full 仍净亏；D `safe`/`dynamic` 零 schema 节省仍净亏（`dynamic` 另有 2 次 hint 被预算拒绝，`safe` 仅 `safe-locked`）；E 的正净收益来自规则隐藏 schema 而非 judge）。旧的 12 行表保留为 v0.12.0 历史对照，不代表 v0.13.0。基准仍是离线假 host / 合成 trace 模拟，不是真实账单，未做真实宿主端到端。
- **升级注意**：新增配置 `reasoning.judgeBreakerMinCalls`（默认 3）；`judgePolicy` / `judge` 摘要新增字段；默认 `safe + lockedJudge: 'rules'` 下 effort 兜底小模型调用消失（此前首轮或未锁定阶段可能发生），属于预期行为变化。未发布，无升级包可安装。

## v0.12.0 — 2026-12-26

> **未发布**：仅本地打包过 `dsh-smart-budget-0.12.0.tgz`，没有上传 GitHub Release；`package.json` 保持 `private: true`，不发布 npm。

- **修复 hint 缓存拿错“上一条消息”的问题**：
  - `hintPreviousText` 改用 `state.currentTurnText`（最近一条已提交/观察到的用户消息），不再使用 `state.lastEffortText`——后者在 hint 提前应用 effort 时会被改成当前草稿，导致相同草稿的 previous 丢失。`buildHintPrompt` 的 previous 与 cache scope 现在共用同一个 helper。
  - scope 新增 `previous:...`，prompt 版本升到 `smart-budget-hint-v4`；同一文本在上一条已提交消息不同的情况下不再复用旧判定。
  - 异步 judge 返回后重新计算完整 scope：等待期间预设、可见组、模式、开关、强制档位或 previous 等任何一项变化，就返回 `skipped: 'stale'`，不应用也不写缓存；已经真实发生的费用照常记账。
- **effort judge 竞态与预算预留**：
  - `askJudge` 先解析小模型再通过 gate；无可用模型时记录 `no-model` 跳过，不再提前占用每轮名额、cooldown 或会话调用预算。通过 gate 的调用仍在 await 前预留名额。
  - `refineWithJudge` 在 await 后额外检查 `state.mode === 'off'`，晚到的 effort 判定不会在 `/smartbudget off` 之后写入 effort。
  - `presetFromHint` 对 `state.mode === 'off'` 统一返回并记录 `skipped: 'mode-off'`（此前返回 `off` 且不记 skip）。
- **测试**：新增 previous-scope 的缓存 miss/恢复、in-flight scope 变更 stale、无模型不占名额、模式 off 后晚到 effort 不写入等回归用例；调整 judge-budget 旧用例的输入，显式保持同一 previous。13/13 个测试文件通过（`node --test test/*.test.mjs`）。重跑离线 benchmark 后 `test/benchmark-report.json` 与本版一致（`meta.version: 4`、4 个场景）。
- **文档与版本**：版本升至 0.12.0；README、locale、market 文案同步。更正 v0.11.0 文档中 scope 的“上一条消息的 effort 文本”说法，并明确 `maxJudgeCostPerSession` 是**调用前检查**的累计成本上限，最后一次允许的调用可能略超，并非严格硬上限。
- **升级注意**：prompt 版本与 scope 改变会让旧版本留下的 hint 缓存失效，首次启用本版后的判断会重新请求一次。其他配置默认值与对外 API 形状不变。

## v0.11.0 — 2026-12-26

> **未发布**：仅本地打包过 `dsh-smart-budget-0.11.0.tgz`，没有上传 GitHub Release；`package.json` 保持 `private: true`，不发布 npm。

- **P0-1 修复 usage 计费与上下文估算**：
  - judge 记账改用宿主互斥桶：`inputTokens` 只表示缓存未命中输入，`cacheReadTokens` / `cacheWriteTokens` 单列，`totalInputTokens = miss + read + write`；修复旧版把 `inputTokens` 当总量、再从里面减缓存读/写（并把 cache write 按 miss 价重复计）的问题。旧 `promptTokens` / `prompt_tokens` 形状仍兼容：`miss = max(0, prompt − read − write)`。
  - 费用公式：`judgeCost = (miss × cacheMissPerM + cacheRead × cacheHitPerM + cacheWrite × cacheWritePerM + output × outputPerM) / 1e6`；主 `pricing` 新增 `cacheWritePerM`（默认 `2`，未配置时回退 `cacheMissPerM`）。`judgeCost()` 输出规范桶；缺失 usage 时才按字符数 / 3.5 估算（计入未命中输入与输出）。仍是按静态价表做的估算，不是 provider 账单，也没有接入峰谷/时段折扣。
  - `estimateContextTokens` 与回本门槛的 `contextTokens` 改用真实 `usage.totalInputTokens`（`miss + cacheRead + cacheWrite`），不再从 `inputTokens` 里减缓存、也不重复加 schema；上下文估算优先读取宿主会话日志（`agent.session.readEvents()`）中上一条 `assistant/message` 的真实 usage，取不到才退回字符估算。
- **P0-2 safe 锁定后默认不再调用小模型，并收敛为单一 judge gate**：
  - 新增 `reasoning.lockedJudge`（默认 `'rules'`）：首次真实 turn 后 `cacheLocked` 为真时，hint 直接记录 `safe-locked` 跳过；effort 只用本地规则 + `toolFloor`，默认不产生任何 judge 模型请求。只有显式设 `lockedJudge: 'auto'` 才 opt-in 锁后的 effort-only judge（hint 仍跳过；`mode` / `groups` 在锁后永不自动应用；仍过 gate 与成本检查）。
  - hint 与 effort 共用一个 gate 与计数：`judgeCallsThisTurn` / `judgeCalls` 均对真实调用合计；新增 `judgeCooldownMs`（默认 `4000`，`0` 关闭）、`maxJudgeCostPerSession`（默认 `0.05`，`0` 等价零预算）、`judgeCostRatioLimit`（默认 `0.5`）。保留 `reasoning.judge`（`'auto'` / `'rules'` / `'off'`）、`maxJudgePerTurn`（默认 `1`；当前 gate 中 `0` 表示不设每轮上限，不是关闭判定）、`maxJudgePerSession`（默认 `40`）、`judgeCacheSize`、`judgeLogLimit`、`maxJudgeTokens`、`judgeModel`。
  - 在途/被取代调用不再回滚预算：同一轮已达上限时新草稿被 `maxJudgePerTurn` 挡下；仍有额度但已有 hint 在途返回 `judge-in-flight`；被取代的旧回复按序号丢弃（`skipped: 'stale'`），但它对应的真实调用已经发生，仍占用名额、仍计入 token 与费用，不退款；缓存命中免费、不占预算。
  - 跳过原因规范化并记录在 `skips` / `skipCounts` / `lastSkip`：`mode-off`、`auto-off`、`chat-branch`、`judge-off`、`forced-effort`、`safe-locked`、`maxJudgePerSession`、`maxJudgePerTurn`、`judge-in-flight`、`cooldown`、`maxJudgeCostPerSession`、`circuit-breaker`、`no-model`。
  - `reasoning.judge: 'off'` 现在关闭全部小模型判定（hint 与 effort 都跳过，`judge-off`）；`'rules'` 只让 effort 使用本地规则（未锁定/首轮前的 hint 仍可用）；`'auto'` 才允许 effort 兜底小模型。
- **P1 hint 缓存 scope 修正**：缓存键改为「scope + 归一化文本 + 模型」，scope 含会话 id、当前预设、可见工具组、`cachePolicy`、锁定状态、自动推理/聊天分支标记、手动强制 effort、上一条已提交用户消息（v0.12.0 才真正纳入）、judge 模型与配置、judge 价格表、prompt 版本；**不跨会话复用**。自动推理开关或预设切换会清空缓存并 bump epoch；旧 scope 的在途回答即便返回也丢弃（`skipped: 'stale'`）。缓存命中仍只增加 `judgeCacheHits` 并记零 token 的 `cached: true` 日志。
- **P1 judge 独立定价、成本可观测性与熔断**：
  - 新增 `reasoning.judgePricing` 局部覆盖主价表：未填字段继承主 `pricing`；`currency` 继承主表；`cacheWritePerM` 缺省先取 judge 自己的 `cacheMissPerM`，否则回退主表 `cacheWritePerM`。
  - 每 pre-step 累加 `schemaSavings`（状态字段 `schemaSavingsCny`）：隐藏 schema 估算 token × 主模型 `cacheHitPerM`，是保守下界而非供应商账单；`netBenefit = schemaSavings − judgeCost`，`profitable = netBenefit > 0 && schemaSavings > 0`。
  - 熔断：至少 1 次真实调用且至少经过 1 个 pre-step 后，若 `judgeCost > schemaSavings × judgeCostRatioLimit` 则锁存 `{tripped: true, reason: 'judge-cost-ratio-exceeded', judgeCost, schemaSavings, ratioLimit, allowedSpend}`；本会话后续真实调用跳过 `circuit-breaker`；`maxJudgeCostPerSession` 是调用前检查的累计成本上限（最后一次允许的调用可能略超，并非严格硬上限）。
  - `GET /smart-budget/auto` 的 `judge`（`judgeSummary`）返回规范桶：`inputTokens`（未命中桶）、`missInputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`outputTokens`、`totalInputTokens`、`totalTokens`、`cost`（并保留 `judgeCost` 同值别名）、`currency`、`pricing`、`mainPricing`、`priceSource: 'configured-static'`、`schemaSavedTokens`、`schemaSavings`、`netBenefit`、`profitable`、`accountingBasis`、`circuitBreaker`、`skips`、`skipCounts`、`lastSkip`、`lastDispatchAt`、`lockedJudge`、`maxJudgeCostPerSession`、`judgeCostRatioLimit`、`judgeCooldownMs`、`cacheHits` 等；顶层新增 `judgePricing`，`judgePolicy` 新增 `lockedJudge`、`maxJudgeCostPerSession`、`judgeCostRatioLimit`、`judgeCooldownMs`。
  - `/smartbudget stats`：judge 计费行改为规范桶与 judge 价表/来源，新增 schema 节省（cache-hit 下界）、净收益、熔断/最近跳过/跳过计数，移除旧「小模型判定开销 judge cost ~chars tokens」误导行。输入框判定面板新增「小模型计费与本会话账本」（累计隐藏 tokens / 保守节省、小模型花费、净收益盈亏、熔断、最近跳过），chip 在熔断或净亏（`calls > 0 && netBenefit < 0`）时追加「熔断」/「亏损」标记。
- **测试、基准与文档**：更新/新增计费、门控、缓存回归测试（互斥桶、legacy prompt 形状、cacheWrite 价、judgePricing 继承、共享计数与跳过原因、成本上限、比率熔断、冷却、in-flight 不退款、缓存 scope/epoch/stale、GET/stats 字段）；重写离线 benchmark，报告更新为 `meta.version: 4`、4 个场景（A 轻任务开场·话题多变 24 轮；B 重工具开场·长期轻任务 18 轮；C 重复同一提问·锁定后不付费 + 本地 hint 缓存 8 轮；D 全量工具·昂贵 judge → 熔断器 8 轮），覆盖默认 safe 锁定后零 judge 调用、本地 hint 缓存命中与 judge 成本触发熔断（`test/benchmark-report.json`，假 host 模拟，非真实 provider 账单）。冻结报告下默认 safe 的模拟总费用相对 full 在 A/C 更低（低 48.636% / 62.457%），在 B/D 更高（高 0.703% / 9.950%），dynamic 在 A 因重写罚金比 full 高 103.328%；README「当前报告快照」与 `market/promo.md` 如实列出这些数字与「模拟估算、非真实账单、不保证普适省钱」限定。README、`locale/*.json`、`market/entry.yml`、`market/promo.md`、`market/README.md` 同步 v0.11.0 口径，删除无法核实的旧数字与「每轮都调用 judge」等旧说法。
- **升级注意（行为与可观测语义变化）**：
  - 旧配置未写的 `reasoning` 字段会按新默认补齐；`lockedJudge` 默认 `'rules'`，即 safe 锁定后 hint/effort 默认都不再调用小模型（v0.10.0 锁定后 hint 仍运行并计费）。若你确实需要锁后仍用 effort-only judge，必须显式设置 `reasoning.lockedJudge: 'auto'`。
  - `reasoning.judge: 'off'` 关闭全部小模型判定（含 hint）；`maxJudgePerTurn: 0` 表示不设每轮上限，要关闭判定请用 `reasoning.judge: 'off'`。
  - `judgeSummary.inputTokens` 现在只是未命中桶，总输入看 `totalInputTokens`；`cost` 仍为费用字段（另提供 `judgeCost` 别名）；`schemaSavings` / `netBenefit` / `profitable` / `circuitBreaker` / `skips` 为新增。基准报告数字与 v0.10.0 的旧计费口径不可直接比较（旧的每轮 judge 成本、重复扣缓存口径已废弃）。

## v0.10.0 — 2026-12-26

> 发布物：GitHub Release v0.10.0 的 `dsh-smart-budget-0.10.0.tgz`；`package.json` 保持 `private: true`，不发布 npm。

- **新增缓存优先策略 `cachePolicy`，默认 `'safe'`**：
  - 首次真实 turn 的 hint 决定首轮工具组、会话预设与推理等级，发送前生效；没有 hint 时工具组与推理等级由本地规则兜底，会话预设保持当前值；首轮不做回本检查。
  - 首轮之后锁定工具 schema 与会话预设，不再按话题自动切换；hint judge 仍运行并计费，effort 仍随新消息调整，但 `mode` / `groups` 建议只记录不应用（`decision.appliedMode: false`、`appliedGroups: false`）。
  - 只有显式操作（`smart_budget` 工具、`/smartbudget`、聊天模式开关）、新会话或显式 `cachePolicy: 'dynamic'` 才会重评；进行中的 turn 内的显式切换进入 `pendingManual`，延后到下一个人类 turn 开始前应用（`deferredSwitches` 计数），同一 turn 内不切表。
  - `cachePolicy: 'dynamic'` 保留旧的逐轮自动切换路径，供 A/B 对照。
- **切换回本门槛**：新增 `paybackTurns`（默认 `8`）、`pricing`（默认 CNY/1M：cache hit `0.2` / cache miss `2` / output `3`）；`minSavingsTokens` 默认改为 `'auto'`（只按回本模型；正数为额外数值下限；`0` 关闭门槛与回本检查）。safe 下收窄需满足 `savedTokens > 0` 且净收益 `> 0`：`costOfSwitch = (nonSchema + newSchema) × (miss − hit) / 1e6`，`savings = paybackTurns × savedTokens × hit / 1e6`。被拦下时保留旧表，不退化成全量或更小表；放宽、换预设与聊天模式不受门槛限制。
- **hint judge 节流、去重与计费**：新增 `reasoning.maxJudgePerTurn`（默认 `1`，`0` 关闭 hint judge）、`judgeCacheSize`（默认 `32`，归一化文本 + 模型的 LRU 去重）、`judgeLogLimit`（默认 `20`）；`maxJudgePerSession`（默认 `40`）保留，且为 hint judge 与本地规则触发的 effort judge 共享的会话级预算（同一个 `judgeCalls` 计数，缓存命中不占预算）：到上限后 hint 返回 `skipped: 'throttled'`（`reason: 'maxJudgePerSession'`），effort judge 静默放弃。每次真实的 hint / effort judge 调用都从 usage 取 token 并折算费用入账（无 usage 时才估算），失败尝试也计数；`judgeCacheHits` 单独统计。
- **净省钱口径含 judge 费用**：基准报告 `vsFull.netSavingsCny` = full 总费用 − 策略总费用（主请求含缓存重写罚金 + judge 费用）。
- **可观测性**：`/smartbudget stats` 增加 judge 计费与缓存策略行（调用次数、输入/输出/缓存读 token、费用、`pricing`、`cachePolicy`、门槛与锁定状态）；`GET /smart-budget/auto` 增加 `judge` 汇总与 `cachePolicy` / `pricing` / `paybackTurns` / `minSavingsTokens` 字段；`/smart-budget/auto` 的 `decision` 增加 `appliedMode` / `appliedGroups`；`switches.count` 统计所有实际生效的计划/预设变更（含首轮首次建立计划），被回本门槛拦下/延后的另记 `blocked` / `deferred`；`log` 默认 `false` 时判题失败只写入状态与 judge 日志（`decision.error` / `judge.log` 可见）。
- **新增离线基准 `test/benchmark.mjs` / `test/benchmark.test.mjs`（报告 `test/benchmark-report.json`，`meta.version: 3`、`scenarios[]` 多场景）**：两个脚本化长会话——场景 A「轻任务开场 · 话题多变」24 轮、场景 B「重工具开场 · 长期轻任务」18 轮，各做 `full` / `safe` / `dynamic` 三策略对照，假 host 与假 `llm.stream` 驱动真实插件路径，确定性、无网络；计费含缓存重写罚金与 judge 费用。结果：A 中 safe 省 72.384% schema、扣 judge 后总费用比 full 低 38.217%（净省 ¥0.148669）；**B 中 safe 首轮锁全量 schema（省 0）却仍付 18 次 judge，总费用比 full 高 12.151%（净亏 ¥0.031604）**；dynamic 两场景都因缓存重写净亏（比 full 高 166.823% / 21.347%）。这说明「长会话可能净亏」，safe 省钱依赖首轮工具集够用与会话时长。数字与阅读方式见 README「基准：可复现的离线对照」。
- **文档与宣传口径纠正**：删除「工具表只增不减」等错误描述；README 重写默认安全策略、回本门槛、judge 节流/计费、配置项与默认值、基准命令与报告阅读方式、安装方式（明确 `private: true`，只通过 GitHub Release tarball / 本机插件管理器安装，不发布 npm）。旧「实测省 58% / 约 90% 费用」降级为**单次简单任务 A/B（2 次请求）**的历史数据，并注明 judge 费用未计入、缓存机会成本未计入、长会话可能净亏、不是普遍保证；`package.json` 描述、`locale/zh.json`、`locale/en.json`、`market/entry.yml`、`market/promo.md` 同步更新。
- **发布物**：`version` 0.10.0，`private: true`；市场条目 tarball 指向 `v0.10.0`（需创建对应 GitHub Release 后才可安装）。

## v0.9.0 — 2026-12-26

- **改名为 dsh-smart-budget**（原 dsh-tool-budget），避免与 BeckChiang 的同名插件 dsh-tool-budget（npm 包名相同、工具名和路由前缀相同）冲突。GitHub 仓库改名为 shijinke114514/dsh-smart-budget；市场条目换新名重新提 PR。
- 随之改名的对外标识：工具 `smart_budget`（原 `tool_budget`）、命令 `/smartbudget`（原 `/toolbudget`）、HTTP 路由 `/smart-budget/auto`（原 `/tool-budget/auto`）、设置目录 `~/.dsh/storages/smart-budget`、环境变量 `DSH_SMART_BUDGET_SETTINGS_FILE`、组合包 id `smart-budget`、客户端槽位 `smart-budget-auto` / `smart-budget-decision`。
- 功能与 v0.8.2 一致（小模型判定会话模式/推理等级/工具组、聊天模式独立分支开关、2×3 输入框左栏、判定浮层）。
- 老用户迁移：卸载旧组合包后安装 `dsh-smart-budget`；旧设置文件不迁移（自动推理开关默认开启，聊天分支默认关）。旧仓库与 v0.8.2 及更早的 Release 仍保留，但不再更新。

## v0.8.2 — 2026-12-26

- **聊天模式改成独立分支开关**（不再是「允许自动判定选 chat」的权限开关）：
  - 自动分支（自动推理开）永远不包含聊天模式：`buildHintPrompt` 直接把 `chat` 从模式表过滤掉，提示「聊天模式是单独分支，自动判定从不选它」；模型硬答 `chat` 也会被丢弃。
  - **打开「聊天模式」**：`chatBranch=true` → `autoReasoning=false`（自动推理开关变关、「失效」）；不调用小模型；马上把当前会话切到 `chat` 预设（`select`/`recompose`），切之前记下原预设；聊天分支里 `observe()` 直接跳过（不写推理等级、不隐藏工具组），并在切换时解除工具限制。之后新打字提示也只保证会话在 chat，不跑 judge。
  - **关闭「聊天模式」**：回到自动分支 → `autoReasoning=true`；把会话从 `chat` 恢复成进聊天前的预设（默认 `standard`）。
  - **打开「自动推理」**：如果当前在聊天分支，自动退出聊天分支（`allowChat=false`）并恢复之前的预设。
  - 两个开关互斥，POST `{auto:bool}` / `{allowChat:bool}` 都接收 `sessionId` 用于即时切/恢复预设；GET 仍返回 `auto`、`allowChat`（=聊天分支）与 `chatBranch`。自动推理开关组件改为每 2 秒轮询以同步互斥状态；tooltip 文案更新。
  - 测试 `test/preset.test.mjs` 更新（自动分支永不选 chat、开聊天分支不调模型且切到 chat、自动推理开则离开聊天分支并恢复预设、重复关聊天开关不影响自动开关）；四套测试全过。

## v0.8.1 — 2026-12-19

- **修复粘贴/上传图片或文件后输入框错位**：原生附件栏 `.rail` 在有附件时会成为 `.card` 里的额外网格项，被自动放进错误格子。现在卡片网格改成三行 `auto minmax(0,1fr) 32px`：附件栏 `grid-column:2; grid-row:1`（消息区右侧顶部，`zoom:.55` 缩到约 36px 高）、输入区 `row 2`（剩余高度，超出仍上下滚）、trailing `row 3`；左栏按钮格跨三行。粘贴图片实测：缩略图在原消息栏里显示、文字区仍可输入，不再错位。
- 与 v0.8.2 一并推送 GitHub / 市场。

## v0.8.0 — 2026-12-19

- **左栏恢复 2×3 等宽按钮格**：`grid-template-columns:repeat(2,minmax(0,1fr)); grid-auto-rows:28px; gap:6px`；6 个控件正好 2 列 × 3 行，不出现滚动条；以后新增控件自动换行，超出才滚动。恢复统一按钮外观（等宽 ~105×28、圆角 8、1px 边框、12px 字）。
- **滚动条美化**：6px 宽、圆角 999px、带 1px 透明边（`background-clip:padding-box` 让滑块更细更靠中）、轨道透明且上下留 2px；默认 `--dsw-alias-scrollbar-bg-l2` 半透明、hover 用 `--dsw-alias-scrollbar-hover-l2` 变深；同时设 `scrollbar-width:thin` / `scrollbar-color` 兜底。
- 中线保留 `_tools` 的 `border-right`（真实列边界）；卡片仍 140px 固定高、右侧 84px 滚动文本区；权限菜单/判定面板定位不受影响。
- **简介重写 + 首个公开发布 v0.8.0**：README / package description / locale 中英文 / 市场条目与文案全部改成「小模型先推理再决定（模式 / 等级 / 工具组）+ 判定可视化 + 聊天模式默认屏蔽 + 新输入框两栏 UI」；附同任务 A/B 实测：prompt token −58%、费用约 −90%。发布到 GitHub（v0.8.0 tag + Release + tarball）并更新插件市场 PR #22925。（**历史口径，v0.10.0 已降级**：该数据只是单次简单任务 A/B（2 次请求），judge 费用未计入、缓存机会成本未计入，长会话可能净亏，不是普遍保证，不再作为宣传结论。）

## v0.7.9 — 2026-12-19

- **左栏改回单列竖排，控件恢复原生大小/样式**：移除统一 button 外观规则和 `.tb-row2` 的紧凑胶囊（回到原生 `+` 32 圆钮、`完全权限`/`AI 控制电脑` 原生样式、`自动推理/聊天模式/判定` 原来的 28 高 `.tb-auto` 样式）；`_tools` 改成 `display:flex; flex-direction:column; align-items:flex-start; gap:6px; overflow-y:auto`——6 个控件约 202px 高 > 左栏 122px，出现 5px 滚动条可上下滚（正好能看滚动）。列宽 `auto`，右栏 `minmax(0,1fr)` 拿剩余宽度。
- **中线歪了修好**：原来 `_card::after{left:50%}` 在两列宽度不等（224px vs 剩余）时不是真边界。现在删掉 `::after`，改成 `_tools` 自己的 `border-right:1px`（+gap 20px），永远画在左边框实边界。

## v0.7.8 — 2026-12-19

- **左栏改成两列按钮，右栏吃掉剩余宽度**：卡片 `grid-template-columns:[224px] minmax(0,1fr)`；`_tools` 内部 `grid-template-columns:repeat(2, minmax(0,1fr))`（每颗按钮约 104px 宽、28px 高、等大），多余按钮自动换行、左栏上下滚动；输入区从原来的半宽变成剩余全部宽度（约 500px），固定 84px 高、文字多时上下滚动，卡片总高仍 140px。

## v0.7.7 — 2026-12-19

- **修复权限菜单（完全权限 / 工作区内修改 / 仅可查看）被挤到窗口右上角**：根因是左栏展平 CSS 里 `span[class$="_root"]{display:contents}` 误伤了 `Menu` 原语自己的锚点 span（它就是 `..._root`），没有盒子后 CSS anchor positioning 失效。现在 `_root` span 不再被展平（只展平 `[data-plugin]` / `[data-slot-item]` / `[data-slot="conversation.input.left"]` / `_modes` / `.dwmc-host` 这些 div），它作为 grid 项保留盒子并撑满格子；实测「访问模式」菜单重新浮在「完全权限」按钮正上方。
- 顺带记录：`_tools` 里不要对 `span[_root]` 做 `display:contents`（Menu 锚点）。

## v0.7.6 — 2026-12-19

- **判定面板被裁切修好**：左栏改成 `overflow-y:auto` 后，之前 `position:absolute` 的判定面板会被滚动容器切掉。现在判定面板用 `ReactDOM.createPortal(panel, document.body)` 渲染，`position:fixed`，位置按判定按钮的 `getBoundingClientRect()` 计算：`bottom = innerHeight - rect.top + 8`（浮在按钮上方）、`left` 夹在视口内、宽 `min(380, vw-16)`、z-index 2147483000；不再受左栏滚动裁切。点外面 / Esc / 窗口 resize 自动关闭。
- 实测：新会话草稿「帮我查一下今天北京的天气。」→ 面板完整显示（模式 standard / 等级 low / 工具组 search / 98 字思考原文 / 优先级 6 条）。

## v0.7.5 — 2026-12-19

- **左栏改成可上下滚动的按钮架**：`_tools` 变成 `display:grid; grid-template-columns:repeat(auto-fill,minmax(104px,1fr)); grid-auto-rows:28px; gap:6px; align-content:start; overflow-y:auto`；把槽位包装（`[data-plugin]` / `[data-slot-item]` / `[data-slot=…left]` / `_modes` / `.dwmc-host` / `span._root` / `.tb-row2`）全部 `display:contents`，每颗按钮成为格项，自动换行排布，新增按钮也自动进格，多了就垂直滚动（5px 细滚动条）。
- **所有按钮统一造型**：等宽 1fr 格、高 28、圆角 8、1px 边框、背景层 2、12px 字、居中、hover；判定标签省略号截断。
- **整张卡片固定高度 140px**（`grid-template-rows:84px 32px` + padding 8/10 + row-gap 6）：右栏输入区 84px 固定高、`overflow-y:auto` 垂直滚动，文字再多卡片也不变高；trailing 固定 32px 行。实测粘贴 14 行草稿后卡片高度不变、右侧出现滚动条。

## v0.7.4 — 2026-12-19

- **输入框卡片改成左右两栏，中间竖线分隔**：左半边是各种按钮（`+ / 完全权限 / AI 控制电脑` 一行，`自动推理 / 聊天模式 / 判定` 一行），右半边上方是输入框、下方是 trailing 控件（模型 / 上下文 / 麦克风 / 发送）。
- 纯 CSS 实现（`:has(.tb-row2)` 限定只在我们的布局在场时生效）：`_card` → `display:grid; grid-template-columns:1fr 1fr`；`_row` → `display:contents`（让 `_tools` / `_trailing` 变成网格项）；`_tools` 左列跨两行 `flex-wrap:wrap`；`_scroll`（编辑区）右列第一行；`_trailing` 右列第二行 `margin-left:0; justify-content:flex-end`；`_card::after` 画中线。`.
- 探测过真实 DOM（`_card > _overlayAnchor(absolute) + _scroll(输入) + _row > _tools + _trailing`）后写的选择器。

## v0.7.3 — 2026-12-19

- **第二行压扁**：`.tb-row2` 高度 18px（原按钮 28px），字号 12px、内边距 4px、开关胶囊 18×10、圆点 6px，`margin-top:-4px`；工具栏 `row-gap:0`；该卡片有我们的行时 `.row` 的上下 padding 收到 2/4，`.card` 的 gap 从 12 收到 4。整体输入框更矮。

## v0.7.2 — 2026-12-19

- **输入框工具栏两行布局**：第一行 `+ / 完全权限 / AI 控制电脑 / 自动推理`；第二行左对齐放 `聊天模式` 开关和 `判定 …` 标签。实现：`ChatAndDecision` 一个 occupant 渲染两者，外层 `.tb-row2{flex:0 0 100%}`；注入 `div[class$="_tools"]:has(.tb-row2){flex-wrap:wrap;row-gap:2px}` 让工具栏换行（先探测了真实 DOM：`.tools` 默认 `flex-wrap:nowrap`，插槽 occupant 外面是 `display:contents` 包装）。
- 拆开组件：`AutoReasoningSwitch` 只渲染「自动推理」；`ChatAndDecision` 负责「聊天模式」开关 + 判定标签/面板（每 2 秒轮询 GET `?sessionId=`）。

## v0.7.1 — 2026-12-19

- **判定可视化**：输入框工具栏「聊天模式」右边新增「判定 …」标签（`判定 标准 · medium ▸`），点开显示最近一次小模型判定：模式 / 推理等级 / 工具组、模型思考（`reasoning-delta` 的累计字数与原文）、判定优先级（prompt 指引顺序）、失败原因。宿主 `hintDecisions` 按 session 记录最近一次结果，`GET /tool-budget/auto?sessionId=…` 返回 `{decision, priority}`；客户端每 2 秒刷新。
- hint judge 现在同时捕获 `reasoning-delta`（`reasoning` 截断 1800 字 + `reasoningChars`）。实测「帮我把桌面上那个报表整理成一个 Excel。」→ `standard / medium / desktop + office`，思考 161 字。

## v0.7.0 — 2026-12-19

- **三项判定全部交给小模型，且先推理再决定**：会话模式、推理等级、工具组现在共用**一次** hint judge 调用——客户端打字停顿 350ms 后发 `{sessionId, text}`，宿主让 `deepseek-flash` 先思考（`reasoningEffort: low`、`maxTokens: 1024`、超时 20s），再输出一行 JSON：`{"mode":"standard","effort":"medium","groups":["search","desktop"]}`。prompt 里有实时的模式表、各组标题、当前模式与上一条消息。
- 推理等级与工具组从「规则为主」改为「模型结果优先」：hint 的结果在发送前就写入（`agent.model.select` / `observe()` 按同 text 套 `setPlan`）；本地规则只在 hint 没赶上（粘贴立刻回车）或模型输出不合法时兜底。修复了旧 `askJudge` 没传 `reasoningEffort` 导致空回复的问题。
- **聊天模式默认屏蔽**：给模型的模式表里不含 `chat`（chat 只有 web 搜索两个工具）。输入框工具栏在「自动推理」旁边新增**独立开关「聊天模式」**（`allowChat`，默认关）：开=模型可以选 chat，关=屏蔽；`/tool-budget/auto` 的 GET/POST 同步支持 `allowChat`。`chat` 不再是一个关键词判定，而是受限选项。
- **工具组计划必须在发送前设好**：实测在 `observe()`（收件箱插入）里才 `setPlan` 对当轮请求太晚（request header 仍是全量 63 个工具）；hint judge 返回后立刻 `setPlan`，首条请求的 `request/header tools` 才变成模型选的组（例：60→50，仅保留 `search`）。
- `autoReasoning` 关掉时仍不自动决定任何东西；`config.autoPreset: false` 只关闭模式自动选择（等级/工具组照常由模型决定）。
- 测试重写（`test/preset.test.mjs`：prompt/JSON 解析、一次调用三项落地、聊天开关、聊天被屏蔽时选 chat 无效、recompose 中途切换、迟到答案丢弃、乱答不切换）；四个测试套件全过。
- README 的会话模式一节重写为「小模型先推理再决定」。

## v0.6.2 — 2026-12-19

- **会话模式改由小模型判定**（与推理等级的小模型判定同一路子）：prompt 包含 `agentPresets.list()` 给出的当前模式表（id / 名字 / 描述）、当前会话模式、上一条用户消息和新消息；让模型按「这个任务实际需要做什么」输出一个 preset id（只输出 id）。**删除了全部关键词正则表**——以前的「low effort + 没命中工具组 → chat」把「现在帮我把B站整好」「把他的驱动回退到上一个正常的版本」「你帮我操作一下吧」判成聊天模式（只有 web 搜索工具，什么都干不了）。
- 小模型调用显式传 `reasoningEffort` = 该模型声明的最低档（deepseek-flash 为 `off`）+ `maxTokens: 16`。否则推理模型会把小预算花在思考上、返回空（实测 0.38 s 空回复）。
- 模型不可用 / 超时 8 s / 答案不是已知 id → 这次不切换、保持当前模式（不回退到关键词猜测）。迟到的模型答案（用户已改草稿）按每会话序号丢弃。
- 实测：同一会话「你知道什么是 MVCC 吗？」→ 模型答 `chat`，该轮 `request/header.tools` 2 个；同会话「现在帮我把B站整好。」→ 模型答 `standard`，`recompose` 切到标准模式，下一轮 `request/header.tools` 41 个。
- README 的「会话模式」一节重写。

## v0.6.1 — 2026-12-19

- **已开始的会话也能在发送前按新消息切换模式。** `agentPresets.select()` 在第一轮之后返回 `agent-preset/locked`；打字提示时如果当前 preset 与这条消息选的不同，改用注册表的 `recompose(agent.ctx, id)` 重新装配 Agent，并往会话日志追加 `agent-preset/selected`（header 标签与以后恢复都读它）。只在没有打开回合时做，且只在打字提示里尝试（inbox 钩子离 turn/start 太近，不尝试）。
- 读取当前 preset 走 `agentPresets.presetForSession(agent.session)`（header + 最新 `agent-preset/selected`）。
- 代价写在 README：切换会换系统提示词与工具表 → 此前请求的前缀缓存失效。粘贴后立刻回车可能赶不上提示 → 这一条不切换。
- 验证：同一会话第 1 条聊天问题 → 聊天模式（该轮 tools 2 个）；第 2 条「给 DSH 写插件」→ 打字提示后日志 `seq22 agent-preset/selected cordis` 在 `turn2 seq25` 之前，该轮 `request/header tools` 41 个。

## v0.6.0 — 2026-12-19

按第一条消息自动选择会话模式（agent preset）：标准模式 / 聊天模式 / PTC 模式 / 极简模式 / 创造模式 / OPS (PTC)。执行的顺序是 **推理等级 → 会话模式 → 工具可见性**。

### 新增

- `choosePreset(text, verdict, rule)`：按文本挑 preset id。创造模式（DSH 插件/预设/主题/技能）、OPS (PTC)（`ops_*` / dsh-ops）、极简模式（点名）、PTC（批量 / 遍历 / 汇总 / 统计 / 抓取全部）、聊天模式（工具分类 minimal 且推理等级 low）、其余标准模式。
- `config.autoPreset`（默认 `true`）：自动选模式总开关；与侧边栏「自动推理」开关共用运行时开关（关掉时既不改推理等级也不切模式）。
- 客户端在**打字时**（停顿 350ms）把 `{sessionId, text}` 通过 `POST /tool-budget/auto` 报给宿主；宿主用 `agentPresets.select(agent, id)` 在会话仍为空档时选好模式。
- `/toolbudget stats` 新增「会话模式」行；`tool_budget` 备注里会报告 `mode: <id> — switched / not switched (<error>)`。

### 为什么不是收到消息后再切

DSH 的 agent preset 在会话第一轮 `turn/start` 之后锁定。实测 `agent/inbox/inserted`（我们的观察点）到 `turn/start` 只隔 93ms，在那里调用 `select()` 一定得到 `agent-preset/locked`（已实测失败）。所以客户端草稿提示是唯一能赶在回合开始前切换的时机。

### 验证（真实窗口 + 会话日志）

- 「你知道什么是 MVCC 吗？」→ 界面显示 **聊天模式**；日志 `agent-preset/selected {"agentPreset":"chat"}` 在 `turn/start` 之前；该轮 `request/header.tools` 只有 `web_fetch, web_search`（2 个，而标准模式是 50 个）→ 是真实 preset 的工具表，不是改个名字。
- 「帮我给 DSH 写一个插件，在侧边栏显示当前时间。」→ 界面 **创造模式**；日志 `agent-preset/selected {"agentPreset":"cordis"}` 在 `turn/start` 之前，该轮 tools 为 50 个。
- `test/preset.test.mjs`：分类表 + hint 路径（`select` 调用一次、后续 inbox 不再重复决定、locked 记录为 `applied:false` 不影响消息、未知 session、坏 body 400）。

## v0.5.0 — 2026-12-19

推理等级改为「插件每条消息自己选」，把要不要自动的控制权交给输入框工具行里的一个开关（排在「AI 控制电脑」后面）。工具可见性层（隐藏哪些工具组）完全不变。

### 行为变更

- 移除 `user-pinned` 锁定：以前只要输入框里的档位和插件上次写的不一样，插件就认定是用户手选并停止自动写入。现在默认**每条消息都由插件决定**并覆盖输入框之前的档位；想要手动就到开关关掉。
- 新增 `reasoning.autoSelect`（默认 `true`）：自动推理开关的默认位置。
- **关**时插件完全不写推理等级（包括新会话创建时的默认写入和小模型判定），手动在模型菜单里的选择原样保留。

### 新增

- `client.js` + `dsh.client`：浏览器端插件，在 `conversation.input.left` 槽（order 25，排在「AI 控制电脑」的 `windows-mcp-computer-use` order 24 之后）注册「自动推理」开关。`role="switch"`、`aria-checked`，主题 token 跟随明暗。
- 开关样式：与「AI 控制电脑」同规格（13px / 500 / 20px 行高 / 28px 高 / 8px 圆角），去掉装饰图标，以便和工具行其他控件放在**同一行**不换行；**开启时轨道为绿色**（`--dsw-alias-state-success-primary`，回退 `#16a34a`）。
- Host 端 `webServer` 路由 `/tool-budget/auto`：GET 读当前状态，POST `{auto: boolean}` 切换。带存储（`~/.dsh/storages/tool-budget/settings.json` 的 `autoReasoning`），插件重载/应用重启后保持；读不到时按 3 秒间隔重试，不会卡在「未知」。
- `/toolbudget stats` 新增 auto-select 行；`tool_budget` 的备注在开关关闭时显示 `manual — the auto-reasoning switch is off.`

### 验证

- `test/auto-switch.test.mjs`：默认开 / 持久化往返 / 开关打开时每条消息覆盖手选 / 关时完全不写（含新会话）/ 再打开恢复 / 路由 400 与 405 / 保存的 off 在重载后仍生效。
- 真实桌面窗口：新会话发「用反证法证明这个贪心算法…」——开关**关**时 `request/header effort=low`（插件没动）；开关**开**时 `model/selection max` → `request/header effort=max`。
- 开关点击后 `settings.json` 写入 `autoReasoning: false/true`。

## v0.4.0 — 2026-12-14

推理等级判定从「按话题词汇」改成「按任务结构」，依据三篇实证结果而不是直觉。

### 依据

- [The Reasoning Tax (arXiv 2608.26235)](https://arxiv.org/abs/2608.26235)：**任务结构比难度标签更能预测推理收益**。顺序推理链（数学证明、LiveCodeBench 类代码生成）收益高；知识回忆类（MMLU-Pro）**即使难，收益也低**。高 effort 存在系统性边际递减，**有时多想反而降低准确率**。
- [When More Thinking Hurts (Findings of ACL 2026)](https://aclanthology.org/2026.findings-acl.1199/)：高预算下会出现「放弃原本正确的答案」；最优思考长度随难度变化，统一分配计算是次优的。
- [Between Underthinking and Overthinking (arXiv 2505.00127)](https://arxiv.org/abs/2505.00127)：模型对简单题想太多、对难题想太少——该纠正的是错配。
- [GAIA 等级定义](https://www.honeyhive.ai/learn/gaia-benchmark)：L1 ≤5 步、≤1 工具；L2 5–10 步多工具；L3 任意长序列 → 用「子任务数量」作为一档权重。

### 改动

- 新增结构打分：推理链 +3、代码生成 +2、因果调试 +2、架构设计 +1、普通工作 +1、**知识回忆 −2**、多子任务 +1。
- 阈值：0→low，1→medium，2–4→high，≥5 或「推理链 + 定理/算法类限定词」→max。
- 知识回忆的负权重只在**没有其他结构信号**时生效：「这个内存泄漏的根因是什么？帮我排查定位」不会被「是什么」压下去。
- 删除原来按词汇堆叠的三组正则，判定逻辑收敛成一张权重表。

### 效果（10 条硬活样本）

| | 旧版 | 新版 |
|---|---|---|
| max | 1 | 3 |
| high | 5 | 5 |
| medium | 3 | 1 |
| low | 1 | 1 |

重构架构、SQL 慢查询优化、死锁分析升到 high；纯证明与算法推导到 max；「什么是 MVCC」保持 low。

## v0.3.0 — 2026-12-14

这一版几乎全部来自真实会话测试：跨会话矩阵、GUI 里 50 轮实测、以及从会话日志里逐条核对每次请求实际使用的推理档位。

### 修复

- **单调并集让插件在真实多话题会话里失效**。以前工具计划只增不减：一次视频请求把动效组并进来就再也不走，整理一次文档又把 Office 组并进来。实测同一会话 6 轮内节省从 22,663 token 掉到 308 token。现在**话题真正切换**（新消息的话题组与上一轮完全不重叠）时允许收窄，同一话题的追问仍然只增不减，避免抖动打断前缀缓存。
- **显式档位改不动**。`tool_budget {"tier":"minimal"}` 以前会走单调并集，已经是 `full` 的会话永远收不回来，逃生口形同虚设。现在显式请求是权威的，可以收窄。
- **运行时注入的上下文被当成用户消息**。DSH 把运行上下文与技能目录也作为 `user` 角色消息注入，里面列着 office / desktop / search 这些词，导致每条消息都被判成高推理并撑宽工具计划。现在按 `<system-reminder` 前缀过滤。
- **子会话的委托提示词不可信**。委托消息被包成 `Agent lead sent a message: …` 且拼接注入上下文，关键词误判后会被单调并集放大成「全量可见」。现在子会话统一停在保守的 `standard` 档，需要更细由模型调 `tool_budget` 展开。
- **最小收益门槛把冷启动会话锁死**。会话创建时注册表可能还没注册完，被误判成「省不下什么」而翻成 `full`，再被固化。现在默认关闭（`minSavingsTokens: 0`），需要时显式开启。
- **推理等级在子会话里永远写不进去**。写入依赖 `session.requestHeader()`，而它在首次模型请求之前不存在。改用 `agent.model.current()`，并在会话创建与每个 pre-step 兜底补写默认档。
- **推理等级判定过于保守**。以前「修报错」「代码审查」「剪成短片」「截个图」都落在 `low`，只能手动在界面改。现在扩充了动作词表与高推理信号，并新增 `minEffort` / `toolFloor` 两个下限开关。
- **短消息不再送小模型判定**。实测问一次「你好呀」会被回 `high`，比没有第二意见更糟；判定现在只在消息不少于 30 字时启用。
- **不再覆盖用户在界面手动选的档位**。检测到当前档位不是插件上次写的值即认定为用户手选，锁定并停止改动。

### 新增

- `reasoning.minEffort`：硬下限。
- `reasoning.toolFloor`：命中工具组时的下限（默认关闭；本机模型无 `medium`，设 `medium` 等于 `high`）。
- `tool_budget {"effort": "max"}` 之外，`/toolbudget stats` 现在会显示推理档位、写入次数、小模型判定次数与判定自身开销。

### 性能

- 工具目录按注册表版本缓存，单工具 token 估算做记忆化。一条消息的热路径从「重建 3–4 次目录」降到 0 次重复重建；实测 0.022 ms/条消息。

### 测试

- 离线行为测试覆盖：分级、首次下调、单调不回退、注入上下文不误判、话题切换收窄、显式档位可收窄、委派文本不放大计划、最小收益门槛、推理档位映射与小模型判定门控。
- 50 轮基准（真实 103 工具目录）：平均节省 **69.7%**，中位 77.3%，最低 16.5%（视频类任务）。
- 真实 GUI 会话复验：闲聊 → `low`，修报错 → `high`，反证法证明 → `max`。

## v0.2.0 — 2026-12-14

- 首次公开发布：工具组可见性门控、调用兜底、推理等级选择、`/toolbudget` 命令与审计统计。
