/* global window, fetch */
/**
 * Client half of dsh-smart-budget.
 *
 * Composer toolbar layout:
 *   [自动推理 switch] (order 25)  [聊天模式 switch] [判定 … chip ▸] (order 26)
 *
 * The plugin only styles its own `.tb-*` controls and compact control groups.
 * The host composer keeps ownership of its row, tools shelf, wrapping, hidden
 * state, native buttons, and file rail; nothing here flattens or overrides the
 * host's `_card`, `_row`, `_tools`, `_modes`, `_scroll`, or `_rail` layout.
 *
 * The host owns both switch values (persisted in a user-level file) and the
 * last judge decision, served on `/smart-budget/auto`: GET reads, POST
 * { auto: boolean } / { allowChat: boolean } writes, POST { sessionId, text }
 * is the typing hint for the judge. Plain lazy factory, no build step.
 */
window.__ModuleLoader__.load({
  id: 'dsh-smart-budget',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const ENDPOINT = '/smart-budget/auto'

    const CSS = [
      // Same metrics as the "AI 控制电脑" pill beside it (13px/500 on a 20px line box, 28px tall, 8px radius).
      '.tb-auto{display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;height:28px;padding:0 8px;margin:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;font-weight:500;line-height:20px;cursor:pointer;white-space:nowrap;flex:none}',
      '.tb-auto:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.tb-auto:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.tb-auto[disabled]{opacity:.55;cursor:default}',
      '.tb-auto-label{font-weight:500}',
      '.tb-auto-pill{position:relative;flex:none;width:22px;height:12px;border-radius:999px;background:var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));transition:background .15s ease}',
      '.tb-auto[aria-checked="true"] .tb-auto-pill{background:var(--dsw-alias-state-success-primary,#16a34a)}',
      '.tb-auto-knob{position:absolute;left:2px;top:2px;width:8px;height:8px;border-radius:50%;background:#fff;transition:transform .12s ease}',
      '.tb-auto[aria-checked="true"] .tb-auto-knob{transform:translateX(10px)}',
      // Plugin-owned control groups only. They are normal flow items in the
      // host's conversation.input.left slot, so the host controls wrapping,
      // hidden state, responsive gaps, and every native button's appearance.
      // The small pill metrics match the compact composer toolbar treatment.
      '.tb-controls{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px 6px;min-width:0;max-width:100%;vertical-align:middle}',
      '.tb-auto-control{flex:none}',
      '.tb-decision-controls .tb-auto-pill{width:18px;height:10px}',
      '.tb-decision-controls .tb-auto-knob{width:6px;height:6px}',
      '.tb-decision-controls .tb-auto[aria-checked="true"] .tb-auto-knob{transform:translateX(8px)}',
      '.tb-decision-controls .tb-dec{display:flex;min-width:0;max-width:100%}',
      '.tb-decision-controls .tb-dec>.tb-auto{min-width:0;max-width:100%}',
      '.tb-decision-controls .tb-dec .tb-auto-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.tb-dec{position:relative;display:inline-flex;align-items:center;flex:none}',
      '.tb-dec-panel{position:fixed;z-index:2147483000;max-width:calc(100vw - 16px);max-height:62vh;overflow:auto;box-sizing:border-box;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-1,#1e1e1e);border:1px solid var(--dsw-alias-border-l1,#444);box-shadow:0 8px 24px rgba(0,0,0,.35);color:var(--dsw-alias-label-primary,#eee);font-size:12px;line-height:1.55;text-align:left;white-space:normal;cursor:default}',
      '.tb-dec-panel:focus{outline:none}',
      '.tb-dec-row{display:flex;gap:8px;margin:2px 0}',
      '.tb-dec-k{flex:none;width:58px;color:var(--dsw-alias-label-secondary,#999)}',
      '.tb-dec-v{flex:1 1 auto;word-break:break-word}',
      '.tb-dec-think{margin:6px 0;padding:6px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));white-space:pre-wrap;word-break:break-word;max-height:180px;overflow:auto;font-size:11.5px}',
      '.tb-dec-hd{font-weight:600;margin-bottom:2px}',
      '.tb-dec-hint{color:var(--dsw-alias-label-secondary,#999);font-size:11px;margin-bottom:4px}',
      '.tb-dec-ol{margin:4px 0 0 16px;padding:0}',
      '.tb-dec-err{color:#f87171}',
      '.tb-dec-sum{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:6px 0 8px}',
      '.tb-dec-card{min-width:0;padding:6px 8px;border-radius:7px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06))}',
      '.tb-dec-card b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;line-height:19px;font-weight:600}',
      '.tb-dec-card span{display:block;margin-top:1px;color:var(--dsw-alias-label-secondary,#999);font-size:10.5px;line-height:14px}',
      '.tb-dec-yes{color:#4ade80}',
      '.tb-dec-no{color:#fbbf24}',
      '.tb-dec-group{display:inline-block;margin:1px 4px 1px 0;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.08));font-size:11px}',
      '.tb-dec-group.tb-dec-hidden{color:var(--dsw-alias-label-secondary,#999);background:transparent;border:1px dashed var(--dsw-alias-border-l1,#555)}',
      '.tb-dec-note{margin:3px 0 5px;color:var(--dsw-alias-label-secondary,#999);font-size:10.5px;line-height:15px}',
      '.tb-dec-sep{height:1px;margin:8px 0;background:var(--dsw-alias-border-l1,#444);opacity:.6}',
      '.tb-dec details{margin-top:7px}',
      '.tb-dec summary{cursor:pointer;color:var(--dsw-alias-label-secondary,#bbb);font-weight:600}',
      // Thunder section (inside the existing decision panel).
      '.tb-th-hd{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.tb-th-hd .tb-dec-hd{margin-bottom:0}',
      '.tb-th-badge{flex:none;padding:1px 7px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#444);font-size:10.5px;font-weight:600;line-height:16px}',
      '.tb-th-badge.tb-th-on{color:#fbbf24;border-color:rgba(251,191,36,.55);background:rgba(251,191,36,.08)}',
      '.tb-th-badge.tb-th-off{color:var(--dsw-alias-label-secondary,#aaa)}',
      '.tb-th-on-text{color:#fbbf24}',
      '.tb-th-btns{display:flex;flex-wrap:wrap;gap:6px;margin:5px 0}',
      '.tb-th-btn{flex:none;box-sizing:border-box;height:24px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1,rgba(128,128,128,.3)));border-radius:6px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.08));color:var(--dsw-alias-label-primary,#eee);font:inherit;font-size:11.5px;font-weight:500;line-height:18px;white-space:nowrap;cursor:pointer}',
      '.tb-th-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))}',
      '.tb-th-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#60a5fa);outline-offset:1px}',
      '.tb-th-btn:disabled{opacity:.5;cursor:default}',
      '.tb-th-btn.tb-th-primary{border-color:var(--dsw-alias-brand-primary,#60a5fa)}',
      '.tb-th-eng{margin:3px 0}',
      '.tb-th-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:3px 0}',
      '.tb-th-name{flex:1 1 auto;min-width:0;word-break:break-word}',
      '.tb-th-state{flex:none;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary,#999)}',
      '.tb-th-state.tb-th-yes{color:#4ade80}',
      '.tb-th-budget{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:5px 0}',
      '.tb-th-input{box-sizing:border-box;width:112px;height:24px;padding:0 6px;border:1px solid var(--dsw-alias-border-l1,#444);border-radius:6px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));color:inherit;font:inherit;font-size:11.5px;line-height:20px}',
      '.tb-th-input:disabled{opacity:.5}',
      '.tb-th-status{margin:4px 0;font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#bbb);word-break:break-word}',
      '.tb-th-status.tb-th-err{color:#f87171}',
      '.tb-th-warn{margin:5px 0;padding:5px 7px;border-radius:6px;border:1px solid rgba(251,191,36,.45);background:rgba(251,191,36,.08);color:#fbbf24;font-size:11.5px;line-height:1.5;word-break:break-word}',
      '.tb-th-entry{margin:5px 0;padding:5px 7px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));font-size:11px;line-height:1.45;word-break:break-word}',
      '.tb-th-entry-hd{font-weight:600;margin-bottom:1px}',
      '.tb-th-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px}',
      '.tb-th-ledger{margin-top:4px}',
      '.tb-th-ledger summary{cursor:pointer;color:var(--dsw-alias-label-secondary,#bbb);font-weight:600}',
    ].join('\n')

    function fetchJson(query, signal) {
      const init = { credentials: 'same-origin', headers: { accept: 'application/json' } }
      if (signal) init.signal = signal
      return fetch(ENDPOINT + (query || ''), init)
        .then(function (res) { return res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status)) })
    }

    function writePref(patch, signal) {
      const init = {
        method: 'POST',
        credentials: 'same-origin',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      }
      if (signal) init.signal = signal
      return fetch(ENDPOINT, init)
        .then(function (res) { return res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status)) })
    }

    // A request handle works even if AbortController is unavailable: the
    // effect-local `active` flags and per-session epochs still reject stale
    // completions without throwing.
    function createRequestHandle() {
      let controller = null
      if (typeof AbortController === 'function') {
        try { controller = new AbortController() } catch (error) { controller = null }
      }
      return { controller: controller, signal: controller ? controller.signal : undefined }
    }

    function abortHandle(handle) {
      if (!handle || !handle.controller) return
      try { handle.controller.abort() } catch (error) { /* already settled or unsupported */ }
    }

    function abortRequestRef(ref) {
      const handle = ref.current
      ref.current = null
      abortHandle(handle)
    }

    function documentIsHidden() {
      return typeof document !== 'undefined' && document.hidden === true
    }

    function onVisibilityChange(callback) {
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
        return function () {}
      }
      document.addEventListener('visibilitychange', callback)
      return function () {
        if (typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', callback)
      }
    }

    function focusElement(element) {
      if (!element || typeof element.focus !== 'function') return
      try { element.focus({ preventScroll: true }) } catch (error) {
        try { element.focus() } catch (ignored) { /* focus APIs unavailable */ }
      }
    }

    function isWithin(container, node) {
      return !!(container && node && typeof container.contains === 'function' && container.contains(node))
    }

    // Fixed portal position, recomputed whenever the anchor or its container
    // changes. Returns null when measurements/viewport are unavailable or the
    // anchor is fully outside the viewport.
    function panelPositionFor(anchor) {
      if (!anchor || typeof anchor.getBoundingClientRect !== 'function' || typeof window === 'undefined') return null
      const viewWidth = Number(window.innerWidth)
      const viewHeight = Number(window.innerHeight)
      if (!Number.isFinite(viewWidth) || !Number.isFinite(viewHeight) || viewWidth <= 16 || viewHeight <= 16) return null
      let rect
      try { rect = anchor.getBoundingClientRect() } catch (error) { return null }
      if (!rect) return null
      if (rect.bottom < 0 || rect.top > viewHeight || rect.right < 0 || rect.left > viewWidth) return null
      const width = Math.min(380, viewWidth - 16)
      const left = Math.min(Math.max(8, rect.left), Math.max(8, viewWidth - width - 8))
      const bottom = Math.max(8, viewHeight - rect.top + 8)
      return { position: 'fixed', left: left + 'px', bottom: bottom + 'px', width: width + 'px', zIndex: 2147483000 }
    }

    function samePanelPosition(a, b) {
      return !!(a && b && a.left === b.left && a.bottom === b.bottom && a.width === b.width && a.position === b.position && a.zIndex === b.zIndex)
    }

    const GROUP_LABELS = { search: '搜索', office: '办公', motion: '动效', desktop: '桌面', team: '团队', routine: '日常' }
    const TIER_LABELS = { full: '全量', standard: '标准', minimal: '极简' }
    const MODE_LABELS = { standard: '标准', ptc: 'PTC', cordis: '创造', minimal: '极简', 'ops-ptc': 'OPS(PTC)', chat: '聊天' }
    const ROUTING_LABELS = { auto: '自动路由', pinned: '固定档位', off: '已关闭' }
    const EFFORT_SOURCE_LABELS = { judge: '小模型判定', rule: '规则判定', forced: '手动锁定', default: '默认值' }
    const EFFORT_PLAIN = { minimal: '想得最少', low: '想得少', medium: '想得适中', high: '想得多', max: '想得最多', off: '不额外思考' }
    const EFFORT_SOURCE_PLAIN = { judge: '小帮手决定', rule: '本地规则决定', forced: '你手动锁定', default: '默认' }
    const ROUTING_PLAIN = { auto: '让插件自动选', pinned: '固定不改', off: '不自动改' }
    const SKIP_LABELS = {
      'auto-off': '自动推理开关已关',
      'chat-branch': '处于聊天模式',
      'judge-off': '小模型判定为 rules',
      'mode-off': '自动路由已关',
      'thunder-mode': 'Thunder 已接管决策，不调用旧小模型判定',
      'forced-effort': '推理等级已手动锁定',
      'safe-locked': '安全缓存已锁定，不再调用',
      'maxJudgePerSession': '达到全会话次数上限',
      'maxJudgePerTurn': '达到本轮次数上限',
      'judge-in-flight': '上一次判定还在运行',
      'cooldown': '冷却中',
      'maxJudgeCostPerSession': '达到小模型费用上限',
      'circuit-breaker': '已触发省钱熔断',
      'no-model': '没有可用的小模型',
      'stale': '草稿或状态已变，旧判定作废',
      'empty-text': '草稿为空',
    }

    function labelOf(table, key) {
      return key === null || key === undefined ? '—' : (table[key] || String(key))
    }

    function groupLabels(groups) {
      return (Array.isArray(groups) ? groups : []).map(function (g) { return GROUP_LABELS[g] || g })
    }

    function appliedSuffix(flag) {
      return flag === true ? ' · 已应用' : flag === false ? ' · 未应用（仅记录）' : ''
    }

    function clockOf(ms) {
      return ms ? new Date(ms).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
    }

    function plainMoney(currency, value, digits) {
      const n = Number(value)
      return currency + (Number.isFinite(n) ? n.toFixed(digits === undefined ? 4 : digits) : '—')
    }

    // ---------------------------------------------------------------------
    // Thunder (雷霆) helpers. Everything here is read from the /auto response;
    // missing fields become "未知" instead of invented zeros.
    // ---------------------------------------------------------------------

    const THUNDER_ACTION_LABELS = {
      'menu.load': '菜单加载',
      'menu.drop': '菜单回退',
      'menu.search': '菜单搜索',
      'menu.catalog': '菜单目录',
      'lane.pick': '车道建议',
      'lane.create': '车道建议',
      'budget.settle': '费用结算',
      'budget.grant': '追加预算',
      'stop.warn': '止损提示',
      'stop.pause': '止损暂停',
      'stop.continue': '继续 / 恢复',
      'task.outcome': '用户标记结果',
    }
    const THUNDER_STRATEGY_LABELS = { menu: '逐工具菜单（menu）', 'group-fallback': '回退分组路由（group-fallback）', off: '未启用（off）' }
    const THUNDER_REASON_LABELS = {
      ok: '可启用',
      'thunder-off': '雷霆已关闭',
      'menu-engine-off': '能力菜单引擎已关',
      'ptc-only': '仅 PTC 场景',
      'too-few-tools': '工具总数不足',
      'no-schema-savings': 'schema 无节省',
      'menu-overhead-exceeds-savings': '菜单预计开销超过节省',
      'manual-override': '手动预设/工具组覆盖',
      'manual-fallback': '手动回退',
      manual: '手动',
      strategy: '策略选择',
      'mode-off': '自动推理已关',
      'task-budget-near-limit': '任务预算接近上限',
      'task-budget-exhausted': '任务预算达到暂停阈值',
      'repeated-tool-call': '重复工具调用',
      'same-error-signature': '相同错误重复',
      'no-new-evidence': '连续无新证据',
      'budget-warn-ratio': '预算达到预警比例',
      'advisory-only': '仅提示（advisory）',
      'no-hard-pause-api': '无安全硬停 API',
      'new-task': '新任务',
      'user-grant': '用户追加预算',
      'task-only': '仅当前任务',
      'user-stop': '用户要求停止',
      'user-continue': '用户要求继续',
      'one-step-grace': '一步宽限',
      'replan-requested': '用户要求再规划',
      'budget-granted': '已追加预算',
      'user-command': '用户操作',
      'user-acceptance': '用户标记',
      'static-price': '静态价表估算',
      'provider-usage': '宿主 usage 实测',
    }
    const THUNDER_CHOICE_LABELS = {
      'menu.strategy': '按策略启用菜单',
      'task-budget-near-limit': '预算接近上限',
      'continue-once': '继续一次',
      'continue-task': '继续本任务',
      replan: '再规划',
      'stop-and-keep-session': '停止并保留会话',
      'user-command': '用户操作',
      'user-acceptance': '用户标记',
      main: '主模型',
      judge: 'judge',
    }
    const THUNDER_OUTCOME_LABELS = { succeeded: '成功', failed: '失败', unknown: '未知', paused: '已暂停' }
    const THUNDER_PAUSE_LABELS = {
      'task-budget-exhausted': '任务预算达到暂停阈值',
      'repeated-tool-call': '重复工具调用',
      'same-error-signature': '相同错误重复',
      'no-new-evidence': '连续无新证据',
      'user-stop': '用户要求停止',
      manual: '手动',
    }
    const THUNDER_SOURCE_LABELS = {
      'static-price': '静态价表估算（非宿主实测）',
      'provider-usage': '宿主 usage 实测',
      'character-estimate+static-price': '字符估算 + 静态价表估算',
    }

    function thunderNum(value) {
      if (typeof value === 'number') return Number.isFinite(value) ? value : null
      if (typeof value === 'string' && value.trim() !== '') {
        const n = Number(value)
        return Number.isFinite(n) ? n : null
      }
      return null
    }

    function thunderInt(value) {
      const n = thunderNum(value)
      return n === null ? '未知' : Math.round(n).toLocaleString('zh-CN')
    }

    function thunderMoney(value, symbol) {
      const n = thunderNum(value)
      if (n === null) return '未知'
      let text = (Math.round(n * 1e6) / 1e6).toFixed(6).replace(/0+$/, '')
      if (text.charAt(text.length - 1) === '.') text += '00'
      else if (/\.\d$/.test(text)) text += '0'
      return (symbol || '¥') + text
    }

    function thunderPct(value) {
      const n = thunderNum(value)
      return n === null ? '未知' : (n * 100).toFixed(1) + '%'
    }

    function thunderText(value) {
      return value === null || value === undefined || value === '' ? '未知' : String(value)
    }

    function thunderOutcomeText(value) {
      if (value === null || value === undefined || value === '') return '未知'
      return labelOf(THUNDER_OUTCOME_LABELS, value)
    }

    function thunderChoiceLabel(value) {
      if (value === null || value === undefined || value === '') return '—'
      const key = String(value)
      return THUNDER_CHOICE_LABELS[key] || THUNDER_REASON_LABELS[key] || key
    }

    function thunderReasons(codes) {
      if (!Array.isArray(codes) || codes.length === 0) return '—'
      return codes.map(function (code) { return labelOf(THUNDER_REASON_LABELS, code) }).join('、')
    }

    function thunderSchemaEstimate(value) {
      const n = thunderNum(value)
      if (n === null) return '未知'
      if (n < 0) return '多带 ' + Math.abs(n).toLocaleString('zh-CN') + ' tokens'
      return '少带 ' + n.toLocaleString('zh-CN') + ' tokens'
    }

    function thunderEnabledOf(state) {
      const p = state && state.thunderPolicy
      if (p && typeof p === 'object' && typeof p.enabled === 'boolean') return p.enabled === true
      const th = state && state.session && state.session.thunder
      return !!(th && typeof th === 'object' && th.enabled === true)
    }

    function thunderSymbolOf(state) {
      const p = state && state.thunderPolicy
      const th = state && state.session && state.session.thunder
      const currency = (p && typeof p.currency === 'string' && p.currency !== '')
        ? p.currency
        : (th && th.budget && typeof th.budget.currency === 'string' ? th.budget.currency : '')
      return currency === '' || currency === 'CNY' ? '¥' : currency + ' '
    }

    function thunderRow(key, k, v, cls) {
      return h('div', { key: key, className: 'tb-dec-row' + (cls ? ' ' + cls : '') },
        h('span', { className: 'tb-dec-k' }, k),
        h('span', { className: 'tb-dec-v' }, v))
    }

    function thunderLedgerEntry(entry, key, symbol) {
      const e = entry && typeof entry === 'object' ? entry : {}
      const estimates = e.estimates && typeof e.estimates === 'object' ? e.estimates : null
      const actual = e.actual && typeof e.actual === 'object' ? e.actual : null
      const estMoney = function (field) { return estimates === null ? '未知' : thunderMoney(estimates[field], symbol) }
      const actMoney = function (field) { return actual === null ? '未知' : thunderMoney(actual[field], symbol) }
      const appliedText = e.applied === true ? '已应用' : e.applied === false ? '未应用（仅记录）' : '未知'
      const appliedCls = e.applied === false ? 'tb-dec-no' : (e.applied === true ? 'tb-dec-yes' : undefined)
      return h('div', { key: key, className: 'tb-th-entry', 'data-thunder-entry': e.decisionId ? String(e.decisionId) : '' },
        h('div', { key: 'hd', className: 'tb-th-entry-hd' },
          (e.at ? clockOf(e.at) : '时间未知') + ' · ' + labelOf(THUNDER_ACTION_LABELS, e.action) + (e.phase ? ' · ' + String(e.phase) : ' · 阶段未知') + ' · ',
          h('span', { className: appliedCls }, appliedText),
          e.decisionId ? h('span', { className: 'tb-th-mono', style: { fontWeight: 400, opacity: .7 } }, ' · ' + String(e.decisionId)) : null),
        h('div', { key: 'reason', className: 'tb-dec-note', style: { margin: '1px 0' } },
          '选择：' + thunderChoiceLabel(e.choice) + ' · 原因：' + thunderReasons(e.reasonCodes) + ' · 结果：' + thunderOutcomeText(e.outcome) + ' · 来源：' + labelOf(THUNDER_SOURCE_LABELS, e.source === undefined ? null : e.source)),
        h('div', { key: 'est', className: 'tb-dec-note', style: { margin: '1px 0' } },
          '预计（非实际）：schema token 估算 ' + thunderSchemaEstimate(estimates === null ? null : estimates.savedSchemaTokens)
          + ' · 额外步骤 ' + estMoney('extraStepEstimateCny')
          + ' · 缓存惩罚估算 ' + estMoney('cachePenaltyCny')
          + ' · judge ' + estMoney('judgeCostCny')
          + ' · 交接 ' + estMoney('handoffCostCny')
          + ' · 预计避免 ' + estMoney('avoidedSpendEstimateCny')),
        h('div', { key: 'actual', className: 'tb-dec-note', style: { margin: '1px 0' } },
          '实际（usage / 结算）：主模型 ' + actMoney('mainCny') + ' · judge ' + actMoney('judgeCny')))
    }

    /**
     * Compact Thunder section for the existing decision panel. Built only with
     * React elements/text (no HTML injection); any missing field shows 未知.
     */
    function thunderSection(o) {
      o = o || {}
      const policy = o.policy && typeof o.policy === 'object' ? o.policy : null
      const view = o.view && typeof o.view === 'object' ? o.view : null
      const busy = o.busy === true
      if (policy === null && view === null) {
        return h('div', { key: 'thunder', className: 'tb-th', 'data-smart-budget-thunder': 'unavailable' },
          h('div', { key: 'sep', className: 'tb-dec-sep' }),
          h('div', { key: 'hd', className: 'tb-dec-hd' }, '雷霆 Thunder'),
          h('div', { key: 'un', className: 'tb-dec-note' }, '不可用：当前响应不含 Thunder 状态（可能是旧版服务端返回）。'))
      }

      const enabled = policy && typeof policy.enabled === 'boolean'
        ? policy.enabled === true
        : (view && typeof view.enabled === 'boolean' ? view.enabled === true : false)
      const presetText = enabled ? '雷霆 Thunder（实验性）' : '平衡 / 安全（默认）'
      const currency = policy && typeof policy.currency === 'string' && policy.currency !== ''
        ? policy.currency
        : (view && view.budget && typeof view.budget.currency === 'string' && view.budget.currency !== '' ? view.budget.currency : '')
      const symbol = currency === '' || currency === 'CNY' ? '¥' : currency + ' '
      const engines = view && view.engines && typeof view.engines === 'object'
        ? view.engines
        : (policy && policy.engines && typeof policy.engines === 'object' ? policy.engines : null)
      const engineOf = function (name) {
        if (engines === null) return null
        const v = engines[name]
        return v === true ? true : v === false ? false : null
      }
      const disabled = busy || !enabled
      const children = []

      children.push(h('div', { key: 'sep', className: 'tb-dec-sep' }))
      children.push(h('div', { key: 'hd', className: 'tb-th-hd' },
        h('span', { className: 'tb-dec-hd' }, '雷霆 Thunder'),
        h('span', { className: 'tb-th-badge ' + (enabled ? 'tb-th-on' : 'tb-th-off') }, enabled ? '实验性 · 已开启' : '默认 · 已关闭')))
      children.push(thunderRow('preset', '当前预设', h('b', { className: enabled ? 'tb-th-on-text' : undefined }, presetText)))
      children.push(h('div', { key: 'note', className: 'tb-dec-note' },
        'opt-in 实验预设，默认关闭；仅提示（advisory only），不会硬停工具，也不做上下文压缩（no compaction）。'))
      children.push(h('div', { key: 'toggle', className: 'tb-th-btns' },
        h('button', {
          key: 'on',
          type: 'button',
          className: 'tb-th-btn tb-th-primary',
          disabled: busy || enabled,
          'aria-label': '开启雷霆（实验预设）',
          'aria-busy': busy ? 'true' : undefined,
          'data-thunder-action': 'on',
          onClick: function () { if (typeof o.onToggle === 'function') o.onToggle(true) },
        }, '开启雷霆（实验）'),
        h('button', {
          key: 'off',
          type: 'button',
          className: 'tb-th-btn',
          disabled: busy || !enabled,
          'aria-label': '关闭雷霆，回到安全模式',
          'aria-busy': busy ? 'true' : undefined,
          'data-thunder-action': 'off',
          onClick: function () { if (typeof o.onToggle === 'function') o.onToggle(false) },
        }, '关闭雷霆 · 回到安全模式')))

      children.push(h('div', { key: 'eng-hd', className: 'tb-dec-hd', style: { marginTop: '6px' } }, '引擎开关'))
      const engineDefs = [
        { key: 'menu', label: '能力菜单', hint: '逐工具加载：只带需要的工具 schema（策略判定回退时仍用分组）。' },
        { key: 'lanes', label: '缓存车道（仅 advisor，未上线）', hint: '仅 advisor/离线模拟，未实际切换。' },
        { key: 'stopLoss', label: '边际止损（仅提示/未硬停）', hint: '仅提示，不硬停工具：暂停只是状态机记录。' },
      ]
      engineDefs.forEach(function (def) {
        const on = engineOf(def.key)
        children.push(h('div', {
          key: 'eng-' + def.key,
          className: 'tb-th-eng',
          'data-thunder-engine': def.key,
          'data-thunder-engine-enabled': on === null ? 'unknown' : (on ? 'true' : 'false'),
        },
          h('div', { key: 'row', className: 'tb-th-row' },
            h('span', { key: 'name', className: 'tb-th-name' }, def.label),
            h('span', { key: 'state', className: 'tb-th-state' + (on === true ? ' tb-th-yes' : '') }, on === null ? '未知' : (on ? '已开启' : '已关闭')),
            h('button', {
              key: 'btn',
              type: 'button',
              className: 'tb-th-btn',
              disabled: disabled || on === null,
              'aria-label': (on === true ? '关闭' : '开启') + def.label + '引擎',
              'data-thunder-action': 'engine-' + def.key,
              onClick: function () { if (typeof o.onEngine === 'function' && on !== null) o.onEngine(def.key, on !== true) },
            }, on === true ? '关闭' : '开启')),
          h('div', { key: 'hint', className: 'tb-dec-note', style: { margin: '0 0 2px' } }, def.hint)))
      })

      const menu = view && view.menu && typeof view.menu === 'object' ? view.menu : null
      children.push(h('div', { key: 'menu-hd', className: 'tb-dec-hd', style: { marginTop: '4px' } }, '能力菜单状态'))
      if (menu === null) {
        children.push(h('div', { key: 'menu-na', className: 'tb-dec-note' }, view ? '未知：响应缺少 menu 字段。' : '未知：还没有会话任务快照。'))
      } else {
        const active = menu.active === true ? '已激活（active：逐工具菜单）' : menu.active === false ? '回退（fallback：分组路由）' : '未知'
        children.push(thunderRow('menu-state', '菜单', active))
        children.push(thunderRow('menu-why', '策略/原因', labelOf(THUNDER_STRATEGY_LABELS, menu.strategy) + ' / ' + labelOf(THUNDER_REASON_LABELS, menu.reason)))
        let loadedText = '未知'
        if (Array.isArray(menu.loaded)) loadedText = menu.loaded.length > 0 ? menu.loaded.map(String).join('、') : '无（仅常驻核心工具）'
        children.push(thunderRow('menu-loaded', '已加载', loadedText))
        children.push(thunderRow('menu-schema', 'Schema', '全量 schema token 估算 ' + thunderInt(menu.schemaTokens) + ' · 工具总数 ' + thunderInt(menu.toolsTotal)))
        if (menu.suppressed === true) children.push(h('div', { key: 'menu-sup', className: 'tb-dec-note' }, '本轮菜单被手动预设/工具组选择抑制（suppressed）。'))
      }

      const lanes = view && view.lanes && typeof view.lanes === 'object' ? view.lanes : null
      children.push(h('div', { key: 'lanes-hd', className: 'tb-dec-hd', style: { marginTop: '4px' } }, '缓存车道（仅 advisor）'))
      if (lanes === null) {
        children.push(h('div', { key: 'lanes-na', className: 'tb-dec-note' }, '未知：响应缺少 lanes 字段。'))
      } else {
        children.push(h('div', { key: 'lanes-note', className: 'tb-dec-note' },
          '仅 advisor/离线模拟，未实际切换。mode=' + thunderText(lanes.mode) + ' · live=' + thunderText(lanes.live) + ' · enforced=' + thunderText(lanes.enforced)))
        if (typeof lanes.note === 'string' && lanes.note !== '') children.push(h('div', { key: 'lanes-raw', className: 'tb-dec-note' }, '说明：' + lanes.note))
        const regression = view.cacheRegression && typeof view.cacheRegression === 'object' ? view.cacheRegression : null
        if (regression && (regression.locked === true || regression.tripped === true)) {
          const before = typeof regression.baselineHitRate === 'number' ? (regression.baselineHitRate * 100).toFixed(1) + '%' : '未知'
          const after = typeof regression.afterHitRate === 'number' ? (regression.afterHitRate * 100).toFixed(1) + '%' : '未知'
          children.push(h('div', { key: 'cache-regression', className: 'tb-dec-no' },
            '缓存回退锁存：命中率 ' + before + ' → ' + after + '。本任务后续自动换表/菜单领取仅提示不执行；不会自动改回去再烧一次缓存。'))
        } else if (regression && regression.pending === true) {
          children.push(h('div', { key: 'cache-regression-watch', className: 'tb-dec-note' },
            '缓存守卫观察中：下一次真实 usage 将对比前缀变更前的命中率。'))
        }
      }

      children.push(h('div', { key: 'stop-hd', className: 'tb-dec-hd', style: { marginTop: '4px' } }, '边际止损（仅提示/未硬停）'))
      if (view === null) {
        children.push(h('div', { key: 'stop-na', className: 'tb-dec-note' }, '未知：还没有会话任务快照（无 steps / outcome / budget）。'))
      } else {
        const paused = view.paused === true
        const stopped = view.stopped === true
        let phaseText = '未知'
        if (paused) phaseText = '已暂停（仅提示，未硬停工具）'
        else if (stopped) phaseText = '已停止（会话保留）'
        else if (view.paused === false || view.stopped === false) phaseText = '运行中（未暂停 / 未停止）'
        children.push(thunderRow('stop-state', '止损状态', phaseText))
        children.push(thunderRow('stop-steps', '步数/结果', '已走 ' + thunderInt(view.steps) + ' 步 · 结果 ' + thunderOutcomeText(view.outcome)))
        const reasonText = view.pauseReason !== null && view.pauseReason !== undefined
          ? labelOf(THUNDER_PAUSE_LABELS, view.pauseReason)
          : (paused || stopped ? '未知' : '—（未暂停）')
        children.push(thunderRow('stop-reason', '暂停原因', reasonText))
        children.push(thunderRow('stop-grace', '宽限/警告', '宽限步数 ' + thunderInt(view.graceSteps) + ' · 提示次数 ' + thunderInt(view.warnings)))

        const signals = view.signals && typeof view.signals === 'object' ? view.signals : null
        children.push(thunderRow('stop-signals', '信号', signals === null
          ? '未知'
          : '重复调用 ' + thunderInt(signals.repeatSignatureCount) + ' · 相同错误 ' + thunderInt(signals.sameErrorCount) + ' · 无进展 ' + thunderInt(signals.noProgressSteps)))

        const b = view.budget && typeof view.budget === 'object' ? view.budget : null
        if (b === null) {
          children.push(h('div', { key: 'budget-na', className: 'tb-dec-note' }, '任务预算：未知（响应缺少 budget 字段）。'))
        } else {
          const ratio = thunderNum(b.pct)
          const limitNum = thunderNum(b.limit)
          const warnAt = thunderNum(b.warnAt)
          const pauseAt = thunderNum(b.pauseAt)
          let ratioNote = ''
          if (ratio === null) ratioNote = limitNum === 0 ? '（未设任务上限）' : '（预算比例未知）'
          else if (pauseAt !== null && ratio >= pauseAt - 1e-12) ratioNote = '（已达暂停阈值 ' + thunderPct(pauseAt) + '）'
          else if (warnAt !== null && ratio >= warnAt - 1e-12) ratioNote = '（已达预警阈值 ' + thunderPct(warnAt) + '）'
          else if (warnAt !== null) ratioNote = '（预警阈值 ' + thunderPct(warnAt) + '）'
          const ratioClass = ratio !== null && ((pauseAt !== null && ratio >= pauseAt - 1e-12) || (warnAt !== null && ratio >= warnAt - 1e-12)) ? 'tb-dec-no' : undefined
          children.push(h('div', { key: 'budget-ratio', className: 'tb-dec-row' },
            h('span', { className: 'tb-dec-k' }, '预算比例'),
            h('span', { className: 'tb-dec-v' },
              h('b', { className: ratioClass }, '已用 ' + thunderPct(b.pct) + ' ' + ratioNote),
              ' · 已花 ' + thunderMoney(b.spentCny, symbol) + ' / 上限 ' + thunderMoney(b.limit, symbol) + ' · 剩余 ' + thunderMoney(b.remainingCny, symbol))))
          children.push(thunderRow('budget-split', '任务内实际', '主模型 ' + thunderMoney(b.mainSpentCny, symbol) + ' · judge ' + thunderMoney(b.judgeSpentCny, symbol) + ' · 已追加预算 ' + thunderMoney(b.budgetGrantedCny, symbol)))
          if (b.overBudget === true) children.push(h('div', { key: 'budget-over', className: 'tb-dec-note tb-dec-no' }, '已超过预算暂停阈值（overBudget=true；仅提示）。'))
          if (typeof b.note === 'string' && b.note !== '') children.push(h('div', { key: 'budget-note', className: 'tb-dec-note' }, '预算说明：' + b.note))
          if (paused) {
            children.push(h('div', { key: 'pause-warn', className: 'tb-th-warn', role: 'note', 'data-thunder-paused': 'true' },
              '提示（advisory）：止损已暂停' + (view.pauseReason !== null && view.pauseReason !== undefined ? '（' + labelOf(THUNDER_PAUSE_LABELS, view.pauseReason) + '）' : '') + '。已花 ' + thunderMoney(b.spentCny, symbol) + ' / 上限 ' + thunderMoney(b.limit, symbol) + ' · 剩余 ' + thunderMoney(b.remainingCny, symbol) + '。仅提示，不会硬停工具。'))
          } else if (stopped) {
            children.push(h('div', { key: 'stopped-warn', className: 'tb-th-warn', role: 'note' }, '提示：任务已标记停止并保留会话（仅提示，不硬停工具，不删除会话）。'))
          }
        }
        }
      children.push(thunderRow('avoided', '预计避免', view
        ? '预计避免（未计入已省）：' + thunderMoney(view.avoidedSpendEstimateCny, symbol) + ' —— 未计入已花，也不是实际节省。'
        : '预计避免（未计入已省）：未知（没有会话任务快照）'))

      children.push(h('div', { key: 'ctl-hd', className: 'tb-dec-hd', style: { marginTop: '6px' } }, '控制（仅在本会话生效；仅提示）'))
      children.push(h('form', { key: 'budget-form', className: 'tb-th-budget', noValidate: true, onSubmit: o.onBudgetSubmit, 'data-thunder-form': 'budget' },
        h('input', {
          key: 'input',
          type: 'number',
          step: 'any',
          min: '0',
          inputMode: 'decimal',
          className: 'tb-th-input',
          placeholder: '追加金额',
          value: typeof o.budgetDraft === 'string' ? o.budgetDraft : '',
          'aria-label': '追加任务预算金额',
          'data-thunder-input': 'budget',
          disabled: disabled,
          onChange: function (ev) { if (typeof o.onBudgetChange === 'function') o.onBudgetChange(String(ev.target.value)) },
        }),
        h('button', {
          key: 'submit',
          type: 'submit',
          className: 'tb-th-btn',
          disabled: disabled,
          'aria-label': '追加任务预算（当前任务）',
          'data-thunder-action': 'budget',
        }, '追加任务预算'),
        h('span', { key: 'unit', className: 'tb-dec-note', style: { margin: 0 } }, enabled ? '当前任务预算，单位 ' + (currency || 'CNY') : '雷霆未开启：除“开启雷霆（实验）”外均不可用')))

      if (view && (view.paused === true || view.stopped === true)) {
        children.push(h('div', { key: 'resume-hd', className: 'tb-dec-hd', style: { marginTop: '6px' } }, '暂停 / 停止后（仅提示）'))
        children.push(h('div', { key: 'resume-btns', className: 'tb-th-btns' },
          h('button', { key: 'once', type: 'button', className: 'tb-th-btn', disabled: disabled, 'aria-label': '继续一次：仅允许下一步（宽限 1 步）', 'data-thunder-action': 'continue-once', onClick: function () { if (typeof o.onAction === 'function') o.onAction('continue-once') } }, '继续一次'),
          h('button', { key: 'task', type: 'button', className: 'tb-th-btn', disabled: disabled, 'aria-label': '继续本任务（仅提示）', 'data-thunder-action': 'continue', onClick: function () { if (typeof o.onAction === 'function') o.onAction('continue') } }, '继续本任务'),
          h('button', { key: 'replan', type: 'button', className: 'tb-th-btn', disabled: disabled, 'aria-label': '再规划（仅提示）', 'data-thunder-action': 'replan', onClick: function () { if (typeof o.onAction === 'function') o.onAction('replan') } }, '再规划'),
          h('button', { key: 'stop', type: 'button', className: 'tb-th-btn', disabled: disabled, 'aria-label': '停止并保留会话（仅提示）', 'data-thunder-action': 'stop', onClick: function () { if (typeof o.onAction === 'function') o.onAction('stop') } }, '停止并保留会话')))
        children.push(h('div', { key: 'resume-note', className: 'tb-dec-note' }, '“继续一次”给下一步宽限 1 步；这些操作只改 Thunder 状态机，不会强制中断或恢复工具。'))
      }

      children.push(h('div', { key: 'outcome-hd', className: 'tb-dec-hd', style: { marginTop: '6px' } }, '任务结果（由你手动标记）'))
      const currentOutcome = view ? view.outcome : null
      children.push(h('div', { key: 'outcome-btns', className: 'tb-th-btns' },
        [['succeeded', '成功'], ['failed', '失败'], ['unknown', '未知']].map(function (pair) {
          return h('button', {
            key: pair[0],
            type: 'button',
            className: 'tb-th-btn',
            disabled: disabled,
            'aria-label': '由我手动标记任务结果为' + pair[1],
            'aria-pressed': currentOutcome === pair[0] ? 'true' : undefined,
            'data-thunder-action': 'outcome-' + pair[0],
            onClick: function () { if (typeof o.onOutcome === 'function') o.onOutcome(pair[0]) },
          }, pair[1])
        })))
      children.push(h('div', { key: 'outcome-note', className: 'tb-dec-note' }, '仅记录你的显式标记，插件不会自动推断成功或失败。当前结果：' + (view ? thunderOutcomeText(view.outcome) : '未知')))

      const statusText = typeof o.status === 'string' ? o.status : ''
      children.push(h('div', {
        key: 'status',
        role: 'status',
        'aria-live': 'polite',
        className: 'tb-th-status' + (o.statusError === true ? ' tb-th-err' : ''),
        'data-thunder-status': busy ? 'busy' : (statusText === '' ? 'idle' : (o.statusError === true ? 'error' : 'ok')),
      }, statusText))

      children.push(h('div', { key: 'ledger-hd', className: 'tb-dec-hd', style: { marginTop: '6px' } }, '本任务台账（实际与预计分列）'))
      if (view === null) {
        children.push(h('div', { key: 'ledger-na-view', className: 'tb-dec-note' }, '台账：未知（没有会话任务快照）。'))
      } else {
        const totals = view.totals && typeof view.totals === 'object' ? view.totals : null
        children.push(thunderRow('ledger-totals', '实际累计', '主模型 ' + thunderMoney(totals ? totals.mainCny : undefined, symbol) + ' · judge ' + thunderMoney(totals ? totals.judgeCny : undefined, symbol) + '（本会话实际结算，不含预计）'))
        let lastActualText = '暂无记录'
        if (view.lastActual && typeof view.lastActual === 'object') {
          const la = view.lastActual
          lastActualText = (la.kind === 'judge' ? 'judge' : la.kind === 'main' ? '主模型' : thunderText(la.kind)) + ' ' + thunderMoney(la.cost ?? null, symbol) + ' · ' + labelOf(THUNDER_SOURCE_LABELS, la.source ?? null) + ' · ' + (la.at ? clockOf(la.at) : '时间未知')
        } else if (view.lastActual !== null && view.lastActual !== undefined) {
          lastActualText = String(view.lastActual)
        }
        children.push(thunderRow('ledger-last', '最近实际', lastActualText))
        const ledger = Array.isArray(view.ledger) ? view.ledger : null
        const latest = view.latestDecision && typeof view.latestDecision === 'object'
          ? view.latestDecision
          : (ledger && ledger.length > 0 ? ledger[ledger.length - 1] : null)
        if (latest === null) {
          children.push(h('div', { key: 'ledger-empty', className: 'tb-dec-note' }, '还没有台账决策记录。'))
        } else {
          children.push(thunderRow('ledger-act', '最近决策', labelOf(THUNDER_ACTION_LABELS, latest.action) + (latest.choice !== null && latest.choice !== undefined ? ' · ' + thunderChoiceLabel(latest.choice) : '') + ' · ' + (latest.applied === true ? '已应用' : latest.applied === false ? '未应用（仅记录）' : '应用状态未知') + (latest.at ? ' · ' + clockOf(latest.at) : '')))
          children.push(thunderRow('ledger-reason', '决策原因', thunderReasons(latest.reasonCodes)))
        }
        if (ledger === null) {
          children.push(h('div', { key: 'ledger-na-list', className: 'tb-dec-note' }, '台账列表：未知（响应缺少 ledger 字段）。'))
        } else if (ledger.length === 0) {
          children.push(h('div', { key: 'ledger-none', className: 'tb-dec-note' }, '台账为空：还没有决策或结算记录。'))
        } else {
          const shown = ledger.slice(-12).reverse()
          children.push(h('details', { key: 'ledger-list', className: 'tb-th-ledger', 'data-thunder-ledger': String(ledger.length) },
            h('summary', null, '展开近期台账（最近 ' + shown.length + ' 条 / 共 ' + ledger.length + ' 条）'),
            shown.map(function (entry, i) {
              const id = entry && typeof entry === 'object' && entry.decisionId ? String(entry.decisionId) : ('entry-' + (ledger.length - i))
              return thunderLedgerEntry(entry, 'e-' + i + '-' + id, symbol)
            })))
        }
      }

      return h('div', {
        key: 'thunder',
        className: 'tb-th',
        'data-smart-budget-thunder': enabled ? 'on' : 'off',
        'data-thunder-busy': busy ? 'true' : 'false',
      }, children)
    }

    /** Inline 自动推理 switch, rendered in normal flow of the input.left slot. */
    function AutoReasoningSwitch(props) {
      const [state, setState] = React.useState({ phase: 'loading', auto: false, persisted: true, error: '' })
      const mountedRef = React.useRef(true)
      const epochRef = React.useRef(0)
      const revisionRef = React.useRef(0)
      const writeRef = React.useRef(null)
      const hintRef = React.useRef('')
      props = props || {}
      const draft = typeof props.useInput === 'function'
        ? props.useInput(function (s) { return (s && s.draft) || '' })
        : ''
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''

      React.useEffect(function () {
        mountedRef.current = true
        return function () {
          mountedRef.current = false
          abortRequestRef(writeRef)
        }
      }, [])

      // Every session change invalidates in-flight writes from the previous
      // session, even when the component instance is reused by the slot host.
      React.useEffect(function () {
        epochRef.current += 1
        return function () {
          epochRef.current += 1
          abortRequestRef(writeRef)
        }
      }, [sessionId])

      // Typing hint: the small-model judge decides mode / effort / tool groups.
      React.useEffect(function () {
        const text = typeof draft === 'string' ? draft.trim() : ''
        if (text === '' || sessionId === '') return undefined
        const key = sessionId + '\u0000' + text
        if (hintRef.current === key) return undefined
        const handle = createRequestHandle()
        let active = true
        const timer = setTimeout(function () {
          if (!active) return
          hintRef.current = key
          const init = {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json', 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: sessionId, text: text }),
          }
          if (handle.signal) init.signal = handle.signal
          fetch(ENDPOINT, init).catch(function () {})
        }, 350)
        return function () { active = false; clearTimeout(timer); abortHandle(handle) }
      }, [draft, sessionId])

      // Poll while mounted and the document is visible, even with the panel
      // closed. A session change starts a fresh effect-local lifetime, so an
      // older response can never pass the `active`/sequence checks.
      React.useEffect(function () {
        let active = true
        let timer = null
        let interval = null
        let requestSeq = 0
        const handle = createRequestHandle()
        revisionRef.current = 0
        setState({ phase: 'loading', auto: false, persisted: true, error: '' })

        function attempt() {
          if (!active || documentIsHidden()) return
          if (timer !== null) { clearTimeout(timer); timer = null }
          const mine = ++requestSeq
          const revision = revisionRef.current
          fetchJson('', handle.signal).then(function (json) {
            if (!active || mine !== requestSeq || revision !== revisionRef.current) return
            setState(function (s) {
              return Object.assign({}, s, { phase: s.phase === 'saving' ? s.phase : 'ready', auto: json.auto === true, persisted: json.persisted !== false, error: '' })
            })
          }).catch(function (error) {
            if (!active || mine !== requestSeq || revision !== revisionRef.current) return
            setState({ phase: 'error', auto: false, persisted: true, error: String((error && error.message) || error) })
            timer = setTimeout(function () {
              timer = null
              attempt()
            }, 3000)
          })
        }

        attempt()
        // Poll so the 自动推理 switch reflects changes made by the 聊天模式 branch
        // switch (turning chat ON turns 自动推理 OFF, and vice versa).
        interval = setInterval(attempt, 2000)
        const offVisibility = onVisibilityChange(function () {
          if (!documentIsHidden()) attempt()
        })
        return function () {
          active = false
          clearTimeout(timer)
          clearInterval(interval)
          offVisibility()
          abortHandle(handle)
        }
      }, [sessionId])

      function toggleAuto() {
        if (state.phase !== 'ready') return
        const next = !state.auto
        const epoch = epochRef.current
        const handle = createRequestHandle()
        abortRequestRef(writeRef)
        writeRef.current = handle
        revisionRef.current += 1
        setState(function (s) { return Object.assign({}, s, { phase: 'saving' }) })
        function isLive() {
          return mountedRef.current === true && epoch === epochRef.current && writeRef.current === handle
        }
        writePref({ auto: next, sessionId: sessionId }, handle.signal).then(function (json) {
          if (!isLive()) return
          writeRef.current = null
          revisionRef.current += 1
          setState(function (s) {
            return Object.assign({}, s, { phase: 'ready', auto: json.auto === true, persisted: json.persisted !== false, error: json.persisted === false ? 'saved in memory only' : '' })
          })
        }).catch(function (error) {
          if (!isLive()) return
          writeRef.current = null
          revisionRef.current += 1
          setState(function (s) { return Object.assign({}, s, { phase: 'ready', error: String((error && error.message) || error) }) })
        })
      }

      const ready = state.phase === 'ready'
      const autoOn = ready && state.auto
      const busy = state.phase === 'loading' || state.phase === 'saving'
      const autoStatus = state.phase === 'loading'
        ? '读取中…'
        : state.phase === 'error'
          ? '无法读取（' + state.error + '）'
          : state.phase === 'saving'
            ? '保存中…'
            : autoOn ? '开：小模型判定推理等级、工具组、会话模式（不含聊天模式）' : '关：手动控制，插件不自动决定'
      const autoTitle = '自动推理等级 / Auto — ' + autoStatus + (state.error && ready ? '（' + state.error + '）' : '') + ' — 点击切换'
      const autoAria = '自动选择推理等级（当前' + (state.phase === 'ready' ? (autoOn ? '开启' : '关闭') : state.phase === 'loading' ? '读取中' : '未知') + '）'

      return h(
        React.Fragment,
        null,
        h('style', { key: 'tb-auto-css' }, CSS),
        h('span', {
          key: 'tb-auto-control',
          className: 'tb-controls tb-auto-control',
          'data-smart-budget-control': 'auto',
        },
          h('button', {
            key: 'tb-auto-button',
            type: 'button',
            className: 'tb-auto',
            role: 'switch',
            'aria-checked': autoOn,
            'aria-label': autoAria,
            'aria-busy': busy ? 'true' : undefined,
            'data-smart-budget-auto': state.phase,
            title: autoTitle,
            disabled: !ready,
            onClick: toggleAuto,
          },
            h('span', { className: 'tb-auto-label' }, '自动推理'),
            h('span', { className: 'tb-auto-pill', 'aria-hidden': true }, h('span', { className: 'tb-auto-knob' })),
          ),
        ),
      )
    }

    function initialDecisionState() {
      return {
        phase: 'loading', allowChat: false, decision: null, priority: [], judge: null, session: null,
        cachePolicy: '', loadedAt: 0, open: false, panelPos: null, persisted: true, error: '',
        thunderPolicy: null, thunder: null, thunderBusy: false, thunderStatus: '', thunderError: false,
      }
    }

    /**
     * 聊天模式 switch + the judge-decision chip (with its portaled panel).
     * Both live in the normal conversation.input.left slot flow.
     */
    function ChatAndDecision(props) {
      props = props || {}
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const [state, setState] = React.useState(initialDecisionState)
      const [budgetDraft, setBudgetDraft] = React.useState('')
      const mountedRef = React.useRef(true)
      const epochRef = React.useRef(0)
      const revisionRef = React.useRef(0)
      const chipRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const loadRef = React.useRef(null)
      const chatWriteRef = React.useRef(null)
      const thunderWriteRef = React.useRef(null)
      const thunderBusyRef = React.useRef(false)

      React.useEffect(function () {
        mountedRef.current = true
        return function () {
          mountedRef.current = false
          abortRequestRef(chatWriteRef)
          abortRequestRef(thunderWriteRef)
          thunderBusyRef.current = false
        }
      }, [])

      // A session change invalidates all in-flight writes and cancels their
      // request handles. The epoch also guards hosts that reuse this instance.
      React.useEffect(function () {
        epochRef.current += 1
        return function () {
          epochRef.current += 1
          abortRequestRef(chatWriteRef)
          abortRequestRef(thunderWriteRef)
          thunderBusyRef.current = false
        }
      }, [sessionId])

      // One effect-local lifetime per session. `active` is scoped to this
      // exact effect run (not a shared ref), so cleanup of an older run can
      // never be re-enabled by a newer session. Request sequence numbers also
      // prevent an older in-session read from overwriting a newer refresh.
      React.useEffect(function () {
        let active = true
        let timer = null
        let requestSeq = 0
        const handle = createRequestHandle()
        revisionRef.current = 0
        setState(initialDecisionState())
        setBudgetDraft('')
        thunderBusyRef.current = false

        function load() {
          if (!active) return
          const mine = ++requestSeq
          const revision = revisionRef.current
          fetchJson(sessionId === '' ? '' : ('?sessionId=' + encodeURIComponent(sessionId)), handle.signal).then(function (json) {
            if (!active || mine !== requestSeq || revision !== revisionRef.current) return
            setState(function (s) {
              return Object.assign({}, s, {
                phase: s.phase === 'saving' ? s.phase : 'ready',
                allowChat: json.allowChat === true,
                decision: json.decision || null,
                judge: json.judge || null,
                session: json.session || null,
                cachePolicy: typeof json.cachePolicy === 'string' ? json.cachePolicy : '',
                loadedAt: Date.now(),
                priority: Array.isArray(json.priority) ? json.priority : [],
                thunderPolicy: json.thunderPolicy && typeof json.thunderPolicy === 'object' ? json.thunderPolicy : (json.thunder && typeof json.thunder === 'object' ? json.thunder : null),
                thunder: json.thunder && typeof json.thunder === 'object' ? json.thunder : null,
                error: '',
              })
            })
          }).catch(function (error) {
            if (!active || mine !== requestSeq || revision !== revisionRef.current) return
            setState(function (s) { return Object.assign({}, s, { phase: 'error', error: String((error && error.message) || error) }) })
          })
        }
        loadRef.current = load
        load()
        timer = setInterval(function () {
          if (!documentIsHidden()) load()
        }, 2000)
        const offVisibility = onVisibilityChange(function () {
          if (!documentIsHidden()) load()
        })
        return function () {
          active = false
          if (loadRef.current === load) loadRef.current = null
          clearInterval(timer)
          offVisibility()
          abortHandle(handle)
        }
      }, [sessionId])

      function toggleChat() {
        if (state.phase !== 'ready') return
        const next = !state.allowChat
        const epoch = epochRef.current
        const handle = createRequestHandle()
        abortRequestRef(chatWriteRef)
        chatWriteRef.current = handle
        revisionRef.current += 1
        setState(function (s) { return Object.assign({}, s, { phase: 'saving' }) })
        function isLive() {
          return mountedRef.current === true && epoch === epochRef.current && chatWriteRef.current === handle
        }
        writePref({ allowChat: next, sessionId: sessionId }, handle.signal).then(function (json) {
          if (!isLive()) return
          chatWriteRef.current = null
          revisionRef.current += 1
          setState(function (s) { return Object.assign({}, s, { phase: 'ready', allowChat: json.allowChat === true, persisted: json.persisted !== false }) })
        }).catch(function (error) {
          if (!isLive()) return
          chatWriteRef.current = null
          revisionRef.current += 1
          setState(function (s) { return Object.assign({}, s, { phase: 'ready', error: String((error && error.message) || error) }) })
        })
      }

      /** Shared POST for Thunder controls: busy -> request -> visible status -> immediate GET. */
      function postThunder(patch, pendingText, okText, clearBudget) {
        if (thunderBusyRef.current) return
        const epoch = epochRef.current
        const handle = createRequestHandle()
        abortRequestRef(thunderWriteRef)
        thunderWriteRef.current = handle
        revisionRef.current += 1
        thunderBusyRef.current = true
        setState(function (s) { return Object.assign({}, s, { thunderBusy: true, thunderStatus: pendingText || '提交中…', thunderError: false }) })
        const body = Object.assign({ sessionId: sessionId }, patch)
        const init = {
          method: 'POST',
          credentials: 'same-origin',
          headers: { accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
        if (handle.signal) init.signal = handle.signal
        function isLive() {
          return mountedRef.current === true && epoch === epochRef.current && thunderWriteRef.current === handle
        }
        function settleLive() {
          if (!isLive()) return false
          thunderWriteRef.current = null
          thunderBusyRef.current = false
          revisionRef.current += 1
          return true
        }
        fetch(ENDPOINT, init).then(function (res) {
          return res.text().then(function (text) {
            let json = null
            try { json = text === '' ? null : JSON.parse(text) } catch (e) { json = null }
            if (!res.ok) {
              const reason = json && typeof json === 'object' ? (json.error || json.reason) : ''
              throw new Error(reason ? String(reason) : ('HTTP ' + res.status))
            }
            return json && typeof json === 'object' ? json : {}
          })
        }).then(function (json) {
          const rejected = json.applied === false
          const reason = typeof json.reason === 'string' ? json.reason : (typeof json.error === 'string' ? json.error : '')
          if (!settleLive()) return
          if (clearBudget === true && !rejected) setBudgetDraft('')
          setState(function (s) {
            return Object.assign({}, s, {
              thunderBusy: false,
              thunderStatus: rejected ? ('未生效：' + (reason || '服务端未应用')) : (okText || '已提交'),
              thunderError: rejected,
            })
          })
          if (typeof loadRef.current === 'function') loadRef.current()
        }).catch(function (error) {
          if (!settleLive()) return
          const message = String((error && error.message) || error)
          setState(function (s) { return Object.assign({}, s, { thunderBusy: false, thunderStatus: '操作失败：' + message, thunderError: true }) })
          if (typeof loadRef.current === 'function') loadRef.current()
        })
      }

      function toggleThunder(next) {
        postThunder(
          { thunder: next ? 'on' : 'off' },
          next ? '正在开启雷霆…' : '正在关闭雷霆…',
          next ? '已开启雷霆：开始试着省点钱（不会压缩聊天，也不会硬停你）' : '已关闭雷霆：回到普通模式'
        )
      }

      function toggleThunderEngine(name, next) {
        const label = name === 'menu' ? '按需给工具' : name === 'lanes' ? '缓存车道' : '原地打转提醒'
        postThunder({ thunderEngine: { engine: name, enabled: next } }, '正在切换' + label + '…', label + (next ? '已开启' : '已关闭'))
      }

      function runThunderAction(action) {
        const label = action === 'continue-once' ? '继续一次' : action === 'continue' ? '继续本任务' : action === 'replan' ? '重新规划' : action === 'stop' ? '先停在这里' : action
        postThunder({ thunder: { action: action } }, '正在提交“' + label + '”…', '已记下“' + label + '”（只是记个状态，不会硬停工具）')
      }

      function markThunderOutcome(outcome) {
        const label = outcome === 'succeeded' ? '成功' : outcome === 'failed' ? '失败' : '未知'
        postThunder({ thunder: { action: 'outcome', outcome: outcome } }, '正在标记任务结果…', '已由你手动标记任务结果为：' + label)
      }

      function submitThunderBudget(ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
        if (thunderBusyRef.current) return
        if (!thunderEnabledOf(state)) {
          setState(function (s) { return Object.assign({}, s, { thunderStatus: '雷霆还没开：先点一下“打开试试”', thunderError: true }) })
          return
        }
        const amount = Number(budgetDraft)
        if (!isFinite(amount) || amount <= 0) {
          setState(function (s) { return Object.assign({}, s, { thunderStatus: '请填一个大于 0 的金额', thunderError: true }) })
          return
        }
        const symbol = thunderSymbolOf(state)
        postThunder({ thunder: { action: 'budget', amount: amount } }, '正在加预算…', '这次任务已加预算 ' + thunderMoney(amount, symbol), true)
      }

      function toggleOpen() {
        if (!state.open && loadRef.current) loadRef.current()
        setState(function (s) {
          if (s.open) return Object.assign({}, s, { open: false, panelPos: null })
          // Float ABOVE the chip, clamped to the viewport. It is recomputed
          // while open whenever the anchor/composer layout changes.
          return Object.assign({}, s, { open: true, panelPos: panelPositionFor(chipRef.current) })
        })
      }

      // The panel is portaled to <body>, so it is not clipped by a narrow
      // composer or a host scrolling container. While open, outside clicks and
      // Esc close it; anchor/composer resizes, scrolling, viewport changes, and
      // session changes keep the fixed position accurate (or close if the
      // anchor disappears/leaves the viewport).
      React.useEffect(function () {
        if (!state.open) return undefined
        if (typeof document === 'undefined' || typeof window === 'undefined') return undefined
        if (typeof document.addEventListener !== 'function' || typeof window.addEventListener !== 'function') return undefined
        function close() { setState(function (s) { return s.open ? Object.assign({}, s, { open: false, panelPos: null }) : s }) }
        function onDown(ev) {
          const t = ev.target
          if (isWithin(panelRef.current, t)) return
          if (isWithin(chipRef.current, t)) return
          close()
        }
        function onKey(ev) {
          if (ev.key !== 'Escape' || ev.isComposing) return
          // The open detail dialog owns Escape; it must not also dismiss an
          // unrelated host menu or edit an underlying input.
          if (typeof ev.preventDefault === 'function') ev.preventDefault()
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation()
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation()
          close()
        }
        function syncPosition(ev) {
          if (ev && ev.type === 'scroll' && isWithin(panelRef.current, ev.target)) return
          const anchor = chipRef.current
          if (!anchor || anchor.isConnected === false) { close(); return }
          const next = panelPositionFor(anchor)
          if (!next) { close(); return }
          setState(function (s) {
            if (!s.open || samePanelPosition(s.panelPos, next)) return s
            return Object.assign({}, s, { panelPos: next })
          })
        }
        function onScroll(ev) { syncPosition(ev) }
        function onResize() { syncPosition() }

        let observer = null
        if (typeof ResizeObserver === 'function') {
          const anchor = chipRef.current
          if (anchor) {
            observer = new ResizeObserver(function () { syncPosition() })
            observer.observe(anchor)
            let composer = null
            try { composer = typeof anchor.closest === 'function' ? anchor.closest('[data-composer-card]') : null } catch (error) { composer = null }
            if (composer && composer !== anchor) observer.observe(composer)
          }
        }
        let viewport = null
        try { viewport = window.visualViewport || null } catch (error) { viewport = null }

        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        window.addEventListener('resize', onResize)
        window.addEventListener('scroll', onScroll, true)
        if (viewport && typeof viewport.addEventListener === 'function') {
          viewport.addEventListener('resize', onResize)
          viewport.addEventListener('scroll', onResize)
        }
        return function () {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
          window.removeEventListener('resize', onResize)
          window.removeEventListener('scroll', onScroll, true)
          if (observer) observer.disconnect()
          if (viewport && typeof viewport.removeEventListener === 'function') {
            viewport.removeEventListener('resize', onResize)
            viewport.removeEventListener('scroll', onResize)
          }
        }
      }, [state.open, sessionId])

      // Move keyboard focus into the dialog when it opens. On close restore it
      // to the chip unless the user deliberately moved focus to another
      // control (for example by clicking outside). Every focus operation is
      // feature-detected and guarded, so unsupported focus APIs are harmless.
      React.useEffect(function () {
        if (!state.open || typeof document === 'undefined') return undefined
        const panel = panelRef.current
        if (panel && !isWithin(panel, document.activeElement)) focusElement(panel)
        return function () {
          if (typeof document === 'undefined') return
          const current = document.activeElement
          const trigger = chipRef.current
          if (!trigger) return
          if (!current || current === document.body || current === trigger || isWithin(panel, current)) {
            focusElement(trigger)
          }
        }
      }, [state.open])

      const ready = state.phase === 'ready'
      const chatOn = ready && state.allowChat
      const busy = state.phase === 'loading' || state.phase === 'saving'
      const chatTitle = '聊天模式 / Chat mode — ' + (ready
        ? (chatOn ? '开：聊天模式分支（本会话切到 chat 预设；自动推理已暂停）' : '关：自动推理分支（小模型不会选聊天模式）')
        : state.phase === 'loading' ? '读取中…' : state.phase === 'saving' ? '保存中…' : '无法读取') + ' — 点击切换'
      const chatAria = '聊天模式（当前' + (state.phase === 'ready' ? (chatOn ? '开启' : '关闭') : state.phase === 'loading' ? '读取中' : '未知') + '）'

      const d = state.decision
      const j = state.judge
      const s = state.session
      const cur = (j && (j.currency || (j.judgePricing && j.judgePricing.currency))) || '¥'
      const money = function (v) { return (Number(v) || 0).toFixed(6) }
      const fmt = function (v) { return Math.round(Number(v) || 0).toLocaleString('zh-CN') }
      const budget = (j && j.budget) || null
      const hiddenTokens = s ? Math.max(0, Number(s.hiddenTokens) || 0) : 0
      const schemaSavedTokens = j ? Math.max(0, Number(j.schemaSavedTokens) || 0) : 0
      const judgeCost = j ? Math.max(0, Number(j.judgeCost) || 0) : 0
      const netBenefit = j ? (Number(j.netBenefit) || 0) : 0
      const perRequestSaving = hiddenTokens > 0 && j && j.mainPricing
        ? hiddenTokens * (Number(j.mainPricing.cacheHitPerM) || 0) / 1000000
        : 0
      const visibleGroups = s && Array.isArray(s.visibleGroups) ? s.visibleGroups : null
      const hiddenGroups = s && Array.isArray(s.hiddenGroups) ? s.hiddenGroups : null
      const hasPlan = visibleGroups !== null && hiddenGroups !== null

      let chipSummary = '省钱小账本'
      let chipTitle = '打开看：这个会话大概省了多少，小帮手花了多少'
      let panel = null

      if (d) {
        chipTitle = '打开看：这个会话大概省了多少，小帮手给了什么建议'
      }

      if (state.open) {
        const bits = []
        const thunderView = (s && s.thunder && typeof s.thunder === 'object')
          ? s.thunder
          : (state.thunder && state.thunder.session && typeof state.thunder.session === 'object' ? state.thunder.session : null)
        const thunderOn = thunderView ? thunderView.enabled === true : (state.thunderPolicy && state.thunderPolicy.enabled === true)
        const thunderBusy = state.thunderBusy === true

        bits.push(h('div', { key: 'hd', className: 'tb-dec-hd' }, '这个会话，省到钱了吗？'))
        bits.push(h('div', { key: 'when', className: 'tb-dec-hint' }, '点开就刷新 · ' + (state.loadedAt ? clockOf(state.loadedAt) : '读取中…') + ' · 都是按价目表估算，不是官方账单'))

        if (j) {
          bits.push(h('div', { key: 'cards', className: 'tb-dec-sum' },
            h('div', { key: 'save', className: 'tb-dec-card' },
              h('b', null, hasPlan
                ? (hiddenTokens > 0 ? '少读 ' + fmt(hiddenTokens) + ' token' : '没有可省的工具说明')
                : '还没有记录'),
              h('span', null, hasPlan
                ? (hiddenTokens > 0 ? '每轮折算约省 ' + plainMoney(cur, perRequestSaving) + '（按缓存低价估算）' : '这次给模型看了全部工具')
                : '先聊一句，再回来看看')),
            h('div', { key: 'net', className: 'tb-dec-card' },
              h('b', { className: j.calls > 0 ? (netBenefit >= 0 ? 'tb-dec-yes' : 'tb-dec-no') : undefined }, '合计净省 ' + plainMoney(cur, netBenefit)),
              h('span', null, '少读省下约 ' + plainMoney(cur, Number(j.schemaSavings) || 0) + ' − 小帮手花了 ' + plainMoney(cur, judgeCost) + (j.calls > 0 ? '' : '（还没请过它）'))),
          ))
          if (j.calls === 0) bits.push(h('div', { key: 'nocall', className: 'tb-dec-note' }, '到现在还没花过小帮手的钱。'))
        } else {
          bits.push(h('div', { key: 'empty', className: 'tb-dec-note' }, '还在攒记录，稍后再来看看。'))
        }

        if (s) {
          const tierPlain = { full: '全量工具都给', standard: '标准工具包', minimal: '极简工具包' }
          bits.push(h('div', { key: 'plain-hd', className: 'tb-dec-hd', style: { marginTop: '8px' } }, '它现在怎么帮你省'))
          bits.push(h('div', { key: 'route', className: 'tb-dec-row' },
            h('span', { className: 'tb-dec-k' }, '自动换挡'),
            h('span', { className: 'tb-dec-v' }, (ROUTING_PLAIN[s.mode] || s.mode || '—') + (s.tier ? ' · ' + (tierPlain[s.tier] || s.tier) : ''))))
          let toolText = '还没有工具表记录。'
          if (hasPlan) {
            toolText = hiddenGroups.length > 0
              ? '没给模型看 ' + hiddenGroups.length + ' 组暂时用不到的工具（' + groupLabels(hiddenGroups).join('、') + '）'
              : '全部都给它看了，没有可省的'
            toolText += '；' + (s.cacheLocked ? '已经固定，后面不自动换' : '之后会自动固定')
          }
          bits.push(h('div', { key: 'tools', className: 'tb-dec-row' },
            h('span', { className: 'tb-dec-k' }, '工具说明'),
            h('span', { className: 'tb-dec-v' }, toolText)))
          bits.push(h('div', { key: 'effort', className: 'tb-dec-row' },
            h('span', { className: 'tb-dec-k' }, '动脑程度'),
            h('span', { className: 'tb-dec-v' }, (EFFORT_PLAIN[s.effort] || s.effort || '—') + (s.effortSource ? '（' + (EFFORT_SOURCE_PLAIN[s.effortSource] || labelOf(EFFORT_SOURCE_LABELS, s.effortSource)) + '）' : '') + (s.forcedEffort ? ' · 你锁定了 ' + s.forcedEffort : ''))))
        }

        if (d) {
          const parts = []
          if (d.mode) parts.push('回答方式：' + labelOf(MODE_LABELS, d.mode) + (d.appliedMode === true ? '（已用上）' : d.appliedMode === false ? '（只是建议）' : ''))
          if (d.effort) parts.push('动脑：' + (EFFORT_PLAIN[d.effort] || d.effort) + (d.effortApplied === true ? '（已用上）' : d.effortApplied === false ? '（只是建议）' : ''))
          if (Array.isArray(d.groups)) parts.push('工具组：' + (d.groups.length ? groupLabels(d.groups).join('、') : '核心工具') + (d.appliedGroups === true ? '（已用上）' : d.appliedGroups === false ? '（只是建议）' : ''))
          bits.push(h('div', { key: 'sep2', className: 'tb-dec-sep' }))
          bits.push(h('div', { key: 'dh', className: 'tb-dec-hd' }, '上一次小帮手的建议'))
          bits.push(h('div', { key: 'dtime', className: 'tb-dec-hint' }, clockOf(d.at) + ' · 你当时说「' + String(d.text || '').slice(0, 36) + '」' + (d.cached ? ' · 用的旧结果' : '')))
          bits.push(h('div', { key: 'dwhat', className: 'tb-dec-note' }, parts.length ? parts.join(' · ') : '这次没说要不要改。'))
          if (d.error) bits.push(h('div', { key: 'derr', className: 'tb-dec-note tb-dec-err' }, '这次没判成：' + String(d.error)))
        }

        if (j && j.lastSkip) {
          bits.push(h('div', { key: 'skip', className: 'tb-dec-note' }, '最近一次没叫小帮手：' + labelOf(SKIP_LABELS, j.lastSkip.reason)))
        }

        bits.push(h('div', { key: 'sep', className: 'tb-dec-sep' }))
        bits.push(h('div', { key: 'th-hd', className: 'tb-dec-hd' }, '雷霆：省钱的“实验开关”'))
        bits.push(h('div', { key: 'th-desc', className: 'tb-dec-note' }, '它会先看一眼这轮要用的工具，只把用得上的给模型看；发现原地打转就提醒你。不会压缩聊天，也不会硬停你。'))
        bits.push(h('div', { key: 'th-btns', className: 'tb-th-btns' },
          h('button', {
            key: 'th-toggle', type: 'button',
            className: 'tb-th-btn' + (thunderOn ? '' : ' tb-th-primary'),
            disabled: thunderBusy,
            'aria-label': thunderOn ? '关闭雷霆，回到安全模式' : '开启雷霆（实验预设）',
            onClick: function () { toggleThunder(!thunderOn) },
          }, thunderOn ? '关掉，回到普通模式' : '打开试试（随时可关）'),
        ))
        if (typeof state.thunderStatus === 'string' && state.thunderStatus !== '') {
          bits.push(h('div', { key: 'th-status', className: 'tb-dec-note' + (state.thunderError ? ' tb-dec-err' : '') }, state.thunderStatus))
        }
        if (thunderOn && thunderView) {
          const tb = thunderView.budget || {}
          bits.push(h('div', { key: 'th-now', className: 'tb-dec-note' }, '现在：' + (thunderView.paused ? '它觉得该停一下，已发出提醒（不会阻止你继续）' : '已开启，正在记账') + '。它只看这次任务，不会动你的官方额度，也不会动主对话账单。'))
          if (thunderView.paused) {
            bits.push(h('div', { key: 'th-paused', className: 'tb-th-btns' },
              h('button', { type: 'button', className: 'tb-th-btn tb-th-primary', disabled: thunderBusy, onClick: function () { runThunderAction('continue-once') } }, '继续一次'),
              h('button', { type: 'button', className: 'tb-th-btn', disabled: thunderBusy, onClick: function () { runThunderAction('stop') } }, '先停在这里')))
          }
          const engines = thunderView.engines || {}
          const engineNames = { menu: '按需给工具', lanes: '缓存车道（只会建议）', stopLoss: '原地打转时提醒' }
          bits.push(h('details', { key: 'th-more' },
            h('summary', null, '高级设置（不常用）'),
            h('div', { key: 'adv-budget-note', className: 'tb-dec-note' }, 'Thunder 的实验任务提醒预算（' + plainMoney(cur, tb.limit) + '）不是官方余额，也不是小帮手的硬上限；当前实现按主模型+小帮手的静态估算合计，只用来提醒。小帮手自己的硬上限默认是 ' + plainMoney(cur, 0.05) + '，实际花多少看上面的卡片。' + (Number.isFinite(Number(tb.spentCny)) ? '这次任务静态估算 ' + plainMoney(cur, tb.spentCny) + '。' : '')),
            Object.keys(engineNames).map(function (name) {
              const on = engines[name] !== false
              return h('div', { key: 'eng-' + name, className: 'tb-th-row' },
                h('span', { className: 'tb-th-name' }, engineNames[name]),
                h('span', { className: 'tb-th-state' + (on ? ' tb-th-yes' : '') }, on ? '已开' : '已关'),
                h('button', { type: 'button', className: 'tb-th-btn', disabled: thunderBusy, onClick: function () { toggleThunderEngine(name, !on) } }, on ? '关掉' : '打开'))
            }),
            h('form', { key: 'budget-form', className: 'tb-th-budget', onSubmit: submitThunderBudget },
              h('span', { className: 'tb-th-name' }, '给这次任务加预算（元）'),
              h('input', { type: 'number', min: '0.01', step: '0.01', value: budgetDraft, style: { width: '72px' }, 'aria-label': '追加任务预算金额', onChange: function (ev) { setBudgetDraft(ev.target.value) } }),
              h('button', { type: 'submit', className: 'tb-th-btn', disabled: thunderBusy }, '加预算')),
            h('div', { key: 'more-actions', className: 'tb-th-btns' },
              h('button', { type: 'button', className: 'tb-th-btn', disabled: thunderBusy, onClick: function () { runThunderAction('continue') } }, '继续本任务'),
              h('button', { type: 'button', className: 'tb-th-btn', disabled: thunderBusy, onClick: function () { runThunderAction('replan') } }, '重新规划'),
              h('button', { type: 'button', className: 'tb-th-btn', disabled: thunderBusy, onClick: function () { runThunderAction('stop') } }, '停止并保留会话')),
          ))
        } else if (!thunderOn) {
          bits.push(h('div', { key: 'th-off', className: 'tb-dec-note' }, '现在是普通模式：它默认不开，也不会多叫小帮手。'))
        }

        bits.push(h('div', { key: 'foot', className: 'tb-dec-note' }, '钱怎么算：少读的 token（按缓存低价，算的是保守下限）− 小帮手实际花的钱。用的是插件里填的静态价目表。'))

        panel = h('div', {
          className: 'tb-dec-panel',
          role: 'dialog',
          'aria-label': '省钱小账本',
          'aria-modal': 'true',
          tabIndex: -1,
          ref: panelRef,
          style: state.panelPos || undefined,
          'data-smart-budget-panel': 'plain',
        }, bits)
        if (ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined') {
          panel = ReactDOM.createPortal(panel, document.body)
        }
      }
      if (j && j.circuitBreaker && j.circuitBreaker.tripped) chipSummary += ' · 已暂停小帮手'
      else if (j && j.calls > 0 && j.netBenefit < 0) chipSummary += ' · 有点亏'
      else if (j && Number(j.schemaSavings) > 0) chipSummary += ' · 约省 ' + plainMoney(cur, j.schemaSavings, 3)

      return h(
        React.Fragment,
        null,
        h('span', {
          key: 'tb-decision-controls',
          className: 'tb-controls tb-decision-controls',
          'data-smart-budget-control': 'decision',
        },
          h('button', {
            key: 'tb-chat-button',
            type: 'button',
            className: 'tb-auto',
            role: 'switch',
            'aria-checked': chatOn,
            'aria-label': chatAria,
            'aria-busy': busy ? 'true' : undefined,
            'data-smart-budget-chat': state.phase,
            title: chatTitle,
            disabled: !ready,
            onClick: toggleChat,
          },
            h('span', { className: 'tb-auto-label' }, '聊天模式'),
            h('span', { className: 'tb-auto-pill', 'aria-hidden': true }, h('span', { className: 'tb-auto-knob' })),
          ),
          h('span', { key: 'tb-dec', className: 'tb-dec' },
            h('button', {
              type: 'button',
              className: 'tb-auto',
              ref: chipRef,
              'aria-expanded': state.open ? 'true' : 'false',
              'aria-haspopup': 'dialog',
              'aria-label': '查看省钱小账本',
              title: chipTitle,
              onClick: toggleOpen,
            },
              h('span', { className: 'tb-auto-label' }, chipSummary),
              h('span', { style: { opacity: .7 } }, state.open ? '▾' : '▸'),
            ),
            panel,
          ),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.input.left', function () {
          return ctx.slots.register({
            name: 'conversation.input.left',
            id: 'smart-budget-auto',
            // Right after the "AI 控制电脑" control (windows-mcp-computer-use, order 24).
            order: 25,
            label: '自动推理 / Auto reasoning',
          }, AutoReasoningSwitch)
        })
        ctx.slots.inject('conversation.input.left', function () {
          return ctx.slots.register({
            name: 'conversation.input.left',
            id: 'smart-budget-decision',
            order: 26,
            label: '聊天模式与判定 / Chat & judge decision',
          }, ChatAndDecision)
        })
      },
    }
  },
})
