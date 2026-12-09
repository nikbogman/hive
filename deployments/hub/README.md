# hub

Config for hub's base system, shipped by `task hub` ([`setup.sh`](setup.sh) runs on hub over ssh; every step prints `changed` or `ok`, so a second run shows it changed nothing).

| Step | What |
|---|---|
| hostname, `/etc/hosts`, timezone | `hub`, `Europe/Amsterdam` |
| packages | podman, zram-tools, rsync, curl; Tailscale from its official installer |
| zram | [`zramswap`](zramswap) to `/etc/default/zramswap`: zstd, about 900 MB of swap on a 1.8 GB box |
| auto-update | `podman-auto-update.timer` off: images are pinned, and nothing changes under a running app |
| Tailscale login | Not done: it stops with a message until you run `tailscale up --auth-key=<key>` on hub once |

hub's tailscaled is the `hub` node, which its apps use for `tailscale serve`. gateway doesn't use it: its tsnet nodes (`waker`, one per hostname route) are separate devices, and `task gateway` deploys it.

Not here: gateway (`task gateway`, from a release tag) and the apps hub hosts, which live in the [deploys](https://github.com/nikbogman/deploys) repo's `hub/` folder. See [DEPLOY.md](../../DEPLOY.md) and [DESIGN.md](../../DESIGN.md#design-decisions).
