#!/bin/sh
# PlugLMS — اسکریپت ورود کانتینر بک‌اند
# اعمال مایگریشن‌ها → seed → اجرای سرور
set -e

echo "[entrypoint] اعمال مایگریشن‌ها..."
npx prisma migrate deploy

echo "[entrypoint] seed داده‌های اولیه (نقش‌ها، پرمیشن‌ها، سوپر ادمین)..."
node prisma/seed.js || echo "[entrypoint] هشدار: seed با خطا مواجه شد؛ ادامه می‌دهیم."

echo "[entrypoint] اجرای سرور..."
exec node dist/main.js
