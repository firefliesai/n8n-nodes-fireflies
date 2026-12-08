#!/usr/bin/env bash
set -euo pipefail

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT

# Oxlint cannot parse JSON; n8n's manifest rules visit a top-level object expression.
node -e 'const fs = require("node:fs"); const manifest = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); console.log("(" + JSON.stringify(manifest, null, 2) + ");");' "${1:-package.json}" > "$scratch/package.json.js"
NODE_ENV=production oxlint -c oxlint.n8n.config.mjs --max-warnings=0 nodes credentials "$scratch/package.json.js"
