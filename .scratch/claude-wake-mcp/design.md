# Wake comb from the Claude app: hive-mcp

Status: idea, not started.

I want to ask Claude, in the Claude app, to wake comb, check whether it's up, put it to sleep, or see what Jobs are waiting. The Claude app can only reach MCP servers on the public internet, and nothing at home accepts connections from outside. hive-mcp reaches home through the WebSocket gateway already holds open to hive-jobs.

**Rule kept: every connection starts from home.** No Funnel route, no tunnel, no new port on scout or comb.

## Shape

- **hive-mcp**: a new Cloudflare Worker and remote MCP server (streamable HTTP at `/mcp`). Login is GitHub OAuth, and only the GitHub login `nikbogman` is let in.
- **hive-jobs**: gains `wake`, `suspend` and `status` methods on its `WorkerEntrypoint`, callable only over a service binding, never over HTTP. The Jobs DO sends each one to gateway as a command on the existing socket and waits up to 10s for the reply.
- **gateway**: reads commands on the socket it already holds, and runs them through the code paths the UI already uses.

```mermaid
flowchart LR
  subgraph CF[Cloudflare]
    C[Claude app] -- "MCP + OAuth token" --> M[hive-mcp Worker]
    M -- "GitHub OAuth (login only)" --> GH[GitHub]
    M -- "service binding (RPC)" --> J[hive-jobs Worker]
    J --> DO[(Jobs DO)]
  end
  subgraph RPI[scout]
    G[gateway]
  end
  subgraph BB[comb]
    H[hostd]
  end
  G == "WebSocket (outbound, already open)" ==> DO
  DO -. "cmd: wake / suspend / status" .-> G
  G -. "Wake-on-LAN" .-> BB
  G -- "/suspend" --> H
```

```mermaid
sequenceDiagram
  participant C as Claude app
  participant M as hive-mcp
  participant DO as hive-jobs DO
  participant G as gateway (scout)

  C->>M: tools/call wake (OAuth bearer)
  M->>M: token belongs to nikbogman?
  M->>DO: wake("claude:nikbogman")
  DO->>G: {"cmd":"wake","id":"c1","by":"claude:nikbogman"}
  G->>G: same path as the UI's Wake button
  G-->>DO: {"reply":"c1","ok":true}
  DO-->>M: ok
  M-->>C: "Wake sent. comb usually answers in ~8s; ask for status."
```

## Tools

| Tool | Does | Returns |
|---|---|---|
| `status` | asks gateway for its `/status` view | awake or asleep, since when, what woke it, when it sleeps again, stacks, pending Jobs |
| `wake` | a manual Wake on my behalf | sent, or already awake |
| `suspend` | gateway calls hostd `/suspend` | done, or the error |
| `jobs` | read from the DO, no round trip | pending Jobs per Stack |

A Wake from Claude counts as **manual**, the same as the UI's button, so it is never auto-suspended behind my back (DESIGN.md: "gateway auto-suspends only what it auto-woke"). Its identity in events and in `/status`'s `woken_by` is `claude:nikbogman`.

`suspend` is destructive enough that the Claude app's own tool-approval prompt is the confirmation; the tool's description says so.

## The socket protocol

Today hive-jobs only pushes `{"pending": {...}}` and answers `ping` with `pong`. Two message kinds are added:

- DO → gateway: `{"cmd": "wake" | "suspend" | "status", "id": "<uuid>", "by": "claude:nikbogman"}`
- gateway → DO: `{"reply": "<id>", "ok": true, "status": {...}}` or `{"reply": "<id>", "ok": false, "error": "..."}`

gateway runs only these three commands. Anything else gets `ok: false`. The command set is a fixed switch in gateway, not something hive-jobs can extend.

If gateway isn't connected, the DO fails at once: "scout isn't connected to hive-jobs (last seen …)". That message also tells me scout itself is down.

## Changes

### hive-jobs

- `HiveJobs` entrypoint: `wake(by)`, `suspend(by)`, `status()`. These are RPC-only: nothing new in `fetch`, so the public HTTP surface doesn't grow.
- Jobs DO: a map of in-flight command ids to resolvers, filled when a reply arrives in `webSocketMessage`, with a 10s timeout. The DO stays in memory while it awaits a reply, so hibernation doesn't lose the map.
- Record when gateway was last connected, for the error message.

### gateway

- `JobsWatch.stream`: when a message carries `cmd`, run it and write the reply.
  - `wake`: the UI's Wake path (`Handler.doWake` plus `OnWake`). Refactor it into a function both can call.
  - `suspend`: a `Router.Suspend(ctx, by)` that does what `suspendIfIdle` does without the idle checks, and logs `suspend_requested` with the identity.
  - `status`: the struct `StatusHandler` builds, split into a `Router.Status()` that both use.
- Connect to hive-jobs whenever `HIVE_JOBS_URL` is set, not only when some Stack has `x-jobs` (today's condition in `cmd/gateway/main.go`).
- Ships as a release tag. No env change.

### hive-mcp (new, `deployments/hive-mcp`)

- Cloudflare's remote MCP pattern: `@cloudflare/workers-oauth-provider` wrapping an `McpAgent` (from `agents`), with GitHub as the identity provider. Use the `remote-mcp-github-oauth` template as the starting point.
- After GitHub login, the handler checks the login against `ALLOWED_GITHUB_LOGINS` (`nikbogman`) and refuses anyone else before issuing an MCP token.
- Bindings: a KV namespace `OAUTH_KV` (OAuth state and tokens), the `McpAgent` Durable Object, and a service binding `HIVE_JOBS` to hive-jobs.
- Secrets: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `COOKIE_ENCRYPTION_KEY`.
- URL: `https://hive-mcp.nicola-manoilov.workers.dev/mcp`, added in the Claude app as a custom connector.

A separate Worker, not more routes on hive-jobs: OAuth, KV and the MCP SDK stay out of the Worker that every bee worker and app depends on, and hive-jobs' public HTTP surface stays as it is.

## One-time setup (me)

1. Create a GitHub OAuth app. Homepage: the hive-mcp URL. Callback: `https://hive-mcp.nicola-manoilov.workers.dev/callback`.
2. Give Claude the client ID and secret to store as Worker secrets (never paste them into chat logs or commits).
3. In the Claude app: Settings → Connectors → Add custom connector → the `/mcp` URL → sign in with GitHub.

## Security

- **Who can wake comb:** me, after GitHub login, through an OAuth token the Claude app holds. A leaked token can wake, suspend and read status, nothing more. Revoke it by revoking the GitHub OAuth app grant or rotating `COOKIE_ENCRYPTION_KEY`.
- **What hive-jobs can make gateway do:** exactly wake, suspend and status. Before this, a compromised hive-jobs could only fake pending counts, which would also wake comb, so the blast radius barely grows. Suspend is the new power: the worst case is comb put to sleep mid-use, and anyone can undo that with a Wake.
- **Nothing new at home is reachable.** scout and comb still accept no inbound connections.
- `DESIGN.md`'s "Nothing else wakes comb" still holds: gateway still sends every Wake.

## Testing

- **hive-jobs (vitest):** `wake()` with a fake gateway socket that replies; a timeout; no socket connected.
- **gateway (Go):** a fake hive-jobs sends `{"cmd":"wake"}` and the fake WoL sender fires once; an unknown `cmd` gets `ok: false`; `status` returns the same JSON as `GET /status`.
- **hive-mcp:** one test that a non-allowlisted GitHub login is refused. Then a manual end-to-end run from the Claude app.

## Docs this changes

- `CONTEXT.md`: **Wake** gains a trigger (a command from hive-jobs, on behalf of an allowlisted login). New term **hive-mcp**.
- `DESIGN.md`: a decision on Claude control through the existing socket and GitHub OAuth, with the alternatives below.
- README: a line under Jobs or a short "From Claude" section; the diagram gains hive-mcp.

## Open questions

- Should `wake` wait until comb answers (gateway already measures this) and return "awake after 8.4s", or return right away? Waiting is nicer in chat but holds the MCP call ~10s.
- Is `suspend` wanted from Claude at all, or only `wake`, `status` and `jobs`?

## Alternatives considered

- **A public Funnel route for `/wake` with a token:** a public wake trigger at home, against the rule. Rejected.
- **Cloudflare Access as the login:** works and is free, but needs a Zero Trust setup I don't have. GitHub login needs only an OAuth app.
- **An authless MCP server at a secret URL:** a URL leak would be a public wake button. Rejected.
- **MCP routes inside hive-jobs:** fewer Workers, but OAuth, KV and the MCP SDK would land in the Worker every Job depends on.
- **A local MCP server on the dev machine:** reachable from Claude Code, not from the Claude app.
