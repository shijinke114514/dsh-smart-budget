/**
 * dsh-smart-budget — keep only the tool groups the current task actually needs.
 *
 * Why this exists: every tool a session can see is re-sent as a schema on every
 * model request. A profile with search, office, a motion-graphics MCP, desktop,
 * team and scheduling tools carries tens of thousands of tokens of schemas on
 * each request, whether or not the user said "hi".
 *
 * How it works: the plugin reads the user's own words with a local
 * keyword/structure pass (no extra model call), decides which *groups* of tools
 * that request could plausibly need, and hides every other group from this
 * session's model-facing tool list with a scoped `tools.restrict({ deny })`.
 * A hidden tool's schema costs nothing.
 *
 * The model is difficulty + topic, not difficulty alone. A hard debugging task
 * still does not need video-production tools, so a "full" tier keyed on
 * difficulty would give back every token the plugin just saved. Instead:
 *
 *   visible groups = tier baseline  ∪  groups the message talks about
 *
 * Two deliberate constraints:
 *   1. Cache first: the default `cachePolicy: 'safe'` allows ONE decision on the
 *      first real turn (before any provider prompt cache exists) and then locks
 *      the tool table/preset for the rest of the session (`state.cacheLocked`).
 *      Changing the tool set or preset invalidates the prompt-prefix cache from
 *      the first changed schema, so after the lock those changes are only
 *      applied by an explicit user/model switch that is queued for the next
 *      turn and must pass the payback estimate (`computeSwitchDecision`, with
 *      `minSavingsTokens: 'auto'` by default). Reasoning effort can still move
 *      per message because it does not touch the cached prefix.
 *      `cachePolicy: 'dynamic'` opts back into the old per-message topic/preset
 *      switching for benchmark comparison.
 *   2. Everything fails open. Any error leaves the session with its current tool
 *      set rather than a broken one; a hint answer that cannot be parsed never
 *      changes anything. Judge calls are throttled per turn, deduplicated in a
 *      bounded LRU, capped per session and billed from real usage when the model
 *      reports it (otherwise estimated).
 *
 * Escape hatch: `smart_budget` is always visible and always callable. The model
 * can raise its own budget; the user can pin one with `/smartbudget`.
 */

import { homedir } from 'node:os'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  THUNDER_VERSION,
  DEFAULT_THUNDER_CONFIG,
  ThunderRuntime,
  normalizeThunderConfig,
  buildToolMenuDirectory,
  searchToolDirectory,
  nearestToolNames,
  buildHandoffCapsule,
  evaluateMenuStrategy,
  simulateLaneRouting,
  toolSignature,
  createThunderState,
} from './thunder.js'

/** Always-visible escape hatch. Thunder optionally registers a second, likewise always-visible router. */
const GATE_TOOL = 'smart_budget'
/** A small router registered only while Thunder is on; legacy calls stay unchanged. */
const THUNDER_TOOL = 'thunder_router'

/**
 * Where the sidebar switch keeps its position. A plugin-owned file, not the
 * user's cordis.patch.yml: this is a runtime preference, not composition.
 * `DSH_SMART_BUDGET_SETTINGS_FILE` exists so tests never touch the real file.
 */
function autoSettingsFile() {
  const override = typeof process.env.DSH_SMART_BUDGET_SETTINGS_FILE === 'string'
    ? process.env.DSH_SMART_BUDGET_SETTINGS_FILE
    : ''
  return override !== '' ? override : join(homedir(), '.dsh', 'storages', 'smart-budget', 'settings.json')
}

function readSettingsFile() {
  try {
    const parsed = JSON.parse(readFileSync(autoSettingsFile(), 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeSettingsFile(patch) {
  try {
    mkdirSync(dirname(autoSettingsFile()), { recursive: true })
    const next = { ...readSettingsFile(), ...patch }
    writeFileSync(autoSettingsFile(), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

/** `undefined` means "never switched": the config default applies. */
function readAutoPreference() {
  const parsed = readSettingsFile()
  return typeof parsed.autoReasoning === 'boolean' ? parsed.autoReasoning : undefined
}

function writeAutoPreference(value) {
  return writeSettingsFile({ autoReasoning: value })
}

/** Whether the mode judge may choose 聊天模式. Off by default: chat has only web tools. */
function readAllowChatPreference() {
  const parsed = readSettingsFile()
  return typeof parsed.allowChat === 'boolean' ? parsed.allowChat : undefined
}

function writeAllowChatPreference(value) {
  return writeSettingsFile({ allowChat: value })
}

/** Sources that carry a human's own words; injected context never reaches the classifier. */
const HUMAN_SOURCES = new Set(['user', 'im', 'schedule', 'retry'])

/**
 * How a delegated prompt reaches a subagent. Read only for the session's FIRST
 * classification: a delegation usually embeds instructions that mention tools,
 * and classifying later context text would let a stray word ("office",
 * "desktop") permanently widen the plan through the monotone union.
 */
const DELEGATION_SOURCES = new Set(['agent-message', 'team-message'])

/** Ordered from cheapest to most capable. */
const TIER_ORDER = ['minimal', 'standard', 'full']

/**
 * Default groups. `match` entries are tool-name globs (`*` only); `keywords`
 * are matched case-insensitively against the user's message text.
 */
const DEFAULT_GROUPS = {
  search: {
    title: 'Web search, fetching and research',
    match: [
      'web_search*', 'advanced_search', 'multi_search', 'platform_search', 'domain_search',
      'video_search', 'weather', 'free_search_test', 'cache_search', 'research', 'web_fetch*',
    ],
    keywords: [
      '搜索', '检索', '查一下', '查查', '搜一下', '调研', '资料', '最新', '新闻', '引用', '来源',
      '文献', '论文', '价格', '汇率', '天气', '官网', '网址', '链接', '出处',
      'search', 'look up', 'lookup', 'research', 'latest', 'news', 'paper', 'price',
      'weather', 'citation', 'source', 'http', 'www.', '.com', '.org', '.cn',
    ],
  },
  office: {
    title: 'Word, PowerPoint and Excel documents',
    match: ['office*', 'document_render', 'document_convert', 'document_recalculate'],
    keywords: [
      'ppt', 'pptx', 'word', 'docx', 'excel', 'xlsx', '表格', '文档', '幻灯片', '演示文稿',
      '报告', 'office', 'spreadsheet', 'deck', 'slide',
    ],
  },
  motion: {
    title: 'Motion graphics and video production',
    match: ['mcp__openmotion__*'],
    keywords: [
      '视频', '剪辑', '动画', '转场', '字幕', '短片', '影片', '成片', '视频模板',
      '宣传片', '素材', '混剪', '片头', '片尾', '录屏', '剪成', '配乐',
      'video', 'motion', 'timeline', 'film', 'trailer', 'subtitle', 'footage',
    ],
  },
  desktop: {
    title: 'Desktop control and screen capture',
    match: ['windows_desktop', 'windows_mcp_doctor', 'mcp__windows__*'],
    keywords: [
      '截图', '桌面', '窗口', '剪贴板', '点击', '鼠标', '键盘',
      '截个图', '点一下', '界面', '按钮',
      'screenshot', 'clipboard', 'desktop', 'click', 'window',
    ],
  },
  team: {
    title: 'Subagents, workflows and the shared task board',
    match: [
      'subagent*', 'workflow', 'send_message', 'list_agents', 'wait_agent',
      'team_task_*', 'list_subagent_models',
    ],
    keywords: [
      '并行', '子任务', '子agent', '子 agent', '代理', '团队', '批量处理', '同时处理',
      'workflow', 'subagent', 'parallel', 'delegate', 'fork',
    ],
  },
  routine: {
    title: 'Scheduling, goals, plugins and skills',
    match: [
      'schedule_*', 'create_goal', 'update_goal', 'get_goal',
      'plugin_manager', 'skill', 'cordis_inspect', 'ops_discover_tools', 'ops_status',
    ],
    keywords: [
      '定时', '每天', '每周', '提醒', '日程', '插件', '技能', '目标', '计划任务',
      'schedule', 'reminder', 'cron', 'plugin', 'skill', 'goal',
    ],
  },
}

/**
 * Each tier is the *baseline* set of groups it keeps visible. Topic groups the
 * message actually mentions are added on top, so a `standard` tier never blocks
 * the one group the request is about.
 */
const DEFAULT_TIERS = {
  minimal: [],
  standard: ['search'],
  full: ['search', 'office', 'motion', 'desktop', 'team', 'routine'],
}

/** Groups a substantial task is likely to need on top of its topic groups. */
const HEAVY_GROUPS = ['team', 'routine']

/** Words that usually mean a request needs the wider kit rather than a chat reply. */
const HEAVY_HINTS = [
  '实现', '重构', '架构', '调试', '部署', '迁移', '排查', '优化', '修复', '设计', '接入',
  '写一个', '跑测试', '单元测试', '数据库', '接口', '前后端',
  'implement', 'refactor', 'architect', 'debug', 'deploy', 'migrate', 'optimi', 'fix',
  'design', 'integrate', 'build a', 'unit test', 'database', 'pipeline',
]

/** Above this length a message is treated as a substantial task, not chatter. */
const HEAVY_LENGTH = 600

/**
 * Requests that cannot plausibly need an external capability: a greeting, a
 * bare arithmetic question, a one-line definition, a unit conversion, or a
 * short translation. Precision matters far more than coverage — a missed
 * hiding opportunity only costs tokens, while a wrong one costs the task.
 * Anything that also asks for an outward action cancels the shortcut.
 */
const TOOL_FREE_PATTERNS = [
  /^(你好|您好|hi|hello|hey|嗨|在吗|在么|早上好|上午好|中午好|下午好|晚上好|晚安|早|谢谢|多谢|感谢|辛苦了|好的|好吧|好|ok|okay|收到|明白|了解了|知道了|再见|拜拜|嗯+|哦+|哈+)([\s!！。.~～,，、?？]+)?$/i,
  /^(请)?(帮我)?(计算|算一下|算算|算出|求值|解一下).{0,80}$/i,
  /^[^a-z]{0,20}[0-9][0-9\s.+\-*/^×÷()（）]*[=＝]?\s*(是多少|等于多少|得多少|结果)?[?？]?$/i,
  /\d+\s*的\s*\d+\s*次方/,
  /^(什么是|何为|解释一下|解释|定义|what is|what's|define)\s*\S{1,24}$/i,
  /\d+(\.\d+)?\s*(公里|千米|米|分米|厘米|毫米|英里|英尺|英寸|公斤|千克|克|斤|磅|吨|升|毫升|加仑|摄氏度|华氏度|km|cm|mm|mi|ft|in|kg|g|lb|t|l|ml|℃|℉|°c|°f)\s*(等于|=|换算成?|转换?成?|是多少|to|in)\s*/i,
  /^(请)?(帮我)?(翻译|translate)\b.{1,120}$/i,
]

/** Evidence that the message asks for an outward action, which cancels the tool-free shortcut. */
const ACTION_VERBS = [
  '搜索', '检索', '查一下', '查查', '搜一下', '调研', '读取', '读一下', '打开', '写入', '创建', '新建',
  '保存', '运行', '执行', '安装', '部署', '发送', '下载', '上传', '抓取', '爬取', '截图', '点击',
  '导出', '生成', '制作', '渲染', '提交', '推送', '连接', '调用', '做一份',
  'search', 'fetch', 'read ', 'open ', 'write', 'create', 'save', 'run ', 'exec', 'install',
  'deploy', 'send ', 'download', 'upload', 'crawl', 'screenshot', 'click', 'export',
  'render', 'commit', 'push ', 'call ',
]

/** Tools that are expected to be called again with the same arguments. */
const DEFAULT_REPEAT_EXEMPT = [
  'job_output', 'job_list', 'wait_agent', 'team_task_list', 'list_agents',
  'cache_search', 'get_goal', 'list_subagent_models',
]

/**
 * The full reasoning ladder, cheapest first. Any level a model declares is
 * reachable — the plugin never invents one, it maps its decision onto what the
 * model actually offers.
 */
const EFFORT_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'max']

/**
 * Structure-based effort scoring.
 *
 * Evidence, not intuition: [The Reasoning Tax, arXiv 2608.26235] finds that
 * task STRUCTURE predicts the value of extra thinking far better than nominal
 * difficulty — sequential inference chains (proofs, algorithm derivation,
 * competitive-programming-style code) gain; knowledge recall loses even when
 * the question is hard. [When More Thinking Hurts, Findings of ACL 2026] adds
 * that the marginal return turns negative at high budgets: overthinking can
 * talk a model out of an answer it already had right.
 *
 * So this scores the SHAPE of the request instead of its vocabulary:
 *   inference chain > code generation > causal debugging > design > plain edit
 * and explicitly demotes knowledge recall, which must not escalate just
 * because the topic sounds deep.
 */
const STRUCTURE_SIGNALS = [
  {
    // Sequential inference chain: the highest measured marginal value.
    weight: 3,
    test: /证明|推导|推演|归纳|反证|形式化|正确性|复杂度分析|算法复杂度|多跳|逐步推理|凭什么|prove|derive|induction|proof|multi.?step|step by step|walk me through/i,
  },
  {
    // Code generation / algorithm work (LiveCodeBench-like).
    weight: 2,
    test: /实现|写(个|一个)?\s*(代码|函数|脚本|程序|插件)|算法|数据结构|重构|单元测试|集成测试|接口设计|数据库设计|SQL\s*(查询|优化|语句|索引)|性能调优|优化到|并发控制/,
  },
  {
    // Causal debugging chain: hypothesis, evidence, elimination.
    weight: 2,
    test: /根因|定位|排查|竞态|死锁|内存泄漏|复现|崩溃|报错|异常|超时|失败|跑不通|跑不起来|为什么.*(崩|挂|慢)|cannot find|not found|error:|exception|root cause|diagnos|deadlock|race condition|memory leak/i,
  },
  {
    // Planning and trade-offs: real, but cheaper than a chain of inference.
    weight: 1,
    test: /架构|设计|取舍|权衡|方案|对比|选型|迁移|分布式|微服务|限流|熔断|一致性|architect|trade.?off|design of|migrat/i,
  },
  {
    // Ordinary but real work: editing, tooling, fetching, writing documents.
    // Not hard, but not chatter either — it keeps the session off the floor.
    weight: 1,
    test: /修|改成|改动|改一下|添加|删除|删掉|构建|搭建|安装|配置|升级|依赖|部署|提交|合并|审查|review|diff|文档|报告|表格|幻灯片|整理|生成|搜索|查找|调研|分析|函数|抽成|提取|抽象|合并成/i,
  },
  {
    // Knowledge recall: LOW marginal value even when the topic is hard.
    weight: -2,
    test: /是什么|什么是|的定义|定义是|解释一下|区别(是|在哪)?|原理是什么|怎么用|如何理解|是谁|历史上|what is |define |difference between/i,
  },
]

/** Connecting words that reveal several sub-tasks in one request (GAIA L2/L3). */
const MULTI_PART = /并且|然后|同时|另外|以及|接着|还要|再帮我|顺便|\n\s*\d[.、)]/g

/** Built-in list price, CNY per 1M tokens. DeepSeek public pricing: cache hit
 * input 0.2, cache miss input 2.0, output 3.0 (10x hit/miss spread). */
const DEFAULT_PRICING = Object.freeze({
  currency: 'CNY',
  cacheHitPerM: 0.2,
  cacheMissPerM: 2,
  cacheWritePerM: 2,
  outputPerM: 3,
})
const DEFAULT_PAYBACK_TURNS = 8
const CACHE_POLICIES = ['safe', 'dynamic']
const DEFAULT_JUDGE_LOG_LIMIT = 20
const DEFAULT_JUDGE_CACHE_SIZE = 32
const DEFAULT_MAX_JUDGE_PER_TURN = 1

const DEFAULTS = {
  mode: 'auto',
  initialTier: 'standard',
  groups: DEFAULT_GROUPS,
  tiers: DEFAULT_TIERS,
  neverHide: [],
  strictness: 'standard',
  // Cache-first tool planning. 'safe' (default) allows one real first-turn
  // decision, then locks the tool schema/preset so the provider prefix cache
  // stays valid. 'dynamic' restores the legacy per-turn switching path and is
  // kept for A/B benchmarking.
  cachePolicy: 'safe',
  pricing: { ...DEFAULT_PRICING },
  paybackTurns: DEFAULT_PAYBACK_TURNS,
  // Off by default. It was meant to avoid churn in tiny profiles, but a
  // session created before the registry finishes registering tools reads as
  // "saves almost nothing", flips the plan to full, and the monotone union
  // then pins it there for the rest of the session. Opt in only if you know
  // your tool catalog is always warm.
  // 'auto' = only switch when the prefix-cache payback model says it pays off.
  // A number is an explicit minimum saved-schema floor; 0 disables thresholds.
  minSavingsTokens: 'auto',
  repeatLimit: 2,
  repeatExempt: DEFAULT_REPEAT_EXEMPT,
  // Let the plugin pick the conversation mode (agent preset) for a session's
  // first message. Gated by the same auto-reasoning switch at runtime.
  autoPreset: true,
  // Opt-in task-level autopilot. Disabled by default: enabling it is an
  // explicit experiment, never a silent change to the safe v0.14 baseline.
  thunder: normalizeThunderConfig(undefined),
  reasoning: {
    mode: 'auto',
    // Whether the plugin may choose the reasoning level at all. The sidebar
    // switch writes its position to a plugin-owned file; this is the default
    // until someone flips it. On = the plugin decides every message and
    // overwrites whatever the composer had; off = it never writes an effort.
    autoSelect: true,
    defaultEffort: 'low',
    minEffort: 'low',
    // Off by default (`low` = no extra floor). deepseek-flash declares
    // ["off","low","high","max"] — no `medium` — so a `medium` floor would map
    // to `high` and make every tool-ish message expensive. Use `minEffort`
    // instead when you want a hard floor.
    toolFloor: 'low',
    judge: 'auto',
    judgeModel: '',
    maxJudgeTokens: 8,
    maxJudgePerTurn: DEFAULT_MAX_JUDGE_PER_TURN,
    maxJudgePerSession: 40,
    judgeCacheSize: DEFAULT_JUDGE_CACHE_SIZE,
    judgeLogLimit: DEFAULT_JUDGE_LOG_LIMIT,
    // After safe mode locks the prompt prefix, a judge can no longer change
    // the preset or tool groups. 'rules' (default) therefore stops paying
    // for new judge calls altogether; 'auto' explicitly opts into effort-only
    // judging, still subject to the cost / cooldown / breaker gates below.
    lockedJudge: 'rules',
    // Hard per-session judge spend cap, in the pricing currency. 0 blocks all.
    maxJudgeCostPerSession: 0.05,
    // The judge must not consume more than this fraction of the schema
    // savings the plugin can actually prove (hidden schema tokens x hit price).
    // 0 means no judge spend is allowed once the accounting starts.
    judgeCostRatioLimit: 0.5,
    // The ratio breaker only starts judging after this many real judge calls
    // have been observed (0 or 1 checks after the first call). The hard
    // per-session reservation cap remains active from the very first call.
    judgeBreakerMinCalls: 3,
    // Minimum gap between two real judge dispatches in the same turn.
    judgeCooldownMs: 4000,
  },
  log: false,
}

// DSH 0.4 exposes turn boundaries through the `agents` service and expects
// scoped tool reads/restrictions to use the Agent key. Declaring both here
// prevents the plugin from activating before those services are ready.
export const inject = ['tools', 'agents']
// New pure helpers are also named exports for offline consumers; the full test
// surface (including the legacy helpers) stays available via `__testing`.
export {
  computeSwitchDecision,
  estimateContextTokens,
  judgeCost,
  extractUsage,
  normalizeUsage,
  normalizePricing,
  estimateUsageText,
  hashText,
  normalizeJudgeText,
  judgeCacheKey,
  judgeInputTokenBound,
  judgeCallCostBound,
}

/* ------------------------------------------------------------------ *
 * config normalization
 * ------------------------------------------------------------------ */

function mergeGroups(base, override) {
  const out = {}
  for (const [key, value] of Object.entries(base)) out[key] = { ...value }
  for (const [key, value] of Object.entries(override ?? {})) {
    if (value === null || value === false) { delete out[key]; continue }
    if (typeof value !== 'object') continue
    out[key] = { ...(out[key] ?? {}), ...value }
  }
  return out
}

function mergeTiers(base, override, groupKeys) {
  const out = {}
  for (const [key, value] of Object.entries(base)) out[key] = [...value]
  for (const [key, value] of Object.entries(override ?? {})) {
    if (Array.isArray(value)) out[key] = [...value]
  }
  // Never let a tier name a group that does not exist.
  for (const key of Object.keys(out)) out[key] = out[key].filter((group) => groupKeys.includes(group))
  return out
}

function nonNegativeNumber(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

function normalizePricing(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const cacheMissPerM = nonNegativeNumber(input.cacheMissPerM, DEFAULT_PRICING.cacheMissPerM)
  return {
    currency: typeof input.currency === 'string' && input.currency.trim() !== ''
      ? input.currency.trim()
      : DEFAULT_PRICING.currency,
    cacheHitPerM: nonNegativeNumber(input.cacheHitPerM, DEFAULT_PRICING.cacheHitPerM),
    cacheMissPerM,
    // Cache writes are billed by the provider at a configured rate. When the
    // caller does not specify one, follow the miss price (never the hit price).
    cacheWritePerM: nonNegativeNumber(input.cacheWritePerM, cacheMissPerM),
    outputPerM: nonNegativeNumber(input.outputPerM, DEFAULT_PRICING.outputPerM),
  }
}

/** Judge pricing is a partial override of the main pricing table. */
function normalizeJudgePricing(raw, main) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const miss = nonNegativeNumber(input.cacheMissPerM, main.cacheMissPerM)
  return {
    currency: typeof input.currency === 'string' && input.currency.trim() !== ''
      ? input.currency.trim()
      : main.currency,
    cacheHitPerM: nonNegativeNumber(input.cacheHitPerM, main.cacheHitPerM),
    cacheMissPerM: miss,
    cacheWritePerM: nonNegativeNumber(input.cacheWritePerM, nonNegativeNumber(input.cacheMissPerM, main.cacheWritePerM)),
    outputPerM: nonNegativeNumber(input.outputPerM, main.outputPerM),
  }
}

function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const groups = mergeGroups(DEFAULTS.groups, input.groups)
  const groupKeys = Object.keys(groups)
  const tiers = mergeTiers(DEFAULTS.tiers, input.tiers, groupKeys)
  const mode = typeof input.mode === 'string' ? input.mode : DEFAULTS.mode
  const initialTier = TIER_ORDER.includes(input.initialTier) ? input.initialTier : DEFAULTS.initialTier
  const strictness = ['loose', 'standard', 'strict'].includes(input.strictness)
    ? input.strictness
    : DEFAULTS.strictness
  const minSavingsTokens = Number.isFinite(input.minSavingsTokens) && input.minSavingsTokens >= 0
    ? input.minSavingsTokens
    : DEFAULTS.minSavingsTokens
  const cachePolicy = input.cachePolicy === 'dynamic' ? 'dynamic' : 'safe'
  const pricing = normalizePricing(input.pricing)
  const paybackTurns = Number.isFinite(input.paybackTurns) && input.paybackTurns >= 0
    ? Math.floor(input.paybackTurns)
    : DEFAULTS.paybackTurns
  const repeatLimit = Number.isFinite(input.repeatLimit) && input.repeatLimit >= 1
    ? Math.floor(input.repeatLimit)
    : DEFAULTS.repeatLimit
  const reasoningInput = input.reasoning && typeof input.reasoning === 'object' ? input.reasoning : {}
  const judgePricing = normalizeJudgePricing(reasoningInput.judgePricing, pricing)
  const reasoning = {
    mode: ['auto', 'off'].includes(reasoningInput.mode) ? reasoningInput.mode : DEFAULTS.reasoning.mode,
    autoSelect: reasoningInput.autoSelect !== false,
    defaultEffort: EFFORT_ORDER.includes(reasoningInput.defaultEffort)
      ? reasoningInput.defaultEffort
      : DEFAULTS.reasoning.defaultEffort,
    minEffort: EFFORT_ORDER.includes(reasoningInput.minEffort)
      ? reasoningInput.minEffort
      : DEFAULTS.reasoning.minEffort,
    toolFloor: reasoningInput.toolFloor === null
      ? null
      : (EFFORT_ORDER.includes(reasoningInput.toolFloor) ? reasoningInput.toolFloor : DEFAULTS.reasoning.toolFloor),
    judge: ['auto', 'rules', 'off'].includes(reasoningInput.judge) ? reasoningInput.judge : DEFAULTS.reasoning.judge,
    judgeModel: typeof reasoningInput.judgeModel === 'string' ? reasoningInput.judgeModel : '',
    maxJudgeTokens: Number.isFinite(reasoningInput.maxJudgeTokens) && reasoningInput.maxJudgeTokens >= 1
      ? Math.floor(reasoningInput.maxJudgeTokens)
      : DEFAULTS.reasoning.maxJudgeTokens,
    maxJudgePerTurn: Number.isFinite(reasoningInput.maxJudgePerTurn) && reasoningInput.maxJudgePerTurn >= 0
      ? Math.floor(reasoningInput.maxJudgePerTurn)
      : DEFAULTS.reasoning.maxJudgePerTurn,
    maxJudgePerSession: Number.isFinite(reasoningInput.maxJudgePerSession) && reasoningInput.maxJudgePerSession >= 0
      ? Math.floor(reasoningInput.maxJudgePerSession)
      : DEFAULTS.reasoning.maxJudgePerSession,
    judgeCacheSize: Number.isFinite(reasoningInput.judgeCacheSize) && reasoningInput.judgeCacheSize >= 0
      ? Math.floor(reasoningInput.judgeCacheSize)
      : DEFAULTS.reasoning.judgeCacheSize,
    judgeLogLimit: Number.isFinite(reasoningInput.judgeLogLimit) && reasoningInput.judgeLogLimit >= 1
      ? Math.floor(reasoningInput.judgeLogLimit)
      : DEFAULTS.reasoning.judgeLogLimit,
    lockedJudge: reasoningInput.lockedJudge === 'auto' ? 'auto' : DEFAULTS.reasoning.lockedJudge,
    maxJudgeCostPerSession: nonNegativeNumber(reasoningInput.maxJudgeCostPerSession, DEFAULTS.reasoning.maxJudgeCostPerSession),
    judgeCostRatioLimit: Number.isFinite(reasoningInput.judgeCostRatioLimit)
      && reasoningInput.judgeCostRatioLimit >= 0 && reasoningInput.judgeCostRatioLimit <= 1
      ? reasoningInput.judgeCostRatioLimit
      : DEFAULTS.reasoning.judgeCostRatioLimit,
    judgeCooldownMs: nonNegativeNumber(reasoningInput.judgeCooldownMs, DEFAULTS.reasoning.judgeCooldownMs),
    judgeBreakerMinCalls: Number.isFinite(reasoningInput.judgeBreakerMinCalls) && reasoningInput.judgeBreakerMinCalls >= 0
      ? Math.floor(reasoningInput.judgeBreakerMinCalls)
      : DEFAULTS.reasoning.judgeBreakerMinCalls,
  }
  return {
    mode,
    initialTier,
    groups,
    tiers,
    groupKeys,
    neverHide: Array.isArray(input.neverHide) ? input.neverHide.filter((name) => typeof name === 'string') : [],
    strictness,
    cachePolicy,
    pricing,
    judgePricing,
    paybackTurns,
    minSavingsTokens,
    repeatLimit,
    repeatExempt: Array.isArray(input.repeatExempt)
      ? input.repeatExempt.filter((name) => typeof name === 'string')
      : [...DEFAULT_REPEAT_EXEMPT],
    reasoning,
    autoPreset: input.autoPreset !== false,
    thunder: normalizeThunderConfig(input.thunder),
    log: input.log === true,
  }
}

/* ------------------------------------------------------------------ *
 * name and text matching
 * ------------------------------------------------------------------ */

/** Translate a tool-name glob (`*` wildcard only) into a RegExp. */
function globToRegExp(glob) {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`)
}

function buildMatchers(config) {
  const matchers = {}
  for (const [key, group] of Object.entries(config.groups)) {
    const patterns = Array.isArray(group.match) ? group.match.filter((p) => typeof p === 'string') : []
    matchers[key] = patterns.map(globToRegExp)
  }
  return matchers
}

function buildKeywords(config) {
  const keywords = {}
  for (const [key, group] of Object.entries(config.groups)) {
    const list = Array.isArray(group.keywords) ? group.keywords.filter((k) => typeof k === 'string' && k !== '') : []
    keywords[key] = list.map((k) => k.toLowerCase())
  }
  return keywords
}

function groupOf(name, matchers) {
  for (const [key, regexps] of Object.entries(matchers)) {
    if (regexps.some((re) => re.test(name))) return key
  }
  return undefined
}

/** Concatenate the text blocks of the messages a human actually wrote. */
/** Concatenate text blocks from messages whose source is in `sources`. */
function textFrom(messages, sources) {
  const parts = []
  for (const message of Array.isArray(messages) ? messages : []) {
    const kind = message?.source?.kind
    if (!sources.has(kind)) continue
    const content = Array.isArray(message?.content) ? message.content : []
    for (const block of content) {
      if (block?.type !== 'text' || typeof block.text !== 'string' || block.text === '') continue
      // DSH injects runtime context and the skill catalog as `user`-role
      // messages. They are not the user's words, and they list tool names
      // ("office", "desktop", "search"), which would otherwise make every
      // message look like a high-effort task that needs every tool group.
      if (block.text.trimStart().startsWith('<system-reminder')) continue
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/** A human's own words only. */
function humanText(messages) {
  return textFrom(messages, HUMAN_SOURCES)
}

/**
 * The task part of a delegated prompt.
 *
 * A delegation usually carries the task in its first paragraph and then a pile
 * of instructions — which routinely name tools ("use web_search", "no desktop
 * capture"). Feeding all of that to a keyword classifier lets those words widen
 * the plan, so only the opening paragraph is trusted.
 */
function delegationText(messages) {
  const raw = textFrom(messages, DELEGATION_SOURCES)
  if (raw === '') return ''
  const firstParagraph = raw.split(/\n\s*\n/)[0] ?? raw
  return firstParagraph.slice(0, 400).trim()
}

/* ------------------------------------------------------------------ *
 * classification
 * ------------------------------------------------------------------ */

function groupsFor(text, keywords) {
  const lower = text.toLowerCase()
  const matched = new Set()
  for (const [key, list] of Object.entries(keywords)) {
    if (list.some((word) => lower.includes(word))) matched.add(key)
  }
  return matched
}

function looksHeavy(text) {
  if (text.length >= HEAVY_LENGTH) return true
  if (text.includes('```')) return true
  const lower = text.toLowerCase()
  return HEAVY_HINTS.some((word) => lower.includes(word))
}

/**
 * True only for the narrow, high-confidence shapes that cannot need an outward
 * action. Everything else falls through to the normal topic classification, so
 * an unrecognised request keeps its tools.
 */
function looksToolFree(text) {
  if (text.length > 220) return false
  const lower = text.toLowerCase()
  if (ACTION_VERBS.some((verb) => lower.includes(verb))) return false
  return TOOL_FREE_PATTERNS.some((pattern) => pattern.test(text))
}

/**
 * Decide which groups to keep visible for one batch of user text.
 *
 * The baseline tier reflects how much work the message implies; the matched
 * topic groups are added on top so the request never loses the one group it is
 * about. Plain chatter keeps nothing.
 */
function classify(text, config, keywords) {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (trimmed === '') {
    const keep = new Set(config.tiers[config.initialTier] ?? [])
    return { tier: config.initialTier, matched: [], keep, reason: 'no human text' }
  }
  // A high-confidence "no outward action" shape wins over any keyword it
  // happens to contain — "1公里等于多少米" mentions no tool, and the word that
  // matched a keyword must not smuggle a tool group back in.
  if (looksToolFree(trimmed)) {
    return { tier: 'minimal', matched: [], keep: new Set(config.tiers.minimal ?? []), reason: 'tool-free request' }
  }
  const matched = groupsFor(trimmed, keywords)
  const heavy = looksHeavy(trimmed)
  const tier = matched.size > 0 || heavy ? 'standard' : 'minimal'
  const keep = new Set(config.tiers[tier] ?? [])
  for (const group of matched) keep.add(group)
  if (heavy) for (const group of HEAVY_GROUPS) if (config.groupKeys.includes(group)) keep.add(group)
  const reason = heavy ? 'substantial task' : matched.size > 0 ? 'topic match' : 'plain message'
  return { tier, matched: [...matched], keep, reason }
}

/** The effort a local rule alone picks, and whether that rule is confident. */
function ruleEffort(text, defaultEffort) {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (trimmed === '' || looksToolFree(trimmed)) return { effort: defaultEffort, confident: true }

  let score = 0
  let inference = false
  for (const signal of STRUCTURE_SIGNALS) {
    if (!signal.test.test(trimmed)) continue
    // Knowledge-recall demotion only applies to a request that is ONLY recall.
    // "这个内存泄漏的根因是什么？帮我排查定位" contains 是什么 but is a real
    // debugging chain, and must not be pushed down by that phrase.
    if (signal.weight < 0 && score > 0) continue
    score += signal.weight
    if (signal.weight === 3) inference = true
  }
  // Several sub-tasks in one request: GAIA calls this Level 2+, and it needs
  // planning across parts rather than one answer.
  const parts = (trimmed.match(MULTI_PART) ?? []).length
  if (parts >= 2 || (trimmed.length >= 200 && score > 0)) score += 1
  // A very long single request is rarely a one-liner.
  if (trimmed.length >= 400) score += 1

  // A pure inference chain is the highest-value class there is, so it reaches
  // the top level once it is really about proving/deriving something. "证明一下
  // 这个配置对不对" stays one rung lower.
  // The qualifier must be something BESIDES the proof verb itself: "证明" is the
  // trigger, so listing it here would make every proof request qualify.
  const qualifiedProof = inference && /定理|算法|最优|正确性|复杂度|不等式|归纳|反证|形式化|数学|洛伦兹|推导|theorem|correctness/i.test(trimmed)
  const effort = score >= 5 || (score >= 3 && qualifiedProof)
    ? 'max'
    : score >= 2 ? 'high' : score >= 1 ? 'medium' : defaultEffort
  // Confident when the structure is clearly lopsided in either direction; an
  // ambiguous mid-length text still goes to the small judge.
  const confident = score >= 2 || score <= -1 || trimmed.length <= 20
  return { effort, confident }
}

/* ------------------------------------------------------------------ *
 * the hint judge — one small-model call decides mode + effort + groups
 *
 * While the user is typing (pause 350ms) the client reports the draft. A
 * tiny model call reads the message and answers one line of JSON:
 *
 *   {"mode":"standard","effort":"medium","groups":["search","desktop"]}
 *
 *   mode    a session capability profile (agent preset):
 *             chat     聊天模式  web search + text only; NO files, NO terminal
 *             standard 标准模式  files, shell, desktop, office — full working set
 *             ptc      PTC 模式  standard + batch tool orchestration
 *             cordis   创造模式  building DSH plugins / presets / themes / skills
 *             minimal  极简模式  terminal + image reading only
 *             ops-ptc  OPS(PTC)  the ops_* tool face
 *   effort  off | minimal | low | medium | high | max
 *   groups  which tool groups must stay visible (subset of config.groups)
 *
 * All three decisions used to be keyword tables; a word list kept misreading
 * real requests ("现在帮我把 B 站整好" → 聊天模式 with two web tools). The
 * keyword tables stay only as a fallback for a message that was sent before
 * the model answered.
 * ------------------------------------------------------------------ */

/** The priority order the hint prompt teaches the judge (also shown in the UI). */
const JUDGE_PRIORITY = [
  '用户明确要求切换模式 → 照用户说的选',
  '要碰这台电脑 / 文件 / 应用 / 设置 / 硬件 / 网络做实事（修、改、装、回退、查、开、清、搜）→ 标准模式，哪怕口气随意',
  '开发 DSH 的插件 / 预设 / 主题 / 技能 → 创造模式',
  '对一批项做大量重复工具调用并筛选 / 去重 / 统计 / 汇总 → PTC 模式（有 ops_* 工具时 OPS (PTC)）',
  '当前已是工作模式、只是寒暄或确认 → 保持当前模式',
  '拿不准 → 标准模式（自动模式从不选聊天模式；聊天模式由它自己的分支开关切换）',
]

/**
 * Prompt for the hint judge. Exported for tests.
 * options: { roster: [{id,name,description}], groups: [{name,title}],
 *            current?, previous? }
 * 聊天模式 is NEVER part of automatic judging: it is its own branch switch.
 */
function buildHintPrompt(text, options) {
  const roster = (options?.roster ?? []).filter((p) => p && p.id !== 'chat')
  const groupList = options?.groups ?? []
  const current = options?.current
  const previous = options?.previous
  const modeLines = roster.map((p) => {
    const name = p.name && p.name !== p.id ? ` (${p.name})` : ''
    const description = p.description ? `: ${String(p.description).replace(/\s+/g, ' ').slice(0, 200)}` : ''
    return `- ${p.id}${name}${description}`
  })
  const groupLines = groupList.map((g) => `- ${g.name}: ${g.title}`)
  const parts = [
    'You are the routing model of a DeepSeek Harness session. Read ONE new user message (the previous message is context only).',
    'Decide what this task ACTUALLY needs and answer with exactly one line of compact JSON.',
    '',
    '1) "mode" — the session capability profile (agent preset). Available:',
    ...modeLines,
  ]
  parts.push('聊天模式 (chat) is a separate branch selected only by its own switch — never choose chat here. The lightest automatic mode is standard.')
  parts.push(
    '',
    '2) "effort" — reasoning effort for this message: one of off, low, medium, high, max.',
    '   off: greeting or pure small talk. low: simple answer or a single lookup. medium: ordinary coding, editing, a normal multi-step task.',
    '   high: root-cause debugging, architecture or design trade-off, non-trivial algorithm. max: formal proof or a hard derivation.',
    '',
    '3) "groups" — which tool groups must stay visible for this task. Pick ONLY the groups it needs (empty array when no tool is needed):',
    ...groupLines,
    '',
  )
  parts.push(`Current session mode: ${current ?? '(unknown)'}`)
  if (previous) parts.push(`Previous user message: "${String(previous).replace(/\s+/g, ' ').slice(0, 300)}"`)
  parts.push(
    '',
    'New user message:',
    String(text).slice(0, 1200),
    '',
    'Answer with ONE line of JSON and nothing else:',
    '{"mode":"<mode id>","effort":"<off|low|medium|high|max>","groups":["<group id>", ...]}',
    '',
    'How to decide:',
    '- Judge what the message asks the agent to DO, not how technical it sounds.',
    '- Anything that touches this computer / files / apps / settings / hardware / the network for a real task (fix, change, install, roll back, check, open, clean, search…) -> standard, even when worded casually.',
    '- Pure conversation, explanation, knowledge question, translation or writing text alone -> use standard (chat is a separate branch and never chosen automatically).',
    '- Building DSH plugins / presets / themes / skills -> cordis. Many repetitive tool calls over a list of items -> ptc.',
    '- If the user explicitly asks to switch mode, choose the mode they asked for.',
    '- If the current mode is already a working mode and the message is only an acknowledgement or small talk, keep the current mode id.',
    '- When unsure, choose standard (it can always answer text, while chat is a separate switch).',
    '- groups: include "search" only if web lookup is needed; "desktop" for screen / desktop control; "office" for Word / PPT / Excel documents; "motion" for video or animation; "team" for subagents / task board; "routine" for schedules / reminders / plugins / skills. Leave out what the task does not need.',
  )
  return parts.join('\n')
}

/**
 * Parse the hint judge answer. Returns { mode?, effort?, groups? } containing
 * only values that are valid against the roster / group list; an answer with
 * no valid field (or not JSON) gives undefined. Exported for tests.
 */
function parseHintAnswer(answer, options) {
  const raw = String(answer ?? '')
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  let json
  try {
    json = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return undefined
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return undefined
  const modes = (options?.roster ?? []).map((p) => p.id)
  const groupNames = (options?.groups ?? []).map((g) => g.name)
  const out = {}
  if (typeof json.mode === 'string') {
    const m = json.mode.trim().toLowerCase()
    if (modes.includes(m)) out.mode = m
  }
  if (typeof json.effort === 'string') {
    const e = json.effort.trim().toLowerCase()
    if (EFFORT_ORDER.includes(e)) out.effort = e
  }
  if (Array.isArray(json.groups)) {
    const picked = json.groups
      .filter((g) => typeof g === 'string')
      .map((g) => g.trim().toLowerCase())
      .filter((g) => groupNames.includes(g))
    out.groups = [...new Set(picked)]
  }
  if (out.mode === undefined && out.effort === undefined && out.groups === undefined) return undefined
  return out
}

/**
 * Raise the chosen level to the tool floor when the message needs a tool group.
 *
 * A request that touches a tool group is real work even when no effort keyword
 * matched, so it must not run on the lowest level. Pure chatter keeps the low
 * default and stays cheap.
 */
function effortWithToolFloor(tier, verdict, config) {
  const floor = config.reasoning.toolFloor
  if (floor === null || floor === undefined) return tier
  const needsTools = verdict.matched.length > 0 || verdict.tier !== 'minimal'
  if (!needsTools) return tier
  return EFFORT_ORDER.indexOf(tier) >= EFFORT_ORDER.indexOf(floor) ? tier : floor
}

/** The nearest declared effort, preferring to escalate over to de-escalate. */
function pickEffort(wanted, declared, floor) {
  const ids = declared.map((id) => String(id).toLowerCase())
  // A configured floor wins: never let a session sit below the level the user
  // asked for as a minimum.
  const floorIndex = floor === undefined ? -1 : EFFORT_ORDER.indexOf(floor)
  const wantedIndex = Math.max(EFFORT_ORDER.indexOf(wanted), floorIndex)
  if (wantedIndex < 0) return undefined
  // Exact, then nearest at-or-above, then strictly above the floor. Searching
  // downward would otherwise pick a level below the configured minimum.
  for (let step = wantedIndex; step < EFFORT_ORDER.length; step += 1) {
    const id = EFFORT_ORDER[step]
    if (ids.includes(id)) return declared[ids.indexOf(id)]
  }
  for (let step = wantedIndex - 1; step > floorIndex; step -= 1) {
    const id = EFFORT_ORDER[step]
    if (ids.includes(id)) return declared[ids.indexOf(id)]
  }
  return undefined
}

/** A label for a visible group set, used only for display. */
function labelFor(keep, config) {
  const exact = (list) => list.length === keep.size && list.every((group) => keep.has(group))
  for (const tier of TIER_ORDER) {
    if (exact(config.tiers[tier] ?? [])) return tier
  }
  // A topic group on top of a baseline tier is a real, expected shape: report
  // it as a custom budget rather than mislabelling it as the baseline.
  return keep.size === 0 ? 'minimal' : 'custom'
}

function sameSet(a, b) {
  if (a.size !== b.size) return false
  for (const value of a) if (!b.has(value)) return false
  return true
}

/* ------------------------------------------------------------------ *
 * token estimate
 * ------------------------------------------------------------------ */

/** Rough schema cost. Deliberately conservative; this only sizes the report. */
function estimateTokens(definition) {
  try {
    const name = typeof definition?.name === 'string' ? definition.name : ''
    const description = typeof definition?.description === 'string' ? definition.description : ''
    const parameters = definition?.parameters === undefined ? '' : JSON.stringify(definition.parameters)
    return Math.max(0, Math.round((name.length + description.length + parameters.length) / 3.5))
  } catch {
    return 0
  }
}

/* ------------------------------------------------------------------ *
 * cache-first helpers: usage, pricing, payback, judge accounting
 * ------------------------------------------------------------------ */

function firstFinite(...values) {
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) return value
  return undefined
}

/**
 * Normalize the various provider usage shapes into the host's mutually
 * exclusive buckets.
 *
 * Host/DEEPSEEK usage (`inputTokens`, `cacheReadTokens`, `cacheWriteTokens`,
 * `outputTokens`) already reports uncached (cache-miss) input separately from
 * cache reads/writes. `inputTokens` is therefore the MISS bucket — it must
 * never have cache buckets subtracted from it again.
 *
 * Legacy prompt-style objects (`promptTokens` / `prompt_tokens` /
 * `promptTokenCount`) report the full input length instead, so for those only
 * we compute `miss = prompt - cacheRead - cacheWrite`.
 *
 * Output is always canonical: `inputTokens` aliases `missInputTokens`,
 * `totalInputTokens = miss + cacheRead + cacheWrite`, and
 * `totalTokens = totalInputTokens + outputTokens` unless the provider gave an
 * explicit total.
 */
function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  // Provider/host bucket names: input is the cache-miss bucket.
  const missRaw = firstFinite(
    raw.inputTokens, raw.input_tokens, raw.missInputTokens, raw.miss_input_tokens,
    raw.inputTokenCount, raw.uncachedInputTokens,
  )
  // Legacy prompt names: prompt is the full input length including cache.
  const promptRaw = firstFinite(
    raw.promptTokens, raw.prompt_tokens, raw.promptTokenCount, raw.prompt_token_count,
  )
  const totalInputRaw = firstFinite(
    raw.totalInputTokens, raw.total_input_tokens, raw.promptTokensTotal,
  )
  const outputRaw = firstFinite(
    raw.outputTokens, raw.completionTokens, raw.output_tokens, raw.completion_tokens,
    raw.candidatesTokenCount, raw.outputTokenCount,
  )
  const cacheRead = firstFinite(
    raw.cacheReadTokens, raw.cache_read_input_tokens, raw.cacheReadInputTokens,
    raw.cache_read_tokens, raw.prompt_cache_hit_tokens, raw.cachedTokens, raw.cached_tokens,
  )
  const cacheWrite = firstFinite(
    raw.cacheWriteTokens, raw.cache_creation_input_tokens, raw.cacheWriteInputTokens,
    raw.cache_write_tokens, raw.cache_creation_tokens,
  )
  const reasoning = firstFinite(raw.reasoningTokens, raw.reasoning_tokens, raw.reasoningTokenCount)
  const total = firstFinite(raw.totalTokens, raw.total_tokens, raw.totalTokenCount)
  if (missRaw === undefined && promptRaw === undefined && totalInputRaw === undefined
    && outputRaw === undefined
    && cacheRead === undefined && cacheWrite === undefined) return undefined
  const cacheReadTokens = Math.max(0, cacheRead ?? 0)
  const cacheWriteTokens = Math.max(0, cacheWrite ?? 0)
  const outputTokens = Math.max(0, outputRaw ?? 0)
  let missInputTokens
  let totalInputTokens
  if (missRaw !== undefined) {
    // Canonical host shape: buckets are mutually exclusive.
    missInputTokens = Math.max(0, missRaw)
    totalInputTokens = missInputTokens + cacheReadTokens + cacheWriteTokens
  } else if (totalInputRaw !== undefined || promptRaw !== undefined) {
    // Legacy flat prompt shape: subtract cached buckets once.
    totalInputTokens = Math.max(0, totalInputRaw ?? promptRaw)
    missInputTokens = Math.max(0, totalInputTokens - cacheReadTokens - cacheWriteTokens)
  } else {
    // Only cache buckets were reported; treat them as the whole input.
    missInputTokens = 0
    totalInputTokens = cacheReadTokens + cacheWriteTokens
  }
  return {
    inputTokens: missInputTokens,
    missInputTokens,
    outputTokens,
    totalTokens: total ?? (totalInputTokens + outputTokens),
    totalInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens: reasoning ?? 0,
  }
}

/** Find a usage object in an llm.stream chunk, final value, or response. */
function extractUsage(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 3) return undefined
  const direct = normalizeUsage(value)
  // A bare token-usage object has no nested containers; only trust it when it
  // actually carries at least one recognized field.
  if (direct) return direct
  for (const key of ['usage', 'tokenUsage', 'token_usage']) {
    if (value[key] && typeof value[key] === 'object') {
      const found = normalizeUsage(value[key])
      if (found) return found
    }
  }
  for (const key of ['message', 'result', 'response', 'final', 'output', 'data', 'chunk', 'delta']) {
    if (value[key] && typeof value[key] === 'object') {
      const found = extractUsage(value[key], depth + 1)
      if (found) return found
    }
  }
  return undefined
}

/** Character-based fallback when the provider gives no usage at all. */
function estimateUsageText(prompt, answer) {
  const p = typeof prompt === 'string' ? prompt.length : 0
  const a = typeof answer === 'string' ? answer.length : 0
  const inputTokens = Math.max(0, Math.round(p / 3.5))
  const outputTokens = Math.max(0, Math.round(a / 3.5))
  return {
    inputTokens,
    missInputTokens: inputTokens,
    outputTokens,
    totalInputTokens: inputTokens,
    totalTokens: inputTokens + outputTokens,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    source: 'estimated',
  }
}

/**
 * Judge cost model (same table as the main model), price per 1M tokens:
 *   cost = (missInput * cacheMissPerM
 *         + cacheRead * cacheHitPerM
 *         + cacheWrite * cacheWritePerM
 *         + output * outputPerM) / 1e6
 * where the buckets come straight from normalizeUsage(): host usage is already
 * mutually exclusive. cacheWritePerM defaults to the configured miss price.
 */
function judgeCost(rawUsage, rawPricing) {
  const usage = normalizeUsage(rawUsage) ?? {
    inputTokens: 0, missInputTokens: 0, outputTokens: 0, totalInputTokens: 0, totalTokens: 0,
    cacheReadTokens: 0, cacheWriteTokens: 0,
  }
  const pricing = normalizePricing(rawPricing)
  const missTokens = usage.missInputTokens
  const cacheReadTokens = usage.cacheReadTokens
  const cacheWriteTokens = usage.cacheWriteTokens
  const outputTokens = usage.outputTokens
  const cost = (
    missTokens * pricing.cacheMissPerM
    + cacheReadTokens * pricing.cacheHitPerM
    + cacheWriteTokens * pricing.cacheWritePerM
    + outputTokens * pricing.outputPerM
  ) / 1e6
  return {
    cost,
    inputTokens: missTokens,
    missTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    totalInputTokens: usage.totalInputTokens,
    totalTokens: usage.totalTokens,
    currency: pricing.currency,
  }
}

/** Fixed allowance for chat-template tokens around the prompt text. */
const JUDGE_INPUT_OVERHEAD_TOKENS = 256

function utf8ByteLength(text) {
  const value = String(text ?? '')
  if (typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function') {
    return Buffer.byteLength(value, 'utf8')
  }
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length
  return value.length * 3
}

/**
 * Conservative input-token upper bound for one judge request. A byte-level
 * tokenizer emits at most one token per UTF-8 byte for ordinary text; the
 * fixed allowance covers chat-template tokens around it.
 */
function judgeInputTokenBound(prompt) {
  return utf8ByteLength(prompt) + JUDGE_INPUT_OVERHEAD_TOKENS
}

/**
 * Worst-case cost of one judge call before it is dispatched. Input is priced
 * at the highest configured input rate (a cache-miss write is never cheaper
 * than the bound assumes), and output uses the request's max-token ceiling.
 * The reservation is only as strong as these two provider guarantees: usage
 * must not exceed the byte-derived input bound or the requested maxTokens.
 */
function judgeCallCostBound(options = {}) {
  const pricing = normalizePricing(options.pricing ?? options.judgePricing)
  const rawInput = options.inputTokens ?? (options.prompt === undefined ? 0 : judgeInputTokenBound(options.prompt))
  const inputTokens = Number.isFinite(rawInput) && rawInput > 0 ? Math.ceil(rawInput) : 0
  const rawOutput = options.maxOutputTokens ?? 0
  const maxOutputTokens = Number.isFinite(rawOutput) && rawOutput > 0 ? Math.ceil(rawOutput) : 0
  const inputRatePerM = Math.max(pricing.cacheHitPerM, pricing.cacheMissPerM, pricing.cacheWritePerM)
  const cost = (inputTokens * inputRatePerM + maxOutputTokens * pricing.outputPerM) / 1e6
  return {
    inputTokens,
    maxOutputTokens,
    inputRatePerM,
    outputRatePerM: pricing.outputPerM,
    cost,
    currency: pricing.currency,
  }
}

/**
 * Pure policy fingerprint used by the late-verdict guard. It takes every
 * mutable policy input explicitly so the regression suite can verify that
 * locking a safe plan (rules mode), toggling auto reasoning off→on, changing
 * the mode epoch, forcing an effort or changing judge pricing invalidates an
 * answer that was dispatched under the previous snapshot. A turn bump is
 * deliberately not included: an effort verdict for the same draft normally
 * lands on the following step.
 */
function effortJudgePolicySnapshotFor(policyConfig, state, autoReasoningValue, chatBranchValue, autoPolicyEpochValue) {
  const locked = policyConfig.cachePolicy === 'safe' && state.cacheLocked === true
  const effortPermitted = !locked || policyConfig.reasoning.lockedJudge === 'auto'
  return [
    `autoEpoch:${autoPolicyEpochValue}`,
    `modeEpoch:${state.judgePolicyEpoch ?? 0}`,
    `auto:${autoReasoningValue === true ? 1 : 0}`,
    `chat:${chatBranchValue === true ? 1 : 0}`,
    `mode:${state.mode ?? ''}`,
    `policy:${policyConfig.cachePolicy}`,
    `lockedJudge:${policyConfig.reasoning.lockedJudge}`,
    `effortPermitted:${effortPermitted === true ? 1 : 0}`,
    `forced:${state.forcedEffort ?? ''}`,
    `judge:${policyConfig.reasoning.judge}`,
    `judgeModel:${policyConfig.reasoning.judgeModel}`,
    `maxJudgeTokens:${policyConfig.reasoning.maxJudgeTokens}`,
    `judgePricing:${policyConfig.judgePricing.currency}:${policyConfig.judgePricing.cacheHitPerM}:${policyConfig.judgePricing.cacheMissPerM}:${policyConfig.judgePricing.cacheWritePerM}:${policyConfig.judgePricing.outputPerM}`,
  ].join('\u0001')
}

function normalizeJudgeText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

function hashText(text) {
  const value = String(text ?? '')
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function judgeCacheKey(normalizedText, model, scope) {
  const base = `${normalizedText}\u0000${model}`
  return typeof scope === 'string' && scope !== '' ? `${scope}\u0000${base}` : base
}

function contentChars(value) {
  if (typeof value === 'string') return value.length
  if (!Array.isArray(value)) return 0
  let chars = 0
  for (const part of value) {
    if (typeof part === 'string') { chars += part.length; continue }
    if (part && typeof part === 'object' && typeof part.text === 'string') chars += part.text.length
  }
  return chars
}

function messagesChars(messages) {
  if (!Array.isArray(messages)) return 0
  let chars = 0
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    chars += contentChars(message.content)
    if (typeof message.text === 'string') chars += message.text.length
    if (message.content === undefined && message.parts !== undefined) chars += contentChars(message.parts)
    // Tool-call arguments are part of the prompt prefix too.
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        try { chars += JSON.stringify(call).length } catch { /* ignore */ }
      }
    }
  }
  return chars
}

/**
 * Estimate the current prompt prefix in tokens.
 * Inputs (all optional):
 *   usage: a TokenUsage-shaped object (real usage wins when total input > 0);
 *   messages/texts/text/chars: history text for the character fallback;
 *   schemaTokens: token cost of the OLD schema already in the prefix;
 *   systemTokens: extra system prompt tokens (default 0).
 * When real usage is available its total input (miss + cache read + cache
 * write) already includes the old schema and the whole prompt prefix, so it is
 * returned as-is. We must not add schemaTokens on top or take max() against
 * it. Without usage the character fallback is round(chars / 3.5) +
 * systemTokens + schemaTokens.
 */
function estimateContextTokens(input = {}) {
  const options = input && typeof input === 'object' ? input : {}
  const schemaTokens = nonNegativeNumber(Number(options.schemaTokens), 0)
  const systemTokens = nonNegativeNumber(Number(options.systemTokens), 0)
  const usage = normalizeUsage(options.usage)
  if (usage && usage.totalInputTokens > 0) return Math.round(usage.totalInputTokens)
  let chars = 0
  if (Array.isArray(options.messages)) chars = messagesChars(options.messages)
  else if (Array.isArray(options.texts)) chars = options.texts.reduce((sum, item) => sum + (typeof item === 'string' ? item.length : 0), 0)
  else if (typeof options.text === 'string') chars = options.text.length
  else if (typeof options.chars === 'number' && Number.isFinite(options.chars)) chars = Math.max(0, options.chars)
  return Math.round(chars / 3.5) + systemTokens + schemaTokens
}

/**
 * Payback model for changing the tool schema / preset prefix.
 *
 * Switching invalidates the cached old prefix: contextTokens - oldSchemaTokens
 * plus the OLD schema must be re-read at the cache-miss price instead of the
 * cache-hit price (delta = miss - hit), and the NEW schema is seen for the
 * first time at the miss price. Every later request is cheaper by the schema
 * difference at the hit price. In the same currency unit (per 1M tokens):
 *
 *   costOfSwitch = (nonSchemaContext + newSchemaTokens) * delta
 *   savings      = remainingRequests * savedTokens * hit
 *   netBenefit   = savings - costOfSwitch          (CNY, already / 1e6)
 *   breakEvenSavedTokens = ceil((nonSchema + oldSchema) * delta / (R*hit + delta))
 *                          (solved from netBenefit > 0 with new = old - saved)
 *
 * contextTokens INCLUDES oldSchemaTokens; messages/usage are optional inputs
 * for estimateContextTokens inside this pure function.
 * pure options: savedTokens, oldSchemaTokens, newSchemaTokens, contextTokens,
 * remainingRequests (or paybackTurns), pricing, minSavingsTokens, messages,
 * texts, text, chars, systemTokens.
 */
function computeSwitchDecision(options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const pricing = normalizePricing(opts.pricing)
  const oldSchema = Math.max(0, Number.isFinite(opts.oldSchemaTokens) ? opts.oldSchemaTokens : 0)
  const savedRaw = Number.isFinite(opts.savedTokens)
    ? opts.savedTokens
    : (Number.isFinite(opts.newSchemaTokens) ? oldSchema - Math.max(0, opts.newSchemaTokens) : 0)
  const newSchema = Number.isFinite(opts.newSchemaTokens)
    ? Math.max(0, opts.newSchemaTokens)
    : Math.max(0, oldSchema - savedRaw)
  const saved = Math.max(0, savedRaw)
  const remainingRaw = firstFinite(opts.remainingRequests, opts.paybackTurns)
  const remainingRequests = remainingRaw === undefined ? DEFAULT_PAYBACK_TURNS : Math.max(0, remainingRaw)
  const contextTokens = Number.isFinite(opts.contextTokens)
    ? Math.max(0, opts.contextTokens)
    : (oldSchema + estimateContextTokens({
      usage: opts.usage,
      messages: opts.messages,
      texts: opts.texts,
      text: opts.text,
      chars: opts.chars,
      systemTokens: opts.systemTokens,
    }))
  const delta = Math.max(0, pricing.cacheMissPerM - pricing.cacheHitPerM)
  const nonSchema = Math.max(0, contextTokens - oldSchema)
  // per-token amounts first, then convert to currency by /1e6
  const costOfSwitch = ((nonSchema + newSchema) * delta) / 1e6
  const savings = (remainingRequests * saved * pricing.cacheHitPerM) / 1e6
  const netBenefit = savings - costOfSwitch
  let breakEvenSavedTokens
  if (delta === 0) breakEvenSavedTokens = 0
  else {
    const denom = remainingRequests * pricing.cacheHitPerM + delta
    const numer = (nonSchema + oldSchema) * delta
    breakEvenSavedTokens = denom <= 0 ? Infinity : (numer <= 0 ? 0 : Math.floor(numer / denom) + 1)
  }
  const floor = Number.isFinite(opts.minSavingsTokens) && opts.minSavingsTokens > 0 ? opts.minSavingsTokens : 0
  let reason
  if (savedRaw <= 0) reason = 'no-savings'
  else if (floor > 0 && saved < floor) reason = 'below-min-savings'
  else if (netBenefit <= 0) reason = 'payback-not-met'
  else reason = 'allowed'
  return {
    allowed: reason === 'allowed',
    netBenefit,
    breakEvenSavedTokens,
    costOfSwitch,
    savings,
    reason,
    savedTokens: saved,
    oldSchemaTokens: oldSchema,
    newSchemaTokens: newSchema,
    contextTokens,
    remainingRequests,
    pricing,
  }
}

/** Pure verdict helper: model-selected group names -> plan verdict. */
function verdictFromGroups(groups, config) {
  const allowed = Array.isArray(config?.groupKeys) ? new Set(config.groupKeys) : undefined
  const keep = Array.isArray(groups) ? groups.filter((g) => typeof g === 'string' && (!allowed || allowed.has(g))) : []
  return {
    tier: config?.groups ? labelFor(keep, config) : 'standard',
    matched: [...keep],
    keep: new Set(keep),
    reason: 'model judge',
  }
}

/* ------------------------------------------------------------------ *
 * the plugin
 * ------------------------------------------------------------------ */

export function apply(ctx, rawConfig) {
  let config
  try {
    config = normalizeConfig(rawConfig)
  } catch {
    return
  }

  const matchers = buildMatchers(config)
  const keywords = buildKeywords(config)

  // Runtime position of the sidebar switch. A saved value wins over the config
  // default so the choice survives plugin reloads and app restarts.
  const savedAuto = readAutoPreference()
  let autoReasoning = savedAuto === undefined ? config.reasoning.autoSelect !== false : savedAuto
  // The separate "allow chat mode" switch. Off by default: 聊天模式 only has
  // web search tools, so a misjudged chat locks the whole session out of any
  // real work. Turned on, the mode judge may choose it again.
  const savedAllowChat = readAllowChatPreference()
  let chatBranch = savedAllowChat === undefined ? false : savedAllowChat
  /** Incremented whenever the automatic-reasoning policy is toggled. */
  let autoPolicyEpoch = 0

  // Thunder is an explicit opt-in preset. A saved runtime choice (written by
  // /smartbudget thunder on|off or the panel) wins over the config default.
  const savedThunder = readSettingsFile().thunderEnabled
  const thunderRuntime = new ThunderRuntime({
    config: config.thunder,
    pricing: config.pricing,
    judgePricing: config.judgePricing,
    enabled: typeof savedThunder === 'boolean' ? savedThunder : config.thunder.enabled === true,
  })
  // Per-engine overrides are session-wide runtime settings, persisted so a
  // reload does not silently re-enable an engine the user turned off.
  try {
    const savedEngines = readSettingsFile().thunderEngines
    if (savedEngines !== null && typeof savedEngines === 'object') {
      for (const engine of ['menu', 'lanes', 'stopLoss']) {
        if (typeof savedEngines[engine] === 'boolean') thunderRuntime.setEngine(engine, savedEngines[engine])
      }
    }
  } catch { /* saved optional overrides are best effort */ }
  /** Disposer returned by the public tools register API; one router at most. */
  let thunderToolDispose
  let thunderToolRegistered = false

  /** Per-agent gate state. Weak so a disposed agent is never a leak. */
  const states = new WeakMap()
  /** Agents seen through lifecycle events, for tools/change recomputation. */
  const live = new Set()
  /** Cached root kind per Agent; a filtered native view must not look like PTC. */
  const rootKinds = new WeakMap()
  /** Coarse counters, surfaced through the gate tool while a profile is debugged. */
  const diag = { created: 0, inbox: 0, preStep: 0, preExecute: 0, lastHuman: '' }
  /**
   * True while this plugin is mutating a restriction. Registering or lifting a
   * scoped restriction emits `tools/change` synchronously, which re-enters the
   * recompute; without this flag the re-entry stacks orphaned deny masks.
   */
  let applying = false

  const warn = (message) => {
    try {
      if (config.log) ctx.logger?.warn?.(`dsh-smart-budget: ${message}`)
    } catch { /* logging must never break the gate */ }
  }

  const toolsService = () => {
    try {
      return ctx.get?.('tools') ?? ctx.tools ?? null
    } catch {
      return null
    }
  }

  /** The agent's own scoped tools service, which is where `restrict()` belongs. */
  const scopedTools = (agent) => {
    try {
      return agent?.ctx?.get?.('tools') ?? agent?.ctx?.tools ?? null
    } catch {
      return null
    }
  }

  /**
   * DSH 0.4 fork subagents inherit a parent event prefix. Only child-owned
   * events may drive this session's plan, usage, or budget; otherwise a fresh
   * child would look like a long existing conversation and inherit the
   * parent's cost. Older hosts lack the field, so it defaults to zero.
   */
  const inheritedEventStart = (agent) => {
    const value = agent?.session?.inheritedEventCount
    return Number.isSafeInteger(value) && value >= 0 ? value : 0
  }

  /**
   * Every tool name the registry currently knows, with its estimated schema
   * cost. `schemas()` is preferred because it is one pass and needs no scope;
   * `getAll()` is the documented fallback.
   */
  // The catalog is rebuilt only when the registry actually changes. Without
  // this, one user message rebuilt it several times per agent (once for the
  // deny list, once per before/after snapshot, once per report), each rebuild
  // walking every schema and serialising its parameters.
  let catalogVersion = 0
  let catalogMemo = { version: -1, entries: [] }
  const tokenMemo = new Map()

  /** Schema cost of one definition, memoised per registry version. */
  function tokensFor(definition) {
    const name = typeof definition?.name === 'string' ? definition.name : ''
    if (name !== '') {
      const cached = tokenMemo.get(name)
      if (cached !== undefined && cached.version === catalogVersion) return cached.tokens
    }
    const tokens = estimateTokens(definition)
    if (name !== '') tokenMemo.set(name, { version: catalogVersion, tokens })
    return tokens
  }

  function catalog() {
    if (catalogMemo.version === catalogVersion) return catalogMemo.entries
    const built = buildCatalog()
    catalogMemo = { version: catalogVersion, entries: built }
    return built
  }

  function buildCatalog() {
    const service = toolsService()
    if (!service) return []
    try {
      if (typeof service.getAll === 'function') {
        const listed = service.getAll()
        if (Array.isArray(listed)) {
          return listed.map((definition) => ({ name: definition?.name, tokens: tokensFor(definition) }))
            .filter((entry) => typeof entry.name === 'string')
        }
      }
    } catch { /* no usable view right now */ }
    return []
  }

  /**
   * A PTC root exposes `run_code` and binds the real tools inside programs, so
   * the per-name hiding this plugin relies on has nothing to act on.
   */
  function ptcOnly(agent) {
    // In DSH 0.4 the selected root belongs to the viewing scope. A native
    // Agent's getAll(agent) lists native schemas; a PTC Agent's list is only
    // the `run_code` program entry. The unscoped fallback is kept for message
    // builders that predate an Agent (and for the offline tests).
    try {
      const scoped = agent !== undefined && agent !== null ? visibleSnapshot(agent) : undefined
      if (scoped !== undefined) {
        // Remember the kind of root the first time we see an unrestricted
        // view. After our own restrict(), a native Agent's view can shrink to
        // just run_code + our controls in small fixtures, which would be
        // indistinguishable from a real PTC root. A PTC root itself is fixed
        // for the Agent, so the remembered answer is safer than re-guessing
        // from a filtered snapshot. A later view that clearly exposes native
        // tools still refreshes the answer.
        if (rootKinds.has(agent)) {
          if (!isPtcRootSnapshot(scoped) && scoped.size > 0) rootKinds.set(agent, false)
          return rootKinds.get(agent)
        }
        const kind = isPtcRootSnapshot(scoped)
        rootKinds.set(agent, kind)
        return kind
      }
    } catch { /* fall through to the unscoped view */ }
    const names = catalog().map((entry) => entry.name)
      .filter((name) => name !== GATE_TOOL && name !== THUNDER_TOOL)
    return names.length === 1 && names[0] === 'run_code'
  }

  function isPtcRootSnapshot(snapshot) {
    if (!(snapshot instanceof Map)) return false
    const names = [...snapshot.keys()].filter((name) => name !== GATE_TOOL && name !== THUNDER_TOOL)
    return names.length === 1 && names[0] === 'run_code'
  }

  /** Names this visible-group set hides, restricted to tools that exist. */
  function denyFor(keep) {
    const never = config.neverHide.map(globToRegExp)
    const deny = []
    for (const entry of catalog()) {
      const name = entry.name
      // run_code is the PTC root entry and is rejected by tools.restrict().
      // Program bindings are hidden by their own names; never pass the root.
      if (name === GATE_TOOL || name === THUNDER_TOOL || name === 'run_code') continue
      const group = groupOf(name, matchers)
      if (group === undefined) continue
      if (keep.has(group)) continue
      if (never.some((re) => re.test(name))) continue
      deny.push(name)
    }
    return deny
  }

  /* ---------------------------------------------------------------- *
   * Thunder: opt-in task autopilot
   * ---------------------------------------------------------------- */

  /** Tool metadata used by the thin menu. Never includes a schema. */
  function thunderMenuTools() {
    const described = new Map()
    try {
      const service = toolsService()
      if (typeof service?.getAll === 'function') {
        const listed = service.getAll()
        if (Array.isArray(listed)) {
          for (const definition of listed) {
            if (typeof definition?.name !== 'string') continue
            described.set(definition.name, {
              group: typeof definition.group === 'string' ? definition.group : undefined,
              description: typeof definition.description === 'string' ? definition.description : '',
            })
          }
        }
      }
    } catch { /* descriptions are optional: names and costs still work */ }
    const never = config.neverHide.map(globToRegExp)
    const tools = []
    for (const entry of catalog()) {
      if (entry.name === GATE_TOOL || entry.name === THUNDER_TOOL || entry.name === 'run_code') continue
      const info = described.get(entry.name)
      const group = groupOf(entry.name, matchers) ?? (info?.group || 'other')
      tools.push({
        name: entry.name,
        group,
        description: info?.description ?? '',
        tokens: entry.tokens,
        alwaysVisible: never.some((re) => re.test(entry.name)),
      })
    }
    return tools
  }

  function thunderMenuActive(state) {
    return thunderRuntime.enabled === true
      && thunderRuntime.engineEnabled('menu')
      && thunderToolDispose !== undefined
      && state?.thunder?.menu?.active === true
      && state.mode !== 'off'
  }

  function thunderLoadedSet(state) {
    return new Set(Array.isArray(state?.thunder?.menu?.loaded) ? state.thunder.menu.loaded : [])
  }

  /** Names the next request can actually see while the menu is active. */
  function thunderVisibleNames(state) {
    const loaded = thunderLoadedSet(state)
    const out = []
    for (const tool of thunderMenuTools()) {
      if (tool.alwaysVisible === true || loaded.has(tool.name)) out.push(tool.name)
    }
    return out
  }

  /** The ordinary tools left out of the model request while Thunder runs. */
  function menuHiddenFor(state) {
    const loaded = thunderLoadedSet(state)
    const hidden = new Map()
    for (const tool of thunderMenuTools()) {
      if (tool.alwaysVisible || loaded.has(tool.name)) continue
      hidden.set(tool.name, tool.tokens)
    }
    return hidden
  }

  function menuDenyFor(state) {
    return [...menuHiddenFor(state).keys()]
  }

  function menuLimit() {
    return Math.max(1, Number(thunderRuntime.maxLoadedToolsRuntime ?? config.thunder.menu.maxLoadedTools) || 1)
  }

  function thunderRecord(state, entry) {
    if (thunderRuntime.enabled !== true) return null
    try { return thunderRuntime.recordDecision(state.thunder, entry) } catch { return null }
  }

  /** Build the one-line menu view, marking always-visible tools as loaded. */
  function thunderMenuView(state) {
    const loaded = thunderLoadedSet(state)
    return thunderMenuTools().map((tool) => ({
      ...tool,
      loaded: tool.alwaysVisible === true || loaded.has(tool.name),
      alwaysVisible: tool.alwaysVisible === true,
    }))
  }

  function thunderEstimate(state) {
    const th = state?.thunder
    const contextTokens = estimateContextTokens({
      usage: state?.lastUsage,
      messages: state?.lastObservedMessages,
    })
    const pricing = config.pricing
    const hit = Math.max(0, Number(pricing.cacheHitPerM) || 0)
    const miss = Math.max(0, Number(pricing.cacheMissPerM) || 0)
    const write = Math.max(0, Number(pricing.cacheWritePerM) || 0)
    // A schema change invalidates the cached prefix; this is the extra price
    // of re-reading it once, not an actual provider charge.
    const cachePenaltyCny = contextTokens > 0
      ? contextTokens * Math.max(0, Math.max(miss, write) - hit) / 1e6
      : 0
    const extraStepEstimateCny = 160 * Math.max(0, Number(pricing.outputPerM) || 0) / 1e6
    const hidden = menuHiddenFor(state)
    let hiddenTokensAfter = 0
    for (const tokens of hidden.values()) hiddenTokensAfter += tokens
    return {
      // This helper describes the current prefix only. The caller supplies
      // the signed delta (after - before) for the particular change.
      hiddenSchemaTokensAfter: hiddenTokensAfter,
      savedSchemaTokens: 0,
      extraStepEstimateCny,
      cachePenaltyCny,
      judgeCostCny: 0,
      handoffCostCny: 0,
      avoidedSpendEstimateCny: 0,
      contextTokens,
      source: 'character-estimate+static-price',
      taskId: th?.taskId,
    }
  }

  /**
   * Decide whether this session should use the thin per-tool menu or fall back
   * to group plans. Pure strategy is in thunder.js; this applies the result.
   */
  function refreshThunder(agent, state, { record = true } = {}) {
    if (state === undefined) return undefined
    if (state.thunder === undefined || typeof state.thunder !== 'object') {
      state.thunder = thunderRuntime.createSession(Date.now())
    }
    ensureThunderTask(state)
    const th = state.thunder
    const wasActive = th.menu.active === true
    const previousStrategy = th.menu.strategy
    // Directory entries must say whether a tool is already usable. Always-
    // visible controls (smart_budget / thunder_router / PTC run_code) and
    // explicitly loaded tools are marked loaded without adding them to the
    // mutable loaded list (they cannot be dropped).
    const tools = thunderMenuView(state)
    const eligible = new Set(tools.filter((tool) => !tool.alwaysVisible).map((tool) => tool.name))
    const limited = Math.max(1, Math.min(menuLimit(), config.thunder.menu.maxLoadedTools))
    const loadedBeforeRefresh = Array.isArray(th.menu.loaded) ? th.menu.loaded.slice() : []
    th.menu.loaded = loadedBeforeRefresh
      .filter((name) => eligible.has(name))
      .slice(0, limited)
    const staleLoadedPruned = th.menu.loaded.length !== loadedBeforeRefresh.length
    const strategy = evaluateMenuStrategy({
      config: config.thunder,
      enabled: thunderRuntime.enabled === true && thunderToolDispose !== undefined && state.mode !== 'off',
      engineOn: thunderRuntime.engineEnabled('menu'),
      ptcOnly: ptcOnly(agent),
      tools,
      // The router schema is always present while the menu is active. When
      // tools/change has not refreshed the catalog yet, use a conservative
      // fallback instead of pretending the entry point is free.
      menuSchemaTokens: catalog().find((entry) => entry.name === THUNDER_TOOL)?.tokens ?? 180,
      pricing: config.pricing,
      paybackTurns: config.paybackTurns,
      // A menu round trip normally needs a catalog/search step and a load
      // step. Charge two conservative outputs before claiming a win.
      extraStepEstimateTokens: 320,
    })
    const baseNextActive = strategy.mode === 'menu' && thunderRuntime.enabled === true
      && thunderToolDispose !== undefined
      && thunderRuntime.engineEnabled('menu') && state.mode !== 'off'
      && th.menu.suppressed !== true
    // A cache-regression latch preserves the current prefix. If the menu was
    // already active we keep it exactly where it is (no automatic drop/reload);
    // if it was inactive, we never auto-enter a new prefix after the latch.
    const cacheRegressionLocked = th.cacheRegression?.locked === true
    const nextActive = baseNextActive && (cacheRegressionLocked !== true || wasActive)
    // An explicit legacy group/tier choice wins over the menu until the user
    // explicitly turns Thunder on again.
    const effectiveMode = !nextActive && strategy.mode === 'menu' && th.menu.suppressed === true
      ? 'group-fallback' : strategy.mode
    const effectiveReason = cacheRegressionLocked === true && nextActive
      ? 'cache-regression-hold'
      : (effectiveMode === 'group-fallback' && th.menu.suppressed === true
        ? 'manual-override' : strategy.reason)
    if (!nextActive) th.menu.loaded = []
    th.menu.active = nextActive
    th.menu.strategy = effectiveMode
    th.menu.reason = effectiveReason
    th.menu.toolsTotal = strategy.toolsTotal
    th.menu.schemaTokens = strategy.schemaTokens
    if (record && (wasActive !== nextActive || previousStrategy !== effectiveMode)) {
      const prefixChange = wasActive !== nextActive
      if (prefixChange) {
        thunderRuntime.noteMenuChange(th, {
          trigger: nextActive ? 'menu.activate' : 'menu.fallback',
          now: Date.now(),
        })
      }
      thunderRecord(state, {
        phase: 'preflight',
        action: nextActive ? 'menu.load' : 'menu.drop',
        choice: nextActive ? 'menu.strategy' : effectiveReason,
        reasonCodes: ['strategy', effectiveReason],
        estimates: {
          savedSchemaTokens: nextActive ? Math.max(0, strategy.netSchemaTokens) : 0,
          extraStepEstimateCny: strategy.extraStepEstimateCny,
          cachePenaltyCny: prefixChange ? thunderEstimate(state).cachePenaltyCny : 0,
        },
        source: strategy.source,
        applied: true,
        outcome: 'unknown',
        detail: {
          strategy: effectiveMode,
          reason: effectiveReason,
          toolsTotal: strategy.toolsTotal,
          schemaTokens: strategy.schemaTokens,
          directSavingsCny: strategy.directSavingsCny,
        },
      })
    }
    if (wasActive !== nextActive || previousStrategy !== effectiveMode) {
      th.menu.lastAction = nextActive ? 'activate' : 'fallback'
    }
    if (staleLoadedPruned && th.menu.active === true) {
      thunderRuntime.noteMenuChange(th, { trigger: 'menu.registry-prune', now: Date.now() })
    }
    try { reindex(agent) } catch (error) { warn(`thunder reindex failed: ${String(error)}`) }
    return strategy
  }

  /** Leave the menu and restore the ordinary group plan (manual gate / off). */
  function thunderDisableMenu(agent, state, reason = 'manual') {
    if (state?.thunder?.menu?.active !== true) return false
    state.thunder.menu.active = false
    state.thunder.menu.loaded = []
    state.thunder.menu.lastAction = 'drop'
    state.thunder.menu.reason = reason
    state.thunder.menu.suppressed = true
    thunderRecord(state, {
      phase: 'preflight',
      action: 'menu.drop',
      choice: reason,
      reasonCodes: ['manual-fallback', reason],
      applied: true,
    })
    try { reindex(agent) } catch (error) { warn(`thunder fallback reindex failed: ${String(error)}`) }
    return true
  }

  /** A mid-turn opt-in still needs a task anchor; never leave taskId null. */
  function ensureThunderTask(state) {
    if (thunderRuntime.enabled !== true || state?.thunder === undefined) return
    if (state.thunder.taskId === null || state.thunder.taskId === undefined) {
      thunderRuntime.beginTask(state.thunder, {
        text: state.currentTurnText ?? 'thunder-enabled',
        now: Date.now(),
      })
    }
  }

  function thunderEnable(value, { persist = true } = {}) {
    const next = value === true
    if (!next) {
      // Record the menu.drop while Thunder is still enabled so the ledger keeps
      // an audit trail of the fallback. The timer/usage flush is best effort;
      // every security-sensitive restriction is removed synchronously below.
      for (const agent of [...live]) {
        try {
          const state = states.get(agent)
          if (state !== undefined) thunderDisableMenu(agent, state, 'thunder-off')
        } catch (error) { warn(`thunder disable cleanup failed: ${String(error)}`) }
      }
      unregisterThunderTool()
      thunderRuntime.setEnabled(false)
      if (persist) writeSettingsFile({ thunderEnabled: false })
      for (const agent of [...live]) {
        try {
          const state = states.get(agent)
          if (state === undefined) continue
          if (state.visible === undefined && state.mode !== 'off') attach(agent, { trigger: 'thunder-off' })
          else reindex(agent)
        } catch (error) { warn(`thunder switch failed: ${String(error)}`) }
      }
      return false
    }
    if (!registerThunderTool()) warn('Thunder enabled without a router; menu engine falls back to group routing')
    thunderRuntime.setEnabled(true)
    if (persist) writeSettingsFile({ thunderEnabled: true })
    for (const agent of [...live]) {
      try {
        const state = states.get(agent)
        if (state === undefined) continue
        if (state.mode === 'off') {
          state.mode = 'auto'
          state.classified = false
        }
        if (state.thunder?.menu !== undefined) state.thunder.menu.suppressed = false
        ensureThunderTask(state)
        refreshThunder(agent, state, { record: true })
      } catch (error) { warn(`thunder switch failed: ${String(error)}`) }
    }
    return true
  }

  function thunderEnginesView() {
    return {
      menu: thunderRuntime.engineEnabled('menu'),
      lanes: thunderRuntime.engineEnabled('lanes'),
      stopLoss: thunderRuntime.engineEnabled('stopLoss'),
      lanesLevel: 'advisor',
      advisoryOnly: true,
      hardPauseSupported: false,
    }
  }

  /** Serializable policy + snapshot for the panel and tests. */
  function thunderPolicySummary(state) {
    const view = state?.thunder === undefined ? null : thunderRuntime.view(state.thunder)
    return {
      version: THUNDER_VERSION,
      enabled: thunderRuntime.enabled === true,
      preset: thunderRuntime.enabled === true ? 'thunder' : 'balanced',
      engines: thunderEnginesView(),
      config: config.thunder,
      currency: config.judgePricing.currency ?? config.pricing.currency ?? 'CNY',
      liveLanes: false,
      advisoryOnly: true,
      hardPauseSupported: false,
      note: 'Thunder 是 opt-in 预设；车道仅 advisor/本地模拟，止损与暂停仅提示，不会硬停工具。实际费用为静态价表估算，usage 是宿主实测。',
      session: view,
    }
  }

  function setThunderEngine(name, enabled, { persist = true } = {}) {
    if (!['menu', 'lanes', 'stopLoss'].includes(name)) return { applied: false, reason: 'unknown-engine' }
    const next = enabled === true
    thunderRuntime.setEngine(name, next)
    if (persist) {
      const saved = readSettingsFile().thunderEngines
      const engines = saved !== null && typeof saved === 'object' ? { ...saved } : {}
      engines[name] = next
      writeSettingsFile({ thunderEngines: engines })
    }
    for (const agent of [...live]) {
      try {
        const state = states.get(agent)
        if (state === undefined) continue
        if (name === 'menu') refreshThunder(agent, state, { record: true })
        else reindex(agent)
      } catch (error) { warn(`thunder engine switch failed: ${String(error)}`) }
    }
    return { applied: true, engine: name, enabled: next, engines: thunderEnginesView() }
  }

  /**
   * Shared control entry used by /smartbudget thunder ... and POST /auto.
   * It only changes the Thunder state machine; it never hard-stops a tool.
   */
  function handleThunderAction(agent, state, payload = {}) {
    const action = String(payload?.action ?? '').trim().toLowerCase()
    const th = state?.thunder
    if (action === 'status' || action === '') {
      return { applied: false, action: 'status', snapshot: thunderPolicySummary(state) }
    }
    if (th === undefined) return { applied: false, action, reason: 'no-session' }
    if (thunderRuntime.enabled !== true) {
      return { applied: false, action, reason: 'thunder-disabled', snapshot: thunderPolicySummary(state) }
    }
    ensureThunderTask(state)
    if (action === 'budget' || action === 'grant' || action === 'budget-grant') {
      const amount = Number(payload?.amount ?? payload?.value)
      if (!Number.isFinite(amount) || amount <= 0) {
        return { applied: false, action: 'budget.grant', reason: 'invalid-amount', budget: thunderRuntime.budgetStatus(th), snapshot: thunderPolicySummary(state) }
      }
      const decision = thunderRuntime.grantBudget(th, amount, { reason: 'user-command' })
      return { applied: decision !== null, action: 'budget.grant', amount, budget: thunderRuntime.budgetStatus(th), decision, snapshot: thunderPolicySummary(state) }
    }
    if (action === 'outcome') {
      const outcome = String(payload?.outcome ?? '').trim().toLowerCase()
      if (!['succeeded', 'failed', 'unknown'].includes(outcome)) {
        return { applied: false, action: 'task.outcome', reason: 'invalid-outcome', snapshot: thunderPolicySummary(state) }
      }
      const decision = thunderRuntime.setOutcome(th, outcome, { reason: 'user-command' })
      return { applied: decision !== null, action: 'task.outcome', outcome, decision, snapshot: thunderPolicySummary(state) }
    }
    const modeMap = {
      'continue-once': 'once', once: 'once',
      continue: 'task', 'continue-task': 'task', task: 'task',
      replan: 'replan', stop: 'stop',
    }
    const mode = modeMap[action]
    if (mode === undefined) {
      return { applied: false, action, reason: 'unknown-action', snapshot: thunderPolicySummary(state) }
    }
    const rawAmount = Number(payload?.amount ?? 0)
    const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 0
    const decision = thunderRuntime.continueTask(th, { mode, amount })
    return {
      applied: decision !== null,
      action: mode === 'stop' ? 'stop.pause' : 'stop.continue',
      mode,
      ...(amount > 0 ? { amount } : {}),
      budget: thunderRuntime.budgetStatus(th),
      decision,
      snapshot: thunderPolicySummary(state),
    }
  }

  function thunderStatusText(state) {
    const engines = thunderRuntime.config.engines
    const lines = [
      `Thunder ${thunderRuntime.enabled === true ? 'ON' : 'OFF'} (${THUNDER_VERSION})`,
      `engines: menu ${thunderRuntime.engineEnabled('menu') ? 'on' : 'off'} · lanes ${thunderRuntime.engineEnabled('lanes') ? 'on(advisor)' : 'off'} · stopLoss ${thunderRuntime.engineEnabled('stopLoss') ? 'on(advisory)' : 'off'}`,
      `task budget: ${config.thunder.taskBudgetCny} ${config.judgePricing.currency ?? config.pricing.currency} default; use /smartbudget thunder budget <amount>`,
      'Cache lanes: advisor only (no public branch API); stop-loss: advisory only (no safe hard-pause API).',
      `config engines: menu=${engines.menu} lanes=${engines.lanes} stopLoss=${engines.stopLoss}`,
    ]
    if (state?.thunder !== undefined) {
      const v = thunderRuntime.view(state.thunder)
      const b = v.budget
      lines.push(
        `task ${v.taskId ?? '(none)'} · outcome ${v.outcome} · steps ${v.steps} · paused ${v.paused} (advisory) · warnings ${v.warnings}`,
        `spent ${b.spentCny.toFixed(6)} / limit ${b.limit.toFixed(6)} ${b.currency} · main ${b.mainSpentCny.toFixed(6)} · judge ${b.judgeSpentCny.toFixed(6)} · grants ${b.budgetGrantedCny.toFixed(6)} · overBudget ${b.overBudget}`,
        `menu ${v.menu.active ? 'active' : 'inactive'} (${v.menu.strategy}/${v.menu.reason}) · loaded ${v.menu.loaded.length === 0 ? '(none)' : v.menu.loaded.join(', ')} · total ~${v.menu.schemaTokens} schema tokens`,
        'commands: /smartbudget thunder on|off|status | budget <amount> | continue-once [amount] | continue [amount] | replan [amount] | stop | outcome succeeded|failed|unknown | engine <menu|lanes|stopLoss> on|off',
      )
      if (v.paused === true) lines.push(`advisory pause reason: ${v.pauseReason}; nothing was hard-blocked.`)
      if (v.ledger.length > 0) {
        const d = v.ledger[v.ledger.length - 1]
        lines.push(`latest decision: ${d.decisionId} ${d.phase}/${d.action} applied=${d.applied} reasons=${(d.reasonCodes ?? []).join(',')}`)
      }
    }
    return lines.join('\n')
  }

  /** The current attempt's tool evidence. No raw tool output is stored. */
  function thunderResultText(data) {
    const message = data?.message
    const content = message?.content
    if (typeof content === 'string') return content.slice(0, 8000)
    if (Array.isArray(content)) {
      return content.map((part) => {
        if (typeof part === 'string') return part
        if (typeof part?.text === 'string') return part.text
        if (typeof part?.content === 'string') return part.content
        return ''
      }).join('\n').slice(0, 8000)
    }
    return ''
  }

  function thunderArgPaths(args) {
    const paths = []
    const visit = (value, key, depth) => {
      if (depth > 3 || paths.length >= 8 || value === null || value === undefined) return
      if (typeof value === 'string') {
        if (/path|file|dir|target/i.test(String(key)) && value.length > 0 && value.length <= 500) {
          paths.push(value)
        }
        return
      }
      if (Array.isArray(value)) {
        for (const item of value.slice(0, 8)) visit(item, key, depth + 1)
        return
      }
      if (typeof value === 'object') {
        for (const [childKey, child] of Object.entries(value).slice(0, 20)) {
          visit(child, childKey, depth + 1)
        }
      }
    }
    visit(args, 'path', 0)
    return [...new Set(paths)]
  }

  function thunderTestCounts(text) {
    let passed
    let failed
    const pass = text.match(/(?:^|\n)\s*#?\s*(?:tests?\s+)?pass(?:ed|ing)?\s*[:=]?\s*(\d+)/i)
      ?? text.match(/(\d+)\s+passing\b/i)
    const fail = text.match(/(?:^|\n)\s*#?\s*fail(?:ed|ing)?\s*[:=]?\s*(\d+)/i)
      ?? text.match(/(\d+)\s+failing\b/i)
    if (pass !== null && pass[1] !== undefined) passed = Number(pass[1])
    if (fail !== null && fail[1] !== undefined) failed = Number(fail[1])
    if (Number.isFinite(passed) && !Number.isFinite(failed)) failed = 0
    return { passed, failed }
  }

  /** Summarise one tool/result event for the stop-loss signals only. */
  function thunderResultInfo(event, call, error) {
    const data = event?.data ?? {}
    const message = data.message ?? {}
    const text = thunderResultText(data)
    const isError = message?.isError === true || data?.isError === true || error !== undefined
    if (isError) {
      const detail = error ?? data?.error ?? {}
      const signature = hashText([
        detail?.name ?? '', detail?.code ?? '', detail?.reason ?? '',
        text.slice(0, 300),
      ].join('|'))
      return { errorSignature: `error-${signature}`, now: event?.time }
    }
    const info = { now: event?.time }
    if (text.trim() !== '') {
      const clip = text.slice(0, 4000)
      const tests = thunderTestCounts(clip)
      const paths = thunderArgPaths(call?.args)
      const evidence = [`result-${hashText(`${call?.name ?? 'tool'}:${clip}`)}`]
      if (Number.isFinite(tests.passed)) info.testPassed = tests.passed
      if (Number.isFinite(tests.failed)) info.testFailed = tests.failed
      if (Number.isFinite(tests.passed) || Number.isFinite(tests.failed)) {
        evidence.push(`tests-${tests.passed ?? '?'}-${tests.failed ?? '?'}`)
      }
      if (paths.length > 0) {
        info.filesHash = hashText(`${paths.slice().sort().join('|')}::${clip.slice(0, 500)}`)
        for (const path of paths) evidence.push(`artifact-${path}-${hashText(clip.slice(0, 300))}`)
      }
      info.evidenceKeys = evidence
    } else if (Array.isArray(data?.evidenceKeys)) {
      info.evidenceKeys = data.evidenceKeys.map(String).slice(0, 16)
    }
    return info
  }

  /**
   * Thunder's budget is deliberately conservative when the host did not attach
   * usage to an assistant/message event. Estimate from text and charge every
   * estimated input token at the miss price. This is labelled as an estimate,
   * never used as measured cache-hit evidence, and de-duplicated by the same
   * event key as real usage.
   */
  function estimatedThunderAssistantUsage(event, state) {
    const data = event?.data ?? {}
    const message = data.message ?? data
    let content = message?.content ?? message?.text ?? data.text ?? ''
    if (Array.isArray(content)) {
      content = content.map((part) => {
        if (typeof part === 'string') return part
        if (typeof part?.text === 'string') return part.text
        if (typeof part?.thinking === 'string') return part.thinking
        return ''
      }).join('\n')
    }
    if (typeof content !== 'string') {
      try { content = JSON.stringify(content) } catch { content = '' }
    }
    const outputTokens = Math.max(1, Math.ceil(content.length / 3.5))
    const knownInput = normalizeUsage(state?.lastUsage)?.totalInputTokens ?? 0
    const inputTokens = knownInput > 0
      ? knownInput
      : Math.max(1, estimateContextTokens({ messages: state?.lastObservedMessages ?? [] }))
    const canonical = normalizeUsage({ inputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens })
    return { canonical, estimated: true }
  }

  /**
   * Read host session events passively. No tools/post-execute listener, no
   * mutation of the session log, and no raw result text in the ledger.
   */
  async function syncThunderEvents(agent, state, { now = Date.now() } = {}) {
    if (thunderRuntime.enabled !== true || state?.thunder === undefined) return
    if (state.thunder.taskId === null || state.thunder.taskId === undefined) return
    let events
    try {
      // Read only child-owned events. DSH 0.4's `inheritedEventCount` marks
      // the fork boundary; counting a parent's history or usage in this task
      // would charge the child for spends it never made.
      events = await agent?.session?.readEvents?.(inheritedEventStart(agent))
    } catch {
      return
    }
    if (!Array.isArray(events) || events.length === 0) return
    const th = state.thunder
    const seen = Array.isArray(th._seenEventKeys) ? th._seenEventKeys : []
    const calls = th._calls !== null && typeof th._calls === 'object' ? th._calls : {}
    const startAt = Number.isFinite(th.taskStartedAt) ? th.taskStartedAt : 0
    const minSeq = Number.isFinite(th.lastEventSeq) ? th.lastEventSeq : Number.NEGATIVE_INFINITY
    let lastSeq = Number.isFinite(th.lastEventSeq) ? th.lastEventSeq : undefined
    for (const event of events) {
      if (event === null || typeof event !== 'object') continue
      const seq = Number.isFinite(event.seq) ? event.seq : undefined
      if (seq !== undefined) {
        if (seq <= minSeq) continue
        if (lastSeq === undefined || seq > lastSeq) lastSeq = seq
      }
      if (Number.isFinite(event.time) && event.time < startAt) continue
      const key = seq !== undefined
        ? `seq:${seq}`
        : `evt:${event.type}:${event.time ?? ''}:${hashText(JSON.stringify(event.data ?? null).slice(0, 2000))}`
      if (seen.includes(key)) continue
      seen.push(key)
      while (seen.length > 600) seen.shift()
      if (event.type === 'assistant/message') {
        const usage = extractUsage(event?.data?.usage)
        if (usage !== undefined) {
          const canonical = normalizeUsage(usage)
          const cost = judgeCost(canonical, config.pricing)
          thunderRuntime.recordUsage(th, {
            key: `main:${key}`,
            cost: cost.cost,
            kind: 'main',
            usage: canonical,
            source: 'provider-usage',
            now: Number.isFinite(event.time) ? event.time : now,
          })
        } else if (thunderRuntime.engineEnabled('stopLoss')) {
          // No real usage was attached. Keep the task budget honest with a
          // conservative character estimate; do not overwrite measured cache
          // hit-rate state with this synthetic observation.
          const estimate = estimatedThunderAssistantUsage(event, state)
          const cost = judgeCost(estimate.canonical, config.pricing)
          thunderRuntime.recordUsage(th, {
            key: `main:${key}`,
            cost: cost.cost,
            kind: 'main',
            source: 'character-estimate',
            now: Number.isFinite(event.time) ? event.time : now,
          })
        }
      } else if (event.type === 'tool/call') {
        const data = event.data ?? {}
        const callId = data.callId ?? data.id
        let args = data.arguments
        if (typeof args === 'string') {
          try { args = JSON.parse(args) } catch { /* keep the raw string */ }
        }
        if (typeof callId === 'string' && callId !== '') {
          calls[callId] = { name: data.name, args }
          const ids = Object.keys(calls)
          while (ids.length > 64) { delete calls[ids.shift()] }
        }
        thunderRuntime.recordToolCall(th, {
          name: data.name,
          args,
          now: Number.isFinite(event.time) ? event.time : now,
        })
      } else if (event.type === 'tool/result') {
        const data = event.data ?? {}
        const callId = data.message?.toolCallId ?? data.toolCallId
        const call = typeof callId === 'string' ? calls[callId] : undefined
        const result = thunderRuntime.recordToolResult(th, thunderResultInfo(event, call, data.error))
        th._lastSignalResult = result
      }
    }
    th._seenEventKeys = seen
    th._calls = calls
    if (lastSeq !== undefined) th.lastEventSeq = lastSeq
  }

  /** Record the judge's settled amount in the same task ledger (once per call). */
  function recordThunderJudgeCost(state, amount, { key, usage, now } = {}) {
    if (thunderRuntime.enabled !== true) return
    const cost = Number.isFinite(amount) ? Math.max(0, amount) : 0
    try {
      thunderRuntime.recordUsage(state.thunder, {
        key: `judge:${key ?? `${state.turnSeq}:${state.judgeCalls}`}`,
        cost,
        kind: 'judge',
        usage,
        source: 'provider-usage-or-estimate',
        now,
      })
    } catch (error) {
      warn(`thunder judge settlement failed: ${String(error)}`)
    }
  }

  /**
   * DSH 0.4 keeps failed/aborted request usage on `agent/request-finish`; it
   * does not append an `assistant/message` event for those attempts. Record
   * that provider usage once by attemptId when the host supplies it. Successful
   * attempts are intentionally ignored here and land via the message log.
   */
  function recordThunderAttemptUsage(state, payload, now = Date.now()) {
    if (thunderRuntime.enabled !== true || state?.thunder === undefined) return
    if (state.thunder.taskId === null || state.thunder.taskId === undefined) return
    const kind = payload?.reason?.kind
    if (kind !== 'error' && kind !== 'aborted') return
    const canonical = normalizeUsage(payload?.usage)
    if (canonical === undefined || canonical.totalTokens <= 0) return
    const attemptId = payload?.attemptId ?? `${payload?.turn ?? '?'}:${payload?.step ?? '?'}:${payload?.startTime ?? '?'}`
    const cost = judgeCost(canonical, config.pricing)
    thunderRuntime.recordUsage(state.thunder, {
      key: `main-attempt:${attemptId}`,
      cost: cost.cost,
      kind: 'main',
      usage: canonical,
      source: 'provider-usage',
      now: Number.isFinite(payload?.endTime) ? payload.endTime : now,
    })
  }

  /**
   * The tool set this specific agent can actually see. Unlike the global
   * catalog this already reflects every active restriction, which is what makes
   * a before/after diff an honest measure of what this plugin really hid.
   */
  function visibleSnapshot(agent) {
    try {
      const service = toolsService()
      const listed = typeof service?.getAll === 'function' ? service.getAll(agent) : undefined
      if (Array.isArray(listed)) {
        const map = new Map()
        for (const definition of listed) {
          const name = definition?.name
          if (typeof name === 'string') map.set(name, tokensFor(definition))
        }
        return map
      }
    } catch { /* no scoped view for this agent */ }
    return undefined
  }

  /**
   * DSH 0.4 PTC program bindings are not root entries: getAll(agent) is just
   * `run_code`. getRegistration(name, agent) still resolves each binding and
   * honors restrictions, so known candidate names can be measured honestly.
   * We never claim tokens for names the unscoped catalog cannot enumerate.
   */
  function bindingsSnapshot(agent) {
    try {
      const service = toolsService()
      if (typeof service?.getRegistration !== 'function') return new Map()
      const map = new Map()
      for (const entry of catalog()) {
        if (entry.name === GATE_TOOL || entry.name === THUNDER_TOOL || entry.name === 'run_code') continue
        let registration
        try { registration = service.getRegistration(entry.name, agent) } catch { registration = undefined }
        if (registration !== undefined) map.set(entry.name, entry.tokens)
      }
      return map
    } catch {
      return new Map()
    }
  }

  /** Group a name -> cost map, for the human-readable report. */
  function summaryOf(names) {
    const groups = {}
    let tokens = 0
    for (const [name, cost] of names) {
      if (name === GATE_TOOL || name === THUNDER_TOOL) continue
      const group = groupOf(name, matchers)
      if (group === undefined) continue
      if (!groups[group]) groups[group] = { title: config.groups[group]?.title ?? group, tools: [], tokens: 0 }
      groups[group].tools.push(name)
      groups[group].tokens += cost
      tokens += cost
    }
    return { groups, tokens }
  }

  /** Estimate what a plan would hide, used when no scoped view is available. */
  function plannedNames(keep) {
    const map = new Map()
    const never = config.neverHide.map(globToRegExp)
    for (const entry of catalog()) {
      if (entry.name === GATE_TOOL || entry.name === THUNDER_TOOL || entry.name === 'run_code') continue
      if (never.some((re) => re.test(entry.name))) continue
      const group = groupOf(entry.name, matchers)
      if (group === undefined || keep.has(group)) continue
      map.set(entry.name, entry.tokens)
    }
    return map
  }

  /**
   * The report for one agent. A tool registered in the agent's own scope cannot
   * be restricted from that scope, so the measured difference is the only
   * trustworthy account of what was actually removed.
   */
  function reportFor(agent, keep) {
    const state = agent === undefined ? undefined : states.get(agent)
    if (state?.report !== undefined) return summaryOf(state.report)
    if (thunderMenuActive(state)) return summaryOf(menuHiddenFor(state))
    return summaryOf(plannedNames(keep))
  }

  function release(agent) {
    const state = states.get(agent)
    if (state === undefined) return
    if (state.dispose !== undefined) {
      const dispose = state.dispose
      state.dispose = undefined
      try { dispose() } catch { /* the agent scope may already be gone */ }
    }
  }

  function reindex(agent) {
    if (applying) return
    if (agent === null || typeof agent !== 'object') return
    live.add(agent)
    const state = states.get(agent)
    if (state === undefined || state.mode === 'off') return
    const menuActive = thunderMenuActive(state)
    if (state.visible === undefined && !menuActive) {
      // A menu may have been the only reason a deny list existed. When the
      // menu engine is switched off (or the strategy falls back), release that
      // restriction instead of leaving stale names hidden.
      if (state.key !== undefined || state.applied === true || state.dispose !== undefined) {
        try { release(agent) } catch { /* best effort */ }
        state.key = undefined
        state.applied = false
        state.report = undefined
        state.denySet = undefined
        state.hiddenTokens = 0
        state.hiddenNames = undefined
        state.dispose = undefined
      }
      return
    }
    applying = true
    try {
      const scoped = scopedTools(agent)
      if (typeof scoped?.restrict !== 'function') return
      const deny = menuActive ? menuDenyFor(state) : denyFor(state.visible)
      // Only the deny list decides the projected schemas; the tier label must
      // not force a needless dispose/restrict cycle when it changes alone.
      const key = deny.slice().sort().join(',')
      if (state.key === key) return
      // Snapshot before releasing so a PTC root is still identifiable while
      // this plugin's own restriction is active. Its root view is always just
      // `run_code`; program bindings are measured separately below.
      const beforeRelease = visibleSnapshot(agent)
      if (!rootKinds.has(agent)) rootKinds.set(agent, isPtcRootSnapshot(beforeRelease))
      else if (!isPtcRootSnapshot(beforeRelease) && beforeRelease.size > 0) rootKinds.set(agent, false)
      const ptcRoot = rootKinds.get(agent) === true
      release(agent)
      // Measured while unrestricted, so the diff below is the real effect.
      const snapshot = () => ptcRoot ? bindingsSnapshot(agent) : visibleSnapshot(agent)
      const before = snapshot()
      if (deny.length === 0) {
        state.key = key
        state.applied = false
        state.report = undefined
        state.denySet = undefined
        state.hiddenTokens = 0
        state.hiddenNames = undefined
        return
      }
      try {
        state.dispose = scoped.restrict({ deny })
        state.key = key
        state.applied = true
        state.denySet = new Set(deny)
        const after = snapshot()
        if (before !== undefined && after !== undefined) {
          const hidden = new Map()
          for (const [name, cost] of before) if (!after.has(name)) hidden.set(name, cost)
          state.report = hidden
        } else {
          state.report = undefined
        }
        let total = 0
        const measured = state.report ?? (menuActive ? menuHiddenFor(state) : plannedNames(state.visible))
        for (const cost of measured.values()) total += cost
        state.hiddenTokens = total
        // Only names that really left the agent's view get the self-rescue
        // deny. Without a scoped view the guard stays inert rather than risk
        // blocking a tool that is still visible, because a wrong deny costs
        // more than a missing hint.
        state.hiddenNames = state.report !== undefined ? new Set(state.report.keys()) : undefined
      } catch (error) {
        warn(`could not restrict tools for one session: ${String(error)}`)
        state.key = undefined
        state.applied = false
        state.report = undefined
        state.denySet = undefined
        state.hiddenTokens = 0
        state.hiddenNames = undefined
      }
    } finally {
      applying = false
    }
  }

  function stateOf(agent) {
    let state = states.get(agent)
    if (state === undefined) {
      // `config.mode` is either the literal 'auto', the literal 'off', or a
      // pinned tier name. Keeping the pinned tier out of `mode` means the
      // classifier never overrides a user's explicit choice.
      let mode = 'auto'
      let tier
      let visible
      if (config.mode === 'off') {
        mode = 'off'
        tier = 'full'
        visible = new Set(config.tiers.full ?? config.groupKeys)
      } else if (TIER_ORDER.includes(config.mode)) {
        mode = 'pinned'
        tier = config.mode
        visible = new Set(config.tiers[tier] ?? [])
      }
      state = {
        tier,
        visible,
        mode,
        dispose: undefined,
        key: undefined,
        applied: false,
        classified: false,
        /** Whether the one-time fallback to committed history has run. */
        historyTried: false,
        /** Names currently withheld from this agent, for the dispatch guard. */
        denySet: undefined,
        /** Estimated schema tokens removed by the active plan. */
        hiddenTokens: 0,
        /** Model steps seen, and the running total of tokens withheld. */
        steps: 0,
        savedTokens: 0,
        /** Identical-call counter for the current turn, reset on new input. */
        repeats: new Map(),
        stats: { hiddenDenied: 0, repeatDenied: 0 },
        /** Last reasoning effort this plugin wrote, and where it came from. */
        effort: undefined,
        effortSource: undefined,
        /** A level the user pinned through the gate tool; overrides the classifier. */
        forcedEffort: undefined,
        effortWrites: 0,
        /** Input text the effort decision was last made for. */
        lastEffortText: undefined,
        /** Small-judge accounting, so its own cost is visible. */
        judgeCalls: 0,
        judgeChars: 0,
        judgeLastError: undefined,
        /** Whether the auto mode (agent preset) decision was attempted. */
        presetTried: false,
        /** Mode-judge accounting (the small model that picks the preset). */
        presetJudgeCalls: 0,
        presetJudgeChars: 0,
        presetJudgeError: undefined,
        /** Last auto preset decision: { id, why, applied, error? }. */
        preset: undefined,
        presetWrites: 0,
        /** Cache-first state: once true, safe policy never changes tool schema/preset. */
        cacheLocked: false,
        cacheLockedAt: undefined,
        cacheLockReason: undefined,
        /** Turn counter; incremented on each new human message. */
        turnSeq: 0,
        currentTurnText: undefined,
        /** Hint-judge budget belongs to the upcoming/current turn. */
        judgeBudgetTurn: undefined,
        judgeCallsThisTurn: 0,
        judgeInFlight: undefined,
        judgeCallSeq: 0,
        judgeReservationSeq: 0,
        /** Worst-case cost of judge calls that are dispatched but not settled. */
        judgeReservedCost: 0,
        judgeReservedPeak: 0,
        judgeReservations: [],
        judgeReservationOverruns: 0,
        judgeReservationOverrun: 0,
        lastHintText: undefined,
        lastHintDecision: undefined,
        /** Explicit changes deferred because a turn was running. */
        pendingManual: undefined,
        switchEvents: [],
        switchCount: 0,
        blockedSwitches: 0,
        deferredSwitches: 0,
        lastSwitch: undefined,
        lastBlocked: undefined,
        lastUsage: undefined,
        lastObservedMessages: undefined,
        /** Judge billing (small model calls, in the configured currency). */
        judgeInputTokens: 0,
        judgeCacheReadTokens: 0,
        judgeCacheWriteTokens: 0,
        judgeOutputTokens: 0,
        judgeTotalTokens: 0,
        judgeCost: 0,
        judgePricing: config.judgePricing,
        judgeLog: [],
        hintLog: [],
        judgeCacheHits: 0,
        effortJudgeCalls: 0,
        /** Conservative estimate of main-model cache savings from hidden schemas. */
        schemaSavingsCny: 0,
        /** Recent judge dispatches that were skipped, with their reason. */
        judgeSkips: [],
        judgeSkipCounts: {},
        lastJudgeSkip: undefined,
        /** Latched when judge spend outruns the provable schema savings. */
        judgeBreaker: undefined,
        /** Wall-clock time of the last real judge dispatch (cooldown gate). */
        lastJudgeDispatchAt: undefined,
        /** Bumped by explicit /smartbudget off|auto switches (late-verdict guard). */
        judgePolicyEpoch: 0,
        /** Thunder task-level autopilot (additive; disabled by default). */
        thunder: thunderRuntime.createSession(Date.now()),
      }
      states.set(agent, state)
    }
    return state
  }

  function recordSwitch(state, event) {
    const entry = { at: Date.now(), ...event }
    state.switchEvents.push(entry)
    const limit = Math.max(20, config.reasoning.judgeLogLimit)
    while (state.switchEvents.length > limit) state.switchEvents.shift()
    if (entry.applied === true) {
      if (entry.from !== undefined || entry.fromTier !== undefined) {
        const before = entry.kind === 'preset'
          ? String(entry.from ?? '')
          : `${String(entry.fromTier ?? '')}:${[...(entry.fromVisible ?? [])].sort().join(',')}`
        const after = entry.kind === 'preset'
          ? String(entry.to ?? '')
          : `${String(entry.toTier ?? '')}:${[...(entry.toVisible ?? [])].sort().join(',')}`
        if (before !== after) state.switchCount += 1
      } else if (entry.kind === 'plan' || entry.kind === 'preset' || entry.kind === 'command') {
        state.switchCount += 1
      }
      state.lastSwitch = entry
    }
    if (entry.blocked !== undefined || entry.reason === 'blocked') state.blockedSwitches += 1
    if (entry.deferred === true) state.deferredSwitches += 1
    // The Thunder ledger receives one schema.switch row for a plan/preset
    // that actually applied. Its cache penalty is an estimate; real provider
    // cost is settled later from assistant/message usage, never here.
    if (thunderRuntime.enabled === true && entry.applied === true
      && (entry.kind === 'plan' || entry.kind === 'preset') && state.thunder !== undefined) {
      try {
        const estimate = thunderEstimate(state)
        thunderRecord(state, {
          phase: 'settle',
          action: 'schema.switch',
          choice: `${entry.kind}:${entry.trigger ?? 'unknown'}`,
          reasonCodes: ['applied-schema-change', 'prefix-rewrite-estimate'],
          estimates: {
            savedSchemaTokens: Number.isFinite(entry.savedTokens) ? entry.savedTokens : 0,
            cachePenaltyCny: estimate.cachePenaltyCny,
            judgeCostCny: 0,
          },
          source: estimate.source,
          applied: true,
          outcome: 'unknown',
          detail: {
            kind: entry.kind,
            trigger: entry.trigger ?? null,
            fromTier: entry.fromTier ?? null,
            toTier: entry.toTier ?? null,
            contextTokens: estimate.contextTokens,
          },
        })
      } catch { /* accounting must never break a switch */ }
    }
    return entry
  }

  function judgeSummary(state) {
    const limit = config.reasoning.judgeLogLimit
    const pricing = config.judgePricing
    const schemaSavings = state.schemaSavingsCny ?? 0
    const netBenefit = schemaSavings - state.judgeCost
    return {
      calls: state.judgeCalls,
      hintCalls: state.presetJudgeCalls,
      effortCalls: state.effortJudgeCalls,
      // inputTokens is the cache-miss bucket (host semantics), not total input.
      inputTokens: state.judgeInputTokens,
      missInputTokens: state.judgeInputTokens,
      cacheReadTokens: state.judgeCacheReadTokens,
      cacheWriteTokens: state.judgeCacheWriteTokens,
      outputTokens: state.judgeOutputTokens,
      totalInputTokens: state.judgeInputTokens + state.judgeCacheReadTokens + state.judgeCacheWriteTokens,
      totalTokens: state.judgeTotalTokens,
      cost: state.judgeCost,
      judgeCost: state.judgeCost,
      currency: pricing.currency,
      pricing,
      mainPricing: config.pricing,
      priceSource: 'configured-static',
      cacheHits: state.judgeCacheHits,
      maxJudgePerTurn: config.reasoning.maxJudgePerTurn,
      maxJudgePerSession: config.reasoning.maxJudgePerSession,
      cacheSize: config.reasoning.judgeCacheSize,
      schemaSavedTokens: state.savedTokens ?? 0,
      schemaSavings,
      netBenefit,
      profitable: netBenefit > 0 && schemaSavings > 0,
      accountingBasis: 'conservative lower bound: hidden schema tokens priced at the main cache-hit rate',
      lockedJudge: config.reasoning.lockedJudge,
      maxJudgeCostPerSession: config.reasoning.maxJudgeCostPerSession,
      judgeCostRatioLimit: config.reasoning.judgeCostRatioLimit,
      judgeBreakerMinCalls: config.reasoning.judgeBreakerMinCalls,
      judgeCooldownMs: config.reasoning.judgeCooldownMs,
      reservedCost: state.judgeReservedCost ?? 0,
      reservedPeak: state.judgeReservedPeak ?? 0,
      budget: {
        currency: pricing.currency,
        maxCost: config.reasoning.maxJudgeCostPerSession,
        spent: state.judgeCost,
        reserved: state.judgeReservedCost ?? 0,
        committed: state.judgeCost + (state.judgeReservedCost ?? 0),
        available: Math.max(0, config.reasoning.maxJudgeCostPerSession - state.judgeCost - (state.judgeReservedCost ?? 0)),
        activeReservations: state.judgeReservations.length,
        peakReserved: state.judgeReservedPeak ?? 0,
        reservationOverruns: state.judgeReservationOverruns ?? 0,
        reservationOverrunCost: state.judgeReservationOverrun ?? 0,
      },
      circuitBreaker: state.judgeBreaker ?? null,
      skips: state.judgeSkips.slice(-limit),
      skipCounts: { ...state.judgeSkipCounts },
      lastSkip: state.lastJudgeSkip ?? null,
      lastDispatchAt: state.lastJudgeDispatchAt ?? null,
      log: state.judgeLog.slice(-limit),
      hintLog: state.hintLog.slice(-limit),
    }
  }

  /**
   * Read-only snapshot for the composer decision panel. The summary above is
   * an accounting ledger; this is the human-facing "what is the mechanism
   * doing to my current session" view. Keep it additive so older clients keep
   * working and never infer a hidden group when the plan is not known yet.
   */
  function sessionView(state) {
    const visible = state.visible === undefined ? null : [...state.visible]
    return {
      mode: state.mode ?? null,
      tier: state.tier ?? null,
      cacheLocked: state.cacheLocked === true,
      cacheLockReason: state.cacheLockReason ?? null,
      groupKeys: config.groupKeys.slice(),
      visibleGroups: visible === null ? null : config.groupKeys.filter((group) => visible.includes(group)),
      hiddenGroups: visible === null ? null : config.groupKeys.filter((group) => !visible.includes(group)),
      hiddenTokens: state.hiddenTokens ?? 0,
      savedTokens: state.savedTokens ?? 0,
      steps: state.steps ?? 0,
      effort: state.effort ?? null,
      effortSource: state.effortSource ?? null,
      forcedEffort: state.forcedEffort ?? null,
      turnSeq: state.turnSeq ?? 0,
      judgeCallsThisTurn: state.judgeCallsThisTurn ?? 0,
      judgeInFlight: state.judgeInFlight !== undefined && state.judgeInFlight !== null,
      preset: state.preset
        ? { id: state.preset.id ?? null, why: state.preset.why ?? null, applied: state.preset.applied === true }
        : null,
      // Additive task-autopilot snapshot. The v0.14 fields above are unchanged.
      thunder: state.thunder === undefined ? null : thunderRuntime.view(state.thunder),
    }
  }

  function recordJudgeSkip(state, kind, reason, detail) {
    const entry = { at: Date.now(), kind, reason }
    if (detail !== undefined) entry.detail = detail
    state.judgeSkips.push(entry)
    const limit = Math.max(4, config.reasoning.judgeLogLimit)
    while (state.judgeSkips.length > limit) state.judgeSkips.shift()
    state.judgeSkipCounts[reason] = (state.judgeSkipCounts[reason] ?? 0) + 1
    state.lastJudgeSkip = entry
    return entry
  }

  /**
   * Latch a breaker once judge spend exceeds the share of provable schema
   * savings it is allowed to consume. Both counters only cover what the plugin
   * can actually observe (hidden schema tokens, real judge usage), so this is
   * deliberately conservative: it never claims savings that were not measured.
   */
  function maybeTripJudgeBreaker(state) {
    if (state.judgeBreaker?.tripped === true) return state.judgeBreaker
    if (state.judgeCalls <= 0 || state.judgeCalls < config.reasoning.judgeBreakerMinCalls) return undefined
    if (state.steps <= 0) return undefined
    const ratioLimit = config.reasoning.judgeCostRatioLimit
    const schemaSavings = state.schemaSavingsCny ?? 0
    // With no provable schema savings yet (for example, an effort-only first
    // call), a ratio test would always trip. Do not latch on zero savings;
    // the reservation-based maxJudgeCostPerSession cap remains the hard guard.
    if (schemaSavings <= 0) return undefined
    const allowedSpend = schemaSavings * ratioLimit
    if (state.judgeCost > allowedSpend) {
      state.judgeBreaker = {
        tripped: true,
        reason: 'judge-cost-ratio-exceeded',
        at: Date.now(),
        judgeCost: state.judgeCost,
        schemaSavings,
        ratioLimit,
        allowedSpend,
        judgeCalls: state.judgeCalls,
        minCalls: config.reasoning.judgeBreakerMinCalls,
      }
    }
    return state.judgeBreaker
  }

  /**
   * Policy checks shared by the preflight gate and the atomic reservation.
   * Returns undefined when the call may proceed, or a reason descriptor.
   */
  function judgeGateDenial(state, kind, options = {}) {
    const r = config.reasoning
    if (state.mode === 'off' || r.mode === 'off') return { reason: 'mode-off' }
    if (!autoReasoning) return { reason: 'auto-off' }
    if (chatBranch) return { reason: 'chat-branch' }
    if (r.judge === 'off') return { reason: 'judge-off' }
    if (kind === 'effort' && state.forcedEffort !== undefined) return { reason: 'forced-effort' }
    // Thunder is a single control loop: its deterministic capability menu,
    // cache-lane advisor and stop-loss signals own task decisions. Do not let
    // the legacy hint/effort judge run as a second, independently-billed policy
    // while Thunder is enabled (including its group-fallback strategy).
    if (thunderRuntime.enabled === true) return { reason: 'thunder-mode' }
    const locked = config.cachePolicy === 'safe' && state.cacheLocked === true
    // Safe lock: the schema and preset are frozen, so hint judges (mode/groups)
    // are always pointless. Effort may only be judged after an explicit opt-in.
    if (locked && (r.lockedJudge !== 'auto' || kind !== 'effort')) return { reason: 'safe-locked' }
    if (state.judgeCalls >= r.maxJudgePerSession) return { reason: 'maxJudgePerSession', skipped: 'throttled' }
    if (r.maxJudgePerTurn > 0 && state.judgeCallsThisTurn >= r.maxJudgePerTurn) return { reason: 'maxJudgePerTurn', skipped: 'throttled' }
    if (kind === 'hint' && state.judgeInFlight !== undefined
      && (options.ownInFlightToken === undefined || state.judgeInFlight !== options.ownInFlightToken)) {
      return { reason: 'judge-in-flight' }
    }
    if (state.judgeCallsThisTurn > 0 && r.judgeCooldownMs > 0
      && state.lastJudgeDispatchAt !== undefined
      && Date.now() - state.lastJudgeDispatchAt < r.judgeCooldownMs) return { reason: 'cooldown' }
    const cap = r.maxJudgeCostPerSession
    const committed = (state.judgeCost ?? 0) + (state.judgeReservedCost ?? 0)
    if (committed >= cap) return { reason: 'maxJudgeCostPerSession' }
    if (options.reserve === true) {
      const worstCase = judgeCallCostBound({
        inputTokens: options.inputTokens,
        maxOutputTokens: options.maxOutputTokens,
        pricing: config.judgePricing,
      })
      if (committed + worstCase.cost > cap + 1e-12) {
        return {
          reason: 'maxJudgeCostPerSession',
          detail: {
            worstCaseCost: worstCase.cost,
            worstCaseInputTokens: worstCase.inputTokens,
            worstCaseOutputTokens: worstCase.maxOutputTokens,
            spent: state.judgeCost ?? 0,
            reserved: state.judgeReservedCost ?? 0,
            committed,
            maxJudgeCostPerSession: cap,
            remaining: Math.max(0, cap - committed),
            currency: config.judgePricing.currency,
          },
        }
      }
    }
    // A pre-existing overspend (for example after the first step) must latch
    // before another judge is dispatched.
    maybeTripJudgeBreaker(state)
    if (state.judgeBreaker?.tripped === true) return { reason: 'circuit-breaker' }
    return undefined
  }

  function denyJudgeCall(state, kind, denial) {
    recordJudgeSkip(state, kind, denial.reason, denial.detail)
    return {
      allowed: false,
      reason: denial.reason,
      result: { skipped: denial.skipped ?? denial.reason, reason: denial.reason },
    }
  }

  /**
   * Side-effect-free policy preflight for callers that must not hold a budget
   * yet (presetFromHint checks before allocating a judge token). It may record
   * a skip when denied, but never reserves cost or consumes a per-turn slot.
   */
  function judgeGate(state, kind) {
    const denial = judgeGateDenial(state, kind)
    if (denial !== undefined) return denyJudgeCall(state, kind, denial)
    return { allowed: true }
  }

  /**
   * Atomically reserve the worst-case cost, per-turn slot and cooldown for one
   * real judge dispatch. JavaScript runs this whole function without an await,
   * so concurrent callers can never both spend the same remaining budget.
   * The reservation is released (idempotently) by settleJudgeReservation.
   */
  function reserveJudgeCall(state, kind, options = {}) {
    const inputTokens = Math.max(0, Math.ceil(Number.isFinite(options.inputTokens) ? options.inputTokens : 0))
    const maxOutputTokens = Math.max(0, Math.ceil(Number.isFinite(options.maxOutputTokens) ? options.maxOutputTokens : 0))
    const worstCase = judgeCallCostBound({ inputTokens, maxOutputTokens, pricing: config.judgePricing })
    const denial = judgeGateDenial(state, kind, {
      ...options,
      reserve: true,
      inputTokens,
      maxOutputTokens,
    })
    if (denial !== undefined) return denyJudgeCall(state, kind, denial)
    const id = ++state.judgeReservationSeq
    const reservation = {
      id,
      kind,
      amount: worstCase.cost,
      inputTokensBound: inputTokens,
      maxOutputTokens,
      at: Date.now(),
    }
    state.judgeReservations.push(reservation)
    state.judgeReservedCost = state.judgeReservations.reduce((sum, item) => sum + item.amount, 0)
    state.judgeReservedPeak = Math.max(state.judgeReservedPeak ?? 0, state.judgeReservedCost)
    state.judgeCallsThisTurn += 1
    state.lastJudgeDispatchAt = Date.now()
    return { allowed: true, reservationId: id, reservation, worstCaseCost: worstCase.cost, worstCase }
  }

  /**
   * Release a reservation and compare actual cost with the conservative bound.
   * Safe to call more than once (for example from a finally block after
   * recordJudge already settled it). An overrun is counted and latched as a
   * breaker because the provider exceeded the documented budget bound.
   */
  function settleJudgeReservation(state, reservationId, actualCost) {
    if (reservationId === undefined) return undefined
    const index = state.judgeReservations.findIndex((item) => item.id === reservationId)
    if (index === -1) return undefined
    const [reservation] = state.judgeReservations.splice(index, 1)
    state.judgeReservedCost = state.judgeReservations.reduce((sum, item) => sum + item.amount, 0)
    if (Number.isFinite(actualCost) && actualCost > reservation.amount + 1e-12) {
      state.judgeReservationOverruns = (state.judgeReservationOverruns ?? 0) + 1
      state.judgeReservationOverrun = (state.judgeReservationOverrun ?? 0) + (actualCost - reservation.amount)
    }
    return reservation
  }

  function recordJudge(state, entry) {
    const pricing = config.judgePricing
    const usage = normalizeUsage(entry) ?? {
      inputTokens: 0, missInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      outputTokens: 0, totalInputTokens: 0, totalTokens: 0,
    }
    const costing = judgeCost(usage, pricing)
    const full = {
      at: Date.now(),
      kind: 'effort',
      model: '',
      textHash: hashText(''),
      textChars: 0,
      durationMs: 0,
      cached: false,
      ok: true,
      usageSource: entry.usageSource ?? 'estimated',
      parseOk: undefined,
      ...entry,
      // Always expose the normalized, unambiguous bucket fields.
      inputTokens: usage.inputTokens,
      missInputTokens: usage.missInputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      outputTokens: usage.outputTokens,
      totalInputTokens: usage.totalInputTokens,
      totalTokens: usage.totalTokens,
      cost: costing.cost,
      currency: pricing.currency,
    }
    delete full.source
    state.judgeLog.push(full)
    const limit = config.reasoning.judgeLogLimit
    while (state.judgeLog.length > limit) state.judgeLog.shift()
    if (full.kind === 'hint') {
      state.hintLog.push(full)
      while (state.hintLog.length > limit) state.hintLog.shift()
      state.presetJudgeCalls += 1
    } else {
      state.effortJudgeCalls += 1
    }
    if (full.cached === true) return full
    let reservation
    if (entry.reservationId !== undefined) {
      reservation = settleJudgeReservation(state, entry.reservationId, full.cost)
      if (reservation !== undefined) {
        full.reservedCost = reservation.amount
        if (full.cost > reservation.amount + 1e-12) {
          full.reservationOverrun = full.cost - reservation.amount
        }
      }
    }
    state.judgeCalls += 1
    state.judgeInputTokens += full.inputTokens
    state.judgeCacheReadTokens += full.cacheReadTokens
    state.judgeCacheWriteTokens += full.cacheWriteTokens
    state.judgeOutputTokens += full.outputTokens
    state.judgeTotalTokens += full.totalTokens
    state.judgeCost += full.cost
    recordThunderJudgeCost(state, full.cost, {
      key: entry.reservationId !== undefined ? `r${entry.reservationId}` : `c${state.judgeCalls}`,
      usage,
    })
    const overrun = reservation !== undefined && full.cost > reservation.amount + 1e-12
    if (overrun) {
      // The provider exceeded the byte-derived input bound or the maxTokens
      // ceiling. The cap may already be exceeded; latch immediately so no
      // further judge call is dispatched in this session.
      if (state.judgeBreaker?.tripped !== true) {
        state.judgeBreaker = {
          tripped: true,
          reason: 'judge-reservation-overrun',
          at: Date.now(),
          judgeCost: state.judgeCost,
          actualCost: full.cost,
          reservedCost: reservation.amount,
          schemaSavings: state.schemaSavingsCny ?? 0,
          ratioLimit: config.reasoning.judgeCostRatioLimit,
          allowedSpend: (state.schemaSavingsCny ?? 0) * config.reasoning.judgeCostRatioLimit,
        }
      }
    } else {
      maybeTripJudgeBreaker(state)
    }
    return full
  }

  /** Token cost of the tools hidden by `keep` (all tools visible when undefined). */
  function schemaCostForKeep(keep) {
    const all = catalog()
    let total = 0
    for (const entry of all) {
      try { total += typeof entry?.tokens === 'number' ? entry.tokens : estimateTokens(entry?.definition) } catch { /* ignore */ }
    }
    if (keep === undefined) return total
    let hidden = 0
    try {
      for (const cost of plannedNames(keep).values()) hidden += cost
    } catch { /* empty catalog: nothing hidden */ }
    return Math.max(0, total - hidden)
  }

  function contextTokensFor(agent, state, oldSchema) {
    let usage
    try {
      const maybe = agent?.usage?.() ?? agent?.session?.usage?.() ?? undefined
      usage = normalizeUsage(maybe) ?? state.lastUsage
    } catch { usage = state.lastUsage }
    let messages = state.lastObservedMessages
    try {
      const derived = agent?.session?.deriveMessages?.()
      if (Array.isArray(derived) && derived.length > 0) messages = derived
    } catch { /* fall back to last observed */ }
    return estimateContextTokens({ usage, messages, schemaTokens: oldSchema })
  }

  /**
   * The host's authoritative usage for the last main-model request lives in
   * the persisted `assistant/message` session event (`event.data.usage`).
   * `agent.usage()` / `agent.session.usage()` do not exist on the host, and
   * `agent/pre-step` payloads carry no usage. Reading the event log is passive:
   * it never starts an LLM request and must not alter the event stream.
   * TokenUsage buckets are already mutually exclusive; normalizeUsage keeps
   * inputTokens as the cache-miss bucket without subtracting again.
   */
  async function readLastMainUsage(agent) {
    try {
      const events = await agent?.session?.readEvents?.(inheritedEventStart(agent))
      if (!Array.isArray(events)) return undefined
      for (let i = events.length - 1; i >= 0; i--) {
        const event = events[i]
        if (event?.type !== 'assistant/message') continue
        const usage = extractUsage(event?.data?.usage)
        if (usage !== undefined) return usage
      }
    } catch { /* fall back to the character heuristic */ }
    return undefined
  }

  function turnBoundaryOfAgent(agent) {
    const read = (value) => {
      if (value && typeof value === 'object' && 'openTurnStartSeq' in value) return value
      return undefined
    }
    try {
      const agents = ctx.get?.('agents') ?? ctx.agents ?? null
      if (typeof agents?.turnBoundaryOf === 'function') {
        const boundary = read(agents.turnBoundaryOf(agent?.session))
        if (boundary !== undefined) return boundary
      }
    } catch { /* ignore */ }
    try {
      if (typeof agent?.turnBoundaryOf === 'function') {
        const boundary = read(agent.turnBoundaryOf(agent?.session))
        if (boundary !== undefined) return boundary
      }
    } catch { /* ignore */ }
    try {
      if (typeof agent?.session?.turnBoundaryOf === 'function') {
        const boundary = read(agent.session.turnBoundaryOf())
        if (boundary !== undefined) return boundary
      }
    } catch { /* ignore */ }
    return undefined
  }

  function isTurnOpen(agent) {
    const boundary = turnBoundaryOfAgent(agent)
    return boundary !== undefined && boundary.openTurnStartSeq !== null && boundary.openTurnStartSeq !== undefined
  }

  function evaluatePlanSwitch(agent, state, fromKeep, toKeep, trigger, bypassGate) {
    const oldSchema = schemaCostForKeep(fromKeep)
    const newSchema = schemaCostForKeep(toKeep)
    const savedTokens = oldSchema - newSchema
    const base = { oldSchemaTokens: oldSchema, newSchemaTokens: newSchema, savedTokens }
    if (bypassGate === true || config.cachePolicy !== 'safe') {
      return { allowed: true, reason: 'not-gated', ...base }
    }
    if (config.minSavingsTokens === 0) return { allowed: true, reason: 'threshold-disabled', ...base }
    if (savedTokens <= 0) return { allowed: true, reason: 'no-savings-needed', ...base }
    const catalogReady = catalog().length >= 10
    const numericFloor = typeof config.minSavingsTokens === 'number' && config.minSavingsTokens > 0
      ? config.minSavingsTokens : 0
    if (!state.cacheLocked) {
      // First real turn: no provider prefix cache exists yet, so only the
      // optional explicit numeric floor applies.
      if (numericFloor > 0 && catalogReady && savedTokens < numericFloor) {
        return {
          allowed: false,
          reason: 'below-min-savings',
          decision: { allowed: false, reason: 'below-min-savings', savedTokens },
          ...base,
        }
      }
      return { allowed: true, reason: 'first-turn-no-cache', ...base }
    }
    const contextTokens = contextTokensFor(agent, state, oldSchema)
    const decision = computeSwitchDecision({
      savedTokens,
      oldSchemaTokens: oldSchema,
      newSchemaTokens: newSchema,
      contextTokens,
      remainingRequests: config.paybackTurns,
      pricing: config.pricing,
      minSavingsTokens: numericFloor,
    })
    return { ...decision, allowed: decision.allowed, trigger, savedTokens }
  }

  /**
   * Install a visible-group plan for one agent.
   *
   * `monotone` unions with the current set instead of replacing it, so a raise
   * can never be undone by a later, chattier message.
   */
  function setPlan(agent, tier, keep, options = {}) {
    const state = stateOf(agent)
    // While Thunder's capability menu owns the tool table, legacy group plans
    // must not silently replace it. Manual gate/command paths leave the menu
    // explicitly before they call setPlan.
    if (thunderMenuActive(state)) return false
    const next = new Set(keep)
    if (options.monotone === true && state.visible !== undefined) {
      for (const group of state.visible) next.add(group)
    }
    const trigger = options.trigger ?? 'internal'
    const previousTier = state.tier
    const previousVisible = state.visible
    // A command that pins (or clears) the mode is honored even when the plan
    // itself is unchanged or blocked by the payback gate.
    if (options.mode !== undefined) state.mode = options.mode
    const same = previousVisible !== undefined && sameSet(next, previousVisible) && previousTier === tier
    if (same) {
      return false
    }

    if (config.cachePolicy === 'dynamic') {
      // Legacy behavior, kept for A/B benchmarks and old regression tests.
      // Hiding costs a prompt-prefix re-write. When a plan would withhold less
      // than the numeric threshold it does not pay for itself, so show
      // everything and keep the tool table stable instead of churning it for
      // a rounding error. Reading an empty catalog would look like "saves
      // nothing" and lock the session wide open, hence the >= 10 guard.
      if (config.minSavingsTokens > 0 && catalog().length >= 10) {
        let saved = 0
        for (const cost of plannedNames(next).values()) saved += cost
        if (saved > 0 && saved < config.minSavingsTokens) {
          next.clear()
          for (const group of config.tiers.full ?? config.groupKeys) next.add(group)
          tier = 'full'
        }
      }
      const changed = !(previousVisible !== undefined && sameSet(next, previousVisible) && previousTier === tier)
      state.tier = tier
      state.visible = next
      if (changed) {
        reindex(agent)
        recordSwitch(state, {
          kind: 'plan',
          trigger,
          applied: true,
          savedTokens: schemaCostForKeep(previousVisible) - schemaCostForKeep(next),
          fromTier: previousTier,
          toTier: tier,
          fromVisible: previousVisible === undefined ? undefined : [...previousVisible],
          toVisible: [...next],
        })
      }
      return changed
    }

    // Safe policy: gate narrowing switches against the prefix-cache payback.
    const evaluation = evaluatePlanSwitch(agent, state, previousVisible, next, trigger, options.bypassGate === true)
    if (!evaluation.allowed) {
      recordSwitch(state, {
        kind: 'plan',
        trigger,
        applied: false,
        blocked: evaluation.reason,
        decision: evaluation.decision ?? evaluation,
        deferred: options.deferred === true,
        fromTier: previousTier,
        toTier: tier,
        fromVisible: previousVisible === undefined ? undefined : [...previousVisible],
        toVisible: [...next],
      })
      state.lastBlocked = {
        at: Date.now(),
        kind: 'plan',
        trigger,
        reason: evaluation.reason,
        decision: evaluation.decision ?? evaluation,
      }
      // Keep the old plan. Never shrink further / never fall back to full.
      return false
    }
    state.tier = tier
    state.visible = next
    state.lastBlocked = undefined
    reindex(agent)
    state.lastSwitch = recordSwitch(state, {
      kind: 'plan',
      trigger,
      applied: true,
      deferred: options.deferred === true,
      savedTokens: evaluation.savedTokens,
      decision: evaluation.decision,
      fromTier: previousTier,
      toTier: tier,
      fromVisible: previousVisible === undefined ? undefined : [...previousVisible],
      toVisible: [...next],
    })
    return true
  }

  /** The last request a human actually made, from the committed session log. */
  function historicalText(agent) {
    try {
      // DSH 0.4 can create a subagent atop an inherited event prefix. Those
      // events belong to the parent: a fresh child must not be mistaken for an
      // existing conversation and instantly locked as `existing-history`.
      if (inheritedEventStart(agent) > 0) return ''
      const messages = agent?.session?.deriveMessages?.()
      if (!Array.isArray(messages)) return ''
      for (let index = messages.length - 1; index >= 0 && index >= messages.length - 8; index -= 1) {
        const text = humanText([messages[index]])
        if (text.trim() !== '') return text
      }
    } catch { /* history is optional */ }
    return ''
  }

  function attach(agent, options = {}) {
    if (agent === null || typeof agent !== 'object') return
    live.add(agent)
    // Warm the effort ladder now, then write the default. A session with no
    // human text yet (every subagent session) would otherwise
    // never write an effort at all. Apply the configured default so "default
    // low" is true in every session, not just the ones a person typed into.
    void warmEfforts(agent).then(() => {
      try {
        const s = states.get(agent)
        if (s === undefined || s.mode === 'off') return
        writeEffort(agent, s.forcedEffort ?? config.reasoning.defaultEffort, s.forcedEffort === undefined ? 'default' : 'forced')
      } catch { /* fail open */ }
    }).catch(() => {})
    const state = stateOf(agent)
    const trigger = options.trigger ?? 'initial'
    const text = historicalText(agent)
    if (state.visible !== undefined) {
      refreshThunder(agent, state, { record: true })
      if (config.cachePolicy === 'safe' && !state.cacheLocked && text !== '') {
        state.cacheLocked = true
        state.cacheLockedAt = Date.now()
        state.cacheLockReason = 'existing-history'
      }
      return
    }
    state.historyTried = true
    if (text !== '') {
      const verdict = classify(text, config, keywords)
      state.classified = true
      state.reason = `history: ${verdict.reason}`
      setPlan(agent, verdict.tier, verdict.keep, { trigger })
      if (state.mode !== 'off') refreshThunder(agent, state, { record: true })
      if (config.cachePolicy === 'safe' && !state.cacheLocked) {
        state.cacheLocked = true
        state.cacheLockedAt = Date.now()
        state.cacheLockReason = 'existing-history'
      }
      warn(`session classified ${verdict.tier} (${verdict.reason}) from committed history`)
      return
    }
    state.reason = 'no human text yet (provisional tier)'
    setPlan(agent, config.initialTier, new Set(config.tiers[config.initialTier] ?? []), { trigger })
    if (state.mode !== 'off') refreshThunder(agent, state, { record: true })
  }

  /* ---------------------------------------------------------------- *
   * reasoning effort
   * ---------------------------------------------------------------- */

  const llmService = () => {
    try {
      return ctx.get?.('llm') ?? ctx.llm ?? null
    } catch {
      return null
    }
  }

  async function smallJudgeModel(provider, state) {
    if (config.reasoning.judgeModel !== '') return config.reasoning.judgeModel
    try {
      const models = await llmService()?.listModels?.(provider)
      if (!Array.isArray(models)) {
        state.judgeLastError = 'no model catalog'
        return undefined
      }
      const small = models.find((model) => /(flash|lite|mini|small|nano|tiny|turbo)/i.test(String(model?.id)))
      if (small === undefined) state.judgeLastError = `no small model among ${models.length}`
      return small?.id
    } catch (error) {
      state.judgeLastError = `catalog failed: ${String(error?.message ?? error)}`.slice(0, 140)
      return undefined
    }
  }

  /**
   * Everything that decides whether a late effort verdict is still admissible.
   * A turn bump is deliberately not included: an effort verdict for the same
   * draft normally lands on the following step. Explicit policy toggles bump
   * autoPolicyEpoch / judgePolicyEpoch; cachePolicy and lock state are
   * included directly, so any dynamic→safe or rules→auto change is caught.
   */
  function effortJudgePolicySnapshot(state) {
    return effortJudgePolicySnapshotFor(config, state, autoReasoning, chatBranch, autoPolicyEpoch)
  }

  /** One tiny call on the cheapest sibling model. Returns a tier or undefined. */
  async function askJudge(text, selection, state, options = {}) {
    const llm = llmService()
    if (typeof llm?.stream !== 'function') {
      state.judgeLastError = 'llm service unavailable'
      return undefined
    }
    // Resolve the smallest sibling first: a missing model is a configuration
    // condition, not a paid call, so it must not consume the per-turn slot,
    // the cooldown or the per-session call budget.
    const model = await smallJudgeModel(selection.provider, state)
    if (model === undefined) {
      recordJudgeSkip(state, 'effort', 'no-model')
      return undefined
    }
    // Without an explicit effort a reasoning model spends the tiny token
    // budget thinking and emits nothing; ask for its lowest declared effort.
    let judgeEffort = undefined
    try {
      const info = await llm.resolveModelInfo?.(selection.provider, model)
      const ids = Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts.map((e) => e.id) : []
      if (ids.includes('off')) judgeEffort = 'off'
      else if (ids.length > 0) judgeEffort = ids[0]
    } catch { /* leave the adapter default */ }
    const prompt = [
      'Decide how much reasoning effort the request below needs.',
      'Answer with exactly one lowercase word from: off, low, medium, high, max.',
      'Default to low. Use off only for a greeting or pure chit-chat.',
      'Use medium for a multi-step plan; high for root-cause analysis or a non-trivial algorithm;',
      'max only for a formal proof or a hard multi-hop derivation.',
      '',
      'Request:',
      String(text).slice(0, 500),
    ].join('\n')
    // Reserve the worst-case cost, per-turn slot and cooldown atomically before
    // the stream is opened. The byte-derived input bound is conservative for
    // UTF-8 text; maxJudgeTokens is the output ceiling. A missing model above
    // did not reserve anything. If the policy already changed while the model
    // was being resolved, refuse before spending.
    if (options.policySnapshot !== undefined && effortJudgePolicySnapshot(state) !== options.policySnapshot) return undefined
    const reserved = reserveJudgeCall(state, 'effort', {
      inputTokens: judgeInputTokenBound(prompt),
      maxOutputTokens: config.reasoning.maxJudgeTokens,
    })
    if (!reserved.allowed) return undefined
    const reservationId = reserved.reservationId
    let answer = ''
    let usage
    let failure
    const startedAt = Date.now()
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      try {
        const iterator = llm.stream({
          provider: selection.provider,
          model,
          ...(judgeEffort === undefined ? {} : { reasoningEffort: judgeEffort }),
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          maxTokens: config.reasoning.maxJudgeTokens,
          temperature: 0,
          signal: controller.signal,
          purpose: 'smart-budget-judge',
        })[Symbol.asyncIterator]()
        while (true) {
          const step = await iterator.next()
          if (step.done) {
            const doneUsage = extractUsage(step.value)
            if (doneUsage) usage = doneUsage
            break
          }
          const chunk = step.value
          const chunkUsage = extractUsage(chunk)
          if (chunkUsage) usage = chunkUsage
          if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') answer += chunk.text
          if (chunk?.type === 'finish') {
            const finishUsage = extractUsage(chunk)
            if (finishUsage) usage = finishUsage
            try { await iterator.return?.() } catch { /* stream already closed */ }
            break
          }
        }
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      failure = error
      warn(`reasoning judge failed: ${String(error)}`)
      state.judgeLastError = `judge failed: ${String(error?.message ?? error)}`.slice(0, 140)
    }
    let parsed
    if (failure === undefined) {
      const word = answer.trim().toLowerCase().replace(/[^a-z]/g, '')
      if (word.startsWith('max')) parsed = 'max'
      else if (word.startsWith('high')) parsed = 'high'
      else if (word.startsWith('medium')) parsed = 'medium'
      else if (word.startsWith('minimal')) parsed = 'minimal'
      else if (word.startsWith('low')) parsed = 'low'
      else if (word.startsWith('off')) parsed = 'off'
    }
    const estimated = estimateUsageText(prompt, answer)
    const finalUsage = usage ?? normalizeUsage(estimated)
    try {
      recordJudge(state, {
        kind: 'effort',
        model,
        textHash: hashText(text),
        textChars: String(text).length,
        inputTokens: finalUsage.inputTokens,
        cacheReadTokens: finalUsage.cacheReadTokens,
        cacheWriteTokens: finalUsage.cacheWriteTokens,
        outputTokens: finalUsage.outputTokens,
        totalInputTokens: finalUsage.totalInputTokens,
        totalTokens: finalUsage.totalTokens,
        usageSource: usage === undefined ? 'estimated' : 'usage',
        durationMs: Date.now() - startedAt,
        ok: failure === undefined,
        error: failure === undefined ? undefined : String(failure?.message ?? failure).slice(0, 140),
        parseOk: parsed !== undefined,
        reservationId,
      })
    } finally {
      // Idempotent: recordJudge settles normally; this also releases on a
      // malformed internal record so the budget cannot leak on exceptions.
      settleJudgeReservation(state, reservationId)
    }
    if (failure !== undefined) return undefined
    state.judgeLastError = parsed === undefined ? `unusable answer: ${String(answer).slice(0, 80)}` : undefined
    state.judgeChars += prompt.length + answer.length
    return parsed
  }

  /**
   * Declared effort ids per provider/model. Resolving them is async, so it is
   * warmed ahead of time: the per-message decision must be synchronous to land
   * before the step resolves its request header.
   */
  const effortCache = new Map()
  const effortKey = (selection) => `${selection.provider}\u0000${selection.model}`

  /**
   * This session's model route.
   *
   * `session.requestHeader()` only exists after the first model request, so a
   * brand-new session (every subagent) would never resolve a route from it.
   * `agent.model.current()` already answers before that, falling back to the
   * route the agent was created with.
   */
  function selectionOf(agent) {
    try {
      const handle = agent?.model
      const current = typeof handle?.current === 'function' ? handle.current() : undefined
      if (typeof current?.provider === 'string' && typeof current?.model === 'string') return current
    } catch { /* fall through */ }
    try {
      const header = agent?.session?.requestHeader?.()?.config
      if (typeof header?.provider === 'string' && typeof header?.model === 'string') return header
    } catch { /* no route */ }
    return undefined
  }

  async function warmEfforts(agent) {
    try {
      const selection = selectionOf(agent)
      if (selection === undefined) return
      const key = effortKey(selection)
      if (effortCache.has(key)) return
      const info = await llmService()?.resolveModelInfo?.(selection.provider, selection.model)
      effortCache.set(key, Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts.map((effort) => effort.id) : [])
    } catch { /* fail open: no ladder means no write */ }
  }

  /**
   * Write one effort tier through the session's own model selection.
   *
   * Deliberately synchronous: it has to land before the step resolves its
   * request header, or the turn is billed at the previous tier. An
   * `agent/request` listener that proposed a different effort would be rejected
   * by the loop, so this is the only sanctioned path.
   */
  function writeEffort(agent, tier, source) {
    if (config.reasoning.mode === 'off') return false
    // The sidebar switch is the human's override. Off means hands off: no
    // default write at session creation, no rule write per message, no judge.
    if (!autoReasoning) return false
    const state = states.get(agent)
    if (state === undefined || state.mode === 'off') return false
    try {
      const selection = selectionOf(agent)
      if (selection === undefined) return false
      const declared = effortCache.get(effortKey(selection))
      if (declared === undefined || declared.length === 0) return false
      const handle = agent?.model
      if (typeof handle?.select !== 'function') return false
      const current = typeof handle.current === 'function' ? handle.current() : undefined

      // With the switch on the plugin is authoritative on every message: a
      // composer value that differs from ours is simply replaced. Manual
      // control is the switch itself (off), not a one-off pick that silently
      // disables auto-selection for the rest of the session.
      const floor = state.forcedEffort === undefined ? config.reasoning.minEffort : undefined
      const chosen = pickEffort(tier, declared, floor)
      if (chosen === undefined) return false
      state.effort = chosen
      if (current?.reasoningEffort === chosen) return true
      handle.select({ provider: selection.provider, model: selection.model, reasoningEffort: chosen })
      state.effortSource = source
      state.effortWrites += 1
      return true
    } catch (error) {
      warn(`reasoning selection failed: ${String(error)}`)
      return false
    }
  }

  /** Optional second opinion; because it awaits, it lands on the following step. */
  async function refineWithJudge(agent, text) {
    try {
      if (!autoReasoning) return
      const state = states.get(agent)
      if (state === undefined) return
      if (thunderMenuActive(state)) return
      const policySnapshot = effortJudgePolicySnapshot(state)
      const selection = selectionOf(agent)
      if (selection === undefined) return
      const declared = effortCache.get(effortKey(selection))
      if (declared === undefined || declared.length === 0) return
      const requestText = String(text).trim()
      const judged = await askJudge(text, selection, state, { policySnapshot })
      if (judged === undefined) return
      // A late answer must not overwrite the effort chosen for a newer draft,
      // a forced effort, or a branch/policy that changed meanwhile. The
      // snapshot covers dynamic→safe locking (including lockedJudge='auto'
      // revocation), /smartbudget off|auto, auto-reasoning off→on (which would
      // otherwise reset the epoch but make the old verdict look admissible),
      // chat branch changes and the judge configuration.
      if (effortJudgePolicySnapshot(state) !== policySnapshot) return
      if (state.mode === 'off' || !autoReasoning || chatBranch || state.forcedEffort !== undefined) return
      if (state.lastEffortText !== requestText) return
      writeEffort(agent, judged, 'judge')
    } catch (error) {
      warn(`reasoning refinement failed: ${String(error)}`)
    }
  }

  /* ---------------------------------------------------------------- *
   * conversation mode (agent preset)
   * ---------------------------------------------------------------- */

  const presetsService = () => {
    try {
      return ctx.get?.('agentPresets') ?? null
    } catch {
      return null
    }
  }


  /** Roster for the mode judge: the presets this deployment actually offers. */
  let presetRosterPromise
  function presetRoster() {
    if (presetRosterPromise === undefined) {
      presetRosterPromise = (async () => {
        try {
          const service = presetsService()
          if (service === null || typeof service.list !== 'function') return []
          const list = await service.list()
          if (!Array.isArray(list)) return []
          return list
            .filter((p) => p !== null && typeof p === 'object' && typeof p.id === 'string' && p.id !== '' && p.broken === undefined)
            .map((p) => ({ id: p.id, name: typeof p.name === 'string' ? p.name : p.id, description: typeof p.description === 'string' ? p.description : '' }))
        } catch {
          return []
        }
      })()
    }
    return presetRosterPromise
  }

  /**
   * Ask the small judge model: which mode, how much effort, which tool groups
   * does this message need? The model THINKS FIRST (reasoning effort `low`,
   * a generous token budget) and then answers with one line of JSON. Returns
   * { mode?, effort?, groups? } or undefined when the model is unavailable or
   * the answer is unusable (callers then keep the current state / fall back to
   * the local rules).
   */
  async function judgeHint(agent, text, state, options = {}) {
    const llm = llmService()
    if (typeof llm?.stream !== 'function') {
      state.presetJudgeError = 'llm service unavailable'
      return undefined
    }
    const selection = selectionOf(agent)
    if (selection === undefined) return undefined
    const roster = await presetRoster()
    if (!Array.isArray(roster) || roster.length === 0) {
      state.presetJudgeError = 'no preset roster'
      return undefined
    }
    // 聊天模式 is never offered to the auto judge — it is its own branch switch.
    const available = roster.filter((p) => p.id !== 'chat')
    const groups = Object.entries(config.groups).map(([name, group]) => ({
      name,
      title: typeof group?.title === 'string' && group.title !== '' ? group.title : name,
    }))
    const model = options.model ?? await smallJudgeModel(selection.provider, state)
    if (model === undefined) return undefined
    // Let the judge reason first (user requirement: 先推理再决定), but not at
    // the top level: `low` when the model declares it, otherwise its first
    // declared effort. A reasoning model with no explicit effort would burn a
    // tiny budget thinking and return nothing — hence the generous limits.
    let reasoningEffort = undefined
    try {
      const info = await llm.resolveModelInfo?.(selection.provider, model)
      const ids = Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts.map((e) => e.id) : []
      if (ids.includes('low')) reasoningEffort = 'low'
      else if (ids.includes('medium')) reasoningEffort = 'medium'
      else if (ids.length > 0) reasoningEffort = ids[ids.length - 1] === 'off' ? (ids[ids.length - 2] ?? 'off') : ids[0]
    } catch { /* leave the adapter default */ }
    const current = currentPreset(agent)
    const previous = hintPreviousText(state, text)
    const prompt = buildHintPrompt(text, { roster: available, groups, current, previous })
    // Atomic worst-case reservation: input bytes + the fixed 1024-token output
    // ceiling. This happens after the asynchronous roster/model lookups, using
    // the final prompt bytes, and before the stream is opened. The caller owns
    // a reservation holder and settles it in a finally block even if anything
    // below throws before recordJudge.
    const reserved = reserveJudgeCall(state, 'hint', {
      inputTokens: judgeInputTokenBound(prompt),
      maxOutputTokens: 1024,
      ownInFlightToken: options.inFlightToken,
    })
    if (!reserved.allowed) {
      if (options.reservation !== undefined) options.reservation.denied = reserved
      return undefined
    }
    if (options.reservation !== undefined) options.reservation.id = reserved.reservationId
    let answer = ''
    let reasoning = ''
    let usage
    let failure
    const startedAt = Date.now()
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 20000)
      try {
        const iterator = llm.stream({
          provider: selection.provider,
          model,
          ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          maxTokens: 1024,
          temperature: 0,
          signal: controller.signal,
          purpose: 'smart-budget-mode',
        })[Symbol.asyncIterator]()
        while (true) {
          const step = await iterator.next()
          if (step.done) {
            const doneUsage = extractUsage(step.value)
            if (doneUsage) usage = doneUsage
            break
          }
          const chunk = step.value
          const chunkUsage = extractUsage(chunk)
          if (chunkUsage) usage = chunkUsage
          if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') answer += chunk.text
          else if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') reasoning += chunk.text
          if (chunk?.type === 'finish') {
            const finishUsage = extractUsage(chunk)
            if (finishUsage) usage = finishUsage
            try { await iterator.return?.() } catch { /* stream already closed */ }
            break
          }
        }
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      failure = error
      warn(`hint judge failed: ${String(error)}`)
      state.presetJudgeError = `hint judge failed: ${String(error?.message ?? error)}`.slice(0, 140)
    }
    const parsed = failure === undefined ? parseHintAnswer(answer, { roster: available, groups }) : undefined
    if (failure !== undefined) state.presetJudgeError = `hint judge failed: ${String(failure?.message ?? failure)}`.slice(0, 140)
    else state.presetJudgeError = parsed === undefined ? `unparsable answer: ${String(answer).slice(0, 80)}` : undefined
    const estimated = estimateUsageText(prompt, answer)
    const finalUsage = usage ?? normalizeUsage(estimated)
    state.lastHintReasoning = reasoning
    state.presetJudgeChars = (state.presetJudgeChars ?? 0) + prompt.length + answer.length
    recordJudge(state, {
      kind: 'hint',
      model,
      textHash: hashText(text),
      textChars: String(text).length,
      inputTokens: finalUsage.inputTokens,
      cacheReadTokens: finalUsage.cacheReadTokens,
      cacheWriteTokens: finalUsage.cacheWriteTokens,
      outputTokens: finalUsage.outputTokens,
      totalInputTokens: finalUsage.totalInputTokens,
      totalTokens: finalUsage.totalTokens,
      usageSource: usage === undefined ? 'estimated' : 'usage',
      durationMs: Date.now() - startedAt,
      ok: failure === undefined,
      error: failure === undefined ? undefined : String(failure?.message ?? failure).slice(0, 140),
      parseOk: parsed !== undefined,
      reservationId: options.reservation?.id,
    })
    if (failure !== undefined) return undefined
    return parsed === undefined
      ? undefined
      : { ...parsed, reasoning: reasoning.slice(0, 1800), reasoningChars: reasoning.length }
  }

  /**
   * Switch this session's agent preset to the one chosen for its first message.
   *
   * DSH only lets a session switch before its first turn; the registry rejects
   * the request with `agent-preset/locked` afterwards. That rejection is
   * recorded in state.preset (and shown by the gate tool) rather than thrown:
   * the message still runs under the preset the session already has.
   */
  /** Reset the tool plan after a preset rebind: new plugin tree, new catalog. */
  function replanAfterPreset(agent, state, verdict) {
    // Release the previous scoped restriction before rebuilding the plan.
    // Dropping only the disposer reference leaks the old deny list in hosts
    // that compose restrictions cumulatively (fake hosts, older runtimes).
    release(agent)
    state.key = undefined
    state.dispose = undefined
    state.applied = false
    state.report = undefined
    state.denySet = undefined
    state.hiddenNames = undefined
    state.hiddenTokens = 0
    state.visible = undefined
    state.classified = true
    try {
      setPlan(agent, verdict.tier, verdict.keep)
    } catch (error) {
      warn(`re-plan after preset change failed: ${String(error)}`)
    }
    // Changing the preset changes the tool roster and the prefix the judge
    // saw. Do not let a suggestion made for the old context replay later.
    clearHintCache('preset-switch')
  }

  /** The session's current preset from the registry projection, or undefined. */
  function currentPreset(agent) {
    try {
      const service = presetsService()
      if (service !== null && typeof service.presetForSession === 'function') {
        const value = service.presetForSession(agent.session)
        if (typeof value === 'string') return value
      }
    } catch { /* fall through */ }
    return undefined
  }

  /**
   * Switch a session that has already started. The registry's `select()` would
   * refuse this as locked; `recompose()` is the same rebind without that
   * policy check, so this is only attempted from the pre-send typing hint and
   * only while no turn is open. The choice is appended to the session log, so
   * the header label (agentPreset projection) and later restores agree.
   */
  async function forcePreset(agent, state, choice, verdict, trigger = 'hint') {
    const service = presetsService()
    if (service === null || typeof service.recompose !== 'function') {
      state.preset = { id: choice.id, why: choice.why, applied: false, error: 'no recompose' }
      return false
    }
    try {
      if (isTurnOpen(agent)) {
        state.preset = { id: choice.id, why: choice.why, applied: false, error: 'turn-running' }
        return false
      }
      const previousId = currentPreset(agent)
      const landed = await service.recompose(agent.ctx, choice.id)
      const id = String(landed?.id ?? choice.id)
      try {
        agent.session.append('agent-preset/selected', { agentPreset: id })
      } catch (error) {
        warn(`preset switch log append failed: ${String(error)}`)
      }
      state.preset = { id, why: choice.why, applied: true, forced: true }
      state.presetWrites = (state.presetWrites ?? 0) + 1
      recordSwitch(state, {
        kind: 'preset',
        trigger,
        applied: true,
        forced: true,
        from: previousId,
        to: id,
      })
      replanAfterPreset(agent, state, verdict)
      return true
    } catch (error) {
      const code = String(error?.code ?? error?.message ?? error)
      state.preset = { id: choice.id, why: choice.why, applied: false, error: code }
      return false
    }
  }

  async function applyPreset(agent, state, choice, verdict, allowForce = false, trigger = 'hint') {
    const service = presetsService()
    if (service === null || service === undefined || typeof service.select !== 'function') {
      state.preset = { id: choice.id, why: choice.why, applied: false, error: 'no agentPresets service' }
      return
    }
    try {
      if (isTurnOpen(agent)) {
        state.preset = { id: choice.id, why: choice.why, applied: false, error: 'turn-running' }
        return
      }
      const previousId = currentPreset(agent)
      const landed = await service.select(agent, choice.id)
      state.preset = { id: String(landed ?? choice.id), why: choice.why, applied: true }
      state.presetWrites = (state.presetWrites ?? 0) + 1
      recordSwitch(state, {
        kind: 'preset',
        trigger,
        applied: true,
        from: previousId,
        to: state.preset.id,
      })
      replanAfterPreset(agent, state, verdict)
    } catch (error) {
      const code = String(error?.code ?? error?.message ?? error)
      state.preset = { id: choice.id, why: choice.why, applied: false, error: code }
      if (allowForce && code === 'agent-preset/locked') {
        await forcePreset(agent, state, choice, verdict, trigger)
      }
    }
  }

  /**
   * Called from the client while the user is still typing, before the first
   * send. The agent loop appends turn/start immediately after the inbox
   * splice, so the inbox hook always loses the race — this earlier hint is
   * the only moment a preset can still be chosen for the message.
   */
  /** Latest hint sequence per session: a slow answer for an older draft is dropped. */
  const hintSeqBySession = new Map()
  /** Last judge result per session, served to the UI so the decision is visible. */
  const hintDecisions = new Map()
  let hintSeq = 0

  /** Turn the model's group list into the same shape `classify` returns. */
  function verdictFromGroups(groups) {
    const keep = new Set((Array.isArray(groups) ? groups : []).filter((g) => config.groupKeys.includes(g)))
    return { tier: labelFor(keep, config), matched: [...keep], keep, reason: 'model judge' }
  }

  /** Full-visibility verdict used while in the chat branch (no group hiding). */
  function allGroupsVerdict() {
    const keep = new Set(config.groupKeys)
    return { tier: 'full', matched: [...keep], keep, reason: 'chat-branch' }
  }

  /**
   * Put a session into 聊天模式 (its own branch). No model call: the branch
   * switch itself asked for chat. Remembers the previous preset so leaving the
   * branch can restore it. While in chat, tool groups are NOT restricted (the
   * chat preset only has web tools, and hiding web_search would break it).
   */
  async function enterChatBranchFor(agent, state, trigger = 'chat-switch') {
    const current = currentPreset(agent)
    if (current === 'chat') {
      if (state.preset === undefined || state.preset.id !== 'chat') {
        state.preset = { id: 'chat', why: 'chat-branch', applied: true, kept: true }
      }
      return state.preset
    }
    if (typeof current === 'string' && current !== '') state.presetBeforeChat = current
    if (typeof state.presetBeforeChat !== 'string' || state.presetBeforeChat === 'chat') state.presetBeforeChat = 'standard'
    await applyPreset(agent, state, { id: 'chat', why: 'chat-branch' }, allGroupsVerdict(), true, trigger)
    return state.preset
  }

  /** Leave 聊天模式: restore the preset that was active before entering chat. */
  async function leaveChatBranchFor(agent, state, trigger = 'chat-switch') {
    const current = currentPreset(agent)
    if (current !== 'chat') {
      state.presetBeforeChat = undefined
      return state.preset ?? null
    }
    const target = typeof state.presetBeforeChat === 'string' && state.presetBeforeChat !== 'chat' ? state.presetBeforeChat : 'standard'
    await applyPreset(agent, state, { id: target, why: 'leave-chat' }, allGroupsVerdict(), true, trigger)
    state.presetBeforeChat = undefined
    return state.preset
  }

  /** Bounded LRU of judge results keyed by scope + normalized text + model. */
  const hintCache = new Map()
  let hintCacheEpoch = 0
  const HINT_PROMPT_VERSION = 'smart-budget-hint-v4'

  /**
   * Drop every cached hint suggestion. Cached suggestions are only valid for
   * the same session, preset, visible groups, cache policy and judge config;
   * switching preset / auto switch explicitly invalidates them as well.
   */
  function clearHintCache() {
    hintCache.clear()
    hintCacheEpoch += 1
  }

  /**
   * The previous user message as the hint prompt shows it. Keep the scope key
   * in sync with the prompt: the same current text with a different previous
   * message is a different judge question and must not reuse its verdict.
   */
  function hintPreviousText(state, text) {
    // Use the last request a human actually sent, not lastEffortText: the hint
    // applies an effort before sending and stores the draft there, so reusing
    // lastEffortText would make a repeated hint lose its previous-message
    // context (and miss its own cache entry).
    return typeof state.currentTurnText === 'string' && state.currentTurnText !== text
      ? state.currentTurnText.replace(/\s+/g, ' ').slice(0, 300)
      : ''
  }

  /**
   * Scope of one hint verdict. Nothing that changes what the judge would be
   * asked (or what applying its answer means) may be shared across scopes.
   */
  function hintScopeFor(agent, state, sessionId, model, text = '') {
    const visible = state.visible instanceof Set
      ? [...state.visible]
      : (Array.isArray(state.visible) ? state.visible : [])
    const jp = config.judgePricing
    const locked = config.cachePolicy === 'safe' && state.cacheLocked === true
    return [
      HINT_PROMPT_VERSION,
      `session:${sessionId}`,
      `preset:${currentPreset(agent) ?? ''}`,
      `mode:${state.mode ?? ''}`,
      `policy:${config.cachePolicy}`,
      `locked:${locked ? 1 : 0}`,
      `auto:${autoReasoning ? 1 : 0}`,
      `chat:${chatBranch ? 1 : 0}`,
      `autoPreset:${config.autoPreset !== false ? 1 : 0}`,
      `judgeMode:${config.reasoning.judge}`,
      `forced:${state.forcedEffort ?? ''}`,
      `groups:${[...visible].sort().join(',')}`,
      `model:${config.reasoning.judgeModel || model}`,
      `effort:${config.reasoning.defaultEffort}:${config.reasoning.minEffort}`,
      `price:${jp.currency}:${jp.cacheHitPerM}:${jp.cacheMissPerM}:${jp.cacheWritePerM}:${jp.outputPerM}`,
      `previous:${JSON.stringify(hintPreviousText(state, text))}`,
    ].join('\u0001')
  }

  async function presetFromHint(sessionId, text) {
    if (!autoReasoning && !chatBranch) return { skipped: 'auto-off' }
    const agents = ctx.get?.('agents') ?? null
    const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
    if (agent === undefined || agent === null) return { skipped: 'no-agent' }
    const state = stateOf(agent)
    if (thunderMenuActive(state)) {
      return { skipped: 'thunder-menu', reason: 'thunder-menu' }
    }
    if (state.mode === 'off') {
      recordJudgeSkip(state, 'hint', 'mode-off')
      return { skipped: 'mode-off', reason: 'mode-off' }
    }
    if (config.reasoning.judge === 'off') {
      recordJudgeSkip(state, 'hint', 'judge-off')
      return { skipped: 'judge-off', reason: 'judge-off' }
    }
    const normalized = normalizeJudgeText(text)
    if (normalized === '') return { skipped: 'empty-text' }
    if (chatBranch) {
      // 聊天模式 is a separate branch: no small-model judge and no effort/tool
      // decisions — just make sure this session runs the chat preset.
      if (config.cachePolicy === 'safe' && isTurnOpen(agent)) {
        state.pendingManual = Array.isArray(state.pendingManual) ? state.pendingManual : []
        state.pendingManual.push({ type: 'preset', action: 'enter-chat', trigger: 'chat-switch', at: Date.now() })
        recordSwitch(state, { kind: 'preset', trigger: 'chat-switch', applied: false, deferred: true, reason: 'turn-running', to: 'chat' })
        hintDecisions.set(sessionId, {
          at: Date.now(), text: normalized.slice(0, 200), mode: 'chat', effort: null, groups: null,
          reasoning: '', reasoningChars: 0, branch: 'chat', deferred: true, appliedMode: false, appliedGroups: false,
        })
        state.hintDecision = undefined
        state.presetTried = true
        return { preset: state.preset ?? null, chatBranch: true, deferred: true }
      }
      const preset = await enterChatBranchFor(agent, state, 'chat-switch')
      hintDecisions.set(sessionId, {
        at: Date.now(),
        text: normalized.slice(0, 200),
        mode: 'chat',
        effort: null,
        groups: null,
        reasoning: '',
        reasoningChars: 0,
        branch: 'chat',
        appliedMode: true,
        appliedGroups: false,
      })
      state.hintDecision = undefined
      state.presetTried = true
      return { preset, chatBranch: true }
    }
    // Safe-locked sessions freeze preset and tool groups, so a hint verdict
    // could only burn a judge call for decisions that are no longer applied.
    // Default: skip the hint judge entirely; local effort rules take over.
    // (lockedJudge:'auto' opts into the effort-only path in askJudge.)
    if (config.cachePolicy === 'safe' && state.cacheLocked === true && config.reasoning.lockedJudge !== 'auto') {
      recordJudgeSkip(state, 'hint', 'safe-locked')
      return { skipped: 'safe-locked', reason: 'safe-locked' }
    }
    const seq = ++hintSeq
    hintSeqBySession.set(sessionId, seq)
    // The per-turn budget belongs to the upcoming turn until the inbox hook
    // advances turnSeq; drafts for the same message share it.
    const budgetTurn = state.turnSeq + 1
    if (state.judgeBudgetTurn !== budgetTurn) {
      state.judgeBudgetTurn = budgetTurn
      state.judgeCallsThisTurn = 0
      state.judgeInFlight = undefined
    }
    let model
    try {
      const selection = selectionOf(agent)
      if (selection !== undefined) model = config.reasoning.judgeModel || await smallJudgeModel(selection.provider, state)
    } catch { model = undefined }
    let decision
    let cached = false
    const scope = model === undefined ? undefined : hintScopeFor(agent, state, sessionId, model, normalized)
    const cacheKey = scope === undefined ? undefined : judgeCacheKey(normalized, model, scope)
    const epochAtLookup = hintCacheEpoch
    if (cacheKey !== undefined && normalized === state.lastHintText && state.lastHintKey === cacheKey && state.lastHintEpoch === epochAtLookup && state.lastHintDecision !== undefined) {
      decision = { ...state.lastHintDecision }
      cached = true
    } else if (cacheKey !== undefined && hintCache.has(cacheKey)) {
      const hit = hintCache.get(cacheKey)
      hintCache.delete(cacheKey)
      hintCache.set(cacheKey, hit)
      decision = { ...hit }
      cached = true
    } else if (model !== undefined) {
      // Every real call passes the single gate: safe lock, explicit opt-in,
      // per-turn/session budget, cooldown, cost cap and the savings breaker.
      // A superseded in-flight call keeps its slot (it was really paid for).
      const gate = judgeGate(state, 'hint')
      if (!gate.allowed) return gate.result
      const token = ++state.judgeCallSeq
      state.judgeInFlight = token
      const reservation = { id: undefined, denied: undefined }
      try {
        decision = await judgeHint(agent, normalized, state, { model, inFlightToken: token, reservation })
      } catch (error) {
        // No caller above this function owns the in-flight marker or the
        // reservation, so both are released here, whatever judgeHint threw
        // (for example from a projection/service getter or recordJudge).
        const message = `hint judge failed: ${String(error?.message ?? error)}`.slice(0, 140)
        state.presetJudgeError = message
        warn(message)
        decision = undefined
      } finally {
        if (reservation.id !== undefined) settleJudgeReservation(state, reservation.id)
        if (state.judgeInFlight === token) state.judgeInFlight = undefined
      }
      if (reservation.denied !== undefined) return reservation.denied.result
    } else {
      recordJudgeSkip(state, 'hint', 'no-model')
    }
    // The user kept typing while the model answered: this verdict is for an
    // older draft. A newer hint is on its way and decides instead.
    if (hintSeqBySession.get(sessionId) !== seq) return { skipped: 'stale' }
    // The preset / auto switch changed while the judge was answering; this
    // answer belongs to the old scope and must not be applied or cached.
    if (hintCacheEpoch !== epochAtLookup) return { skipped: 'stale' }
    // State that feeds the prompt or the apply path can change while the
    // judge is in flight without bumping the epoch (for example the previous
    // message is committed, or the safe cache lock engages). Re-check the
    // complete scope before applying or caching the verdict.
    if (model !== undefined && hintScopeFor(agent, state, sessionId, model, normalized) !== scope) {
      return { skipped: 'stale' }
    }
    if (cached) {
      state.judgeCacheHits += 1
      const entry = {
        at: Date.now(),
        kind: 'hint',
        model: model ?? '',
        textHash: hashText(normalized),
        textChars: normalized.length,
        inputTokens: 0,
        missInputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalInputTokens: 0,
        totalTokens: 0,
        cost: 0,
        currency: config.judgePricing.currency,
        durationMs: 0,
        cached: true,
        ok: true,
        usageSource: 'cache',
        parseOk: true,
      }
      state.judgeLog.push(entry)
      state.hintLog.push(entry)
      while (state.judgeLog.length > config.reasoning.judgeLogLimit) state.judgeLog.shift()
      while (state.hintLog.length > config.reasoning.judgeLogLimit) state.hintLog.shift()
    }
    if (decision === undefined) {
      hintDecisions.set(sessionId, {
        at: Date.now(),
        text: normalized.slice(0, 200),
        error: state.presetJudgeError ?? 'no decision',
        reasoning: String(state.lastHintReasoning ?? '').slice(0, 1800),
        reasoningChars: String(state.lastHintReasoning ?? '').length,
      })
      return { skipped: 'no-model', error: state.presetJudgeError }
    }
    if (!cached) {
      state.lastHintText = normalized
      state.lastHintKey = cacheKey
      state.lastHintEpoch = hintCacheEpoch
      state.lastHintDecision = { ...decision }
      if (cacheKey !== undefined && config.reasoning.judgeCacheSize > 0) {
        hintCache.set(cacheKey, { ...decision })
        while (hintCache.size > config.reasoning.judgeCacheSize) {
          const oldest = hintCache.keys().next().value
          hintCache.delete(oldest)
        }
      }
    }
    const locked = config.cachePolicy === 'safe' && state.cacheLocked === true
    // Safe/locked: the verdict is still recorded and effort may still change,
    // but preset (mode) and tool groups are NEVER applied after the lock.
    const canAuto = state.mode === 'auto' && !locked
    const applyMode = canAuto && config.autoPreset !== false && decision.mode !== undefined
    const applyGroups = canAuto && decision.groups !== undefined
    state.hintDecision = {
      text: normalized,
      mode: decision.mode,
      effort: decision.effort,
      groups: decision.groups,
      appliedMode: applyMode,
      appliedGroups: applyGroups,
      cached,
    }
    const verdict = decision.groups !== undefined ? verdictFromGroups(decision.groups) : classify(normalized, config, keywords)
    // 1) reasoning effort — the model's pick lands before the step's header.
    //    Effort does not change the tool schema prefix, so it stays live.
    let effortApplied = false
    if (decision.effort !== undefined && state.forcedEffort === undefined) {
      try { await warmEfforts(agent) } catch { /* fail open */ }
      effortApplied = writeEffort(agent, decision.effort, 'judge')
      if (effortApplied) state.lastEffortText = normalized
    }
    // 2) conversation mode.
    let presetResult = state.preset
    if (applyMode) {
      const choice = { id: decision.mode, why: 'model' }
      const current = currentPreset(agent)
      if (current === choice.id) {
        state.preset = { id: choice.id, why: choice.why, applied: true, kept: true }
      } else {
        // Before the first turn select() is the sanctioned path; a started
        // session is locked there, so the hint then tries the idle rebind.
        await applyPreset(agent, state, choice, verdict, true, 'hint')
      }
      state.presetTried = true
      presetResult = state.preset
    }
    // 3) tools — apply the group plan now, before the turn starts. observe()
    //    sees the same hint verdict later. In safe mode this only runs before
    //    the lock (first real turn); afterwards the plan is frozen.
    if (applyGroups) {
      state.topicGroups = new Set(verdict.matched)
      state.classified = true
      setPlan(agent, verdict.tier, verdict.keep, { trigger: 'first-turn-hint' })
    }
    hintDecisions.set(sessionId, {
      at: Date.now(),
      text: normalized.slice(0, 200),
      mode: decision.mode ?? null,
      effort: decision.effort ?? null,
      groups: decision.groups ?? null,
      appliedMode: applyMode,
      appliedGroups: applyGroups,
      effortApplied,
      cached,
      locked,
      reasoning: String(decision.reasoning ?? '').slice(0, 1800),
      reasoningChars: decision.reasoningChars ?? 0,
    })
    return {
      preset: presetResult,
      effort: decision.effort,
      effortApplied,
      groups: decision.groups,
      ...(cached ? { cached: true } : {}),
      applied: { mode: applyMode, groups: applyGroups },
    }
  }

  /** Apply deferred explicit switches at the start of the next human turn. */
  async function applyPendingManual(agent, state) {
    if (!Array.isArray(state.pendingManual) || state.pendingManual.length === 0) return
    const queue = state.pendingManual
    state.pendingManual = undefined
    const requeue = []
    for (const item of queue) {
      try {
        if (item.type === 'gate') {
          executeGateEntry(agent, item.args ?? {}, { trigger: 'gate-tool', deferred: true })
        } else if (item.type === 'command') {
          runCommand(agent, state, String(item.raw ?? ''), { trigger: 'command', deferred: true })
        } else if (item.type === 'preset') {
          if (item.action === 'enter-chat') await enterChatBranchFor(agent, state, 'chat-switch')
          else if (item.action === 'leave-chat') await leaveChatBranchFor(agent, state, 'chat-switch')
          if (state.preset?.error === 'turn-running') requeue.push(item)
        }
      } catch (error) {
        warn(`deferred switch failed: ${String(error)}`)
      }
    }
    if (requeue.length > 0) {
      state.pendingManual = [...requeue, ...(state.pendingManual ?? [])]
    }
  }

  /**
   * Observe one batch of incoming messages for an agent.
   *
   * cachePolicy 'safe' (default): the first real human turn may settle the
   * plan once (hint verdict, else the keyword fallback); then `cacheLocked`
   * freezes preset/tool-group changes for the rest of the session. Later
   * turns only adjust reasoning effort. cachePolicy 'dynamic' keeps the legacy
   * per-turn topic switching path.
   */
  async function observe(agent, messages, options = {}) {
    if (agent === null || typeof agent !== 'object') return
    const state = stateOf(agent)
    if (Array.isArray(messages)) state.lastObservedMessages = messages
    let text = humanText(messages)
    // A delegated prompt arrives wrapped ("Agent lead sent a message: …") with
    // injected context appended to the same paragraph, so it cannot be trusted
    // as task text. A resumed session can start its turn without an inbox
    // event; fall back to the committed log once per agent.
    if (text.trim() === '') {
      if (state.historyTried === true) return
      state.historyTried = true
      text = historicalText(agent)
      if (text.trim() === '') return
    }
    const normalizedText = text.trim()
    // A new human request starts a new turn: identical-call accounting and the
    // per-turn judge budget restart. The inbox hook always marks a new turn;
    // the pre-step hook only when the text differs from the current turn.
    const isNewTurn = (options.inbox === true && normalizedText !== '')
      || state.currentTurnText === undefined
      || state.currentTurnText !== normalizedText
    if (isNewTurn) {
      state.turnSeq += 1
      state.currentTurnText = normalizedText
      state.repeats = new Map()
      if (state.judgeBudgetTurn !== state.turnSeq) {
        state.judgeBudgetTurn = state.turnSeq
        state.judgeCallsThisTurn = 0
        state.judgeInFlight = undefined
      }
      if (thunderRuntime.enabled === true && state.thunder !== undefined) {
        // Settle the previous task's last provider response before beginning
        // the next task, but never yield the inbox hook: DSH 0.4 captures the
        // tool table immediately after this listener returns. The continuation
        // corrects any already-linked Thunder action on the following step.
        const turnAtStart = state.turnSeq
        void syncThunderEvents(agent, state).then(() => {
          if (state.turnSeq !== turnAtStart) return
          try {
            thunderRuntime.beginTask(state.thunder, { text: normalizedText, now: Date.now() })
          } catch (error) {
            warn(`thunder beginTask failed: ${String(error)}`)
          }
        }).catch((error) => {
          warn(`thunder beginTask failed: ${String(error)}`)
        })
      }
    }
    // Explicit switches made while the previous turn was running land here,
    // before this turn's tool table is captured.
    // Keep the default inbox path synchronous. The host emits this event
    // before capturing the step's tool table; awaiting even an already-settled
    // promise here yields to the microtask queue and loses that step.
    if (config.cachePolicy === 'safe'
      && Array.isArray(state.pendingManual) && state.pendingManual.length > 0) {
      await applyPendingManual(agent, state)
    }
    if (chatBranch) {
      state.hintDecision = undefined
      state.presetTried = true
      return
    }
    const locked = config.cachePolicy === 'safe' && state.cacheLocked === true
    const hd = state.hintDecision
    const hintMatches = hd !== undefined && typeof hd.text === 'string' && hd.text === normalizedText
    // After the lock the tool plan is frozen: no hint groups, no classify().
    // A neutral verdict is still needed for the effort tool-floor rule.
    const verdict = locked
      ? {
        tier: state.tier ?? 'minimal',
        matched: [],
        keep: new Set(state.visible ?? []),
        reason: 'cache-locked',
      }
      : (hintMatches && Array.isArray(hd.groups)
        ? verdictFromGroups(hd.groups)
        : classify(text, config, keywords))
    if (state.lastEffortText !== normalizedText) {
      state.lastEffortText = normalizedText
      const rule = ruleEffort(text, config.reasoning.defaultEffort)
      const tier = state.forcedEffort !== undefined
        ? state.forcedEffort
        : effortWithToolFloor(rule.effort, verdict, config)
      writeEffort(agent, tier, state.forcedEffort === undefined ? 'rule' : 'forced')
      if (state.forcedEffort === undefined
        && autoReasoning
        // Short messages are decided by the rules alone: asking a model about
        // "你好呀" once produced `high`, which is worse than no second opinion.
        && text.length >= 30
        && config.reasoning.judge === 'auto' && !rule.confident) {
        // In safe mode the first real turn locks the plan at the end of this
        // observe call. With lockedJudge='rules' an effort judge dispatched
        // here would be rejected by the post-await policy snapshot, so do not
        // even start the paid call. lockedJudge='auto' explicitly opts in.
        if (config.cachePolicy !== 'safe' || config.reasoning.lockedJudge === 'auto') {
          void refineWithJudge(agent, text)
        }
      }
    }
    // Mode (agent preset) is decided by the model from the typing hint, before
    // send — this hook runs too close to turn/start to rebind the agent. If no
    // hint ever arrived (message submitted without a draft pause) the session
    // simply keeps its current mode.
    if (state.presetTried !== true) state.presetTried = true
    if (state.mode !== 'auto') return
    if (config.cachePolicy === 'safe') {
      if (locked) return
      // First real human turn: one decision, from the hint verdict when it
      // exists, otherwise from the keyword fallback. No payback gate applies
      // here because no provider prefix cache exists before the first request
      // (the numeric minSavingsTokens floor, if set, still applies in setPlan).
      state.reason = verdict.reason
      state.topicGroups = new Set(verdict.matched)
      state.classified = true
      setPlan(agent, verdict.tier, verdict.keep, {
        trigger: hintMatches ? 'first-turn-hint' : 'first-turn-rule',
      })
      state.cacheLocked = true
      state.cacheLockedAt = Date.now()
      state.cacheLockReason = 'first-real-turn'
      return
    }
    state.reason = verdict.reason
    // Track the topic groups of the previous message before overwriting them.
    const previousTopics = state.topicGroups ?? new Set()
    state.topicGroups = new Set(verdict.matched)
    if (!state.classified) {
      state.classified = true
      setPlan(agent, verdict.tier, verdict.keep, { trigger: 'hint' })
    } else {
      // Legacy dynamic policy: monotone growth, except a genuine topic switch
      // (no overlapping topic group) may narrow the plan again.
      const switched = verdict.keep.size > 0
        && previousTopics.size > 0
        && [...verdict.matched].every((group) => !previousTopics.has(group))
      if (switched) {
        setPlan(agent, verdict.tier, verdict.keep, { trigger: 'hint' })
      } else {
        setPlan(agent, verdict.tier, verdict.keep, { trigger: 'hint', monotone: true })
      }
    }
  }

  /* ---------------------------------------------------------------- *
   * the always-visible escape hatch
   * ---------------------------------------------------------------- */

  const gateDescription = [
    'To save context tokens this session hides the tool groups its current task does not need.',
    'Call this tool when the task needs a capability that is not in the tool list.',
    'Pass `groups` to add specific group names; a wider `tier` reveals that tier\'s groups.',
    'A narrower `tier` may hide groups again, but an automatic switch must pay for itself, so it may be refused and the current tool set kept.',
    'In cachePolicy safe the change applies on the next step, or at the start of the next turn when requested while a turn is running.',
    'Call with no arguments to read the current budget and what is hidden.',
  ].join(' ')

  /**
   * Envelope shared by the optional thunder_router tool. It carries legacy
   * gate-shaped fields plus an additive thunder section for the renderer.
   */
  function thunderEnvelope(agent, state, action, body = {}, note = '') {
    const keep = state?.visible ?? new Set(config.tiers[config.initialTier] ?? [])
    const summary = reportFor(agent, keep)
    const active = thunderMenuActive(state)
    return {
      tier: labelFor(keep, config),
      visible: active ? thunderVisibleNames(state) : [...keep],
      hidden: Object.keys(summary.groups ?? {}),
      revealed: [],
      savedTokens: summary.tokens,
      note,
      thunder: {
        action,
        enabled: thunderRuntime.enabled === true,
        ...body,
      },
    }
  }

  /** Register the optional router only while Thunder is on (public API). */
  function registerThunderTool() {
    if (thunderToolDispose !== undefined) return true
    const service = toolsService()
    if (typeof service?.register !== 'function') {
      warn('Thunder router unavailable: tools.register is missing; capability menu falls back to groups')
      return false
    }
    try {
      const dispose = service.register({
        name: THUNDER_TOOL,
        description: 'Thunder task router. action="menu" lists a thin tool directory (name, group, one-line use, schema tokens; no full schemas), "search" queries the local registry, "load"/"drop" manage exact tool names, "handoff" prepares a bounded advisory capsule, "status" is read-only. Requires Thunder on; never changes model, history or compaction.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['menu', 'search', 'load', 'drop', 'handoff', 'status'], description: 'Thunder action.' },
            query: { type: 'string', description: 'Local keywords for search.' },
            tools: { type: 'array', items: { type: 'string' }, description: 'Exact tool names.' },
            tool: { type: 'string', description: 'One exact tool name.' },
            group: { type: 'string', description: 'Optional group filter for menu.' },
            offset: { type: 'integer', description: 'Menu page offset.' },
            limit: { type: 'integer', description: 'Result cap.' },
            goal: { type: 'string', description: 'Advisory capsule: confirmed goal.' },
            constraints: { type: 'array', items: { type: 'string' } },
            facts: { type: 'array', items: { type: 'string' } },
            files: { type: 'array', items: { type: 'string' } },
            tests: { type: 'array', items: { type: 'string' } },
            pending: { type: 'array', items: { type: 'string' } },
          },
        },
        output: {
          schema: { type: 'object', additionalProperties: true },
          render(_args, value) {
            const t = value?.thunder !== null && typeof value?.thunder === 'object' ? value.thunder : {}
            const lines = [
              `Thunder ${t.action ?? 'status'}: enabled=${t.enabled === true} applied=${t.applied === true}`
              + `${t.reason === undefined ? '' : ` reason=${t.reason}`}`
              + `${t.live === false ? ' live=false (advisor/simulated)' : ''}.`,
            ]
            if (Array.isArray(t.entries)) {
              for (const entry of t.entries) {
                lines.push(`${entry.name} [${entry.group}] ~${entry.tokens}t ${entry.about ?? ''}${entry.loaded === true ? ' (loaded)' : ''}`)
              }
              lines.push(`Page ${t.entries.length}/${t.total ?? t.entries.length}${t.nextOffset === null || t.nextOffset === undefined ? '' : `; nextOffset=${t.nextOffset}`}${t.truncated === true ? '; truncated' : ''}.`)
            }
            if (Array.isArray(t.matches)) {
              if (t.matches.length === 0) lines.push('No local tool matched.')
              for (const match of t.matches) lines.push(`${match.name} [${match.group}] ~${match.tokens}t ${match.about ?? ''}`)
            }
            if (Array.isArray(t.loaded)) lines.push(`Loaded tools: ${t.loaded.length === 0 ? '(none)' : t.loaded.join(', ')}.`)
            if (Array.isArray(t.accepted) && t.accepted.length > 0) lines.push(`Changed: ${t.accepted.join(', ')}.`)
            if (Array.isArray(t.skipped) && t.skipped.length > 0) {
              lines.push(`Skipped: ${t.skipped.map((item) => `${item.name} (${item.reason})`).join(', ')}.`)
            }
            if (Array.isArray(t.unknown) && t.unknown.length > 0) {
              for (const item of t.unknown) {
                lines.push(`Unknown ${item.name}; nearest: ${Array.isArray(item.candidates) && item.candidates.length > 0 ? item.candidates.join(', ') : '(none)'}.`)
              }
            }
            if (t.schemaTokens !== undefined) {
              lines.push(`Hidden schema: ${t.schemaTokens.beforeHidden} -> ${t.schemaTokens.afterHidden} tokens (${t.schemaTokens.hiddenSaved >= 0 ? 'saved' : 'added'} ~${Math.abs(t.schemaTokens.hiddenSaved)}).`)
            }
            if (t.capsule !== undefined) lines.push(t.capsule.text)
            if (typeof t.note === 'string' && t.note !== '') lines.push(t.note)
            if (typeof value?.note === 'string' && value.note !== '') lines.push(value.note)
            return [{ type: 'text', text: lines.join('\n') }]
          },
        },
        execute(args, exec) {
          const agent = exec?.agent
          const state = agent === undefined || agent === null ? undefined : states.get(agent)
          if (thunderToolRegistered !== true) {
            return {
              tier: labelFor(state?.visible ?? new Set(), config),
              visible: [], hidden: [], revealed: [], savedTokens: 0,
              note: 'The Thunder router has been disposed and cannot act.',
              thunder: { action: args?.action, enabled: false, applied: false, reason: 'thunder-disabled' },
            }
          }
          return executeThunderEntry(agent, state, args ?? {}, args?.action)
        },
      })
      if (typeof dispose !== 'function') {
        warn('Thunder router unavailable: tools.register returned no disposer')
        return false
      }
      thunderToolDispose = dispose
      thunderToolRegistered = true
      catalogVersion += 1
      return true
    } catch (error) {
      thunderToolDispose = undefined
      warn(`Thunder router registration failed: ${String(error)}`)
      return false
    }
  }

  function unregisterThunderTool() {
    const dispose = thunderToolDispose
    thunderToolDispose = undefined
    thunderToolRegistered = false
    if (typeof dispose === 'function') catalogVersion += 1
    if (typeof dispose !== 'function') return
    try { dispose() } catch (error) { warn(`Thunder router disposal failed: ${String(error)}`) }
  }

  function executeThunderEntry(agent, state, args, action) {
    if (state === undefined) {
      return {
        tier: config.initialTier, visible: [], hidden: [], revealed: [], savedTokens: 0,
        note: 'Thunder requires a live session.',
        thunder: { action, enabled: thunderRuntime.enabled === true, applied: false, error: 'no-session' },
      }
    }
    const th = state.thunder
    const normalizedAction = action === 'catalog' ? 'menu' : action
    if (normalizedAction === 'status') {
      return thunderEnvelope(agent, state, 'status', {
        applied: false,
        note: 'Read-only snapshot; see session.thunder.',
      }, `Thunder ${thunderRuntime.enabled ? 'ON' : 'OFF'} · stopped=${th.stopped === true} paused=${th.paused === true} · use /smartbudget thunder on|off|status.`)
    }
    if (thunderRuntime.enabled !== true) {
      return thunderEnvelope(agent, state, normalizedAction, {
        applied: false, reason: 'thunder-disabled',
      }, 'Thunder is OFF (safe default). Use /smartbudget thunder on to opt in; no tool or ledger change was made.')
    }
    if (normalizedAction === 'handoff') {
      if (!thunderRuntime.engineEnabled('lanes')) {
        return thunderEnvelope(agent, state, 'handoff', {
          applied: false, reason: 'lanes-engine-off',
        }, 'Lanes engine is off. No handoff was recorded.')
      }
      if (th.cacheRegression?.locked === true) {
        thunderRecord(state, {
          phase: 'preflight',
          action: 'lane.park',
          choice: 'cacheRegression',
          reasonCodes: ['cacheRegression', 'auto-prefix-change-locked'],
          applied: false,
        })
        return thunderEnvelope(agent, state, 'handoff', {
          applied: false, reason: 'cacheRegression', live: false, mode: 'advisor',
        }, 'Cache regression was observed after a schema change. Automatic lane suggestions and prefix changes are locked for this task; no handoff was created.')
      }
      const capsule = buildHandoffCapsule({
        goal: args?.goal ?? args?.text,
        constraints: args?.constraints,
        facts: args?.facts,
        files: args?.files,
        tests: args?.tests,
        pending: args?.pending,
      }, config.thunder.lanes.maxCapsuleChars)
      th.lanes.capsule = {
        ...capsule,
        at: Date.now(),
        // This is a local artefact for a user-initiated handoff. No host
        // session was branched, parked or switched by this plugin.
        live: false,
        applied: false,
      }
      th.lanes.suggested = {
        id: 'manual-handoff',
        why: 'local-capsule-ready',
        at: Date.now(),
        applied: false,
        live: false,
        capsuleChars: capsule.chars,
        note: '仅 advisor：宿主无公开分支/停放 API，未实际切换车道。',
      }
      const tokens = Math.ceil(capsule.chars / 3.5)
      thunderRecord(state, {
        phase: 'preflight',
        action: 'lane.create',
        choice: 'advisor-handoff-capsule',
        reasonCodes: ['advisor-only', 'no-public-branch-api', 'local-deterministic-capsule'],
        estimates: {
          handoffCostCny: tokens * Math.max(0, Number(config.pricing.cacheMissPerM) || 0) / 1e6,
          avoidedSpendEstimateCny: 0,
        },
        source: 'local-deterministic',
        applied: false,
        outcome: 'unknown',
        detail: { capsuleChars: capsule.chars, maxChars: capsule.maxChars, modelUsed: false, live: false },
      })
      return thunderEnvelope(agent, state, 'handoff', {
        applied: false,
        live: false,
        mode: 'advisor',
        reason: 'no-public-branch-api',
        capsule,
      }, 'Prepared a bounded local handoff capsule. It is advisory only: no live lane was created or switched.')
    }
    if (!thunderRuntime.engineEnabled('menu') || thunderMenuActive(state) !== true) {
      return thunderEnvelope(agent, state, normalizedAction, {
        applied: false,
        reason: state.mode === 'off' ? 'mode-off' : (!thunderRuntime.engineEnabled('menu') ? 'menu-engine-off' : (th.menu.reason ?? 'menu-inactive')),
        strategy: th.menu.strategy,
      }, 'Capability menu is inactive for this session; legacy group tools remain in use.')
    }
    const tools = thunderMenuTools()
    if (normalizedAction === 'menu' || normalizedAction === 'search') {
      const limit = Math.max(1, Math.min(config.thunder.menu.searchLimit,
        Number.isFinite(args?.limit) ? Math.floor(args.limit) : config.thunder.menu.searchLimit))
      if (normalizedAction === 'search') {
        const query = typeof args?.query === 'string' ? args.query : ''
        if (query.trim() === '') {
          return thunderEnvelope(agent, state, 'search', {
            applied: false, reason: 'missing-query', matches: [],
          }, 'Provide a non-empty query to search the local tool registry.')
        }
        const found = searchToolDirectory(tools, query, { limit })
        th.menu.lastAction = 'search'
        thunderRecord(state, {
          phase: 'execute',
          action: 'menu.search',
          choice: 'local-registry-search',
          reasonCodes: ['local-registry-only', 'no-llm-call'],
          estimates: {},
          source: 'local-registry',
          applied: false,
          outcome: 'unknown',
          detail: { queryChars: query.length, matchCount: found.matches.length, names: found.matches.map((m) => m.name) },
        })
        return thunderEnvelope(agent, state, 'search', {
          applied: false,
          queryChars: query.length,
          matches: found.matches,
          limit,
          note: 'Local registry search only; no schema was echoed and no model was called.',
        }, `Found ${found.matches.length} candidate tool(s). Load exact names with action="load".`)
      }
      const offset = Math.max(0, Number.isFinite(args?.offset) ? Math.floor(args.offset) : 0)
      const page = buildToolMenuDirectory(tools, {
        limit,
        offset,
        maxChars: config.thunder.menu.catalogMaxChars,
        group: typeof args?.group === 'string' ? args.group : undefined,
      })
      th.menu.lastAction = 'catalog'
      thunderRecord(state, {
        phase: 'execute',
        action: 'menu.catalog',
        choice: 'local-registry-directory',
        reasonCodes: ['one-line-directory', 'local-registry-only'],
        estimates: {},
        source: 'local-registry',
        applied: false,
        outcome: 'unknown',
        detail: { offset: page.offset, returned: page.entries.length, total: page.total, nextOffset: page.nextOffset, truncated: page.truncated },
      })
      return thunderEnvelope(agent, state, 'menu', {
        applied: false,
        ...page,
        note: 'One-line directory only (no JSON schemas). Use offset/nextOffset or group to page; use action="search" or action="load".',
      }, `Directory page: ${page.entries.length}/${page.total} tool(s), ~${page.chars} chars.`)
    }
    if (normalizedAction === 'load' || normalizedAction === 'drop') {
      const requested = (Array.isArray(args?.tools) ? args.tools : [args?.tool]).filter((name) => typeof name === 'string' && name.trim() !== '')
        .map((name) => name.trim())
      const unique = [...new Set(requested)]
      if (unique.length === 0) {
        return thunderEnvelope(agent, state, normalizedAction, {
          applied: false, reason: 'missing-tool-name', loaded: [...thunderLoadedSet(state)],
        }, 'Provide tools: ["exact_name", ...].')
      }
      if (th.cacheRegression?.locked === true) {
        thunderRecord(state, {
          phase: 'preflight',
          action: normalizedAction === 'load' ? 'menu.load' : 'menu.drop',
          choice: 'cacheRegression',
          reasonCodes: ['cacheRegression', 'auto-prefix-change-locked'],
          applied: false,
        })
        return thunderEnvelope(agent, state, normalizedAction, {
          applied: false,
          reason: 'cacheRegression',
          loaded: [...thunderLoadedSet(state)],
          note: 'Cache regression guard locked automatic tool-menu changes for this task; the current prefix is preserved and no schema was changed.',
        }, 'Cache regression guard is latched. No tool was loaded or dropped.')
      }
      const byName = new Map(tools.map((tool) => [tool.name, tool]))
      const alwaysVisible = unique.filter((name) => name === GATE_TOOL || name === THUNDER_TOOL || byName.get(name)?.alwaysVisible === true)
      const beforeTokens = [...menuHiddenFor(state).values()].reduce((sum, n) => sum + n, 0)
      const loadedBefore = [...thunderLoadedSet(state)]
      let accepted = []
      let unknown = []
      let skipped = []
      if (normalizedAction === 'load') {
        const maxPerCall = Math.max(1, config.thunder.menu.maxLoadPerCall)
        const capacity = Math.max(0, menuLimit() - loadedBefore.length)
        const known = []
        for (const name of unique) {
          if (alwaysVisible.includes(name)) continue
          const tool = byName.get(name)
          if (tool === undefined) {
            unknown.push({ name, candidates: nearestToolNames(tools, name, 3).filter((candidate) => !alwaysVisible.includes(candidate)) })
          } else if (loadedBefore.includes(name)) {
            skipped.push({ name, reason: 'already-loaded' })
          } else known.push(name)
        }
        accepted = known.slice(0, Math.min(maxPerCall, capacity))
        for (const name of known.slice(accepted.length)) {
          skipped.push({ name, reason: accepted.length >= maxPerCall ? 'per-call-limit' : 'max-loaded-tools' })
        }
        if (accepted.length > 0) {
          th.menu.loaded = [...loadedBefore, ...accepted]
          th.menu.loadCalls += accepted.length
          th.menu.loadedTotal += accepted.length
          th.menu.lastAction = 'load'
          thunderRuntime.noteMenuChange(th, { trigger: 'menu.load', now: Date.now() })
          try { reindex(agent) } catch (error) { warn(`thunder load reindex failed: ${String(error)}`) }
        }
      } else {
        const loadedSet = new Set(loadedBefore)
        for (const name of unique) {
          if (!loadedSet.has(name)) {
            if (byName.get(name) === undefined && name !== GATE_TOOL && name !== THUNDER_TOOL) {
              unknown.push({ name, candidates: nearestToolNames(tools, name, 3) })
            } else {
              skipped.push({ name, reason: alwaysVisible.includes(name) ? 'always-visible' : 'not-loaded' })
            }
          } else {
            accepted.push(name)
            loadedSet.delete(name)
          }
        }
        if (accepted.length > 0) {
          th.menu.loaded = [...loadedSet]
          th.menu.dropCalls += accepted.length
          th.menu.droppedTotal += accepted.length
          th.menu.lastAction = 'drop'
          thunderRuntime.noteMenuChange(th, { trigger: 'menu.drop', now: Date.now() })
          try { reindex(agent) } catch (error) { warn(`thunder drop reindex failed: ${String(error)}`) }
        }
      }
      const afterTokens = [...menuHiddenFor(state).values()].reduce((sum, n) => sum + n, 0)
      const schemaDelta = beforeTokens - afterTokens
      const estimate = thunderEstimate(state)
      const applied = accepted.length > 0
      thunderRecord(state, {
        phase: 'preflight',
        action: normalizedAction === 'load' ? 'menu.load' : 'menu.drop',
        choice: normalizedAction === 'load' ? 'exact-tool-names' : 'unload-exact-tools',
        reasonCodes: [
          normalizedAction === 'load' ? 'single-tool-load' : 'unload-unused-tool',
          ...(schemaDelta > 0 ? ['schema-shrunk'] : schemaDelta < 0 ? ['schema-expanded'] : []),
          ...(unknown.length > 0 ? ['unknown-tool'] : []),
          ...(!applied ? ['no-change'] : []),
        ],
        estimates: {
          savedSchemaTokens: schemaDelta,
          // A visible-schema change is a prefix change: charge one estimated
          // cache rewrite in the ledger, never silently as a free win.
          extraStepEstimateCny: applied ? estimate.extraStepEstimateCny : 0,
          cachePenaltyCny: applied && schemaDelta !== 0 ? estimate.cachePenaltyCny : 0,
        },
        source: 'local-registry+character-estimate',
        applied,
        outcome: 'unknown',
        detail: {
          accepted: [...accepted],
          skipped: skipped.slice(0, 12),
          unknown: unknown.slice(0, 8),
          beforeHiddenSchemaTokens: beforeTokens,
          afterHiddenSchemaTokens: afterTokens,
          deltaSchemaTokens: schemaDelta,
          loadedCount: th.menu.loaded.length,
          hiddenSchemaTokensAfter: estimate.hiddenSchemaTokensAfter,
        },
      })
      const reason = applied ? (schemaDelta < 0 ? 'schema-expanded' : schemaDelta > 0 ? 'schema-shrunk' : 'loaded') : (
        unknown.length > 0 ? 'unknown-tool' : 'no-change')
      return thunderEnvelope(agent, state, normalizedAction, {
        applied,
        accepted,
        loaded: [...thunderLoadedSet(state)],
        alreadyVisible: alwaysVisible,
        skipped,
        unknown,
        reason,
        schemaTokens: {
          beforeHidden: beforeTokens,
          afterHidden: afterTokens,
          hiddenSaved: schemaDelta,
        },
        note: normalizedAction === 'load'
          ? 'Loaded exact tool names only. Schema expansion is charged as negative savedSchemaTokens; it is not claimed as a saving.'
          : 'Dropped exact tools; they leave the next request\'s visible schema and stay discoverable through this menu.',
      }, applied
        ? `${normalizedAction === 'load' ? 'Loaded' : 'Dropped'} ${accepted.length} tool(s): ${accepted.join(', ')}. Visible schema ${schemaDelta >= 0 ? 'shrank' : 'grew'} by ~${Math.abs(schemaDelta)} tokens.`
        : `No tool changed (${reason}). Use action="search" or action="menu" to find exact names.`)
    }
    return thunderEnvelope(agent, state, normalizedAction, {
      applied: false, reason: 'unknown-action',
    }, 'Unknown Thunder action. Supported: status, menu, search, load, drop, handoff.')
  }

  /**
   * Apply one smart_budget gate request. In cachePolicy 'safe', a plan change
   * requested while a turn is open is queued in `state.pendingManual` and
   * applied at the start of the next human turn; reasoning effort still
   * applies immediately. cachePolicy 'dynamic' applies everything at once.
   */
  function executeGateEntry(agent, args, options = {}) {
    const state = agent === undefined || agent === null ? undefined : stateOf(agent)
    const requested = typeof args?.tier === 'string' ? args.tier : undefined
    const rawGroups = Array.isArray(args?.groups) ? args.groups.map(String).filter((g) => g !== '') : []
    const requestedGroups = rawGroups.filter((group) => group !== '__reasoning__')
    const planRequested = (requested !== undefined && TIER_ORDER.includes(requested))
      || requestedGroups.some((group) => config.groupKeys.includes(group))
    if (options.deferred !== true && options.effortOnly !== true && state !== undefined
      && config.cachePolicy === 'safe' && planRequested && isTurnOpen(agent)) {
      const queue = Array.isArray(state.pendingManual) ? state.pendingManual : []
      queue.push({
        type: 'gate',
        args: { tier: requested, groups: requestedGroups },
        trigger: 'gate-tool',
        at: Date.now(),
      })
      state.pendingManual = queue
      recordSwitch(state, {
        kind: 'plan',
        trigger: 'gate-tool',
        applied: false,
        deferred: true,
        reason: 'turn-running',
        toTier: requested,
        toGroups: requestedGroups,
      })
      const effortOnly = executeGateEntry(agent, {
        effort: args?.effort,
        groups: rawGroups.includes('__reasoning__') ? ['__reasoning__'] : [],
      }, { ...options, deferred: true, effortOnly: true })
      const wanted = [
        requested === undefined ? '' : `tier ${requested}`,
        requestedGroups.length === 0 ? '' : `groups ${requestedGroups.join(', ')}`,
      ].filter((part) => part !== '').join(', ')
      return {
        ...effortOnly,
        revealed: [],
        note: `Deferred to the next turn: mid-turn tool-table changes would invalidate the prompt cache${wanted === '' ? '' : ` (${wanted})`}. The current tool table stays unchanged for this turn. ${effortOnly.note ?? ''}`.trim(),
      }
    }
    const refreshReasoning = rawGroups.includes('__reasoning__')
    const forced = typeof args?.effort === 'string' && EFFORT_ORDER.includes(args.effort) ? args.effort : undefined
    // An explicit tier/group request is the legacy manual path. If Thunder's
    // per-tool menu currently owns the table, leave it first and fall back to
    // the ordinary group plan; otherwise the seat reservation would make the
    // requested setPlan a silent no-op.
    if (state !== undefined && planRequested && options.effortOnly !== true && thunderMenuActive(state)) {
      thunderDisableMenu(agent, state, 'manual-gate')
    }
    if (state !== undefined) state.lastBlocked = undefined
    let revealed = []
    if (state !== undefined && state.visible !== undefined) {
      const before = new Set(state.visible)
      // An explicit tier is authoritative and may SHRINK the plan, unlike
      // the classifier's monotone growth.
      if (requested !== undefined && TIER_ORDER.includes(requested)) {
        setPlan(agent, requested, new Set(config.tiers[requested] ?? []), { trigger: options.trigger ?? 'gate-tool' })
      }
      const grown = new Set(state.visible)
      for (const group of requestedGroups) if (config.groupKeys.includes(group)) grown.add(group)
      const added = [...grown].filter((group) => !state.visible.has(group))
      if (added.length > 0) {
        setPlan(agent, labelFor(grown, config), grown, { monotone: true, trigger: options.trigger ?? 'gate-tool' })
      }
      // Only report groups that are actually visible after the gate check.
      revealed = [...(state.visible ?? before)].filter((group) => !before.has(group))
    }
    const keep = state?.visible ?? new Set(config.tiers[config.initialTier] ?? [])
    const summary = reportFor(agent, keep)
    const blocked = state?.lastBlocked
    const blockedNote = blocked === undefined
      ? ''
      : `budget change blocked (${blocked.reason}); keeping the current tool set. `
    if (agent !== undefined && (refreshReasoning || forced !== undefined)) {
      let written = false
      if (forced !== undefined) {
        // A forced level pins this session: the classifier stops overriding it.
        state.forcedEffort = forced
        written = writeEffort(agent, forced, 'forced')
      } else {
        const rule = ruleEffort(state?.lastEffortText ?? 'probe', config.reasoning.defaultEffort)
        written = writeEffort(agent, state?.forcedEffort ?? rule.effort, state?.forcedEffort === undefined ? 'rule' : 'forced')
      }
      return {
        tier: labelFor(keep, config),
        visible: [...keep],
        hidden: Object.keys(summary.groups),
        revealed,
        savedTokens: summary.tokens,
        note: blockedNote + `reasoning -> ${state?.effort ?? 'unchanged'}${state?.effortSource === undefined ? '' : ` (${state.effortSource})`}`
          + ` · written: ${written === true ? 'yes' : 'no'}`
          + `${state?.forcedEffort === undefined ? '' : ` · forced: ${state.forcedEffort}`}`
          + ` · judge calls: ${state?.judgeCalls ?? 0}`
          + `${state?.judgeLastError === undefined ? '' : ` · judge note: ${state.judgeLastError}`}.`,
      }
    }
    return {
      tier: labelFor(keep, config),
      visible: [...keep],
      hidden: Object.keys(summary.groups),
      revealed,
      savedTokens: summary.tokens,
      note: (blockedNote + [
        state?.applied === true
          ? (config.cachePolicy === 'safe' && state?.cacheLocked === true
            ? 'Tool table frozen for this session (cachePolicy safe); mention the revealed groups before calling one of them.'
            : 'Revealed groups take effect on the next step; mention that before calling one of them.')
          : 'Every tool group is currently visible.',
        state?.reason === undefined ? '' : `why: ${state.reason}.`,
        config.reasoning.mode === 'off'
          ? 'reasoning effort: off.'
          : !autoReasoning
            ? 'reasoning effort: manual — the auto-reasoning switch is off.'
            : state?.effort === undefined
              ? 'reasoning effort: not written.'
              : `reasoning effort: ${state.effort} (${state.effortSource ?? 'rule'}).`,
        state?.preset === undefined
          ? ''
          : `mode: ${state.preset.id} — ${state.preset.applied ? (state.preset.forced ? 'switched mid-session' : 'switched') : `not switched (${state.preset.error})`}`
            + `${state.preset.why === undefined ? '' : ` · chosen: ${state.preset.why}.`}`,
        config.log
          ? `events c/i/p/x=${diag.created}/${diag.inbox}/${diag.preStep}/${diag.preExecute}${diag.lastHuman === '' ? '' : ` firstHuman=${JSON.stringify(diag.lastHuman)}`}`
          : '',
        ptcOnly(agent) ? 'This session runs tools through run_code, where per-tool hiding does not apply.' : '',
      ].filter((line) => line !== '').join(' ')).trim(),
    }
  }

  let gateRegistered = false
  try {
    if (typeof ctx.tools?.register === 'function') {
      ctx.effect(() => ctx.tools.register({
        name: GATE_TOOL,
        description: gateDescription,
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            tier: {
              type: 'string',
              enum: TIER_ORDER,
              description: 'Reveal every group this tier keeps, without hiding anything already visible.',
            },
            groups: {
              type: 'array',
              items: { type: 'string' },
              description: 'Reveal these group names, e.g. ["search", "office"].',
            },
            effort: {
              type: 'string',
              enum: EFFORT_ORDER,
              description: 'Pin the reasoning effort for this session, e.g. "max". Omit to keep the automatic choice.',
            },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              tier: { type: 'string' },
              visible: { type: 'array', items: { type: 'string' } },
              hidden: { type: 'array', items: { type: 'string' } },
              revealed: { type: 'array', items: { type: 'string' } },
              savedTokens: { type: 'number' },
              note: { type: 'string' },
            },
            required: ['tier', 'visible', 'hidden', 'revealed', 'savedTokens', 'note'],
          },
          render(_args, value) {
            if (value?.thunder !== null && typeof value?.thunder === 'object') {
              const t = value.thunder
              const lines = [
                `Thunder ${t.action ?? 'status'}: enabled=${t.enabled === true} applied=${t.applied === true}`
                + `${t.reason === undefined ? '' : ` reason=${t.reason}`}`
                + `${t.live === false ? ' live=false (advisor/simulated)' : ''}.`,
              ]
              if (Array.isArray(t.entries)) {
                for (const entry of t.entries) {
                  lines.push(`${entry.name} [${entry.group}] ~${entry.tokens}t ${entry.about ?? ''}${entry.loaded === true ? ' (loaded)' : ''}`)
                }
                lines.push(`Page ${t.entries.length}/${t.total ?? t.entries.length}${t.nextOffset === null || t.nextOffset === undefined ? '' : `; nextOffset=${t.nextOffset}`}${t.truncated === true ? '; truncated' : ''}.`)
              }
              if (Array.isArray(t.matches)) {
                if (t.matches.length === 0) lines.push('No local tool matched.')
                for (const match of t.matches) lines.push(`${match.name} [${match.group}] ~${match.tokens}t ${match.about ?? ''}`)
              }
              if (Array.isArray(t.loaded)) lines.push(`Loaded tools: ${t.loaded.length === 0 ? '(none)' : t.loaded.join(', ')}.`)
              if (Array.isArray(t.accepted) && t.accepted.length > 0) lines.push(`Changed: ${t.accepted.join(', ')}.`)
              if (Array.isArray(t.skipped) && t.skipped.length > 0) {
                lines.push(`Skipped: ${t.skipped.map((item) => `${item.name} (${item.reason})`).join(', ')}.`)
              }
              if (Array.isArray(t.unknown) && t.unknown.length > 0) {
                for (const item of t.unknown) {
                  lines.push(`Unknown ${item.name}; nearest: ${Array.isArray(item.candidates) && item.candidates.length > 0 ? item.candidates.join(', ') : '(none)'}.`)
                }
              }
              if (t.schemaTokens !== undefined) {
                lines.push(`Hidden schema: ${t.schemaTokens.beforeHidden} -> ${t.schemaTokens.afterHidden} tokens (${t.schemaTokens.hiddenSaved >= 0 ? 'saved' : 'added'} ~${Math.abs(t.schemaTokens.hiddenSaved)}).`)
              }
              if (t.capsule !== undefined) lines.push(t.capsule.text)
              if (typeof t.note === 'string' && t.note !== '') lines.push(t.note)
              if (typeof value.note === 'string' && value.note !== '') lines.push(value.note)
              return [{ type: 'text', text: lines.join('\n') }]
            }
            const lines = [`Tool budget: ${value?.tier ?? 'unknown'}.`]
            const visible = Array.isArray(value?.visible) ? value.visible : []
            if (visible.length > 0) lines.push(`Visible groups: ${visible.join(', ')}.`)
            const hidden = Array.isArray(value?.hidden) ? value.hidden : []
            if (hidden.length > 0) lines.push(`Hidden groups: ${hidden.join(', ')} (~${value?.savedTokens ?? 0} tokens saved per request).`)
            else lines.push('No tool group is hidden in this session.')
            const revealed = Array.isArray(value?.revealed) ? value.revealed : []
            if (revealed.length > 0) lines.push(`Newly available: ${revealed.join(', ')}.`)
            if (typeof value?.note === 'string' && value.note !== '') lines.push('', value.note)
            return [{ type: 'text', text: lines.join('\n') }]
          },
        },
        execute(args, exec) {
          return executeGateEntry(exec?.agent, args)
        },
      }), 'dsh-smart-budget: gate tool')
      gateRegistered = true
    }
  } catch (error) {
    warn(`gate tool registration failed: ${String(error)}`)
  }

  // Without the escape hatch a hidden group has no way back, so a failed
  // registration must leave every session with its full tool set.
  if (!gateRegistered) {
    warn('escape hatch unavailable; tool restrictions stay off')
    return
  }
  if (thunderRuntime.enabled === true) {
    try { registerThunderTool() } catch (error) { warn(`Thunder initial registration failed: ${String(error)}`) }
  }

  /* ---------------------------------------------------------------- *
   * lifecycle
   * ---------------------------------------------------------------- */

  try {
    ctx.on('agent/created', (payload) => {
      diag.created += 1
      try { attach(payload?.agent) } catch (error) { warn(`attach failed: ${String(error)}`) }
      return undefined
    })

    // The inbox event fires before the step resolves its tool set, so a first
    // request is gated with its own tier rather than the provisional one.
    ctx.on('agent/inbox/inserted', (payload) => {
      diag.inbox += 1
      if (diag.lastHuman === '') {
        const seen = humanText([payload?.message])
        if (seen !== '') diag.lastHuman = seen.slice(0, 60)
      }
      try {
        void Promise.resolve(observe(payload?.agent, [payload?.message], { inbox: true }))
          .catch((error) => warn(`inbox classification failed: ${String(error)}`))
      } catch (error) { warn(`inbox classification failed: ${String(error)}`) }
    })

    // The step captures its tool set before this waterfall runs, so a decision
    // made here applies to the FOLLOWING step. It exists as a safety net for
    // batches that never produce an inbox event, not as the primary path.
    // A waterfall must always hand the chain back: returning undefined vetoes
    // the built-in decision and kills the turn.
    ctx.on('agent/pre-step', async (payload, next) => {
      diag.preStep += 1
      try {
        const tracked = payload?.agent === undefined ? undefined : states.get(payload.agent)
        if (tracked !== undefined) {
          tracked.steps += 1
          const hiddenThisStep = tracked.hiddenTokens ?? 0
          tracked.savedTokens += hiddenThisStep
          // Conservative main-model saving from hiding schemas: price the
          // hidden prefix tokens at the cache-hit rate. This is only a lower
          // bound, never a promise of realised provider spend.
          tracked.schemaSavingsCny = (tracked.schemaSavingsCny ?? 0)
            + hiddenThisStep * config.pricing.cacheHitPerM / 1e6
          maybeTripJudgeBreaker(tracked)
          // A session whose route was not resolvable at attach time gets another
          // chance here: the route is definitely known by the first step.
          if (tracked.effort === undefined && payload?.agent !== undefined) {
            void warmEfforts(payload.agent).then(() => {
              try {
                if (tracked.effort !== undefined) return
                writeEffort(payload.agent, tracked.forcedEffort ?? config.reasoning.defaultEffort,
                  tracked.forcedEffort === undefined ? 'default' : 'forced')
              } catch { /* fail open */ }
            }).catch(() => {})
          }
        }
        // Learn the previous main-model request's real usage from the session
        // log. This is the documented host path (agent/pre-step has no usage,
        // and agent.usage()/session.usage() do not exist).
        if (tracked !== undefined && thunderRuntime.enabled === true
          && tracked.thunder !== undefined && tracked.thunder.taskId !== null) {
          try { await syncThunderEvents(payload?.agent, tracked) } catch (error) {
            warn(`thunder event sync failed: ${String(error)}`)
          }
        }
        try {
          const usage = await readLastMainUsage(payload?.agent)
          if (usage !== undefined && payload?.agent !== undefined) {
            const tracked = stateOf(payload.agent)
            tracked.lastUsage = usage
          }
        } catch { /* keep the character-based estimate */ }
        await observe(payload?.agent, payload?.messages)
        if (thunderRuntime.enabled === true && payload?.agent !== undefined) {
          const active = states.get(payload.agent)
          if (active !== undefined) {
            try {
              ensureThunderTask(active)
              thunderRuntime.noteStep(active.thunder, { now: Date.now() })
            } catch (error) { warn(`thunder step accounting failed: ${String(error)}`) }
          }
        }
      } catch (error) {
        warn(`pre-step classification failed: ${String(error)}`)
      }
      return typeof next === 'function' ? next() : undefined
    })

    // 0.4 moved failed/aborted request usage off the removed request-error
    // event. Only those attempts carry usage exclusively here; successful
    // responses still arrive as assistant/message and are synced from the log.
    ctx.on('agent/request-finish', (payload) => {
      try {
        const agent = payload?.agent
        const state = agent === undefined || agent === null ? undefined : states.get(agent)
        if (state !== undefined) {
          ensureThunderTask(state)
          recordThunderAttemptUsage(state, payload)
        }
      } catch (error) {
        warn(`request-finish accounting failed: ${String(error)}`)
      }
      return undefined
    })

    // Dispatch-side backstop. The visibility layer already keeps these names
    // out of the prompt, so this only fires when the model calls one from
    // memory — the case where a bare UNKNOWN_TOOL would be a dead end.
    ctx.on('tools/pre-execute', async (exec, next) => {
      diag.preExecute += 1
      try {
        const agent = exec?.agent
        const name = exec?.name
        const state = agent === undefined || agent === null ? undefined : states.get(agent)
        if (state !== undefined && typeof name === 'string') {
          if (state.hiddenNames?.has(name)) {
            state.stats.hiddenDenied += 1
            const rescue = thunderMenuActive(state)
              ? `Call ${THUNDER_TOOL} with {"action":"load","tools":[${JSON.stringify(name)}]} to load this exact tool, then retry.`
              : `Call ${GATE_TOOL} to reveal it — for example {"tier":"standard"} — then retry.`
            return {
              kind: 'deny',
              reason: `${name} is hidden in this session to save context tokens. ${rescue}`,
              info: { name: 'ToolHiddenToSaveContext', code: 'TOOL_HIDDEN' },
            }
          }
          // Only the strict setting suppresses identical repeats: polling tools
          // and their kin legitimately run the same call until something changes.
          if (config.strictness === 'strict' && !config.repeatExempt.includes(name)) {
            let signature
            try { signature = `${name}\u0000${JSON.stringify(exec?.arguments ?? null)}` } catch { signature = undefined }
            if (signature !== undefined) {
              const seen = state.repeats.get(signature) ?? 0
              state.repeats.set(signature, seen + 1)
              if (seen >= config.repeatLimit) {
                state.stats.repeatDenied += 1
                return {
                  kind: 'deny',
                  reason: `${name} already ran this turn with exactly these arguments. Change the arguments, or reuse the earlier result.`,
                  info: { name: 'RepeatedIdenticalCall', code: 'REPEATED_CALL' },
                }
              }
            }
          }
        }
      } catch (error) {
        warn(`dispatch guard failed: ${String(error)}`)
      }
      return typeof next === 'function' ? next() : undefined
    })

    ctx.on('agent/disposed', (payload) => {
      const agent = payload?.agent
      if (agent === undefined || agent === null) return
      release(agent)
      live.delete(agent)
    })

    // Tools can register after this plugin loads (MCP bridges, per-agent
    // providers). Recompute so a deny list built from an empty registry heals.
    // Registration bursts are coalesced into one recompute per microtask.
    let queued = false
    const recompute = () => {
      if (queued || applying) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (applying) return
        // The registry changed, so the memoised catalog is stale from here on.
        catalogVersion += 1
        for (const agent of live) {
          try {
            const state = states.get(agent)
            if (state !== undefined && thunderRuntime.enabled === true && state.mode !== 'off') {
              // refreshThunder prunes stale loaded names and re-runs strategy;
              // it calls reindex after updating the active deny list.
              refreshThunder(agent, state, { record: true })
            } else {
              reindex(agent)
            }
          } catch (error) { warn(`recompute failed: ${String(error)}`) }
        }
      })
    }
    ctx.on('tools/change', () => { recompute() })
  } catch (error) {
    warn(`event registration failed: ${String(error)}`)
  }

  ctx.effect(() => () => {
    try { unregisterThunderTool() } catch { /* best effort */ }
    for (const agent of live) {
      try { release(agent) } catch { /* best effort */ }
    }
    live.clear()
  }, 'dsh-smart-budget: restrictions')

  // Adopt agents that already exist when this plugin loads into a live profile.
  try {
    const agents = ctx.get?.('agents')
    const listed = typeof agents?.list === 'function' ? agents.list() : []
    if (Array.isArray(listed)) for (const agent of listed) attach(agent)
  } catch (error) {
    warn(`adopting live agents failed: ${String(error)}`)
  }

  /* ---------------------------------------------------------------- *
   * sidebar switch: automatic reasoning level
   * ---------------------------------------------------------------- */

  /** Find one session agent by id (for switch-driven preset changes). */
  function agentOf(sessionId) {
    try {
      const agents = ctx.get?.('agents') ?? null
      return typeof agents?.get === 'function' && typeof sessionId === 'string' ? agents.get(sessionId) : undefined
    } catch {
      return undefined
    }
  }

  /**
   * 自动推理 switch. Turning it ON also leaves the 聊天模式 branch (the two
   * switches are mutually exclusive branches); if the session still runs the
   * chat preset, try to restore the preset it had before entering chat.
   */
  async function setAutoReasoning(next, sessionId) {
    autoReasoning = next === true
    autoPolicyEpoch += 1
    let chatBranchChanged = false
    if (autoReasoning && chatBranch) {
      chatBranch = false
      writeAllowChatPreference(false)
      chatBranchChanged = true
    }
    // A global branch/policy switch changes what a cached verdict means.
    clearHintCache()
    const persisted = writeAutoPreference(autoReasoning)
    let switched = null
    let deferred = false
    if (chatBranchChanged && typeof sessionId === 'string' && sessionId !== '') {
      const agent = agentOf(sessionId)
      if (agent !== undefined && agent !== null) {
        const state = stateOf(agent)
        if (config.cachePolicy === 'safe' && isTurnOpen(agent)) {
          // Defer the preset switch to the next human turn; the preference
          // itself is already saved and the chat flag is already cleared.
          const queue = Array.isArray(state.pendingManual) ? state.pendingManual : []
          queue.push({ type: 'preset', action: 'leave-chat', trigger: 'chat-switch', at: Date.now() })
          state.pendingManual = queue
          recordSwitch(state, {
            kind: 'preset',
            trigger: 'chat-switch',
            applied: false,
            deferred: true,
            reason: 'turn-running',
            action: 'leave-chat',
          })
          deferred = true
        } else {
          switched = await leaveChatBranchFor(agent, state, 'chat-switch')
        }
      }
    }
    return deferred
      ? { auto: autoReasoning, allowChat: chatBranch, persisted, switched, deferred: true }
      : { auto: autoReasoning, allowChat: chatBranch, persisted, switched }
  }

  /**
   * 聊天模式 switch — a separate branch of the plugin, not a permission for the
   * auto judge. ON: the session moves to the chat preset (web tools only) and
   * 自动推理 is turned OFF. OFF: back to the auto branch (自动推理 ON) and the
   * preset from before entering chat is restored. The auto branch itself never
   * considers chat.
   */
  async function setAllowChat(next, sessionId) {
    const previous = chatBranch
    chatBranch = next === true
    const persistedChat = writeAllowChatPreference(chatBranch)
    let persistedAuto = true
    let switched = null
    if (previous !== chatBranch) {
      autoReasoning = !chatBranch
      autoPolicyEpoch += 1
      clearHintCache()
      persistedAuto = writeAutoPreference(autoReasoning)
      if (typeof sessionId === 'string' && sessionId !== '') {
        const agent = agentOf(sessionId)
        if (agent !== undefined && agent !== null) {
          const state = stateOf(agent)
          if (config.cachePolicy === 'safe' && isTurnOpen(agent)) {
            const queue = Array.isArray(state.pendingManual) ? state.pendingManual : []
            queue.push({
              type: 'preset',
              action: chatBranch ? 'enter-chat' : 'leave-chat',
              trigger: 'chat-switch',
              at: Date.now(),
            })
            state.pendingManual = queue
            recordSwitch(state, {
              kind: 'preset',
              trigger: 'chat-switch',
              applied: false,
              deferred: true,
              reason: 'turn-running',
              action: chatBranch ? 'enter-chat' : 'leave-chat',
            })
            return { allowChat: chatBranch, auto: autoReasoning, persisted: persistedChat && persistedAuto, switched: null, deferred: true }
          }
          switched = chatBranch
            ? await enterChatBranchFor(agent, state, 'chat-switch')
            : await leaveChatBranchFor(agent, state, 'chat-switch')
        }
      }
    }
    return { allowChat: chatBranch, auto: autoReasoning, persisted: persistedChat && persistedAuto, switched }
  }

  try {
    ctx.inject(['webServer'], (scoped) => {
      scoped.effect(() => scoped.webServer.register({
        kind: 'exact',
        path: '/smart-budget/auto',
        async handler(req, res) {
          const send = (status, body) => {
            res.statusCode = status
            res.setHeader('content-type', 'application/json; charset=utf-8')
            res.setHeader('cache-control', 'no-store')
            res.end(JSON.stringify(body))
          }
          try {
            if (req.method === 'GET' || req.method === 'HEAD') {
              let sessionId = ''
              try {
                sessionId = new URL(req.url ?? '/', 'http://localhost').searchParams.get('sessionId') ?? ''
              } catch { /* ignore a malformed url */ }
              let sessionAgent
              let sessionState
              if (sessionId !== '') {
                try {
                  sessionAgent = agentOf(sessionId)
                  if (sessionAgent !== undefined && sessionAgent !== null) sessionState = stateOf(sessionAgent)
                } catch { /* ignore an unknown session */ }
              }
              if (sessionState !== undefined) {
                try { await syncThunderEvents(sessionAgent, sessionState) } catch { /* read-only sync is best effort */ }
              }
              const thunderSnapshot = thunderPolicySummary(sessionState)
              send(200, {
                auto: autoReasoning,
                allowChat: chatBranch,
                chatBranch,
                mode: config.reasoning.mode,
                decision: sessionId === '' ? null : (hintDecisions.get(sessionId) ?? null),
                priority: JUDGE_PRIORITY,
                cachePolicy: config.cachePolicy,
                cacheLocked: sessionState?.cacheLocked === true,
                pricing: config.pricing,
                judgePricing: config.judgePricing,
                paybackTurns: config.paybackTurns,
                minSavingsTokens: config.minSavingsTokens,
                judge: sessionState === undefined ? null : judgeSummary(sessionState),
                session: sessionState === undefined ? null : sessionView(sessionState),
                thunder: thunderSnapshot,
                thunderPolicy: {
                  ...thunderSnapshot,
                  session: undefined,
                },
                switches: sessionState === undefined
                  ? null
                  : {
                    count: sessionState.switchCount,
                    blocked: sessionState.blockedSwitches,
                    deferred: sessionState.deferredSwitches,
                    pending: Array.isArray(sessionState.pendingManual) ? sessionState.pendingManual.length : 0,
                    events: sessionState.switchEvents.slice(-10),
                  },
                judgePolicy: {
                  maxJudgePerTurn: config.reasoning.maxJudgePerTurn,
                  maxJudgePerSession: config.reasoning.maxJudgePerSession,
                  lockedJudge: config.reasoning.lockedJudge,
                  maxJudgeCostPerSession: config.reasoning.maxJudgeCostPerSession,
                  judgeCostRatioLimit: config.reasoning.judgeCostRatioLimit,
                  judgeBreakerMinCalls: config.reasoning.judgeBreakerMinCalls,
                  judgeCooldownMs: config.reasoning.judgeCooldownMs,
                  cacheSize: config.reasoning.judgeCacheSize,
                  logLimit: config.reasoning.judgeLogLimit,
                },
              })
              return
            }
            if (req.method !== 'POST') {
              res.setHeader('allow', 'GET, POST')
              send(405, { error: 'method not allowed' })
              return
            }
            let raw = ''
            for await (const chunk of req) {
              raw += chunk
              if (raw.length > 4096) { send(413, { error: 'body too large' }); return }
            }
            let body
            try {
              body = raw.trim() === '' ? {} : JSON.parse(raw)
            } catch {
              send(400, { error: 'invalid json' })
              return
            }
            const controlSession = () => {
              if (typeof body?.sessionId !== 'string' || body.sessionId === '') return { state: undefined, agent: undefined }
              const controlAgent = agentOf(body.sessionId)
              return {
                agent: controlAgent,
                state: controlAgent === undefined || controlAgent === null ? undefined : stateOf(controlAgent),
              }
            }
            if (typeof body?.thunder === 'boolean' || body?.thunder === 'on' || body?.thunder === 'off' || body?.thunder === 'status') {
              const { agent: controlAgent, state: controlState } = controlSession()
              let applied = false
              if (body.thunder !== 'status') {
                const next = body.thunder === true || body.thunder === 'on'
                thunderEnable(next)
                applied = true
              }
              if (controlState !== undefined) {
                try { await syncThunderEvents(controlAgent, controlState) } catch { /* best effort */ }
              }
              const snapshot = thunderPolicySummary(controlState)
              send(200, {
                applied,
                enabled: snapshot.enabled,
                engines: snapshot.engines,
                thunder: snapshot,
                session: controlState === undefined ? null : sessionView(controlState),
              })
              return
            }
            if (body?.thunderEngine !== null && typeof body?.thunderEngine === 'object') {
              const engine = String(body.thunderEngine.engine ?? body.thunderEngine.name ?? body.engine ?? '').trim()
              const enabled = body.thunderEngine.enabled === true || body.thunderEngine.on === true
              const result = setThunderEngine(engine, enabled)
              if (result.applied !== true) {
                send(400, { ...result, error: 'invalid thunder engine' })
                return
              }
              const { state: controlState } = controlSession()
              send(200, { ...result, thunder: thunderPolicySummary(controlState) })
              return
            }
            if (body?.thunder !== null && typeof body?.thunder === 'object' && typeof body.thunder.action === 'string') {
              const { agent: controlAgent, state: controlState } = controlSession()
              if (controlState !== undefined) {
                try { await syncThunderEvents(controlAgent, controlState) } catch { /* best effort */ }
              }
              const result = handleThunderAction(controlAgent, controlState, body.thunder)
              send(200, {
                ...result,
                session: controlState === undefined ? null : sessionView(controlState),
              })
              return
            }
            if (typeof body?.auto === 'boolean') {
              const result = await setAutoReasoning(body.auto, typeof body.sessionId === 'string' ? body.sessionId : '')
              send(result.persisted ? 200 : 500, result)
              return
            }
            if (typeof body?.allowChat === 'boolean') {
              const result = await setAllowChat(body.allowChat, typeof body.sessionId === 'string' ? body.sessionId : '')
              send(result.persisted ? 200 : 500, result)
              return
            }
            if (body !== null && typeof body === 'object'
              && typeof body.sessionId === 'string' && typeof body.text === 'string') {
              const result = await presetFromHint(body.sessionId, body.text)
              send(200, result)
              return
            }
            send(400, { error: 'expected {auto: boolean} or {sessionId, text}' })
          } catch (error) {
            try { send(500, { error: String(error) }) } catch { /* response already closed */ }
          }
        },
      }), 'dsh-smart-budget: auto-reasoning switch route')
    })
  } catch (error) {
    warn(`auto-reasoning route registration failed: ${String(error)}`)
  }

  /* ---------------------------------------------------------------- *
   * /smartbudget
   * ---------------------------------------------------------------- */

  /** Execute one /smartbudget command against a session state. */
  function runCommand(agent, state, raw, options = {}) {
    const trigger = options.trigger ?? 'command'
    const deferred = options.deferred === true
    const normalizedRaw = String(raw ?? '').trim().toLowerCase()
    if (normalizedRaw === 'thunder' || normalizedRaw.startsWith('thunder ')) {
      const parts = normalizedRaw.split(/\s+/).slice(1)
      const sub = parts[0] ?? 'status'
      if (sub === 'status' || sub === '') {
        return { kind: 'success', text: thunderStatusText(state) }
      }
      if (sub === 'on' || sub === 'off') {
        const next = sub === 'on'
        thunderEnable(next)
        return {
          kind: 'success',
          text: `${thunderStatusText(state)}\n${next
            ? 'Thunder is experimental opt-in. 回退: /smartbudget thunder off（恢复平衡/安全模式；不删除会话）。'
            : 'Thunder 已关闭：能力菜单移除，恢复安全/平衡的按组路由。历史账本随会话状态保留用于审计。'}`,
        }
      }
      if (sub === 'engine' || sub === 'engines') {
        const rawName = String(parts[1] ?? '').toLowerCase()
        const name = rawName === 'stop-loss' || rawName === 'stoploss' ? 'stopLoss' : rawName
        const flag = parts[2]
        if (!['menu', 'lanes', 'stopLoss'].includes(name) || !['on', 'off'].includes(flag)) {
          return { kind: 'error', text: 'Usage: /smartbudget thunder engine <menu|lanes|stopLoss> <on|off>' }
        }
        const result = setThunderEngine(name, flag === 'on')
        return {
          kind: 'success',
          text: `${thunderStatusText(state)}\nengine ${name} -> ${result.enabled === true ? 'on' : 'off'}`
            + (name === 'lanes' ? '（若当前宿主无公开分支 API，只提供 advisor/模拟建议）' : '')
            + (name === 'stopLoss' ? '（仅 advisory 提示，不能硬停）' : ''),
        }
      }
      if (sub === 'budget') {
        const amount = Number(String(parts[1] ?? '').replace(/[¥￥,]/g, ''))
        const r = handleThunderAction(agent, state, { action: 'budget', amount })
        if (r.applied !== true) {
          return { kind: 'error', text: `Thunder budget not granted (${r.reason ?? 'error'}). Usage: /smartbudget thunder budget <CNY amount>` }
        }
        return {
          kind: 'success',
          text: `Thunder task budget +${amount} ${r.budget.currency}; task limit ${r.budget.limit}, spent ${r.budget.spentCny}, remaining ${r.budget.remainingCny}. 仅在当前任务有效，静态价表估算。`,
        }
      }
      if (sub === 'outcome') {
        const outcome = String(parts[1] ?? '').toLowerCase()
        const r = handleThunderAction(agent, state, { action: 'outcome', outcome })
        if (r.applied !== true) {
          return { kind: 'error', text: `Thunder outcome not recorded (${r.reason ?? 'error'}). Usage: /smartbudget thunder outcome succeeded|failed|unknown` }
        }
        return { kind: 'success', text: `Thunder task outcome recorded as ${outcome} (explicit user acceptance; not inferred from lack of errors).` }
      }
      const actionMap = {
        'continue-once': 'continue-once', once: 'continue-once',
        continue: 'continue', 'continue-task': 'continue', task: 'continue',
        replan: 'replan', stop: 'stop',
      }
      const action = actionMap[sub]
      if (action === undefined) {
        return { kind: 'error', text: 'Usage: /smartbudget thunder on|off|status | budget <CNY> | continue-once [amount] | continue [amount] | replan [amount] | stop | outcome succeeded|failed|unknown | engine <menu|lanes|stopLoss> on|off' }
      }
      const amount = Number(String(parts[1] ?? '').replace(/[¥￥,]/g, ''))
      const r = handleThunderAction(agent, state, { action, amount })
      if (r.applied !== true) {
        return { kind: 'error', text: `Thunder ${action} not applied (${r.reason ?? 'error'}).` }
      }
      if (action === 'stop') {
        return { kind: 'success', text: `Thunder: 已按用户请求停止并保留会话 (${state.thunder?.taskId ?? 'task'})；未删除历史，实际仍由宿主决定是否继续调度（advisory-only）。` }
      }
      const budget = r.budget ?? thunderRuntime.budgetStatus(state.thunder)
      return {
        kind: 'success',
        text: `Thunder ${action} recorded (state-machine only; advisory, no hard pause API). task spent ${budget.spentCny}/${budget.limit} ${budget.currency}, graceSteps ${state.thunder?.graceSteps ?? 0}.`,
      }
    }
    if (raw === 'off') {
      if (thunderMenuActive(state)) thunderDisableMenu(agent, state, 'command-off')
      const beforeTier = state.tier
      const beforeVisible = state.visible
      state.judgePolicyEpoch = (state.judgePolicyEpoch ?? 0) + 1
      state.mode = 'off'
      state.tier = 'full'
      state.visible = new Set(config.tiers.full ?? config.groupKeys)
      release(agent)
      state.key = undefined
      state.applied = false
      recordSwitch(state, {
        kind: 'plan',
        trigger,
        applied: true,
        deferred,
        reason: 'command-off',
        fromTier: beforeTier,
        toTier: 'full',
        fromVisible: beforeVisible === undefined ? undefined : [...beforeVisible],
        toVisible: [...state.visible],
      })
      return { kind: 'success', text: 'Tool budget off: every tool group is visible in this session.' }
    }
    if (raw === 'auto') {
      if (thunderMenuActive(state)) thunderDisableMenu(agent, state, 'command-auto')
      state.judgePolicyEpoch = (state.judgePolicyEpoch ?? 0) + 1
      state.mode = 'auto'
      if (config.cachePolicy === 'safe') {
        // Safe mode never re-opens the automatic per-turn switching path.
        // Resuming "auto" is an explicit switch: apply one plan decision now
        // (or at the next turn when deferred) and keep fail-closed afterward.
        const text = historicalText(agent)
        state.lastBlocked = undefined
        if (text.trim() !== '') {
          state.classified = true
          state.reason = 'command auto (historical)'
          const verdict = classify(text, config, keywords)
          state.topicGroups = new Set(verdict.matched)
          setPlan(agent, verdict.tier, verdict.keep, { trigger, deferred })
        } else {
          state.classified = false
          setPlan(agent, config.initialTier, new Set(config.tiers[config.initialTier] ?? []), { trigger, deferred })
        }
        const now = state.visible ?? new Set(config.tiers[config.initialTier] ?? [])
        const blockedNote = state.lastBlocked === undefined ? '' : ` Kept the current tool set (${state.lastBlocked.reason}).`
        return { kind: 'success', text: `Automatic budget selection resumed (currently ${labelFor(now, config)}).${blockedNote}` }
      }
      // Legacy dynamic policy: discard the derived plan too: `off` and a pinned
      // `full` both leave an all-groups set behind, and the monotone union
      // would never shrink it again.
      state.classified = false
      state.visible = undefined
      state.tier = undefined
      release(agent)
      state.key = undefined
      state.applied = false
      attach(agent, { trigger })
      const now = state.visible ?? new Set()
      return { kind: 'success', text: `Automatic budget selection resumed (currently ${labelFor(now, config)}).` }
    }
    if (TIER_ORDER.includes(raw)) {
      if (thunderMenuActive(state)) thunderDisableMenu(agent, state, 'command-tier')
      state.lastBlocked = undefined
      setPlan(agent, raw, new Set(config.tiers[raw] ?? []), { mode: 'pinned', trigger, deferred })
      const blockedNote = state.lastBlocked === undefined ? '' : ` Kept the current tool set (${state.lastBlocked.reason}).`
      return { kind: 'success', text: `Tool budget pinned to ${raw}.${blockedNote}` }
    }
    if (raw === 'stats') {
      const live = state.visible ?? new Set(config.tiers[config.initialTier] ?? [])
      const current = reportFor(agent, live)
      const judge = judgeSummary(state)
      return {
        kind: 'success',
        text: [
          '工具预算统计 / Tool budget stats',
          `档位 budget: ${labelFor(live, config)} (${state.mode}) · 严格度 strictness: ${config.strictness}`,
          `已服务模型步 steps: ${state.steps}`,
          `当前每步隐藏 hidden per step: ~${current.tokens} tokens`,
          `估算累计节省 estimated total saved: ~${state.savedTokens} tokens`,
          `拦截被隐藏工具 hidden-tool denies: ${state.stats.hiddenDenied}`,
          `拦截重复调用 repeat denies: ${state.stats.repeatDenied}`,
          `推理等级 reasoning effort: ${state.effort ?? '(未写入 / not written)'}`
            + `${state.effortSource === undefined ? '' : ` (${state.effortSource})`}`
            + ` · 写入次数 writes: ${state.effortWrites}`
            + ` · 小模型判定 judge calls: ${state.judgeCalls}`,
          `自动选档 auto-select: ${autoReasoning ? 'on（插件每条消息自动写推理等级）' : 'off（手动档位，插件不写入）'}`,
          `会话模式 mode (agent preset): ${state.preset === undefined
            ? '未决定 / undecided'
            : state.preset.applied
              ? `${state.preset.id}（已切换 / switched）`
              : `${state.preset.id}（未切换 / not switched: ${state.preset.error}）`}`
            + `${state.preset?.why === undefined ? '' : ` · ${state.preset.why}`}`,
          `小模型计费 judge billing: ${judge.calls} calls (hint ${judge.hintCalls}) · miss ${judge.inputTokens} · cacheRead ${judge.cacheReadTokens} · cacheWrite ${judge.cacheWriteTokens} · output ${judge.outputTokens} · total input ${judge.totalInputTokens} · cost ${judge.cost.toFixed(6)} ${judge.currency}`,
          `judge price ${judge.currency}/M: miss ${judge.pricing.cacheMissPerM} · hit ${judge.pricing.cacheHitPerM} · write ${judge.pricing.cacheWritePerM} · output ${judge.pricing.outputPerM} · source ${judge.priceSource}`,
          `主模型保守估算节省 schema savings (cache-hit floor): ${judge.schemaSavings.toFixed(6)} ${judge.mainPricing.currency}（隐藏 schema ${judge.schemaSavedTokens} tokens × hit 价）`,
          `净收益 net benefit: ${judge.netBenefit >= 0 ? '+' : ''}${judge.netBenefit.toFixed(6)} ${judge.currency}（${judge.profitable ? '正 / positive' : '亏损或不可证明 / loss-or-unproven'}）`,
          `小模型预算 judge budget (worst-case reservation): spent ${judge.budget.spent.toFixed(6)} + reserved ${judge.budget.reserved.toFixed(6)} / max ${judge.budget.maxCost.toFixed(6)} ${judge.budget.currency} · committed ${judge.budget.committed.toFixed(6)} · available ${judge.budget.available.toFixed(6)} · peak reserved ${judge.budget.peakReserved.toFixed(6)} · active reservations ${judge.budget.activeReservations} · overruns ${judge.budget.reservationOverruns}${judge.budget.reservationOverrunCost > 0 ? ` (${judge.budget.reservationOverrunCost.toFixed(6)} ${judge.budget.currency})` : ''}`,
          `小模型熔断 breaker: ${judge.circuitBreaker?.tripped === true
            ? `TRIPPED (${judge.circuitBreaker.reason}; actual ${Number(judge.circuitBreaker.actualCost ?? judge.circuitBreaker.judgeCost ?? 0).toFixed(6)} vs reserved/allowed ${Number(judge.circuitBreaker.reservedCost ?? judge.circuitBreaker.allowedSpend ?? 0).toFixed(6)}; observed ${judge.circuitBreaker.judgeCalls ?? judge.calls}/${judge.circuitBreaker.minCalls ?? judge.judgeBreakerMinCalls} calls)`
            : `ok（ratio 评估从第 ${judge.judgeBreakerMinCalls} 次真实调用且出现正 schema 节省后开始；硬预算始终生效）`} · last skip ${judge.lastSkip === null ? 'none' : `${judge.lastSkip.kind}:${judge.lastSkip.reason}`} · skips ${JSON.stringify(judge.skipCounts)}`,
          `judge cache hits: ${judge.cacheHits} · per-turn limit ${judge.maxJudgePerTurn} · per-session limit ${judge.maxJudgePerSession} · lockedJudge ${judge.lockedJudge} · cooldown ${judge.judgeCooldownMs}ms · cost cap ${judge.maxJudgeCostPerSession} ${judge.currency} · breaker min calls ${judge.judgeBreakerMinCalls}`,
          `缓存策略 cache policy: ${config.cachePolicy}${state.cacheLocked === true ? ' (locked)' : ''} · switches ${state.switchCount} · blocked ${state.blockedSwitches} · deferred ${state.deferredSwitches}`,
          '',
          'schema token 按字符数 / 3.5 折算；judge 计费优先使用模型返回的真实 usage（miss/read/write 互斥桶），缺失时才按字符估算。节省金额是保守下界，不是承诺的账单抵扣；价格是配置里的静态价表，不随峰谷时段变动。',
          'Usage: /smartbudget [stats] | minimal | standard | full | auto | off | thunder on|off|status',
        ].join('\n'),
      }
    }
    const keep = state.visible ?? new Set(config.tiers[config.initialTier] ?? [])
    const summary = reportFor(agent, keep)
    const hidden = Object.entries(summary.groups).map(([key, group]) => `${key} (${group.tools.length})`)
    const lines = [
      `Budget: ${labelFor(keep, config)} (${state.mode})`,
      `Visible groups: ${[...keep].join(', ') || 'none'}`,
      hidden.length === 0
        ? 'No tool group is hidden.'
        : `Hidden: ${hidden.join(', ')} — about ${summary.tokens} tokens saved per request.`,
    ]
    if (ptcOnly(agent)) lines.push('This session runs tools through run_code, where per-tool hiding does not apply.')
    lines.push(
      '',
      'Usage: /smartbudget [stats] | minimal | standard | full | auto | off | thunder on|off|status',
    )
    return { kind: 'success', text: lines.join('\n') }
  }

  /** Command entry: read-only commands run immediately; switches may defer. */
  function commandHandler(invocation) {
    const agent = invocation?.agent
    const raw = typeof invocation?.rawInput === 'string' ? invocation.rawInput.trim().toLowerCase() : ''
    const state = agent === undefined ? undefined : stateOf(agent)
    if (state === undefined) return { kind: 'error', text: 'No session to report on.' }
    // cachePolicy 'safe': a switch requested while a turn is open must wait for
    // the next human turn; changing the visible tool table mid-turn would
    // invalidate the prompt-prefix cache. 'stats' and empty input are reads.
    // Thunder controls are stop-loss / budget safety operations. They own no
    // tool-table mutation themselves (the menu refresher reindexes only when
    // needed) and must never be swallowed by the safe-mode mid-turn queue.
    const isThunderControl = raw === 'thunder' || raw.startsWith('thunder ')
    if (raw !== '' && raw !== 'stats' && !isThunderControl && config.cachePolicy === 'safe' && isTurnOpen(agent)) {
      const queue = Array.isArray(state.pendingManual) ? state.pendingManual : []
      queue.push({ type: 'command', raw, trigger: 'command', at: Date.now() })
      state.pendingManual = queue
      recordSwitch(state, {
        kind: 'command',
        trigger: 'command',
        applied: false,
        deferred: true,
        reason: 'turn-running',
        raw,
      })
      return {
        kind: 'success',
        text: `Tool budget change (${raw}) is pending: it will take effect at the start of the next turn (mid-turn tool-table changes would invalidate the prompt cache).`,
      }
    }
    return runCommand(agent, state, raw, { trigger: 'command' })
  }

  try {
    ctx.inject(['commands'], (scoped) => {
      scoped.effect(() => scoped.commands.register({
        name: 'smartbudget',
        description: 'Show, pin, or audit this session\'s tool budget; opt-in Thunder adds a task ledger, capability menu, advisory lanes and advisory stop-loss.',
        input: { hint: 'stats | minimal | standard | full | auto | off | thunder on|off|status|budget <amount>|continue-once|continue|replan|stop|outcome <state>|engine <name> on|off' },
        handler(invocation) {
          return commandHandler(invocation)
        },
      }), 'dsh-smart-budget: /smartbudget')
    })
  } catch (error) {
    warn(`command registration failed: ${String(error)}`)
  }

  if (config.log) {
    warn(`loaded; mode=${config.mode} initialTier=${config.initialTier} gate=${gateRegistered}`)
  }
}

/**
 * Test surface. The host reads only `apply`, `inject` and `Config`; these are
 * exported so the offline benchmark drives the real classifier instead of a
 * reimplementation that could drift away from shipped behaviour.
 */
export const __testing = {
  classify,
  normalizeConfig,
  buildMatchers,
  buildKeywords,
  groupOf,
  estimateTokens,
  looksToolFree,
  ruleEffort,
  buildHintPrompt,
  parseHintAnswer,
  readAllowChatPreference,
  writeAllowChatPreference,
  pickEffort,
  effortWithToolFloor,
  TIER_ORDER,
  EFFORT_ORDER,
  readAutoPreference,
  writeAutoPreference,
  autoSettingsFile,
  verdictFromGroups,
  normalizePricing,
  normalizeJudgePricing,
  normalizeUsage,
  extractUsage,
  estimateUsageText,
  judgeCost,
  normalizeJudgeText,
  hashText,
  judgeCacheKey,
  effortJudgePolicySnapshotFor,
  judgeInputTokenBound,
  judgeCallCostBound,
  estimateContextTokens,
  computeSwitchDecision,
  CACHE_POLICIES,
  DEFAULT_PRICING,
  DEFAULT_PAYBACK_TURNS,
}
