FROM alpine:3.24
# Solo il motore di Node 24 LTS: niente npm, corepack o strumenti di compilazione.
RUN apk add --no-cache nodejs \
  && adduser -D -H -u 1000 janusync \
  && install -d -o janusync -g janusync /data
WORKDIR /app
COPY package.json ./
COPY src ./src
USER janusync
ENV NODE_ENV=production JANUSYNC_DATA=/data
VOLUME /data
EXPOSE 7979
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --start-interval=1s CMD wget -qO /dev/null "http://127.0.0.1:${JANUSYNC_PORT:-7979}/health"
# Le ricerche occupano pochi MB: con un limite basso la memoria viene liberata prima.
CMD ["node", "--max-old-space-size=96", "src/index.js"]
