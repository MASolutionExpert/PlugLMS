#!/bin/sh
# PlugLMS — back-end container entrypoint
# Order: apply migrations (create tables) -> seed initial data -> start the server.
# A failure at any step means missing tables / super admin; the container must not come up.
set -eu

echo "[entrypoint] 1/3 applying migrations (creating tables on PostgreSQL)..."
npx prisma migrate deploy

echo "[entrypoint] 2/3 seeding initial data (roles, permissions, super admin)..."
node prisma/seed.js

echo "[entrypoint] 3/3 starting the server..."
exec node dist/main.js
