# homelab

Domain glossary for this monorepo: the services and UI that let the user wake, monitor, and suspend compute from anywhere; the Stacks they wake compute for; and the root [`Taskfile.yml`](Taskfile.yml) that converges every device.

## Language

### Machines

Machines go by their homelab names everywhere — docs, config, env vars, hostnames. Services are named for what they do.

**hub**:
Always-on device (an H96 Max TV box, Armbian, Ethernet) that runs gateway, and also hosts apps from the deploys repo that aren't homelab's concern. Runs its own tailscaled (the `hub` node, for those apps' `tailscale serve`); gateway's tsnet nodes, **waker** among them, are separate devices. On the LAN because the magic packet is a broadcast. In the workload path only for gateway's routes; other Stacks skip it. Called scout until 2026-12-09, and raspberry (a Pi Zero) until 2026-11-27.
_Avoid_: scout, raspberry, Pi

**compute**:
The machine that sleeps/wakes and runs hostd and the Stacks. Called comb until 2026-12-09, and blackberry until 2026-11-27.
_Avoid_: comb, blackberry, server

**waker**:
gateway's own tsnet node on hub (`waker.<tailnet>.ts.net`): serves `/wake`, `/settings` and `/status`, and carries gateway's calls to hostd. Called scout until 2026-12-09. Not a separate service: it was one before 2026-10-23, and the name was kept on purpose for the node.

### System

**homelab**:
Everything in this repo, taken together, and the UI's name: both machines, the services, the UI, the Stacks and the Taskfile that deploys to both machines. Called hive until 2026-12-09, metal until 2026-11-27, and cloudberry before 2026-11-11.
_Avoid_: hive, metal, cloudberry

**gateway**:
The service on hub. Sends Wake on `POST /wake` (the UI's Wake button, called from the browser), and fronts the Stacks in its routes file: reverse-proxies each route on its own port or under its own path on 443, wakes compute on request for routes flagged `wake` (holding the request until compute is Reachable), and suspends it again once each route has been without traffic for its `idle_minutes`, if gateway did the waking. The UI can switch auto-wake and auto-suspend off. Routes are `public` (Funnel) or tailnet-only. Before 2026-10-23 this was two services, waker (`/wake`) and gate (the routes); before 2026-09-12 it was also called gateway.
_Avoid_: gate, proxy, reverse proxy, wake service, WoL plugin

**hostd**:
compute's own daemon: exposes Suspend and a reachability health check, and deploys the Stacks by pulling the deploys repo (stack sync). Carries no workload traffic and never reads Docker's state: the repo alone decides what runs. Fronted by its own `tailscale serve` instance; called by the UI, and by gateway for auto-suspend and its routes file.

**UI**:
The control page, branded **homelab**, served by gateway on hub (`https://waker.<tailnet>.ts.net/`): shows compute's state, from the same data as gateway's `GET /status`, with Wake and Suspend. The only user-facing surface. Works only from a tailnet device. It was static files on Cloudflare Pages until v0.8.0, and before 2026-10-23 was served by edge, a relay on Railway, now removed.

**Reachable**:
Whether compute currently responds to hostd's health check. The UI polls this to decide which of Wake/Suspend is actionable.

**Wake**:
Sending a WoL magic packet to bring compute out of suspend. Always sent by gateway: on the UI's Wake button, on a request to a route flagged `wake`, or while a Stack with an `x-jobs` block has Jobs pending. Nothing else wakes compute.

**Suspend**:
Putting compute into suspend-to-RAM — the only sleep state supported. Full shutdown (ACPI S5) is out of scope: WoL after full power-off is unreliable across BIOS/NIC configs. Triggered via hostd by the UI's Suspend button, or by gateway after its idle timeout (only when gateway auto-woke compute).
_Avoid_: shutdown, sleep, power off

**Identity header**:
`Tailscale-User-Login`, injected by `tailscale serve` in front of hostd, and by gateway itself (a `WhoIs` lookup in its tsnet nodes) on hub. The entire auth mechanism — tailnet membership is the authorization boundary, no separate allow-list. The UI's calls carry the login of the user on the browser's device. Exception: gateway's `/wake` also accepts a `127.0.0.1` caller in its place, for a shell on hub itself. Auto-wake doesn't use it: it sends WoL in-process.
_Avoid_: auth token, login header

### Provisioning

**Deploy**:
A `task` run (repo root `Taskfile.yml`) that converges hub and compute over ssh. Manual only — never automatic or scheduled. Sets devices up and ships what doesn't update itself (units, environment, secrets); Stacks, routes and the gateway and hostd binaries update by pull.
_Avoid_: playbook run, apply

### Workloads

**Stack**:
A user-facing workload at `<name>/` in the [deploys](https://github.com/nikbogman/deploys) repo, run as plain Docker Compose on compute and deployed by hostd's stack sync on a push to `main` — outside this repo's Deploy. Its secrets are in `<name>/secrets.env`, sops-encrypted. gateway knows only those with an `x-route` or `x-jobs` block. See its [README](https://github.com/nikbogman/deploys/blob/main/README.md).
_Avoid_: service (this repo's term for gateway/hostd; Platform and waker-service are old names for the set), workload (fine informally, but "stack" is the file/directory unit)

**Job**:
One unit of background work an app asks a Stack to do: a `type`, a JSON payload, and later a result or an error. Held by homelab-jobs as queued, running, done or dead (after 5 failed attempts). Queued and running Jobs are its Stack's pending count, which keeps compute awake.
_Avoid_: task (that's `task`, the Deploy), message, runner stack (it runs Jobs; it isn't one)

**homelab-jobs**:
The Cloudflare Worker and Durable Object at [`deployments/homelab-jobs`](deployments/homelab-jobs/) that holds the Jobs. Apps enqueue with [`@homelab/jobs`](packages/jobs/); runners claim; gateway keeps a WebSocket to it for the pending counts. It never calls out: every connection starts from the caller. Called hive-jobs until 2026-12-09.
_Avoid_: hive-jobs, queue (fine informally), jobs service

**runner stack**:
A Stack that runs Jobs: its container's entrypoint is **runner** ([`cmd/runner`](cmd/runner/main.go), Go package [`internal/worker`](internal/worker/worker.go)), which claims Jobs from homelab-jobs, heartbeats their leases, and passes each to the Stack's own long-running **worker process** as one JSON line on stdin, reading one JSON line back from stdout. In code the package is `worker`; in docs, say runner stack for the whole and runner for the binary. Called bee worker (and the binary bee) until 2026-12-09.
_Avoid_: bee, bee worker, consumer, sidecar
