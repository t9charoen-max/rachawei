# Rachawei-store Supabase migrations

รันใน SQL Editor ของโปรเจกต์ **Rachawei-store เท่านั้น**

## ลำดับที่แนะนำ (Production ตอนนี้)

1. ถ้า schema ยังไม่เคยสร้าง: `001` → `002` → `003`
2. ถ้ามีตารางแล้ว: รัน `004_ensure_production_rpc.sql` (ไม่ลบสินค้า)
3. **จำเป็นสำหรับ Admin:** รัน `006_admin_auth_grants_bootstrap.sql`
   - ให้สิทธิ์ตาราง (GRANT) ที่ขาด
   - `store_claim_first_admin()` **ถูกปิด** (ไม่ให้สิทธิ์แอดมินอัตโนมัติจากการสมัครครั้งแรก)
   - สร้าง/อัปเดต `store_admin_list_orders()`
   - มี `store_link_admin_by_email(email)` สำหรับลิงก์จาก SQL Editor
3b. **ความปลอดภัย + ค้นหาลูกค้า:** รัน `011_admin_security_search.sql`
   - Harden RLS ให้ `authenticated` ต้องผ่าน `store_is_admin()`
   - สร้าง `store_admin_search_orders(p_query, p_limit)` ค้นด้วยเบอร์/เลขออเดอร์
4. **ลบออเดอร์ (Admin):** รัน `007_store_admin_delete_order.sql` (ถ้ายังไม่มี)
   - สร้าง `store_admin_delete_order(p_order_id)` ตรวจสิทธิ์ด้วย `store_is_admin()`
5. **Shop settings public view:** รัน `008_fix_shop_settings_public_view.sql` (ถ้า anon อ่าน settings ไม่ได้)
   - ตั้ง `store_shop_settings_public` เป็น `security_invoker=false`
   - ให้ anon อ่านผ่าน view ได้ โดยไม่เปิด base table
6. **Hardening ขายจริง:** รัน `009_harden_store_create_order.sql` แล้วตามด้วย `010_order_stock_restore_and_admin_ops.sql`
7. **ค่าส่งต่อชิ้น + โปรปิดจากค่าตั้ง:** `014_per_item_shipping.sql` apply แล้วบน production
   - ไม่ต้องรัน `013` — ถูกแทนที่ด้วย `014`
   - ห้ามรัน `010` ทั้งไฟล์ซ้ำ — จะทับ `store_create_order` ของ `014`
8. **แอดมิน Phase B:** รัน `015_phase_b_admin_ops.sql` ทั้งไฟล์ครั้งเดียวใน SQL Editor ก่อนเปิด `/admin`
   - เพิ่ม `sku`, `tracking_no`, คืนสต็อกแบบ atomic, และ RPC นำเข้า/ส่งออก
   - ไม่แตะ `store_create_order`
   - `shipping_fee` คือเรตต่อชิ้น (ตั้ง 100) คูณจำนวนชิ้น
   - `promo_min` / `promo_discount` ตั้ง 0 เพื่อปิดส่วนลด โดยคอลัมน์ยังอยู่
   - 009: คำนวณราคา/โปร/ค่าส่งจาก DB + ตัดสต็อก, แนบสลิป, lookup, ปิด anon INSERT
   - 010: คืนสต็อกเมื่อลบ/ยกเลิกออเดอร์, ป้องกันกดสั่งซ้ำ 120 วินาที, RPC ยืนยัน/ปฏิเสธสลิปและเปลี่ยนสถานะแอดมิน

> ไฟล์ `005_store_admin_list_orders.sql` ถูกแทนที่ด้วยส่วนใน `006` แล้ว — รัน 006 พอ  
> Production หลัก: `https://rachawei-gamma.vercel.app`

## สร้างเจ้าของร้าน (ปลอดภัย)

### วิธี A — แนะนำเมื่อยังไม่มีแอดมิน
1. Supabase Dashboard → Authentication → Users → Add user  
   - ใส่อีเมลจริงของเจ้าของร้าน + รหัสผ่าน  
   - ติ๊ก Auto Confirm user (หรือปิด Confirm email ใน Auth settings)
2. ปิด **Public sign-up** ใน Auth settings
3. ใน SQL Editor ลิงก์สิทธิ์แอดมิน (บังคับ — ไม่มี auto-claim):
```sql
select public.store_link_admin_by_email('อีเมลจริงของคุณ@domain.com');
```
4. เปิด `/store/#admin` → login ด้วยอีเมล/รหัสนั้น

### วิธี B — ลิงก์ user ที่มีอยู่แล้ว (SQL Editor)
```sql
select public.store_link_admin_by_email('อีเมลจริงของคุณ@domain.com');
```

### วิธี C — Server bootstrap (ถ้าตั้ง env บน Vercel)
ตั้งเฉพาะฝั่งเซิร์ฟเวอร์ (ห้ามใส่ใน frontend):
- `SUPABASE_SERVICE_ROLE_KEY`
- `STORE_ADMIN_BOOTSTRAP_SECRET`

แล้วเรียก:
```bash
curl -X POST https://rachawei-gamma.vercel.app/api/store-admin-bootstrap \
  -H 'Content-Type: application/json' \
  -d '{"secret":"YOUR_SECRET","email":"owner@yourdomain.com","password":"at-least-8-chars"}'
```

## Frontend ใช้เฉพาะ
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

ห้ามใส่ `service_role` ใน frontend

## AI Sales Assistant

ดู `supabase/functions/ai-sales-assistant/README.md` — Edge Function + Gemini Free Tier
