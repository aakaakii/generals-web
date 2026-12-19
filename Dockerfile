FROM node:22.24.0-alpine AS build

WORKDIR /app

RUN npm install --global pnpm@8.15.6 --no-audit --no-fund

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/game-core/package.json packages/game-core/package.json
COPY packages/protocol/package.json packages/protocol/package.json

RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps

RUN pnpm --filter @generals/web build \
    && rm -f apps/web/dist/assets/*.map \
    && pnpm --filter @generals/server build

FROM node:22.24.0-alpine AS runtime

WORKDIR /app/apps/server

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    WEB_DIST_DIR=/app/apps/web/dist \
    MAP_STORE_FILE=/app/data/maps.json \
    DATABASE_FILE=/app/data/generals.db

COPY --from=build --chown=node:node /app/apps/server/dist/index.js ./dist/index.js
COPY --from=build --chown=node:node /app/apps/server/package.json ./package.json
COPY --from=build --chown=node:node /app/apps/web/dist /app/apps/web/dist

# The server bundle is self-contained; strip package managers from the final image.
RUN rm -rf /usr/local/lib/node_modules \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg \
    && mkdir -p /app/data \
    && chown node:node /app/data \
    && node -e "const { DatabaseSync } = require('node:sqlite'); new DatabaseSync(':memory:').close();"

USER node

EXPOSE 8080
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/healthz').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1));"]

STOPSIGNAL SIGTERM
CMD ["node", "dist/index.js"]
