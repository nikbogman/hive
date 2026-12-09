#!/bin/sh
# Converges hub; run as root by `task hub` from a copy in /tmp/hub-setup.
# Prints one line per step: "changed" if it did something, "ok" if it was already right.
set -eu
cd "$(dirname "$0")"
say() { printf '%-18s %s\n' "$1" "$2"; }

[ "$(hostname)" = hub ] && h=ok || { hostnamectl set-hostname hub; h=changed; }
grep -q '^127\.0\.1\.1[[:space:]]\+hub$' /etc/hosts && say hostname "$h" || {
  sed -i '/^127\.0\.1\.1/d' /etc/hosts; echo '127.0.1.1   hub' >> /etc/hosts; say hostname changed; }

if [ "$(timedatectl show -p Timezone --value)" = Europe/Amsterdam ]; then say timezone ok
else timedatectl set-timezone Europe/Amsterdam; say timezone changed; fi

missing=
for p in zram-tools rsync curl ca-certificates git; do dpkg -s "$p" >/dev/null 2>&1 || missing="$missing $p"; done
if [ -n "$missing" ]; then
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $missing; say packages "installed$missing"
else say packages ok; fi

# tailscaled serves hub's own node, for the apps' `tailscale serve`; the hub program's tsnet nodes are separate.
if command -v tailscale >/dev/null; then say tailscale ok
else curl -fsSL https://tailscale.com/install.sh | sh; say tailscale installed; fi
systemctl enable --now tailscaled >/dev/null 2>&1

if cmp -s zramswap /etc/default/zramswap; then say zram ok
else install -m644 zramswap /etc/default/zramswap; systemctl enable zramswap >/dev/null 2>&1; systemctl restart zramswap; say zram changed; fi
systemctl is-enabled --quiet zramswap || systemctl enable zramswap >/dev/null 2>&1

# Docker runs hub's stacks, as on compute (the hub program syncs deploys/hub).
if command -v docker >/dev/null; then say docker ok
else curl -fsSL https://get.docker.com | sh >/dev/null; say docker installed; fi
systemctl enable --now docker >/dev/null 2>&1

# Podman ran Home Assistant before hub had stacks; its quadlet units go with it.
if dpkg -s podman >/dev/null 2>&1; then
  rm -f /etc/containers/systemd/*.container && systemctl daemon-reload
  DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq podman >/dev/null && apt-get autoremove -y -qq >/dev/null
  say podman removed
else say podman ok; fi

# Last, so the rest is converged even before the first login.
tailscale ip -4 >/dev/null 2>&1 || { echo "tailscale isn't logged in: run  tailscale up --auth-key=<key>  on hub once, then task hub again" >&2; exit 1; }
say tailscale-login ok
