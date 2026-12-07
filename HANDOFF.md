# Handoff
Status: live https://rachawei-gamma.vercel.app/store/ — shipping 100 baht per piece; discount 0 in code and DB.
Files: artifacts/js/app.js, public/store/js/app.js, supabase/store/014_per_item_shipping.sql
DB default row: promo_min 0, promo_discount 0, shipping_fee 100. 014 applied. 013 was not run.
Also added store_orders.stock_restocked boolean not null default false. The rest of 010 was not applied.
Open: 010/011/012 status on production is unverified. Never run 013.
