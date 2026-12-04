# ── Build stage ─────────────────────────────────────────────
FROM node:20-alpine AS build
WORKDIR /app

# ابتدا مانیفست‌ها برای لایه کش؛ (lockfile کامیت نشده، پس از کش npm استفاده نمی‌کنیم)
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
COPY tsconfig.base.json ./
RUN npm install

# سپس سورس‌ها و بیلد
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @pluglms/shared && npm run build -w @pluglms/web

# ── Runtime stage ───────────────────────────────────────────
FROM nginx:1.27-alpine
COPY apps/web/deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
