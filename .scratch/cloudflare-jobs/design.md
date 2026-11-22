# Jobs: Cloudflare Queues → blackberry

Status: idea, not started. First user: unreel (reel scraping with a headed browser, app on Cloudflare).

A golden path for background work that has to run on blackberry (home IP, a headed browser, the HDD, more RAM) while the app that asks for it lives on Cloudflare.

**Rule: every connection starts from metal.** No Funnel, no tunnel, no new inbound ports.

- **Apps** (Workers, or anything with an API token) send jobs to a **Cloudflare Queue**, one per Stack.
- **gateway** checks each queue's backlog through the Cloudflare API. Backlog > 0 → Wake blackberry, and treat it as activity for as long as it stays > 0.
- **The Stack** on blackberry is the queue's **HTTP pull consumer**: pull, run, ack.
- Backlog at 0 for `idle_minutes` → gateway Suspends blackberry, exactly as for routes today.

## Architecture

```mermaid
flowchart LR
  subgraph CF[Cloudflare]
    A1[unreel Worker]
    A2[other app]
    Q1[[Queue<br/>metal-unreel]]
    Q2[[Queue<br/>metal-other]]
    DLQ[[dead-letter queues]]
    API[Queues REST API]
    A1 -- "env.QUEUE.send()" --> Q1
    A2 -- "REST POST /messages" --> Q2
    Q1 -.-> DLQ
    Q2 -.-> DLQ
    Q1 --- API
    Q2 --- API
  end

  subgraph RPI[raspberry · always on]
    G[gateway<br/>jobs: metal-unreel, metal-other]
  end

  subgraph BB[blackberry · suspended until needed]
    S1[unreel Stack<br/>pull consumer]
    S2[other Stack<br/>pull consumer]
  end

  G -- "GET /queues/:id/metrics<br/>every ~30s" --> API
  G -. "Wake when backlog > 0" .-> BB
  S1 -- "pull / ack" --> API
  S2 -- "pull / ack" --> API
  S1 -- "POST callback_url" --> A1
```

## Job lifecycle

```mermaid
sequenceDiagram
  participant A as App (Worker)
  participant Q as Cloudflare Queue
  participant G as gateway (raspberry)
  participant S as Stack (blackberry)

  A->>Q: send {type, payload, callback_url}
  loop every ~30s
    G->>Q: GET /metrics
    Q-->>G: backlog_count
  end
  G->>G: backlog > 0 and not Reachable → Wake (auto-wake)
  loop while awake
    S->>Q: POST /messages/pull (visibility_timeout_ms)
    Q-->>S: messages + lease_ids
    S->>S: run job
    alt success
      S->>A: POST callback_url {result}
      S->>Q: POST /messages/ack {acks}
    else failure
      S->>Q: POST /messages/ack {retries, delay_seconds}
    end
  end
  Note over G,S: backlog 0 for idle_minutes → hostd /suspend
```

## Message states

```mermaid
stateDiagram-v2
  [*] --> queued: send
  queued --> leased: pull
  leased --> [*]: ack (done)
  leased --> queued: retry / lease expired
  leased --> dead: attempts = max_retries
  dead --> [*]: in DLQ, inspect by hand
```

## The contract

### A Stack that runs jobs

In its `compose.yml` in deploys, next to (or instead of) `x-route`:

```yaml
x-jobs:
  queue: metal-unreel        # Cloudflare Queue name
  idle_minutes: 5            # stay up this long after backlog hits 0
```

The container:

- Reads `CF_ACCOUNT_ID`, `CF_QUEUE_ID`, `CF_QUEUES_TOKEN` (Queues Edit) from its sops `secrets.env`.
- Loops: `pull` (batch 1–10, `visibility_timeout_ms` ≥ longest job), run, `ack` or `retries`. Sleeps a few seconds on an empty pull.
- Is **idempotent per message**: a lease can expire (e.g. Suspend mid-job) and the job runs twice.
- Needs no published port: gateway wakes for backlog, not for a TCP upstream.

### A queue

One per Stack, named `metal-<stack>`, created with wrangler:

- HTTP pull consumer, `max_retries` 3, dead-letter queue `metal-<stack>-dlq`.
- Content type `json` (pull consumers can't decode `v8`).

### A message

```json
{ "type": "scrape", "payload": { "reelId": "..." }, "callback_url": "https://unreel.../jobs/123/result" }
```

Results go back by `POST callback_url` with a per-app bearer, so the queue stays one-way and each app owns its storage (D1/R2). Large outputs: the app puts a presigned R2 upload URL in the payload.

### gateway

| Change | Why |
|---|---|
| Routes file gains `jobs: [{name, queue_id, idle_minutes}]`, generated from `x-jobs` | Same pipeline as routes (`internal/routes`, hostd `/routes`). |
| Every ~30s, `GET /accounts/{id}/queues/{queue_id}/metrics` per job queue; `backlog_count > 0` counts as activity on that job | Reuses auto-wake and the per-route idle timer, so "auto-suspend only what it auto-woke" still holds. |
| `CF_QUEUES_READ_TOKEN` (Queues Read) in raspberry's env | Read-only: gateway sees backlogs, never pulls or sends. |
| `/status` lists jobs next to routes (`woken_by` = job name) | The UI shows why blackberry is up. |

## Docs this changes

- `CONTEXT.md`: new term **Job** (a Stack's queue, consumed by pull). **Wake** gains a third trigger: a job's backlog.
- `DESIGN.md`: decision that gateway calls out to the Cloudflare API and wakes for queue backlog, not only for requests. Contradicts nothing existing; extends "Nothing else wakes blackberry" (still only gateway).
- deploys `README.md`: `x-jobs` block.

## Verify before building

- **Does `backlog_count` include leased, unacked messages?** Docs say "unacknowledged messages", so probably. If yes, a running job keeps blackberry up by itself. If not, `idle_minutes` must be ≥ the longest job.
- **How fresh are metrics?** Documented as "best-effort… may be approximate", no lag given. A stale 0 is covered by the idle timer; a stale >0 costs a few minutes awake.
- **Does a lease expiry count toward `max_retries`?** Unconfirmed; matters for jobs cut off by Suspend.
- **Plan limits** for Queues operations at a 30s metrics poll plus pull loops.

## Upgrade paths

- Pull loop copy-pasted into a second Stack → extract a small shared consumer (base image or library).
- A job outlives `idle_minutes` with no backlog signal → consumer holds a sleep inhibitor (see [suspend-inflight-work](../suspend-inflight-work.md)).
- Results streamed live to the user → callback into a Durable Object, SSE to the browser.

## Alternatives considered

- **Funnel route with `wake`**, Cloudflare pushes to gateway: no gateway change, but a public wake trigger. Rejected.
- **Cloudflare Tunnel on raspberry**: still a gateway change (routes are tailnet-only and raspberry runs no tailscaled), plus a daemon on a Pi Zero.
- **Per-app `/jobs/pending` endpoint** polled by gateway: works, but every app reimplements a queue. Cloudflare Queues gives leases, retries and a DLQ.
- **Loopback `/wake` from cron on raspberry**: counts as a manual Wake, so gateway never auto-suspends it.
- **blackberry polls Cloudflare itself**: can't, it's suspended.
