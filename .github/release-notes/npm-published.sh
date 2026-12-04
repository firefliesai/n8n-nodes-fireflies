#!/usr/bin/env bash
# Prints "true" when <name>@<version> is on npm, "false" when it is missing.
# Any other failure (network, registry outage) exits non-zero instead of
# guessing, so release.yml never mistakes an outage for "not published".
set -uo pipefail

ERR="$(mktemp)"
trap 'rm -f "$ERR"' EXIT
if pnpm --config.@firefliesai:registry=https://registry.npmjs.org --reporter ndjson view "$1" version > /dev/null 2> "$ERR"; then
  echo true
elif grep -Eq '"code":"ERR_PNPM_(FETCH_404|PACKAGE_NOT_FOUND)"' "$ERR"; then
  echo false
else
  cat "$ERR" >&2
  exit 1
fi
