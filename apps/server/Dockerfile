# apps/server Dockerfile — turbo prune --docker multi-stage build (§10).
FROM node:24-slim AS base
RUN npm i -g pnpm@11.3.0 turbo@2.10

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN turbo prune @altdrop/server --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
# turbo prune does not copy root files outside the workspaces; the per-package
# tsconfigs extend this one.
COPY --from=pruner /repo/tsconfig.base.json .
RUN pnpm turbo run build --filter=@altdrop/server
RUN pnpm deploy --legacy --filter=@altdrop/server --prod /out

FROM node:24-slim AS runner
WORKDIR /app
USER node
COPY --from=builder --chown=node:node /out .
ENV NODE_ENV=production
EXPOSE 8787
CMD ["node", "dist/server/index.js"]
