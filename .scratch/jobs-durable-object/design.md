# Jobs: a metal-owned Durable Object → blackberry

Status: built in v0.5.0 (deployments/hive-jobs, cmd/bee, internal/gateway/jobs.go, packages/jobs). Decisions are in DESIGN.md; this note is the design history. Names follow [rename-hive](../rename-hive/design.md): the service is `jobs` (deployed as `hive-jobs`), its client is `@hive/jobs`, and **bee** is the process that does a Job. Alternative to [cloudflare-jobs](../cloudflare-jobs/design.md). First user: unreel.

Same goal: background work that must run on blackberry, asked for by apps on Cloudflare. Same rule: **every connection starts from metal**. The difference is that metal owns the queue: a small Worker named `hive-jobs`, backed by one SQLite Durable Object (DO), replaces Cloudflare Queues.

- **Apps** enqueue jobs and read results with `@hive/jobs`, over a service binding (Workers) or HTTPS.
- **gateway** keeps one outbound WebSocket to the DO. The DO pushes the pending count per Stack whenever it changes. A count above 0 means Wake now, with no polling.
- **The Stack** runs `bee`, a Go wrapper, as its entrypoint. The wrapper claims jobs and passes them to the worker process as JSON lines on stdin and stdout. The worker can be in any language and needs no SDK or server.
- **The DO** requeues jobs whose lease ran out, parks dead jobs, and keeps results for apps to fetch.
- When every count has been 0 for `idle_minutes`, gateway Suspends blackberry, exactly as it does for routes today.

## Why it might beat Queues

| | Queues ([cloudflare-jobs](../cloudflare-jobs/design.md)) | hive-jobs DO |
|---|---|---|
| Wake latency | up to ~30s (metrics poll) | about 1s (push over WebSocket) |
| Does a running job keep blackberry up? | unknown (open question 1) | yes: `running` counts as pending |
| Freshness of the count | "approximate" | exact, it's our own table |
| Does a lease expiry use up a retry? | unknown | we decide (yes, `max_attempts` 5) |
| Code to own | consumer loop only | Worker of about 150 lines, wrapper of about 150 lines, client of about 50 lines |
| Cost | ~3 Queues ops per job | DO requests; a hibernated socket costs nothing while idle |

Faster polling isn't worth it. A 1–2s poll is 43k–86k requests a day, close to the free tier's daily limit, and blackberry's resume from suspend still takes a few seconds either way.

## Architecture

```mermaid
flowchart LR
  subgraph CF[Cloudflare]
    A1[unreel Worker<br/>@hive/jobs]
    A2[other app<br/>@hive/jobs over HTTPS]
    W[hive-jobs Worker]
    DO[(JobsDO<br/>SQLite: jobs)]
    A1 -- "service binding: enqueue / get" --> W
    A2 -- "HTTPS + bearer" --> W
    W --> DO
  end

  subgraph RPI[raspberry · always on]
    G[gateway]
  end

  subgraph BB[blackberry · suspended until needed]
    subgraph S1[unreel Stack container]
      R1[bee] -- "stdin / stdout<br/>JSON lines" --> P1[worker process<br/>any language]
    end
  end

  G == "WS /gateway (outbound, held open)" ==> DO
  DO -. "push {pending: {unreel: 1}}" .-> G
  G -. "Wake when pending > 0" .-> BB
  R1 -- "claim / heartbeat / done / fail" --> W
```

## Job lifecycle

```mermaid
sequenceDiagram
  participant A as App (@hive/jobs)
  participant DO as hive-jobs DO
  participant G as gateway (raspberry)
  participant R as bee (blackberry)
  participant P as worker process

  G->>DO: WS connect (gateway token)
  DO-->>G: snapshot {pending: {...}}
  A->>DO: enqueue(scrape, {reelId})
  DO-->>A: {id}
  DO-->>G: {pending: {unreel: 1}}
  G->>G: not Reachable → Wake (auto-wake)
  R->>DO: POST /claim {stack}
  DO-->>R: job + lease_until
  R->>P: stdin: {"id", "type", "payload"}
  loop until P answers
    R->>DO: POST /jobs/:id/heartbeat
  end
  P-->>R: stdout: {"id", "result"} or {"id", "error"}
  R->>DO: POST /jobs/:id/done or /fail
  DO-->>G: {pending: {unreel: 0}}
  A->>DO: get(scrape, id) / wait(scrape, id)
  DO-->>A: {status: done, result}
  Note over G,R: all pending 0 for idle_minutes → hostd /suspend
```

## Job states

```mermaid
stateDiagram-v2
  [*] --> queued: enqueue
  queued --> running: claim (attempts++)
  running --> done: done
  running --> queued: fail or lease expired, attempts < max
  running --> dead: attempts = max_attempts
  done --> [*]: result kept 7 days
  dead --> [*]: inspect by hand
```

`pending` = `queued` + `running`. Because a running job counts, gateway can't Suspend blackberry under a job that is still heartbeating.

## Tech stack

| Part | Stack |
|---|---|
| hive-jobs Worker + DO | TypeScript with a plain `fetch` handler, no framework. Uses the DO's `ctx.storage.sql`, alarms, and WebSocket hibernation (`ctx.acceptWebSocket`). Exposes a `WorkerEntrypoint` for service bindings. Lives in `deployments/hive-jobs/` and deploys with `wrangler deploy` from Windows. |
| `@hive/jobs` (producer) | TypeScript, about 50 lines, in `packages/jobs/`. Apps install it as a git dependency pinned to a tag. |
| `bee` (consumer) | Go, in `cmd/bee/` + `internal/workers/`. Uses `net/http` only. Ships as a release asset, `bee-linux-amd64`, on a `vX.Y.Z` tag. |
| gateway | Go. Promotes `coder/websocket` from indirect to direct in go.mod, so no new dependency. |
| Tests | One `vitest` file using `@cloudflare/vitest-pool-workers` for the job states. One Go test for the wrapper, using a fake worker process (`sh -c 'read l; echo …'`). |

## The contract

### Producer: `@hive/jobs`

```ts
// shared, per app: types the payload and the result
export const scrape = defineJob<{ reelId: string }, { title: string; r2Key: string }>("unreel", "scrape");

const { id } = await jobs.enqueue(scrape, { reelId });
const job = await jobs.get(scrape, id);        // { status, result?, error? }
const result = await jobs.wait(scrape, id);    // polls until done, or throws on dead
```

- **On a Worker:** `createJobs(env.HIVE_JOBS)` wraps the service binding, with no token.
- **Anywhere else:** `createJobs({ url, token })` makes the same calls over HTTPS.
- **Results:** small JSON (≤ 64 KB) is kept 7 days. For large outputs, the app puts a presigned R2 URL in the payload and gets back only the key.

### Consumer: `bee`

```dockerfile
ADD --chmod=755 https://github.com/nikbogman/hive/releases/download/vX.Y.Z/bee-linux-amd64 /usr/local/bin/bee
ENTRYPOINT ["bee", "--", "python", "worker.py"]
```

```python
import sys, json

for line in sys.stdin:
    job = json.loads(line)
    try:
        out = {"id": job["id"], "result": scrape(job["payload"])}
    except Exception as e:
        out = {"id": job["id"], "error": str(e)}
    print(json.dumps(out), flush=True)
```

- **Protocol:** one JSON line in (`id`, `type`, `payload`), one JSON line out (`id` plus `result` or `error`). The worker logs to stderr. One job at a time.
- **The worker runs for the whole container's life,** so a browser, a model or a session loads once.
- **The wrapper:** claims jobs, with backoff from 5s to 60s when nothing is pending. It heartbeats every `lease/3` while waiting on a line, then reports done or fail.
- **Worker crash or bad output:** the wrapper fails the job and restarts the worker.
- **Idempotent per job:** if blackberry dies, the lease expires and the job runs again.
- **Env:** reads `HIVE_JOBS_URL` and `HIVE_JOBS_TOKEN` (which also says which Stack it is) from the Stack's sops `secrets.env`.

### A Stack that runs jobs

In its `compose.yml` in deploys:

```yaml
x-jobs:
  idle_minutes: 5            # stay up this long after pending hits 0
```

It needs no published port.

### hive-jobs HTTP API

| Endpoint | Caller | Auth |
|---|---|---|
| `POST /jobs` → `202 {id}` | apps (HTTPS) | per-app bearer |
| `GET /jobs/:id` | apps (HTTPS) | per-app bearer |
| `GET /gateway` (WebSocket) · `GET /pending` | gateway | gateway bearer |
| `POST /claim {stack}` → job or `204` | `bee` | per-Stack bearer |
| `POST /jobs/:id/heartbeat` · `/done` · `/fail` | `bee` | per-Stack bearer |

Workers with a service binding call `enqueue` and `get` over RPC instead of `POST /jobs` and `GET /jobs/:id`.

- **Storage:** one DO instance (`idFromName("jobs")`) with one table: `jobs(id, stack, type, payload, status, attempts, lease_until, result, error, created_at)`.
- **Alarm** every 30s while anything is `running`: an expired lease puts the job back in `queued`, or `dead` once `attempts` reaches 5. The same alarm prunes results older than 7 days.
- **Push to gateway:** a `{pending}` broadcast on every state change, and a full snapshot when gateway connects.

### gateway

| Change | Why |
|---|---|
| Routes file gains `jobs: [{stack, idle_minutes}]`, generated from `x-jobs` | Same pipeline as routes. |
| One WebSocket to `hive-jobs/gateway` | Push instead of poll. |
| While the socket is down: reconnect with backoff, and poll `GET /pending` every 60s | Covers the Pi Zero's Wi-Fi drops. |
| `pending[stack] > 0` counts as activity on that job | Reuses auto-wake and the idle timer, so "auto-suspend only what it auto-woke" still holds. |
| `HIVE_JOBS_GATEWAY_TOKEN` in raspberry's env | gateway can only read counts, never claim jobs. |
| `/status` lists jobs next to routes (`woken_by` = Stack) | The UI shows why blackberry is up. |

## Docs this changes

- `CONTEXT.md`: new terms **Job**, **hive-jobs** and **bee**. **Wake** gains a third trigger: a Stack's pending jobs.
- `DESIGN.md`: decisions that metal owns a Cloudflare Worker for jobs, that gateway holds an outbound WebSocket to it, and that Stacks consume jobs through a stdin/stdout wrapper, not an SDK.
- deploys `README.md`: the `x-jobs` block and the `bee` entrypoint.

## Verify before building

- **The socket on a Pi Zero over Wi-Fi:** how often does it drop? The 60s fallback poll caps how late a wake can be.
- **DO pricing on the plan we're on:** requests, plus hibernated WebSocket messages, which are billed at a 20:1 ratio.
- **Cloudflare may close idle sockets:** send a ping every ~30s if needed. Auto-response pings don't wake a hibernated DO.
- **Git dependency with a subpath** (`github:nikbogman/metal#vX.Y.Z&path:packages/jobs`): check that the apps' package manager supports it. If not, publish to GitHub Packages.

## Upgrade paths

- **A Stack already runs an HTTP server it wants to reuse:** add a `--handler-url` mode to `bee`.
- **A Stack needs parallel jobs:** `--concurrency N`, with N worker processes.
- **Payloads drift between the app and the worker:** JSON Schema generated from `defineJob`.
- **An app wants pushes instead of `wait`:** an optional HMAC-signed `onDone` webhook.
- **Many Stacks, or a busy single DO:** one DO per Stack (`idFromName(stack)`).

## Alternatives considered

- **Cloudflare Queues** ([cloudflare-jobs](../cloudflare-jobs/design.md)): we write less code, but wakes come up to ~30s late and the open questions there are unanswered.
- **Polling `/pending` every 1–10s:** simple, but either too slow or too close to the free tier's daily limit.
- **Long-polling or SSE:** a held request keeps the DO active and billed for wall-clock time all day.
- **A consumer SDK per language:** every language would reimplement leases, heartbeats and backoff.
- **A sidecar calling the Stack's HTTP handler:** forces a one-function worker to run a web server.
- **D1 jobs table instead of a DO:** a DO is still needed for the push, so a DO's own SQLite is simpler.
