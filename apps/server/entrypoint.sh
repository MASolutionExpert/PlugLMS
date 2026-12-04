# PlugLMS — اسکریپت ورود کانتینر بک‌اند
# ترتیب: اعمال مایگریشن‌ها (ساخت جداول) → seed داده‌های اولیه → اجرای سرور
# خطا در هر مرحله به معنای نبود جداول/سوپر ادمین است؛ کانتینر نباید بالا بیاید.
set -eu

echo "[entrypoint] ۱/۳ اعمال مایگریشن‌ها (ساخت جداول روی PostgreSQL)..."
npx prisma migrate deploy

echo "[entrypoint] ۲/۳ seed داده‌های اولیه (نقش‌ها، پرمیشن‌ها، سوپر ادمین)..."
node prisma/seed.js

echo "[entrypoint] ۳/۳ اجرای سرور..."
exec node dist/main.js
