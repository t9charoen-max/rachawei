-- =============================================================================
-- Rachawei-store — 014 per-piece shipping, promo still read from settings
--
-- NOT applied by deploy. Run this whole file once in the Rachawei-store
-- SQL editor when you are ready. Do not drop columns or change the function
-- arguments.
--
-- Replaces store_create_order from 010:
--   * shipping saved on the order = store_shop_settings.shipping_fee × total
--     piece count. shipping_fee is the per-piece rate (set to 100 below).
--   * free_shipping_min is ignored. The shop page never zeroes shipping from
--     that field (getShippingFee only multiplies the rate by quantity).
--   * promo_min / promo_discount are still read. With both set to 0 below,
--     no discount is saved. Setting them above 0 later turns the discount
--     back on for new orders and for the shop page.
--
-- Supersedes 013_stop_create_order_promo.sql. Do not apply 013.
-- =============================================================================

create or replace function public.store_create_order(
  p_customer_name text,
  p_customer_phone text,
  p_phone_display text,
  p_customer_address text,
  p_note text,
  p_method text,
  p_subtotal numeric,
  p_promo_discount numeric,
  p_shipping_fee numeric,
  p_total numeric,
  p_payment_slip text,
  p_items jsonb
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
  v_seq integer;
  v_day text := to_char(timezone('Asia/Bangkok', now()), 'YYYYMMDD');
  v_method text := coalesce(nullif(trim(p_method), ''), 'transfer');
  v_item jsonb;
  v_qty integer;
  v_qty_total integer := 0;
  v_product_id text;
  v_now timestamptz := now();
  v_settings public.store_shop_settings%rowtype;
  v_product public.store_products%rowtype;
  v_subtotal numeric(12, 2) := 0;
  v_promo numeric(12, 2) := 0;
  v_shipping numeric(12, 2) := 0;
  v_rate numeric(12, 2) := 0;
  v_total numeric(12, 2) := 0;
  v_line_total numeric(12, 2);
  v_lines jsonb := '[]'::jsonb;
  v_phone_norm text := regexp_replace(coalesce(p_customer_phone, ''), '\D', '', 'g');
  v_dup_id text;
  v_items_sig text;
begin
  if p_customer_name is null or length(trim(p_customer_name)) < 2 then
    raise exception 'customer_name_required';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'items_required';
  end if;

  if v_method not in ('transfer', 'cod', 'promptpay', 'other') then
    v_method := 'transfer';
  end if;

  select * into v_settings
  from public.store_shop_settings
  where id = 'default'
  for update;

  if not found then
    insert into public.store_shop_settings (id, order_seq)
    values ('default', 1)
    returning * into v_settings;
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_product_id := nullif(trim(v_item->>'id'), '');
    if v_product_id is null then
      raise exception 'product_id_required';
    end if;

    v_qty := greatest(1, floor(coalesce((v_item->>'qty')::numeric, 1))::integer);
    v_qty_total := v_qty_total + v_qty;

    select * into v_product
    from public.store_products
    where id = v_product_id
      and status = 'active'
    for update;

    if not found then
      raise exception 'product_not_found:%', v_product_id;
    end if;

    if v_product.stock is not null and v_product.stock < v_qty then
      raise exception 'insufficient_stock:%:%', v_product_id, v_product.stock;
    end if;

    v_line_total := round(v_product.price * v_qty, 2);
    v_subtotal := v_subtotal + v_line_total;

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_product.id,
      'name', v_product.name,
      'emoji', coalesce(nullif(trim(v_product.emoji), ''), '🧺'),
      'qty', v_qty,
      'unit_price', v_product.price,
      'line_total', v_line_total
    ));
  end loop;

  if coalesce(v_settings.promo_min, 0) > 0
     and coalesce(v_settings.promo_discount, 0) > 0
     and v_subtotal >= v_settings.promo_min then
    v_promo := v_settings.promo_discount;
  else
    v_promo := 0;
  end if;

  -- Per piece. free_shipping_min is not applied (the shop page does not use it).
  v_rate := greatest(0, coalesce(v_settings.shipping_fee, 0));
  v_shipping := round(v_rate * v_qty_total, 2);
  v_total := greatest(0, v_subtotal - v_promo + v_shipping);

  v_items_sig := md5(v_lines::text);

  if length(v_phone_norm) >= 9 then
    select o.id into v_dup_id
    from public.store_orders o
    where o.created_at > (v_now - interval '120 seconds')
      and o.stock_restocked = false
      and o.total = v_total
      and regexp_replace(o.customer_phone, '\D', '', 'g') = v_phone_norm
      and md5((
        select coalesce(jsonb_agg(jsonb_build_object(
          'product_id', i.product_id,
          'qty', i.qty,
          'unit_price', i.unit_price
        ) order by i.product_id)::text, '[]')
        from public.store_order_items i
        where i.order_id = o.id
      )) = v_items_sig
    order by o.created_at desc
    limit 1;

    if v_dup_id is not null then
      return v_dup_id;
    end if;
  end if;

  update public.store_shop_settings
     set order_seq = order_seq + 1,
         updated_at = v_now
   where id = 'default'
   returning order_seq - 1 into v_seq;

  if v_seq is null then
    v_seq := 1;
  end if;

  v_id := format('RW%s-%s', v_day, lpad(v_seq::text, 3, '0'));

  insert into public.store_orders (
    id,
    customer_name,
    customer_phone,
    phone_display,
    customer_address,
    note,
    method,
    subtotal,
    promo_discount,
    shipping_fee,
    total,
    status_index,
    history,
    payment_slip,
    slip_uploaded_at,
    stock_restocked
  ) values (
    v_id,
    trim(p_customer_name),
    coalesce(trim(p_customer_phone), ''),
    coalesce(trim(p_phone_display), ''),
    coalesce(trim(p_customer_address), ''),
    coalesce(trim(p_note), ''),
    v_method,
    v_subtotal,
    v_promo,
    v_shipping,
    v_total,
    0,
    jsonb_build_array(jsonb_build_object('index', 0, 'at', (extract(epoch from v_now) * 1000)::bigint)),
    nullif(p_payment_slip, ''),
    case when nullif(p_payment_slip, '') is null then null else v_now end,
    false
  );

  insert into public.store_order_items (
    order_id,
    product_id,
    product_name,
    emoji,
    qty,
    unit_price,
    line_total
  )
  select
    v_id,
    (x->>'product_id'),
    (x->>'name'),
    (x->>'emoji'),
    (x->>'qty')::integer,
    (x->>'unit_price')::numeric,
    (x->>'line_total')::numeric
  from jsonb_array_elements(v_lines) as t(x);

  for v_item in select * from jsonb_array_elements(v_lines)
  loop
    v_product_id := v_item->>'product_id';
    v_qty := (v_item->>'qty')::integer;
    update public.store_products
       set stock = stock - v_qty,
           updated_at = v_now
     where id = v_product_id
       and stock is not null;
  end loop;

  return v_id;
end;
$$;

revoke all on function public.store_create_order(
  text, text, text, text, text, text, numeric, numeric, numeric, numeric, text, jsonb
) from public;
grant execute on function public.store_create_order(
  text, text, text, text, text, text, numeric, numeric, numeric, numeric, text, jsonb
) to anon, authenticated;

-- Soft-off the spend promo and set the per-piece rate. Columns stay.
update public.store_shop_settings
   set promo_min = 0,
       promo_discount = 0,
       shipping_fee = 100,
       updated_at = now()
 where id = 'default';
