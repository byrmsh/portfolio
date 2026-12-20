FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

# 1. Install dependencies (cached layer)
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/arena/package.json ./apps/arena/
COPY packages/arena-core/package.json ./packages/arena-core/
RUN pnpm install --frozen-lockfile --filter arena...

# 2. Build stage: esbuild bundles the server, arena-core's .ts sources and every
# runtime dependency (Rapier's WASM is embedded in its JS) into dist/main.mjs.
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/arena/node_modules ./apps/arena/node_modules
COPY . .
RUN pnpm --filter arena build

# 3. Runtime: the bundle alone, no node_modules
FROM node:22-alpine AS runner
WORKDIR /app/apps/arena
ENV NODE_ENV=production
ENV PORT=3100
ENV METRICS_PORT=3101

USER node
COPY --from=builder --chown=node:node /app/apps/arena/dist ./dist

EXPOSE 3100 3101
CMD ["node", "dist/main.mjs"]
