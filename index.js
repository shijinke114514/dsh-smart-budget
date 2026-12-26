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

/** The one tool this plugin registers. It is never hidden, so it is always a way back. */
const GATE_TOOL = 'smart_budget'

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
  },
  log: false,
}

export const inject = ['tools']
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
  return {
    currency: typeof input.currency === 'string' && input.currency.trim() !== ''
      ? input.currency.trim()
      : DEFAULT_PRICING.currency,
    cacheHitPerM: nonNegativeNumber(input.cacheHitPerM, DEFAULT_PRICING.cacheHitPerM),
    cacheMissPerM: nonNegativeNumber(input.cacheMissPerM, DEFAULT_PRICING.cacheMissPerM),
    outputPerM: nonNegativeNumber(input.outputPerM, DEFAULT_PRICING.outputPerM),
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
    paybackTurns,
    minSavingsTokens,
    repeatLimit,
    repeatExempt: Array.isArray(input.repeatExempt)
      ? input.repeatExempt.filter((name) => typeof name === 'string')
      : [...DEFAULT_REPEAT_EXEMPT],
    reasoning,
    autoPreset: input.autoPreset !== false,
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

/** Normalize the various provider usage shapes into one TokenUsage-like object. */
function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const inputRaw = firstFinite(
    raw.inputTokens, raw.promptTokens, raw.input_tokens, raw.prompt_tokens,
    raw.promptTokenCount, raw.inputTokenCount,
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
  if (inputRaw === undefined && outputRaw === undefined && total === undefined
    && cacheRead === undefined && cacheWrite === undefined) return undefined
  const extraCacheRead = cacheRead ?? 0
  const extraCacheWrite = cacheWrite ?? 0
  let input = inputRaw ?? 0
  // Some providers report prompt tokens as uncached only and expose cache hits
  // separately; in that case add them back to obtain total input tokens.
  let inputTokens
  if (inputRaw !== undefined) {
    inputTokens = extraCacheRead > input ? input + extraCacheRead + extraCacheWrite : input
  } else {
    inputTokens = extraCacheRead + extraCacheWrite
  }
  const outputTokens = outputRaw ?? 0
  return {
    inputTokens,
    outputTokens,
    totalTokens: total ?? (inputTokens + outputTokens),
    cacheReadTokens: extraCacheRead,
    cacheWriteTokens: extraCacheWrite,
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
  return {
    inputTokens: Math.max(0, Math.round(p / 3.5)),
    outputTokens: Math.max(0, Math.round(a / 3.5)),
    totalTokens: Math.max(0, Math.round(p / 3.5) + Math.round(a / 3.5)),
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
 *         + cacheWrite * cacheMissPerM
 *         + output * outputPerM) / 1e6
 * where missInput = max(0, inputTokens - cacheReadTokens - cacheWriteTokens).
 */
function judgeCost(rawUsage, rawPricing) {
  const usage = normalizeUsage(rawUsage) ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const pricing = normalizePricing(rawPricing)
  const inputTokens = usage.inputTokens
  const cacheReadTokens = Math.min(usage.cacheReadTokens, inputTokens)
  const cacheWriteTokens = Math.min(usage.cacheWriteTokens, Math.max(0, inputTokens - cacheReadTokens))
  const missTokens = Math.max(0, inputTokens - cacheReadTokens - cacheWriteTokens)
  const outputTokens = usage.outputTokens
  const cost = (
    missTokens * pricing.cacheMissPerM
    + cacheReadTokens * pricing.cacheHitPerM
    + cacheWriteTokens * pricing.cacheMissPerM
    + outputTokens * pricing.outputPerM
  ) / 1e6
  return {
    cost,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    missTokens,
    outputTokens,
    currency: pricing.currency,
  }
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

function judgeCacheKey(normalizedText, model) {
  return `${normalizedText}\u0000${model}`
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
 *   usage: a TokenUsage-shaped object (real usage wins when inputTokens > 0);
 *   messages/texts/text/chars: history text for the character fallback;
 *   schemaTokens: token cost of the OLD schema already in the prefix;
 *   systemTokens: extra system prompt tokens (default 0).
 * When usage.inputTokens is available it already includes the old schema, so
 * the result is max(usage.inputTokens, schemaTokens); otherwise the result is
 * round(chars / 3.5) + systemTokens + schemaTokens.
 */
function estimateContextTokens(input = {}) {
  const options = input && typeof input === 'object' ? input : {}
  const schemaTokens = nonNegativeNumber(Number(options.schemaTokens), 0)
  const systemTokens = nonNegativeNumber(Number(options.systemTokens), 0)
  const usage = normalizeUsage(options.usage)
  if (usage && usage.inputTokens > 0) return Math.round(Math.max(usage.inputTokens, schemaTokens))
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


  /** Per-agent gate state. Weak so a disposed agent is never a leak. */
  const states = new WeakMap()
  /** Agents seen through lifecycle events, for tools/change recomputation. */
  const live = new Set()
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
      if (typeof service.schemas === 'function') {
        const listed = service.schemas()
        if (Array.isArray(listed)) {
          return listed.map((entry) => {
            if (Array.isArray(entry)) return { name: entry[0], tokens: tokensFor(entry[1]) }
            return { name: entry?.name, tokens: tokensFor(entry) }
          }).filter((entry) => typeof entry.name === 'string')
        }
      }
    } catch { /* fall through */ }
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
  function ptcOnly() {
    const names = catalog().map((entry) => entry.name)
    return names.length === 1 && names[0] === 'run_code'
  }

  /** Names this visible-group set hides, restricted to tools that exist. */
  function denyFor(keep) {
    const never = config.neverHide.map(globToRegExp)
    const deny = []
    for (const entry of catalog()) {
      const name = entry.name
      if (name === GATE_TOOL) continue
      const group = groupOf(name, matchers)
      if (group === undefined) continue
      if (keep.has(group)) continue
      if (never.some((re) => re.test(name))) continue
      deny.push(name)
    }
    return deny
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

  /** Group a name -> cost map, for the human-readable report. */
  function summaryOf(names) {
    const groups = {}
    let tokens = 0
    for (const [name, cost] of names) {
      if (name === GATE_TOOL) continue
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
      if (entry.name === GATE_TOOL) continue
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
    if (state.visible === undefined) return
    applying = true
    try {
      const scoped = scopedTools(agent)
      if (typeof scoped?.restrict !== 'function') return
      const deny = denyFor(state.visible)
      // Only the deny list decides the projected schemas; the tier label must
      // not force a needless dispose/restrict cycle when it changes alone.
      const key = deny.slice().sort().join(',')
      if (state.key === key) return
      release(agent)
      // Measured while unrestricted, so the diff below is the real effect.
      const before = visibleSnapshot(agent)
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
        const after = visibleSnapshot(agent)
        if (before !== undefined && after !== undefined) {
          const hidden = new Map()
          for (const [name, cost] of before) if (!after.has(name)) hidden.set(name, cost)
          state.report = hidden
        } else {
          state.report = undefined
        }
        let total = 0
        const measured = state.report ?? plannedNames(state.visible)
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
        judgePricing: config.pricing,
        judgeLog: [],
        hintLog: [],
        judgeCacheHits: 0,
        effortJudgeCalls: 0,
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
    return entry
  }

  function judgeSummary(state) {
    const limit = config.reasoning.judgeLogLimit
    return {
      calls: state.judgeCalls,
      hintCalls: state.presetJudgeCalls,
      effortCalls: state.effortJudgeCalls,
      inputTokens: state.judgeInputTokens,
      cacheReadTokens: state.judgeCacheReadTokens,
      cacheWriteTokens: state.judgeCacheWriteTokens,
      outputTokens: state.judgeOutputTokens,
      totalTokens: state.judgeTotalTokens,
      cost: state.judgeCost,
      currency: config.pricing.currency,
      pricing: config.pricing,
      cacheHits: state.judgeCacheHits,
      maxJudgePerTurn: config.reasoning.maxJudgePerTurn,
      maxJudgePerSession: config.reasoning.maxJudgePerSession,
      cacheSize: config.reasoning.judgeCacheSize,
      log: state.judgeLog.slice(-limit),
      hintLog: state.hintLog.slice(-limit),
    }
  }

  function recordJudge(state, entry) {
    const pricing = config.pricing
    const usage = normalizeUsage({
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      cacheReadTokens: entry.cacheReadTokens,
      cacheWriteTokens: entry.cacheWriteTokens,
    }) ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 }
    const costing = judgeCost(usage, pricing)
    const full = {
      at: Date.now(),
      kind: 'effort',
      model: '',
      textHash: hashText(''),
      textChars: 0,
      inputTokens: usage.inputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      cost: costing.cost,
      currency: pricing.currency,
      durationMs: 0,
      cached: false,
      ok: true,
      usageSource: entry.usageSource ?? 'estimated',
      parseOk: undefined,
      ...entry,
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
    state.judgeCalls += 1
    state.judgeInputTokens += full.inputTokens
    state.judgeCacheReadTokens += full.cacheReadTokens
    state.judgeCacheWriteTokens += full.cacheWriteTokens
    state.judgeOutputTokens += full.outputTokens
    state.judgeTotalTokens += full.totalTokens
    state.judgeCost += full.cost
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
          savedTokens: 0,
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
      reindex(agent)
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

  /** One tiny call on the cheapest sibling model. Returns a tier or undefined. */
  async function askJudge(text, selection, state) {
    const llm = llmService()
    if (typeof llm?.stream !== 'function') {
      state.judgeLastError = 'llm service unavailable'
      return undefined
    }
    if ((state.judgeCalls ?? 0) >= config.reasoning.maxJudgePerSession) return undefined
    const model = await smallJudgeModel(selection.provider, state)
    if (model === undefined) return undefined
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
    recordJudge(state, {
      kind: 'effort',
      model,
      textHash: hashText(text),
      textChars: String(text).length,
      inputTokens: finalUsage.inputTokens,
      cacheReadTokens: finalUsage.cacheReadTokens,
      cacheWriteTokens: finalUsage.cacheWriteTokens,
      outputTokens: finalUsage.outputTokens,
      totalTokens: finalUsage.totalTokens,
      usageSource: usage === undefined ? 'estimated' : 'usage',
      durationMs: Date.now() - startedAt,
      ok: failure === undefined,
      error: failure === undefined ? undefined : String(failure?.message ?? failure).slice(0, 140),
      parseOk: parsed !== undefined,
    })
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
      const selection = selectionOf(agent)
      if (selection === undefined) return
      const declared = effortCache.get(effortKey(selection))
      if (declared === undefined || declared.length === 0) return
      const judged = await askJudge(text, selection, state)
      if (judged === undefined) return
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
    const previous = typeof state.lastEffortText === 'string' && state.lastEffortText !== text ? state.lastEffortText : ''
    const prompt = buildHintPrompt(text, { roster: available, groups, current, previous })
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
      totalTokens: finalUsage.totalTokens,
      usageSource: usage === undefined ? 'estimated' : 'usage',
      durationMs: Date.now() - startedAt,
      ok: failure === undefined,
      error: failure === undefined ? undefined : String(failure?.message ?? failure).slice(0, 140),
      parseOk: parsed !== undefined,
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

  /** Bounded LRU of judge results keyed by normalized text + model. */
  const hintCache = new Map()

  async function presetFromHint(sessionId, text) {
    if (!autoReasoning && !chatBranch) return { skipped: 'auto-off' }
    const agents = ctx.get?.('agents') ?? null
    const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
    if (agent === undefined || agent === null) return { skipped: 'no-agent' }
    const state = stateOf(agent)
    if (state.mode === 'off') return { skipped: 'off' }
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
    const cacheKey = model === undefined ? undefined : judgeCacheKey(normalized, model)
    if (cacheKey !== undefined && normalized === state.lastHintText && state.lastHintKey === cacheKey && state.lastHintDecision !== undefined) {
      decision = { ...state.lastHintDecision }
      cached = true
    } else if (cacheKey !== undefined && hintCache.has(cacheKey)) {
      const hit = hintCache.get(cacheKey)
      hintCache.delete(cacheKey)
      hintCache.set(cacheKey, hit)
      decision = { ...hit }
      cached = true
    } else if (model !== undefined) {
      if (state.judgeInFlight !== undefined) {
        // A newer draft supersedes the in-flight call: refund its per-turn
        // slot. The superseded call still counts in judgeCalls/cost.
        state.judgeCallsThisTurn = Math.max(0, state.judgeCallsThisTurn - 1)
        state.judgeInFlight = undefined
      }
      // Session-wide cap shared by the hint judge and the effort judge. Cache
      // replays above never reach this branch and never consume the budget.
      if (state.judgeCalls >= config.reasoning.maxJudgePerSession) {
        return { skipped: 'throttled', reason: 'maxJudgePerSession' }
      }
      const perTurn = config.reasoning.maxJudgePerTurn
      if (perTurn > 0 && state.judgeCallsThisTurn >= perTurn) {
        return { skipped: 'throttled', reason: 'maxJudgePerTurn' }
      }
      const token = ++state.judgeCallSeq
      state.judgeInFlight = token
      state.judgeCallsThisTurn += 1
      decision = await judgeHint(agent, normalized, state, { model })
      if (state.judgeInFlight === token) state.judgeInFlight = undefined
    } else {
      decision = await judgeHint(agent, normalized, state)
    }
    // The user kept typing while the model answered: this verdict is for an
    // older draft. A newer hint is on its way and decides instead.
    if (hintSeqBySession.get(sessionId) !== seq) return { skipped: 'stale' }
    if (cached) {
      state.judgeCacheHits += 1
      const entry = {
        at: Date.now(),
        kind: 'hint',
        model: model ?? '',
        textHash: hashText(normalized),
        textChars: normalized.length,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cost: 0,
        currency: config.pricing.currency,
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
    }
    // Explicit switches made while the previous turn was running land here,
    // before this turn's tool table is captured.
    if (config.cachePolicy === 'safe') await applyPendingManual(agent, state)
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
        void refineWithJudge(agent, text)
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
        ptcOnly() ? 'This session runs tools through run_code, where per-tool hiding does not apply.' : '',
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
          tracked.savedTokens += tracked.hiddenTokens ?? 0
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
        await observe(payload?.agent, payload?.messages)
      } catch (error) {
        warn(`pre-step classification failed: ${String(error)}`)
      }
      return typeof next === 'function' ? next() : undefined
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
            return {
              kind: 'deny',
              reason: `${name} is hidden in this session to save context tokens. Call ${GATE_TOOL} to reveal it — for example {"tier":"standard"} — then retry.`,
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
          try { reindex(agent) } catch (error) { warn(`recompute failed: ${String(error)}`) }
        }
      })
    }
    ctx.on('tools/change', () => { recompute() })
  } catch (error) {
    warn(`event registration failed: ${String(error)}`)
  }

  ctx.effect(() => () => {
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
    let chatBranchChanged = false
    if (autoReasoning && chatBranch) {
      chatBranch = false
      writeAllowChatPreference(false)
      chatBranchChanged = true
    }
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
              let sessionState
              if (sessionId !== '') {
                try {
                  const sessionAgent = agentOf(sessionId)
                  if (sessionAgent !== undefined && sessionAgent !== null) sessionState = stateOf(sessionAgent)
                } catch { /* ignore an unknown session */ }
              }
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
                paybackTurns: config.paybackTurns,
                minSavingsTokens: config.minSavingsTokens,
                judge: sessionState === undefined ? null : judgeSummary(sessionState),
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
    if (raw === 'off') {
      const beforeTier = state.tier
      const beforeVisible = state.visible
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
          `小模型判定开销 judge cost: ~${Math.round(state.judgeChars / 3.5)} tokens（累计，含输入与输出）`,
          `小模型计费 judge billing: ${judge.calls} calls (hint ${judge.hintCalls}) · input ${judge.inputTokens} tokens (cacheRead ${judge.cacheReadTokens}) · output ${judge.outputTokens} tokens · cost ${judge.cost.toFixed(6)} ${judge.currency}`,
          `judge cache hits: ${judge.cacheHits} · per-turn limit ${judge.maxJudgePerTurn} · per-session limit ${judge.maxJudgePerSession}`,
          `缓存策略 cache policy: ${config.cachePolicy}${state.cacheLocked === true ? ' (locked)' : ''} · switches ${state.switchCount} · blocked ${state.blockedSwitches} · deferred ${state.deferredSwitches}`,
          '',
          '估算按 schema 字符数 / 3.5 折算，用于比较多少，不等于真实账单；judge billing 优先使用模型返回的真实 usage。',
          'Usage: /smartbudget [stats] | minimal | standard | full | auto | off',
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
    if (ptcOnly()) lines.push('This session runs tools through run_code, where per-tool hiding does not apply.')
    lines.push(
      '',
      'Usage: /smartbudget [stats] | minimal | standard | full | auto | off',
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
    if (raw !== '' && raw !== 'stats' && config.cachePolicy === 'safe' && isTurnOpen(agent)) {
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
        description: 'Show, pin, or audit this session\'s tool budget (stats, minimal, standard, full, auto, off).',
        input: { hint: 'stats | minimal | standard | full | auto | off' },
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
  normalizeUsage,
  extractUsage,
  estimateUsageText,
  judgeCost,
  normalizeJudgeText,
  hashText,
  judgeCacheKey,
  estimateContextTokens,
  computeSwitchDecision,
  CACHE_POLICIES,
  DEFAULT_PRICING,
  DEFAULT_PAYBACK_TURNS,
}
