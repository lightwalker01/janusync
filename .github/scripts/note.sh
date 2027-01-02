#!/usr/bin/env bash
# Titolo, nella prima riga, e note della versione indicata in package.json, letti da CHANGELOG.md.
set -euo pipefail
version=v$(node -p 'require("./package.json").version')
awk -v head="## $version: " '
  index($0, head) == 1 { print substr($0, 4); inside = 1; next }
  /^## / { inside = 0 }
  inside { print; if (NF) full = 1 }
  END { exit !full }
' CHANGELOG.md || { echo "::error::In CHANGELOG.md mancano titolo o note della $version" >&2; exit 1; }
