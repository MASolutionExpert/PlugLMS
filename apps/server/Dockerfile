# ── Build stage ─────────────────────────────────────────────
FROM node:20-alpine AS build
WORKDIR /app

# ابتدا مانیفست‌ها برای لایه کش؛ (lockfile کامیت نشده، پس از کش npm استفاده نمی‌کنیم)
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY tsconfig.base.json ./
RUN npm install

# سپس سورس‌ها و بیلد
COPY packages/shared packages/shared
COPY apps/server apps/server
RUN npm run build -w @pluglms/shared && npm run build -w @pluglms/server

# ── Runtime stage ───────────────────────────────────────────
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/server/prisma apps/server/prisma
COPY --from=build /app/apps/server/entrypoint.sh apps/server/entrypoint.sh
RUN chmod +x apps/server/entrypoint.sh

WORKDIR /app/apps/server
EXPOSE 3000
CMD ["./entrypoint.sh"]
