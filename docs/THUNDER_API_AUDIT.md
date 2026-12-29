# Thunder API 审计（面向 dsh-smart-budget v1.0.0-thunder.1）

审计日期：2026-12-27。仅只读核对当前安装版源码与工作区现有实现；未安装或调用插件、未调用压缩器或 cost-meter、未改 profile。本文是 **Thunder（v1.0.0-thunder.1，显式开启的实验预设）** 的设计依据；默认平衡模式仍保持 v0.14.0 的 `safe` 行为。下文“已核实”指直接读到下列安装源码/README；第三方 cost-meter 的接口另标为“非宿主契约”。文中的源码行号是审计时快照，接入后的插件实现以当前工作区源码为准。

路径约定：

- `$P` = `C:\Users\L\Documents\deepseek-harness\default-workspace\plugins\dsh-smart-budget`
- `$H` = `D:\新建文件夹\resources\app.asar\dsh\node_modules\@deepseek-ai`
- `$C` = `C:\Users\L\.dsh\profiles\desktop\node_modules\dsh-cost-meter`（第三方安装目录）

## 1. 工具清单、逐工具限制与生效时机

**读取与估算（已核实）**

- 宿主服务名是 `tools`：`$H/dsh-tools/src/index.ts:144` 为 `super(ctx, 'tools')`。`getAll(scope?: ScopeKey): readonly ToolDefinition[]` 返回该 scope 实际可见的工具，传 `agent` 可取 per-agent 视图；`get(name, scope?)` 按名读取。见同文件 `:365-389`。若根未选中/未加载会抛 `ToolRegistryUnavailableError`，有歧义会抛 `ToolCompositionError`（`:369-385` 的契约注释）；调用方应按 `try/catch` 处理，降级为诊断不可用而不是隐藏所有工具。
- `ToolDefinition extends ToolSchema`（`$H/dsh-tools/src/contracts.ts:57-59`）。`ToolSchema` 的字段是 `deferLoading?: true`、`name: string`、`description: string`、`parameters: Record<string, unknown>`（参数 JSON Schema），见 `$H/dsh-llm/src/types.ts:517-527`；此外定义还有 `output`、`execute` 等运行字段。**没有 `group` 字段，也没有 token 计数字段**；同为真实定义的注册表不提供工具“所属组”。现有 `$P/index.js:933-942` 以 `name`/`description`/`JSON.stringify(parameters)` 做启发式估算：`Math.round((name.length + description.length + JSON.stringify(parameters).length) / 3.5)`。这是按字符猜 token，不是宿主 tokenizer，不能保证精确。`schemaChars` 应明确为序列化参数字符数（或自定义包含 name/description 的口径）。
- 现有“组”来自 `$P/index.js:597-602,1493-1505` 的工具名正则匹配（`matchers`），不是注册表元数据。未知/MCP 新工具可落“其他”；不要声称属于宿主原生组。

**`restrict` 能精确到单个工具（已核实）**

- `ctx.tools.restrict(filter: ToolRestriction): () => void` 见 `$H/dsh-tools/src/index.ts:262-295`。`ToolRestriction` 仅 `{ readonly allow?: readonly string[]; readonly deny?: readonly string[] }`（`contracts.ts:502-507`）。`deny` 是精确工具名，`allow` 只能命名已知继承工具；继承限制相交，**不隐藏本 scope 自己的注册和 inclusion**；返回精确解除该层限制的 disposer。
- 必须在 agent 的 scoped context（`agent.ctx`）调用；全局上下文调会抛：`tools.restrict() requires a scoped context (agent.ctx): a context-global restriction would mask every agent — deny the tool for the intended agent instead`。空过滤器也抛错；`run_code` 是预留 PTC 入口，不能作为 allow/deny 名字（`:274-293`）；`deny` 中尚不存在的名字可以预先写，等待之后注册。`allow` 里的未知继承名会抛错。
- 限制模式差异：native root 的 `getAll(agent)` 经 shadow/restriction 后返回实际声明；**PTC root 只暴露 `run_code`**（`:377-388` 注释）。PTC 下无法用 deny 隐藏程序入口本身，只能限制程序可绑定的真实工具，因此预算瘦身对 PTC 仅部分有效，需在 UI 标注。

**保持 `smart_budget` 与新路由工具可见（已核实现有做法）**

- 宿主没有“pinned/neverHide”字段或按组豁免；安全做法是 deny 列表不得包含这些名字。当前 `denyFor` 明确跳过 `GATE_TOOL` 及未匹配/配置排除的工具（`$P/index.js:1493-1505`）。新增路由/控制工具也必须加入同一 never-hide 名单；否则新名单会将其隐藏。
- `ctx.tools.register()` 返回 disposer（`$H/dsh-tools/src/index.ts:168-197`）。当前 gate 注册见 `$P/index.js:3659-3705`；路由注册见 `:3991-4077`。

**变化通知与下一请求（已核实）**

- `'tools/change'(): void` 是公开事件（`$H/dsh-tools/src/events.ts:64`），ToolsService 在自身作用域发出（`$H/dsh-tools/src/index.ts:120-121`）。当前插件在 `$P/index.js:3851-3868` 合并到一次微任务，清 memo 并对 live agent 重算。它是变更通知，不是刷新命令；注册高峰应合并处理，避免 `restrict`/`release` 同步重入重算（现有 `applying` guard `:1395-1400`）。
- 模型请求使用步骤开始时捕获的工具：`$H/dsh-agent-loop/src/agent.ts:290-299` 先 claim、`ToolStep.capture(ctx.tools, agent)`、组装系统提示，之后才经过 `agent/pre-step`；`:461` 用捕获的声明构建请求。`$H/dsh-tools/src/step.ts:7-14,18-37` 说明一次 step 的声明集合固定。因此**下一模型步骤生效**：模型响应期间新增/替换/移除或新限制要到下一步才反映；没有公开的强制 refresh/invalidate 接口。在 `agent/pre-step` 里改限制已晚于本 step 捕获，只能影响下一步；最好在上一轮结束/下一轮进入前或较早的同步事件中维护限制，并把 `tools/change` 作为对账触发。若通知遗漏/工具由独立 registry 延迟提供，可在低频边界用 `getAll(agent)` 与缓存做差异对账；不要自称能实时撤回已声明的工具。

## 2. 独立会话、fork、恢复、停放

**结论：有公开的“持久会话 fork / 新建 / 恢复”底层能力，但没有查到 `park` 或轻量停放再恢复运行态的 API。** 若 live 缓存车道要求透明、临时、可随时恢复且不污染用户会话历史，则**不可用，默认只做 advisor/离线模拟**。

- `agents` 服务（`$H/dsh-agent/src/index.ts:290-304` `AgentRegistry extends Service`，`:454-502`）：`create(options): Promise<AgentHandle>`、`resume(options)`、`createFromData(data, options)`；`get(id)`/`list()`（`:648-657`）。Handle 为 `{agent, dispose(): Promise<void>}`（`:181-195`）。`dispose` 停止/清理/注销/从 store 移除，是 owner capability（`:181-191`）：不得拿它去 dispose 用户根 agent。
- `dsh-agent-loop/src/index.ts:432-444` 的 `agentLoop.create` 只是 agents.create 包装；`:554-589` 的 `resume` 需要持久化 backend 和**独占 write ownership**，否则会返回 cannot resume/conflict。因此 `resume` 不能当临时 turn 暂停键。
- `SessionData.fork(childId, options): Promise<SessionData>`（`$H/dsh-session-data/src/data.ts:151-157,160-229`）：`at: SessionSeq` 为包含边界，子会话落地一条完整日志（继承到 `at`，并关闭未结束 turn）；由调用方拥有的 child 交给 `agents.createFromData`。只读内存会话不支持 fork（`:200-229`）；`sessionData` 是公开 service，`create/open` 见 `:385-397,516-548,574-594`。持久版实现经 `dsh-session-data-persisted/src/data.ts:24-26,80-87,98-102` 调 store 创建新会话。
- 未在 `agents`、`agentLoop`、`sessionData` 的公开类型/实现中查到 `park`/`unpark` 一类接口。默认**不要把 fork 当零侵入缓存**：它会写持久日志、消耗会话/资源，需要自己 ownership 与清理。只有用户显式 opt-in、接受“独立持久子会话作为模拟车道”时，才考虑 `agents.create` 或 `fork + createFromData + dispose` 的隔离实验；这仍不是暂停并续跑原 turn。

## 3. 能否安全暂停或阻止步骤/工具

**没有查到第三方可恢复地暂停当前模型步骤或正在执行工具的通用机制；有“拒绝下一个模型步骤”和“拒绝单次工具”两个公开闸门。**

**安全的只读结果路径（已核实）**：不需要监听 `tools/post-execute`。Session 日志有公开的 `tool/call` 与 `tool/result` 事件（`$H/dsh-session/src/types.ts:357-385`）：前者是 `{turn, step, callId, name, arguments}`（`arguments` 为原始 JSON 字符串）；后者是 `{turn, step, message: ToolResultMessage, error?: {name, code, reason?}, meta?: JsonValue}`。`message` 含 `role:'tool'`、`source`、`toolCallId`、`isError?: boolean`（`$H/dsh-llm/src/message.ts:197-205`），按 `callId`/`toolCallId` 与调用配对；`error` 只有 `isError:true` 时可有，`meta` 是工具私有、可能缺席，不能假设存在。读取请用异步 `session.readEvents(fromSeq?, toSeqExclusive?)`（`$H/dsh-session/src/session.ts:92-99`）：参数是半开区间，默认全量；结果在调用开始时冻结，按 `seq` 去重并推进游标。`eventAt`/`snapshotEvents`/`ownEvents` 虽仍存在，但同文件 `:71-90,101-107` 标为 deprecated、禁止新调用；不要在新代码中使用。`agent/error` 是 turn/step 异常的公开通知（`runtime-types.ts:430`），不是工具结果的替代品。

- `agent/pre-step`（waterfall，已核实）：payload 含 `{agent, messages, turn, step, signal, modelSelection}`，决策 `PreStepDecision = {kind:'reject'} | {kind:'enter'; messages; startsRequestSeries?: true}`（`$H/dsh-agent/src/runtime-types.ts:138-146,339-351`）。监听器**必须返回 `next()` 的决策，绝不能 return undefined**；推荐 `const d = await next(); return 满足条件 ? {kind:'reject'} : d`。`reject` 后本轮不调用模型并以 `blocked` 收尾（`$H/dsh-agent-loop/src/agent.ts:332-345`）。这是**整个新模型步骤之前**的门槛：能阻止后续步骤启动，但不能撤回当前响应中已经产生的工具调用，也不能暂停后从同一点续跑。无法/不宜硬拦时只给 advisor 提示。
- `tools/pre-execute`（public waterfall，已核实）：`'tools/pre-execute'(this: Scoped<ToolsService>, exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision>`（`$H/dsh-tools/src/events.ts:18`）。`PreToolDecision` 含 `{kind:'allow'}`、`{kind:'deny'; reason: string; info?: ToolErrorInfo}`、`{kind:'cancel'}`、`{kind:'ask'; reason?; displayReason?}`（`contracts.ts:481-485`）。`deny` 只拒绝这一次工具调用，把原因返回模型，**不会终止模型步骤/整轮**；`cancel` 是取消该调用的结果，不是暂停。当前仅使用 `deny`，见 `$P/index.js:3804-3842`。
- 另一个只阻断工具的公开扩展点是 `ctx.tools.guard(guard): () => void`（`$H/dsh-tools/src/index.ts:583-600`）：在 `tools/pre-execute` 和审批之后、工具体执行前检查，guard 是单调 deny（返回原因或 `undefined`，没有 allow），因此不受监听器顺序影响。它是永久/分层 guard，不应拿来临时暂停。**不要监听或注册 `tools/post-execute`**（虽然事件存在 `events.ts:41`，且 post 决策有 `block`）；本轮审计未改现有实现。`ToolExecutionSuccess.concludesTurn` 只是成功结果上的数据字段（`contracts.ts:446-455`），不是第三方阻断 hook。
- `agent/turn-stopping`（serial，已核实）：`runtime-types.ts:401-418`，只在模型不再欠响应、没有在跑的工具、也没有新 steering 的自然收尾处等待监听器（`agent.ts:378-379`）。它可在收尾前插入提示/`steer` 以开新工作，但**不能阻止当前已经在运行的工具，也不是暂停开关**。
- 真要硬停，只有 `Agent.cancel(cause, options?: {keepInbox?: boolean}): void`（`runtime-types.ts:191-232`；选项 `:43-51`；`cause` 可为 `{kind:'hook'; reason}` `:188-193`）：它会 abort 当前活动 turn，属于全停且不可原地恢复；`keepInbox: true` 可保留排队输入供之后重新唤醒，但不是 resume 同一个 step。除明确“硬停”策略外不调用；无法安全阻断时退回 advisor/提示。

## 4. client.js：slots、模块加载和 HTTP

**可加按钮/字段（已核实）。**

- 当前客户端通过 `window.__ModuleLoader__.load({ id: 'dsh-smart-budget', factory(require) { ... } })` 加载（`$P/client.js:14`），依赖 `require('react')`、`react-dom`、`createElement`（`:17-19`），用同源 `fetch('/smart-budget/auto', { credentials: 'same-origin' })`（`:20,94-106`）读写后端。宿主 loader 的队列/live facade 与 `__DSH_BOOT__`/loader 注入见 `$H/dsh-client-modules/src/client/manifest.ts:450-468,457-482`、`src/index.ts:620-640`、其 README `:34,129`。保持此 factory 协议即可；加载失败时不要假设模块一定存在。
- 当前 `inject: ['slots']`，在 `apply` 中用 `ctx.slots.inject('conversation.input.left', () => ctx.slots.register({ name, id, order, label }, Component))` 注册两行输入区控件（`$P/client.js:519-539`）；决策面板也在该插槽体系。宿主 `SlotRegistry` 是公开 `slots` service，`register`/`inject(key, callback)`、卸载清理和变更通知见 `$H/dsh-client-ui-renderer/src/client/registry.ts:139,179,200,228-290`；`conversation.input.left` 的 list/session 作用域声明见 `$H/dsh-client-ui-conversation/src/client/contract/slots.ts:219,324`。可继续加按钮/字段；若插槽不可用，客户端应隐藏或显示只读说明。
- HTTP：`webServer` 也是公开 service；`register(route): () => void`，`WebRoute` 含 `{kind:'exact'|'prefix', path, handler, auth?}`，resource 用于 GET/HEAD 资源（`$H/dsh-host-webserver/src/index.ts:113-143,432-473,514-527` 及 README `:63-69`）。现有插件在 `ctx.inject(['webServer'])` 中注册 exact `GET/POST /smart-budget/auto`，由 `effect` 持有 disposer（`$P/index.js:3991-4077`）。这是同源客户端到宿主的公开路线；路由默认需要 auth（`index.ts:123-124`），handler 自己限制请求体/校验并返回 JSON。若 webServer 不存在或 fetch 失败/401，客户端降级为明确提示/只读，不能假设控制可用（desktop 的 IPC fetch 桥见 README `:12`）。

## 5. dsh-cost-meter：仅可选、非权威增强

**可用，但不是宿主保证存在的契约，不作为预算正确性的主路径。**

- 在桌面 profile 实际安装 `$C`（package `dsh-cost-meter`，version `1.9.125`，main `lib/bootstrap.js`）。它不是 DSH `@deepseek-ai` 核心包。其 `lib/index.js:4949-4951` 表明非 startup 激活时 `ctx.provide('costMeter', service)`；因此必须 `ctx.get('costMeter')` 后判空、逐方法 `typeof === 'function'`、`try/catch` 并可选超时；插件未激活、版本变化或服务不可用时完全跳过。
- 第三方 `lib/index.js:3975-3994` 的服务对象上可见只读风格方法：`getSessionCost`、`getTurnCost(sessionId, startSeq, endSeq, displayCurrency)`、`getTurnCostDetails`、`getSessionListCosts`、`getBillingStatistics`、`getSessionBilling`、`getBillingExport`、`getTurnInspection`、`getCallInspection`、`getSessionTrajectory`、`getContextCosts`、`getContextIntegration`、`getTopSessions`、`getPriceCatalog`、`getRepricingHistory`。这些签名/返回形状属于第三方，本轮未做调用验证，不能宣传为稳定宿主 API。`getPriceCatalog()` 会先 `ledger.refresh()` 再构建 CNY/USD 目录（`:3366-3369`），不是纯内存只读、也不是 llm API 的实时官方报价；不要把其 catalog 当作供应商权威价表。避开会刷新/登录/更新配置/写预算的变更方法。
- 结论：仅可用作显式 opt-in 的**历史费用/参考价展示**（如用户开启时展示 costMeter 的总计）。主预算仍用公开的 `assistant/message` 事件 `data.usage`（互斥 input/output/cache 桶，当前实现 `$P/index.js:2159-2189` 已读取）＋可配置静态价表；本审计不把 costMeter 加入 Thunder 硬依赖，也不采用其账本补算核心 usage。其“主模型/缓存/重试/子代理”口径未核实，若显示必须注明来源与延迟/统计边界。

## 落地建议（简短）

1. **工具瘦身**：`ctx.tools.getAll(agent)` 读真实可见列表，名称/描述/参数 JSON 字符数/启发式 token 明示估算；组按配置正则映射。用 per-agent `restrict({deny})` 精确隐藏，永远排除 `smart_budget`、新增路由/控制工具；`tools/change` 合并重算，注意在模型步骤捕获前生效，PTC 无法隐藏 `run_code`。
2. **live 缓存车道**：没有 park/可恢复暂停；保留 **advisor + 离线模拟**为唯一默认实现，不把 fork/resume 包装成轻量 live lane。若未来做实验，只能显式 opt-in 的独立持久子会话（`fork`→`createFromData`→自己 `dispose`，或 `agents.create`），并说明历史/资源/所有权代价。
3. **阻断**：单工具用 `tools/pre-execute` 的 `deny`；新步骤前用 `agent/pre-step` 始终透传/消费 `next()` 后按条件返回 `reject`；`turn-stopping` 只作收尾提示；`cancel` 是硬停不是暂停。`tools/post-execute` 不监听。拿不准就不硬停，改为 advisor。
4. **UI**：继续用 `window.__ModuleLoader__` 工厂、`conversation.input.left` slots 和同源 `/smart-budget/auto`；无 slots/webServer/路由失败时隐藏写操作并给出只读降级。
5. **账本**：`usage` 事件＋静态价表为主；costMeter 存在才作为可选只读展示，不可当价格真相或必须依赖。

## Thunder 最终落地与降级（实现后回填）

- **能力菜单**：在 Thunder 显式开启且引擎启用时注册独立 `thunder_router`（`smart_budget` 在新旧模式都保持可见）；用 `ctx.tools.getAll(agent)` 读该 agent 的真实工具目录，用 per-agent `restrict({deny})` 精确隐藏未领取的 Hideable 工具，单工具 `load/drop`；PTC root 无法隐藏 `run_code`，目录小/收益不足时回退 v0.14.0 按组路由并记理由。宿主没有原生工具 `group` 或 token 字段，分组按名称正则、token 按字符数启发式估算。目录不含 schema，输出有上限；注册表变化时刷新并丢弃 stale 名称。
- **缓存车道**：没有查到可安全创建/停放/恢复独立分支而不写持久会话日志的公开 API，因此 Thunder 的 lanes **只做 advisor + 离线模拟**（`live:false, enforced:false, mode:'advisor'`）；不会创建/切分/修改真实会话，不声称真实换道或真实缓存复用。交接胶囊由本地确定性代码生成、有界，不使用小模型；`simulateLaneRouting` 只用于 benchmark。
- **止损**：宿主没有第三方可恢复地暂停正在运行的工具或模型步骤的通用机制；`agent/pre-step` 只能整体 reject 一步，`Agent.cancel` 是硬停不可原地恢复，所以运行时的 `stop.warn` / `stop.pause` 是 **advisory（提示与状态机）**，不会阻断工具/模型、不以抛错或退出伪装暂停。`continue once/task/replan/stop` 只修改 Thunder 状态机，`applied:false` 的 pause 不会写成已阻断。后台通过公开 `session.readEvents()` 只读 `tool/call` 与 `tool/result` 观察重复签名、相同错误、证据无进展和预算阈值；**不监听 `tools/post-execute`**，不改工具结果、不压缩/裁剪历史、不调用 `compaction` / `toolResultPruner`。
- **客户端**：沿用 `window.__ModuleLoader__` 工厂、`conversation.input.left` slots 与同源 `GET/POST /smart-budget/auto`；浮层保留原有四块与无障碍/2 秒轮询，并增加可展开的雷霆区。旧字段 additive 保留，缺少 slots/路由时按钮隐藏并只读降级。
- **账本**：主模型金额优先取 `assistant/message.data.usage`（互斥桶 + 静态价表），按事件 seq 去重；若事件没有 usage，Thunder 任务账本以字符估算、全部输入按 miss 价保守入账并标记 `character-estimate`，不把估算写成实测缓存命中或 cacheGuard 证据。judge 实费经现有 `recordJudge` 进入同一任务账本并去重；`avoidedSpendEstimateCny` 仅单列“预计避免”。`dsh-cost-meter` 未作为硬依赖、本轮未调用其第三方接口；`tokenMeter` 仅只读用于上下文信号，缺失/异常时回退。

## v1.1.0 对 DSH 0.4.0-rc.1 的再核对（替代上文冲突处）

上文是 v1.0.0-thunder.1 在 DSH 0.3 上的审计快照。DSH 0.4 升级后按安装版源码与升级指南再次核对，当前实现以这一节为准：

- **服务注入与作用域**：`tools.schemas()` 已移除，插件改为 `inject: ['tools', 'agents']`；按 agent 读取时使用 `agent.ctx.get('tools')` 的该 agent 作用域视图与 `tools.getAll(agent)` / `getRegistration(name, agent)`，无 agent 兼容路径才调用无作用域 `getAll()`。旧的无作用域 schema 读取不再作为主路径。
- **PTC 根与原生根**：`run_code` 是 PTC 根，`run_code_<lang>` 为原生根；它们来自不同的实际目录（`tools.getAll(agent)/names()` 与 `bindings.describe()`/`snapshot()`）。根工具不能被 mixer 隐藏/限制，也不应放进原生能力菜单；只有非根可隐藏工具参与菜单。PTC-only、目录不可用或绑定未知时保守回退/不夸大推断，绝不能对 `run_code` 发 restrict 或放入 deny。
- **生命周期与时机**：`agent/created` 仍可用于建立状态；`agent/inbox/inserted` 在 DSH 0.4 是不等待监听器的注入事件（旧代码 `await observe(...,{inbox:true})` 已无效），安全默认首轮计划需在宿主采集工具表前同步应用，且不得等待长耗时 `session.readEvents()`。实现将 inbox 的发布路径拆为短同步计划/Thunder 任务边界，后台事件同步与日志用异步任务且有 await/超时保护；`agent/request-finish` 是新的被动收尾钩子，仅用于对失败/中止请求按 `attemptId` + usage 补记一次，成功请求仍由 `assistant/message` 计费，禁止重复。`agent/pre-step` 必须继续 `return next()` 或透传/消费 next；仍未监听 `tools/post-execute`，不写工具结果、不压缩/裁剪历史、不调用 `compaction` / `toolResultPruner`。
- **会话事件与子代理**：`session.readEvents(fromSeq, toExclusive)` 仍可读但只应读子会话自有事件；子代理日志的 `inheritedEventCount` 表示父历史条数，插件以其为下界，避免把父会话历史重复计入子会话。事件标识用 `seq`，不依赖不存在的公开 `event.id`；缺 usage 时走保守字符估算。`session.surface`、历史消息、tool result 仍只读，不修改 schema。`SessionSeq` 是数字序号，`SessionLogOffset` 是事件游标。
- **客户端**：继续使用 `window.__ModuleLoader__` 工厂与 `conversation.input.left` slots，但 v0.4 不再暴露旧的内部 React/模块导入路径；`client.js` 已去除对旧内部类的导入，样式、Markdown 与浮层由自有 CSS/代码实现，按钮/键盘/非阻塞布局保持可用；面板仍保留点击刷新、2 秒轮询（页面隐藏暂停、可见立即恢复）、点击外/Esc 关闭与可访问名称。没有 slots/webServer 时只读降级。
- **预算与错误路径**：`tokenMeter` 仍是可选只读服务（`pressureTokens`/`contextPressure`、`measure` 的 `baseline`/`totalTokens`），缺失或异常只降级为上次真实 usage/字符估算，绝不用于压缩；`costMeter` 不硬依赖。judge 预留、每日预算、熔断、ROI 与 cacheGuard 保持；`request-finish` 补记同样经过去重。
- **验证边界**：50 项离线测试与 10 个离线基准场景之外，v1.1.0 在隔离 `DSH_HOME` 的临时 web profile 用安装版 DSH 0.4.0-rc.1 完成冷启动、插件加载、GET `/smart-budget/auto` 与 Thunder HTTP 开关冒烟。该冒烟不替代真实桌面会话的 usage/事件顺序/工具切换/客户端浮层端到端验收。
