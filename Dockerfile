# ── Build stage ────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Install OpenSSL (Prisma needs it on Alpine)
RUN apk add --no-cache openssl

# Install exactly the locked dependencies. The base image ships npm 11, which
# honors the `allowScripts` field in package.json so Prisma's postinstall engine
# download is permitted (npm 10 ignores that field and has no CLI equivalent).
COPY package.json package-lock.json ./
RUN npm ci

# Copy source and build
COPY . .
RUN npx prisma generate && npx next build

# ── Runtime stage ────────────────────────────────────────────────
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN apk add --no-cache openssl

# Production dependencies + built app + Prisma engine + migrations/seed
# (the `prisma` CLI stays available to run `migrate deploy` and the seed at boot)
COPY package.json package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts ./prisma.config.ts
COPY --from=build /app/next.config.mjs ./next.config.mjs
COPY --from=build /app/tsconfig.json ./tsconfig.json

EXPOSE 3000
# Run migrations + seed (idempotent) then start the server; fail fast on any error.
CMD ["sh", "-c", "npx prisma migrate deploy && node prisma/seed.js && npx next start"]
