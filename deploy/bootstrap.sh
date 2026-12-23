#!/bin/sh
# The only file installed on the server by hand (once), as /usr/local/bin/flareflo-deploy. It pulls the image, takes
# the deploy/ folder out of it, and runs that folder's deploy.sh. Everything else arrives through the pipeline.
#
# Usage (as root):  AWS_REGION=... ECR_REPOSITORY=... flareflo-deploy <image tag>
set -eu

TAG="${1:?usage: flareflo-deploy <image tag>}"
: "${AWS_REGION:?AWS_REGION is not set}"
: "${ECR_REPOSITORY:?ECR_REPOSITORY is not set}"
export HOME="${HOME:-/root}"

REGISTRY="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.${AWS_REGION}.amazonaws.com"
IMAGE="${REGISTRY}/${ECR_REPOSITORY}:${TAG}"

aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"
docker pull -q "$IMAGE"

RELEASE_DIR=/opt/flareflo/release
CONTAINER="$(docker create "$IMAGE")"
trap 'docker rm "$CONTAINER" >/dev/null 2>&1 || true' EXIT
rm -rf "$RELEASE_DIR"
mkdir -p "$RELEASE_DIR"
docker cp "$CONTAINER:/app/deploy/." "$RELEASE_DIR/"

# deploy.sh is a bash script. Not exec: the trap above must still remove the temporary container.
bash "$RELEASE_DIR/deploy.sh" "$TAG"
