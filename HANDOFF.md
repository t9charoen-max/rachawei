# Handoff

Live shop: https://rachawei-gamma.vercel.app/store/
Shipping = store_shop_settings.shipping_fee (default row, 100) × piece qty. free_shipping_min is ignored.
Discount = 0. Default row promo_min 0, promo_discount 0. Chat import forces promo_discount 0. Total = subtotal + shipping.
Status index: 0 pending, 1 paid, 2 preparing, 3 shipped, 4 completed, 5 cancelled.
Cancel and delete restock once: `update store_orders set stock_restocked = true where id = … and stock_restocked = false`, then add stock only if that update returned a row. p_force does not restock again.
Never run 013. Never re-run full 010 (it replaces store_create_order). 014 is applied and stays the create-order function.

## Production SQL
011 applied. 014 applied. 012 was missing until 015. 010 was partial: stock_restocked exists; delete did not restock; restore, set status, and reject slip were missing.
015 (supabase/store/015_phase_b_admin_ops.sql) is the file to run once in the SQL editor before using /admin. It does not replace store_create_order.

## Schema after 015
store_products: id, sku (unique where not null; backfill `RW-` || id only where sku is null), name, price, stock (>= 0), status active|hidden|draft.
store_orders: id `RWyyyymmdd-###`, customer_name, customer_phone, phone_display, customer_address, note, method, subtotal, promo_discount, shipping_fee, total, status_index, history, payment_slip, slip_uploaded_at, stock_restocked, tracking_no, created_at.
store_order_items: order_id, product_id, product_name, qty, unit_price, line_total.
store_shop_settings id=default: shipping_fee 100 per piece, promo_min 0, promo_discount 0, order_seq.
store_admins: user_id, email. store_is_admin() is the gate.

## Admin RPCs
security definer, search_path public, first check store_is_admin or exception forbidden. Execute granted to authenticated only.
store_restore_order_stock(text, boolean), store_admin_delete_order(text), store_admin_set_order_status(text, integer, jsonb), store_admin_reject_payment_slip(text).
store_admin_list_orders(integer) returns has_payment_slip and tracking_no, not slip bytes. store_admin_get_payment_slip(text) loads one slip.
store_admin_set_tracking_no(text, text) and (jsonb, boolean). Blank CSV tracking is unchanged; `-` clears.
store_admin_import_products(jsonb, boolean) upserts by sku. is_active true/false → status active/hidden.
store_admin_bulk_update_orders(jsonb, boolean) by order_code. Status 5 uses set_order_status so restock stays atomic.
store_admin_import_orders(jsonb, boolean) for LINE/Facebook. Prices come from store_products. Unknown SKU and insufficient stock fail in dry-run and live. No negative stock. Dry-run writes nothing and returns {inserted, updated, errors:[{row, message}]}.
store_create_order remains 014. store_admin_search_orders remains 011.

## Routes
/admin order pipeline (date, status, tracking, slip, print label and receipt).
/admin/data-hub CSV export and import. Confirm only after a clean dry-run.
Legacy /store/#admin is unchanged.
vercel.json rewrites /admin, /admin/, /admin/data-hub, and /admin/:path* to /admin/index.html. Cache-Control no-store on /admin and /admin/(.*). Store rewrites are unchanged.
