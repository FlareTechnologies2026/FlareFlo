#!/usr/bin/env bash
# Copies the settings from SSM Parameter Store to a file that only root and the app can read.
# Lives on the server as /usr/local/sbin/flareflo-env. Run it as root after changing a parameter:
#
#   sudo flareflo-env production
#   sudo -iu flareflo flareflo-restart production
set -euo pipefail

stage="${1:-}"
[[ "$stage" == production || "$stage" == dev ]] || { echo 'Usage: flareflo-env production|dev' >&2; exit 2; }

file="/etc/flareflo/$stage.env"
umask 077
new="$(mktemp "$file.XXXXXX")"
trap 'rm -f "$new"' EXIT

# Values are written in single quotes, so a value can hold anything but those and line breaks.
aws ssm get-parameters-by-path --path "/flareflo/$stage/" --with-decryption --output json |
  jq -r '.Parameters[]
    | (.Name | split("/") | last) as $name
    | if (.Value | test("[\u0027\n\r]")) then error("\($name) has a quote or a line break") else . end
    | "\($name)=\u0027\(.Value)\u0027"' >"$new"

[[ -s "$new" ]] || { echo "No parameters under /flareflo/$stage/." >&2; exit 1; }
chown root:flareflo "$new"
chmod 640 "$new"
mv "$new" "$file"
trap - EXIT
echo "Wrote $(wc -l <"$file") settings to $file."
