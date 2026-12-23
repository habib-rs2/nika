# راه‌اندازی فقط با مرورگر

## ۱. GitHub
یک مخزن **خصوصی** بسازید و محتوای فایل zip را در آن بارگذاری کنید. اگر پوشه‌ی `.github` بارگذاری نشد، دو فایل آن را با Add file بسازید.

## ۲. Cloudflare
1. در بخش D1 دیتابیسی به نام `building` بسازید و Database ID را بردارید.
2. یک API Token با دسترسی ویرایش Workers و D1 بسازید و Account ID را بردارید.

## ۳. Secrets
در GitHub ← Settings ← Secrets and variables ← Actions این سه را بسازید:
`CLOUDFLARE_API_TOKEN` ، `CLOUDFLARE_ACCOUNT_ID` ، `D1_DATABASE_ID`

## ۴. سرور
Actions ← server ← Run workflow، با تیک `create_tables` (فقط بار اول). آدرس Worker در انتهای گزارش اجرا است.

## ۵. مدیر ارشد
در Console دیتابیس D1 اجرا کنید (موبایل، رمز و نام را عوض کنید):

```sql
INSERT INTO users(id,phone,password,first_name,last_name,gender,is_super,created_at,updated_at)
VALUES('admin-1','09120000000','PASSWORD','نام','خانوادگی','m',1,0,0);
```

## ۶. اپ
1. در تب Variables (نه Secrets) مقدار `API_URL` را برابر آدرس Worker بگذارید.
2. Actions ← apk ← Run workflow، سپس APK را از Artifacts بگیرید.
3. **فقط بار اول:** فایل `signing-key-save-this` را دانلود کنید و متن داخلش را در Secret به نام `KEYSTORE_BASE64` ذخیره کنید. بدون آن، نسخه‌های بعدی روی اپ قبلی نصب نمی‌شوند.

## پشتیبان روزانه (اختیاری)
در تنظیمات Worker دو Secret بسازید: `GITHUB_TOKEN` (فقط دسترسی Contents همین مخزن) و `GITHUB_REPO` به شکل `owner/name`.
