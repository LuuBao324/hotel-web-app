# syntax=docker/dockerfile:1
FROM node:22.21.0-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package*.json ./
RUN npm ci --include=dev
COPY prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run build

FROM base AS runtime
COPY --from=build /app/package.json /app/prisma.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=build /app/prisma/migrations ./prisma/migrations
ENV BIND_HOST=0.0.0.0
RUN install -d -m 0700 -o node -g node /app/.local /app/.local/booking-codes /app/.local/staff-recovery-mailbox
USER node
EXPOSE 3000
CMD ["sh", "-c", "npm run db:migrate && exec node dist/server.js"]
