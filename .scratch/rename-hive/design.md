# Rename: metal → hive

Status: done 2026-11-27.

The project is a home setup that stores things and runs them, not raw hardware. A beehive is both: a colony of workers on a structure that stores honey.

## Names

| Now | New | What it is |
|---|---|---|
| metal | **hive** | Everything in this repo together, and the UI's name. |
| raspberry | **scout** | The always-on Pi Zero that runs gateway. Scout bees go out, find work and bring the others. |
| blackberry | **comb** | The machine that sleeps, wakes and runs hostd and the Stacks. Comb is where a hive keeps its stores. |
| (new) | **bee** | The process that does a Job: the Go wrapper that is a Stack's entrypoint, pulls Jobs from the `jobs` service and feeds them to the worker (see [jobs-durable-object](../jobs-durable-object/design.md)). A Job stays a Job. |
| (new) | **honey** | comb's storage: the HDD and the Stacks' data on it. |

Services keep their names (gateway, hostd, jobs), because they're named for what they do. **Stack** stays too: it's the file and directory unit in deploys.

`honey` is a proposal. Settle it before starting: a term with no clear thing behind it is worse than no term.

## Scope

About 465 mentions of `metal|raspberry|blackberry` outside `graphify-out/`. The ones that need care:

- **Hostnames and tailnet names.** Rename each machine (`hostnamectl`), and rename the tsnet node in Tailscale admin. gateway's tsnet node is raspberry's whole tailnet presence, so the UI's `config.js` (`task ui`) has to change in the same step.
- **`.env` / `.env.example`.** Rename `*_SUDO_PASSWORD` and the host vars, and update raspberry's and blackberry's env on the devices with `task`.
- **`deployments/blackberry/`** → `deployments/comb/`. Update the Taskfile paths that point to it.
- **gateway and hostd code** (`internal/gateway/*`, `internal/hostd/*`, `cmd/*`). Most mentions are log and error strings; check config keys before renaming them.
- **GitHub repo** nikbogman/metal → nikbogman/hive. GitHub redirects the old URL, but update the self-update release URL in `internal/selfupdate/config.go` anyway.
- **Pages project** `metal` → `hive`. Pages can't rename a project: create `hive`, deploy, then delete `metal`. The URL changes (metal-700.pages.dev).
- **UI:** title, logo, `site.webmanifest`, icons, copy ("Can't reach gateway on raspberry"). See the redesign artifact.
- **deploys repo:** README mentions of blackberry.
- **Docs:** `CONTEXT.md` (machines, metal), `DESIGN.md`, `DEPLOY.md`, `README.md#name`, `docs/architecture.svg`.
- **Local folder** `dev/metal` → `dev/hive`, and its Claude memory paths.

## Order

1. Code, docs and UI in one commit (names only, no behaviour change).
2. Rename the hosts and tailnet nodes, then run `task` to converge env and units.
3. Deploy the UI to the new Pages project, then delete the old one.
4. Rename the GitHub repo, then tag a release so self-update follows the new URL.

## Open

- Do the old names go in `CONTEXT.md` `_Avoid_` lines (like cloudberry), or leave no trace?
