#!/usr/bin/env bash
# Prova di JanuSync dentro Codespaces, con un EasyProxy temporaneo. Si può rilanciare: ferma da solo i server precedenti.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CODESPACE_NAME:?questo script serve solo dentro Codespaces}"
address() { echo "https://${CODESPACE_NAME}-$1.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"; }

EASYPROXY=5c504d32a40dfd0e6cdfbf1115e322ae84adb9d3 # ramo fix/movy-server, sopra chore/build-stabile
folder="$HOME/.easyproxy/$EASYPROXY"
log="$HOME/.easyproxy/registro.txt"

install_easyproxy() {
  [ -e "$folder/pronto" ] && return
  echo 'Installo EasyProxy: solo la prima volta.'
  rm -rf "$folder" && git init -q "$folder" \
    && git -C "$folder" fetch -q --depth 1 https://github.com/lightwalker01/EasyProxy "$EASYPROXY" \
    && git -C "$folder" checkout -q FETCH_HEAD \
    && { python3 -m venv "$folder/venv" 2>/dev/null || { sudo apt-get update -qq && sudo apt-get install -qq -y python3-venv && python3 -m venv --clear "$folder/venv"; }; } \
    && "$folder/venv/bin/pip" install -q --disable-pip-version-check -r "$folder/requirements.txt" \
    && touch "$folder/pronto"
}

# EasyProxy lo usa per misurare la sincronia e convertire l'audio.
install_ffmpeg() {
  command -v ffmpeg > /dev/null && return
  echo 'Installo ffmpeg: solo la prima volta.'
  sudo apt-get update -qq && sudo apt-get install -qq -y --no-install-recommends ffmpeg > /dev/null
}

# Password nuove a ogni avvio, mai mostrate né salvate. WARP è spento di partenza: qui cambierebbe l'IP.
start_easyproxy() {
  local password
  password=$(openssl rand -hex 32)
  (cd "$folder" && API_PASSWORD=$password ADMIN_PASSWORD=$(openssl rand -hex 32) PORT=7860 CONFIG_DIR="$folder/dati" exec "$folder/venv/bin/python" app.py) > "$log" 2>&1 &
  trap "kill -KILL $! 2>/dev/null || true" EXIT
  curl --fail --silent --output /dev/null --retry 30 --retry-delay 1 --retry-all-errors http://localhost:7860/health || return 1
  # Fra i due server si passa dall'interno: il tunnel pubblico può chiudere le misure più lunghe.
  export JANUSYNC_EASYPROXY_URL JANUSYNC_EASYPROXY_PASSWORD=$password JANUSYNC_EASYPROXY_INTERNAL_URL=http://localhost:7860
  JANUSYNC_EASYPROXY_URL=$(address 7860)
}

npm test
pkill -xf 'node src/index.js' || true
pkill -KILL -f "$HOME/.easyproxy/.*/python app.py" || true
sleep 1
install_ffmpeg || echo "ffmpeg non si installa: l'audio italiano di GanDual non funzionerà." >&2
if install_easyproxy && start_easyproxy; then
  echo 'EasyProxy è pronto.'
else
  echo "EasyProxy non parte: JanuSync va avanti senza. Dettagli in $log" >&2
fi

export JANUSYNC_URL
JANUSYNC_URL=$(address 7979)
node src/index.js links
echo -e '\nI link si copiano dalla pagina. Nella scheda Porte rendi PUBBLICHE la 7979 (JanuSync) e la 7860 (EasyProxy).\n'
node src/index.js
