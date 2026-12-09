#!/bin/sh
# Sets a machine up for its program's stack sync; run as root by `task stacks`.
# Idempotent: keys are only generated when missing, the clone only made once.
#   stacks-setup.sh <hub|compute> keys   install git, age and sops; generate the
#                                        age key and the deploy key; print both
#                                        public keys
#   stacks-setup.sh <hub|compute> clone  clone deploys to /srv/deploys (the
#                                        deploy key must be registered first)
# The program syncs /srv/deploys/<machine>; keys live in /etc/<machine>.
set -eu

MACHINE=${1:?usage: $0 hub|compute keys|clone}
case $MACHINE in hub | compute) ;; *) echo "unknown machine $MACHINE" >&2; exit 1 ;; esac
SOPS_VERSION=v3.13.3
REPO=git@github.com:nikbogman/deploys.git
DIR=/srv/deploys
ETC=/etc/$MACHINE
SSH="ssh -i $ETC/deploy_key -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$ETC/known_hosts"

# compute's keys used to live in /etc/hostd, before the programs were named
# after their machines. Moved, not regenerated: the deploy key is on GitHub
# and the age key is a recipient of every compute secret.
if [ "$MACHINE" = compute ] && [ -d /etc/hostd ] && [ ! -e "$ETC/age.key" ]; then
  install -d -m700 "$ETC"
  mv /etc/hostd/* "$ETC"/ && rmdir /etc/hostd
fi

case ${2:-} in
keys)
  command -v git >/dev/null && command -v age-keygen >/dev/null ||
    DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -y -qq git age >/dev/null 2>&1
  if [ "$(sops --version --disable-version-check 2>/dev/null | awk 'NR==1{print "v"$2}')" != "$SOPS_VERSION" ]; then
    arch=$(dpkg --print-architecture)
    base=https://github.com/getsops/sops/releases/download/$SOPS_VERSION
    curl -fsSLo /tmp/sops "$base/sops-$SOPS_VERSION.linux.$arch"
    curl -fsSLo /tmp/sops.sums "$base/sops-$SOPS_VERSION.checksums.txt"
    (cd /tmp && grep " sops-$SOPS_VERSION.linux.$arch\$" sops.sums | sed "s/sops-$SOPS_VERSION.linux.$arch/sops/" | sha256sum -c --quiet)
    install -m755 /tmp/sops /usr/local/bin/sops && rm -f /tmp/sops /tmp/sops.sums
  fi
  install -d -m700 "$ETC"
  [ -f "$ETC/age.key" ] || age-keygen -o "$ETC/age.key" 2>/dev/null
  chmod 600 "$ETC/age.key"
  # compute's key keeps its GitHub title, hostd@comb (see Taskfile `stacks`).
  title=hub-deploys
  [ "$MACHINE" = compute ] && title=hostd@comb
  [ -f "$ETC/deploy_key" ] || ssh-keygen -q -t ed25519 -N '' -C "$title" -f "$ETC/deploy_key"
  echo "age $(age-keygen -y "$ETC/age.key")"
  echo "deploy $(cat "$ETC/deploy_key.pub")"
  ;;
clone)
  if [ ! -d "$DIR/.git" ]; then
    GIT_SSH_COMMAND="$SSH" git clone -q "$REPO" "$DIR"
  fi
  git -C "$DIR" config core.sshCommand "$SSH"
  chmod 700 "$DIR" # decrypted .env files live here
  ;;
*)
  echo "usage: $0 hub|compute keys|clone" >&2
  exit 1
  ;;
esac
