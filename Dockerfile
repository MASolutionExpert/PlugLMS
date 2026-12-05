# ── Build stage ─────────────────────────────────────────────────────
FROM node:20-alpine AS build
WORKDIR /app

# Install OpenSSL (Prisma needs it on Alpine)
RUN apk add --no-cache openssl

# Install dependencies
COPY package.json package-lock.json* ./
RUN npm install

# Copy source and build
COPY . .
RUN npx prisma generate && npx next build

# ── Runtime stage ───────────────────────────────────────────────────
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production

RUN apk add --no-cache openssl

# Production dependencies + built app + Prisma engine + migrations/seed
COPY package.json package-lock.json* ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/next.config.mjs ./next.config.mjs

EXPOSE 3000
# Run migrations + seed (idempotent) then start the server; fail fast on any error.
CMD ["sh", "-c", "npx prisma migrate deploy && node prisma/seed.js && npx next start"]
