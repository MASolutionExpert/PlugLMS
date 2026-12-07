# ─────────────────────────────────────────────────────────────────────────────
#  PlugLMS — production images
#
#  Two images are built from this file:
#
#    runtime (default target) — the slim application image. It holds the Next.js
#      standalone server and the files it traces: no compiler, no Prisma CLI,
#      no dev dependencies. It starts the web server and nothing else.
#    tools — the migration/seed image. It holds the Prisma CLI, the schema, the
#      migrations, the seed and the credential helpers. It runs
#      `prisma migrate deploy` and the seed as a one-shot job and exits.
#
#  The application container never migrates the database: schema changes and the
#  seed are applied by the separate tools container before the app starts.
#
#  The runtime is plain Node (no `npm install` at container start), so the image
#  is immutable: a release tag owns exactly what CI built.
# ─────────────────────────────────────────────────────────────────────────────
FROM node:24-alpine AS base
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Prisma's query engine loads an OpenSSL library at runtime.
RUN apk add --no-cache openssl

# Install exactly the locked dependencies. The base image ships npm 11, which
# honors the `allowScripts` field in package.json so Prisma's postinstall engine
# download is permitted (npm 10 ignores that field and has no CLI equivalent).
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# Copy source and build
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate && npx next build

# ── Runtime stage ──────────────────────────────────────────────────────────
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The standalone server listens on every interface of the container; the port
# is published by docker-compose.yml.
ENV PORT=8080
ENV HOSTNAME=0.0.0.0

RUN apk add --no-cache openssl

# Baked-in metadata; the release workflow passes PLUGLMS_VERSION so this label
# always matches the release tag that was built.
ARG PLUGLMS_VERSION=0.0.0
ENV PLUGLMS_VERSION="${PLUGLMS_VERSION}"
LABEL org.opencontainers.image.title="PlugLMS" \
      org.opencontainers.image.description="Organizational LMS — Next.js + PostgreSQL + PlugNmeet" \
      org.opencontainers.image.url="https://github.com/MASolutionExpert/PlugLMS" \
      org.opencontainers.image.source="https://github.com/MASolutionExpert/PlugLMS" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${PLUGLMS_VERSION}"

# The server runs as an unprivileged user.
RUN addgroup -g 1001 -S nodejs && adduser -u 1001 -S nextjs -G nodejs

# The standalone output is self-contained: the traced server, the traced
# production dependencies and the static assets. Nothing else is copied.
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 8080

# The runtime image only serves the application; it never migrates the schema.
CMD ["node", "server.js"]

# ── Tools stage (migrations + seed) ───────────────────────────────────────
FROM node:24-alpine AS tools
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN apk add --no-cache openssl

# The Prisma CLI is a dev dependency, so the tools image keeps the full
# dependency tree; it is a one-shot job container and never stays running.
# The dependency tree comes from the builder stage: it is the one that ran
# `prisma generate`, and the generated client (node_modules/.prisma/client) is
# what the seed loads. The deps stage has no client yet, so the seed would
# abort with "did not initialize yet".
COPY package.json package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/scripts ./scripts

# Applies the pending migrations and then the idempotent seed.
CMD ["sh", "-c", "npx prisma migrate deploy && node prisma/seed.js"]
