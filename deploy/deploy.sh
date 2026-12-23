#!/bin/bash
# Deploys one image tag. Runs on the server as root, started by bootstrap.sh (see deploy/README.md).
# Needs in the environment: AWS_REGION, ECR_REPOSITORY. Never prints a setting. The repository is public, so its
# deploy logs are too: app logs stay on the server.
set -euo pipefail

TAG="${1:?usage: deploy.sh <image tag>}"
: "${AWS_REGION:?AWS_REGION is not set}"
: "${ECR_REPOSITORY:?ECR_REPOSITORY is not set}"
export HOME="${HOME:-/root}"

APP_DIR=/opt/flareflo
ENV_FILE="$APP_DIR/.env"
GOOD_TAG_FILE="$APP_DIR/.last_good_tag"
SSM_PATH="/flareflo/production/"
KEEP_IMAGES=5
HEALTH_TIMEOUT=150
# The worker's last sign of life counts for 2 minutes. Waiting longer proves that the NEW worker is alive.
SETTLE_TIME=130

cd "$(dirname "$0")"

# ---- 1. Settings: SSM Parameter Store -> /opt/flareflo/.env (root only) ----
echo "Reading parameters under ${SSM_PATH}"
umask 077
TMP_ENV="$(mktemp "$APP_DIR/.env.XXXXXX")"
trap 'rm -f "$TMP_ENV"' EXIT
aws ssm get-parameters-by-path --path "$SSM_PATH" --recursive --with-decryption --region "$AWS_REGION" --output json |
  python3 env_from_ssm.py "$TMP_ENV"
mv "$TMP_ENV" "$ENV_FILE"
trap - EXIT

SITE_DOMAIN="$(grep -m1 '^SITE_DOMAIN=' "$ENV_FILE" | cut -d= -f2-)"
export SITE_DOMAIN
ECR_IMAGE="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_REPOSITORY}"
export ECR_IMAGE
export IMAGE_TAG="$TAG"

# ---- 2. Start the new version (bootstrap.sh already pulled the image) ----
echo "Starting ${ECR_REPOSITORY}:${TAG}"
docker compose up -d --force-recreate --remove-orphans

# ---- 3. Check it. On failure, go back to the last version that passed ----
fail_and_rollback() {
  echo "ERROR: $1" >&2
  local good=''
  [ -s "$GOOD_TAG_FILE" ] && good="$(cat "$GOOD_TAG_FILE")"
  # Keep the failed version's logs: a rollback removes its containers.
  docker compose logs --no-color --tail 200 >"$APP_DIR/last-failure.log" 2>&1 || true
  echo "Its logs are on the server: sudo cat $APP_DIR/last-failure.log" >&2
  if [ -n "$good" ] && [ "$good" != "$TAG" ]; then
    echo "Rolling back to ${good}" >&2
    IMAGE_TAG="$good" docker compose up -d --force-recreate --remove-orphans >&2 || true
  else
    echo "No earlier good version to go back to." >&2
  fi
  exit 1
}

inspect() { # <service> <format>
  local id
  id="$(docker compose ps -aq "$1" | head -n 1)"
  docker inspect --format "$2" "$id" 2>/dev/null || echo missing
}
web_health() { inspect web '{{.State.Health.Status}}'; }

deadline=$((SECONDS + HEALTH_TIMEOUT))
until [ "$(web_health)" = healthy ]; do
  [ "$SECONDS" -lt "$deadline" ] || fail_and_rollback "not healthy within ${HEALTH_TIMEOUT}s (site, database or worker)."
  sleep 3
done
echo "Healthy. Stability check: waiting ${SETTLE_TIME}s"
sleep "$SETTLE_TIME"

[ "$(web_health)" = healthy ] || fail_and_rollback "it was healthy, but not after ${SETTLE_TIME}s."
for service in web worker; do
  state="$(inspect "$service" '{{.State.Running}} {{.RestartCount}}')"
  [ "$state" = 'true 0' ] || fail_and_rollback "${service} is not stable (running, restarts: ${state})."
done
echo "$TAG" >"$GOOD_TAG_FILE"
echo "Stability check passed."

# For information only: a certificate may still be on its way.
if curl -fsS -o /dev/null --max-time 10 --resolve "${SITE_DOMAIN}:443:127.0.0.1" "https://${SITE_DOMAIN}/api/health"; then
  echo "HTTPS check through Caddy: OK"
else
  echo "WARNING: HTTPS check failed. Check DNS, ports 80 and 443, and Caddy's log." >&2
fi

# ---- 4. Keep the newest few images ----
docker images "$ECR_IMAGE" --format '{{.Repository}}:{{.Tag}}' | tail -n +$((KEEP_IMAGES + 1)) | xargs -r docker rmi >/dev/null 2>&1 || true
docker image prune -f >/dev/null || true

echo "Deployed ${TAG}"
