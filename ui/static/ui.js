// homelab's only script. The hub program renders every page; this refreshes #app
// (12 s, 2 s while a Wake or Suspend settles, paused while hidden) and sends
// Wake, Suspend and the switches, then refreshes at once.
const app = document.getElementById('app')
const errorBox = document.getElementById('action-error')
let fastUntil = 0
let timer = 0

const schedule = () => {
  clearTimeout(timer)
  timer = setTimeout(refresh, Date.now() < fastUntil ? 2000 : 12000)
}

async function refresh() {
  if (!document.hidden) {
    try {
      const response = await fetch(location.href, { headers: { 'X-Partial': '1' } })
      const html = await response.text()
      // Same markup: leave the DOM (and focus) alone.
      if (response.ok && html !== app.innerHTML) app.innerHTML = html
    } catch {}
  }
  schedule()
}

const showError = (message) => {
  errorBox.textContent = message
  errorBox.hidden = !message
}

const post = async (url, body) => {
  showError('')
  try {
    const response = await fetch(url, { method: 'POST', body })
    if (!response.ok) showError(`That didn’t work (HTTP ${response.status}).`)
  } catch {
    showError('Couldn’t reach hub.')
  }
  fastUntil = Date.now() + 90_000
  refresh()
}

app.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-post]')
  if (!button || button.disabled) return
  button.disabled = true
  button.lastChild.textContent = button.dataset.busy
  post(button.dataset.post)
})

// Form-encoded, like a plain form would send.
app.addEventListener('change', (event) => {
  const input = event.target.closest('input[data-setting]')
  if (input) post('/settings', new URLSearchParams({ [input.name]: input.checked }))
})

document.addEventListener('visibilitychange', () => {
  app.classList.toggle('paused', document.hidden)
  if (!document.hidden) refresh()
})

schedule()
