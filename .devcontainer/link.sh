#!/usr/bin/env bash
# Apre il link di installazione in una scheda del browser, da cui si copia facilmente anche sul telefono.
# Uso: link.sh [plugin|addon]
set -euo pipefail
cd "$(dirname "$0")/.."
base="https://${CODESPACE_NAME:?questo script serve solo dentro Codespaces}-7979.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
case "${1:-plugin}" in
  plugin) kind=/nuvio/manifest.json ;;
  addon) kind=/manifest.json ;;
  *) echo 'Uso: link.sh [plugin|addon]' >&2; exit 1 ;;
esac
link=$(node src/index.js links "$base" | grep -oE "https://[^ ]+/[0-9a-f]{40}$kind" | head -n 1)
"${BROWSER:?manca il comando per aprire il browser}" "$link"
