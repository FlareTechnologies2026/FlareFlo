"""Turn `aws ssm get-parameters-by-path ... --output json` (read from stdin) into an env file.

Usage: aws ssm get-parameters-by-path ... | python3 env_from_ssm.py <output file>

The last segment of each parameter name becomes the variable name. Values are never printed; error messages name the
variable only.
"""
import json
import re
import sys

REQUIRED = (
    "MONGODB_URI",
    "AUTH_SECRET",
    "AUTH_GOOGLE_ID",
    "AUTH_GOOGLE_SECRET",
    "ENCRYPTION_KEY",
    "APP_URL",
    "SITE_DOMAIN",
)
RESERVED = ("PORT", "NODE_ENV")  # set by the image and the compose file


def main():
    out_path = sys.argv[1]
    params = json.load(sys.stdin).get("Parameters", [])
    lines, names = [], set()
    for p in params:
        name = p["Name"].rsplit("/", 1)[-1]
        if not re.fullmatch(r"[A-Z][A-Z0-9_]*", name):
            sys.exit("Parameter name is not a valid variable name (UPPER_SNAKE_CASE): " + name)
        if name in RESERVED:
            sys.exit(name + " is set by the image and must not be an SSM parameter")
        if "\n" in p["Value"] or "\r" in p["Value"]:
            sys.exit("Parameter value contains a line break: " + name)
        lines.append(name + "=" + p["Value"])
        names.add(name)
    missing = [n for n in REQUIRED if n not in names]
    if missing:
        sys.exit("Missing required parameters: " + ", ".join(missing))
    values = dict(line.split("=", 1) for line in lines)
    if values["APP_URL"].rstrip("/") != "https://" + values["SITE_DOMAIN"]:
        sys.exit("APP_URL must be https:// followed by SITE_DOMAIN")
    with open(out_path, "w") as f:
        f.write("\n".join(lines) + "\n")
    print("Wrote " + str(len(lines)) + " variables")


if __name__ == "__main__":
    main()
