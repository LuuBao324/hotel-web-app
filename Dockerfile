# syntax=docker/dockerfile:1
FROM node:22.21.0-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS build
WORKDIR /app

COPY frontend/package*.json ./frontend/
COPY backend/package*.json ./backend/
RUN npm ci --prefix frontend --include=dev \
    && npm ci --prefix backend --include=dev

COPY frontend/index.html frontend/tsconfig.json frontend/vite.config.ts ./frontend/
COPY frontend/public ./frontend/public
COPY frontend/src ./frontend/src
COPY backend/prisma.config.ts backend/tsconfig.json ./backend/
COPY backend/prisma ./backend/prisma
COPY backend/src ./backend/src

RUN npm run build --prefix frontend
# Prisma's config requires a URL during generation. This build needs no database.
WORKDIR /app/backend
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run build

FROM base AS runtime
WORKDIR /app/backend
ENV SERVE_FRONTEND=true BIND_HOST=0.0.0.0

COPY --from=build /app/frontend/dist /app/frontend/dist
COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/backend/package.json /app/backend/prisma.config.ts ./
# The Prisma CLI is required at startup to apply migrations on the single-service demo.
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=build /app/backend/prisma/migrations ./prisma/migrations

USER node
EXPOSE 3000
CMD ["sh", "-c", "npm run db:migrate && exec node dist/server.js"]
