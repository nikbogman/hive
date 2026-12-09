# UI

**homelab**, the control page, served by the [hub program](../cmd/hub/README.md)
at `https://homelab.<tailnet>.ts.net/`: shows whether compute is awake,
what woke it and when it suspends again, and offers Wake/Suspend. The only
user-facing surface in the system. Dark, in a status-board palette (green,
yellow, red on near-black) used only for state and actions; every state also
has a shape and a word (filled = up, hollow = asleep, dashed = Jobs pending),
so it never relies on colour alone. Logo: a house with a status light, lit
while compute is awake. Design:
[homelab](https://claude.ai/artifact/96bS5R5gymbBVo1EQiVYmS), section
"Final v2". Per-app settings stay read-only: they live in `x-route`.

Go `html/template` pages, one stylesheet and one small script, all embedded
in the hub program's binary. No framework, no build step; it ships with the hub program's
releases.

## Pages

One bottom tab bar. Each page needs the caller's tailnet identity, like
`/status`.

| Path | Page |
|---|---|
| `/` | **Home**: compute as a chip (cores lit while awake; 16 pins count down the idle window to suspend), why it woke, Wake and Suspend, a hub tile (memory used, uptime) and an apps tile with one square per stack. |
| `/apps` | **Apps**: each stack, its hostname, whether it wakes compute, and its state. |
| `/apps/{name}` | One stack: Open, state, pending Jobs, last request, services, and its settings (read-only: they live in its `x-route` block in deploys). |
| `/activity` | Today and yesterday as bars with the day's wakes and suspends, then the log: who woke compute and how fast, why it slept, Jobs finished. `?filter=compute` or `jobs`; `?yesterday=1` shows yesterday's log. |
| `/system` | hub (hardware, memory, uptime, the program) and compute (state, last wake, hardware, disk; kept from its last awake moment while it sleeps); a gear opens `/settings`, the auto-wake and auto-suspend switches. |

## How it works

- [`ui.go`](ui.go) reads the hub program's `GET /status` body (the same JSON the
  endpoint serves) into a model per page; [`templates/pages.html`](templates/pages.html)
  renders it. Awake periods, the lit pins and how each event reads are in
  [`marks.go`](marks.go), with the chip, squares and icons. Times are in
  hub's time zone. Tests: `go test ./ui`.
- [`static/ui.js`](static/ui.js) refetches the page every 12 s (every 2 s for
  90 s after Wake or Suspend) with `X-Partial: 1`, which returns only
  `#app`'s contents, and swaps them in when they changed. It pauses while
  the tab is hidden.
- **Wake and Suspend** post to the hub program's `/wake` and `/suspend` (hub
  calls compute for the suspend). **The switches** post to `/settings`.
  Failures show in a line above the tabs.
- **Motion**: only while waking, the chip's cores pulse yellow; reduced
  motion turns it off.
- Static files are under `/static/`, with a content hash in their URLs so a
  release isn't served from cache.

## Development

`go test ./ui` renders every page from a fake status. To look at them, serve
`ui.New(fakeStatus)` on a local port from a throwaway test and open it in a
browser at phone width.
