# dsh-smart-budget

给 DeepSeek Harness 用的**缓存优先工具预算插件**：把当前任务用不到的整组工具 schema 隐藏起来；同时默认不为了方便而频繁改工具表，因为改工具表会让 prompt 前缀缓存失效。

> 先说结论：本插件优化的是「可见工具 schema 的 token」与「prompt 缓存命中」之间的平衡，**不承诺任何固定比例省钱**。是否划算取决于工具规模、上下文长度、会话长度、供应商的缓存计费与命中率。文末有可复现的离线模拟结果和明确的限制说明。

## 它做什么

- 把工具按任务分组（内置 `search` / `office` / `motion` / `desktop` / `team` / `routine` 六组；可用 `groups` 自行增删），只保留任务需要的组，其余通过 `ctx.tools.restrict` 的 deny 列表隐藏。
- 默认档位 `standard` 只保留 `search`；`minimal` 不保留任何组；`full` 保留全部组。工具表较大时，这类差距就是每轮请求里数以万计的 schema token（本插件的测试夹具是 6 组 103 个工具、约 39,966 tokens）。
- 在输入框停顿约 350ms 后，由一个小模型 hint judge（默认从当前 provider 的模型目录自动选 flash / lite / mini 等小模型，`low` 推理档、`maxTokens: 1024`）对当前输入给出三样建议：推理等级 `effort`、可见工具组 `groups`、会话预设 `mode`，并在发送前应用。（本地规则触发的 effort 兜底判定是另一次单字回答的小调用，`reasoning.maxJudgeTokens` 默认 `8` 只作用于它。）
- 输入框保留三个既有入口：**自动推理**开关、**聊天模式**（独立分支）开关、**判定**标签（浮层里是模型思考原文、选中项与判定优先级）。
- 模型还可以调用始终可见的 `smart_budget` 工具，按需放出被隐藏的工具组。

## 为什么不再说「工具表只增不减」

旧版 README 把策略描述成「工具表只增不减 / 隐藏后不再放出」，这是错误的：真实的多话题长会话里，一次视频或桌面请求会让重型工具组永久留在表里，节省很快归零；而如果为了避免这一点每轮话题一变就缩表，工具 schema 一变，供应商的 prompt 前缀缓存就整段失效，省下的 schema token 可能远不够赔缓存重写的钱。

现在分成两层：

1. **`cachePolicy: 'safe'`（默认）**：首轮定表后锁定 schema 与预设，保住前缀缓存；需要变化时走显式操作。
2. **回本门槛**：即使是显式收窄，也要先证明省下的 schema token 能在预计剩余请求里赚回缓存重写的成本。

## 默认安全策略：`cachePolicy: 'safe'`

### 首轮：唯一一次自动决定

- 会话刚创建、还没有人类消息时，处于临时档位。首条真实消息的 hint judge 在发送前给出推理等级、可见工具组与会话预设建议；如果这一轮没有可用的 hint（例如没有停顿就直接发送），首轮的工具组改由本地关键词规则分类决定，推理等级由本地规则决定，会话预设保持当前值（预设没有关键词兜底）。
- 首轮还没有可供复用的 prompt 前缀缓存，所以**不做回本检查**；仅当你显式把 `minSavingsTokens` 配成正数时，才额外检查这个数值下限。
- 接入时已有历史消息的会话（恢复、重新加载），在 attach 时就视为已锁定，不再自动改表。

### 首轮之后：锁定

- **工具 schema 锁定**：后续消息不按话题自动缩表或扩表。
- **会话预设锁定**：`autoPreset` 在 safe 下不再自动切换预设。
- **hint judge 仍会运行（若自动推理开启）**：仍会计费、仍按节流与去重规则执行；它对 `mode` / `groups` 的建议只记录在会话状态和 `GET /smart-budget/auto` 的 `decision` 中（`appliedMode: false`、`appliedGroups: false`），**不会调用** `setPlan` / `applyPreset`。
- **推理等级仍然实时**：小模型给出的 `effort` 与本地规则仍按每条新消息更新（`lastEffortText` 节流；手动强制档位优先）。effort 不影响工具表，因此不破坏工具 schema 的前缀。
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

`cachePolicy: 'dynamic'` 恢复旧行为：每轮根据 hint / 本地规则自动换工具组与预设，hint 立即生效，不设置 `cacheLocked`。judge 的节流、去重与计费照常。默认**不是**它。

## 切换回本门槛

切换工具表（收窄）会被网关住。成本模型按缓存计费口径计算，单位为 CNY，单价按每 1M token：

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
- `contextTokens`：切换前的上下文 token 数，**包含旧 schema**。优先取最近一次真实请求的 `usage.inputTokens`；拿不到时用历史消息字符数 / 3.5 + schema 估算。
- 为什么是 `nonSchema + newSchema`：工具表一变，旧前缀里的「上下文 + 旧 schema」本来能按缓存命中价计费，现在要按未命中价重读，多付 `delta × (nonSchema + oldSchema)`；新 schema 本身还是第一次出现，按未命中价全额计费 `newSchema × miss`。两项相加再除以 1e6，正好是 `(nonSchema + newSchema) × delta / 1e6`。
- `savings`：此后每个请求按命中价少付 `savedTokens × hit`，按 `paybackTurns` 个预计剩余请求计。
- 临界值：`breakEvenSavedTokens = floor((nonSchema + oldSchema) * delta / (paybackTurns * hit + delta)) + 1`；`delta = 0` 时为 0。

默认价（`cacheHitPerM: 0.2`、`cacheMissPerM: 2`、`outputPerM: 3`）、`paybackTurns: 8`、默认 `minSavingsTokens: 'auto'` 时的一个例子（无历史、初始 schema 3000 tokens）：

- 把 3000 收窄到 1500：`costOfSwitch = 1500 × 1.8 / 1e6 = 0.0027` 元，`savings = 8 × 1500 × 0.2 / 1e6 = 0.0024` 元，`netBenefit = -0.0003` 元 → **不允许**（临界值 1589 tokens）。
- 收窄掉 1600（新 1400）：成本 0.00252 元、收益 0.00256 元 → **允许**。
- 上下文已有 20,000 non-schema token、旧 schema 15,000、新 5,000：成本 `(20000 + 5000) × 1.8 / 1e6 = 0.045` 元，收益 `8 × 10000 × 0.2 / 1e6 = 0.016` 元 → **不允许**（临界值 18,530 tokens，通常不可能达到）。长会话里不要为了省一点 schema 频繁缩表，原因就在这里。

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

## hint judge：节流、去重与计费

- **触发**：输入框停顿约 350ms 后，client 向 `POST /smart-budget/auto` 发送 `{sessionId, text}`；插件只把当前输入文本（空白折叠归一化后）交给小模型，不读取对话历史作为 judge 输入。返回的 JSON 含 `mode` / `effort` / `groups`。
- **自动推理开关为关时**：不写推理等级、不跑 hint judge；聊天模式是另一个分支，同样不跑小模型、不改工具表，只切到 chat 预设。
- **每轮上限** `reasoning.maxJudgePerTurn`（默认 `1`）：同一个「即将到来的 turn」最多 1 次实际 judge 调用；同一轮里你继续打字产生的重复 hint 会被挡下或合并（被新请求取代的进行中调用会回滚预算），旧回复按序号丢弃，不会覆盖新输入。设为 `0` 即关闭 hint judge。
- **按会话上限** `reasoning.maxJudgePerSession`（默认 `40`）：hint judge 与本地规则触发的 effort judge 都计入同一个会话级调用预算 `judgeCalls`，**共用这一个上限**（不是各自计数）。到上限后 hint judge 返回 `skipped: 'throttled'`、`reason: 'maxJudgePerSession'`，effort judge 静默放弃；缓存命中不占预算。
- **文本去重缓存** `reasoning.judgeCacheSize`（默认 `32`，LRU）：键是「归一化文本 + 模型」，相同输入再次出现时直接复用上次结果，不发请求、不计费，只增加 `judgeCacheHits`（日志里记一条零 token 的 `cached: true`）；设为 `0` 关闭缓存。最近日志条数由 `reasoning.judgeLogLimit`（默认 `20`）限制。
- **usage 计费入账**：每次真实 judge 调用（hint judge 与 effort judge 都算）都从返回的 usage 取输入、输出、缓存读、缓存写 token，按下面的价表折算费用并累加进会话状态；若供应商没有返回 usage，才退化为按字符数 / 3.5 估算。失败、超时的尝试也计数并记日志（`ok: false`）。
- **价格** `pricing`（默认 `CNY`，`cacheHitPerM: 0.2`、`cacheMissPerM: 2`、`outputPerM: 3`）：

  ```text
  missTokens = max(0, inputTokens - cacheReadTokens - cacheWriteTokens)
  judgeCost  = (missTokens * cacheMissPerM
              + cacheReadTokens * cacheHitPerM
              + cacheWriteTokens * cacheMissPerM
              + outputTokens * outputPerM) / 1e6
  ```

  这只是参考单价，不是你的实际账单：请按你所用 provider 的真实价格覆盖 `pricing`，尤其是输出价与缓存读价。
- **净省钱口径含 judge 费用**：基准报告里的 `vsFull.netSavingsCny` = `full` 总费用 − 策略总费用；策略总费用包含主请求费用（含缓存重写罚金）与 judge 费用（hint + effort）。判断省不省钱要看这个净额，而不是「省了多少 schema token」。
- **在哪里看**：`/smartbudget stats` 的 `小模型计费 judge billing` 行给出 judge 调用次数（含 hint）、输入/缓存读/输出 token 与按 `pricing` 计算的费用；`judge cache hits` 行给出缓存命中数与每轮/每会话上限；`缓存策略 cache policy` 行给出 `cachePolicy`、是否 `(locked)` 以及 `switches` / `blocked` / `deferred` 计数。`GET /smart-budget/auto` 的 `judge` 对象（`calls`、`hintCalls`、各 token 数、`cost`、`currency`、`pricing`、`cacheHits`、`maxJudgePerTurn`、`maxJudgePerSession`、`log` 等）和顶层 `cachePolicy` / `pricing` / `paybackTurns` / `minSavingsTokens` / `judgePolicy` 字段给 UI 与自动化读取；输入框的「判定」标签展示模型输出、选择与判定优先级。
- **计数口径**：`/smartbudget stats` 与 `GET /smart-budget/auto` 的 `switches.count` 统计所有**实际生效**的计划/预设变更，**包括首轮首次建立计划**（所以正常会话首轮后 `count` 至少为 1）；被回本门槛拦下或延后的切换不混入 `count`，单独记在 `switches.blocked` / `switches.deferred`（`pending` 为排队中的显式切换）。基准报告里的 `switches.schema` / `switches.preset` 统计的是**中途切换（首轮不算）**，与运行时 `switches.count` 口径不同，不要直接对比。
- **失败开放**：judge 超时、无可用小模型、解析失败都不阻塞发送；safe 锁后工具表保持不变；首轮则由本地规则兜底。失败原因会记在状态与 judge 日志里（`GET /smart-budget/auto` 的 `decision.error` 与 `judge.log` 可见）；`log` 默认 `false`，此时只写入状态、不打印宿主 warn，需要终端或宿主日志排查时设 `log: true`。

## 界面与命令

- **自动推理**（输入框开关）：开（默认）时插件按每条新消息写推理等级并运行 hint judge；关时完全不写 effort、不跑 hint judge。开关位置保存在插件自己的设置文件里（默认 `~/.dsh/storages/smart-budget/settings.json`，可用环境变量 `DSH_SMART_BUDGET_SETTINGS_FILE` 覆盖），不写你的 `cordis.patch.yml`。
- **聊天模式**（独立分支开关）：进入 chat 预设并展示全部工具，不运行 judge、不隐藏工具组；退出时恢复进入前的预设（没有则 `standard`）。它是显式操作，在 turn 进行中同样排期到下一个人类 turn。
- **判定标签**：浮层展示小模型返回的思考原文/选择，以及这次判定来自模型、本地规则还是手动强制，和优先级关系。
- **`smart_budget` 工具**（始终可见）：模型在发现缺少某组工具时调用它放出工具组（`groups` 或 `tier`）。safe 下：turn 空闲时放宽立即获准；若调用发生在进行中的 turn 内，工具表变更进入 `pendingManual`，从**下一个人类 turn** 开始生效（返回文本为 `Deferred to the next turn: …`，`deferredSwitches` 加一），本 turn 余下请求继续用旧表；同一调用里传的 `effort` 仍立即生效。带 `tier` 的收窄属于显式收窄，同样要过回本门槛，被拦下时保留旧表并在返回里注明原因。
- **`/smartbudget`**：

  | 用法 | 作用 |
  | --- | --- |
  | `/smartbudget` 或 `/smartbudget stats` | 立即返回：当前档位、可见/隐藏组与估算 token、累计节省估算、拦截计数、推理等级、judge 调用/token/费用与缓存命中、cachePolicy/锁定状态/切换与延后计数 |
  | `/smartbudget minimal` / `standard` / `full` | 显式固定档位（`pinned`）；safe 下收窄要过回本门槛，放宽直接生效 |
  | `/smartbudget auto` | 恢复自动选择（清除固定计划；在 safe 下重新按锁定规则开始） |
  | `/smartbudget off` | 本会话关闭预算，全部工具组可见 |

## 安装

本包是 `"private": true` 的仓库内分发插件，**不发布 npm**，所以没有 `npm install dsh-smart-budget` 这种安装方式。请用下面任一种：

1. **GitHub Release tarball（市场条目 / 手动）**：从 [GitHub Releases](https://github.com/shijinke114514/dsh-smart-budget/releases) 下载 `dsh-smart-budget-0.10.0.tgz`（或由 `pnpm pack` 在本机打包得到同名 tgz），交给 DSH 的插件安装流程 / 市场条目安装。条目模板见 [`market/entry.yml`](market/entry.yml)。
2. **本机插件管理器**：直接选择本地打好的 `dsh-smart-budget-0.10.0.tgz` 安装即可。

- 包内已带 `index.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`，不需要构建步骤。
- 兼容范围以 `package.json` 的 `engines.dsh` 为准（当前 `^0.3.0-rc.1`）。
- 版本历史与升级注意事项见 [`CHANGELOG.md`](CHANGELOG.md)。

### 在插件配置里启用

`cordis.patch.yml` 已经用 `insert` 挂上 `smart-budget`（`name: dsh-smart-budget`）。要覆盖默认配置，在插件配置处传入同名键即可（未传的键用默认值；非法值回退默认）。所有配置都在插件装配时读取一次。

## 配置项与默认值

| 配置键 | 默认值 | 说明 |
| --- | --- | --- |
| `cachePolicy` | `'safe'` | `'safe'`：首轮后锁定 schema/预设，显式操作或 `dynamic` 才可能重评。`'dynamic'`：旧的逐轮自动切换。其他值按 `'safe'` 处理 |
| `minSavingsTokens` | `'auto'` | `'auto'`：只按回本模型；正数：额外要求至少省这么多 schema token；`0`：关闭门槛与回本检查 |
| `paybackTurns` | `8` | 预计切换后还能用上这份节省的请求数（非负整数）；用于回本模型 |
| `pricing.currency` | `'CNY'` | 计费/报告币种标签 |
| `pricing.cacheHitPerM` | `0.2` | 每 1M 缓存命中输入 token 的价格 |
| `pricing.cacheMissPerM` | `2` | 每 1M 未命中输入 token 的价格 |
| `pricing.outputPerM` | `3` | 每 1M 输出 token 的价格（judge 费用也按它算输出） |
| `reasoning.maxJudgePerTurn` | `1` | 每个即将到来的 turn 最多实际 hint judge 调用次数；`0` 关闭 hint judge |
| `reasoning.judgeCacheSize` | `32` | 归一化文本 + 模型的 LRU 去重缓存条数；`0` 关闭 |
| `reasoning.maxJudgePerSession` | `40` | 每会话 judge 调用上限；hint judge 与本地规则触发的 effort judge 共用同一个 `judgeCalls` 计数（到上限后 hint 返回 `skipped: 'throttled'`、`reason: 'maxJudgePerSession'`，effort judge 静默放弃），缓存命中不占预算 |
| `reasoning.judgeLogLimit` | `20` | 会话状态/接口里保留的最近 judge 日志条数 |
| `reasoning.maxJudgeTokens` | `8` | 仅用于本地规则触发的单字 effort 兜底 judge（`askJudge`）的 `maxTokens`；hint judge 固定用 `1024`，不受此项影响 |
| `reasoning.judgeModel` | `''` | 指定 judge 模型；空串表示从当前 provider 的目录自动挑小模型（flash/lite/mini/small/nano/tiny/turbo） |
| `reasoning.judge` | `'auto'` | effort 判定的兜底方式：`'auto'` 在本地规则没把握且消息不短（≥30 字符）时追加一次小模型判定；`'rules'` 只用本地规则；`'off'` 不用小模型做 effort 判定（hint judge 仍按 `maxJudgePerTurn` 运行，不受此项影响） |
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

一个显式切回动态策略并覆盖价格的配置示例：

```yaml
# 在你的 profile / cordis 配置的插件项里（键名与插件配置一致）
cachePolicy: dynamic        # 仅建议做 A/B 对照；默认保持 safe
pricing:
  currency: CNY
  cacheHitPerM: 0.2
  cacheMissPerM: 2
  outputPerM: 3
paybackTurns: 8             # dynamic 下不参与回本判断，仅保留给 safe
minSavingsTokens: auto
reasoning:
  maxJudgePerTurn: 1
  maxJudgePerSession: 40
  judgeCacheSize: 32
```

> 注：`pricing` 可只覆盖部分字段，其余取默认。价格是成本估算与门槛计算的输入，不影响供应商实际扣费。

## 基准：可复现的离线对照

`test/benchmark.mjs` 是**完全离线、确定性的模拟**，不需要网络、API key 或真实模型调用：

- 两个固定的脚本化长会话：**场景 A「轻任务开场 · 话题多变」24 轮**（检索规则 → 概念问答 → 写脚本 → 查文档 → 调试 → 子任务 → 视频剪辑 → 插件开发 → 道谢……），中途在 `search` / `office` / `desktop` / `motion` / `team` / `routine` 与预设 `ptc` / `cordis` 之间反复切换；**场景 B「重工具开场 · 长期轻任务」18 轮**（首轮是重工具视频任务，hint 给出全部 6 组工具；之后 17 轮几乎都是聊天/问答，只在第 8、14 轮是 search）。
- 假 host 驱动**真实插件代码路径**：`apply` → hint judge 路由 `/smart-budget/auto` → `observe`（inbox / pre-step）→ `setPlan` / `reindex` → 工具 `restrict`，以及 judge 节流、去重、usage 计费。
- 假 `llm.stream` 按脚本返回确定性的 hint JSON `{mode, effort, groups}` 与 usage；不匹配任何脚本场景会直接报错，而不是悄悄回退到关键词规则。

### 复现命令

先定位 DSH 使用的 Node 可执行文件（`DSH_NODE_EXECUTABLE`，在 DSH 的 bash 环境里通常已设置；Electron 以 `ELECTRON_RUN_AS_NODE=1` 运行）：

```sh
cd plugins/dsh-smart-budget
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" test/benchmark.mjs        # 生成报告
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test test/benchmark.test.mjs   # 校验基准与报告口径（11 个用例）
```

- 脚本会把 Markdown 报告 + 一段 ```` ```json ```` 机器可读块打印到 stdout，并把同一份 JSON 写到 `test/benchmark-report.json`。
- 运行约 1–2 秒；输出是确定性的（同输入同结果）。

### 三种策略

| 策略 | 含义 |
| --- | --- |
| `full` | 参考基线：全部 103 个工具 / 6 组始终可见，不调 judge |
| `safe` | 默认策略：首轮选出工具后锁定 schema 与预设；hint judge 仍按每轮最多 1 次运行并计费（场景 B 说明：锁定宽 schema 时 judge 费会直接变成净亏损） |
| `dynamic` | 允许逐轮按 hint 切工具组与预设；每次切表都会重写前缀并计费（旧行为） |

### 计费模型（报告里写明单价）

默认单价为 CNY / 1M token：**cache hit 0.2 / cache miss 2.0 / output 3.0**（`pricing` 可覆盖）。

- 第 1 轮：所有输入 token 都是 miss。
- 之后某轮若工具 schema（及预设）未变：上一轮已发送的整段输入按 hit 计费；上一轮输出 + 本轮新增的用户/历史 token 按 miss 计费。
- 若本轮工具 schema 或预设变了：整段输入（schema + system + 历史 + 新用户消息）都按 miss 计费（「前缀重写」），主费用里单列 `rewritePenaltyCny`。
- 主请求输出按 output 价；judge 调用是额外请求，按其自己的 usage 单独计费（输入按 miss、输出按 output），并计入总费用。
- **净收益 = full 总费用 − 策略总费用（含 judge 费用与缓存重写罚金）**；正数才是省钱。

### 模拟结果（场景 A + 场景 B，默认参数）

报告由 `test/benchmark.mjs` 生成（`meta.version: 3`、`meta.scenarioCount: 2`，`meta.runCommand` 记录了复现命令）。每个场景在 `scenarios[]` 里各有一整套 `strategies.full/safe/dynamic`；顶层 `turns` / `strategies` 镜像第一个场景（A）以兼容旧读取方式。下面数字取自本次 `test/benchmark-report.json`，价格用默认价目（CNY / 1M：hit 0.2、miss 2、output 3）；两个场景的全量 schema 都是 103 个工具 / 39,966 tokens。

#### 场景 A「轻任务开场 · 话题多变」（24 轮）

| 指标 | `full`（参考基线） | `safe`（默认） | `dynamic`（对照） |
| --- | ---: | ---: | ---: |
| schema 节省 %（平均每轮） | 0% | **72.384%** | 64.178% |
| 平均每轮可见 schema tokens | 39,966 | **11,037** | 14,316.7 |
| 平均每轮省下的 schema tokens | 0 | 28,929 | 25,649.3 |
| 中途 schema 切换次数（首轮不算） | 0 | **0** | 18 |
| 中途 preset 切换次数 | 0 | 0 | 4 |
| hint 建议的组变化 / 其中被忽略 | 0 / 0 | 18 / 18 | 18 / 0 |
| 主请求缓存命中率 | 95.025% | 93.849% | 16.546% |
| 缓存重写额外 miss tokens | 0 | **0** | 436,267 |
| judge 实际调用（hint + effort） | 0 | 24（24 + 0） | 24（24 + 0） |
| judge 费用（CNY） | 0 | 0.042262 | 0.042260 |
| 主请求费用（CNY） | 0.389014 | 0.198082 | 0.995720 |
| 其中缓存重写罚金（CNY） | 0 | 0 | 0.785281 |
| **总费用（CNY，主请求 + judge）** | **0.389014** | **0.240344** | **1.037980** |
| 净收益 `netSavingsCny`（CNY，正 = 比 full 省） | 0 | **+0.148669** | **−0.648966** |
| `netCostDeltaPct`（正 = 比 full 便宜） | 0% | **+38.217%** | **−166.823%** |
| `paybackTurn`（累计首次 ≥ full 的轮次） | —（不适用） | 1 | 1 |
| `everPaidBack` / `paidBack`（曾追平 / 结束时仍净省） | — / — | true / **true** | true / **false** |
| 最终累计净收益（CNY） | 0 | **+0.148669** | **−0.648966** |

- **`safe`**：首轮定在 `search` 组（11,037 tokens，24 轮不变）；之后 18 次 hint 建议的组变化全部被锁定忽略，schema 与预设切换都是 0，没有重写罚金，命中率 93.849%。schema 平均少 72.384%，judge 24 次共 ¥0.042262，总费用 ¥0.240344，比 full 的 ¥0.389014 省 ¥0.148669（总费用低 38.217%）。第 1 轮后累计追平，结束时仍净省（`paidBack: true`）。
- **`dynamic`**：schema 平均省 64.178%，但 18 次 schema 切换 + 4 次 preset 切换（第 20–23 轮，ptc / cordis 来回）让主请求命中率跌到 16.546%，多出 436,267 个重写 miss tokens、缓存重写罚金 ¥0.785281；judge 24 次 ¥0.042260。总费用 ¥1.037980，比 full 贵 166.823%（净收益 **−¥0.648966**）。第 1 轮累计曾短暂为正（`everPaidBack: true`、`paybackTurn: 1`），但结束时净亏（`paidBack: false`）——**只看回本点会被骗，必须看最终累计净收益**。
- **`full`**：103 个工具始终可见、不调 judge、无插件；总费用 ¥0.389014。

#### 场景 B「重工具开场 · 长期轻任务」（18 轮）

| 指标 | `full`（参考基线） | `safe`（默认） | `dynamic`（对照） |
| --- | ---: | ---: | ---: |
| schema 节省 %（平均每轮） | 0% | **0%** | 72.285% |
| 平均每轮可见 schema tokens | 39,966 | **39,966** | 11,076.7 |
| 中途 schema 切换次数（首轮不算） | 0 | **0** | 5 |
| 中途 preset 切换次数 | 0 | 0 | 0 |
| hint 建议的组变化 / 其中被忽略 | 0 / 0 | 5 / 5 | 5 / 0 |
| 主请求缓存命中率 | 94.207% | 94.207% | 58.699% |
| 缓存重写额外 miss tokens | 0 | **0** | 101,877 |
| judge 实际调用（hint + effort） | 0 | 18（18 + 0） | 18（18 + 0） |
| judge 费用（CNY） | 0 | 0.031604 | 0.031604 |
| 主请求费用（CNY） | 0.260093 | 0.260093 | 0.284012 |
| 其中缓存重写罚金（CNY） | 0 | 0 | 0.183379 |
| **总费用（CNY，主请求 + judge）** | **0.260093** | **0.291697** | **0.315616** |
| 净收益 `netSavingsCny`（CNY，正 = 比 full 省） | 0 | **−0.031604** | **−0.055523** |
| `netCostDeltaPct`（正 = 比 full 便宜） | 0% | **−12.151%** | **−21.347%** |
| `paybackTurn`（累计首次 ≥ full 的轮次） | —（不适用） | **null（从未追平）** | 6 |
| `everPaidBack` / `paidBack`（曾追平 / 结束时仍净省） | — / — | false / **false** | true / **false** |
| 最终累计净收益（CNY） | 0 | **−0.031604** | **−0.055523** |

- **`safe`：这一场是净亏的。** 首轮视频任务的 hint 给出全部 6 组工具，首轮之后锁定为全量 schema（39,966 tokens，18 轮不变，schema 节省 0%）；锁定后 5 次建议缩小的 hint 全部被忽略（`suppressedGroupChanges: 5`）。主请求费用与 full 完全相同（¥0.260093，命中率 94.207%），但 18 轮仍每轮运行 1 次 hint judge，共 18 次 ¥0.031604，全部计入总费用 → 总费用 ¥0.291697，比 full **高 12.151%**（净收益 **−¥0.031604**，`paybackTurn: null`、`everPaidBack: false`）。**这就是「长会话可能净亏」的直接证据**：schema 没多省，judge 费用却一直累积。
- **`dynamic`**：第 2 轮起跟随 hint 切到最小工具集（9,156 tokens，33 个工具，6 组全部隐藏），第 8、14 轮为 search 切到 11,037 tokens（44 个工具），第 9、15 轮又切回 9,156 tokens：共 5 次 schema 切换（第 2、8、9、14、15 轮），重写额外 miss 101,877 tokens，罚金 ¥0.183379，命中率 58.699%。主请求 ¥0.284012 + judge ¥0.031604 = 总费用 ¥0.315616，比 full 贵 21.347%（净 **−¥0.055523**）。第 6 轮累计曾短暂为正（+¥0.001017，`paybackTurn: 6`、`everPaidBack: true`），但第 8、14 轮的换表重写把收益打回去，最终 `paidBack: false`。
- **`full`**：¥0.260093。

**把两个场景放在一起看**：`safe` 在首轮就选中够用的窄工具集、且会话足够长时能省（场景 A：总费用低 38.217%）；首轮选宽时省不到 schema、还要一直付 judge（场景 B：总费用高 12.151%）。`dynamic` 在两个场景都因缓存重写净亏（场景 A 总费用高 166.823%、场景 B 高 21.347%；`netCostDeltaPct` 为负就表示比 full 贵）。两个场景的 judge 都是每轮 1 次、按文本去重命中 0 次；`warnings` 都为空——本模拟里没有触发回本门槛拦截：safe 下 hint 变化被锁定直接忽略，dynamic 不设门槛。回本模型只作用于 `safe` 下锁定之后的**显式**收窄（`/smartbudget` 切档、带 `tier` 的 `smart_budget` 调用）。

**本模拟不衡量任务成功率**：`safe` 锁在首轮的工具集，场景 A 后段（16–18 轮）的视频/团队/桌面任务仍按便宜的锁定 schema 计费，场景 B 后段轻任务按全量 schema 计费；真实场景里模型需要调用 `smart_budget` 放出工具组，那会改变工具表（这条路径不在脚本里，另有测试覆盖）。`dynamic` 的 4 次 preset 切换（A 第 20–23 轮）被记录并触发重规划，但模拟里各预设共用同一份工具目录，所以这些轮仍按 `standard` 工具表计 token。

### 怎么读这份报告

报告是「模拟账单」，不是真实账单；它回答的是「在这些假设下，缓存重写吃不吃得消、judge 费用会不会反超」，而不是「真实模型质量如何」。每个场景各看各的 `scenarios[i].strategies`（顶层 `strategies` 只是场景 A 的镜像）。按这个顺序看：

1. **先看 `schema.savedPct` / `schema.avgVisibleTokens`**：单轮少带了多少 schema token。它只是账面节省，不等于费用节省。
2. **再看 `tokens.rewriteExtraMissTokens`、`cost.rewritePenaltyCny`、`switches.schema` / `switches.preset`**：为了这份节省，打断了几次前缀缓存、多付了多少 miss。切换越多，重写罚金越高。
3. **看 `cost.mainCny` + `cost.judgeCny` = `cost.totalCny`**：主请求与 judge 的合计模拟支出（含缓存重写罚金）；然后看 `vsFull.netSavingsCny`（正 = 比 full 省，= 毛节省 − judge 费用）与 `vsFull.netCostDeltaPct`（正 = 总费用比 full 低百分之几，负 = 比 full 贵百分之几；`identityHolds` 应为 `true`）。
4. **看 `payback` 三个字段一起**：`paybackTurn` 是逐轮累计净收益（full 总费用 − 策略总费用）首次 ≥ 0 的轮次，`null` 表示在本次会话里从未追平；`everPaidBack` 表示是否曾追平过；`paidBack = paybackTurn !== null && finalCumulativeNetSavingsCny ≥ 0`，表示**结束时仍然是净省**。回本点不等于最终结果——`dynamic` 第 1 轮就追平，但随后重写罚金累积，最终净收益 −¥0.647313、`paidBack: false`。`full` 基线的 `payback.notApplicable` 为 `true`。
5. **看 `judge.calls`、`judge.hintCalls`、`judge.costCny`**：节流是否生效（场景 A 的 24 轮里最多 24 次、场景 B 的 18 轮里最多 18 次 hint 调用）、judge 本身花掉多少；再看 `switches.hintGroupChanges` / `suppressedGroupChanges`，判断节省是真的落到了工具表上，还是被锁定拦掉了。
6. 最后再看逐轮表 `perTurn`：每轮 `schemaTokens`、`cacheHit` / `cacheMiss`、`extraMissFromSchema`、`rewritePenaltyCny`、`outputTokens`、`mainCostCny`、`judgeCalls`、`judgeCostCny`、`totalCny`，定位钱花在哪一轮。

### 报告字段

| 位置 | 字段 | 含义 |
| --- | --- | --- |
| `meta` | `version`、`simulated`、`offline`、`network`、`turns`、`scenarioCount`、`scenarios`、`scenariosSummary`、`scenariosNote`、`generator`、`runCommand`、`assumptions` | 报告版本（3）、模拟/离线声明、轮数与场景清单（A 24 轮、B 18 轮）、各场景净收益摘要、生成器、复现命令与建模假设；每个场景自己的 `meta.scenario` / `meta.assumptions` 在 `scenarios[i].meta` |
| `scenarios[]`（顶层） | `id`、`name`、`description`、`turns`、`meta`、`strategies` | 每个长会话场景的完整结果：`strategies.full/safe/dynamic` 各带 schema/tokens/cost/perTurn/judge/switches/payback/vsFull/warnings |
| `turns`、`strategies`（顶层） | 同场景 A | 兼容旧读取方式的镜像，只等于 `scenarios[0]`（场景 A），不是全部 |
| `pricing`（顶层） | `currency`、`cacheHitPerM`、`cacheMissPerM`、`outputPerM` | 每百万 token 的命中 / 未命中 / 输出单价（默认 CNY 0.2 / 2 / 3） |
| `strategies`（顶层） | `full`、`safe`、`dynamic` | 三个策略各自一整套下面的字段 |
| `schema` | `fullSchemaTokens`、`avgVisibleTokens`、`avgSavedTokensPerTurn`、`savedTokensTotal`、`savedPct` | 全量 schema / 平均可见 / 平均每轮省 / 累计省 / 节省百分比 |
| `tokens` | `inputTotal`、`inputHit`、`inputMiss`、`hitRatePct`、`outputTotal`、`schemaRewriteEvents`、`rewriteMissTokens`、`rewriteExtraMissTokens` | 主请求 token 结构、命中率、重写总 miss 与其中「额外」多付的部分 |
| `cost` | `mainCny`、`rewritePenaltyCny`、`judgeCny`、`totalCny` | 主请求费用、其中重写罚金、judge 费用、总计 |
| `judge` | `calls`、`hintCalls`、`refineCalls`、`inputTokens`、`outputTokens`、`costCny`、`avgCostPerCallCny`（另有 `hintInputTokens`、`hintOutputTokens`） | judge 调用次数与 token/费用汇总 |
| `switches` | `schema`、`preset`、`hintGroupChanges`、`suppressedGroupChanges`、`hintGroupChangeTurns`、`presetDetails` | 中途 schema / 预设切换次数（首轮不算）、hint 建议变化次数与被锁定忽略的次数、发生变化的轮次、preset 切换明细（from/to/via） |
| `payback` | `paybackTurn`、`paidBack`、`everPaidBack`、`notApplicable`、`finalCumulativeNetSavingsCny`、`cumulativeNetSavingsCny[]` | 首次累计追平 full 的轮次（`null` = 从未追平）、结束时是否仍净省、是否曾追平、是否不适用（full）、最终累计净收益与逐轮累计 |
| `vsFull` | `fullTotalCny`、`grossMainSavingsCny`、`judgeCostCny`、`netSavingsCny`、`netCostDeltaPct`、`identityHolds` | 与 full 对比：毛节省、judge 成本、净收益（正 = 省）、净费用变化百分比（正 = 更便宜）、恒等式 `grossMainSavingsCny − judgeCostCny = netSavingsCny` 是否成立 |

（以 `test/benchmark-report.json` 里的最终键名为准；`node -e` 或任意 JSON 查看器都可直接读。）

### 早期单次 A/B（历史数据，不是当前结论）

旧文档里「实测省 58% / 约 90% 费用」来自更早版本的**单次简单任务 A/B（2 次请求）**：该次任务里 prompt token 从 101,141 降到 42,273（少约 58%），费用约降 90%。这个数据**只描述那一次简单任务、两次请求**，且：

- **judge 费用未计入**；
- **缓存机会成本未计入**（没有计算工具表/预设变化造成的缓存重写损失）；
- **长会话可能净亏**，不能外推到多轮、多话题或重工具会话；上面的两个离线场景就是用来量化这一点的（场景 B 里 safe 净亏 ¥0.031604、dynamic 净亏 ¥0.055523）；
- **不是普遍保证**，也不代表当前版本的典型效果。

因此它不再作为本插件的宣传结论；当前版本的口径以上一节的离线基准与限制说明为准。

## 已知限制与不保证

- 基准是**模拟**：假 host、脚本化 judge JSON 与 usage；数字是模型化的估算费用，不是实际账单，也不衡量回答质量。真实命中率、缓存 TTL/计费策略、工具表内容、消息长度都会改变结果。
- **长会话可能净亏**：`safe` 的收益取决于首轮锁定的工具集是否够用、会话有多长。场景 B 中首轮锁了全量 schema（省 0），18 轮仍付 18 次 judge → 比 full 贵 12.151%；场景 A 中首轮锁定 search、24 轮省 72.384% schema → 比 full 便宜 38.217%。judge 每轮都计费，schema 节省为零或很少时它会直接变成净亏损。
- `schema` token 估算按字符数 / 3.5 折算，与 tokenizer 的真实计数有偏差；`/smartbudget stats` 的估算 token 用于比较大小，不等于计费。
- 默认 `pricing` 只是参考价，请按你的 provider 实际价目配置；估错会改变回本判断。
- `safe` 的代价是可能错过后续真正需要的小工具表：首轮之后不再自动缩表，若首轮选得偏宽，整个会话都要带着那份 schema；需要时可显式 `/smartbudget` 或用 `smart_budget` 调整（收窄仍受回本门槛约束）。
- 若供应商不提供前缀缓存或命中很弱，`delta` 变小、回本更容易，但插件依然按 `pricing` 估算，不探测真实缓存命中。
- 在 PTC / `run_code` 模式下，工具调用由代码运行时代理，按工具隐藏可能不适用（命令输出会提示）。
- hint judge 是额外的模型请求：有延迟与费用，依赖 provider 模型目录里能找到小模型；自动推理关闭或聊天模式下不调用。
- 任何内部错误一律 fail open：宁可保留工具表，也不让会话坏掉。

## License

MIT
