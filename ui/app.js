// hive: comb's control page. Everything shown comes from gateway's
// GET /status (gateway probes comb, keeps the last two days of wakes and
// suspends, and the stacks from the deploys repo); Wake goes to gateway,
// Suspend to hostd.

const LOGO = `<svg viewBox="0 0 64 64" aria-hidden="true"><polygon points="32,5 55.4,18.5 55.4,45.5 32,59 8.6,45.5 8.6,18.5" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/><polygon class="logo-cell" points="32,17 45,24.5 45,39.5 32,47 19,39.5 19,24.5"/></svg>`

const POLL_MS = 12_000
// While a Wake or Suspend is settling, poll fast so the page follows it.
const FAST_POLL_MS = 2_000
const FAST_POLL_FOR_MS = 90_000
const REQUEST_TIMEOUT_MS = 8_000

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

// One honey tone per stack, in the order the stacks come.
const STACK_COLORS = ['#EBA53A', '#B9852F', '#D9A55C', '#C98A2E', '#F0C277']
// Phone cell: 66 x 76.2, 4 px gap, every other row shifted half a step.
const CELL_W = 66
const CELL_H = 76.2
const STEP_X = 70
const STEP_Y = 60.6
const COMB_W = 358
const PER_ROW = 5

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

/**
 * comb's awake periods between from and to, as [start, end] Dates, from
 * gateway's events and its current state. Exported for tests.
 */
export function awakeSpans(events, awake, since, from, to) {
  const evs = events.map((e) => ({ at: new Date(e.at), type: e.type })).sort((a, b) => a.at - b.at)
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

/** How long comb has been awake since local midnight. Exported for tests. */
export function awakeToday(events, awake, since, now = new Date()) {
  return awakeSpans(events, awake, since, startOfDay(now), now).reduce((sum, [a, b]) => sum + (b - a), 0)
}

/**
 * Lays the cells out as a honeycomb: rows of up to PER_ROW, each centred, and
 * a row the same length as the one above shifted half a step so they
 * interlock. Exported for tests.
 */
export function combLayout(count) {
  // Rows alternate k and k+1 cells, so a few cells cluster like real comb
  // (3 -> 1 over 2, 7 -> 2, 3, 2) instead of a flat line.
  const k = Math.min(PER_ROW - 1, Math.max(1, Math.floor(Math.sqrt(count))))
  const rows = []
  for (let left = count; left > 0; ) {
    const n = Math.min(left, rows.length % 2 ? k + 1 : k)
    rows.push(n)
    left -= n
  }
  const cells = []
  let prevX = null
  rows.forEach((n, r) => {
    let x = (COMB_W - (n * STEP_X - (STEP_X - CELL_W))) / 2
    // Same parity as the row above means the centres line up: shift to interlock.
    if (prevX !== null && Math.abs(((x - prevX) / (STEP_X / 2)) % 2) < 0.01) x += STEP_X / 2
    prevX = x
    for (let i = 0; i < n; i++) cells.push({ x: x + i * STEP_X, y: r * STEP_Y })
  })
  const minX = cells.length ? Math.min(...cells.map((c) => c.x)) : 0
  for (const c of cells) c.x -= minX
  const width = cells.length ? Math.max(...cells.map((c) => c.x)) + CELL_W : 0
  const height = cells.length ? (rows.length - 1) * STEP_Y + CELL_H : 0
  return { cells, width, height }
}

// The tag of an image reference: "ghcr.io/a/b:v3@sha256:..." -> "v3".
const imageTag = (image = '') => {
  const ref = image.split('@')[0]
  const i = ref.lastIndexOf(':')
  return i > ref.lastIndexOf('/') ? ref.slice(i + 1) : ''
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/**
 * Renders the page into `container` and starts polling. Returns a cleanup
 * function that stops polling.
 */
/** Stacks a bee is working right now: comb awake and Jobs pending in hive-jobs. Exported for tests. */
export function busyStacks(status, awake) {
  if (!awake) return []
  return Object.entries(status?.jobs_pending ?? {})
    .filter(([, n]) => n > 0)
    .map(([stack]) => stack)
    .sort()
}

// A bee from the design (designs/Home.dc.html): wings, head, striped abdomen.
const BEE_DEFS = '<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs><linearGradient id="bee-wing" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF8EA" stop-opacity="0.85"/><stop offset="1" stop-color="#E9D7AE" stop-opacity="0.3"/></linearGradient><clipPath id="bee-abd"><polygon points="13.5,20 26.5,20 28,25.5 26.5,31.5 20,39 13.5,31.5 12,25.5"/></clipPath></defs></svg>'
const BEE = '<svg class="bee-fly" width="22" height="22" viewBox="0 0 40 40"><polygon points="18,15 3,6 3,11 9,16 17.5,17" fill="url(#bee-wing)"/><polygon points="22,15 37,6 37,11 31,16 22.5,17" fill="url(#bee-wing)"/><polygon points="20,11 24.5,13.6 24.5,19 20,21.6 15.5,19 15.5,13.6" fill="#2A2116"/><g clip-path="url(#bee-abd)"><rect x="10" y="19" width="20" height="21" fill="#F2AE3C"/><rect x="10" y="24" width="20" height="3.2" fill="#0E0B07"/><rect x="10" y="30" width="20" height="9" fill="#0E0B07"/></g></svg>'

export function mountUi(container, options) {
  const { hostdBaseUrl, gatewayBaseUrl, intervalMs = POLL_MS } = options

  container.innerHTML = `
    <header class="top">
      <h1 class="brand">${LOGO}<span>hive</span></h1>
      <span id="scout" class="meta">scout</span>
    </header>

    <section class="machine" aria-labelledby="state">
      <span id="mark" class="mark" aria-hidden="true"><span></span><span></span><span></span></span>
      <div class="machine-text">
        <p id="state" class="state" aria-live="polite">Checking…</p>
        <p id="subtitle" class="meta"></p>
      </div>
      <button id="primary" class="action" type="button" disabled>Wake</button>
    </section>
    <p id="action-error" role="alert" hidden></p>

    <section aria-labelledby="stacks-heading">
      <div class="heading"><h2 id="stacks-heading">Stacks</h2><span id="stacks-count" class="meta"></span></div>
      <div id="comb" class="comb"></div>
    </section>

    <section aria-labelledby="automation-heading">
      <div class="heading"><h2 id="automation-heading">Automation</h2></div>
      <label class="switch"><span><span>Auto-wake</span><span class="meta">scout wakes comb when a stack is opened</span></span><input type="checkbox" role="switch" name="wake" disabled /></label>
      <label class="switch"><span><span>Auto-suspend</span><span class="meta">suspends comb when idle, if scout woke it</span></span><input type="checkbox" role="switch" name="suspend" disabled /></label>
    </section>


    <section aria-labelledby="activity-heading">
      <div class="heading"><h2 id="activity-heading">Activity</h2><span id="on-today" class="meta"></span></div>
      <div id="days" class="days"></div>
      <div class="axis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      <ol id="events" class="events"></ol>
    </section>
  `
  const $ = (selector) => container.querySelector(selector)
  const scout = $('#scout')
  const mark = $('#mark')
  const stateLabel = $('#state')
  const subtitle = $('#subtitle')
  const primary = $('#primary')
  const errorElement = $('#action-error')
  const stacksHeading = $('#stacks-heading')
  const stacksCount = $('#stacks-count')
  const comb = $('#comb')
  const onToday = $('#on-today')
  const days = $('#days')
  const events = $('#events')
  const switches = container.querySelectorAll('.switch input')

  let status = null // the last GET /status, or null if gateway didn't answer
  let pending = null // 'wake' | 'suspend' while one is settling
  let fastUntil = 0
  let pollInFlight = false
  let timerId = 0
  let combKey = ''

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

  // Rebuilt only when the stacks or the state change, so the fill plays once
  // per wake and not on every poll.
  const renderComb = (awake) => {
    const stacks = stacksOf(status)
    const busy = busyStacks(status, awake)
    const key = JSON.stringify([stacks, awake, busy])
    if (key === combKey) return
    combKey = key
    const urls = new Map((status?.routes ?? []).map((r) => [r.name, r.url]))
    const items = stacks.flatMap((s, si) =>
      s.services.map((svc) => ({ stack: s.name, svc, color: STACK_COLORS[si % STACK_COLORS.length], url: urls.get(s.name) })),
    )
    const { cells, width, height } = combLayout(items.length)
    comb.style.width = `${width}px`
    comb.style.height = `${height}px`
    comb.innerHTML = items
      .map((it, i) => {
        const tag = imageTag(it.svc.image)
        const label = `${it.svc.name}, stack ${it.stack}, ${awake ? 'awake' : 'asleep'}`
        const body = `<span class="cell-fill" style="--c:${it.color};animation-delay:${i * 140}ms"></span><span class="cell-sheen" style="animation-delay:${900 + i * 140}ms"></span><span class="cell-name">${escapeHtml(it.svc.name)}</span>${tag ? `<span class="cell-tag">${escapeHtml(tag)}</span>` : ''}`
        const pos = `left:${cells[i].x}px;top:${cells[i].y}px`
        return it.url
          ? `<a class="cell" href="${escapeHtml(it.url)}" target="_blank" rel="noopener" style="${pos}" aria-label="Open ${escapeHtml(it.stack)}: ${escapeHtml(label)}">${body}</a>`
          : `<span class="cell" role="img" style="${pos}" aria-label="${escapeHtml(label)}">${body}</span>`
      })
      .join('')
    // One bee per busy stack, orbiting that stack's first cell.
    const bees = busy
      .map((stack) => items.findIndex((it) => it.stack === stack))
      .filter((i) => i >= 0)
      .map((i) => {
        const cx = cells[i].x + CELL_W / 2
        const cy = cells[i].y + CELL_H / 2
        return `<span class="bee" aria-hidden="true" style="left:${cx}px;top:${cy}px"><span class="bee-orbit">${BEE}</span></span>`
      })
    if (bees.length) comb.innerHTML += BEE_DEFS + bees.join('')
    const services = items.length
    stacksCount.textContent = stacks.length
      ? `${stacks.length} stack${stacks.length === 1 ? '' : 's'} · ${services} component${services === 1 ? '' : 's'}`
      : ''
    if (!stacks.length && status) comb.innerHTML = '<p class="meta">No stacks in deploys yet.</p>'
  }

  const renderActivity = (now, known, awake) => {
    const evs = status?.events ?? []
    const today = startOfDay(now)
    const yesterday = new Date(today - DAY)
    const bar = (name, from, to) => {
      const spans = known ? awakeSpans(evs, awake, status.since, from, to) : []
      const pct = (t) => (((t - from) / DAY) * 100).toFixed(2)
      const aria = spans.length ? `${name} awake ${spans.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(', ')}` : `${name} asleep`
      return `<div class="day"><span>${name}</span><div class="track" role="img" aria-label="${aria}">${spans
        .map(([a, b]) => `<span style="left:${pct(a)}%;width:${Math.max(0.6, pct(b) - pct(a))}%"></span>`)
        .join('')}</div></div>`
    }
    days.innerHTML = bar('Yesterday', yesterday, today) + bar('Today', today, now)
    onToday.textContent = known ? `${duration(awakeToday(evs, awake, status.since, now))} on today` : ''

    const recent = [...evs].reverse().slice(0, 5)
    events.replaceChildren(
      ...recent.map((e) => {
        const at = new Date(e.at)
        const li = document.createElement('li')
        const time = document.createElement('time')
        time.dateTime = e.at
        time.textContent = `${at >= today ? 'Today' : 'Yest.'} ${clock(at)}`
        const label = document.createElement('span')
        label.className = e.type
        label.textContent = e.type === 'woke' ? 'Woke' : 'Suspended'
        li.append(time, label)
        return li
      }),
    )
    if (!recent.length) {
      const li = document.createElement('li')
      li.className = 'meta'
      li.textContent = known ? 'Nothing in the last two days' : '—'
      events.replaceChildren(li)
    }
  }

  const render = () => {
    const now = new Date()
    const awake = status?.awake
    const known = status !== null && awake !== undefined && awake !== null
    const waking = pending === 'wake' || (status?.wake_pending && !awake)
    const state = known ? (awake ? 'awake' : 'asleep') : 'unknown'
    container.dataset.state = waking ? 'waking' : state

    scout.textContent = status === null && !pollInFlight ? "can't reach scout" : 'scout · always on'

    if (!known) {
      stateLabel.textContent = status === null && !pollInFlight ? 'comb: unknown' : 'Checking…'
      subtitle.textContent = status === null && !pollInFlight ? 'gateway on scout didn’t answer.' : ''
    } else if (waking) {
      stateLabel.textContent = 'Waking comb…'
      subtitle.textContent = 'usually under 10 s'
    } else if (pending === 'suspend' && awake) {
      stateLabel.textContent = 'Suspending comb…'
      subtitle.textContent = ''
    } else if (awake) {
      stateLabel.textContent = 'comb is awake'
      const parts = [duration(now - new Date(status.since))]
      if (status.woken_by) parts.push(`woken by ${who(status.woken_by)}`)
      if (status.sleeps_at) {
        const left = new Date(status.sleeps_at) - now
        parts.push(left > MINUTE ? `sleeps in ${duration(left)}` : 'sleeps any moment')
      } else {
        parts.push(status.suspend ? 'stays on until you suspend it' : 'auto-suspend is off')
      }
      subtitle.textContent = parts.join(' · ')
    } else {
      stateLabel.textContent = 'comb is asleep'
      const parts = [`since ${clock(new Date(status.since))}`]
      if (status.wake && status.routes.some((r) => r.wake)) parts.push('opening a stack wakes it')
      subtitle.textContent = parts.join(' · ')
    }
    mark.className = `mark${known && awake ? ' live' : waking ? ' waking' : ''}`

    const showWake = !known || !awake
    primary.className = showWake ? 'action wake' : 'action'
    primary.textContent = waking ? 'Waking…' : pending === 'suspend' ? 'Suspending…' : showWake ? 'Wake' : 'Suspend'
    primary.disabled = pending !== null || waking || (pollInFlight && !known)

    stacksHeading.textContent = known && awake ? 'Running' : 'Stacks'
    renderComb(Boolean(known && awake))
    renderActivity(now, known, awake)

    for (const input of switches) {
      if (status && document.activeElement !== input) {
        input.checked = status[input.name]
        input.disabled = false
      }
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
    // A pending action is done once the state it asked for shows up.
    if ((pending === 'wake' && status?.awake) || (pending === 'suspend' && status?.awake === false) || Date.now() > fastUntil) {
      pending = null
    }
    render()
    schedule()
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

  primary.addEventListener('click', () => {
    if (status?.awake) {
      // Suspend lives on hostd, Wake on gateway (comb can't wake itself).
      void act('suspend', () => fetchWithTimeout(`${hostdBaseUrl}/suspend`, { method: 'POST' }))
    } else {
      void act('wake', () => fetchWithTimeout(`${gatewayBaseUrl}/wake`, { method: 'POST' }))
    }
  })

  // gateway's switches: POST sets one, form-encoded so the browser sends no
  // extra CORS preflight headers.
  for (const input of switches) {
    input.addEventListener('change', async () => {
      clearError()
      input.disabled = true
      try {
        const response = await fetchWithTimeout(`${gatewayBaseUrl}/settings`, {
          method: 'POST',
          body: new URLSearchParams({ [input.name]: input.checked }),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const settings = await response.json()
        if (status) Object.assign(status, settings)
      } catch (error) {
        input.checked = !input.checked
        showError(`Changing the switch failed: ${error.message}.`)
      }
      input.disabled = false
      render()
    })
  }

  // The loops pause with the tab: no animation or polling nobody sees.
  const onVisibility = () => {
    container.classList.toggle('paused', document.hidden)
    if (!document.hidden) void poll()
  }
  document.addEventListener('visibilitychange', onVisibility)

  void poll()
  // "sleeps in" and the bars tick between polls.
  const tickId = setInterval(render, 30_000)

  return () => {
    clearTimeout(timerId)
    clearInterval(tickId)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
