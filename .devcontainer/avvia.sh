#!/usr/bin/env bash
# Prova di JanuSync dentro Codespaces: test e avvio. Si può rilanciare: ferma da solo il server precedente.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CODESPACE_NAME:?questo script serve solo dentro Codespaces}"
export JANUSYNC_URL="https://${CODESPACE_NAME}-7979.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"

npm test
pkill -xf 'node src/index.js' && sleep 1 || true
node src/index.js links
echo -e '\nI link si copiano dalla pagina. Per le app rendi PUBBLICA la porta 7979 nella scheda Porte.\n'
exec node src/index.js
