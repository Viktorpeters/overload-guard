# Demo API (examples/server.ts) protected by overload-guard.
# Multi-stage: compile with the full toolchain, ship only what runs.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY examples ./examples
RUN npx tsc -p tsconfig.json --outDir build

# The library itself has zero runtime dependencies; the demo only needs Express.
FROM node:22-alpine AS deps
WORKDIR /app
RUN echo '{"name":"demo","private":true,"type":"module","dependencies":{"express":"^5.0.1"}}' > package.json \
 && npm install --omit=dev --no-audit --no-fund

FROM node:22-alpine AS runtime
ENV NODE_ENV=production PORT=3000
WORKDIR /app
RUN apk add --no-cache tini
COPY --from=deps  --chown=node:node /app/node_modules ./node_modules
COPY --from=deps  --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/build ./build
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "build/examples/server.js"]
