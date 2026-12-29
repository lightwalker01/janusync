#!/usr/bin/env bash
# Prova di JanuSync dentro Codespaces: test, immagine Docker, avvio e link da installare.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CODESPACE_NAME:?questo script serve solo dentro Codespaces}"
export JANUSYNC_URL="https://${CODESPACE_NAME}-7979.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"

npm test

# Docker parte insieme al codespace, ma può metterci qualche secondo in più.
for _ in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
docker info >/dev/null 2>&1 || { tail -n 20 /tmp/dockerd.log; echo 'Docker non parte.'; exit 1; }

docker compose up --detach --build --wait
echo -e "\nImmagine su disco: $(docker run --rm --user root janusync du -sxm / | cut -f1) MB"
docker stats --no-stream --format 'Memoria: {{.MemUsage}}' janusync
[ -n "${TMDB_API_KEY:-}" ] || echo 'Manca TMDB_API_KEY: risponderà solo VixSrc.'

echo -e '\nNella scheda PORTE rendi pubblica la 7979, poi installa uno di questi link (contengono una chiave: non condividerli):\n'
docker compose exec janusync node src/index.js links
echo -e '\nPer vedere come rispondono le fonti: docker compose logs -f'
