// homelab: compute's control page. Everything shown comes from gateway's
// GET /status (gateway probes compute, keeps the last two days of wakes and
// suspends, and the stacks from the deploys repo); Wake goes to gateway,
// Suspend to hostd, which also reports compute's hardware and disk while it's
// awake. Pages are hash routes: #/ (Home), #/apps, #/apps/<name>,
// #/activity, #/system, #/settings.

const POLL_MS = 12_000
// While a Wake or Suspend is settling, poll fast so the page follows it.
const FAST_POLL_MS = 2_000
const FAST_POLL_FOR_MS = 90_000
const REQUEST_TIMEOUT_MS = 8_000

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const PINS = 16
const COMPUTE_KEY = 'homelab.compute'
const COMPUTE_REFRESH_MS = 10 * MINUTE

const clock = (date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function duration(ms) {
  const minutes = Math.max(0, Math.round(ms / MINUTE))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${minutes % 60} m`
}

// A login like "nik@github" reads as "nik"; a route name stays as it is.
const who = (by) => by.split('@')[0]

const startOfDay = (date) => {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/**
 * compute's awake periods between from and to, as [start, end] Dates, from
 * gateway's events and its current state. Exported for tests.
 */
export function awakeSpans(events, awake, since, from, to) {
  const evs = events
    .filter((e) => e.type === 'woke' || e.type === 'suspended')
    .map((e) => ({ at: new Date(e.at), type: e.type }))
    .sort((a, b) => a.at - b.at)
  const before = evs.filter((e) => e.at < from)
  const after = evs.filter((e) => e.at >= from)
  // The state at `from`: the last event before it, else the opposite of the
  // next one, else (no events at all) the current state since `since`.
  let on, start
  if (before.length) on = before[before.length - 1].type === 'woke'
  else if (after.length) on = after[0].type === 'suspended'
  else on = Boolean(awake)
  if (on) start = evs.length ? from : new Date(Math.max(from, new Date(since)))
  const spans = []
  for (const e of after.filter((x) => x.at < to)) {
    if (e.type === 'woke' && !start) start = e.at
    if (e.type === 'suspended' && start) {
      spans.push([start, e.at])
      start = null
    }
  }
  if (start && start < to) spans.push([start, to])
  return spans
}

/** How long compute has been awake since local midnight. Exported for tests. */
export function awakeToday(events, awake, since, now = new Date()) {
  return awakeSpans(events, awake, since, startOfDay(now), now).reduce((sum, [a, b]) => sum + (b - a), 0)
}

/** Stacks with Jobs pending in homelab-jobs while compute is awake. Exported for tests. */
export function busyStacks(status, awake) {
  if (!awake) return []
  return Object.entries(status?.jobs_pending ?? {})
    .filter(([, n]) => n > 0)
    .map(([stack]) => stack)
    .sort()
}

/**
 * How many of the chip's 16 pins are lit: the share of the idle window left
 * before compute may sleep. All lit when nothing will suspend it. Exported for tests.
 */
export function pinsLit(sleepsAt, idleWindowSeconds, now = new Date()) {
  if (!sleepsAt || !idleWindowSeconds) return PINS
  const left = (new Date(sleepsAt) - now) / (idleWindowSeconds * 1000)
  return Math.max(0, Math.min(PINS, Math.ceil(left * PINS)))
}

/** Bytes as GB: one decimal below 100 ("1.2"), whole above ("412"). */
export const gb = (bytes) => {
  const n = bytes / 2 ** 30
  return n < 100 ? n.toFixed(1) : String(Math.round(n))
}

/** Seconds of uptime as "41 d 6 h", "6 h 12 m" or "12 min". */
export function uptime(seconds) {
  const m = Math.floor(seconds / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ${m % 60} m`
  return `${Math.floor(h / 24)} d ${h % 24} h`
}

/**
 * One event as the log shows it: { kind (for its square), filter, title, detail }.
 * woke.by is a route name (an app's request) or a tailnet login (the UI's
 * Wake); empty when gateway didn't send the wake. Exported for tests.
 */
export function eventLine(e) {
  if (e.type === 'jobs') {
    return { kind: 'jobs', filter: 'jobs', title: `${e.count} Job${e.count === 1 ? '' : 's'} finished`, detail: e.stack }
  }
  if (e.type === 'woke') {
    const by = !e.by ? 'not by gateway: power button or another machine' : e.by.includes('@') ? `Wake from ${who(e.by)}` : `${e.by} request`
    return { kind: 'up', filter: 'compute', title: 'compute woke', detail: e.seconds ? `${by} · up in ${e.seconds.toFixed(1)} s` : by }
  }
  return { kind: 'asleep', filter: 'compute', title: 'compute suspended', detail: e.reason === 'idle' ? 'idle' : 'Suspend button or power' }
}

// ---- Marks: the homelab design's identity and Home ----

const C = { on: '#39E75F', idle: '#C9A400', bad: '#FF5A4F', text: '#F2F2F2', dim: '#3A3A3A', line: '#4A4A4A' }

const LOGO = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 32 32"><path d="M16 4L28 13V28H4V13Z" fill="none" stroke="currentColor" stroke-width="3"/><rect class="logo-light" x="17" y="15" width="7" height="7"/></svg>`

// Pins clockwise from the top-left; the last one goes dark first.
const PIN_PATHS = [
  'M39 18v12', 'M53 18v12', 'M67 18v12', 'M81 18v12',
  'M90 39h12', 'M90 53h12', 'M90 67h12', 'M90 81h12',
  'M81 90v12', 'M67 90v12', 'M53 90v12', 'M39 90v12',
  'M18 81h12', 'M18 67h12', 'M18 53h12', 'M18 39h12',
]
const CORES = [[43, 43], [62, 43], [43, 62], [62, 62]]

// compute as a chip: cores lit while awake, pins count down to sleep.
function chip(state, lit) {
  const awake = state === 'awake'
  const waking = state === 'waking'
  const color = awake ? C.on : waking ? C.idle : C.line
  const pins = PIN_PATHS.map((d, i) => `<path d="${d}" stroke="${awake && i < lit ? C.on : C.dim}" stroke-width="2"/>`).join('')
  const cores = CORES.map(([x, y], i) =>
    awake
      ? `<rect x="${x}" y="${y}" width="15" height="15" fill="${C.on}"/>`
      : `<rect class="${waking ? 'core-wake' : ''}" style="animation-delay:${i * 200}ms" x="${x}" y="${y}" width="15" height="15" stroke="${waking ? C.idle : C.dim}" stroke-width="1.5"/>`,
  ).join('')
  const label = awake
    ? `compute chip: cores lit, ${lit} of ${PINS} pins lit`
    : waking
      ? 'compute chip: cores lighting up'
      : 'compute chip: cores empty, pins dark'
  return `<svg class="chip" role="img" aria-label="${label}" viewBox="0 0 120 120" fill="none" stroke-linecap="square">${
    awake ? `<rect x="24" y="24" width="72" height="72" fill="${C.on}" opacity=".08"/>` : ''
  }<rect x="30" y="30" width="60" height="60" stroke="${color}" stroke-width="2"/>${pins}${cores}${
    state === 'asleep' ? `<circle cx="60" cy="60" r="2.5" fill="${C.idle}"/>` : ''
  }</svg>`
}

// One state, three cues: colour, shape (filled / hollow / dashed) and a word.
const STATE_WORD = { up: 'up', asleep: 'asleep', jobs: 'jobs pending', unknown: 'unknown' }
const square = (kind, size = 10) => {
  const s = size
  if (kind === 'up') return `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 16 16"><rect x="1" y="1" width="14" height="14" fill="${C.on}"/></svg>`
  if (kind === 'jobs') return `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" fill="none" stroke="${C.idle}" stroke-width="2.5" stroke-dasharray="3 2"/></svg>`
  const color = kind === 'asleep' ? C.idle : C.line
  return `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" fill="none" stroke="${color}" stroke-width="2.5"/></svg>`
}

const ICON = {
  home: '<path d="M4 11l8-7 8 7v9H4z"/>',
  apps: '<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/>',
  activity: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
  system: '<rect x="4" y="4" width="16" height="6"/><rect x="4" y="14" width="16" height="6"/><path d="M8 7h1M8 17h1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  power: '<path d="M12 3v8"/><path d="M6.5 7a8 8 0 1 0 11 0"/>',
}
const icon = (name, size = 20) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square">${ICON[name]}</svg>`

const TABS = [
  ['home', 'Home', '#/'],
  ['apps', 'Apps', '#/apps'],
  ['activity', 'Activity', '#/activity'],
  ['system', 'System', '#/system'],
]

/**
 * Renders the page into `container` and starts polling. Returns a cleanup
 * function that stops polling.
 */
export function mountUi(container, options) {
  const { hostdBaseUrl, gatewayBaseUrl, intervalMs = POLL_MS } = options

  container.innerHTML = `
    <header class="top">
      <span class="brand">${LOGO}<span>homelab</span></span>
      <span id="hub" class="meta mono">hub</span>
    </header>
    <p id="action-error" role="alert" hidden></p>
    <main id="view"></main>
    <nav class="tabs" aria-label="Sections">${TABS.map(
      ([id, label, href]) => `<a class="tab" data-tab="${id}" href="${href}">${icon(id)}${label}</a>`,
    ).join('')}</nav>
  `
  const $ = (selector) => container.querySelector(selector)
  const hub = $('#hub')
  const view = $('#view')
  const errorElement = $('#action-error')

  let status = null // the last GET /status, or null if gateway didn't answer
  // compute's hardware and disk from hostd's GET /health, kept while compute
  // sleeps: { at, info }. localStorage is a convenience; it may be empty.
  let computeInfo = null
  try {
    computeInfo = JSON.parse(localStorage.getItem(COMPUTE_KEY))
  } catch {}
  let activityFilter = 'all' // 'all' | 'compute' | 'jobs'
  let showYesterday = false
  let pending = null // 'wake' | 'suspend' while one is settling
  let fastUntil = 0
  let pollInFlight = false
  let timerId = 0

  const showError = (message) => {
    errorElement.hidden = false
    errorElement.textContent = message
  }
  const clearError = () => {
    errorElement.hidden = true
  }

  const fetchWithTimeout = (url, init = {}) => {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timeoutId))
  }

  // Stacks from the deploys repo; an older gateway only knows its routes.
  const stacksOf = (st) =>
    st?.stacks?.length ? st.stacks : (st?.routes ?? []).map((r) => ({ name: r.name, services: [{ name: r.name }] }))

  // What the page knows right now, derived once per render.
  const snapshot = (now) => {
    const awake = status?.awake
    const known = status !== null && awake !== undefined && awake !== null
    const waking = pending === 'wake' || Boolean(status?.wake_pending && !awake)
    const state = waking ? 'waking' : known ? (awake ? 'awake' : 'asleep') : 'unknown'
    const routes = new Map((status?.routes ?? []).map((r) => [r.name, r]))
    const busy = busyStacks(status, known && awake)
    const apps = stacksOf(status).map((s) => {
      const route = routes.get(s.name)
      const jobs = status?.jobs_pending?.[s.name] ?? 0
      const kind = !known ? 'unknown' : busy.includes(s.name) ? 'jobs' : awake ? 'up' : 'asleep'
      return { ...s, route, jobs, kind }
    })
    return { now, awake, known, waking, state, apps }
  }

  // ---- Pages ----

  const hero = (s) => {
    const { now, state } = s
    const lit = state === 'awake' ? pinsLit(status.sleeps_at, status.idle_window_seconds, now) : 0
    let word, why, timer
    if (state === 'unknown') {
      word = pollInFlight ? 'checking…' : 'unknown'
      why = pollInFlight ? '' : 'gateway on hub didn’t answer'
    } else if (state === 'waking') {
      word = 'waking…'
      why = 'usually under 10 s'
    } else if (state === 'awake') {
      word = pending === 'suspend' ? 'suspending…' : 'awake'
      why = status.woken_by
        ? `${eventLine({ type: 'woke', by: status.woken_by }).detail} · ${duration(now - new Date(status.since))} ago`
        : `up ${duration(now - new Date(status.since))}`
      if (status.sleeps_at) {
        const left = new Date(status.sleeps_at) - now
        timer = left > MINUTE ? `sleeps in ${duration(left)}` : 'sleeps any moment'
      } else timer = status.suspend ? 'stays on until you suspend it' : 'auto-suspend is off'
    } else {
      word = 'asleep'
      const last = [...(status.events ?? [])].reverse().find((e) => e.type === 'suspended')
      why = `suspended ${clock(new Date(status.since))}${last?.reason === 'idle' ? ', idle' : ''}`
      if (status.wake && status.routes?.some((r) => r.wake))
        timer = `opening an app wakes it${status.last_wake_seconds ? ` in ~${Math.round(status.last_wake_seconds)} s` : ''}`
    }
    const kind = state === 'awake' ? 'up' : state === 'asleep' || state === 'waking' ? 'asleep' : 'unknown'
    const busy = pending !== null || state === 'waking' || (pollInFlight && !s.known)
    const canWake = !busy && state !== 'awake'
    const canSuspend = !busy && state === 'awake'
    return `
      <section class="panel hero">
        <div class="hero-top">
          ${chip(state, lit)}
          <div class="hero-text">
            <h1>compute</h1>
            <span class="state state-${kind}" aria-live="polite">${square(kind)}${word}</span>
            ${why ? `<span class="meta">${escapeHtml(why)}</span>` : ''}
            ${timer ? `<span class="mono">${timer}</span>` : ''}
          </div>
        </div>
        <div class="actions">
          <button type="button" class="btn ${canWake ? 'btn-go' : ''}" data-act="wake" ${canWake ? '' : 'disabled'}>${icon('power', 18)}${pending === 'wake' || state === 'waking' ? 'Waking…' : 'Wake'}</button>
          <button type="button" class="btn ${canSuspend ? 'btn-line' : ''}" data-act="suspend" ${canSuspend ? '' : 'disabled'}>${pending === 'suspend' ? 'Suspending…' : 'Suspend'}</button>
        </div>
      </section>`
  }

  // Home's apps tile: one square per app, the square carries its state.
  const appsTile = (s) => {
    const shown = s.apps.slice(0, 6)
    const jobs = s.apps.reduce((n, a) => n + a.jobs, 0)
    const line = !s.apps.length ? 'no apps yet' : jobs && s.awake ? `${jobs} job${jobs === 1 ? '' : 's'} pending` : `${s.apps.length} app${s.apps.length === 1 ? '' : 's'} ${s.state === 'awake' ? 'up' : s.state === 'unknown' ? '' : 'asleep'}`
    return `
      <a class="panel tile" href="#/apps">
        <span class="tile-head"><span>${icon('apps', 16)}apps</span></span>
        <span class="squares" role="img" aria-label="apps: ${shown.map((a) => `${escapeHtml(a.name)} ${STATE_WORD[a.kind]}`).join(', ') || 'none'}">${shown
          .map((a) => `<span class="sq-cell">${square(a.kind, 24)}<span class="mono">${escapeHtml(a.name.slice(0, 3))}</span></span>`)
          .join('')}</span>
        <span class="meta">${line}</span>
      </a>`
  }

  const meter = (used, total, label) =>
    `<span class="meter" role="img" aria-label="${label}"><span style="width:${Math.min(100, (used / total) * 100).toFixed(1)}%"></span></span>`

  // hub's memory, from gateway's GET /status.
  const hubMemory = () => {
    const h = status?.hub
    return h?.mem_total ? { used: h.mem_total - h.mem_available, total: h.mem_total } : null
  }

  const hubTile = () => {
    const mem = hubMemory()
    return `
      <a class="panel tile" href="#/system">
        <span class="tile-head"><span>${icon('system', 16)}hub</span></span>
        ${mem ? `<span><span class="tile-big mono">${gb(mem.used)}</span><span class="meta"> of ${gb(mem.total)} GB</span></span>${meter(mem.used, mem.total, `memory: ${gb(mem.used)} of ${gb(mem.total)} GB used`)}` : ''}
        <span class="meta">${status?.hub?.uptime_seconds ? `up ${uptime(status.hub.uptime_seconds)}` : status ? 'always on' : 'not answering'}</span>
      </a>`
  }

  const home = (s) => hero(s) + `<div class="tiles">${hubTile()}${appsTile(s)}</div>`

  const appRow = (a) => `
    <li><a class="row" href="#/apps/${encodeURIComponent(a.name)}">
      <span class="row-main">
        <span class="row-title">${escapeHtml(a.name)}</span>
        <span class="mono meta">${a.route ? `${escapeHtml(new URL(a.route.url).host)} · ${a.route.wake ? 'wakes compute' : 'doesn’t wake compute'}` : 'internal · not routed'}</span>
      </span>
      <span class="state state-${a.kind}">${square(a.kind)}${a.kind === 'jobs' ? `${a.jobs} pending` : STATE_WORD[a.kind]}</span>
    </a></li>`

  const apps = (s) => `
    <h1 class="page-title">Apps</h1>
    <p class="meta lead">Stacks on compute. Tap one for its status and settings.</p>
    ${s.apps.length ? `<ul class="list">${s.apps.map(appRow).join('')}</ul>` : `<p class="meta">${status ? 'No stacks in deploys yet.' : '—'}</p>`}
    <p class="meta">New apps appear here after their first deploy from the deploys repo.</p>`

  const app = (s, name) => {
    const a = s.apps.find((x) => x.name === name)
    const back = `<a class="back" href="#/apps">${icon('back', 18)}Apps</a>`
    if (!a) return `${back}<h1 class="page-title">${escapeHtml(name)}</h1><p class="meta">${status ? 'No such app in deploys.' : '—'}</p>`
    const r = a.route
    const last = r?.last_request ? new Date(r.last_request) : null
    return `
      ${back}
      <h1 class="page-title">${escapeHtml(a.name)}</h1>
      ${r ? `<span class="mono meta">${escapeHtml(new URL(r.url).host)}</span>
      <a class="btn btn-solid" href="${escapeHtml(r.url)}" target="_blank" rel="noopener">Open ${escapeHtml(a.name)}${icon('open', 18)}</a>` : ''}
      <section>
        <h2>Status</h2>
        <dl class="facts">
          <dt>State</dt><dd><span class="state state-${a.kind}">${square(a.kind)}${STATE_WORD[a.kind]}</span></dd>
          <dt>Jobs</dt><dd>${a.jobs ? `${a.jobs} pending${s.awake ? '' : ' · run once compute is awake'}` : 'none pending'}</dd>
          ${r ? `<dt>Last request</dt><dd>${last ? `${clock(last)} · ${duration(s.now - last)} ago` : 'none since gateway started'}</dd>` : ''}
          <dt>Services</dt><dd>${a.services.map((x) => escapeHtml(x.name)).join(', ')}</dd>
        </dl>
      </section>
      <section>
        <h2>${escapeHtml(a.name)} settings</h2>
        <dl class="facts">
          <dt>Wakes compute</dt><dd>${r ? (r.wake ? 'yes, a request wakes compute (~7 s)' : 'no, waits until compute is up') : 'not routed'}</dd>
        </dl>
        <p class="meta">Set in the deploys repo, in <span class="mono">${escapeHtml(a.name)}/compose.yml</span>’s <span class="mono">x-route</span> block; a push applies it.</p>
      </section>`
  }

  const dayBar = (name, from, to, s) => {
    const spans = s.known ? awakeSpans(status.events ?? [], s.awake, status.since, from, to) : []
    const pct = (t) => (((t - from) / DAY) * 100).toFixed(2)
    const aria = spans.length ? `${name}: awake ${spans.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(', ')}` : `${name}: asleep`
    return `<div class="day"><span class="meta">${name}</span><div class="track" role="img" aria-label="${aria}">${spans
      .map(([a, b]) => `<span style="left:${pct(a)}%;width:${Math.max(0.6, pct(b) - pct(a))}%"></span>`)
      .join('')}</div></div>`
  }

  const logRow = (x) => `
    <li><time class="mono meta" datetime="${x.e.at}">${clock(x.at)}</time>${square(x.kind)}<span class="row-main"><span>${escapeHtml(x.title)}</span>${x.detail ? `<span class="meta">${escapeHtml(x.detail)}</span>` : ''}</span></li>`

  const activity = (s) => {
    const evs = status?.events ?? []
    const today = startOfDay(s.now)
    const yesterday = new Date(today - DAY)
    const todays = evs.filter((e) => new Date(e.at) >= today)
    const count = (type) => todays.filter((e) => e.type === type).length
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
    const lines = [...evs]
      .reverse()
      .map((e) => ({ e, at: new Date(e.at), ...eventLine(e) }))
      .filter((x) => activityFilter === 'all' || x.filter === activityFilter)
    const todayLines = lines.filter((x) => x.at >= today)
    const olderLines = lines.filter((x) => x.at < today)
    return `
      <h1 class="page-title">Activity</h1>
      <section class="days">
        ${dayBar('Today', today, s.now, s)}
        ${dayBar('Yesterday', yesterday, today, s)}
        <div class="axis mono" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
        <p class="mono meta">${s.known ? `awake ${duration(awakeToday(evs, s.awake, status.since, s.now))} today · ${plural(count('woke'), 'wake')} · ${plural(count('suspended'), 'suspend')}` : ''}</p>
      </section>
      <div class="filters" role="group" aria-label="Show">${[
        ['all', 'All'],
        ['compute', 'compute'],
        ['jobs', 'Jobs'],
      ]
        .map(([f, label]) => `<button type="button" class="filter" data-filter="${f}" aria-pressed="${f === activityFilter}">${label}</button>`)
        .join('')}</div>
      <ol class="list log" aria-label="Today">${
        todayLines.length ? todayLines.map(logRow).join('') : `<li class="meta">${s.known ? 'Nothing yet today' : '—'}</li>`
      }</ol>
      ${
        !olderLines.length ? ''
        : showYesterday ? `<h2>Yesterday</h2><ol class="list log" aria-label="Yesterday">${olderLines.map(logRow).join('')}</ol>`
        : `<button type="button" class="btn btn-line" data-yesterday>Show yesterday</button>`
      }`
  }

  const system = (s) => {
    const kind = s.state === 'awake' ? 'up' : s.state === 'unknown' ? 'unknown' : 'asleep'
    const h = status?.hub
    const mem = hubMemory()
    const c = computeInfo?.info
    const lastWake = [...(status?.events ?? [])].reverse().find((e) => e.type === 'woke')
    const hardware = c && [c.cpu?.replace(/ with .*/, ''), c.mem_total && `${Math.round(c.mem_total / 2 ** 30)} GB`, c.os].filter(Boolean).join(' · ')
    return `
      <div class="title-row"><h1 class="page-title">System</h1><a class="icon-btn" href="#/settings" aria-label="Settings">${icon('gear')}</a></div>
      <section class="panel">
        <h2>hub</h2>
        <dl class="facts">
          <dt>Role</dt><dd>always on · wakes compute, proxies the apps</dd>
          ${h?.model ? `<dt>Hardware</dt><dd>${escapeHtml(h.model)}</dd>` : ''}
          ${mem ? `<dt>Memory</dt><dd>${gb(mem.used)} of ${gb(mem.total)} GB used${meter(mem.used, mem.total, `memory: ${Math.round((mem.used / mem.total) * 100)}% used`)}</dd>` : ''}
          ${h?.uptime_seconds ? `<dt>Up</dt><dd>${uptime(h.uptime_seconds)}</dd>` : ''}
          <dt>gateway</dt><dd><span class="state state-${status ? 'up' : 'unknown'}">${square(status ? 'up' : 'unknown')}${status ? `answering${status.gateway_since ? ` · up ${uptime((s.now - new Date(status.gateway_since)) / 1000)}` : ''}` : 'not answering'}</span></dd>
        </dl>
      </section>
      <section class="panel">
        <h2>compute</h2>
        <dl class="facts">
          <dt>State</dt><dd><span class="state state-${kind}">${square(kind)}${s.state}</span></dd>
          ${s.known ? `<dt>Since</dt><dd>${clock(new Date(status.since))} · ${duration(s.now - new Date(status.since))}</dd>` : ''}
          ${lastWake ? `<dt>Last wake</dt><dd>${clock(new Date(lastWake.at))} · ${escapeHtml(eventLine(lastWake).detail)}</dd>` : ''}
          ${hardware ? `<dt>Hardware</dt><dd>${escapeHtml(hardware)}</dd>` : ''}
          ${c?.disk ? `<dt>Disk</dt><dd>${gb(c.disk.used)} of ${gb(c.disk.total)} GB used${meter(c.disk.used, c.disk.total, `disk: ${Math.round((c.disk.used / c.disk.total) * 100)}% used`)}</dd>` : ''}
          <dt>Apps</dt><dd>${s.apps.length}</dd>
        </dl>
        ${c && s.state !== 'awake' ? `<p class="meta">Hardware and disk as of ${clock(new Date(computeInfo.at))}, when compute was last awake.</p>` : ''}
      </section>`
  }

  const settings = () => `
    <a class="back" href="#/system">${icon('back', 18)}System</a>
    <h1 class="page-title">Settings</h1>
    <section class="panel switches">
      <label class="switch"><span>Auto-wake<span class="meta">hub wakes compute when an app is opened. Off: apps wait until you press Wake.</span></span><input type="checkbox" role="switch" name="wake" ${status ? '' : 'disabled'} ${status?.wake ? 'checked' : ''} /></label>
      <label class="switch"><span>Auto-suspend<span class="meta">Suspends compute when idle, if hub woke it.</span></span><input type="checkbox" role="switch" name="suspend" ${status ? '' : 'disabled'} ${status?.suspend ? 'checked' : ''} /></label>
    </section>
    <a class="panel row" href="#/apps"><span class="row-main"><span>Per-app settings live on each app’s page</span><span class="meta">wake on request</span></span><span>Apps</span></a>`

  const route = () => {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
    return { page: parts[0] ?? 'home', arg: parts[1] && decodeURIComponent(parts[1]) }
  }

  let lastHtml = ''
  const render = () => {
    const s = snapshot(new Date())
    const { page, arg } = route()
    container.dataset.state = s.state
    hub.textContent = status === null && !pollInFlight ? 'can’t reach hub' : 'hub · always on'
    const html =
      page === 'apps' && arg ? app(s, arg)
      : page === 'apps' ? apps(s)
      : page === 'activity' ? activity(s)
      : page === 'system' ? system(s)
      : page === 'settings' ? settings(s)
      : home(s)
    // Same markup: leave the DOM (and focus) alone.
    if (html !== lastHtml) {
      lastHtml = html
      view.innerHTML = html
    }
    const tab = page === 'settings' ? 'system' : TABS.some(([id]) => id === page) ? page : 'home'
    for (const a of container.querySelectorAll('.tab')) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page')
      else a.removeAttribute('aria-current')
    }
  }

  const schedule = () => {
    clearTimeout(timerId)
    timerId = setTimeout(poll, Date.now() < fastUntil ? FAST_POLL_MS : intervalMs)
  }

  const poll = async () => {
    pollInFlight = true
    render()
    try {
      const response = await fetchWithTimeout(`${gatewayBaseUrl}/status`)
      status = response.ok ? await response.json() : null
    } catch {
      status = null
    }
    pollInFlight = false
    if (status?.awake && (!computeInfo || Date.now() - computeInfo.at > COMPUTE_REFRESH_MS)) void refreshCompute()
    // A pending action is done once the state it asked for shows up.
    if ((pending === 'wake' && status?.awake) || (pending === 'suspend' && status?.awake === false) || Date.now() > fastUntil) {
      pending = null
    }
    render()
    schedule()
  }

  // compute's hardware and disk, from hostd. Only while awake: hostd sleeps with it.
  const refreshCompute = async () => {
    try {
      const response = await fetchWithTimeout(`${hostdBaseUrl}/health`)
      if (!response.ok) return
      computeInfo = { at: Date.now(), info: await response.json() }
      try {
        localStorage.setItem(COMPUTE_KEY, JSON.stringify(computeInfo))
      } catch {}
      render()
    } catch {}
  }

  const act = async (kind, request) => {
    clearError()
    pending = kind
    fastUntil = Date.now() + FAST_POLL_FOR_MS
    render()
    const label = kind === 'wake' ? 'Wake' : 'Suspend'
    try {
      const response = await request()
      if (!response.ok) {
        pending = null
        showError(`${label} failed (HTTP ${response.status}).`)
      }
    } catch {
      pending = null
      showError(`${label} failed: could not reach the server.`)
    }
    void poll()
  }

  // Views are re-rendered, so listen on the container.
  const onClick = (event) => {
    const filter = event.target.closest('[data-filter]')
    if (filter) {
      activityFilter = filter.dataset.filter
      return render()
    }
    if (event.target.closest('[data-yesterday]')) {
      showYesterday = true
      return render()
    }
    const button = event.target.closest('[data-act]')
    if (!button || button.disabled) return
    // Suspend lives on hostd, Wake on gateway (compute can't wake itself).
    if (button.dataset.act === 'suspend') void act('suspend', () => fetchWithTimeout(`${hostdBaseUrl}/suspend`, { method: 'POST' }))
    else void act('wake', () => fetchWithTimeout(`${gatewayBaseUrl}/wake`, { method: 'POST' }))
  }

  // gateway's switches: POST sets one, form-encoded so the browser sends no
  // extra CORS preflight headers.
  const onChange = async (event) => {
    const input = event.target.closest('.switch input')
    if (!input) return
    clearError()
    input.disabled = true
    try {
      const response = await fetchWithTimeout(`${gatewayBaseUrl}/settings`, {
        method: 'POST',
        body: new URLSearchParams({ [input.name]: input.checked }),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const changed = await response.json()
      if (status) Object.assign(status, changed)
    } catch (error) {
      input.checked = !input.checked
      showError(`Changing the switch failed: ${error.message}.`)
    }
    input.disabled = false
    render()
  }

  // The loops pause with the tab: no animation or polling nobody sees.
  const onVisibility = () => {
    container.classList.toggle('paused', document.hidden)
    if (!document.hidden) void poll()
  }
  const onHash = () => {
    render()
    window.scrollTo(0, 0)
  }

  container.addEventListener('click', onClick)
  container.addEventListener('change', onChange)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('hashchange', onHash)

  void poll()
  // The countdown, pins and bars tick between polls.
  const tickId = setInterval(render, 30_000)

  return () => {
    clearTimeout(timerId)
    clearInterval(tickId)
    container.removeEventListener('click', onClick)
    container.removeEventListener('change', onChange)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('hashchange', onHash)
  }
}
