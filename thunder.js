/**
 * Thunder — experimental, opt-in task-cost autopilot for dsh-smart-budget.
 *
 * This module is deliberately dependency-free: it holds the policy state
 * machine and the one ledger that the tool-menu, advisor lanes, stop-loss and
 * budget controls all write to. The host wiring lives in index.js.
 *
 * Nothing here talks to a model or to the network. A "pause" is an advisory
 * state change unless the host exposes a safe public way to stop a step; the
 * current host audit says it does not (docs/THUNDER_API_AUDIT.md).
 */

export const THUNDER_VERSION = '1.0.0-thunder.1'

export const DEFAULT_THUNDER_CONFIG = Object.freeze({
  enabled: false,
  engines: Object.freeze({ menu: true, lanes: true, stopLoss: true }),
  taskBudgetCny: 0.5,
  ledgerLimit: 40,
  menu: Object.freeze({
    minTools: 6,
    maxLoadedTools: 8,
    maxLoadPerCall: 4,
    searchLimit: 8,
    catalogMaxChars: 1200,
  }),
  lanes: Object.freeze({ maxLanes: 3, ttlTurns: 12, maxCapsuleChars: 600 }),
  cacheGuard: Object.freeze({
    enabled: true,
    dropRatio: 0.5,
    minBaselineHitRate: 0.5,
    minContextTokens: 1024,
  }),
  stopLoss: Object.freeze({
    repeatedSignatureWarn: 2,
    repeatedSignaturePause: 3,
    sameErrorWarn: 2,
    sameErrorPause: 3,
    noProgressWarn: 2,
    noProgressPause: 3,
    budgetWarnRatio: 0.8,
    budgetPauseRatio: 1,
  }),
})

const intAtLeast = (value, fallback, min) => (
  Number.isFinite(value) && value >= min ? Math.floor(value) : fallback
)
const finiteAtLeast = (value, fallback, min) => (
  Number.isFinite(value) && value >= min ? value : fallback
)
const ratio = (value, fallback) => (
  Number.isFinite(value) && value > 0 && value <= 1 ? value : fallback
)

/** Normalize additive Thunder config. Defaults keep Thunder completely off. */
export function normalizeThunderConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const enginesRaw = input.engines && typeof input.engines === 'object' ? input.engines : {}
  const menuRaw = input.menu && typeof input.menu === 'object' ? input.menu : {}
  const lanesRaw = input.lanes && typeof input.lanes === 'object' ? input.lanes : {}
  const cacheRaw = input.cacheGuard && typeof input.cacheGuard === 'object' ? input.cacheGuard : {}
  const stopRaw = input.stopLoss && typeof input.stopLoss === 'object' ? input.stopLoss : {}
  const d = DEFAULT_THUNDER_CONFIG
  return {
    enabled: input.enabled === true,
    engines: {
      menu: enginesRaw.menu !== false,
      lanes: enginesRaw.lanes !== false,
      stopLoss: enginesRaw.stopLoss !== false,
    },
    taskBudgetCny: finiteAtLeast(input.taskBudgetCny, d.taskBudgetCny, 0),
    ledgerLimit: intAtLeast(input.ledgerLimit, d.ledgerLimit, 4),
    menu: {
      minTools: intAtLeast(menuRaw.minTools, d.menu.minTools, 0),
      maxLoadedTools: intAtLeast(menuRaw.maxLoadedTools, d.menu.maxLoadedTools, 1),
      maxLoadPerCall: intAtLeast(menuRaw.maxLoadPerCall, d.menu.maxLoadPerCall, 1),
      searchLimit: intAtLeast(menuRaw.searchLimit, d.menu.searchLimit, 1),
      catalogMaxChars: intAtLeast(menuRaw.catalogMaxChars, d.menu.catalogMaxChars, 120),
    },
    lanes: {
      maxLanes: intAtLeast(lanesRaw.maxLanes, d.lanes.maxLanes, 1),
      ttlTurns: intAtLeast(lanesRaw.ttlTurns, d.lanes.ttlTurns, 0),
      maxCapsuleChars: intAtLeast(lanesRaw.maxCapsuleChars, d.lanes.maxCapsuleChars, 80),
    },
    cacheGuard: {
      enabled: cacheRaw.enabled !== false,
      dropRatio: ratio(cacheRaw.dropRatio, d.cacheGuard.dropRatio),
      minBaselineHitRate: ratio(cacheRaw.minBaselineHitRate, d.cacheGuard.minBaselineHitRate),
      minContextTokens: intAtLeast(cacheRaw.minContextTokens, d.cacheGuard.minContextTokens, 0),
    },
    stopLoss: {
      repeatedSignatureWarn: intAtLeast(stopRaw.repeatedSignatureWarn, d.stopLoss.repeatedSignatureWarn, 1),
      repeatedSignaturePause: intAtLeast(stopRaw.repeatedSignaturePause, d.stopLoss.repeatedSignaturePause, 1),
      sameErrorWarn: intAtLeast(stopRaw.sameErrorWarn, d.stopLoss.sameErrorWarn, 1),
      sameErrorPause: intAtLeast(stopRaw.sameErrorPause, d.stopLoss.sameErrorPause, 1),
      noProgressWarn: intAtLeast(stopRaw.noProgressWarn, d.stopLoss.noProgressWarn, 1),
      noProgressPause: intAtLeast(stopRaw.noProgressPause, d.stopLoss.noProgressPause, 1),
      budgetWarnRatio: ratio(stopRaw.budgetWarnRatio, d.stopLoss.budgetWarnRatio),
      budgetPauseRatio: finiteAtLeast(stopRaw.budgetPauseRatio, d.stopLoss.budgetPauseRatio, 0.1),
    },
  }
}

export const DEFAULT_THUNDER = DEFAULT_THUNDER_CONFIG

function canonicalSignatureValue(value, seen) {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : '"[non-finite]"'
  if (typeof value === 'bigint') return JSON.stringify(String(value))
  if (typeof value !== 'object') return '"[unserializable]"'
  if (seen.has(value)) return '"[circular]"'
  seen.add(value)
  let out
  if (Array.isArray(value)) {
    out = `[${value.map((item) => canonicalSignatureValue(item, seen)).join(',')}]`
  } else {
    const pairs = []
    for (const key of Object.keys(value).sort()) {
      const item = value[key]
      if (item === undefined) continue
      pairs.push(`${JSON.stringify(key)}:${canonicalSignatureValue(item, seen)}`)
    }
    out = `{${pairs.join(',')}}`
  }
  seen.delete(value)
  return out
}

/** Deterministic one-line tool signature; arguments never enter the UI ledger. */
export function toolSignature(name, args) {
  let serialized
  try { serialized = canonicalSignatureValue(args ?? null, new Set()) } catch { serialized = '[unserializable]' }
  const input = `${typeof name === 'string' ? name : ''}\u0000${serialized}`
  // FNV-1a, hex. Collisions are harmless here: it only decides whether two
  // consecutive calls look identical to the repeated-call signal.
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `sig-${h.toString(16).padStart(8, '0')}`
}

/** Redact obvious secrets and private absolute paths from any model-facing text. */
export function sanitizeMenuText(text, maxChars = 160) {
  let value = String(text ?? '').replace(/\s+/g, ' ').trim()
  value = value
    .replace(/(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, '[redacted]')
    .replace(/\b(?:sk|pk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\b[A-Z]:\\(?:Users|Documents|AppData)\\[^\s"']+/gi, '[local-path]')
    .replace(/(?:^|\s)(?:~|\.)?\/(?:home|Users|root)\/[^\s"']+/g, (match) => (match.startsWith(' ') ? ' [local-path]' : '[local-path]'))
    .replace(/\b(?:api[_-]?key|token|password|secret)\s*[:=]\s*[^\s,;]+/gi, '[redacted]')
  if (value.length > maxChars) value = `${value.slice(0, Math.max(0, maxChars - 1))}…`
  return value
}

function compactList(value, limit) {
  if (!Array.isArray(value)) return []
  return value
    .filter((item) => item !== null && item !== undefined && String(item).trim() !== '')
    .map((item) => String(item).trim())
    .slice(0, limit)
}

/**
 * Deterministically assemble a bounded handoff capsule from facts the caller
 * already has. It never invents a fact and never calls a model. Unknown or
 * empty fields are omitted rather than guessed.
 */
export function buildHandoffCapsule(input, maxChars = 600) {
  const source = input && typeof input === 'object' ? input : {}
  const limit = Math.max(80, Number.isFinite(maxChars) ? Math.floor(maxChars) : 600)
  const sections = []
  const add = (title, value) => {
    if (typeof value === 'string' && value.trim() !== '') sections.push(`${title}: ${sanitizeMenuText(value, limit)}`)
  }
  add('目标', source.goal)
  const constraints = compactList(source.constraints, 4)
  if (constraints.length > 0) sections.push(`约束: ${constraints.map((x) => sanitizeMenuText(x, 80)).join('; ')}`)
  const facts = compactList(source.facts, 5)
  if (facts.length > 0) sections.push(`已确认事实: ${facts.map((x) => sanitizeMenuText(x, 100)).join('; ')}`)
  const files = compactList(source.files, 6)
  if (files.length > 0) sections.push(`关键文件: ${files.map((x) => sanitizeMenuText(x, 100)).join('; ')}`)
  const tests = compactList(source.tests, 4)
  if (tests.length > 0) sections.push(`最近测试: ${tests.map((x) => sanitizeMenuText(x, 100)).join('; ')}`)
  const pending = compactList(source.pending, 4)
  if (pending.length > 0) sections.push(`未完成: ${pending.map((x) => sanitizeMenuText(x, 100)).join('; ')}`)
  if (sections.length === 0) sections.push('目标: 未提供经确认的交接信息')
  let capsule = sections.join('\n')
  if (capsule.length > limit) capsule = `${capsule.slice(0, limit - 1)}…`
  return {
    text: capsule,
    chars: capsule.length,
    maxChars: limit,
    source: 'local-deterministic',
    modelUsed: false,
    truncated: sections.join('\n').length > limit,
  }
}

/**
 * Soft budget reservation outside Thunder: these helpers describe pure menu
 * output/formatting. The host adapter owns the actual restrict() call.
 */
export function buildToolMenuDirectory(tools, options = {}) {
  const list = Array.isArray(tools) ? tools : []
  const limit = Math.max(1, Number.isFinite(options.limit) ? Math.floor(options.limit) : 40)
  const offset = Math.max(0, Number.isFinite(options.offset) ? Math.floor(options.offset) : 0)
  const maxChars = Math.max(120, Number.isFinite(options.maxChars) ? Math.floor(options.maxChars) : 1200)
  const groupFilter = typeof options.group === 'string' && options.group !== '' ? options.group : ''
  const filtered = groupFilter === '' ? list : list.filter((tool) => tool.group === groupFilter)
  const entries = []
  let chars = 0
  let index = offset
  for (; index < filtered.length && entries.length < limit; index++) {
    const tool = filtered[index]
    const entry = {
      name: String(tool.name),
      group: tool.group === undefined ? 'other' : String(tool.group),
      about: sanitizeMenuText(tool.description, 100),
      tokens: Math.max(0, Math.round(Number(tool.tokens) || 0)),
      loaded: tool.loaded === true,
    }
    // A one-line entry only. There is intentionally no parameters/schema field.
    const line = `${entry.name} [${entry.group}] ~${entry.tokens}t ${entry.about}`.slice(0, 220)
    if (entries.length > 0 && chars + line.length + 1 > maxChars) break
    entries.push(entry)
    chars += line.length + 1
  }
  return {
    entries,
    total: filtered.length,
    offset,
    nextOffset: index < filtered.length ? index : null,
    truncated: index < filtered.length,
    chars,
    maxChars,
  }
}

/** Local registry search only: no model, no network, no schema echo. */
export function searchToolDirectory(tools, query, options = {}) {
  const list = Array.isArray(tools) ? tools : []
  const limit = Math.max(1, Number.isFinite(options.limit) ? Math.floor(options.limit) : 8)
  const q = String(query ?? '').toLowerCase().trim()
  if (q === '') return { matches: [], query: '' }
  const terms = q.split(/\s+/).filter(Boolean).slice(0, 8)
  const scored = []
  for (const tool of list) {
    const name = String(tool.name ?? '')
    const lowerName = name.toLowerCase()
    const desc = String(tool.description ?? '').toLowerCase()
    const group = String(tool.group ?? '').toLowerCase()
    let score = 0
    for (const term of terms) {
      if (lowerName === term) score += 12
      else if (lowerName.includes(term)) score += 7
      if (group === term) score += 4
      else if (group.includes(term)) score += 2
      if (desc.includes(term)) score += 3
    }
    // If there are several terms, prefer entries that mention more of them.
    if (score > 0) {
      const matchedTerms = terms.filter((term) => lowerName.includes(term) || desc.includes(term) || group.includes(term)).length
      score += matchedTerms * 2
      scored.push({ tool, score })
    }
  }
  scored.sort((a, b) => b.score - a.score || String(a.tool.name).localeCompare(String(b.tool.name)))
  return {
    query: q,
    matches: scored.slice(0, limit).map(({ tool }) => ({
      name: String(tool.name),
      group: tool.group === undefined ? 'other' : String(tool.group),
      about: sanitizeMenuText(tool.description, 100),
      tokens: Math.max(0, Math.round(Number(tool.tokens) || 0)),
    })),
  }
}

/** Closest existing tool names, used when the model asks for an unknown one. */
export function nearestToolNames(tools, wanted, limit = 3) {
  const names = (Array.isArray(tools) ? tools : []).map((tool) => String(tool.name))
  const q = String(wanted ?? '').toLowerCase()
  const score = (name) => {
    const n = name.toLowerCase()
    if (n === q) return 100
    if (n.startsWith(q) || q.startsWith(n)) return 60
    const pieces = q.split(/[_\-\s]+/).filter(Boolean)
    let s = 0
    for (const piece of pieces) if (n.includes(piece)) s += 8
    for (let i = 0; i < q.length; i++) if (n.includes(q[i])) s += 0.1
    return s
  }
  return names.map((name) => ({ name, score: score(name) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((item) => item.name)
}

/**
 * Choose between the thin menu and the legacy group plan. The choice is made
 * from the actual registry size/cost and the configured static prices, not
 * from a wish to use the new feature. Small profiles stay on groups.
 */
export function evaluateMenuStrategy(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const tools = Array.isArray(opts.tools) ? opts.tools : []
  const config = normalizeThunderConfig(opts.config)
  const pricing = opts.pricing && typeof opts.pricing === 'object' ? opts.pricing : {}
  const hit = finiteAtLeast(pricing.cacheHitPerM, 0.2, 0)
  const output = finiteAtLeast(pricing.outputPerM, 3, 0)
  const paybackTurns = finiteAtLeast(opts.paybackTurns, 8, 0)
  const toolsTotal = tools.length
  const schemaTokens = tools.reduce((sum, tool) => sum + Math.max(0, Number(tool.tokens) || 0), 0)
  // Tools marked alwaysVisible (for example a PTC root / configured neverHide)
  // stay in the request in both modes, so their schema is not a menu saving.
  const hideableSchemaTokens = tools.reduce((sum, tool) => (
    tool?.alwaysVisible === true ? sum : sum + Math.max(0, Number(tool?.tokens) || 0)
  ), 0)
  // The router tool itself is a real schema in the request. Count it against
  // the menu's saving so a tiny catalog cannot look profitable by ignoring the
  // price of the menu entry point.
  const menuSchemaTokens = finiteAtLeast(opts.menuSchemaTokens, 0, 0)
  const netSchemaTokens = hideableSchemaTokens - menuSchemaTokens
  // A menu round-trip needs at least one small model answer (the catalog/search
  // or load call). This is an estimate in the same currency used by the
  // static price table; actual main usage is settled separately.
  const extraStepEstimateTokens = finiteAtLeast(opts.extraStepEstimateTokens, 160, 0)
  const extraStepEstimateCny = extraStepEstimateTokens * output / 1e6
  const directSavingsCny = Math.max(0, netSchemaTokens) * hit * Math.max(1, paybackTurns) / 1e6
  let mode = 'menu'
  let reason = 'ok'
  if (opts.enabled !== true) { mode = 'off'; reason = 'thunder-off' }
  else if (opts.engineOn !== true) { mode = 'group-fallback'; reason = 'menu-engine-off' }
  else if (opts.ptcOnly === true) { mode = 'group-fallback'; reason = 'ptc-only' }
  else if (toolsTotal < config.menu.minTools) { mode = 'group-fallback'; reason = 'too-few-tools' }
  else if (hideableSchemaTokens <= 0) { mode = 'group-fallback'; reason = 'no-schema-savings' }
  else if (netSchemaTokens <= 0) { mode = 'group-fallback'; reason = 'menu-overhead-exceeds-savings' }
  else if (extraStepEstimateCny >= directSavingsCny) { mode = 'group-fallback'; reason = 'menu-overhead-exceeds-savings' }
  return {
    mode,
    reason,
    toolsTotal,
    schemaTokens,
    hideableSchemaTokens,
    menuSchemaTokens,
    netSchemaTokens,
    directSavingsCny,
    extraStepEstimateTokens,
    extraStepEstimateCny,
    minTools: config.menu.minTools,
    source: 'character-estimate+static-price',
    applied: mode === 'menu',
  }
}

/**
 * Minimal offline lane simulator used by benchmark I. It is a model, not a
 * claim about the host: lanes keep their own append-only prefix and cache TTL.
 */
export function simulateLaneRouting(input = {}) {
  const turns = Array.isArray(input.turns) ? input.turns : []
  const pricing = {
    currency: typeof input.pricing?.currency === 'string' ? input.pricing.currency : 'CNY',
    cacheHitPerM: finiteAtLeast(input.pricing?.cacheHitPerM, 0.2, 0),
    cacheMissPerM: finiteAtLeast(input.pricing?.cacheMissPerM, 2, 0),
    cacheWritePerM: finiteAtLeast(input.pricing?.cacheWritePerM, 2, 0),
    outputPerM: finiteAtLeast(input.pricing?.outputPerM, 3, 0),
  }
  const maxLanes = intAtLeast(input.maxLanes, 3, 1)
  const ttlTurns = intAtLeast(input.ttlTurns, 12, 0)
  const capsuleTokens = finiteAtLeast(input.capsuleTokens, 80, 0)
  const strategies = ['dynamic', 'safe', 'lane']
  const results = {}
  for (const strategy of strategies) {
    let lanes = []
    let schema = null
    let safeSchema = null
    let total = 0
    let hit = 0
    let miss = 0
    let switches = 0
    let handoffs = 0
    const rows = []
    for (let index = 0; index < turns.length; index++) {
      const turn = turns[index] || {}
      const context = finiteAtLeast(turn.contextTokens, 0, 0)
      const schemaTokens = finiteAtLeast(turn.schemaTokens, 0, 0)
      const outputTokens = finiteAtLeast(turn.outputTokens, 0, 0)
      let inputTokens = context + schemaTokens
      let cacheRead = 0
      let cachedPrefix = 0
      if (strategy === 'safe') {
        if (safeSchema === null) safeSchema = schemaTokens
        inputTokens = context + safeSchema
        cachedPrefix = index === 0 ? 0 : Math.max(0, inputTokens - 200)
      } else if (strategy === 'dynamic') {
        if (schema === null || schema !== schemaTokens) {
          if (schema !== null) switches += 1
          schema = schemaTokens
          cachedPrefix = 0
        } else cachedPrefix = index === 0 ? 0 : Math.max(0, inputTokens - 200)
      } else {
        const topic = String(turn.topic ?? '')
        const live = lanes.filter((lane) => index - lane.lastUsed <= ttlTurns && lane.topic === topic)
        let lane = live.sort((a, b) => b.lastUsed - a.lastUsed)[0]
        if (lane) {
          cachedPrefix = lane.prefix
          lane.prefix = Math.max(0, context - 200) + schemaTokens + Math.min(capsuleTokens, lane.prefix)
          lane.lastUsed = index
        } else {
          if (lanes.length >= maxLanes) lanes = lanes.sort((a, b) => a.lastUsed - b.lastUsed).slice(1)
          lane = { topic, schemaTokens, prefix: 0, lastUsed: index }
          lanes.push(lane)
          cachedPrefix = 0
          switches += 1
          handoffs += 1
          if (index > 0) inputTokens += capsuleTokens
        }
        schema = schemaTokens
      }
      cacheRead = Math.min(inputTokens, Math.max(0, cachedPrefix))
      const missTokens = Math.max(0, inputTokens - cacheRead)
      const cost = (cacheRead * pricing.cacheHitPerM + missTokens * Math.max(pricing.cacheMissPerM, pricing.cacheWritePerM) + outputTokens * pricing.outputPerM) / 1e6
      total += cost
      hit += cacheRead
      miss += missTokens
      rows.push({ turn: index, topic: turn.topic, inputTokens, cacheReadTokens: cacheRead, missTokens, cost, priceSource: 'static-price', simulated: true })
    }
    results[strategy] = {
      totalCny: total,
      inputTokens: hit + miss,
      cacheReadTokens: hit,
      cacheMissTokens: miss,
      cacheHitRate: hit + miss > 0 ? hit / (hit + miss) : 0,
      switches,
      handoffs,
      rows,
      simulated: true,
      source: 'offline-simulation',
    }
  }
  return {
    simulated: true,
    live: false,
    note: 'offline multi-prefix lane simulation only; no host branch API was available, no real session was switched',
    assumptions: { maxLanes, ttlTurns, capsuleTokens, pricing },
    strategies: results,
  }
}

/**
 * Per-session Thunder state. Kept plain-data so sessionView can serialize it.
 */
export function createThunderState(now = Date.now()) {
  return {
    taskSeq: 0,
    taskId: null,
    taskStartedAt: null,
    paused: false,
    stopped: false,
    pausedAt: null,
    pauseReason: null,
    pauseCount: 0,
    warnings: 0,
    graceSteps: 0,
    warnedReasons: {},
    lastProgressAt: null,
    progressCount: 0,
    task: {
      text: '',
      steps: 0,
      startedAt: now,
      mainSpent: 0,
      judgeSpent: 0,
      budgetLimit: 0,
      budgetGranted: 0,
      budgetWarned: false,
      outcome: 'unknown',
    },
    totals: { mainCny: 0, judgeCny: 0 },
    actualKeys: [],
    lastActual: null,
    signals: {
      lastSignature: null,
      repeatSignatureCount: 0,
      lastErrorSignature: null,
      sameErrorCount: 0,
      noProgressSteps: 0,
      lastFilesHash: null,
      lastTestPassed: null,
      lastTestFailed: null,
        seenEvidenceKeys: [],
        seenArtifacts: [],
        noProgressActive: false,
      },
    ledger: [],
    decisionSeq: 0,
    menu: {
      active: false,
      strategy: null,
      reason: null,
      schemaTokens: 0,
      loaded: [],
      calls: 0,
      catalogCalls: 0,
      searchCalls: 0,
      loadCalls: 0,
      dropCalls: 0,
      loadedTotal: 0,
      droppedTotal: 0,
      lastAction: null,
    },
    lanes: {
      mode: 'advisor',
      live: false,
      reason: 'no-public-branch-api',
      suggested: null,
      lastSuggestionAt: null,
      capsule: null,
    },
    // Observe real cache hit rate after an actual prefix-affecting change.
    // A drop latches automatic prefix changes; it never reverts the schema
    // (which would burn another rewrite) and never blocks the main model.
    cacheRegression: {
      tripped: false,
      locked: false,
      reason: null,
      at: null,
      trigger: null,
      baselineHitRate: null,
      afterHitRate: null,
      baselineContextTokens: null,
      lastHitRate: null,
      lastContextTokens: null,
      pending: false,
      pendingTrigger: null,
      pendingAt: null,
      changesObserved: 0,
    },
  }
}

function round12(value) {
  return Math.round((Number(value) || 0) * 1e12) / 1e12
}

function trimRing(array, limit) {
  while (array.length > limit) array.shift()
}

/**
 * Runtime object: one instance per apply(). All methods only mutate the
 * supplied per-agent state; the caller chooses which agents/sessions to pass.
 */
export class ThunderRuntime {
  constructor(options = {}) {
    this.config = normalizeThunderConfig(options.config)
    this.pricing = options.pricing && typeof options.pricing === 'object' ? options.pricing : { cacheHitPerM: 0.2, cacheMissPerM: 2, cacheWritePerM: 2, outputPerM: 3, currency: 'CNY' }
    this.judgePricing = options.judgePricing && typeof options.judgePricing === 'object' ? options.judgePricing : this.pricing
    this.now = typeof options.now === 'function' ? options.now : () => Date.now()
    this.enabled = options.enabled === true
    this.engineOverrides = {}
    this.maxLoadedToolsRuntime = this.config.menu.maxLoadedTools
  }

  setEnabled(value) {
    this.enabled = value === true
    return this.enabled
  }

  setEngine(name, value) {
    if (!['menu', 'lanes', 'stopLoss'].includes(name)) return undefined
    this.engineOverrides[name] = value === true
    return this.engineOverrides[name]
  }

  engineEnabled(name) {
    if (this.enabled !== true) return false
    if (this.config.engines[name] === false) return false
    return this.engineOverrides[name] !== false
  }

  createSession(now = this.now()) {
    const state = createThunderState(now)
    state.task.budgetLimit = this.config.taskBudgetCny
    return state
  }

  /** Reset task-scoped counters; cumulative totals and the ledger stay. */
  beginTask(state, { text = '', now = this.now() } = {}) {
    state.taskSeq = (state.taskSeq ?? 0) + 1
    state.taskId = `task-${state.taskSeq}`
    state.taskStartedAt = now
    state.paused = false
    state.stopped = false
    state.pausedAt = null
    state.pauseReason = null
    state.warnings = 0
    state.graceSteps = 0
    state.warnedReasons = {}
    state.lastProgressAt = null
    state.progressCount = 0
    state.task = {
      text: sanitizeMenuText(text, 120),
      steps: 0,
      startedAt: now,
      mainSpent: 0,
      judgeSpent: 0,
      budgetLimit: this.config.taskBudgetCny,
      budgetGranted: 0,
      budgetWarned: false,
      outcome: 'unknown',
    }
    state.signals = createThunderState(now).signals
    state.menu.calls = 0
    state.menu.catalogCalls = 0
    state.menu.searchCalls = 0
    state.menu.loadCalls = 0
    state.menu.dropCalls = 0
    state.menu.loadedTotal = 0
    state.menu.droppedTotal = 0
    state.lanes.suggested = null
    state.lanes.capsule = null
    this.recordDecision(state, {
      phase: 'preflight',
      action: 'lane.pick',
      choice: 'task.begin',
      reasonCodes: ['new-task'],
      applied: true,
      now,
    })
    return state.taskId
  }

  recordDecision(state, entry = {}) {
    if (this.config.ledgerLimit <= 0) return null
    const now = Number.isFinite(entry.now) ? entry.now : this.now()
    const estimates = entry.estimates && typeof entry.estimates === 'object' ? entry.estimates : {}
    const actual = entry.actual && typeof entry.actual === 'object' ? entry.actual : {}
    const decision = {
      decisionId: `thunder-${state.taskSeq ?? 0}-${(state.decisionSeq = (state.decisionSeq ?? 0) + 1)}`,
      taskId: state.taskId ?? 'task-0',
      at: now,
      phase: ['preflight', 'execute', 'settle'].includes(entry.phase) ? entry.phase : 'execute',
      action: typeof entry.action === 'string' ? entry.action : 'budget.settle',
      choice: entry.choice === undefined ? null : entry.choice,
      reasonCodes: Array.isArray(entry.reasonCodes) ? entry.reasonCodes.map(String).slice(0, 12) : [],
      estimates: {
        // Positive means schema shrank; negative records the schema cost of a
        // load (more visible tools). It is never clamped to a fake saving.
        savedSchemaTokens: Number.isFinite(Number(estimates.savedSchemaTokens))
          ? round12(Number(estimates.savedSchemaTokens)) : 0,
        extraStepEstimateCny: round12(estimates.extraStepEstimateCny),
        cachePenaltyCny: round12(estimates.cachePenaltyCny),
        judgeCostCny: round12(estimates.judgeCostCny),
        handoffCostCny: round12(estimates.handoffCostCny),
        // Projected money that has NOT been spent. Never subtracted from
        // actual spend or counted as saved cash.
        avoidedSpendEstimateCny: round12(estimates.avoidedSpendEstimateCny),
      },
      actual: {
        mainCny: round12(actual.mainCny),
        judgeCny: round12(actual.judgeCny),
        extraStepEstimateCny: round12(actual.extraStepEstimateCny),
        cachePenaltyCny: round12(actual.cachePenaltyCny),
      },
      source: typeof entry.source === 'string' ? entry.source : 'static-price',
      applied: entry.applied === true,
      outcome: ['succeeded', 'failed', 'paused', 'unknown'].includes(entry.outcome) ? entry.outcome : 'unknown',
      ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
    }
    state.ledger.push(decision)
    trimRing(state.ledger, this.config.ledgerLimit)
    return decision
  }

  /**
   * Settle actual usage exactly once per provider event/reservation. The
   * settlement entry is audit history; cumulative totals are updated only here.
   */
  recordUsage(state, { key, cost, kind = 'main', usage, source, now = this.now(), phase = 'settle' } = {}) {
    if (this.enabled !== true) return false
    if (!Number.isFinite(cost) || cost < 0) return false
    if (typeof key === 'string') {
      if (state.actualKeys.includes(key)) return false
      state.actualKeys.push(key)
      trimRing(state.actualKeys, 256)
    }
    if (!state.task || typeof state.task !== 'object') state.task = this.createSession(now).task
    if (kind === 'judge') {
      state.task.judgeSpent = round12((state.task.judgeSpent ?? 0) + cost)
      state.totals.judgeCny = round12((state.totals.judgeCny ?? 0) + cost)
    } else {
      state.task.mainSpent = round12((state.task.mainSpent ?? 0) + cost)
      state.totals.mainCny = round12((state.totals.mainCny ?? 0) + cost)
    }
    if (kind === 'main' && usage !== undefined) {
      this.observeCacheUsage(state, { usage, now })
    }
    state.lastActual = { at: now, kind, cost: round12(cost), source: source ?? (usage ? 'provider-usage' : 'static-price') }
    this.recordDecision(state, {
      phase,
      action: 'budget.settle',
      choice: kind,
      reasonCodes: [source ?? (usage ? 'provider-usage' : 'static-price')],
      actual: kind === 'judge' ? { judgeCny: cost } : { mainCny: cost },
      source: source ?? (usage ? 'provider-usage' : 'static-price'),
      applied: true,
      now,
    })
    if (this.engineEnabled('stopLoss')) this.evaluateBudget(state, { now })
    return true
  }

  budgetStatus(state) {
    const limit = Math.max(0, Number(state.task?.budgetLimit) || 0)
    const spent = round12((state.task?.mainSpent ?? 0) + (state.task?.judgeSpent ?? 0))
    const ratio = limit > 0 ? spent / limit : null
    return {
      currency: this.judgePricing.currency ?? this.pricing.currency ?? 'CNY',
      taskBudgetCny: limit,
      mainSpentCny: round12(state.task?.mainSpent ?? 0),
      judgeSpentCny: round12(state.task?.judgeSpent ?? 0),
      spentCny: spent,
      spent: spent,
      limit,
      remainingCny: round12(Math.max(0, limit - spent)),
      remaining: round12(Math.max(0, limit - spent)),
      pct: ratio,
      warnAt: this.config.stopLoss.budgetWarnRatio,
      warnRatio: this.config.stopLoss.budgetWarnRatio,
      pauseAt: this.config.stopLoss.budgetPauseRatio,
      pauseRatio: this.config.stopLoss.budgetPauseRatio,
      budgetGrantedCny: round12(state.task?.budgetGranted ?? 0),
      warned: state.task?.budgetWarned === true,
      overBudget: limit > 0 && spent >= limit * this.config.stopLoss.budgetPauseRatio - 1e-12,
      graceSteps: state.graceSteps ?? 0,
      source: 'estimate-or-settled-usage',
      advisoryOnly: true,
      note: '静态价表估算 + 可取得的主模型/judge usage 后结算；缓存重写与菜单额外步骤已体现在主模型 usage 里，不重复计费。',
    }
  }

  /**
   * Arm one post-change observation from the latest real main-model usage.
   * Without a baseline the next response only establishes one; never guess.
   */
  noteMenuChange(state, { trigger = 'menu.change', now = this.now() } = {}) {
    const g = state?.cacheRegression
    if (g === undefined || g === null || g.locked === true) return null
    if (this.config.cacheGuard.enabled !== true) return null
    g.changesObserved = (g.changesObserved ?? 0) + 1
    g.pending = true
    g.pendingTrigger = trigger
    g.pendingAt = now
    g.baselineHitRate = Number.isFinite(g.lastHitRate) ? g.lastHitRate : null
    g.baselineContextTokens = Number.isFinite(g.lastContextTokens) ? g.lastContextTokens : null
    return { ...g }
  }

  /**
   * Observe a real usage snapshot after a prefix-affecting change. The
   * threshold is relative to the saved baseline and requires a substantial
   * baseline context; a cold first request or tiny prompt cannot trip it.
   */
  observeCacheUsage(state, { usage, now = this.now() } = {}) {
    const g = state?.cacheRegression
    if (g === undefined || g === null) return null
    const total = Number.isFinite(usage?.totalInputTokens)
      ? usage.totalInputTokens
      : (usage?.cacheMissTokens ?? usage?.inputTokens ?? 0)
        + (usage?.cacheReadTokens ?? 0) + (usage?.cacheWriteTokens ?? 0)
    if (!Number.isFinite(total) || total <= 0) return null
    const read = Math.max(0, Number(usage?.cacheReadTokens) || 0)
    const hitRate = Math.min(1, read / total)
    g.lastHitRate = round12(hitRate)
    g.lastContextTokens = total
    if (g.pending !== true || g.locked === true) return null
    const baseline = g.baselineHitRate
    const baselineContext = g.baselineContextTokens
    const trigger = g.pendingTrigger
    g.pending = false
    g.pendingTrigger = null
    if (this.config.cacheGuard.enabled !== true || !Number.isFinite(baseline)
      || !Number.isFinite(baselineContext)) return null
    const guard = this.config.cacheGuard
    if (baseline < guard.minBaselineHitRate || baselineContext < guard.minContextTokens) return null
    if (hitRate > baseline * (1 - guard.dropRatio) + 1e-9) return null
    g.tripped = true
    g.locked = true
    g.reason = 'cache-hit-drop'
    g.at = now
    g.trigger = trigger ?? 'menu.change'
    g.baselineHitRate = baseline
    g.afterHitRate = g.lastHitRate
    g.baselineContextTokens = baselineContext
    if (state.lanes && typeof state.lanes === 'object') {
      state.lanes.locked = true
      state.lanes.suggested = null
    }
    const hitPrice = Math.max(0, Number(this.pricing.cacheHitPerM) || 0)
    const missPrice = Math.max(0, Number(this.pricing.cacheMissPerM) || Number(this.pricing.cacheWritePerM) || 0)
    const extraMissTokens = Math.min(total, Math.max(0, baseline * total - read))
    const estimatedPenalty = round12(extraMissTokens * Math.max(0, missPrice - hitPrice) / 1e6)
    this.recordDecision(state, {
      phase: 'settle',
      action: 'lane.park',
      choice: 'cacheRegression',
      reasonCodes: ['cacheRegression', 'cache-hit-drop', 'auto-prefix-change-locked'],
      estimates: { cachePenaltyCny: estimatedPenalty },
      actual: {},
      source: 'provider-usage',
      applied: false,
      outcome: 'unknown',
      detail: {
        trigger: g.trigger,
        baselineHitRate: round12(baseline),
        afterHitRate: g.lastHitRate,
        baselineContextTokens: baselineContext,
        afterContextTokens: total,
        dropRatio: guard.dropRatio,
        note: 'advisory latch only; main model was not paused and no schema was reverted',
      },
      now,
    })
    return { ...g }
  }

  /** Budget warn/pause thresholds; old warnings are debounced per task. */
  evaluateBudget(state, { now = this.now() } = {}) {
    if (this.enabled !== true || !this.engineEnabled('stopLoss')) return null
    const b = this.budgetStatus(state)
    if (b.limit <= 0) return null
    const ratio = b.pct ?? 0
    const inGrace = (state.graceSteps ?? 0) > 0
    // A single expensive response can jump from below warnAt straight past
    // pauseAt. Emit the near-limit warning first so the warning is never lost;
    // both records are capped per task and the pause still wins immediately.
    if (ratio >= b.warnAt - 1e-12 && state.task.budgetWarned !== true) {
      if (inGrace) return null
      state.task.budgetWarned = true
      state.warnings += 1
      this.recordDecision(state, {
        phase: 'execute',
        action: 'stop.warn',
        choice: 'task-budget-near-limit',
        reasonCodes: ['budget-warn-ratio', 'advisory-only'],
        detail: { spentCny: b.spentCny, limit: b.limit, ratio },
        applied: true,
        now,
      })
    }
    if (ratio >= b.pauseAt - 1e-12 && state.paused !== true && state.stopped !== true) {
      if (inGrace) return null
      return this.enterPause(state, 'task-budget-exhausted', {
        now,
        detail: { spentCny: b.spentCny, limit: b.limit, ratio },
        estimates: { avoidedSpendEstimateCny: 0 },
      })
    }
    return null
  }

  enterPause(state, reason, { now = this.now(), detail, estimates } = {}) {
    if (state.paused === true || state.stopped === true) return null
    state.paused = true
    state.pausedAt = now
    state.pauseReason = reason
    state.pauseCount = (state.pauseCount ?? 0) + 1
    return this.recordDecision(state, {
      phase: 'execute',
      action: 'stop.pause',
      choice: reason,
      reasonCodes: [reason, 'advisory-only', 'no-hard-pause-api'],
      estimates: estimates ?? {},
      ...(detail !== undefined ? { detail } : {}),
      // The host has no safe hard-pause API. This is a state-machine advisory,
      // not an enforced block; the UI and ledger must say so explicitly.
      applied: false,
      now,
    })
  }

  warn(state, reason, { now = this.now(), detail, estimates, action = 'stop.warn' } = {}) {
    state.warnings = (state.warnings ?? 0) + 1
    return this.recordDecision(state, {
      phase: 'execute',
      action,
      choice: reason,
      reasonCodes: [reason, 'advisory-only'],
      estimates: estimates ?? {},
      ...(detail !== undefined ? { detail } : {}),
      applied: true,
      outcome: 'unknown',
      now,
    })
  }

  resetSignalCounters(state) {
    state.warnings = 0
    state.warnedReasons = {}
    const s = state.signals
    s.repeatSignatureCount = 0
    s.lastSignature = null
    s.sameErrorCount = 0
    s.lastErrorSignature = null
    s.noProgressSteps = 0
    s.noProgressActive = false
    if (state.task) state.task.budgetWarned = false
  }

  grantBudget(state, amount, { reason = 'manual', now = this.now() } = {}) {
    const add = Math.max(0, Number(amount) || 0)
    if (add <= 0) return null
    state.task.budgetLimit = round12((state.task.budgetLimit ?? 0) + add)
    state.task.budgetGranted = round12((state.task.budgetGranted ?? 0) + add)
    return this.recordDecision(state, {
      phase: 'preflight',
      action: 'budget.grant',
      choice: reason,
      reasonCodes: ['user-grant', 'task-only'],
      detail: { amountCny: round12(add), newLimitCny: state.task.budgetLimit },
      applied: true,
      now,
    })
  }

  /** Explicit user/acceptance outcome; never inferred from "no error". */
  setOutcome(state, outcome, { reason = 'user-acceptance', now = this.now() } = {}) {
    if (!['succeeded', 'failed', 'unknown'].includes(outcome)) return null
    if (state.task) state.task.outcome = outcome
    return this.recordDecision(state, {
      phase: 'settle',
      action: 'task.outcome',
      choice: outcome,
      reasonCodes: [reason],
      applied: true,
      outcome,
      now,
    })
  }

  /**
   * User response to a pause. Modes:
   *  once  — clear old signal counters, allow one grace step;
   *  task  — clear counters, renew/grant one task budget if already exhausted;
   *  replan — clear counters, and grant if budget-caused;
   *  stop  — advisory stop while keeping session state (nothing is deleted).
   */
  continueTask(state, { mode = 'once', amount = 0, now = this.now() } = {}) {
    const allowed = ['once', 'task', 'replan', 'stop']
    if (!allowed.includes(mode)) return null
    if (mode === 'stop') {
      state.paused = false
      state.stopped = true
      state.graceSteps = 0
      return this.recordDecision(state, {
        phase: 'execute',
        action: 'stop.pause',
        choice: 'stop-and-keep-session',
        reasonCodes: ['user-stop', 'advisory-only', 'no-hard-pause-api'],
        applied: true,
        now,
      })
    }
    // Read these before clearing them: a user continue/replan is allowed to
    // grant a fresh task budget based on WHY the task paused, not on state we
    // have already wiped. The previous code checked the cleared values and
    // could resume with no budget at all.
    const pauseReasonBefore = state.pauseReason
    const wasBudgetPaused = pauseReasonBefore === 'task-budget-exhausted'
    const savedRepeat = pauseReasonBefore === 'repeated-tool-call' ? state.signals.lastSignature : null
    const savedError = pauseReasonBefore === 'same-error-signature' ? state.signals.lastErrorSignature : null
    state.paused = false
    state.stopped = false
    state.pausedAt = null
    state.pauseReason = null
    this.resetSignalCounters(state)
    const b = this.budgetStatus(state)
    const extra = Math.max(0, Number(amount) || 0)
    if (mode === 'once') {
      // One grace step: all counters reset (the first identical call counts
      // as 1), while retaining the stalled signature lets the system notice
      // immediately if the same loop resumes after the grace is spent.
      if (savedRepeat !== null) state.signals.lastSignature = savedRepeat
      if (savedError !== null) state.signals.lastErrorSignature = savedError
      state.graceSteps = 1
      // An explicit amount is a real user grant and stays available to the
      // rest of this task; the one-step grace by itself grants no money.
      if (extra > 0) this.grantBudget(state, extra, { reason: 'continue-once-grant', now })
      return this.recordDecision(state, {
        phase: 'execute',
        action: 'stop.continue',
        choice: 'continue-once',
        reasonCodes: ['user-continue', 'one-step-grace', ...(extra > 0 ? ['budget-granted'] : [])],
        applied: true,
        now,
      })
    }
    const exhausted = b.limit > 0 && b.spentCny >= b.limit * Math.max(0.1, b.pauseAt) - 1e-12
    const grant = extra > 0 ? extra : ((mode === 'task' || mode === 'replan') && (exhausted || wasBudgetPaused)
      ? this.config.taskBudgetCny : 0)
    if (grant > 0) this.grantBudget(state, grant, { reason: mode === 'replan' ? 'replan-grant' : 'continue-task', now })
    state.graceSteps = 0
    return this.recordDecision(state, {
      phase: 'execute',
      action: 'stop.continue',
      choice: mode === 'replan' ? 'replan' : 'continue-task',
      reasonCodes: [mode === 'replan' ? 'replan-requested' : 'user-continue', ...(grant > 0 ? ['budget-granted'] : [])],
      applied: true,
      now,
    })
  }

  /** Advance the no-new-evidence signal after a baseline has been observed. */
  advanceNoProgress(state, now = this.now()) {
    const s = state.signals
    const stop = this.config.stopLoss
    s.noProgressActive = true
    s.noProgressSteps += 1
    const n = s.noProgressSteps
    let warned = false
    let paused = false
    if (n >= stop.noProgressWarn) {
      const key = `no-progress:${state.taskSeq}`
      if (state.warnedReasons?.[key] !== true) {
        state.warnedReasons[key] = true
        this.warn(state, 'no-new-evidence', { now, detail: { count: n } })
        warned = true
      }
    }
    if (n >= stop.noProgressPause && (state.graceSteps ?? 0) <= 0 && state.paused !== true && state.stopped !== true) {
      this.enterPause(state, 'no-new-evidence', { now, detail: { count: n } })
      paused = true
    }
    return { warned, paused, count: n }
  }

  /** Called at pre-step. Advisory only; never throws or vetoes the host chain. */
  noteStep(state, { now = this.now() } = {}) {
    if (this.enabled !== true) return
    if (!state.task) state.task = this.createSession(now).task
    state.task.steps = (state.task.steps ?? 0) + 1
    if (this.engineEnabled('stopLoss')) this.evaluateBudget(state, { now })
    // Decrement after evaluation: the grace step itself must not be paused.
    if ((state.graceSteps ?? 0) > 0) state.graceSteps -= 1
  }

  /**
   * Observe a tool request (from the public tools/pre-execute hook). Repeated
   * identical name+arguments raise a warning then an advisory pause.
   */
  recordToolCall(state, { name, args, signature, now = this.now() } = {}) {
    if (this.enabled !== true || !this.engineEnabled('stopLoss')) return { warned: false, paused: false }
    const s = state.signals
    const sig = typeof signature === 'string' && signature !== '' ? signature : toolSignature(name, args)
    if (s.lastSignature === sig) s.repeatSignatureCount += 1
    else { s.lastSignature = sig; s.repeatSignatureCount = 1 }
    const c = s.repeatSignatureCount
    const stop = this.config.stopLoss
    let warned = false
    if (c >= stop.repeatedSignatureWarn) {
      const key = `repeat:${state.taskSeq}`
      if (state.warnedReasons[key] !== true) {
        state.warnedReasons[key] = true
        this.warn(state, 'repeated-tool-call', {
          now,
          detail: { signature: sig, count: c, next: '同一工具同参数重复，继续预计只增加成本' },
          estimates: { avoidedSpendEstimateCny: 0 },
        })
        warned = true
      }
    }
    let paused = false
    if (c >= stop.repeatedSignaturePause && (state.graceSteps ?? 0) <= 0 && state.paused !== true && state.stopped !== true) {
      this.enterPause(state, 'repeated-tool-call', {
        now,
        detail: { signature: sig, count: c, consecutive: true },
      })
      paused = true
    }
    return { warned, paused, count: c, signature: sig }
  }

  /** Reset progress counters after a verified new fact/evidence appears. */
  noteProgress(state, { now = this.now(), kind = 'evidence' } = {}) {
    if (this.enabled !== true) return
    state.progressCount = (state.progressCount ?? 0) + 1
    state.lastProgressAt = now
    const s = state.signals
    s.repeatSignatureCount = 0
    s.lastSignature = null
    s.sameErrorCount = 0
    s.lastErrorSignature = null
    s.noProgressSteps = 0
    s.noProgressActive = false
    if (state.warnedReasons) state.warnedReasons = {}
    void kind
  }

  /**
   * Observe a tool result/evidence snapshot (host adapter may call this when
   * it can read a result from a public event). `evidence` is optional: when
   * omitted, only an explicitly reported error signature can advance signals,
   * so a quiet legitimate command is never mistaken for no progress.
   */
  recordToolResult(state, info = {}) {
    if (this.enabled !== true || !this.engineEnabled('stopLoss')) return { progress: false, warned: false, paused: false }
    const now = Number.isFinite(info.now) ? info.now : this.now()
    const s = state.signals
    const stop = this.config.stopLoss
    let warned = false
    let paused = false
    let changedError = false
    if (typeof info.errorSignature === 'string' && info.errorSignature !== '') {
      if (s.lastErrorSignature === info.errorSignature) s.sameErrorCount += 1
      else {
        // A changed error is new evidence (the attempt learned something),
        // not another instance of the same failure. Reset the repeat count
        // and treat it as progress before recording the new signature.
        if (s.lastErrorSignature !== null) {
          changedError = true
          this.noteProgress(state, { now })
        }
        s.lastErrorSignature = info.errorSignature
        s.sameErrorCount = 1
      }
      if (s.sameErrorCount >= stop.sameErrorWarn) {
        const key = `error:${state.taskSeq}`
        if (state.warnedReasons?.[key] !== true) {
          state.warnedReasons[key] = true
          this.warn(state, 'same-error-signature', { now, detail: { count: s.sameErrorCount } })
          warned = true
        }
      }
      if (s.sameErrorCount >= stop.sameErrorPause && (state.graceSteps ?? 0) <= 0 && state.paused !== true && state.stopped !== true) {
        this.enterPause(state, 'same-error-signature', { now, detail: { count: s.sameErrorCount } })
        paused = true
      }
      return { progress: changedError, warned, paused, count: s.sameErrorCount }
    }
    s.sameErrorCount = 0
    s.lastErrorSignature = null
    let progress = false
    if (Array.isArray(info.evidenceKeys)) {
      for (const key of info.evidenceKeys) {
        const v = String(key)
        if (!s.seenEvidenceKeys.includes(v)) {
          s.seenEvidenceKeys.push(v)
          trimRing(s.seenEvidenceKeys, 64)
          progress = true
        }
      }
    }
    if (typeof info.filesHash === 'string' && info.filesHash !== '') {
      if (s.lastFilesHash !== null && s.lastFilesHash !== info.filesHash) progress = true
      s.lastFilesHash = info.filesHash
    }
    if (Array.isArray(info.artifactKeys)) {
      for (const key of info.artifactKeys) {
        const v = String(key)
        if (!s.seenArtifacts.includes(v)) { s.seenArtifacts.push(v); trimRing(s.seenArtifacts, 64); progress = true }
      }
    }
    const previousPassed = s.lastTestPassed
    const previousFailed = s.lastTestFailed
    if (Number.isFinite(info.testPassed)) {
      if (s.lastTestPassed !== null && info.testPassed > s.lastTestPassed) progress = true
      s.lastTestPassed = info.testPassed
    }
    if (Number.isFinite(info.testFailed)) {
      if (s.lastTestFailed !== null && info.testFailed < s.lastTestFailed) progress = true
      s.lastTestFailed = info.testFailed
    }
    if (progress) {
      this.noteProgress(state, { now })
      // Auditable success evidence: the same task observed failing tests and
      // now observes zero failures with more passing tests. "No error" alone
      // is never treated as success.
      if (Number.isFinite(info.testPassed) && Number.isFinite(info.testFailed)
        && info.testFailed === 0 && Number.isFinite(previousFailed) && previousFailed > 0
        && Number.isFinite(previousPassed) && info.testPassed > previousPassed) {
        this.setOutcome(state, 'succeeded', { reason: 'tests-red-to-green', now })
      }
      return { progress: true, warned: false, paused: false }
    }
    const hasEvidence = Array.isArray(info.evidenceKeys) || typeof info.filesHash === 'string'
      || Array.isArray(info.artifactKeys) || Number.isFinite(info.testPassed) || Number.isFinite(info.testFailed)
    if (hasEvidence) {
      const advanced = this.advanceNoProgress(state, now)
      warned = advanced.warned
      paused = advanced.paused
    }
    return { progress: false, warned, paused, noProgressSteps: s.noProgressSteps }
  }

  /** Serialisable human-facing snapshot (additive under sessionView.thunder). */
  view(state) {
    const budget = this.budgetStatus(state)
    const latest = state.ledger && state.ledger.length > 0 ? state.ledger[state.ledger.length - 1] : null
    return {
      version: THUNDER_VERSION,
      enabled: this.enabled === true,
      preset: this.enabled === true ? 'thunder' : 'balanced',
      engines: {
        menu: this.engineEnabled('menu'),
        lanes: this.engineEnabled('lanes'),
        stopLoss: this.engineEnabled('stopLoss'),
        lanesLevel: 'advisor',
        advisoryOnly: true,
        hardPauseSupported: false,
      },
      taskId: state.taskId,
      taskStartedAt: state.taskStartedAt,
      paused: state.paused === true && state.stopped !== true,
      stopped: state.stopped === true,
      pausedAt: state.pausedAt,
      pauseReason: state.pauseReason,
      pauseCount: state.pauseCount,
      warnings: state.warnings,
      graceSteps: state.graceSteps,
      lastProgressAt: state.lastProgressAt,
      progressCount: state.progressCount,
      steps: state.task?.steps ?? 0,
      outcome: state.task?.outcome ?? 'unknown',
      budget,
      // Keep the legacy schemaSavings notion separate from actual cash. The
      // avoided estimate is never included in spent or saved totals.
      avoidedSpendEstimateCny: 0,
      totals: { ...state.totals },
      lastActual: state.lastActual,
      menu: {
        ...state.menu,
        loaded: [...(state.menu?.loaded ?? [])],
        strategy: state.menu?.strategy ?? null,
      },
      lanes: {
        ...state.lanes,
        live: false,
        mode: 'advisor',
        enforced: false,
        note: '仅 advisor/离线模拟：当前宿主无公开会话分支 API，未实际切换车道。',
      },
      cacheRegression: { ...(state.cacheRegression ?? {}) },
      signals: {
        repeatSignatureCount: state.signals?.repeatSignatureCount ?? 0,
        sameErrorCount: state.signals?.sameErrorCount ?? 0,
        noProgressSteps: state.signals?.noProgressSteps ?? 0,
      },
      ledgerLimit: this.config.ledgerLimit,
      ledger: (state.ledger ?? []).map((entry) => ({ ...entry })),
      latestDecision: latest,
      controls: {
        continueOnce: 'thunder continue-once',
        continueTask: 'thunder continue',
        replan: 'thunder replan',
        stop: 'thunder stop',
        addBudget: 'thunder budget <amount>',
        backToSafe: 'thunder off',
      },
    }
  }
}

export const THUNDER_DEFAULTS = DEFAULT_THUNDER_CONFIG
