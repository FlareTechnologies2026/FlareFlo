#!/usr/bin/env bash
# Restarts the web app and the worker, so they read their settings again.
# Lives on the server as /usr/local/bin/flareflo-restart. Run it as the flareflo user.
set -euo pipefail
stage="${1:-production}"
[[ "$stage" == production || "$stage" == dev ]] || { echo 'Usage: flareflo-restart production|dev' >&2; exit 2; }
STAGE="$stage" pm2 startOrReload "/srv/flareflo/$stage/current/ecosystem.config.js" --update-env
pm2 save >/dev/null
