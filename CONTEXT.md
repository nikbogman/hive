# hive

Domain glossary for this monorepo: the services and UI that let the user wake, monitor, and suspend comb from anywhere; the Stacks they wake comb for; and the root [`Taskfile.yml`](Taskfile.yml) that converges every device.

## Language

### Machines

Machines go by their hive names everywhere — docs, config, env vars, hostnames. Services are named for what they do.

**scout**:
Always-on device (a Pi Zero) that runs gateway. Runs no tailscaled: gateway's own tsnet node is its tailnet presence, under the same name. On the LAN because the magic packet is a broadcast. In the workload path only for gateway's routes; it's on Wi-Fi, so other Stacks skip it. Called raspberry until 2026-11-27.
_Avoid_: raspberry, Pi

**comb**:
The machine that sleeps/wakes and runs hostd and the Stacks. Called blackberry until 2026-11-27.
_Avoid_: blackberry, server

### System

**hive**:
Everything in this repo, taken together, and the UI's name: both machines, the services, the UI, the Stacks and the Taskfile that deploys to both machines. Called metal until 2026-11-27, and cloudberry before 2026-11-11.
_Avoid_: metal, cloudberry

**gateway**:
The service on scout. Sends Wake on `POST /wake` (the UI's Wake button, called from the browser), and fronts the Stacks in its routes file: reverse-proxies each route on its own port or under its own path on 443, wakes comb on request for routes flagged `wake` (holding the request until comb is Reachable), and suspends it again once each route has been without traffic for its `idle_minutes`, if gateway did the waking. The UI can switch auto-wake and auto-suspend off. Routes are `public` (Funnel) or tailnet-only. Before 2026-10-23 this was two services, waker (`/wake`) and gate (the routes); before 2026-09-12 it was also called gateway.
_Avoid_: waker, gate, proxy, reverse proxy, wake service, WoL plugin

**hostd**:
comb's own daemon: exposes Suspend and a reachability health check, and deploys the Stacks by pulling the deploys repo (stack sync). Carries no workload traffic and never reads Docker's state: the repo alone decides what runs. Fronted by its own `tailscale serve` instance; called by the UI, and by gateway for auto-suspend and its routes file.

**UI**:
Static browser app on Cloudflare Pages, branded **hive**: shows comb's state from gateway's `GET /status`, with Wake and Suspend. The only user-facing surface. Works only from a tailnet device: the browser calls gateway and hostd directly. Before 2026-10-23 it was served by edge, a relay on Railway, now removed.

**Reachable**:
Whether comb currently responds to hostd's health check. The UI polls this to decide which of Wake/Suspend is actionable.

**Wake**:
Sending a WoL magic packet to bring comb out of suspend. Always sent by gateway: on the UI's Wake button, on a request to a route flagged `wake`, or while a Stack with an `x-jobs` block has Jobs pending. Nothing else wakes comb.

**Suspend**:
Putting comb into suspend-to-RAM — the only sleep state supported. Full shutdown (ACPI S5) is out of scope: WoL after full power-off is unreliable across BIOS/NIC configs. Triggered via hostd by the UI's Suspend button, or by gateway after its idle timeout (only when gateway auto-woke comb).
_Avoid_: shutdown, sleep, power off

**Identity header**:
`Tailscale-User-Login`, injected by `tailscale serve` in front of hostd, and by gateway itself (a `WhoIs` lookup in its tsnet nodes) on scout. The entire auth mechanism — tailnet membership is the authorization boundary, no separate allow-list. The UI's calls carry the login of the user on the browser's device. Exception: gateway's `/wake` also accepts a `127.0.0.1` caller in its place, for a shell on scout itself. Auto-wake doesn't use it: it sends WoL in-process.
_Avoid_: auth token, login header

### Provisioning

**Deploy**:
A `task` run (repo root `Taskfile.yml`) that converges scout and comb over ssh. Manual only — never automatic or scheduled. Sets devices up and ships what doesn't update itself (units, environment, secrets); Stacks, routes and the gateway and hostd binaries update by pull.
_Avoid_: playbook run, apply

### Workloads

**Stack**:
A user-facing workload at `<name>/` in the [deploys](https://github.com/nikbogman/deploys) repo, run as plain Docker Compose on comb and deployed by hostd's stack sync on a push to `main` — outside this repo's Deploy. Its secrets are in `<name>/secrets.env`, sops-encrypted. gateway knows only those with an `x-route` or `x-jobs` block. See its [README](https://github.com/nikbogman/deploys/blob/main/README.md).
_Avoid_: service (this repo's term for gateway/hostd; Platform and waker-service are old names for the set), workload (fine informally, but "stack" is the file/directory unit)

**Job**:
One unit of background work an app asks a Stack to do: a `type`, a JSON payload, and later a result or an error. Held by hive-jobs as queued, running, done or dead (after 5 failed attempts). Queued and running Jobs are its Stack's pending count, which keeps comb awake.
_Avoid_: task (that's `task`, the Deploy), message, bee worker (it runs Jobs; it isn't one)

**hive-jobs**:
The Cloudflare Worker and Durable Object at [`deployments/hive-jobs`](deployments/hive-jobs/) that holds the Jobs. Apps enqueue with [`@hive/jobs`](packages/jobs/); bee workers claim; gateway keeps a WebSocket to it for the pending counts. It never calls out: every connection starts from the caller.
_Avoid_: queue (fine informally), jobs service

**bee worker**:
A Stack that runs Jobs: its container's entrypoint is **bee** ([`cmd/bee`](cmd/bee/main.go), Go package [`internal/worker`](internal/worker/worker.go)), which claims Jobs from hive-jobs, heartbeats their leases, and passes each to the Stack's own long-running **worker process** as one JSON line on stdin, reading one JSON line back from stdout. In code the package is `worker`; in docs, say bee worker for the whole and bee for the binary.
_Avoid_: consumer, sidecar, bee module
