# apps/batch Dockerfile — turbo prune --docker multi-stage build (§10).
FROM node:24-slim AS base
RUN npm i -g pnpm@11.3.0 turbo@2.10

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN turbo prune @altdrop/batch --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@altdrop/batch
RUN pnpm deploy --filter=@altdrop/batch --prd /out

FROM node:24-slim AS runner
WORKDIR /app
USER node
COPY --from=builder --chown=node:node /out .
ENV NODE_ENV=production
CMD ["node", "dist/index.js"]
