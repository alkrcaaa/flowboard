FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./
COPY public ./public
COPY seeds ./seeds
ENV PORT=8090 FLOWBOARD_DATA=/data
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8090/healthz >/dev/null || exit 1
CMD ["node", "server.mjs"]
