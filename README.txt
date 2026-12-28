NEXVANTA – بسته اصلاح‌شده

این بسته شامل نسخه هماهنگ‌شده سایت و Worker است:
- index.html: رابط فعلی نکس‌وانتا با عکس پروفایل، پشتیبانی و فرم نظر
- server.js: API اصلاح‌شده
- schema.sql: ساخت کامل جدول‌های D1 برای دیتابیس تازه
- migration_profile_feedback.sql و migration_support_reply.sql: مهاجرت برای دیتابیسی که جدول‌های قبلی را دارد

اصلاحات انجام‌شده:
1) خطای تعریف دوباره متغیر photo در مسیر پشتیبانی رفع شد.
2) نام فیلدهای پاسخ API برای اعلان‌ها و امتیازها با سایت هماهنگ شد.
3) وضعیت احراز هویت جدا از وضعیت عضویت خوانده می‌شود.
4) مدیر می‌تواند درخواست عضویت و احراز هویت را جداگانه از دکمه‌های ربات تأیید یا رد کند.
5) پاسخ مدیر با Reply به پیام پشتیبانی در همان گفت‌وگوی سایت ثبت می‌شود.
6) عکس پروفایل و پیوست پشتیبانی در فضای خصوصی R2 ذخیره می‌شوند.

مراحل راه‌اندازی (قبل از استفاده واقعی):
1) در GitHub، فایل index.html را با index.html همین بسته و فایل server.js را با server.js همین بسته جایگزین کنید.
2) در Cloudflare Worker، binding دیتابیس باید DB و دیتابیس nexvanta_db باشد.
3) اگر دیتابیس خالی/تازه است، schema.sql را یک بار در D1 Console اجرا کنید. اگر جدول‌های قبلی users و support_messages را دارید، schema.sql را دوباره اجرا نکنید؛ migration_profile_feedback.sql و migration_support_reply.sql را اجرا کنید. اگر ستون telegram_message_id از قبل وجود دارد، خط ALTER TABLE آن را دوباره اجرا نکنید.
4) یک R2 bucket خصوصی بسازید و در Worker آن را با نام binding برابر KYC_BUCKET وصل کنید. نام پیشنهادی bucket: nexvanta-kyc-private.
5) متغیرهای Worker: SITE_ORIGIN=https://amrollahnoori1402-hue.github.io و ADMIN_TELEGRAM_USER_ID=شناسه عددی حساب تلگرام مدیر. مقدارهای موجود BOT_TOKEN و ADMIN_CHAT_ID را حفظ کنید؛ نیازی به ساخت ربات تازه نیست. WEBHOOK_SECRET باید با secret_token وبهوک تلگرام یکی باشد.
6) Worker را Deploy کنید و وبهوک ربات را به آدرس زیر وصل کنید:
https://zarpaisa-server.amrollahnoori1402.workers.dev/telegram

محدودیت‌ها و احتیاط:
- این بسته هنوز در حساب واقعی Cloudflare و Telegram شما deploy و end-to-end تست نشده است.
- پیش از استفاده واقعی، ابتدا با حساب آزمایشی تست کنید.
- درخواست‌های واریز، انتقال و تبدیل فقط به شکل pending ذخیره می‌شوند و پولی جابه‌جا نمی‌کنند.
- مدارک KYC در R2 خصوصی نگهداری و برای مدیر در گفت‌وگوی خصوصی ربات ارسال می‌شوند. دسترسی به ربات و حساب مدیر را محرمانه نگه دارید.
