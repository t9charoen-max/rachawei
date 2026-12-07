# Handoff — ราชาหวาย store (7 Dec 2026)

Live shop: https://rachawei-gamma.vercel.app/store/

Pull request (not merged): https://github.com/t9charoen-max/rachawei/pull/142

Preview follows that branch: https://rachawei-git-cursor-mobile-buy-d22c2a-t9charoen-3421s-projects.vercel.app/store/

## Pricing rules

- Shipping is 100 baht per piece. The cart, checkout, and LINE summary use `getShippingFee()` = `shippingFee` × total quantity.
- The spend promo is a soft off. `getPromoDiscount()` still reads `promoMin` and `promoDiscount`. It subtracts nothing while either value is 0. Setting both above 0 turns the discount back on. Columns and function arguments stay.
- The shop page does not zero shipping from `freeShippingMin`. `014` ignores that field too.

## Migrations

- `supabase/store/013_stop_create_order_promo.sql` — not applied, and superseded. Do not run it. It would force the promo to 0 forever.
- `supabase/store/014_per_item_shipping.sql` — not applied. Production still runs `store_create_order` from `010`: flat `shipping_fee` once per order, and it subtracts `promo_discount` when the goods reach `promo_min`.
- This machine had no `DATABASE_URL`, `SUPABASE_DB_URL`, or service-role key, so production was not changed.

Run `014` once in the Rachawei-store SQL editor. It replaces the function and sets the default row to `promo_min = 0`, `promo_discount = 0`, `shipping_fee = 100`.

Check without keeping a test order:

```sql
begin;
select public.store_create_order(
  'ทดสอบ ระบบ', '0812345678', '081-234-5678', 'ที่อยู่ทดสอบ', '',
  'cod', 0, 0, 0, 0, null,
  '[{"id":"1","name":"ทดสอบ","qty":2,"price":350}]'::jsonb
);
-- expect promo_discount 0, shipping_fee 200, total = subtotal + 200
rollback;
```

Use a real in-stock product id if `1` is not active. `rollback` undoes the order and the stock change.

## Pending from review

- `/api/mcp` is open when `MCP_API_TOKEN` is unset (`open-dev-mode` in `api/mcp.ts`). `vercel.json` also sends `Access-Control-Allow-Origin: *` on `/mcp`.
- Order lookup still returns customer phone and address (`012_free_tier_order_payload.sql` and the public lookup RPCs).
- The store’s `<link rel="canonical" href="/">` points at the unused React home, not `/store/`.
- The shop is edited in `artifacts/` and copied to `public/store/` by `npm run build:store`. Both trees are committed and must stay in sync.
