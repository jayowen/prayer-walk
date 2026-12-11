# API server + privacy/support site. Railway builds this file (railway.json),
# and it runs on any Docker host that provides DATABASE_URL and PORT.
# Build: docker build -t prayer-walk-api .
#
# Two stages. The build stage installs the workspace and bundles the server,
# the migration runner and the seed with esbuild. Those bundles are
# self-contained, so the runtime stage has no node_modules, no pnpm, no tsx
# and no TypeScript sources, and runs as the unprivileged `node` user.

FROM node:24-slim AS build
WORKDIR /app
RUN npm install -g pnpm@10.32.1

# Install with only the manifests first so the layer caches between deploys.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json tsconfig.json ./
COPY lib ./lib
COPY patches ./patches
COPY artifacts/api-server/package.json ./artifacts/api-server/package.json
COPY artifacts/privacy-policy/package.json ./artifacts/privacy-policy/package.json
RUN pnpm install --frozen-lockfile \
      --filter @workspace/api-server... \
      --filter @workspace/privacy-policy... \
      --filter @workspace/db... \
      --filter workspace

COPY artifacts/api-server ./artifacts/api-server
COPY artifacts/privacy-policy ./artifacts/privacy-policy
# build.mjs writes dist/index.mjs (server), dist/migrate.mjs and dist/seed.mjs.
RUN pnpm --filter @workspace/privacy-policy run build \
 && pnpm --filter @workspace/api-server run build

FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/lib/db/drizzle
WORKDIR /app
# Same layout as the repo, so app.ts finds ../../privacy-policy/dist/public.
COPY --from=build --chown=node:node /app/artifacts/api-server/dist ./artifacts/api-server/dist
COPY --from=build --chown=node:node /app/artifacts/privacy-policy/dist/public ./artifacts/privacy-policy/dist/public
COPY --from=build --chown=node:node /app/lib/db/drizzle ./lib/db/drizzle
USER node
EXPOSE 8080
# Apply pending migrations and the idempotent campus seed, then
# start. Run one replica, so there is no migration race. The health check
# is /api/healthz (railway.json).
CMD ["sh", "-c", "node artifacts/api-server/dist/migrate.mjs && node artifacts/api-server/dist/seed.mjs && exec node --enable-source-maps artifacts/api-server/dist/index.mjs"]
