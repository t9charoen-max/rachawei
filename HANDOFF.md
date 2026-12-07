# Handoff
Status: PR #142 ready, not merged. Production DB not changed. 013 superseded, do not apply. 014 not applied.
Live: https://rachawei-gamma.vercel.app/store/
Preview: https://rachawei-git-cursor-mobile-buy-d22c2a-t9charoen-3421s-projects.vercel.app/store/
Checkout: /store/ then ชำระเงิน / สั่งซื้อ. No /store/#checkout route.
Page rules: shippingFee × pieces (default 100). Promo reads promoMin/promoDiscount (default 0). freeShippingMin ignored.
Preview, 2 × 890: goods 1,780 + shipping 200 − discount 0 = 1,980 on cart and payment step. Confirm was not clicked. No test order left.
Files: artifacts/js/app.js, artifacts/js/config.js, public/store/js copies, supabase/store/014_per_item_shipping.sql, 013 note, scripts/test-admin-promo-bar.mjs, scripts/test-shipping-per-item.mjs, HANDOFF.md.
Open: run 014 in the SQL editor. Until then saved orders still use flat shipping and the settings promo. This machine has no DATABASE_URL or service role.
Open: /api/mcp is open-dev-mode without MCP_API_TOKEN. Order lookup returns phone and address. Canonical href is /. artifacts/ and public/store/ are duplicated.
