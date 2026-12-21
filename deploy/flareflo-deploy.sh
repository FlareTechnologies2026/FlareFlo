#!/usr/bin/env bash
# Installs one release. Lives on the server as /usr/local/bin/flareflo-deploy, owned by root.
# The deploy key can run only this (see docs/deploy.md). GitHub sends the build on standard input:
#
#   ssh flareflo@server "production <commit sha>" < release.tgz
set -euo pipefail
umask 027

if [[ ! "${SSH_ORIGINAL_COMMAND:-$*}" =~ ^(production|dev)\ ([0-9a-f]{40})$ ]]; then
  echo 'Usage: production|dev <commit sha>' >&2
  exit 2
fi
stage="${BASH_REMATCH[1]}"
sha="${BASH_REMATCH[2]}"
base="/srv/flareflo/$stage"
port=3100 suffix=''
if [[ "$stage" == dev ]]; then port=3101 suffix='-dev'; fi

exec 9>"$base/deploy.lock"
flock -n 9 || { echo 'Another deploy is running.' >&2; exit 1; }

release="$base/releases/$(date -u +%Y%m%d%H%M%S)-${sha:0:12}"
previous="$(readlink "$base/current" || true)"
mkdir -p "$release"
# A release that fails must not push a good one out of the last five.
trap 'cd / && rm -rf -- "$release"' EXIT

tar -xz --no-same-owner -C "$release"
cd "$release"
npm ci --omit=dev --no-audit --no-fund

switch_to() {
  ln -sfn "$1" "$base/current.new"
  mv -T "$base/current.new" "$base/current"
  STAGE="$stage" pm2 startOrReload "$base/current/ecosystem.config.js" --update-env
}

worker_pid() { pm2 pid "flareflo-worker$suffix"; }

# The health check covers the site, the database and the worker. The last worker's sign of life can
# be up to two minutes old, so also check that the new one keeps running.
healthy() {
  local pid
  for _ in {1..30}; do
    sleep 2
    curl -fsS -m 6 "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 || continue
    pid="$(worker_pid)"
    sleep 10
    [[ -n "$pid" && "$pid" != 0 && "$pid" == "$(worker_pid)" ]] && return 0
  done
  return 1
}

switch_to "$release"
if ! healthy; then
  echo 'The new release is not healthy.' >&2
  if [[ -z "$previous" ]]; then
    trap - EXIT # nothing to go back to, so leave it for a look
  else
    echo "Going back to $previous." >&2
    switch_to "$previous"
  fi
  exit 1
fi
trap - EXIT
pm2 save >/dev/null

# Keep the five newest releases, for going back by hand.
find "$base/releases" -mindepth 1 -maxdepth 1 -type d | sort -r | tail -n +6 | xargs -r rm -rf --
echo "Released $sha to $stage."
