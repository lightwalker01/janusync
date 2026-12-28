FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY config ./config
COPY server/*.mjs ./server/
COPY providers ./providers
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production JANUSYNC_DATA=/data JANUSYNC_PORT=7979
VOLUME /data
EXPOSE 7979
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.JANUSYNC_PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/index.mjs"]
