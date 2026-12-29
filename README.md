# dsh-smart-budget

> **新人先看：[《白话使用指南》GUIDE.md](GUIDE.md)。** 里面把 token 叫“计价小纸片”，把工具 schema 叫“操作手册”，把缓存叫“提前备好的底料”，一步一步教你怎么装、怎么用、怎么关。下面这段也是大白话简介；再往下才是给开发者的技术细节。

## 一分钟看懂：它是请来的“省钱小管家”

你可以把 DeepSeek Harness 想成一个很能干、但桌上堆满操作手册的助手：

- **搜索、办公、做视频、操作电脑……每本手册都写得很厚。**
- 每次你和它说话，它都可能先把桌上所有手册从头读一遍，哪怕今天只是让你查个天气。
- 这些“读过的纸”都要算钱，也就是 token。

`dsh-smart-budget` 做的事，就是请一位**省钱小管家**：

1. **这轮用不上的手册先放进抽屉。** 查天气就只摆搜索手册，不用把做 PPT、剪视频的手册全铺开。
2. **桌子摆好一次，尽量不再乱换。** 模型读过的东西，服务商常会给一个“缓存折扣”；老换手册，它就得反复重新读，折扣就没了。所以管家更像“先想清楚再摆桌”，而不是每句话都折腾一遍。
3. **输入框下面放一本“省钱小账本”。** 点一下就能看到：少读了多少张“纸”、大概省了多少钱、有没有额外请“小帮手”、小帮手花了多少。

它**不压缩聊天、不改你的历史记录、不换你的模型或供应商、也不上传你的内容**。想要压缩上下文，请用专门的上下文压缩插件；这个小管家只负责在请求发出前，安排“这次给模型看哪些工具说明书、让它动多少脑”。

### 第一次用，就记三步

1. **安装好后刷新一下 DSH。** 输入框下面出现 **“省钱小账本”** 就装好了。保持 **自动推理** 打开，然后正常聊天。新手不用先改配置；默认就是比较稳健的用法。
2. **点开“省钱小账本”看三个数：**
   - **少读多少 token**：原来要背 100 页手册，现在只背 70 页，少背了 30 页；
   - **小帮手花了多少**：为了帮你判断怎么摆桌，临时请的小模型花了多少钱；
   - **合计净省**：少读省下的钱，减去小帮手花的钱。如果小帮手的钱更多，这里会老实显示“不划算”或负数，不会凑成好看的数字。
3. **不确定就什么都别关。** 想自己控制工具多少，用 `/smartbudget stats` 看账，想省到极少用 `/smartbudget minimal`，想恢复自动用 `/smartbudget auto`。完整命令表和小白解释都在 [GUIDE.md](GUIDE.md)。

### 小账本上的金额怎么看？

**都是估算，不是官方账单。** 插件不会读你的真实账单、余额或官方用量。它是按本地配置的静态价表和字符数估算的：适合看趋势、比大小、判断值不值，不要拿它当发票。

小账本里有两笔容易看混的钱：

- **“小帮手”的硬上限**：默认每个会话最多 ¥0.05。这是额外请小模型做判断的封顶钱，真调用前会先按最坏情况圈好，不会几笔同时花掉同一份额度。
- **Thunder（雷霆）的任务提醒线**：实验功能，默认关闭；默认每任务 ¥0.50，只是提醒“这个任务花得有点多，要不要先停一下”。它**不会真的拦住模型或工具**，也不是官方扣费。目前这条线把主对话与小帮手都按静态价表估算进去，所以大上下文任务里可能很快看到“到线了”。

默认的 `safe` 策略、小帮手的次数、冷却、硬上限与熔断保护都在；Thunder 需要显式打开，随时可以关。它现在是实验版本，没做真实账单或固定省钱比例的承诺。

### Thunder 是什么？

**可以理解成副驾驶，不是换司机。** 默认关闭。打开后，它会尝试做三件事：

- **按需给工具**：先给模型一张薄薄的“工具菜单”，模型说要哪几样，再把哪几样的说明书放到桌上，省掉一开始背整箱手册的钱；
- **缓存车道（只会建议）**：像副驾驶在旁边画一条缓存友好的路线，但当前没有公开接口真的去换道，所以只是建议和记录；
- **原地打转时提醒**：同一件事做了又做、同样的错犯了又犯、花了不少钱却没带来新进展，或者任务估算花到提醒线了，就轻轻说“要不要停一下”。你可以继续一次、继续本任务、重新规划、加预算或停止并保留会话；**它不会硬停你**。

想试：点小账本里的 **“打开试试（随时可关）”**，或输入 `/smartbudget thunder on`；想关就点 **“关掉，回到普通模式”**，或 `/smartbudget thunder off`。更详细的三引擎说明、命令、预算区别与常见问题见 [GUIDE.md](GUIDE.md)。

### 一句话发给朋友

> dsh-smart-budget 是给 DeepSeek Harness 用的“省钱小管家”：每次请求前先把这轮用不到的工具说明书收起来，让模型少背点东西；摆好一次后尽量不折腾，保住缓存折扣。它不压缩聊天、不改历史、不换模型。默认装上就能用，输入框下面有“省钱小账本”；想折腾还可以打开实验副驾驶“雷霆”（默认关闭，只会提醒、不会硬停）。所有金额都是估算，不是官方账单。

---

## 技术细节（给开发者与想核对口径的人）

> 本文档对应 **v1.1.0**（DSH 0.4 兼容版，已发布为 GitHub Release；见下文「安装」）。它**仅面向 DSH 0.4.0-rc.1 及以上**（`engines.dsh: ^0.4.0-rc.1`）；上一版 `v1.0.0-thunder.1` 仅保留给 DSH 0.3，不再与本版混用。默认行为仍是安全/缓存优先策略：把当前任务用不到的整组工具 schema 隐藏起来；Thunder 仍是实验性、默认关闭的 opt-in 预设，需显式 `/smartbudget thunder on`。版本、发布说明与升级注意事项见 [`CHANGELOG.md`](CHANGELOG.md)。

给 DeepSeek Harness 用的**缓存优先工具预算插件**与**请求时决策/预算层**。v1.1.0 适配 DSH 0.4 的工具、事件与客户端接口；v1.0.0 起提供的实验性 **Thunder 预设——任务级花费自动驾驶（task-level spend autopilot）**在**请求发出前**做决策与预算（pre-request decision & budget layer），并为当前任务记一份可审计的决策账本。它**不是上下文压缩器**，也**不是通用账单仪表盘**：不压缩或改写上下文，不读真实账单，不提供额外的模型/供应商切换或上下文压缩功能。Thunder 默认不开启；不开启时仍可隐藏当前任务用不到的整组工具 schema，并默认不为了方便而频繁改工具表（改工具表会让 prompt 前缀缓存失效）。

## v1.1.0：DSH 0.4 兼容版

- **工具表接入**：`inject` 改为 `['tools', 'agents']`，使用 DSH 0.4 的按 agent 作用域接口 `tools.getAll(agent)` / `getRegistration`；不再调用已移除的 `tools.schemas()`。PTC 根工具会被单独识别并缓存，绑定情况通过 `getRegistration` 实测；未知绑定不夸大推断。`run_code` 始终不会被隐藏、限制或放进原生工具菜单。
- **PTC-only 与原生根**：两类根工具分别处理；菜单回退仍保留原来的行为。
- **事件与时机**：DSH 0.4 下 `agent/inbox/inserted` 不再等待 safe 手动计划或 Thunder 日志同步；默认方案在宿主采集工具表之前同步应用，存在待定的手动切换时仍会等待；Thunder 的 `beginTask` 在后台同步之后运行。另加被动的 `agent/request-finish` 监听，仅对失败/中止的请求按 `attemptId` 补记一次用量；成功请求仍由 `assistant/message` 事件计费，避免重复计数。分叉会话使用 `inheritedEventCount` 把 `readEvents` 限制在子会话自有事件内。不依赖 `agent/request`、`tools/post-execute`，也不做上下文压缩、裁剪或历史改写。
- **客户端兼容**：移除对旧宿主内部类的依赖，样式由插件自有 CSS 提供；浮层相对触发按钮/输入区定位并监听视口变化，切换会话时取消旧请求，页面隐藏时暂停 2 秒轮询、恢复可见后立即刷新。交互行为保持不变：点击打开即刷新、可见期间每 2 秒轮询、浮层展示、点击外部或 Esc 关闭；面板可访问名称为「省钱小账本」（打开按钮为「查看省钱小账本」），仍只展示基础卡片、三行「它现在怎么帮你省」、可选的上次建议和 Thunder 开关，高级设置保持折叠。
- **验证范围**：50 项离线测试全部通过（32 项 Thunder，含 4 项新增 DSH 0.4 契约；3 项客户端兼容；7 项 benchmark；另 8 个文件各 1 项），`test/benchmark-report.json` 已离线重生成（meta.version 6、pluginVersion 1.1.0、10 个场景 A–J）。基准与所有费用数字均为离线、静态价表的模拟估算，不是供应商账单。**真实 host 冒烟**：在隔离 `DSH_HOME` 的临时 web profile 用安装版 DSH 0.4.0-rc.1 冷启动，插件成功加载；带认证 GET `/smart-budget/auto` 返回 200，POST `{"thunder":true}` 后 GET `enabled:true`，POST `{"thunder":false}` 后恢复 `balanced`。该冒烟只覆盖版本接纳、插件 apply 与 HTTP 开关；桌面端真实会话内的 usage 读取、事件顺序、工具切换与客户端浮层交互未做完整实机验收。

**当前发布**：GitHub Release [`v1.1.0`](https://github.com/shijinke114514/dsh-smart-budget/releases/tag/v1.1.0)，资产 `dsh-smart-budget-1.1.0.tgz`；`market/entry.yml` 的 tarball 指向该资产。`package.json` 为 `private: true`，**不发布 npm**。上一版 Release `v1.0.0-thunder.1` 仅用于 DSH 0.3，不要与 v1.1.0 混装。

> 先说结论：本插件优化的是「可见工具 schema 的 token」与「prompt 缓存命中」之间的平衡，**不承诺任何固定比例或金额的省钱**。是否划算取决于工具规模、上下文长度、会话长度、供应商的缓存计费与命中率。文末有可复现的离线模拟和明确的限制说明；插件自己的「节省」「净收益」「预计避免」都是按**静态配置价表**算出的估算，不是供应商账单，也不会读取你的真实账单。它**不是上下文压缩器**（不压缩、不改写历史消息或工具结果）、**不是通用账单仪表盘**（不读真实账单、不做账目聚合）、**不切换模型或供应商**、**不上传数据**（不发起额外网络请求）。

## 它做什么

- 把工具按任务分组（内置 `search` / `office` / `motion` / `desktop` / `team` / `routine` 六组；可用 `groups` 自行增删），只保留任务需要的组，其余通过 `ctx.tools.restrict` 的 deny 列表隐藏。
- 默认档位 `standard` 只保留 `search`；`minimal` 不保留任何组；`full` 保留全部组。工具表较大时，这类差距就是每轮请求里数以万计的 schema token（本插件的测试夹具是 6 组 103 个工具、约 39,966 tokens）。
- 在输入框停顿约 350ms 后，由一个小模型 hint judge（默认从当前 provider 的模型目录自动选 flash / lite / mini 等小模型，`low` 推理档、`maxTokens: 1024`）对当前输入给出三样建议：推理等级 `effort`、可见工具组 `groups`、会话预设 `mode`，并在发送前应用。它是否真的被调用由自动推理开关、聊天分支、单一 judge gate 与锁定策略共同决定；**默认 `cachePolicy: 'safe'` + `reasoning.lockedJudge: 'rules'` 下，hint 在首轮发送前仍可运行，首轮真实 turn 之后 `cacheLocked` 为真，hint 记录 `safe-locked` 跳过；effort 兜底判定在 safe 下从首轮起就不会发起**（首轮结束即锁定，锁后 `rules` 不允许再判定），effort 回落本地规则 + 工具下限。未锁定（首轮/等待人类消息）或 `cachePolicy: 'dynamic'` 时 hint 仍可用；只有显式设 `reasoning.lockedJudge: 'auto'` 才在 safe 下允许 effort-only 的小模型判定（首轮与锁后均可，仍受预算、gate 与熔断约束）。每次真实 judge 调用派发前按最坏成本原子预留，`reasoning.maxJudgeCostPerSession` 是每会话硬预算；ratio 熔断要等真实调用达到 `judgeBreakerMinCalls`（默认 3）且已有正的保守 schema 节省后才开始评估。
- 输入框保留三个入口：**自动推理**开关、**聊天模式**（独立分支）开关、**省钱小账本**（原「判定」标签）。组件每 2 秒自动刷新，点开小账本时还会立刻再刷新一次，并用大白话只显示基础信息：最上面两张卡是「少读多少 token / 每轮折算约省多少（按缓存低价估算）」和「合计净省 = 少读省下 − 小帮手花了多少」；下面「它现在怎么帮你省」只列三行——自动换挡与工具包、哪些工具说明没给模型看（及是否已经固定）、动脑程度及由谁决定；有记录时再显示一行「上一次小帮手的建议（已用上/只是建议）」。底部是「雷霆」实验开关及一句说明；引擎开关、追加预算、继续/停止等高级操作收进默认折叠的「高级设置」。调用明细、思考原文、单价、熔断和预算账本不再堆在主面板（仍可在命令/API/日志中查看）。
- 模型还可以调用始终可见的 `smart_budget` 工具，按需放出被隐藏的工具组。

## Thunder 预设（实验性 opt-in；自 v1.0.0 引入，v1.1.0 仅做 DSH 0.4 兼容适配）

> **实验性、默认关闭，随 v1.1.0 一起作为 GitHub Release 提供**。当前资产为 `dsh-smart-budget-1.1.0.tgz`；[`market/entry.yml`](market/entry.yml) 的 tarball 指向 v1.1.0。历史说明：Thunder 首次随 `v1.0.0-thunder.1` 实验版引入（该版仅适用于 DSH 0.3，资产为 `dsh-smart-budget-1.0.0-thunder.1.tgz`）。v1.1.0 的 Thunder 行为由离线测试、离线假 host 与离线模拟验证；另在隔离 `DSH_HOME` 的临时 web profile 用安装版 DSH 0.4.0-rc.1 冷启动成功，并通过 HTTP 验证 `thunder:true/false` 开关，但未做完整真实桌面会话的端到端验收。API 依赖与缺口见 [`docs/THUNDER_API_AUDIT.md`](docs/THUNDER_API_AUDIT.md)。

**定位**：Thunder 是原有缓存优先工具预算之上的**任务级花费自动驾驶**，即**请求前决策与预算层**：在当前任务内记录每次决策（估算 vs 实际）、维护任务预算，并提供能力菜单、缓存车道 advisor 与边际收益止损三个引擎。它**不是**上下文压缩器（不压缩、不裁剪、不改写历史消息或工具结果），**不是**通用账单仪表盘（不读真实账单、不做 provider 账目聚合），**不**改写工具结果，**不**切换模型或供应商，**不**上传数据。

**默认仍是 v0.14.0 的安全行为**：`cachePolicy: 'safe'`、`reasoning.lockedJudge: 'rules'`、按组路由与回本门槛原样保留。Thunder 的 `enabled` 默认为 `false`；未开启时不注册 `thunder_router`、不记录 Thunder 账本、不改工具表；没有自动压缩、自动换模型或自动改历史。Thunder 只在你显式执行 `/smartbudget thunder on`（或等价 HTTP POST）后生效，可随时 `/smartbudget thunder status` 查看、`/smartbudget thunder off` 关闭。开关与引擎开关持久化到插件设置文件 `~/.dsh/storages/smart-budget/settings.json`（可用 `DSH_SMART_BUDGET_SETTINGS_FILE` 覆盖），不写 `cordis.patch.yml`。从 `mode: 'off'` 打开 Thunder 会把该会话切回 `auto`；关闭 Thunder 会注销 `thunder_router`、退出能力菜单并恢复按组路由，会话账本保留用于审计。

### 架构：一个 `ThunderRuntime` / 控制器

- 所有 Thunder 状态与规则都在同一个 `ThunderRuntime`（[`thunder.js`](thunder.js)）里；`index.js` 只负责在宿主钩子/路由/命令处调用它。每个决策写一条有 `decisionId`（`thunder-<taskSeq>-<decisionSeq>`）的记录：`taskId`、`at`、`phase`（`preflight` 请求前 / `execute` 执行 / `settle` 结算）、`action`、`choice`、`reasonCodes[]`、`estimates`、`actual`、`source`、`applied`、`outcome`、可选 `detail`。
- 动作（action）包括：`menu.load` / `menu.drop`、`lane.pick` / `lane.park` / `lane.create`、`stop.warn` / `stop.pause` / `stop.continue`、`budget.grant` / `budget.settle`、`task.outcome`、`schema.switch`（计划/预设真正应用后记一条 `settle` 行，`savedSchemaTokens` 实为切换后仍隐藏的 schema token 数、缓存惩罚为估算），以及只读目录的 `menu.search` / `menu.catalog`。
- **`estimates` 与 `actual` 分开**：`estimates` 是请求前估算（`savedSchemaTokens`、`extraStepEstimateCny`、`cachePenaltyCny`、`judgeCostCny`、`handoffCostCny`、`avoidedSpendEstimateCny`），`actual` 是结算字段（`mainCny`、`judgeCny`、`extraStepEstimateCny`、`cachePenaltyCny`）。`source` 标注来源，例如 `static-price`、`character-estimate`、`character-estimate+static-price`、`local-registry`、`provider-usage`、`provider-usage-or-estimate`、`local-deterministic`、`offline-simulation`。**`applied` 只有严格为 `true` 才表示动作真的写入了宿主状态**；`stop.pause` 与 advisor 类动作是 `applied:false`，`outcome` 默认 `unknown`。
- **账本有界**：决策追加进 `ledger`，超过 `ledgerLimit`（默认 40）后丢弃最旧条目；`session.thunder.ledger` 即可见的有界账本。结算用 `actualKeys` 去重环（256 个键），同一 usage 事件/预留键只结算一次。
- **真实花费只由 `recordUsage` 更新一次**：`recordUsage(state, {key, cost, kind, usage, source, now})` 通过键去重后，才累加 `task.mainSpent` / `task.judgeSpent` 与 `totals.mainCny` / `totals.judgeCny`，并写一条 `budget.settle` 结算决策。主模型与 judge 的 usage 优先读宿主 `assistant/message` 的 `data.usage`；若 `assistant/message` 缺可用 `usage` 且 `stopLoss` 引擎开启，则按字符保守估算并**只结算一次**：输出按消息字符 / 3.5，输入取上次已知 `totalInputTokens`、否则取当前上下文估算，按静态 cache-miss 价（`source:'character-estimate'`）计入 `budget.settle`；只有真实 `usage` 才会调用 `observeCacheUsage`，所以这条估算**不会成为 cacheGuard 证据，也不会覆盖已测得的命中率基线**。因此 `spentCny` 是「可取得的 usage 结算 + 其余按静态价估算」的混合口径，**不是供应商账单**。
- **`avoidedSpendEstimateCny` 只是「预计避免」**：它是 `estimates` 中的预估字段，不是已发生或已确认节省的金额；运行时默认算出 `0`，离线基准 H/J 中由脚本给出的反事实估计（如 J 的 `0.0062`）也只单列在 `estimates` 与报告汇总里，**永远不会计入 `actual`、`spent`、`totals.totalCny` 或任何「已省」金额**。
- **估算都是近似**：schema token 按字符数 / 3.5 估算（`savedSchemaTokens` 是隐藏 schema 的 token 差值）；缓存惩罚 `cachePenaltyCny = contextTokens × max(0, max(cacheMissPerM, cacheWritePerM) − cacheHitPerM) / 1e6` 是估算；菜单额外一步按 `160 × outputPerM / 1e6` 估算（策略比较用更保守的 320 tokens）；价格全部是静态配置价表。没有真实 tokenizer、没有 provider 实时价目或账单。

- **Thunder 开启时旧 hint / effort 小模型判定不会再发起**：Thunder 菜单激活时旧 hint judge 直接以 `thunder-menu` 跳过；其余旧 hint / effort 判定由统一 gate 以 `thunder-mode` 拒绝（包括菜单回退到按组路由的 `group-fallback` 情况），客户端跳过原因显示「Thunder 已接管决策，不调用旧小模型判定」。因此 Thunder 对这些判定是确定性的，任何旧 judge 都不会成为第二套付费策略；正常 Thunder 运行时真实 judge 调用保持 0。`recordThunderJudgeCost` 只为未来/旧 judge 的结算保留；基准 J 里的 `judge` 字段（1 次、0.00307 CNY）是离线对账脚本建模的模拟用量，**不代表运行时 Thunder 真的发起了 judge 调用**。

### 引擎 A：能力菜单（`thunder_router`，默认随 Thunder 开启）

- 仅当 Thunder 开启时才注册 `thunder_router` 工具；关闭即注销。它是一份**薄目录**：每个工具只给 `name`、`group`、一行 `about` 与 `tokens`（估算，带 `~`），**不返回完整 schema，不含 `parameters` 字段**。`about` 会清洗 Bearer/Basic 凭据、常见 token 前缀（`sk-*` / `pk-*` / `ghp_*` / `github_pat*` / `xox*`）、Windows 用户路径、home 路径与 `api_key` / `token` / `password` / `secret` 键值并截断到 160 字符——这是尽力而为的脱敏，不是完整 DLP。
- `actions`：`menu`（目录页，支持 `group` / `offset` / `limit`，单页总字符受 `catalogMaxChars` 上限约束）；`search`（**本地**搜索，不调用 LLM；按名称/组/描述打分，返回 `name`/`group`/`about`/`tokens`）；`load` / `drop`（按**精确工具名**装载/卸载；`load` 单次最多 `maxLoadPerCall`（默认 4），总装载最多 `maxLoadedTools`（默认 8），超限或已装载会跳过；未知名字返回最接近的候选名 `nearest`；`drop` 只卸载已装载的名字，其余跳过并说明原因）；`handoff`（见引擎 B）；`status`。
- **始终可见**的豁免工具：`smart_budget`、`thunder_router`、`run_code`（PTC 根）；它们不能被 `load` / `drop`，也不会被菜单隐藏。目录与可装载集合会剔除 gate/router 与 `neverHide` 工具。
- 装载后只对**下一个 model step** 生效（宿主在 step 开始时固定工具声明）；`tools/change` 会重算 restrict。`refreshThunder` 会把 `loaded` 裁剪到当前仍存在且可装载的工具（stale names pruned）。
- **策略回退**：只有 Thunder 与菜单引擎均开启、不是 PTC-only、工具总数 ≥ `menu.minTools`（默认 6）、有正 schema 节省、且预计节省 > 额外一步估算成本时，才进入 `menu` 模式；否则 `menu.strategy.mode='group-fallback'`，原因码为 `thunder-off` / `menu-engine-off` / `ptc-only` / `too-few-tools` / `no-schema-savings` / `menu-overhead-exceeds-savings` 之一，退回 v0.14 的按组路由。手动执行 `/smartbudget minimal|standard|full|auto|off` 也会离开菜单（`menu.suppressed=true`、`manual-override`），并恢复原有按组/档位语义。
- **隐藏工具被调用时**：`tools/pre-execute` 只对「因能力菜单而被隐藏的工具」返回 deny，并给出可操作指引：`Call smart_budget with {"action":"load","tools":["<name>"]} to load this exact tool, then retry.`（非菜单模式下仍是 `Call smart_budget to reveal it …` 的提示）。这是加载指引，不是花费止损硬停。
- 目录/搜索返回与 `notes` 会说明「只是目录、不回显 schema、未调用模型」；`menu.search` / `menu.catalog` 决策为 `applied:false`（只读）。

### 引擎 B：缓存车道（仅 advisor / 离线模拟）

- 车道只有 **advisor 模式**：`lanes.mode='advisor'`、`live=false`、`enforced=false`、`reason='no-public-branch-api'`。宿主没有公开的会话分支/停放 API，插件**不会**创建、切换或停放真实会话，也不会改 prompt 缓存前缀；UI 与账本都必须把它显示为 advisor-only。
- `thunder_router` 的 `handoff` 在本地生成**确定性的、有界的交接胶囊**（`buildHandoffCapsule`，上限 `lanes.maxCapsuleChars` 默认 600；把调用方给的 goal / constraints / facts / files / tests / pending 组织为「目标 / 约束 / 已确认事实 / 关键文件 / 最近测试 / 未完成」）。**不调用模型**（`modelUsed:false`、`source:'local-deterministic'`），不编造事实；没给内容时写「未提供经确认的交接信息」。决策 `lane.create` 为 `applied:false`、`outcome:'unknown'`，只记录胶囊与 advisor 建议（`id:'manual-handoff'`、`why:'local-capsule-ready'`）。
- 离线模拟器 `simulateLaneRouting` 只用于基准 I 的离线对照（`simulated:true`、`live:false`，输出 dynamic / safe / lane 三种模拟策略的 token、费用、切换与 handoff 次数）；**不接入在线路径**，不代表真实会话发生了车道切换。离线基准 I 修正前缀归属后的结论是：`lane` 只胜过原地 `dynamic` 切换，仍贵于 `safe` 锁定（`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`regression:true`、`laneBenefitVsSafeCny:-0.105161`）——不是线上收益证据，也不宣称车道最省。
- `lanes` 配置存在（`maxLanes` 3 / `ttlTurns` 12 / `maxCapsuleChars` 600），但当前只有上述 advisor 胶囊与离线模拟用途；没有任何公开 API 让插件真的按车道改会话。

### 引擎 C：边际收益止损（advisory only，默认随 Thunder 开启）

- 事件驱动、**被动只读**：`syncThunderEvents` 只通过宿主公开的 `session.readEvents()` 读 `assistant/message`、`tool/call`、`tool/result` 事件；不监听工具结果改写、不写会话日志、不拦工具调用。账本只存签名哈希与统计，不存原始结果文本；任务开始之前的历史事件不计入。
- **触发阈值**（都可在 `thunder.stopLoss` 配置）：同一工具 + 相同参数签名的连续重复达到 `repeatedSignatureWarn`（默认 2）→ `stop.warn`（`repeated-tool-call`），达到 `repeatedSignaturePause`（默认 3）→ 请求暂停；相同错误签名达到 `sameErrorWarn`（2）→ 警告、达到 `sameErrorPause`（3）→ 请求暂停；没有新证据/文件/测试进展达到 `noProgressWarn`（2）→ 警告、达到 `noProgressPause`（3）→ 请求暂停（没有提供证据字段的安静步骤不罚）。任务花费达到预算的 `budgetWarnRatio`（默认 0.8）→ `stop.warn`；达到 `budgetPauseRatio`（默认 1.0）→ 请求暂停（`task-budget-exhausted`）。第一次 `recordToolCall` 的 count 为 1，所以默认从第 2 次重复警告、第 3 次请求暂停。相同警告每个任务只记一次，有进展（新证据、文件/测试变化等）会清零信号计数。
- **为什么是 advisory only**：宿主的 `tools/pre-execute` 不能表达「临时暂停」，也没有公开的硬暂停/恢复 API；插件无法在请求进行中强停。因此 `stop.pause` 明确 `applied:false`，原因码含 `advisory-only` 与 `no-hard-pause-api`——它只是账本里的提示，**不会阻断下一次工具调用或模型调用**，宿主仍照常调度。真正的 `Agent.cancel` 未使用；Thunder 不做硬停。
- **由你决定下一步**（`/smartbudget thunder …`）：`continue-once [amount]` 给「一步宽限」（`graceSteps=1`，清零警告与重复/错误/无进展计数，执行一步后再评估）；`continue [amount]` 继续任务（清零计数；可追加预算，否则在预算告急/暂停时按默认任务预算追加）；`replan [amount]` 重新规划并清零计数（可追加预算）；`stop` 标记停止（`applied:true` 只是状态标记，**保留会话与历史**，不删除记录）。`budget <CNY>` 给当前任务追加预算（`budget.grant`，`applied:true`）。`outcome succeeded|failed|unknown` **只在用户显式执行命令/HTTP 时**写 `task.outcome`；插件绝不因「没有报错」自动判成功，默认始终 `unknown`。新的任务（下一条人类消息触发 `beginTask`）会重置任务级计数、暂停/停止状态、任务预算与 outcome，但保留累计 `totals` 与账本。
- **花费怎么报**：主模型与 judge 实际 usage 由 `assistant/message` 事件结算（优先真实 `data.usage`）；**若缺可用 `usage` 且 `stopLoss` 开启**，按字符估算（输出字符 / 3.5、输入取上次已知或当前上下文）以静态 cache-miss 价保守结算一次，`source:'character-estimate'`，且不作为 cacheGuard 证据；`budgetStatus` 给出 `spentCny`、`limit`、`remainingCny`、`pct`、`overBudget`、`graceSteps`，`source:'estimate-or-settled-usage'`，并始终带 `advisoryOnly:true`。UI 与账本的「已花费 / 预算」是估算或混合口径，**不是账单，也不会因为超预算而自动停止**。

### 缓存回归守卫（`cacheGuard`，默认开启，仅 advisory 锁存）

`DEFAULT_THUNDER_CONFIG.cacheGuard` 默认 `{ enabled: true, dropRatio: 0.5, minBaselineHitRate: 0.5, minContextTokens: 1024 }`。它只在 Thunder 开启且主模型真实 usage 可读时工作，用来避免能力菜单改动前缀后缓存命中率大跌还继续自动改表：

- **布防（`noteMenuChange`）**：实际发生会改前缀的菜单变化时（菜单激活 / 自动回退、`load` / `drop` 被接受、注册表刷新剪掉失效装载）记录一次待观察（`pending`，`changesObserved` 累加），基线取最近一次真实主模型 usage 的命中率与上下文 token；还没有基线时只建立基线，不猜测。
- **观察（`observeCacheUsage`）**：每次 `recordUsage` 结算主模型 `assistant/message` usage 时计算 `cacheReadTokens / totalInputTokens`。只有同时满足「有待观察的改动」「基线命中率 ≥ `minBaselineHitRate`」「基线上下文 ≥ `minContextTokens`」「新命中率低于 `baseline × (1 − dropRatio)`」才会触发，冷启动首轮或小上下文不会误触发。没有真实 `usage` 的 `assistant/message` 字符估算不进入 `observeCacheUsage`，不会触发或重置基线。
- **锁存（advisory，不硬停）**：触发后本会话状态 `session.thunder.cacheRegression` 变为 `tripped:true, locked:true, reason:'cache-hit-drop'`（含 trigger、前后命中率、上下文 token 数），记一条 `settle` 阶段 `lane.park` / `choice:'cacheRegression'` 决策（原因码 `cacheRegression`、`cache-hit-drop`、`auto-prefix-change-locked`，`estimates.cachePenaltyCny` 为假设「按基线命中率应命中的 token 却 miss」的估算，`source:'provider-usage'`，`applied:false`，`outcome:'unknown'`），同时把 advisor 的 `lanes.suggested` 清空并置 `lanes.locked:true`。
- **锁存后的行为**：自动前缀变化被禁止——菜单当时未激活就不会再自动激活；当时已激活则保持当前装载不变（不自动 drop / 重新加载），`menu.reason` 显示 `cache-regression-hold`。后续 `thunder_router` 的 `load` / `drop` 与 `handoff` 返回 `applied:false`、`reason:'cacheRegression'`（并留下 `applied:false` 的决策）；**不会回退 schema（那会再付一次重写）、不会暂停主模型、不会阻断工具调用**。锁存在会话的 Thunder 状态里，不自动过期，新任务不自动清除，只有新建会话状态才会重建。**没有 usage 或没有足够基线时守卫不会触发**；它基于 provider 报告的命中率，不是账单或实测重写费用。

### Thunder 命令与配置

旧的 `/smartbudget stats|minimal|standard|full|auto|off` 全部保留、语义不变；Thunder 控制是 `thunder` 子命令（不受 safe 的「进行中 turn 排队到下一个人类 turn」延迟，执行即记录/生效）：

| 用法 | 作用 |
| --- | --- |
| `/smartbudget thunder status` | 只读查看 Thunder 开关 / 引擎 / 当前任务 / 预算 / 菜单 / 最近决策 / 警告与暂停原因 / 可用命令 |
| `/smartbudget thunder on` · `off` | 显式开启 / 关闭 Thunder（持久化设置；关闭会注销 router、退出菜单，账本保留） |
| `/smartbudget thunder engine menu\|lanes\|stopLoss on\|off` | 分别开关三个引擎（持久化）；`lanes` 始终只是 advisor，`stopLoss` 始终只是 advisory |
| `/smartbudget thunder budget <CNY>` | 给当前任务追加预算（如 `budget 1` 或 `budget ¥1`；只对当前任务有效） |
| `/smartbudget thunder continue-once [amount]` | 一步宽限继续（可同时追加预算） |
| `/smartbudget thunder continue [amount]` | 清零计数继续任务（可追加预算） |
| `/smartbudget thunder replan [amount]` | 清零计数并重新规划（可追加预算） |
| `/smartbudget thunder stop` | 标记停止，保留会话与历史 |
| `/smartbudget thunder outcome succeeded\|failed\|unknown` | 显式记录任务结果（不会自动推断） |

> `budget` / `continue` 等是 `thunder` 的子命令，不是顶层 `/smartbudget` 命令。旧的顶层命令仍只有 `stats|minimal|standard|full|auto|off`；顶层 `stats` 只打印原有预算/判定统计，不打印 Thunder 摘要（用 `thunder status` 或 `GET` 的 `thunder` 字段）。

`thunder` 配置默认值（来自 `DEFAULT_THUNDER_CONFIG`；未配置或非法时取默认/规范化值；`enabled` 只有严格 `true` 才开启，`engines.*` 只有严格 `false` 才关闭，且三个引擎都受 `enabled` 门控）：

| 配置键 | 默认值 | 说明 |
| --- | --- | --- |
| `thunder.enabled` | `false` | Thunder 总开关（opt-in；也可经命令/面板开启并写入插件设置文件） |
| `thunder.engines.menu` · `.lanes` · `.stopLoss` | `true` · `true` · `true` | 三个引擎，仅在 `enabled:true` 时生效 |
| `thunder.taskBudgetCny` | `0.5` | 每个任务的预算（CNY；估算/结算口径见上） |
| `thunder.ledgerLimit` | `40` | 账本最多保留的决策条数（规范化为 ≥4） |
| `thunder.menu.minTools` | `6` | 进入能力菜单所需的最少工具数 |
| `thunder.menu.maxLoadedTools` | `8` | 同时装载的工具上限 |
| `thunder.menu.maxLoadPerCall` | `4` | 单次 `load` 最多装载数 |
| `thunder.menu.searchLimit` | `8` | 本地搜索最多返回条数 |
| `thunder.menu.catalogMaxChars` | `1200` | 单页目录最大字符数（≥120） |
| `thunder.lanes.maxLanes` | `3` | advisor 车道数上限（仅 advisor / 离线模拟） |
| `thunder.lanes.ttlTurns` | `12` | 车道建议存活轮数（仅 advisor） |
| `thunder.lanes.maxCapsuleChars` | `600` | 本地 handoff 胶囊最大字符数（≥80） |
| `thunder.stopLoss.repeatedSignatureWarn` / `repeatedSignaturePause` | `2` / `3` | 相同工具+参数重复的警告 / 暂停请求阈值 |
| `thunder.stopLoss.sameErrorWarn` / `sameErrorPause` | `2` / `3` | 相同错误签名的警告 / 暂停请求阈值 |
| `thunder.stopLoss.noProgressWarn` / `noProgressPause` | `2` / `3` | 无新证据/进展的警告 / 暂停请求阈值 |
| `thunder.stopLoss.budgetWarnRatio` | `0.8` | 花费达到该比例即警告（规范化为 (0,1]） |
| `thunder.stopLoss.budgetPauseRatio` | `1` | 花费达到该比例即请求暂停（≥0.1） |
| `thunder.cacheGuard.enabled` | `true` | 缓存回归守卫（默认开启；只有严格 `false` 才关闭；仅在 Thunder 开启时相关） |
| `thunder.cacheGuard.dropRatio` | `0.5` | 命中率相对基线下跌超过该比例才锁存（规范化为 (0,1]） |
| `thunder.cacheGuard.minBaselineHitRate` | `0.5` | 基线命中率低于该值不触发（(0,1]） |
| `thunder.cacheGuard.minContextTokens` | `1024` | 基线上下文 token 低于该值不触发（≥0） |

### HTTP 与界面（增量字段，旧字段全部保留）

`GET /smart-budget/auto`（支持 `?sessionId=`，`no-store`）在原有 v0.14 响应上**新增**：

- `thunder`：完整策略快照 `{version, enabled, preset, engines, config, currency, liveLanes:false, advisoryOnly:true, hardPauseSupported:false, note, session}`；`preset` 在开启时为 `'thunder'`、关闭时为 `'balanced'`。`session` 是当前会话的 Thunder 视图（无会话或未开启时为 `null`）。
- `thunderPolicy`：同一策略快照去掉 `session` 的副本（不含会话数据），便于看全局开关与配置。
- 既有 `session` 快照**新增** `session.thunder`（当前会话的 Thunder 视图，未启用为 `null`）；v0.14 的 `session` 字段与原有顶层字段（`auto`、`allowChat`、`chatBranch`、`mode`、`decision`、`priority`、`cachePolicy`、`cacheLocked`、`pricing`、`judgePricing`、`paybackTurns`、`minSavingsTokens`、`judge`、`judgePolicy`、`switches`）全部保留。

Thunder 会话视图（`session.thunder`）含：`version`、`enabled`、`preset`、`engines`（三引擎 + `lanesLevel:'advisor'`、`advisoryOnly:true`、`hardPauseSupported:false`）、`taskId`、`taskStartedAt`、`paused`、`stopped`、`pauseReason`、`pauseCount`、`warnings`、`graceSteps`、`steps`、`outcome`、`budget`（`taskBudgetCny`、`mainSpentCny`、`judgeSpentCny`、`spentCny`、`limit`、`remainingCny`、`pct`、`overBudget`、`budgetGrantedCny`、`graceSteps`、`source`、`advisoryOnly:true`）、`totals`、`avoidedSpendEstimateCny`、`lastActual`、`menu`（`active`、`strategy`、`reason`、`schemaTokens`、`loaded[]`、计数等）、`lanes`（`mode:'advisor'`、`live:false`、`reason:'no-public-branch-api'`、`suggested`、`capsule`、`locked`）、`cacheRegression`（`tripped`、`locked`、`reason`、`at`、`trigger`、`baselineHitRate`、`afterHitRate`、`baselineContextTokens`、`lastHitRate`、`lastContextTokens`、`pending`、`changesObserved`）、`signals`、`ledgerLimit`、`ledger[]`、`latestDecision`、`controls`（各命令提示）。

`POST /smart-budget/auto` 在旧 body（`{auto}` / `{allowChat}` / `{sessionId,text}`）之外新增三种形态（都支持可选的 `sessionId` 选择会话）：

- `{ "thunder": "on" | "off" | "status" }`（也接受 boolean）：开启 / 关闭 Thunder 或只读查询；返回 `applied`、`enabled`、`engines`、`thunder` 快照（含 `session`）与 `session` 视图。`status` 不改状态（`applied:false`）。
- `{ "sessionId": "…", "thunderEngine": { "engine": "menu" | "lanes" | "stopLoss", "enabled": true } }`（也接受 `name` / `on`）：切换单个引擎并持久化；返回 `{applied, engine, enabled, engines, thunder}`。
- `{ "sessionId": "…", "thunder": { "action": "budget" | "continue-once" | "continue" | "replan" | "stop" | "outcome", "amount"?: number, "outcome"?: "succeeded" | "failed" | "unknown" } }`：对当前任务执行对应状态机动作；返回 `{applied, action, mode?, amount?, budget, decision, snapshot, session?}`。`amount` 必须为正数；`outcome` 只接受三个字面值。

> 请求体有 4096 字节上限；`sessionId` 指向的会话不存在或尚未 attach 时动作会被拒绝，不会新建会话。旧的 `{auto}` / `{allowChat}` / `{sessionId,text}` 分支行为不变。

**界面**：右下角「省钱小账本」面板只保留普通人能看懂的基础信息——少读了多少、合计净省多少、当前怎么省、上次小帮手建议有没有用上；组件仍每 2 秒轮询 `GET /smart-budget/auto`，点开时立刻刷新。底部 **「雷霆：省钱的“实验开关”」** 用一句大白话说明它只提醒、不压缩聊天；只有一个「打开试试 / 关掉，回到普通模式」按钮。开启后才显示当前任务估算花费/预算和暂停时的「继续一次 / 先停在这里」。三个引擎开关（按需给工具、缓存车道仅建议、原地打转提醒）、追加任务预算、继续本任务 / 重新规划 / 停止并保留会话收在默认折叠的「高级设置（不常用）」里；`outcome` 等更细的操作保留命令/API。后端未返回 Thunder 字段时开关和状态会按未开启显示。面板上所有金额都是插件按价目表估算的下界或静态估算，不是官方账单；详细账本/思考原文/单价请用 `thunder status`、`stats` 或 API。

## 为什么不再说「工具表只增不减」

旧版 README 把策略描述成「工具表只增不减 / 隐藏后不再放出」，这是错误的：真实的多话题长会话里，一次视频或桌面请求会让重型工具组永久留在表里，节省很快归零；而如果为了避免这一点每轮话题一变就缩表，工具 schema 一变，供应商的 prompt 前缀缓存就整段失效，省下的 schema token 可能远不够赔缓存重写的钱。

现在分成两层：

1. **`cachePolicy: 'safe'`（默认）**：首轮定表后锁定 schema 与预设，保住前缀缓存；需要变化时走显式操作。
2. **回本门槛**：即使是显式收窄，也要先证明省下的 schema token 能在预计剩余请求里赚回缓存重写的成本。

## 默认安全策略：`cachePolicy: 'safe'`

### 首轮：唯一一次自动决定

- 会话刚创建、还没有人类消息时，处于临时档位。首条真实消息的 hint judge 在发送前给出推理等级、可见工具组与会话预设建议；如果这一轮没有可用的 hint（例如没有停顿就直接发送、没有可用小模型、或自动推理关闭），首轮的工具组改由本地关键词规则分类决定，推理等级由本地规则决定，会话预设保持当前值（预设没有关键词兜底）。
- 首轮还没有可供复用的 prompt 前缀缓存，所以**不做回本检查**；仅当你显式把 `minSavingsTokens` 配成正数时，才额外检查这个数值下限。
- 接入时已有历史消息的会话（恢复、重新加载），在 attach 时就视为已锁定，不再自动改表。
- 首轮 hint 本身也受单一 judge gate 约束（`reasoning.judge: 'off'` 时不会调用，记录 `judge-off`）。
- 首轮的 effort 兜底小模型判定：默认 `safe + lockedJudge: 'rules'` 下**不会发起**。本轮结束时就会锁定，锁后 `rules` 又禁止再判定，发出去也只会被丢弃，所以不为它付费；只有 `lockedJudge: 'auto'` 才允许首轮与锁后的 effort-only 小模型路径。

### 首轮之后：锁定

- **工具 schema 锁定**：后续消息不按话题自动缩表或扩表。
- **会话预设锁定**：`autoPreset` 在 safe 下不再自动切换预设；hint 建议的 `mode` / `groups` 在锁定后永不自动应用。
- **默认不再调用小模型**：`reasoning.lockedJudge` 默认 `'rules'`。锁定后 hint judge 直接被 gate 跳过并记录 `safe-locked`；effort 只按本地规则 `ruleEffort` 与 `toolFloor` 计算。**在 safe 下 effort 兜底小模型判定从首轮起就不会发起**（首轮结束时就会锁定，锁后 `rules` 不允许再判定，提前付费只会被丢弃）；hint 在首轮发送前仍可运行。自动推理开启时也一样。
- **显式 opt-in 的 effort judge**：只有把 `reasoning.lockedJudge` 显式设为 `'auto'`，才允许 safe 下的小模型对 `effort` 做补充判定（首轮与锁定后均可；仍只在本地规则没把握、消息不短等条件下触发；锁后 hint 仍被跳过，`mode` / `groups` 仍不会在锁后自动应用，`decision.appliedMode: false`、`appliedGroups: false`）。它同样经过单一 gate 的每轮/每会话次数、冷却、派发前最坏成本预留硬预算与熔断检查。默认不会发生这类调用。
- **推理等级**：`effort` 不影响工具表，因此不破坏工具 schema 的前缀。自动推理开启时，本地规则按每条新消息更新 `lastEffortText` 节流的 effort；手动强制档位优先；自动推理关闭时不写 effort。
- 锁后不再用本地关键词分类去改工具表。

### 什么能打破锁定

只有显式操作、新会话，或你显式把策略改成 `dynamic`：

| 显式入口 | 行为 |
| --- | --- |
| `smart_budget` 工具 | 模型按需放出工具组（工具本身始终可见） |
| `/smartbudget minimal\|standard\|full\|auto\|off` | 手动固定档位、恢复自动选择或关闭预算 |
| 聊天模式开关 | 进入聊天预设（全部工具可见的 chat 分支），或退出并恢复进入前的预设 |
| 新会话 | 一个全新会话自然从首轮开始，不受旧会话锁定影响 |
| 配置 `cachePolicy: 'dynamic'` | 恢复旧的逐轮自动切换路径（见下文「dynamic」） |

### 同一 turn 内不切

- 自动决定只发生在**发送前**的 hint 阶段或首轮开始时。
- 显式切换如果发生在进行中的 turn 内（例如模型刚调用完 `smart_budget` 工具、或你在回合进行中执行了 `/smartbudget`），**不会立即改表**：它进入 `pendingManual`，在下一个人类 turn 开始前应用（统计里的 `deferredSwitches` 会计数）。当前 turn 余下的请求继续用旧工具表，不会中途打断自己的缓存前缀。
- `/smartbudget stats`（含空参数查询）总是立即返回，不排期。

### `dynamic`（仅用于对照或确有需要的场景）

`cachePolicy: 'dynamic'` 恢复旧行为：每轮根据 hint / 本地规则自动换工具组与预设，hint 立即生效，不设置 `cacheLocked`。judge 在未锁定路径上仍按单一 gate 的节流、冷却、去重、派发前最坏成本预留硬预算与熔断运行（因此 `lockedJudge: 'rules'` 在 dynamic 下不触发 `safe-locked`）。默认**不是**它。切换到 dynamic 会清空 hint 缓存并使在途旧判定失效。

## 切换回本门槛

切换工具表（收窄）会被网关住。成本模型按缓存计费口径计算，币种标签与单价来自 `pricing`（默认标签 CNY；单价按每 1M token）：

```text
delta       = max(0, cacheMissPerM - cacheHitPerM)
nonSchema   = max(0, contextTokens - oldSchemaTokens)
costOfSwitch = (nonSchema + newSchemaTokens) * delta / 1e6
savings      = paybackTurns * savedTokens * cacheHitPerM / 1e6
netBenefit   = savings - costOfSwitch
allowed      = savedTokens > 0 && netBenefit > 0
               （若 minSavingsTokens 是正数，还要求 savedTokens >= 该数）
```

变量含义：

- `oldSchemaTokens` / `newSchemaTokens`：切换前后可见工具的 schema 估算 token 数（工具名 + 描述 + 参数，按字符数 / 3.5 估算）。
- `savedTokens = oldSchemaTokens - newSchemaTokens`；只有在变小时才走门槛。
- `contextTokens`：切换前的上下文 token 数，**包含旧 schema**。优先读取宿主会话日志里上一条 `assistant/message` 的真实 usage（`agent.session.readEvents`），按宿主互斥桶口径取 `totalInputTokens = cache miss + cacheRead + cacheWrite`（`inputTokens` 只是未命中桶，不再重复减缓存，也不额外叠加 schema 估算）；拿不到真实 usage 时才退回历史消息字符数 / 3.5 + schema 估算。
- 为什么是 `nonSchema + newSchema`：工具表一变，旧前缀里的「上下文 + 旧 schema」本来能按缓存命中价计费，现在要按未命中价重读，多付 `delta × (nonSchema + oldSchema)`；新 schema 本身还是第一次出现，按未命中价全额计费 `newSchema × miss`。两项相加再除以 1e6，正好是 `(nonSchema + newSchema) × delta / 1e6`。
- `savings`：此后每个请求按命中价少付 `savedTokens × hit`，按 `paybackTurns` 个预计剩余请求计。
- 临界值：`breakEvenSavedTokens = floor((nonSchema + oldSchema) * delta / (paybackTurns * hit + delta)) + 1`；`delta = 0` 时为 0。

默认价（`cacheHitPerM: 0.2`、`cacheMissPerM: 2`、`outputPerM: 3`；`cacheWritePerM` 不参与本公式）、`paybackTurns: 8`、默认 `minSavingsTokens: 'auto'` 时的一个例子（无历史、初始 schema 3000 tokens）：

- 把 3000 收窄到 1500：`costOfSwitch = 1500 × 1.8 / 1e6 = 0.0027` 元，`savings = 8 × 1500 × 0.2 / 1e6 = 0.0024` 元，`netBenefit = -0.0003` 元 → **不允许**（临界值 1589 tokens）。
- 收窄掉 1600（新 1400）：成本 0.00252 元、收益 0.00256 元 → **允许**。
- 上下文已有 20,000 non-schema token、旧 schema 15,000、新 5,000：成本 `(20000 + 5000) × 1.8 / 1e6 = 0.045` 元，收益 `8 × 10000 × 0.2 / 1e6 = 0.016` 元 → **不允许**（临界值 18,530 tokens，通常不可能达到）。长会话里不要为了省一点 schema 频繁缩表，原因就在这里。

这些例子只是按默认配置做的算术演示，不是账单预测。

补充规则：

- **首轮不检查回本**（还没有缓存可破）；`cachePolicy: 'dynamic'` 不检查回本。
- safe 下被门槛拦下的切换**保留旧表**，不会退化成全量或更小的表；最近一次被拦原因在状态 `lastBlocked.reason` 里：`payback-not-met` / `below-min-savings` / `no-savings`。
- **放宽**（`savedTokens <= 0`，例如 `smart_budget` 放出工具组）不受门槛限制；预设选择、聊天模式切换、`/smartbudget off` 也不受门槛限制。
- `/smartbudget minimal|standard|full` 这类显式收窄同样过门槛；只有把 `minSavingsTokens` 配成 `0` 才完全绕过（不推荐在生产里这么做）。

### `minSavingsTokens` 的三种取值

| 取值 | 含义 |
| --- | --- |
| `'auto'`（默认） | 只按上面的回本模型判断：`netBenefit > 0` 才允许 |
| 正数 N | 在回本模型之上再要求 `savedTokens >= N`；首轮只检查这个数值下限 |
| `0` | **关闭门槛**：数值下限与回本检查都不生效（保留给旧行为/对照/测试）。在 `dynamic` 下则是旧规则：`0 < savedTokens < N` 时反而直接显示全量工具 |

### `paybackTurns`

预计剩余请求数，默认 `8`（取整到非负整数）。它是你对「这次切换后还会在类似上下文里发多少轮」的估计：调小更保守、更不愿意切；调大更愿意切，但后续会话不够长就会亏。safe 无法预知未来，所以用配置值，而不是每轮重估。

## 小模型判定：单一 gate、缓存与计费

- **触发**：输入框停顿约 350ms 后，client 向 `POST /smart-budget/auto` 发送 `{sessionId, text}`；插件只把当前输入文本（空白折叠归一化后）交给小模型，不读取对话历史作为 judge 输入。返回的 JSON 含 `mode` / `effort` / `groups`。hint 每次真实调用的输出上界固定 `maxTokens: 1024`。
- **自动推理开关为关时**：不写推理等级、不跑 hint judge；聊天模式是另一个分支，同样不跑小模型、不改工具表，只切到 chat 预设。
- **两种小模型判定**：hint 判定（草稿停顿后一次调用，可给出 mode/groups/effort）与 effort 兜底判定（本地规则没把握且消息不短时、由 `reasoning.judge: 'auto'` 允许的小模型补充）。两者都经过下面同一个 gate。默认 `safe + lockedJudge: 'rules'` 下，首轮发送前的 hint 仍可运行；effort 兜底在 safe 下从首轮起就不会发起。
- **`reasoning.judge` 的三种取值**：`'auto'`（默认）允许本地规则没把握时为 effort 追加小模型判定；`'rules'` effort 只用本地规则（未锁定/首轮前的 hint 仍可用）；`'off'` **关闭全部小模型判定**（hint 与 effort 都跳过，原因 `judge-off`）。
- **`reasoning.lockedJudge`**：`'rules'`（默认）让 safe 下的 hint 与 effort 都不调用小模型——锁后 hint 记录 `safe-locked` 跳过，effort 兜底判定在 safe 下从首轮起就不会发起；`'auto'` 仅显式 opt-in 时才在 safe 下允许 effort-only 判定（首轮与锁后均可，锁后 hint 仍跳过）。
- **单一 gate，hint 与 effort 共享计数**：`judgeCallsThisTurn`（每个即将到来的 turn）、`judgeCalls`（每会话）对真实的 hint / effort 调用合计。gate 按以下顺序检查并提前拒绝，拒绝会记入 `skips` / `skipCounts` / `lastSkip`（hint 请求返回 `skipped` 与 `reason`；effort 判定静默放弃，不阻塞发送）。POST 的跳过响应体**只有** `{ skipped, reason }`：`maxJudgePerSession` / `maxJudgePerTurn` 时 `skipped` 为 `'throttled'`，`judge-in-flight` 时 `skipped` 与 `reason` 都为 `'judge-in-flight'`，其余情况下 `skipped` 与 `reason` 相同。结构化 `detail`（例如 `maxJudgeCostPerSession` 的 `worstCaseCost` / `worstCaseInputTokens` / `worstCaseOutputTokens` / `spent` / `reserved` / `committed` / `maxJudgeCostPerSession` / `remaining` / `currency`）不在 POST 响应里，而是在随后 `GET /smart-budget/auto` 的 `judge.skips[]` / `judge.lastSkip.detail` 中：

  | 跳过原因 `reason` | 含义 |
  | --- | --- |
  | `mode-off` / `auto-off` / `chat-branch` | 预算模式关闭 / 自动推理开关关闭 / 处于聊天分支 |
  | `judge-off` | `reasoning.judge: 'off'`，关闭全部小模型判定 |
  | `forced-effort` | 该条消息手动强制了推理档位，不需要 effort 判定 |
  | `safe-locked` | safe 已锁定且 `lockedJudge` 不是显式 `'auto'`（默认行为） |
  | `maxJudgePerSession` | 已达每会话真实调用上限 |
  | `maxJudgePerTurn` | 已达本 turn 真实调用上限（hint 返回 `throttled`） |
  | `judge-in-flight` | 同一会话已有 hint 在途，不并发发起新的付费 hint |
  | `cooldown` | 本 turn 已发生真实调用，尚未过冷却间隔 |
  | `maxJudgeCostPerSession` | 每会话 judge 硬预算不足：上限为 `0`、已结算 `committed >= cap`，或 `committed + worstCaseCost > cap`；派发前即拒绝，不调用 `llm.stream` |
  | `circuit-breaker` | 熔断已锁存：ratio 熔断（`judge-cost-ratio-exceeded`）或实际成本超出预留上界（`judge-reservation-overrun`） |
  | `no-model` | 找不到可用的小模型（不是成本拦截，但同样记录为跳过） |

- **每轮上限** `reasoning.maxJudgePerTurn`（默认 `1`）：同一个「即将到来的 turn」内真实 hint 与 effort 调用合计最多 1 次；缓存命中不占此计数。`0` 表示不设每轮上限（其余 gate 仍然生效）。要让 hint 完全不运行，用 `reasoning.judge: 'off'` 或依赖默认 `safe` 锁定后的 `lockedJudge: 'rules'`。
- **每会话上限** `reasoning.maxJudgePerSession`（默认 `40`）：hint 与 effort 的真实调用共用一个会话级 `judgeCalls` 计数；到上限后 hint 返回 `skipped: 'throttled'`、`reason: 'maxJudgePerSession'`，effort 静默放弃；`0` 等价于不再允许任何新的真实调用；缓存命中不占预算。
- **冷却** `reasoning.judgeCooldownMs`（默认 `4000`）：同一个 turn 内已经发生过真实调用后，下一次真实调用至少间隔该毫秒数；`0` 关闭冷却。
- **在途、取代与不退款**：同一草稿的重复请求或新草稿不会并发发起第二个付费 hint。若该 turn 额度已用完，新草稿被每轮上限挡下（`maxJudgePerTurn` / `skipped: 'throttled'`）；若已达会话次数上限则被 `maxJudgePerSession` / `skipped: 'throttled'` 挡下；若仍有额度但已有 hint 在途，预检返回 `reason: 'judge-in-flight'`（`skipped` 同为 `'judge-in-flight'`）。在途标记与预算预留都不会泄漏：`presetFromHint` 用 `try/catch/finally` 包住真实 hint 调用，无论成功、解析失败、超时、抛异常还是 stale/scope 变化，`finally` 只在 token 匹配时清除 `state.judgeInFlight`，并幂等释放仍持有的预留（实际费用由 `recordJudge` 按 usage 记账）。`judgeHint` 内抛出的异常会被捕获并记入 `state.presetJudgeError`（`hint judge failed: ...`），HTTP 仍返回 200、正常返回 `skipped: 'no-model'` 并带 `error` 字段，不再作为 500 泄漏；之后同一会话可再次发起 hint。被新请求取代的旧回复按会话序号丢弃（`skipped: 'stale'`），**但它对应的真实调用已经发生：仍占用本轮/本会话调用名额、仍计入 token 与费用，不回滚预算、不退款**。缓存命中免费。
- **缓存与 scope** `reasoning.judgeCacheSize`（默认 `32`，LRU；`0` 关闭）：键由归一化文本、模型以及完整 scope 派生——**会话 id**、当前预设、可见工具组、`cachePolicy`、`locked` 状态、自动推理/聊天分支标记、手动强制 effort、上一条已提交用户消息、judge 模型与配置、judge 价格表、prompt 版本。因此缓存**不会跨会话复用**；相同文本在不同会话、不同预设/工具组/锁定状态、不同价格或 judge 配置下都不会命中。命中时复用结果、不发请求、成本为 0，只增加 `judgeCacheHits` 并在日志记一条零 token 的 `cached: true`（字段 `cached: true`、`ok: true`）。自动推理开关切换或预设切换会清空缓存并把 scope epoch 加一；旧 scope 的在途回答即便返回也会被丢弃（`skipped: 'stale'`）。最近日志条数由 `reasoning.judgeLogLimit`（默认 `20`）限制。
- **usage 计费入账**：每次**真实** judge 调用（hint 与 effort）都从返回的 usage 读取宿主互斥桶：`inputTokens` 只表示缓存未命中输入，`cacheReadTokens` 与 `cacheWriteTokens` 分开，合计 `totalInputTokens = inputTokens + cacheReadTokens + cacheWriteTokens`，另有 `outputTokens`、`totalTokens`。兼容旧的 `promptTokens` 形状：此时 `miss = max(0, prompt − cacheRead − cacheWrite)`。若供应商没有返回 usage，才退化为按字符数 / 3.5 估算（计为未命中输入与输出）。实际记账优先用真实 usage（没有 usage 才用估算）；若这次实际成本超过派发前为它预留的最坏成本上界（说明 provider 的用量超出了 `maxTokens` 或输入字节推导的上界），会记 `reservationOverrun` 并立即锁存熔断（见下文「成本上限」与「熔断」）。失败、超时的真实尝试也计数并记日志（`ok: false`），并按返回的 usage 或字符估算入账；一个 token 都没有返回、响应为空等情况下估算可能接近 0，不代表供应商不会收费。
- **价格**：`pricing`（默认标签 `CNY`，每 1M token：命中 `cacheHitPerM: 0.2`、未命中 `cacheMissPerM: 2`、缓存写 `cacheWritePerM: 2`、输出 `outputPerM: 3`）。`cacheWritePerM` 未配置时回退到 `cacheMissPerM`。判定费用另可被 `reasoning.judgePricing` **部分覆盖**，未填字段继承主 `pricing`；`currency` 默认继承主表；`cacheWritePerM` 缺省取 judge 自己的 `cacheMissPerM`，否则回退主 `cacheWritePerM`。公式：

  ```text
  judgeCost = (missInputTokens   * missPrice
             + cacheReadTokens   * judgePrice.cacheHitPerM
             + cacheWriteTokens  * judgePrice.cacheWritePerM
             + outputTokens      * judgePrice.outputPerM) / 1e6
  ```

  例如让 judge 用自己的低价（其余继承主表）：

  ```yaml
  reasoning:
    judgePricing:            # 只覆盖要改的字段
      cacheMissPerM: 0.5
      cacheHitPerM: 0.05
      outputPerM: 1.5
  ```

  这只是**按你配置的静态价表做的估算**，不是你的实际账单：插件不会读取 provider 账单，也没有接入峰谷/时段折扣价；请按你所用 provider 的真实价格覆盖 `pricing` / `reasoning.judgePricing`。如果只想对 `judge` 做覆盖，不要去改 `pricing`（那会同时改变回本门槛与运行时节省估算）。

- **运行时会话账本（保守下界）**：每个 pre-step 观察到的隐藏 schema token 记入 `schemaSavedTokens` 并累加到 `schemaSavings`（状态字段 `schemaSavingsCny`）：`隐藏 schema 估算 token × 主模型 cacheHitPerM`。这是有意的**保守下界**：假设你真的省掉了这些 schema token 且它们本来就能按缓存命中价计费，未验证宿主缓存是否命中，也没把首轮/每次切换的重写成本、供应商峰谷价算进来。同时真实 judge 调用的成本累计进 `judgeCost`。于是：`netBenefit = schemaSavings − judgeCost`；`profitable` 仅在 `netBenefit > 0 && schemaSavings > 0` 时为真。**它只说明「按静态价表，保守估算的 schema 节省是否盖过 judge 估算开销」，不代表真实账单一定更省，更不是对供应商实际收费的承诺。**
- **成本上限：派发前最坏成本预留硬上限** `reasoning.maxJudgeCostPerSession`（默认 `0.05`，单位与 judge 价表 `reasoning.judgePricing.currency` 一致，默认 `CNY`）。`0` 表示拒绝全部真实 judge 调用（不是不限）。每次真实调用派发前先估算最坏成本：hint 的输出上界固定 `maxTokens: 1024`，effort judge 的输出上界是 `reasoning.maxJudgeTokens`（默认 `8`）；输入上界 `judgeInputTokenBound(prompt) = prompt 的 UTF-8 字节数 + 256`（`JUDGE_INPUT_OVERHEAD_TOKENS`，按字节而非字符，保守覆盖多字节文本）；最坏输入单价取 judge 价表中 `max(cacheHitPerM, cacheMissPerM, cacheWritePerM)`；`worstCaseCost = (inputBound × worstInputRate + maxOutputTokens × outputPerM) / 1e6`。派发前做原子预留（`state.judgeReservations`、`judgeReservedCost`、`judgeReservedPeak`）：`committed = spent + reserved`（`spent` 即已结算 `judgeCost`，`reserved` 即在途预留合计）；若 `cap === 0`、`committed >= cap` 或 `committed + worstCaseCost > cap + 1e-12`，就不调用 `llm.stream`，记 `reason: 'maxJudgeCostPerSession'`。并发 hint/effort 以及同一 turn 的多次调用共享同一会话预算，不会重复花同一笔额度；调用结束后幂等释放预留，按实际 usage（无 usage 时按字符估算）计入 `judgeCost`。若实际 usage 成本超过为该次调用预留的上界（provider 超出 `maxTokens` 或输入字节推导的上界），记 `reservationOverrun` 并立即锁存熔断（reason `'judge-reservation-overrun'`），此后本会话不再发起新的真实 judge。因此这是一个「**按最坏成本预留；预算不足不会开始调用；实际记账优先用真实 usage；超出预留上界会熔断**」的硬上限——它依赖 provider 遵守 `maxTokens` 与返回的 usage，不是数学上绝对不可能超支的承诺。该上限只覆盖 judge 费用，不覆盖主模型费用。
- **熔断**：有两类锁存原因，锁存后本会话不再发起真实 judge 调用，后续跳过原因记 `circuit-breaker`（缓存命中仍免费可用）。没有运行时的「解除熔断」接口或命令：只能换新会话或重载插件/进程后重新开始。
  1. **成本/节省比例**（`reasoning.judgeCostRatioLimit`，默认 `0.5`；`reasoning.judgeBreakerMinCalls`，默认 `3`，非负整数）：只有真实调用达到观察窗 `judgeCalls >= judgeBreakerMinCalls`、至少经过 1 个 pre-step（`steps > 0`）、且已有正的保守 schema 节省（`schemaSavings > 0`）后，才评估 `judgeCost > schemaSavings × judgeCostRatioLimit`；满足就锁存 `{tripped: true, reason: 'judge-cost-ratio-exceeded', at, judgeCost, schemaSavings, ratioLimit, allowedSpend, judgeCalls, minCalls}`（`allowedSpend = schemaSavings × ratioLimit`）。零 schema 节省时（例如首个 effort-only 调用、首轮尚未隐藏任何 schema）不会因此立刻锁存。`judgeBreakerMinCalls: 0` 允许从第 1 次真实调用起（且已有正节省、经过 pre-step 时）评估；`judgeCostRatioLimit: 0` 表示观察窗满足后任何正成本都会触发。由于 `schemaSavings` 是保守下界，比例熔断可能比真实账单口径更早触发。**硬预算从第一通起就生效，是主要安全网**；比例熔断只是第二道观察窗。
  2. **超出预留上界**（`reason: 'judge-reservation-overrun'`）：见上一条成本上限。实际 usage 成本高于该次预留上界即立即锁存，不受观察窗限制；锁存对象含 `judgeCost`、`actualCost`、`reservedCost`、`schemaSavings`、`ratioLimit`、`allowedSpend` 等字段（不含 `judgeCalls` / `minCalls`，这两个字段只在比例熔断的锁存对象里）。
- **与基准报告 `vsFull.netSavingsCny` 的区别**：基准里的 `vsFull.netSavingsCny` 是对「离线模拟的 full 总费用 − 策略总费用（主请求模拟费含缓存重写罚金 + judge 模拟费）」的对照；运行时会话的 `netBenefit` 是保守下界的隐藏 schema 价值减去实际/估算的 judge 成本。两个数口径不同，不要互换或相加，也都不是供应商账单。
- **在哪里看**：`/smartbudget stats` 显示 judge 规范桶（真实调用次数（含 hint/effort）、miss/缓存读/缓存写/输出/总输入 token、成本与 judge 价表及来源）、schema 节省（按 cache-hit 下界的保守估算）、净收益、熔断状态、最近跳过与跳过计数、缓存命中、每轮/每会话上限、`lockedJudge`、冷却，以及 `cost cap`、`breaker min calls` 和 `小模型预算 judge budget (worst-case reservation)` 行（`spent + reserved / max`、`committed`、`available`、`peak reserved`、`active reservations`、`overruns`）。`GET /smart-budget/auto` 返回顶层 `judgePricing` 与 `judgePolicy`（`maxJudgePerTurn`、`maxJudgePerSession`、`lockedJudge`、`maxJudgeCostPerSession`、`judgeCostRatioLimit`、`judgeBreakerMinCalls`、`judgeCooldownMs`、`cacheSize`、`logLimit`），其 `judge` 对象（`judgeSummary`）含：`calls`、`hintCalls`、`effortCalls`、`inputTokens`（未命中桶）、`missInputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`outputTokens`、`totalInputTokens`、`totalTokens`、`cost`、`judgeCost`（与 `cost` 同值）、`currency`、`pricing`、`mainPricing`、`priceSource: 'configured-static'`、`schemaSavedTokens`、`schemaSavings`、`netBenefit`、`profitable`、`accountingBasis`、`circuitBreaker`、`skips`、`skipCounts`、`lastSkip`（含结构化 `detail`）、`lastDispatchAt`、`lockedJudge`、`maxJudgeCostPerSession`、`judgeCostRatioLimit`、`judgeBreakerMinCalls`、`judgeCooldownMs`、`cacheHits`、`maxJudgePerTurn`、`maxJudgePerSession`、`cacheSize`、`reservedCost`、`reservedPeak`、`budget`、`log`、`hintLog`。其中 `budget = { currency, maxCost, spent, reserved, committed, available, activeReservations, peakReserved, reservationOverruns, reservationOverrunCost }`：`spent` 是已结算 judge 成本（`judgeCost`），`reserved` 是当前在途预留合计，`committed = spent + reserved`，`available = max(0, maxCost − committed)`，`peakReserved` 是观察到的在途预留峰值，`reservationOverruns` / `reservationOverrunCost` 记录实际 usage 超出预留上界的次数与超出金额；`reservedCost` / `reservedPeak` 分别是 `budget.reserved` / `budget.peakReserved` 的别名。没有 `sessionId` 时 `judge` 为 `null`。输入框的「判定」标签展示模型输出、选择与判定优先级；其判定面板还显示「小模型计费与本会话账本（插件按静态价表自算，非宿主账单）」：累计隐藏 tokens 与保守节省、小模型花费、净收益盈亏、熔断、最近跳过，并列出「小模型预算」行（最坏预留硬上限、已用、在途预留、可用、峰值、在途数；超出过预留时追加次数与金额）和观察窗状态（`calls / judgeBreakerMinCalls`，未达观察窗时显示观察中）。chip 在熔断或 `calls > 0 && netBenefit < 0` 时追加「熔断」/「亏损」标记。
- **计数口径**：`/smartbudget stats` 与 `GET /smart-budget/auto` 的 `switches.count` 统计所有**实际生效**的计划/预设变更，**包括首轮首次建立计划**（所以正常会话首轮后 `count` 至少为 1）；被回本门槛拦下或延后的切换不混入 `count`，单独记在 `switches.blocked` / `switches.deferred`（`pending` 为排队中的显式切换）。基准报告里的 `switches.schema` / `switches.preset` 统计的是**中途切换（首轮不算）**，与运行时 `switches.count` 口径不同，不要直接对比。
- **失败开放**：judge 超时、无可用小模型、解析失败、hint 调用抛异常都不阻塞发送；safe 锁后工具表保持不变；首轮则由本地规则兜底。hint 异常会被捕获并记入 `state.presetJudgeError`（`hint judge failed: ...`），HTTP 返回 200 与 `skipped: 'no-model'`、`error`；在途标记与预留由 `finally` 清理，之后可再次发起 hint。失败原因会记在状态与 judge 日志里（`GET /smart-budget/auto` 的 `decision.error` 与 `judge.log` 可见）；`log` 默认 `false`，此时只写入状态、不打印宿主 warn，需要终端或宿主日志排查时设 `log: true`。

## 界面与命令

- **自动推理**（输入框开关）：开（默认）时插件按每条新消息写推理等级，并在未锁定/允许的路径上运行 hint judge；关时完全不写 effort、不跑 hint judge。即使开关为开，默认 `safe + lockedJudge: 'rules'` 下 effort 兜底从首轮起就不会发起，锁定后 hint 也不再调用小模型（见「默认安全策略」）。每次开关切换都会使自动推理策略 epoch 递增；切换前已发出、切换后才返回的 effort 判定会被丢弃，不会写入 effort。开关位置保存在插件自己的设置文件里（默认 `~/.dsh/storages/smart-budget/settings.json`，可用环境变量 `DSH_SMART_BUDGET_SETTINGS_FILE` 覆盖），不写你的 `cordis.patch.yml`。
- **聊天模式**（独立分支开关）：进入 chat 预设并展示全部工具，不运行 judge、不隐藏工具组；退出时恢复进入前的预设（没有则 `standard`）。它是显式操作，在 turn 进行中同样排期到下一个人类 turn。
- **省钱小账本（右下角 chip，原「判定」）**：组件每 2 秒自动请求一次 `GET /smart-budget/auto`，每次点开面板还会立刻再请求一次最新数据（点外面或 Esc 关闭）。面板只回答普通人最关心的四件事：①「少读多少」卡显示每轮隐藏的工具 schema tokens 与按 cache-hit 下界折算的每步估算（`hiddenTokens × mainPricing.cacheHitPerM / 1e6`）；②「合计净省」卡显示累计少读省下（`schemaSavings`）减去小帮手（小模型 judge）实际花费（`judgeCost`），还没请过它时明确显示花费为 0；③「它现在怎么帮你省」三行：自动换挡与工具包、哪些工具组的说明没给模型看（含中文组名和是否已固定）、动脑程度及由谁决定（小帮手/本地规则/你手动锁定/默认）；④ 有记录时显示「上一次小帮手的建议」：模式、动脑程度、工具组各自是「已用上」还是「只是建议」（只认真实写入的 `appliedMode`/`effortApplied`/`appliedGroups`），出错时显示原因。最下面有一条「钱怎么算」：少读的保守下界 − 小帮手实际花费，静态价目表估算，不是账单；`chip` 仍只在净亏或熔断时有简单标记（已暂停小帮手 / 有点亏 / 约省 ¥…）。详细调用拆分、思考原文、单价、最坏预留预算、熔断、跳过统计和 Thunder 完整账本不再放在主面板，改用命令/API 查看。
- **`smart_budget` 工具**（始终可见）：模型在发现缺少某组工具时调用它放出工具组（`groups` 或 `tier`）。safe 下：turn 空闲时放宽立即获准；若调用发生在进行中的 turn 内，工具表变更进入 `pendingManual`，从**下一个人类 turn** 开始生效（返回文本为 `Deferred to the next turn: …`，`deferredSwitches` 加一），本 turn 余下请求继续用旧表；同一调用里传的 `effort` 仍立即生效。带 `tier` 的收窄属于显式收窄，同样要过回本门槛，被拦下时保留旧表并在返回里注明原因。
- **`/smartbudget`**：

  | 用法 | 作用 |
  | --- | --- |
  | `/smartbudget` 或 `/smartbudget stats` | 立即返回：当前档位、可见/隐藏组与估算 token、累计隐藏 schema tokens 与保守节省下界、拦截计数、推理等级、judge 规范桶（miss/缓存读/缓存写/输出/总输入）与成本、judge 价表与来源、净收益与熔断状态、跳过原因、缓存命中、`lockedJudge`/冷却、cost cap/breaker min calls、最坏成本预留预算（spent/reserved/max/committed/available/peak/active/overruns）、cachePolicy/锁定状态/切换与延后计数 |
  | `/smartbudget minimal` / `standard` / `full` | 显式固定档位（`pinned`）；safe 下收窄要过回本门槛，放宽直接生效 |
  | `/smartbudget auto` | 恢复自动选择（清除固定计划；在 safe 下重新按锁定规则开始） |
  | `/smartbudget off` | 本会话关闭预算，全部工具组可见 |

- **Thunder（opt-in，默认关闭）**：`/smartbudget thunder on|off|status`、任务预算 / 继续 / 停止 / outcome / 引擎开关、`thunder_router` 工具、判定面板内的 Thunder 紧凑区与 `GET`/`POST` 增量字段，见上文「Thunder 预设」。旧的顶层命令行为不变；顶层 `stats` 不打印 Thunder 摘要（用 `thunder status`）。

## 安装

本包是 `"private": true` 的仓库内分发插件，**不发布 npm**，所以没有 `npm install dsh-smart-budget` 这种安装方式。请用下面任一种：

1. **从 GitHub Release 安装 v1.1.0（当前版，DSH 0.4）**：从 [v1.1.0 Release](https://github.com/shijinke114514/dsh-smart-budget/releases/tag/v1.1.0) 下载 `dsh-smart-budget-1.1.0.tgz`，再交给 DSH 的插件安装流程 / 本机插件管理器（见第 2 条）。也可在本目录执行 `pnpm pack` 自行打包。源仓库是 `shijinke114514/dsh-smart-budget`；[`market/entry.yml`](market/entry.yml) 的 tarball 已指向 v1.1.0 的 Release 资产。**旧用户注意**：`v1.0.0-thunder.1` 的 Release 与 `dsh-smart-budget-1.0.0-thunder.1.tgz` 仅留给 DSH 0.3，不要在 DSH 0.4 上安装。
2. **本机插件管理器**：选择 `dsh-smart-budget-1.1.0.tgz` 安装即可。本版包含实验性 opt-in Thunder 预设，默认关闭。

- 包内已带 `index.js`、`thunder.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`README.md`、`CHANGELOG.md`、`GUIDE.md`、`docs/THUNDER_API_AUDIT.md`、`LICENSE`，不需要构建步骤。
- 兼容范围以 `package.json` 的 `engines.dsh` 为准（当前 `^0.4.0-rc.1`，即 **仅 DSH 0.4.0-rc.1 及以上**）。
- 版本历史与升级注意事项见 [`CHANGELOG.md`](CHANGELOG.md)。从 DSH 0.3 的旧版本升级，请先看 v1.1.0 与历史 v1.0.0-thunder.1、v0.11.0–v0.14.0 条目里的口径与默认行为变化；v1.1.0 新增的是 DSH 0.4 兼容，不改变 Thunder 默认关闭的策略。
- **验证范围**：50 项离线测试全部通过——`node --test test/*.test.mjs` **50/50 pass**（`thunder.test.mjs` 32，含 4 项新增 DSH 0.4 契约；`client-04-compat.test.mjs` 3；`benchmark.test.mjs` 7；`auto-switch`、`budget`、`cache-policy`、`accounting-contract`、`judge-budget`、`judge-hardening`、`package`、`preset` 8 个文件各 1 项）。`test/benchmark-report.json` 含 10 个场景（A–J），这些行为测试与基准都是离线测试、离线假 host 与离线模拟。另在隔离 `DSH_HOME` 的临时 web profile 用安装版 DSH 0.4.0-rc.1 冷启动成功，带认证 GET `/smart-budget/auto` 返回 200，POST Thunder 开关后 GET 状态相应变化并可关闭；该冒烟只覆盖版本接纳、apply 与开关，**不覆盖真实桌面会话的 usage 读取、事件顺序、工具切换与界面交互**。Thunder 的 API 审计见 [`docs/THUNDER_API_AUDIT.md`](docs/THUNDER_API_AUDIT.md)。

### 在插件配置里启用

`cordis.patch.yml` 已经用 `insert` 挂上 `smart-budget`（`name: dsh-smart-budget`）。要覆盖默认配置，在插件配置处传入同名键即可（未传的键用默认值；非法值回退默认）。所有配置都在插件装配时读取一次。

## 配置项与默认值

| 配置键 | 默认值 | 说明 |
| --- | --- | --- |
| `cachePolicy` | `'safe'` | `'safe'`：首轮后锁定 schema/预设，显式操作或 `dynamic` 才可能重评。`'dynamic'`：旧的逐轮自动切换。其他值按 `'safe'` 处理 |
| `minSavingsTokens` | `'auto'` | `'auto'`：只按回本模型；正数：额外要求至少省这么多 schema token；`0`：关闭门槛与回本检查 |
| `paybackTurns` | `8` | 预计切换后还能用上这份节省的请求数（非负整数）；用于回本模型 |
| `pricing.currency` | `'CNY'` | 币种标签（只用于显示/记录，不做汇率换算） |
| `pricing.cacheHitPerM` | `0.2` | 每 1M 缓存命中输入 token 的静态估算价 |
| `pricing.cacheMissPerM` | `2` | 每 1M 未命中输入 token 的静态估算价 |
| `pricing.cacheWritePerM` | `2` | 每 1M 缓存写输入 token 的静态估算价；未配置时回退到 `cacheMissPerM`（**v0.11.0 新增**） |
| `pricing.outputPerM` | `3` | 每 1M 输出 token 的静态估算价（judge 未单独覆盖时也按它算输出） |
| `reasoning.judge` | `'auto'` | `'auto'`：effort 本地规则没把握且消息不短（≥30 字符）时可追加一次小模型 effort 判定（受 gate 约束）；`'rules'`：effort 只用本地规则（未锁定时的 hint 仍可用）；`'off'`：**关闭全部小模型判定**（hint 与 effort 都跳过，`judge-off`） |
| `reasoning.lockedJudge` | `'rules'` | safe 下的判定策略。`'rules'`（默认）：锁后 hint 记录 `safe-locked` 跳过；effort 兜底判定在 safe 下从首轮起就不会发起；`'auto'`：显式 opt-in，允许 safe 下 effort-only 小模型判定（首轮与锁后均可，仍过 gate、最坏成本预留预算与熔断检查），锁后 hint 仍跳过；`mode`/`groups` 在锁后都不会被自动应用 |
| `reasoning.judgePricing` | `{}`（继承主 `pricing`） | judge 独立价表的局部覆盖（**新增**）：`currency`、`cacheHitPerM`、`cacheMissPerM`、`cacheWritePerM`、`outputPerM`；缺省字段继承主表，`currency` 默认继承主表，`cacheWritePerM` 缺省取 judge 的 `cacheMissPerM` 否则回退主 `cacheWritePerM`。与主表同样只是静态估算 |
| `reasoning.maxJudgePerTurn` | `1` | 同一个即将到来的 turn 内真实 hint + effort judge 调用合计上限（共享 `judgeCallsThisTurn`）；缓存命中不占计数；`0` 表示不设每轮上限 |
| `reasoning.maxJudgePerSession` | `40` | 每会话真实 judge 调用合计上限（hint 与 effort 共享 `judgeCalls`）；到上限后 hint 返回 `skipped: 'throttled'`（`reason: 'maxJudgePerSession'`），effort judge 静默放弃；`0` 等价于不再允许新的真实调用；缓存命中不占预算 |
| `reasoning.maxJudgeCostPerSession` | `0.05` | 每会话 judge 最坏成本预留硬上限（币种随 `reasoning.judgePricing.currency`，默认 `CNY`）。每次真实调用派发前先原子预留最坏成本（hint 输出上界 1024 tokens，effort 输出上界 `maxJudgeTokens`，输入上界为 prompt UTF-8 字节数 + 256，输入单价取 judge 价表三项中的最大值）；`committed = 已结算 + 在途预留`，上限为 `0`、`committed >= cap` 或 `committed + worstCaseCost > cap` 时不发起调用（`maxJudgeCostPerSession`）；结束时幂等释放并按真实 usage 记账，实际成本超出预留上界则记 `reservationOverrun` 并熔断。`0` 表示拒绝全部真实 judge 调用，不是不限；只覆盖 judge 费用，不覆盖主模型费用；依赖 provider 遵守 `maxTokens`/usage |
| `reasoning.judgeCostRatioLimit` | `0.5` | 比例熔断阈值：只有真实调用达到 `judgeBreakerMinCalls`、至少 1 个 pre-step、且 `schemaSavings > 0` 时，才评估 `judgeCost > schemaSavings × ratioLimit`，满足则锁存熔断（`judge-cost-ratio-exceeded`），本会话内不再真实调用；零 schema 节省不会因此锁存；`0` 表示观察窗满足后任何正成本都会触发 |
| `reasoning.judgeBreakerMinCalls` | `3` | **v0.13.0 新增**：比例熔断观察窗，非负整数。真实 judge 调用 `judgeCalls` 达到该值后，才在存在正 `schemaSavings` 时开始评估 `judgeCost > schemaSavings × ratioLimit`；`0` 允许从第 1 次真实调用起评估。不影响硬预算 `maxJudgeCostPerSession`（从第一通就生效），也不放宽 `judge-reservation-overrun` |
| `reasoning.judgeCooldownMs` | `4000` | **新增**：同一 turn 已发生真实 judge 调用后，下一次真实调用的最小间隔毫秒数；`0` 关闭冷却 |
| `reasoning.judgeCacheSize` | `32` | 按「scope + 归一化文本 + 模型」做 LRU 去重，命中免费且不发请求；`0` 关闭。scope 含会话/预设/工具组/策略/锁定/开关/强制档位/上一条已提交用户消息/judge 配置/价格/prompt 版本，无跨会话复用；开关或预设切换清缓存并 bump epoch |
| `reasoning.judgeLogLimit` | `20` | 会话状态/接口里保留的最近 judge 日志条数（`judge.log` / `hintLog`；`skipCounts` 仍累计） |
| `reasoning.maxJudgeTokens` | `8` | 仅用于本地规则触发的单字 effort 兜底 judge（`askJudge`）的 `maxTokens`，同时是它的最坏成本预留输出上界；hint judge 固定用 `1024`，不受此项影响 |
| `reasoning.judgeModel` | `''` | 指定 judge 模型；空串表示从当前 provider 的目录自动挑小模型（flash/lite/mini/small/nano/tiny/turbo）；模型计入缓存 scope，切换后旧条目不会命中 |
| `reasoning.mode` | `'auto'` | `'off'` 关闭推理等级选择 |
| `reasoning.autoSelect` | `true` | 自动推理开关的默认位置（之后可在界面切换并存到设置文件） |
| `reasoning.defaultEffort` | `'low'` | 默认推理等级 |
| `reasoning.minEffort` | `'low'` | 推理等级下限 |
| `reasoning.toolFloor` | `'low'` | 使用工具时的推理等级下限（`deepseek-flash` 没有 `medium`，`medium` 下限会落到 `high`，谨慎调高） |
| `mode` | `'auto'` | 工具预算模式：`'auto'` 由首轮判定/档位决定；也可写成某个档位名固定住（`minimal`/`standard`/`full`）；`'off'` 关闭预算、全部工具可见 |
| `initialTier` | `'standard'` | 分类前的起始档位；`standard` 只保留 `search` |
| `autoPreset` | `true` | 是否允许首轮按 hint 选会话预设；safe 锁定后不再自动切 |
| `tiers` | 见下 | 档位定义：`minimal: []`、`standard: ['search']`、`full: ['search','office','motion','desktop','team','routine']` |
| `groups` | 见 `index.js` | 工具分组（`match` / `keywords` / `exclude` 等）；可增删组 |
| `neverHide` | `[]` | 永不隐藏的工具名（组内核选项见 `index.js`） |
| `strictness` | `'standard'` | `'loose'` / `'standard'` / `'strict'`；只有 `'strict'` 会拦截相同工具 + 相同参数的重复调用（防轮询死循环），其余两档不拦截 |
| `repeatLimit` | `2` | 配合 `strictness: 'strict'`：同一工具相同参数重复超过该次数即拦截（`repeatExempt` 里的工具除外） |
| `log` | `false` | 是否打印加载/分类/失败等宿主 warn 日志；默认 `false` 时失败只写入状态与 judge 日志（`GET /smart-budget/auto` 的 `decision.error` 与 `judge.log` 可见），设为 `true` 才打印宿主 `warn` |

一个覆盖价格与 judge 预算的配置示例（保持默认 `safe`；只有在确有必要时才显式切 `dynamic` 做 A/B 对照）：

```yaml
# 在你的 profile / cordis 配置的插件项里（键名与插件配置一致）
cachePolicy: safe
pricing:
  currency: CNY
  cacheHitPerM: 0.2
  cacheMissPerM: 2
  cacheWritePerM: 2       # 缓存写单价，未配则回退 cacheMissPerM
  outputPerM: 3
paybackTurns: 8
minSavingsTokens: auto
reasoning:
  judge: auto              # effort 兜底允许小模型；不想用任何小模型改为 'off'
  lockedJudge: rules       # 默认：safe 下 effort 兜底从首轮起不发起，锁后 hint 也跳过；显式 'auto' 才允许 effort-only judge
  maxJudgePerTurn: 1
  maxJudgePerSession: 40
  maxJudgeCostPerSession: 0.05   # 每会话 judge 最坏成本预留硬上限（0 = 拒绝全部真实调用），不是主模型预算
  judgeCostRatioLimit: 0.5       # 达到观察窗且有正 schema 节省后：judgeCost > 保守 schema 节省 × 0.5 时熔断
  judgeBreakerMinCalls: 3        # 比例熔断观察窗：至少 3 次真实 judge 调用后才评估；硬预算始终从第一通生效
  judgeCooldownMs: 4000          # 同一 turn 两次真实调用的最小间隔（0 = 关闭）
  judgeCacheSize: 32
  judgePricing:                  # judge 独立价表的局部覆盖；不写则继承 pricing
    cacheMissPerM: 0.5
    cacheHitPerM: 0.05
    cacheWritePerM: 0.5
    outputPerM: 1.5
```

> 注：`pricing` 与 `reasoning.judgePricing` 都可只覆盖部分字段，其余取默认/继承。价格是**静态的成本估算与门槛计算输入**，不影响供应商实际扣费；插件不会读取账单，也未接入峰谷/时段折扣价。从 v0.10.x 升级时，新增的 `reasoning.*` 字段会按上表默认值补齐。

Thunder 的配置集中在 `thunder` 键下（`enabled`、`engines`、`taskBudgetCny`、`ledgerLimit`、`menu`、`lanes`、`stopLoss`），默认值见上文「Thunder 命令与配置」表。默认 `thunder.enabled: false`，不改变上表任何默认行为；示例：

```yaml
thunder:
  enabled: false            # opt-in；也可用 /smartbudget thunder on 开启并持久化
  taskBudgetCny: 0.5        # 仅当前任务有效
  stopLoss:
    budgetWarnRatio: 0.8
    budgetPauseRatio: 1     # 只请求暂停（advisory），不会硬停
```

## 基准：可复现的离线对照

`test/benchmark.mjs` 是**完全离线、确定性的模拟**，不需要网络、API key 或真实模型调用；A–F 由假 host 与脚本化的假 `llm.stream` 驱动真实插件代码路径（`apply` → hint 路由 `/smart-budget/auto` → `observe` → `setPlan` / `reindex` → 工具 `restrict`，以及 judge gate、缓存、usage 计费与熔断）；G–J 是 Thunder 的纯离线模型、回放与对账（G 的菜单为策略函数 + 请求模型估算，H 用 `ThunderRuntime` 公开方法做脚本回放，I 调 `simulateLaneRouting` 纯函数，J 对账脚本化混合账本与安全模式回退）。**所有数字都是模型化的估算费用，不是真实 provider 账单，也不是线上 A/B，也不衡量回答质量；G–J 没有真实宿主切换车道或硬停。** 报告的唯一事实来源是仓库里的 [`test/benchmark-report.json`](test/benchmark-report.json)；本文不手工维护会随重生成而漂移的具体数字；下方「基准快照：v1.1.0（当前报告）」由 `test/benchmark-report.json` 直接渲染生成，重跑 benchmark 后以报告为准（重跑后需同步刷新该快照）。

### 复现命令

先定位 DSH 使用的 Node 可执行文件（`DSH_NODE_EXECUTABLE`，在 DSH 的 bash 环境里通常已设置；Electron 以 `ELECTRON_RUN_AS_NODE=1` 运行）：

```sh
cd plugins/dsh-smart-budget
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" test/benchmark.mjs        # 生成报告
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test test/benchmark.test.mjs   # 校验基准与报告口径
```

v1.1.0 的基准（`meta.version: 6`）已定稿在 `test/benchmark-report.json`（`meta.scenarioCount: 10`，插件版本 1.1.0；由 `test/benchmark.mjs` 离线重新生成，请勿手改数字）：A–F 是 v0.14.0 起沿用的同一组脚本化长会话，每个场景对照 `full` / `safe` / `dynamic` 策略，覆盖轻任务开场话题多变（A）、重工具开场长期轻任务（B）、重复同一提问的锁定与本地 hint 缓存（C）、昂贵 judge 下的最坏成本硬预算与价表覆盖（D）、首通即被硬预算拒绝的极小预算（E）、以及 `lockedJudge: 'auto'` 的 effort-only 观察窗（F）。G–J 仍是自 v1.0.0 起的 Thunder 离线场景（`meta.thunder.ids`）：G 能力菜单 vs v0.14 分组基线（`meta.scenariosSummary.G` 的 `full` / `groupsSafe` / `groupsDynamic` / `menu` 四行 + `menuDecision` / `thresholds` / `fallbacks`）、H 无进展止损的离线脚本回放（`H.rows` 的 `off` / `warnOnly` / `pauseStop` / `pauseContinue`）、I 缓存车道离线模拟（`I.rows` 的 `dynamic` / `safe` / `lane` + `verdict`）、J 菜单 + 车道规划 + 止损 + judge 的混合对账（`J.totals` / `J.reconciliation` / `J.strategies` / `J.fallback`）。场景的具体轮数、脚本与假设写在报告的 `meta.scenarios` / `meta.assumptions` 与生成器里，以报告文件为准。v1.1.0 没有新增模型切换、上下文压缩或计费引擎；它是 DSH 0.4 兼容版，费用口径仍是静态价表下的离线估算。

### 怎么读报告

1. **先看 `meta`**：确认 `simulated` / `offline` / `network: false` 之类的模拟声明、`meta.version`、场景清单与假设（新增 `meta.thunder`：`ids: [G,H,I,J]`、`live:false`、`lanesLive:false`）。报告是离线模拟（合成 trace / 假 host / 纯模型），不是线上 A/B，不是真实账单，也不衡量回答质量。
2. **看各场景自己的 `strategies`**：`full` 是参考基线；`safe` 是默认策略（首轮之后锁定，默认 `lockedJudge: 'rules'` 后不再有真实 judge 调用，相关轮次记为 `safe-locked` 跳过）；`dynamic` 是对照路径（仍逐轮自动切换，hint judge 在 gate 与熔断约束下运行）。
3. **看 schema 与切换代价**：`schema` 给出可见/隐藏 schema token 与节省百分比（只是账面 token，不等于费用）；`tokens` / `cost` 给出模拟主请求费、缓存重写额外 miss 与 judge 费。
4. **看 `judge`**：真实调用次数、因 gate 跳过/缓存命中的次数与费用。默认 `safe` + `lockedJudge: 'rules'` 下 effort 兜底从首轮起就不会发起，锁后 hint 也零调用；这是设计结果，不是「省了 judge 费用」的营销口径；dynamic 的调用数与费用按脚本、最坏成本预留与熔断结果读。
5. **最后看 `vsFull` / `payback`**：`vsFull.netSavingsCny` 是同一模拟场景下策略总费用与 full 总费用之差（含 judge 与重写罚金）；正负都如实报告。`payback` 的 `paybackTurn` / `paidBack` / `everPaidBack` 说明模拟中何时追平以及结束时是否仍净省。
6. **Thunder 场景（G–J）看各自的结构，不与 A–F 的总费用直接横比**：G 看四行策略（`full` / `groupsSafe` / `groupsDynamic` / `menu`）与 `menuVsFullDeltaCny`、`menuDecision`（`toolsTotal` / `hideableSchemaTokens` / `menuSchemaTokens` / `netSchemaTokens` / `directSavingsCny` / `extraStepEstimateCny`）、`thresholds`、`breakEvenNetSchemaTokens`、`fallbacks`，并把 `succeededTasks` 与费用一起读（脚本里 `groupsSafe` 只有 5/10 成功）；H 看 `rows[].policy` 的 `chargedSteps` / `warningEvents` / `pausedEvents` / `continues` / `falseStops` 与 `avoidedSpendEstimateCny`（单列，`avoidedIncludedInTotals:false`；`applied:true` 只是状态机接受了策略，`advisoryOnly:true`、`live:false`）；I 看 `rows` 与 `verdict`，但 `live:false`、`advisorOnly:true`、`reason:'no-public-branch-api'`，`accepted` 是脚本策略接受的模拟 handoff 次数；J 看 `totals`、`reconciliation`（`balanced` / `mainDeltaCny` / `judgeDeltaCny` / `duplicateAttempts` / `duplicatesRejected` / `actualKeys` / `ledgerEntries`）、`strategies`（`lanes.live:false`、`stopLoss.advisoryOnly:true`、`stopLoss.succeeded` 是脚本标记）与 `fallback`（菜单引擎关闭的 `group-fallback` 安全模式核对）。其中 I 修正前缀归属后 `lane` 只胜过原地 `dynamic`、仍贵于 `safe`（`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`regression:true`、`laneBenefitVsSafeCny:-0.105161`），不能据此宣称车道最省；G–J 全部 `simulated` / `offline`，`network:false`、`live:false`。
7. 报告字段以 `test/benchmark-report.json` 的实际键名为准；`node -e` 或任意 JSON 查看器都可直接读。若这里的描述与报告键名不一致，以报告与生成器为准。

<!-- BENCH-SNAPSHOT:START -->
### 基准快照：v1.1.0（当前报告）

v1.1.0 的离线基准直接取自 [`test/benchmark-report.json`](test/benchmark-report.json)：`meta.version: 6`、`meta.scenarioCount: 10`、`meta.pluginVersion: 1.1.0`（插件 `index.js` 268363 bytes，sha256 `d72c890487ca3dffd045dc4b883d55d666f8b7b77ff74bbd131bab2262f59749`）、`simulated/offline/network: true/true/false`（报告 `test/benchmark-report.json` 为 946550 bytes，sha256 `c609d027ed390b9e3a2ac025d9b81141cf3c71666298fc685c1f39c9c999f6bf`）；`meta.turns: 24` 是基准脚本的主轮数，10 个场景各自的轮数见各表。`meta.thunder.ids: ['G', 'H', 'I', 'J']`、`live: false`、`lanesLive: false`。**A–F 是离线假 host + 脚本化假模型的模拟估算（真实插件代码路径在进程内运行）；G–J 是纯离线 Thunder 模型 / 回放 / 对账（G 的菜单为纯策略函数与离线请求模型估算，H 由 `ThunderRuntime` 公开方法驱动，I 是 `simulateLaneRouting` 纯函数，J 是脚本化账本对账）——全部不是真实 provider 账单，不是线上 A/B，也不代表真实宿主切换了车道或发生了硬停。** 真实 host 仅额外验证了隔离临时 web profile 的冷启动、加载与 HTTP 开关，不替代完整真实桌面会话验收。A–F 所有策略的 `reservationOverruns` 均为 0。**I 已按修正后的前缀归属模型重算：`safe` 锁定会保持其前缀缓存命中（92.5510%），`lane` 只胜过原地 `dynamic`、仍贵于 `safe`（`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`regression:true`）。**

#### A–F：缓存策略与 judge（同一脚本，v0.14.0 起沿用）

| 场景（轮数） | 策略 | 模拟总费用 | 其中 judge | vsFull 净节省 | netCostDeltaPct | judge 真实调用 | 跳过 / 熔断 / 本地 hint 缓存命中 |
|---|---|---:|---:|---:|---:|---:|---|
| A 轻任务开场 · 话题多变（24 轮） | `full` | 0.389014 | 0.000000 | 0 | 0% | 0 | — |
| A 轻任务开场 · 话题多变（24 轮） | `safe` | 0.199812 | 0.001730 | +0.189201 | +48.636% | 1（hint 1 / effort 0） | `safe-locked` ×23 |
| A 轻任务开场 · 话题多变（24 轮） | `dynamic` | 0.993828 | 0.040529 | −0.604814 | −155.474% | 23（hint 23 / effort 0） | `maxJudgeCostPerSession` ×1 |
| B 重工具开场 · 长期轻任务（18 轮） | `full` | 0.260093 | 0.000000 | 0 | 0% | 0 | — |
| B 重工具开场 · 长期轻任务（18 轮） | `safe` | 0.261921 | 0.001828 | −0.001828 | −0.703% | 1（hint 1 / effort 0） | `safe-locked` ×17 |
| B 重工具开场 · 长期轻任务（18 轮） | `dynamic` | 0.490743 | 0.005349 | −0.230650 | −88.680% | 3（hint 3 / effort 0） | `circuit-breaker` ×19；熔断已锁存（`judge-cost-ratio-exceeded`） |
| C 重复同一提问 · 锁定后不付费 + 本地 hint 缓存（8 轮） | `full` | 0.154704 | 0.000000 | 0 | 0% | 0 | — |
| C 重复同一提问 · 锁定后不付费 + 本地 hint 缓存（8 轮） | `safe` | 0.058081 | 0.001735 | +0.096624 | +62.457% | 1（hint 1 / effort 0） | `safe-locked` ×7 |
| C 重复同一提问 · 锁定后不付费 + 本地 hint 缓存（8 轮） | `dynamic` | 0.058081 | 0.001735 | +0.096624 | +62.457% | 1（hint 1 / effort 0） | 本地 hint 缓存命中 ×7 |
| D 全量工具 · 昂贵 judge + 硬 worst-case 预算（8 轮） | `full` | 0.204215 | 0.000000 | 0 | 0% | 0 | — |
| D 全量工具 · 昂贵 judge + 硬 worst-case 预算（8 轮） | `safe` | 0.224535 | 0.020320 | −0.020320 | −9.950% | 1（hint 1 / effort 0） | `safe-locked` ×7 |
| D 全量工具 · 昂贵 judge + 硬 worst-case 预算（8 轮） | `dynamic` | 0.333695 | 0.129480 | −0.129480 | −63.404% | 8（hint 6 / effort 2） | `maxJudgeCostPerSession` ×2 |
| E 极小硬预算 · 首通 worst-case 即被拒绝（0 次付费 judge）（4 轮） | `full` | 0.113957 | 0.000000 | 0 | 0% | 0 | — |
| E 极小硬预算 · 首通 worst-case 即被拒绝（0 次付费 judge）（4 轮） | `safe` | 0.038742 | 0.000000 | +0.075215 | +66.003% | 0（hint 0 / effort 0） | `maxJudgeCostPerSession` ×1；`safe-locked` ×3 |
| E 极小硬预算 · 首通 worst-case 即被拒绝（0 次付费 judge）（4 轮） | `dynamic` | 0.074976 | 0.000000 | +0.038981 | +34.207% | 0（hint 0 / effort 0） | `maxJudgeCostPerSession` ×6 |
| F 重工具开场 · lockedJudge=auto（effort-only 观察窗）（10 轮） | `full` | 0.178642 | 0.000000 | 0 | 0% | 0 | — |
| F 重工具开场 · lockedJudge=auto（effort-only 观察窗）（10 轮） | `safe` | 0.181165 | 0.002523 | −0.002523 | −1.412% | 4（hint 1 / effort 3） | `safe-locked` ×9 |
| F 重工具开场 · lockedJudge=auto（effort-only 观察窗）（10 轮） | `dynamic` | 0.248080 | 0.005349 | −0.069438 | −38.870% | 3（hint 3 / effort 0） | `circuit-breaker` ×10；熔断已锁存（`judge-cost-ratio-exceeded`） |

口径：`总费用 = mainCny + rewritePenaltyCny + judgeCny`；`vsFull.netSavingsCny = full 总费用 − 该策略总费用`（含 judge 与重写罚金），正数为模拟中更便宜、负数为更贵；`netCostDeltaPct` 为该净节省相对 full 总费用的百分比，正数表示总费用低于 full、负数表示高于 full。`judge 真实调用` 是实际发起的 hint/effort 小模型调用次数（括号内为 hint / effort 拆分），本地缓存命中与 gate 跳过不计费、不算真实调用；跳过原因见最后一列与报告 `judge.skipCounts` / `judge.skips[].detail`。`payback`（`paybackTurn` / `paidBack` / `everPaidBack`）、每轮明细（`perTurn`）与 judge 明细（`judge.callsDetail`）请直接读报告；本表只是摘要，不替代报告。

**场景与覆盖口径**：

- **默认配置用于 A/B/C 等未覆盖的场景**：`maxJudgeCostPerSession: 0.05`、`judgeBreakerMinCalls: 3`、`judgeCostRatioLimit: 0.5`、`lockedJudge: 'rules'`、`maxJudgeTokens: 8`；主模型与默认 judge 价表为 `CNY` 每 1M：hit 0.2 / miss 2 / write 2 / out 3。A（24 轮，轻任务开场话题多变）、B（18 轮，重工具开场长期轻任务）、C（8 轮，重复同一提问）使用默认配置。
- **D（8 轮，昂贵 judge + 硬 worst-case 预算）**：为演示高输入价下的 worst-case 准入，把 `maxJudgeCostPerSession` 覆盖为 **0.25**（默认 0.05 下首通 hint 的 worst-case 约 0.129 CNY 都放不下），并把 `judgePricing` 覆盖为 miss 20 / hit 2 / write 20 / out 60（主模型价不变）。D `safe` 付 1 次 hint（0.020320）；D `dynamic` 有 8 次真实调用（hint 6 / effort 2，judge 0.129480），另有 2 次 hint 因 `committed + worstCaseCost > cap` 被预算拒绝；D safe 与 dynamic 的 `schemaSavings` 均为 0（零节省不触发 ratio 熔断，也永不锁存 ratio），judge 费用纯亏，相对 full 分别净亏 −0.020320 / −0.129480。**cap 0.25 是场景覆盖值，不是插件默认。**
- **E（4 轮，极小硬预算）**：把 `maxJudgeCostPerSession` 压到 **0.001**，hint 与 effort 的 worst-case 都超过 cap，全部在派发前被拒绝：`safe` 1 次 hint + 3 次 `safe-locked`，`dynamic` 6 次（4 hint + 2 effort）都是 `maxJudgeCostPerSession`；safe/dynamic 真实调用均为 0、`reservedPeak = 0`、judge 费用 0。E 的正净收益（+0.075215 / +0.038981）来自首轮规则隐藏 schema（`schemaSavings` 0.0231432 / 0.0218900），**不是 judge 的功劳**。cap 0.001 同样是覆盖值。
- **F（10 轮，`lockedJudge: 'auto'` 的 effort-only 观察窗）**：只把 `lockedJudge` 改为 `'auto'`，其余默认。`safe` 在首轮 1 次 hint 之外，第 8/9/10 轮锁定后仍由 effort-only 路径各付费调用 1 次（共 4 次：hint 1 / effort 3，judge 0.002523；锁后 hint 仍计 9 次 `safe-locked`）；F `safe` 的 `schemaSavings` 为 0，即使 calls=4 ≥ minCalls=3 也不会锁存 ratio。F `dynamic` 与 B `dynamic` 一样在第 3 次真实调用入账后锁存比例熔断。

**熔断与两套口径**：

- B `dynamic` 与 F `dynamic` 都在第 3 次真实调用入账后锁存 `judge-cost-ratio-exceeded`（`judgeCalls=3 >= judgeBreakerMinCalls=3`，窗口 `schemaSavings=0.006162`、allowedSpend 0.003081、judgeCost 0.005349），之后 hint 以 `circuit-breaker` 跳过（B 19 次、F 10 次）；A/D 的 `dynamic` 未触发 ratio 熔断，A 由硬预算拒 1 次、D 由硬预算拒 2 次，其余由状态门控决定。
- **B `dynamic` 的 `schemaSavings=0.0215892`，judge-only `netBenefit=+0.0162402`**（0.0215892 − 0.005349）；F `dynamic` 的 `schemaSavings=0.0215276`，judge-only `netBenefit=+0.0161786`。但两者相对 full 的 `vsFull.netSavingsCny` 仍为负（B −0.230650、F −0.069438），因为重写罚金（B 0.24689、F 0.09745）更高；本表的「vsFull 净节省」用的是后者，两套口径不要混用。
- A `dynamic` 的 `everPaidBack=true` / `paybackTurn=1` 只表示模拟早期曾转正，期末仍净亏 −0.604814（重写罚金 0.698150、17 次 schema 切换）；A `safe` 与 C（safe/dynamic）期末净正，`paybackTurn=1`。C `dynamic` 另有本地 hint 缓存命中 ×7（不是 provider 调用），所以与 C `safe` 费用相同。

#### G–J：Thunder 离线场景（全部 `simulated=true`、`offline=true`、`network=false`、`live=false`）

**G 能力菜单（10 步混合任务；103 个工具的 fixture，扣除始终可见的 `smart_budget` / `thunder_router` 后 102 个可隐藏工具）**

| 策略 | 模拟总费用 | main / extraStep / judge / cachePenalty（CNY） | 每任务平均 schema tokens（合计） | 请求数（任务 + 元步骤） | 缓存命中率 | 任务成功 |
|---|---:|---|---:|---:|---:|---:|
| `full`（基线） | 0.183124 | 0.183124 / 0 / 0 / 0 | 39966（399660） | 10 | 89.5930% | 10/10 |
| v0.14 分组 · `safe` 锁定 | 0.074949 | 0.073194 / 0 / 0.001755 / 0 | 11037（110370） | 10 | 88.8083% | 5/10 |
| v0.14 分组 · `dynamic` | 0.320817 | 0.077055 / 0 / 0.017689 / 0.226073 | 14660.6（146606） | 10 | 24.5705% | 10/10 |
| Thunder 能力菜单（离线模拟） | 0.177777 | 0.0319054 / 0.0360428 / 0 / 0.1098288 | 1794.3（52034） | 29（10 + 19） | 60.0693% | 10/10 |

- `menu` 行是纯策略函数 + 离线请求模型的估算（29 次请求 = 10 个任务步 + 19 个元步骤：9 次本地搜索、9 次 load、1 次 drop；10 次前缀切换），不是真实请求日志。它的总费用 0.177777 比 `full` 0.183124 低 0.005347（`menuVsFullDeltaCny: -0.005347`），但比 v0.14 `safe` 锁定分组 0.074949 更贵；而在该脚本里 `safe` 锁定分组只记 5/10 任务成功（后续步骤需要的工具被锁在组外），菜单记 10/10。**费用与脚本成功率要一起读**，G 不衡量真实回答质量，也不构成「菜单一定更省」的结论。
- `menuDecision`：`mode:'menu'`、`reason:'ok'`、`applied:true`、`toolsTotal:102`、`hideableSchemaTokens:39643`、`menuSchemaTokens:180`、`netSchemaTokens:39463`、`directSavingsCny:0.0631408`、`extraStepEstimateTokens:320`、`extraStepEstimateCny:0.00096`、`minTools:6`、`source:'character-estimate+static-price'`。`thresholds` 另给出 `maxLoadedTools:8`、`paybackTurns:8`、`shippedDefaultEnabled:false`、`optIn:true`；`breakEvenNetSchemaTokens:600`。
- `fallbacks`（均 `applied:false`）：`thunderOff` → `mode:'off'`、`reason:'thunder-off'`；`menuEngineOff` → `mode:'group-fallback'`、`reason:'menu-engine-off'`；`ptcOnly` → `reason:'ptc-only'`；`tooFewTools` → `reason:'too-few-tools'`（5 个工具）。这些验证的是策略函数的回退，不代表真实宿主切换。

**H 无进展止损（8 个任务的离线脚本回放：4 个重复同一失败检索 + 4 个表面安静但第 5 步给出新证据并成功的对照任务）**

| 策略（policy） | 模拟总费用 | chargedSteps | 成功任务 | pausedEvents | warningEvents | continues | falseStops | avoidedSpendEstimateCny（单列，不计入总费用） |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `off`（只记账） | 0.372 | 60 / 60 | 4/8 | 0 | 0 | 0 | 0 | 0 |
| `warnOnly`（只警告） | 0.372 | 60 / 60 | 4/8 | 0 | 12 | 0 | 0 | 0 |
| `pauseStop`（建议暂停即停手） | 0.1488 | 24 / 60 | 0/8 | 8 | 12 | 0 | 4 | 0.2232 |
| `pauseContinue`（暂停 + 用户 `continue-once`） | 0.2232 | 36 / 60 | 4/8 | 12 | 20 | 8 | 0 | 0.1488 |

- 单步模型价 `stepCostCny: 0.0062`，计划共 60 步（`plannedSteps: 60`）；`off` / `warnOnly` 都花 0.372。`warnOnly` 记 12 次警告但不减少步数；`pauseStop` 的少花（0.1488，24 步，`skippedStepsEstimate: 36`）以脚本假设「用户收到建议后停手」为前提，且把 4 个最终会成功的对照任务也停了（`falseStops: 4`、`falseStopRateOfAllTasks: 0.5`、`succeededTasks: 0`）；`pauseContinue` 在暂停后由用户 `continue-once`（`continues: 8`、`pausedEvents: 12`、`warningEvents: 20`）花 0.2232、36 步，记为 4/8 成功、`falseStops: 0`。**`applied:true` 只表示状态机接受了策略，`advisoryOnly:true`；没有任何真实硬停发生。**
- `avoidedSpendEstimateCny` 是反事实的「预计避免」：`pauseStop` 0.2232、`pauseContinue` 0.1488；四行 `avoidedIncludedInTotals:false`、汇总 `avoidedEstimateIsSeparate:true`，它**没有**被计入 `totalCny` / `mainCny`。四行 `ledgerReconciliationDeltaCny: 0`（`actualKeys` 60/60/24/36，`ledgerEntries` 76/88/60/92）。

**I 缓存车道（12 轮 = 3 个主题 × 4 轮；`simulateLaneRouting` 纯函数，仅建议 / 离线模拟）**

| 策略 | 模拟总费用 | 输入 tokens | cacheRead / cacheMiss | 缓存命中率 | switches | handoffs（accepted） |
|---|---:|---:|---:|---:|---:|---:|
| `dynamic`（原地切换，每次整段前缀 miss） | 0.4296 | 203640 | 0 / 203640 | 0.0000% | 11 | 0（0） |
| `safe`（首轮锁定 schema，前缀保持缓存命中） | 0.143211 | 361860 | 334905 / 26955 | 92.5510% | 0 | 0（0） |
| `lane`（多前缀 + 握手胶囊，仅建议） | 0.248372 | 203800 | 100860 / 102940 | 49.4897% | 3 | 3（3） |

- 修正前缀归属后的离线结果：`lane`（0.248372、49.4897% 命中）只胜过原地 `dynamic`（0.4296、0% 命中），**仍比 `safe` 锁定（0.143211、92.5510% 命中）贵**：`laneBenefitVsDynamicCny: 0.181228`、`laneBenefitVsSafeCny: -0.105161`、`laneCheaperThanDynamic: true`、`laneCheaperThanSafe: false`、`bestStrategy:'safe'`、`regression:true`、`false:false`、`falsePositive:false`。`regression:true` 表示 `lane` 总费用高于 `safe`（`safe` 首轮锁定 schema 后保持同一前缀、持续命中缓存），**不能宣称车道最省或比安全策略便宜**。
- `advisorOnly:true`、`live:false`、`reason:'no-public-branch-api'`；没有真实会话被创建、停放或切换。报告自己说明 `accepted:3` 是脚本策略接受的模拟 handoff 次数，**不是宿主实测**；`regression` / `bestStrategy` 等同样只是离线模型检查。这是这组静态假设（80 token 握手胶囊等）下的离线模型结果，不能推断线上一定更快或更省。

**J 三合一混合任务（23 轮：菜单 + 车道规划 + 止损 + judge 的离线对账）**

| 组成 | 模拟费用（CNY） | 计费请求 / 步数 | 说明 |
|---|---:|---|---|
| 能力菜单 menu | 0.0327032 | 9 个计费请求 | mode `menu`，applied true，simulated true |
| 缓存车道 lane 规划 | 0.213062 | 9 个计费轮次，3 次切换，3 次 handoff | advisor-only，`live:false`，`reason:'no-public-branch-api'`，仅用于对账 |
| 无进展止损 stopLoss | 0.0248 | 4 个计费步，跳过 1 步，pausedEvents 1，continues 1，warnings 2 | `pause+continue-once`，advisory only |
| judge | 0.00307 | 1 次模拟调用 | 离线对账脚本建模的一次 judge 用量（`J-judge-route-check`），不是运行时 Thunder 真的发起了 judge 调用；正常 Thunder 运行时旧 hint/effort 判定被 `thunder-menu` / `thunder-mode` 跳过或拒绝 |
| **合计** | **0.2736352**（main 0.2705652 + judge 0.00307） | settleEntries 23，ledgerEntries 35，actualKeys 23 | reconciliation.balanced: true，errors: 0 个 |

- `reconciliation.balanced: true`、`errors: []`、`mainDeltaCny: 0`、`judgeDeltaCny: 0`、`expectedMainCny == ledgerMainCny == 0.2705652`、`expectedJudgeCny == ledgerJudgeCny == 0.00307`、`actualMainCountedOnce: true`、`actualJudgeCountedOnce: true`、`duplicateAttempts: 2`、`duplicatesRejected: 2`（重复 usage key 被拒绝）、`settleEntries: 23`、`actualKeys: 23`、`ledgerEntries: 35`。
- `totals.avoidedSpendEstimateCny: 0.0062` 与 `ledgerAvoidedEstimateCny: 0.0062` 单列，`avoidedIncludedInTotals: false`、`avoidedSeparate: true`，不计入 `totalCny`；`stopLoss.avoidedSpendEstimateCny` 同为 0.0062。车道部分 `live:false`、`advisorOnly:true`、`mode:'multi-prefix-lane-plan'`、`switches:3`、`handoffs:3`、`savingVsDynamicCny:0.082138`；其「实际结算」只是对账用的模拟 lane-plan 用量，不是真实分支缓存。止损 `policy:'pause+continue-once'`、`advisoryOnly:true`、`chargedSteps:4`、`skippedSteps:1`、`pausedEvents:1`、`continues:1`、`warnings:2`、`succeeded:true`（脚本标记，不是插件自动判成功）。
- `fallback`（菜单引擎关闭的新 `ThunderRuntime`）：`mode:'group-fallback'`、`reason:'menu-engine-off'`、`applied:false`、`engineMenuEnabled:false`、`safeMode:true`、2 轮、`schemaTokens:11037`、`totalCny:0.0292372`（main 0.0292372 / judge 0）、`ledgerEntries:5`、`actualKeys:2`、`reconciled:true`、`errors:[]`。这是离线回退检查，不是真实预设运行。

#### 历史快照：v0.12.0（仅作历史对照，不代表 v1.1.0）

以下是 v0.12.0 时从报告读取的快照（单位 `CNY`，`meta.version: 4`、`meta.scenarioCount: 4`、`simulated/offline/network: true/true/false`）。**是离线假 host + 脚本化假模型的模拟估算，不是真实 provider 账单，也不是线上 A/B。** 它对应的计费是 v0.12.0 的 judge 实现（无最坏成本预留、首次超比例即熔断），与 v0.14.0 的行为不同，不能当作 v0.14.0 的基准；重跑 benchmark 后数字可能变化，一切以报告文件为准。

| 场景（轮数） | 策略 | 模拟总费用 | 其中 judge | vsFull 净节省 | netCostDeltaPct | judge 真实调用 | 跳过 / 熔断 / 本地 hint 缓存命中 |
|---|---|---:|---:|---:|---:|---:|---|
| A 轻任务开场 · 话题多变（24 轮） | `full` | 0.389014 | 0.000000 | 0 | 0% | 0 | — |
| A 轻任务开场 · 话题多变（24 轮） | `safe` | 0.199812 | 0.001730 | +0.189201 | +48.636% | 1 | `safe-locked` ×34 |
| A 轻任务开场 · 话题多变（24 轮） | `dynamic` | 0.790973 | 0.003478 | -0.401959 | -103.328% | 2 | `circuit-breaker` ×33；熔断已锁存（`judge-cost-ratio-exceeded`） |
| B 重工具开场 · 长期轻任务（18 轮） | `full` | 0.260093 | 0.000000 | 0 | 0% | 0 | — |
| B 重工具开场 · 长期轻任务（18 轮） | `safe` | 0.261921 | 0.001828 | -0.001828 | -0.703% | 1 | `safe-locked` ×21；熔断已锁存（`judge-cost-ratio-exceeded`） |
| B 重工具开场 · 长期轻任务（18 轮） | `dynamic` | 0.261921 | 0.001828 | -0.001828 | -0.703% | 1 | `circuit-breaker` ×21；熔断已锁存（`judge-cost-ratio-exceeded`） |
| C 重复同一提问 · 锁定后不付费 + 本地 hint 缓存（8 轮） | `full` | 0.154704 | 0.000000 | 0 | 0% | 0 | — |
| C 重复同一提问 · 锁定后不付费 + 本地 hint 缓存（8 轮） | `safe` | 0.058081 | 0.001735 | +0.096624 | +62.457% | 1 | `safe-locked` ×7 |
| C 重复同一提问 · 锁定后不付费 + 本地 hint 缓存（8 轮） | `dynamic` | 0.058081 | 0.001735 | +0.096624 | +62.457% | 1 | 本地 hint 缓存命中 ×7 |
| D 全量工具 · 昂贵 judge → 熔断器（8 轮） | `full` | 0.204215 | 0.000000 | 0 | 0% | 0 | — |
| D 全量工具 · 昂贵 judge → 熔断器（8 轮） | `safe` | 0.224535 | 0.020320 | -0.020320 | -9.950% | 1 | `safe-locked` ×13；熔断已锁存（`judge-cost-ratio-exceeded`） |
| D 全量工具 · 昂贵 judge → 熔断器（8 轮） | `dynamic` | 0.224535 | 0.020320 | -0.020320 | -9.950% | 1 | `circuit-breaker` ×13；熔断已锁存（`judge-cost-ratio-exceeded`） |

口径：`总费用 = mainCny + rewritePenaltyCny + judgeCny`；`vsFull.netSavingsCny = full 总费用 − 该策略总费用`（含 judge 与重写罚金），正数为模拟中更便宜、负数为更贵；`netCostDeltaPct` 为该净节省相对 full 总费用的百分比，正数表示总费用低于 full、负数表示高于 full。`judge 真实调用` 是实际发起的 hint/effort 小模型调用次数，缓存命中与 gate 跳过不计费、不算真实调用。场景 D 通过 `reasoning.judgePricing` 单独提高 judge 价目来演示昂贵 judge 触发熔断，覆盖值见报告的 `pricing` 与场景说明。`payback`（`paybackTurn` / `paidBack` / `everPaidBack`）以及每轮明细（`perTurn`）、judge 明细（`judge.callsDetail`）请直接读报告；本表只是摘要，不替代报告。**以上口径同样适用于上面的当前快照（A–F 表）；本节的 v0.12.0 旧数字仅作历史对照，不代表 v1.0.0-thunder.1。**
<!-- BENCH-SNAPSHOT:END -->

### 旧数字的处置

早期文档的「实测省 58% / 约 90% 费用」来自更早版本的**单次简单任务 A/B（2 次请求）**：该数据只描述那一次简单任务，**未计入 judge 费用、未计入缓存机会成本**，不能外推到多轮/多话题/重工具会话，**不是普遍保证**，已不再作为本插件的宣传结论。v0.10.0 文档中的基准数字对应旧计费口径（judge 输入被重复扣缓存、每轮都调用 judge），与 v0.11.0 起使用的互斥桶计费、默认锁定后不调用小模型不可直接比较；v0.12.0 的历史快照也不代表当前版本；请以当前 `test/benchmark-report.json` 为准。

自 `v1.0.0-thunder.1` 起报告包含 G–J 场景（G 能力菜单、H 无进展止损离线回放、I 缓存车道离线模拟、J 菜单 + 车道规划 + 止损 + judge 的混合对账），v1.1.0 沿用这组场景并离线重生成，它们与 A–F 一样是离线模拟：G 的菜单取舍是策略函数 + 请求模型估算，H 是 `ThunderRuntime` 脚本回放（`advisoryOnly:true`），I 是 `simulateLaneRouting` 纯函数（`live:false`，仅建议），J 是脚本化账本对账与安全模式回退（`stopLoss.succeeded` 只是脚本标记，其中 judge 0.00307 为脚本建模的模拟用量，不是运行时 Thunder 的 judge 调用）；**不代表真实宿主发生了硬停、真实会话切换了车道，也不是真实 provider 账单**。其中 I 修正前缀归属后的结论是：`lane` 仅胜过原地 `dynamic`，仍贵于 `safe` 锁 schema（`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`regression:true`、`laneBenefitVsSafeCny:-0.105161`）；不能把 I 当作车道在线上更省的证据。

## 已知限制与不保证

- 基准是**模拟**：离线假 host、合成 trace 与脚本化 judge JSON / usage；数字是模型化的估算费用，不是实际账单，也不衡量回答质量。真实命中率、缓存 TTL/计费策略、工具表内容、消息长度都会改变结果。**v1.1.0 的真实 host 冒烟只验证了临时 web profile 冷启动、插件加载与 HTTP 开关，不是完整真实桌面会话的端到端验收。**
- **是否净省因会话而异**：`safe` 首轮锁定的工具集合适时，后续请求少带 schema；首轮锁得偏宽则整个会话都带着那份 schema。`dynamic` 为了追话题频繁改表，可能付出远高于 schema 节省的缓存重写罚金。judge 成本与是否调用取决于 `lockedJudge`、gate、缓存与熔断；即使默认锁后不再调用，也不构成「一定比 full 便宜」的保证。
- **运行时账本是保守估算，不是账单**：`schemaSavings` 按隐藏 schema 估算 token × 主模型缓存命中价计算下界，未验证宿主是否真的命中缓存，也未计入重写成本、峰谷价与供应商实际计费规则；`judgeCost` 按静态 `pricing` / `judgePricing` 估算，未接入 provider 实时价目、峰谷折扣或账单。`profitable` / `netBenefit` 只表示这组静态假设下的盈亏，不代表真实已省金额。
- **比例熔断基于保守节省**：`judgeCostRatioLimit` 的熔断把 `schemaSavings`（按 cache-hit 下界估算，不是账单）与 judge 估算成本比较，因此可能在真实账单尚未亏损时就触发，从而放弃后续可能更有价值的判定。v0.14.0 起比例熔断只在真实调用达到 `judgeBreakerMinCalls`（默认 3）、至少经过 1 个 pre-step 且 `schemaSavings > 0` 后才评估；零 schema 节省时不会因比例熔断立刻锁存，此时由最坏成本预留硬预算兜底。熔断（`judge-cost-ratio-exceeded` 或 `judge-reservation-overrun`）一旦锁存，本会话内不再发真实 judge，**没有运行时清除入口**，只能开新会话或重载插件；它只影响插件内的小模型判定，不影响主模型请求。
- **硬预算按最坏成本预留，不是绝对不可能超支**：`maxJudgeCostPerSession` 在派发前按最坏成本原子预留，预算不足就不会开始调用；完成后按实际 usage 记账（优先真实 usage）。但上界与记账都依赖 provider 遵守 `maxTokens` 与 usage 报告：若实际 usage 成本超过预留上界（provider 超出 `maxTokens` 或返回超出字节推导的输入 tokens），插件会把超出部分如实入账并记 `reservationOverrun`，随即以 `judge-reservation-overrun` 熔断，本会话之后不再发新 judge。因此它是带超支熔断的 hard worst-case 预算，不是对 provider 行为的绝对保证。另：该预算只覆盖 judge 费用，不覆盖主模型费用。
- **真实宿主 usage 读取**：回本门槛的 `contextTokens` 与主模型 usage 优先读宿主会话事件里 `assistant/message` 的 `data.usage`；宿主版本不提供该事件/字段时退回字符估算。插件不读取也不依赖宿主的 `costMeter`（不保证存在）。
- **价格是静态配置**：`pricing` / `judgePricing` 不含峰谷价、实时价目表或供应商账单同步；默认价只是参考，估错会连带影响回本判断、最坏成本预留与熔断。
- **真实宿主验证边界**：v1.1.0 的行为验证主要来自 50 项离线测试、离线假 host 与离线模拟；另外在隔离 `DSH_HOME` 的临时 web profile 用安装版 DSH 0.4.0-rc.1 冷启动，确认插件加载、GET `/smart-budget/auto` 200 及 Thunder 开关持久化/撤销。真实桌面端会话内的 usage 读取、事件顺序、预设应用、工具表切换与浮层交互仍需要自行实机确认，不声称完整端到端验收。
- `schema` token 估算按字符数 / 3.5 折算，与 tokenizer 的真实计数有偏差；`/smartbudget stats` 的估算 token 用于比较大小，不等于计费。回本门槛的 `contextTokens` 优先取宿主会话日志上一条真实 usage，取不到时退回字符估算。
- 默认 `pricing` 只是参考价，请按你的 provider 实际价目配置；估错会改变回本判断、账本与熔断。
- `safe` 的代价是可能错过后续真正需要的小工具表：首轮之后不再自动缩表，若首轮选得偏宽，整个会话都要带着那份 schema；需要时可显式 `/smartbudget` 或用 `smart_budget` 调整（收窄仍受回本门槛约束）。
- 若供应商不提供前缀缓存或命中很弱，`delta` 变小、回本更容易，但插件依然按 `pricing` 估算，不探测真实缓存命中。
- 在 PTC / `run_code` 模式下，工具调用由代码运行时代理，按工具隐藏可能不适用（命令输出会提示）。
- 小模型判定是额外的模型请求：hint judge 在首轮/未锁定（`autoReasoning` 打开、非聊天分支）或 `dynamic` 时可能发生；effort 兜底 judge 在未锁定或 `dynamic`、或显式 `lockedJudge: 'auto'` 时可能发生，默认 `safe` + `lockedJudge: 'rules'` 下 effort 兜底从首轮起就不会发起，仅首轮前的 hint 可能运行且锁后 hint 也不再调用。两者都有延迟与费用，依赖 provider 模型目录里能找到小模型，并受 `reasoning.judge`、gate、最坏成本预留、`judgeCooldownMs` 与熔断约束；自动推理关闭、聊天模式或 `reasoning.judge: 'off'` 时没有真实 judge 调用。
- **Thunder 是实验性 opt-in**：默认 `enabled:false`；已做临时真实 0.4 web host 的加载与 HTTP 开关冒烟，但未做完整真实桌面会话的端到端验证，宿主 API 依赖与缺口见 [`docs/THUNDER_API_AUDIT.md`](docs/THUNDER_API_AUDIT.md)。开启后也只影响本插件自身行为，不改变模型、provider、会话历史或工具结果。
- **Thunder 的暂停/止损只是 advisory**：`stop.pause` 决策为 `applied:false`，带 `advisory-only` / `no-hard-pause-api`；它不会阻断下一次工具调用或模型调用，也不会取消会话。警告、暂停请求、任务预算都只写账本/UI，是否继续、追加预算、停止或接受结果由用户命令/HTTP 决定；**不要把它当成硬预算保护**。
- **缓存车道不 live**：`lanes.mode='advisor'`、`live:false`；宿主没有公开的会话分支/停放 API，`handoff` 只生成确定性的本地胶囊（`modelUsed:false`），不会真的创建/切换/停放会话或改动缓存前缀；`simulateLaneRouting` 只在离线基准 I 中使用。离线 I（修正前缀归属后）里 `lane` 只胜过原地 `dynamic`，仍贵于 `safe` 锁定（0.248372 vs 0.143211、`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`regression:true`）。
- **没有 provider 单请求硬预算/归因**：没有实现按请求设置 provider 的 `maxOutputTokens` 或 reasoning 预算（没有公开稳定的 per-request API，状态中也未实现该字段）；没有实现按 effort 归因的指标。因此 Thunder 的任务预算不能约束 provider 的实际扣费。
- **不压缩、不改写、不上传**：Thunder 不压缩上下文、不改历史消息/工具结果、不切换模型或 provider、不上传数据，也不发起额外的网络请求。
- **Thunder 金额口径**：`pricing` 是静态配置价表；usage 优先取宿主 `assistant/message` 的 `data.usage`；缺 usage 且 stopLoss 开启时按字符估算一次（输出 字符 / 3.5、输入取上次已知或当前上下文），以 cache-miss 静态价保守结算，`source:'character-estimate'`，不调用 `observeCacheUsage`、不作为 cacheGuard 证据；`avoidedSpendEstimateCny` 是独立的「预计避免」估计，不计入 `actual` / `spent` / `totals`。`spentCny`、`totals`、`budget` 都不是供应商账单。
- **设置写入不是崩溃原子**：Thunder 开关/引擎开关写入插件设置文件（`~/.dsh/storages/smart-budget/settings.json` 或 `DSH_SMART_BUDGET_SETTINGS_FILE`）是普通 JSON 写入，不是带 fsync/临时文件替换的崩溃原子事务；崩溃或并发写入可能丢失最后一次修改。多个标签页/会话的 Thunder 操作只在当前进程内依次处理，没有跨进程协调，不要假设多窗口强一致。
- **基准 G–J 是纯离线模型/回放/对账**：G 的菜单是策略函数 + 请求模型估算；H 是 `ThunderRuntime` 脚本回放（`advisoryOnly:true`，没有真实硬停）；I 是 `simulateLaneRouting` 离线模拟（`live:false`，无真实分支切换）；J 是菜单 + 车道规划 + 止损 + judge 的混合对账（`stopLoss.succeeded` 只是脚本标记；其中 judge 0.00307 为脚本建模的模拟用量，不是运行时 Thunder 的 judge 调用，正常 Thunder 运行时旧 hint/effort 判定被 `thunder-menu` / `thunder-mode` 跳过或拒绝）。它们与 A–F 一样不衡量回答质量，也不是真实 provider 账单或线上 A/B。I 中 `lane` 只胜过原地 `dynamic`、仍贵于 `safe` 锁定（`bestStrategy:'safe'`、`laneCheaperThanSafe:false`、`laneBenefitVsSafeCny:-0.105161`、`regression:true`），不能宣称车道最省。
- 任何内部错误一律 fail open：宁可保留工具表，也不让会话坏掉。

## License

MIT
