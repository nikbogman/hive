# Deploy

[Task](https://taskfile.dev/) over plain `ssh`, defined in the repo root
[`Taskfile.yml`](Taskfile.yml). One run converges hub and compute:
Docker installed on compute, the stack sync set up, and gateway and hostd
deployed as systemd services served on the tailnet. `task ui` uploads the UI
to Cloudflare Pages separately.

A Deploy is for setting a device up, and for what doesn't update itself:
unit files, environment and secrets. After that:

- **Stacks** deploy on a push to [deploys](https://github.com/nikbogman/deploys)'
  `main`: hostd pulls it ([stack sync](cmd/hostd/README.md#stack-sync)), and
  gateway picks up route changes from hostd.
- **gateway and hostd** update themselves to the latest
  [release](https://github.com/nikbogman/homelab/releases), if they're a
  release build ([updates](cmd/gateway/README.md#updates)).

Per-service deploy details:
[gateway](cmd/gateway/README.md),
[hostd](cmd/hostd/README.md),
[ui](ui/README.md#deployment). Vocabulary is in
[`CONTEXT.md`](CONTEXT.md).

## Setup

Needs `task` (`go install github.com/go-task/task/v3/cmd/task@latest`), a Go
toolchain, and ssh access to both devices.

Copy `.env.example` to `.env` (gitignored) and fill it in. Task loads it via
`dotenv`, into its own process only.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `HUB_HOST`, `HUB_SSH_USER` | `hub`, `root` | hub's ssh target |
| `COMPUTE_HOST`, `COMPUTE_SSH_USER` | `compute`, `admin` | compute's ssh target |
| `HUB_SUDO_PASSWORD`, `COMPUTE_SUDO_PASSWORD` | — | Fed to `sudo -S`; only needed where sudo asks for one (e.g. sudo-rs on compute) |
| `TAILSCALE_AUTH_KEY` | — | Only needed for a device's first join |

`HUB_HOST`/`COMPUTE_HOST` are ssh targets — on a fresh device that hasn't
joined the tailnet, use a LAN address. Any `~/.ssh/config` alias works too,
including one with a non-default port.

Service-specific variables are documented in
[gateway](cmd/gateway/README.md#environment) and
[hostd](cmd/hostd/README.md#environment).

## Running a Deploy

```sh
task                # Docker + HDD spindown + network + stacks + firewall + gateway + hostd
task stacks         # sops/age/keys/deploys clone on compute; encrypt stack secrets (see below)
task hub            # hub's base system: hostname, timezone, packages, zram, tailscaled (not part of `task`)
task gateway        # just gateway, on hub (routes generated from STACKS_DIR)
task firewall       # just the gated-stack firewall, on compute
task network        # just compute's netplan config; auto-rolls back after 2 min if compute drops off
task hdd            # just hd-idle (HDD spindown), on compute
task hostd          # just hostd, on compute
task ui             # the UI, to Cloudflare Pages (not part of `task`)
task docker         # just Docker on compute
task tailscale      # install + join the tailnet, compute only (not part of `task`)
task --dry          # print the commands without running them
task --list
```

Every run re-ships and restarts each service it targets: there is no change
detection.

### hub's base system (`task hub`)

Idempotent; prints `changed` or `ok` per step ([`deployments/hub`](deployments/hub/README.md)).
It sets the hostname and `/etc/hosts`, timezone, installs podman, zram-tools,
rsync, curl and Tailscale, configures zram, and turns `podman-auto-update.timer`
off (homelab pins images). It stops with a message if hub's Tailscale isn't
logged in: run `tailscale up --auth-key=<key>` on hub once. It never touches
gateway or the apps on hub, so run `task gateway` separately, from a clean
release tag (anything else pins the binary; see Releases).

hub's apps (Home Assistant) aren't homelab's concern: their config and apply
script are in deploys' `hub/` folder.

### Rebuilding hub after a reflash

1. Flash Armbian as in the tvbox repo's `reflash.md`, reserve 192.168.0.17 in the router, and put your ssh key in root's `authorized_keys`.
2. On hub, once: `tailscale up --auth-key=<key>` (install Tailscale first if `task hub` hasn't: it does that, then stops at the login).
3. `task hub`, then `tailscale up` if it stopped, then `task hub` again.
4. Check out the latest release tag, then `task gateway`. gateway's tsnet state in `/var/lib/gateway/tsnet` is gone, so `waker` and each hostname route rejoin as new devices; remove the stale ones from the tailnet.
5. Apps: in deploys, `hub/apply.sh homeassistant`, then `hub/homeassistant/authorize-key.sh` (compute awake).
6. Restore Home Assistant from its latest backup on compute's HDD (`/mnt/hdd/backups/ha`); see deploys' README.

### Stack sync setup (`task stacks`)

Idempotent; rerun it after replacing either machine's age key.

- On compute: installs git, age and a pinned sops; generates
  `/etc/hostd/age.key` and a deploy key, `/etc/hostd/deploy_key`, if missing
  (neither private key ever leaves it); clones deploys to `/srv/deploys`.
- Registers the deploy key on deploys, read-only, if `gh` is installed and
  logged in. Otherwise it prints the key and where to add it; then rerun.
- On this machine: installs sops and age with `go install`, generates
  `~/.config/sops/age/keys.txt` if missing, writes both public keys into
  deploys' `.sops.yaml`, encrypts any stack's `.env` that has no
  `secrets.env` yet, and re-encrypts every `secrets.env` for the current keys.
  Commit and push what it changed in deploys.

Back this machine's age key up in a password manager: with it and compute
gone, the stack secrets are unreadable.

### Releases

Tag `vX.Y.Z` on `main` and push the tag. [CI](.github/workflows/ci.yml)
vets, tests and builds `gateway-linux-arm`, `hostd-linux-amd64` and
`SHA256SUMS` into a GitHub release; both devices pick it up within
`UPDATE_MINUTES`. A `task gateway`/`task hostd` from a clean checkout of that
tag deploys a binary that updates itself from then on; from anything else, a
binary that stays as deployed. A restart is a second of downtime, which nothing here cares
about. Nothing runs a Deploy automatically.

### Renaming a service

A Deploy only knows the current binary names, so the old unit keeps running
after a rename. Remove the old one first — it still holds the port — then
deploy the new name:

```sh
task cleanup DEVICE=HUB OLD=old-binary-name
task gateway
```

`cleanup` stops and disables `OLD`, deletes its unit and binary, and reloads
systemd. On compute, if the old service listened on a different port, also
drop its `tailscale serve` entry by hand.

## Testing

Run against systemd-capable throwaway containers by pointing the ssh targets at
them:

```sh
docker run -d --name gateway-test --privileged --cgroupns=host \
  -v /sys/fs/cgroup:/sys/fs/cgroup:rw -p 2201:22 jrei/systemd-debian:12
# enable openssh-server, install sudo, seed authorized_keys via `docker exec`

# ~/.ssh/config: Host gateway-test / HostName localhost / Port 2201 / User root
HUB_HOST=gateway-test HUB_SSH_USER=root task gateway
```

`tailscale serve` fails in a container that isn't on the tailnet; everything
before it is exercised.

Bind-address enforcement and the system's other limitations are in
[`DESIGN.md`](DESIGN.md#known-limitations).
