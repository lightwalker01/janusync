FROM alpine:3.24
# Collega il pacchetto su GHCR al repository.
LABEL org.opencontainers.image.source=https://github.com/lightwalker01/janusync \
  org.opencontainers.image.title=JanuSync \
  org.opencontainers.image.description="Film e serie TV con audio italiano per Nuvio e Stremio. Progetto personale."
# Solo il motore di Node 24 LTS: niente npm, corepack o strumenti di compilazione.
RUN apk add --no-cache nodejs \
  && adduser -D -H -u 1000 janusync \
  && install -d -o janusync -g janusync /data
WORKDIR /app
COPY package.json ./
COPY src ./src
USER janusync
# JANUSYNC_USER: chi avvia il container da root torna subito a questo utente (src/owner.js).
ENV NODE_ENV=production JANUSYNC_DATA=/data JANUSYNC_USER=1000
VOLUME /data
EXPOSE 7979
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --start-interval=1s CMD wget -qO /dev/null "http://127.0.0.1:${JANUSYNC_PORT:-7979}/health"
# Le ricerche occupano pochi MB: con un limite basso la memoria viene liberata prima.
CMD ["node", "--max-old-space-size=96", "src/index.js"]
