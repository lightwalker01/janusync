#!/usr/bin/env bash
# Prova di JanuSync dentro Codespaces: test, link da installare e avvio.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CODESPACE_NAME:?questo script serve solo dentro Codespaces}"
export JANUSYNC_URL="https://${CODESPACE_NAME}-7979.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"

npm test
echo -e '\nNella scheda PORTE rendi pubblica la 7979, poi installa uno di questi link (contengono una chiave: non condividerli):\n'
node src/index.js links
echo -e '\nPer copiarli dal telefono, in un altro terminale: bash .devcontainer/link.sh (oppure link.sh addon)'
echo -e '\nLe risposte delle fonti compaiono qui sotto. Ctrl+C per fermare.\n'
exec node src/index.js
