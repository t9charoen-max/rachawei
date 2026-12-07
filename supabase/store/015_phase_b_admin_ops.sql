-- =============================================================================
-- Rachawei-store — 015 phase B admin ops
--
-- Run this whole file once in the Rachawei-store SQL editor.
-- Idempotent: add column if not exists, create or replace, unique index if
-- not exists. Does not replace store_create_order (014 owns that).
-- Do not run 013. Do not re-run 010 in full.
--
-- Production before this file (verified 7 Dec 2026):
--   011 applied. 014 applied (store_create_order).
--   010 partial: store_orders.stock_restocked exists;
--   store_admin_delete_order exists but does not restock.
--   Missing: store_restore_order_stock, store_admin_set_order_status,
--   store_admin_reject_payment_slip, and all of 012.
-- =============================================================================

begin;

alter table public.store_orders
  add column if not exists stock_restocked boolean not null default false;

alter table public.store_orders
  add column if not exists tracking_no text;

alter table public.store_products
  add column if not exists sku text;

update public.store_products
   set sku = null
 where sku is not null
   and btrim(sku) = '';

update public.store_products
   set sku = 'RW-' || id
 where sku is null;

create unique index if not exists store_products_sku_uidx
  on public.store_products (sku)
  where sku is not null;

-- Claim the restock flag in one update. Only the transaction that flips
-- false → true adds stock back. p_force is kept for the 010 signature and
-- does not restock a second time.
create or replace function public.store_restore_order_stock(
  p_order_id text,
  p_force boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := nullif(btrim(coalesce(p_order_id, '')), '');
  v_claimed text;
  v_row record;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_id is null then
    raise exception 'missing_order_id';
  end if;

  -- p_force is intentionally unused. A second restock is not safe.
  update public.store_orders
     set stock_restocked = true,
         updated_at = now()
   where id = v_id
     and stock_restocked = false
  returning id into v_claimed;

  if v_claimed is null then
    if not exists (select 1 from public.store_orders where id = v_id) then
      raise exception 'order_not_found';
    end if;
    return false;
  end if;

  for v_row in
    select product_id, qty
    from public.store_order_items
    where order_id = v_id
      and product_id is not null
  loop
    update public.store_products
       set stock = stock + greatest(0, v_row.qty),
           updated_at = now()
     where id = v_row.product_id
       and stock is not null;
  end loop;

  return true;
end;
$$;

revoke all on function public.store_restore_order_stock(text, boolean) from public;
revoke all on function public.store_restore_order_stock(text, boolean) from anon;
grant execute on function public.store_restore_order_stock(text, boolean) to authenticated;

create or replace function public.store_admin_delete_order(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id text := nullif(btrim(coalesce(p_order_id, '')), '');
  v_deleted_items integer := 0;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_order_id is null then
    raise exception 'missing_order_id';
  end if;

  if not exists (select 1 from public.store_orders o where o.id = v_order_id) then
    raise exception 'order_not_found';
  end if;

  perform public.store_restore_order_stock(v_order_id, false);

  delete from public.store_order_items where order_id = v_order_id;
  get diagnostics v_deleted_items = row_count;

  delete from public.store_orders where id = v_order_id;

  return jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'deleted_items', v_deleted_items
  );
end;
$$;

revoke all on function public.store_admin_delete_order(text) from public;
revoke all on function public.store_admin_delete_order(text) from anon;
grant execute on function public.store_admin_delete_order(text) to authenticated;

create or replace function public.store_admin_reject_payment_slip(p_order_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id text := nullif(btrim(coalesce(p_order_id, '')), '');
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_order_id is null then
    raise exception 'missing_order_id';
  end if;

  update public.store_orders
     set payment_slip = null,
         slip_uploaded_at = null,
         status_index = 0,
         updated_at = now()
   where id = v_order_id;

  if not found then
    raise exception 'order_not_found';
  end if;

  return true;
end;
$$;

revoke all on function public.store_admin_reject_payment_slip(text) from public;
revoke all on function public.store_admin_reject_payment_slip(text) from anon;
grant execute on function public.store_admin_reject_payment_slip(text) to authenticated;

create or replace function public.store_admin_set_order_status(
  p_order_id text,
  p_status_index integer,
  p_history jsonb default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id text := nullif(btrim(coalesce(p_order_id, '')), '');
  v_idx integer := coalesce(p_status_index, 0);
  v_hist jsonb := coalesce(p_history, '[]'::jsonb);
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_order_id is null then
    raise exception 'missing_order_id';
  end if;
  if v_idx < 0 or v_idx > 5 then
    raise exception 'invalid_status';
  end if;
  if jsonb_typeof(v_hist) <> 'array' then
    raise exception 'invalid_history';
  end if;

  if not exists (select 1 from public.store_orders where id = v_order_id) then
    raise exception 'order_not_found';
  end if;

  if v_idx = 5 then
    perform public.store_restore_order_stock(v_order_id, false);
  end if;

  update public.store_orders
     set status_index = v_idx,
         history = v_hist,
         updated_at = now()
   where id = v_order_id;

  return true;
end;
$$;

revoke all on function public.store_admin_set_order_status(text, integer, jsonb) from public;
revoke all on function public.store_admin_set_order_status(text, integer, jsonb) from anon;
grant execute on function public.store_admin_set_order_status(text, integer, jsonb) to authenticated;

-- 012 list: has_payment_slip, never the slip bytes. Adds tracking_no.
create or replace function public.store_admin_list_orders(p_limit integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 200), 500));
  v_result jsonb;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'customer_name', o.customer_name,
        'customer_phone', o.customer_phone,
        'phone_display', o.phone_display,
        'customer_address', o.customer_address,
        'note', o.note,
        'method', o.method,
        'subtotal', o.subtotal,
        'promo_discount', o.promo_discount,
        'shipping_fee', o.shipping_fee,
        'total', o.total,
        'status_index', o.status_index,
        'history', o.history,
        'has_payment_slip', (o.payment_slip is not null and length(o.payment_slip) > 32),
        'slip_uploaded_at', o.slip_uploaded_at,
        'tracking_no', o.tracking_no,
        'stock_restocked', o.stock_restocked,
        'created_at', o.created_at,
        'items', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'product_id', i.product_id,
              'product_name', i.product_name,
              'emoji', i.emoji,
              'qty', i.qty,
              'unit_price', i.unit_price,
              'line_total', i.line_total
            )
            order by i.created_at
          )
          from public.store_order_items i
          where i.order_id = o.id
        ), '[]'::jsonb)
      )
      order by o.created_at desc
    ),
    '[]'::jsonb
  )
  into v_result
  from (
    select *
    from public.store_orders
    order by created_at desc
    limit v_limit
  ) o;

  return coalesce(v_result, '[]'::jsonb);
end;
$$;

revoke all on function public.store_admin_list_orders(integer) from public;
revoke all on function public.store_admin_list_orders(integer) from anon;
grant execute on function public.store_admin_list_orders(integer) to authenticated;

create or replace function public.store_admin_get_payment_slip(p_order_id text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := nullif(btrim(coalesce(p_order_id, '')), '');
  v_slip text;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_id is null then
    raise exception 'missing_order_id';
  end if;

  select o.payment_slip
    into v_slip
  from public.store_orders o
  where o.id = v_id;

  return v_slip;
end;
$$;

revoke all on function public.store_admin_get_payment_slip(text) from public;
revoke all on function public.store_admin_get_payment_slip(text) from anon;
grant execute on function public.store_admin_get_payment_slip(text) to authenticated;

create or replace function public.store_admin_set_tracking_no(
  p_order_id text,
  p_tracking_no text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := nullif(btrim(coalesce(p_order_id, '')), '');
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_id is null then
    raise exception 'missing_order_id';
  end if;

  update public.store_orders
     set tracking_no = nullif(btrim(coalesce(p_tracking_no, '')), ''),
         updated_at = now()
   where id = v_id;

  if not found then
    raise exception 'order_not_found';
  end if;

  return true;
end;
$$;

revoke all on function public.store_admin_set_tracking_no(text, text) from public;
revoke all on function public.store_admin_set_tracking_no(text, text) from anon;
grant execute on function public.store_admin_set_tracking_no(text, text) to authenticated;

-- Bulk tracking. Blank tracking_no does not change the value. "-" clears it.
create or replace function public.store_admin_set_tracking_no(
  p_rows jsonb,
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_errors jsonb := '[]'::jsonb;
  v_jobs jsonb := '[]'::jsonb;
  v_updated integer := 0;
  v_elem record;
  v_row jsonb;
  v_line integer;
  v_code text;
  v_track text;
  v_clear boolean;
  v_job jsonb;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object(
      'inserted', 0,
      'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ข้อมูลไม่ใช่ตาราง'))
    );
  end if;

  if jsonb_array_length(p_rows) > 500 then
    return jsonb_build_object(
      'inserted', 0,
      'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ได้ไม่เกิน 500 แถวต่อครั้ง'))
    );
  end if;

  for v_elem in
    select t.item, t.ord::integer as ord
    from jsonb_array_elements(p_rows) with ordinality as t(item, ord)
  loop
    v_row := v_elem.item;
    v_line := v_elem.ord;
    if v_row ? 'row' and (v_row->>'row') ~ '^[0-9]+$' then
      v_line := (v_row->>'row')::integer;
    end if;

    v_code := nullif(btrim(coalesce(v_row->>'order_code', v_row->>'id', '')), '');
    if v_code is null then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีเลขออเดอร์'));
      continue;
    end if;
    if not exists (select 1 from public.store_orders o where o.id = v_code) then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่พบออเดอร์ ' || v_code));
      continue;
    end if;
    if not (v_row ? 'tracking_no') then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีเลขพัสดุ'));
      continue;
    end if;

    v_track := btrim(coalesce(v_row->>'tracking_no', ''));
    if v_track = '' then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'เว้นเลขพัสดุไม่ได้ — ใส่เลข หรือ - เพื่อลบ'));
      continue;
    end if;

    v_clear := v_track = '-';
    v_updated := v_updated + 1;
    v_jobs := v_jobs || jsonb_build_array(jsonb_build_object(
      'id', v_code,
      'tracking_no', case when v_clear then '' else v_track end
    ));
  end loop;

  if coalesce(p_dry_run, true) or jsonb_array_length(v_errors) > 0 then
    return jsonb_build_object('inserted', 0, 'updated', v_updated, 'errors', v_errors);
  end if;

  for v_job in select value from jsonb_array_elements(v_jobs)
  loop
    perform public.store_admin_set_tracking_no(v_job->>'id', v_job->>'tracking_no');
  end loop;

  return jsonb_build_object('inserted', 0, 'updated', v_updated, 'errors', '[]'::jsonb);
end;
$$;

revoke all on function public.store_admin_set_tracking_no(jsonb, boolean) from public;
revoke all on function public.store_admin_set_tracking_no(jsonb, boolean) from anon;
grant execute on function public.store_admin_set_tracking_no(jsonb, boolean) to authenticated;

create or replace function public.store_admin_import_products(
  p_rows jsonb,
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_errors jsonb := '[]'::jsonb;
  v_jobs jsonb := '[]'::jsonb;
  v_seen jsonb := '{}'::jsonb;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_elem record;
  v_row jsonb;
  v_line integer;
  v_sku text;
  v_name text;
  v_price_txt text;
  v_stock_txt text;
  v_flag text;
  v_price numeric(12, 2);
  v_stock integer;
  v_status text;
  v_existing text;
  v_row_ok boolean;
  v_job jsonb;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object(
      'inserted', 0, 'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ข้อมูลไม่ใช่ตาราง'))
    );
  end if;
  if jsonb_array_length(p_rows) > 500 then
    return jsonb_build_object(
      'inserted', 0, 'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ได้ไม่เกิน 500 แถวต่อครั้ง'))
    );
  end if;

  for v_elem in
    select t.item, t.ord::integer as ord
    from jsonb_array_elements(p_rows) with ordinality as t(item, ord)
  loop
    v_row := v_elem.item;
    v_line := v_elem.ord;
    if v_row ? 'row' and (v_row->>'row') ~ '^[0-9]+$' then
      v_line := (v_row->>'row')::integer;
    end if;
    v_row_ok := true;
    v_price := null;
    v_stock := null;
    v_status := null;

    v_sku := nullif(btrim(coalesce(v_row->>'sku', '')), '');
    v_name := nullif(btrim(coalesce(v_row->>'name', '')), '');
    v_price_txt := replace(btrim(coalesce(v_row->>'price', '')), ',', '');
    v_stock_txt := btrim(coalesce(v_row->>'stock', ''));
    v_flag := lower(btrim(coalesce(v_row->>'is_active', '')));

    if v_sku is null then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีรหัสสินค้า'));
      continue;
    end if;
    if v_seen ? v_sku then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'รหัสสินค้าซ้ำในไฟล์ ' || v_sku));
      continue;
    end if;
    v_seen := v_seen || jsonb_build_object(v_sku, true);

    if v_price_txt <> '' then
      if v_price_txt ~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' then
        v_price := round(v_price_txt::numeric, 2);
      else
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ราคาไม่ถูกต้อง'));
        v_row_ok := false;
      end if;
    end if;

    if v_stock_txt <> '' then
      if v_stock_txt ~ '^[0-9]{1,9}$' then
        v_stock := v_stock_txt::integer;
      else
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'สต็อกต้องเป็นจำนวนเต็มไม่ติดลบ'));
        v_row_ok := false;
      end if;
    end if;

    if v_flag <> '' then
      if v_flag in ('1', 'true', 'yes', 'y', 'active', 'ใช่', 'เปิด', 'เปิดขาย') then
        v_status := 'active';
      elsif v_flag in ('0', 'false', 'no', 'n', 'hidden', 'ไม่', 'ปิด', 'ซ่อน') then
        v_status := 'hidden';
      else
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'สถานะเปิดขายไม่ถูกต้อง'));
        v_row_ok := false;
      end if;
    end if;

    if not v_row_ok then
      continue;
    end if;

    select p.id into v_existing
    from public.store_products p
    where p.sku = v_sku;

    if v_existing is null then
      if v_name is null or v_price is null or v_stock is null then
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'สินค้าใหม่ต้องมีชื่อ ราคา และสต็อก'));
        continue;
      end if;
      if exists (
        select 1 from public.store_products p
        where p.id = v_sku
          and p.sku is distinct from v_sku
      ) then
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'รหัสสินค้าชนกับรหัสเดิมในระบบ'));
        continue;
      end if;
      v_inserted := v_inserted + 1;
      v_jobs := v_jobs || jsonb_build_array(jsonb_build_object(
        'op', 'insert',
        'sku', v_sku,
        'name', v_name,
        'price', v_price,
        'stock', v_stock,
        'status', coalesce(v_status, 'active')
      ));
    else
      v_updated := v_updated + 1;
      v_jobs := v_jobs || jsonb_build_array(jsonb_build_object(
        'op', 'update',
        'id', v_existing,
        'name', v_name,
        'price', v_price,
        'stock', v_stock,
        'status', v_status
      ));
    end if;
  end loop;

  if coalesce(p_dry_run, true) or jsonb_array_length(v_errors) > 0 then
    return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'errors', v_errors);
  end if;

  for v_job in select value from jsonb_array_elements(v_jobs)
  loop
    if v_job->>'op' = 'insert' then
      insert into public.store_products (id, sku, name, price, stock, status)
      values (
        v_job->>'sku',
        v_job->>'sku',
        v_job->>'name',
        (v_job->>'price')::numeric,
        (v_job->>'stock')::integer,
        coalesce(nullif(v_job->>'status', ''), 'active')
      );
    else
      update public.store_products
         set name = coalesce(nullif(v_job->>'name', ''), name),
             price = coalesce((v_job->>'price')::numeric, price),
             stock = coalesce((v_job->>'stock')::integer, stock),
             status = coalesce(nullif(v_job->>'status', ''), status),
             updated_at = now()
       where id = v_job->>'id';
    end if;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'errors', '[]'::jsonb);
end;
$$;

revoke all on function public.store_admin_import_products(jsonb, boolean) from public;
revoke all on function public.store_admin_import_products(jsonb, boolean) from anon;
grant execute on function public.store_admin_import_products(jsonb, boolean) to authenticated;

create or replace function public.store_admin_bulk_update_orders(
  p_rows jsonb,
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_errors jsonb := '[]'::jsonb;
  v_jobs jsonb := '[]'::jsonb;
  v_updated integer := 0;
  v_elem record;
  v_row jsonb;
  v_line integer;
  v_code text;
  v_status_raw text;
  v_status integer;
  v_set_status boolean;
  v_set_tracking boolean;
  v_track text;
  v_row_ok boolean;
  v_job jsonb;
  v_hist jsonb;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object(
      'inserted', 0, 'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ข้อมูลไม่ใช่ตาราง'))
    );
  end if;
  if jsonb_array_length(p_rows) > 500 then
    return jsonb_build_object(
      'inserted', 0, 'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ได้ไม่เกิน 500 แถวต่อครั้ง'))
    );
  end if;

  for v_elem in
    select t.item, t.ord::integer as ord
    from jsonb_array_elements(p_rows) with ordinality as t(item, ord)
  loop
    v_row := v_elem.item;
    v_line := v_elem.ord;
    if v_row ? 'row' and (v_row->>'row') ~ '^[0-9]+$' then
      v_line := (v_row->>'row')::integer;
    end if;
    v_row_ok := true;
    v_set_status := false;
    v_set_tracking := false;
    v_status := null;
    v_track := null;

    v_code := nullif(btrim(coalesce(v_row->>'order_code', v_row->>'id', '')), '');
    if v_code is null then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีเลขออเดอร์'));
      continue;
    end if;
    if not exists (select 1 from public.store_orders o where o.id = v_code) then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่พบออเดอร์ ' || v_code));
      continue;
    end if;

    if v_row ? 'status' and btrim(coalesce(v_row->>'status', '')) <> '' then
      v_status_raw := lower(btrim(v_row->>'status'));
      if v_status_raw in ('0', 'pending', 'รอชำระ', 'รอชำระเงิน') then
        v_status := 0;
      elsif v_status_raw in ('1', 'paid', 'ชำระแล้ว', 'จ่ายแล้ว') then
        v_status := 1;
      elsif v_status_raw in ('2', 'preparing', 'กำลังจัดเตรียม', 'กำลังจัดของ') then
        v_status := 2;
      elsif v_status_raw in ('3', 'shipped', 'จัดส่งแล้ว', 'ส่งแล้ว') then
        v_status := 3;
      elsif v_status_raw in ('4', 'completed', 'done', 'เสร็จสิ้น', 'สำเร็จ') then
        v_status := 4;
      elsif v_status_raw in ('5', 'cancelled', 'canceled', 'ยกเลิก', 'ยกเลิกออเดอร์') then
        v_status := 5;
      else
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'สถานะไม่ถูกต้อง'));
        v_row_ok := false;
      end if;
      v_set_status := v_row_ok;
    end if;

    if v_row ? 'tracking_no' and btrim(coalesce(v_row->>'tracking_no', '')) <> '' then
      v_track := btrim(v_row->>'tracking_no');
      if v_track = '-' then
        v_track := '';
      end if;
      v_set_tracking := true;
    end if;

    if v_row_ok and not v_set_status and not v_set_tracking then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีเลขพัสดุหรือสถานะให้แก้'));
      v_row_ok := false;
    end if;

    if not v_row_ok then
      continue;
    end if;

    v_updated := v_updated + 1;
    v_jobs := v_jobs || jsonb_build_array(jsonb_build_object(
      'id', v_code,
      'set_status', v_set_status,
      'status', v_status,
      'set_tracking', v_set_tracking,
      'tracking_no', v_track
    ));
  end loop;

  if coalesce(p_dry_run, true) or jsonb_array_length(v_errors) > 0 then
    return jsonb_build_object('inserted', 0, 'updated', v_updated, 'errors', v_errors);
  end if;

  for v_job in select value from jsonb_array_elements(v_jobs)
  loop
    if coalesce((v_job->>'set_status')::boolean, false) then
      select coalesce(o.history, '[]'::jsonb)
        into v_hist
      from public.store_orders o
      where o.id = v_job->>'id';
      v_hist := coalesce(v_hist, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'index', (v_job->>'status')::integer,
        'at', (extract(epoch from now()) * 1000)::bigint
      ));
      -- Status 5 goes through store_admin_set_order_status, which claims stock once.
      perform public.store_admin_set_order_status(
        v_job->>'id',
        (v_job->>'status')::integer,
        v_hist
      );
    end if;
    if coalesce((v_job->>'set_tracking')::boolean, false) then
      perform public.store_admin_set_tracking_no(v_job->>'id', v_job->>'tracking_no');
    end if;
  end loop;

  return jsonb_build_object('inserted', 0, 'updated', v_updated, 'errors', '[]'::jsonb);
end;
$$;

revoke all on function public.store_admin_bulk_update_orders(jsonb, boolean) from public;
revoke all on function public.store_admin_bulk_update_orders(jsonb, boolean) from anon;
grant execute on function public.store_admin_bulk_update_orders(jsonb, boolean) to authenticated;

-- Chat orders. Server prices, shipping = settings.shipping_fee × qty, discount 0.
-- Dry-run reads only. Unknown SKU and insufficient stock fail before any insert.
create or replace function public.store_admin_import_orders(
  p_rows jsonb,
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_errors jsonb := '[]'::jsonb;
  v_plans jsonb := '[]'::jsonb;
  v_ready jsonb := '[]'::jsonb;
  v_inserted integer := 0;
  v_elem record;
  v_pair record;
  v_row jsonb;
  v_line integer;
  v_name text;
  v_phone text;
  v_address text;
  v_note text;
  v_channel text;
  v_method text;
  v_status_raw text;
  v_status integer;
  v_items_text text;
  v_token text;
  v_sku text;
  v_qty integer;
  v_raw_lines jsonb;
  v_merged jsonb;
  v_row_ok boolean;
  v_catalog jsonb := '{}'::jsonb;
  v_left jsonb := '{}'::jsonb;
  v_trial jsonb;
  v_resolved jsonb;
  v_plan jsonb;
  v_piece jsonb;
  v_have integer;
  v_need jsonb := '{}'::jsonb;
  v_locked jsonb := '{}'::jsonb;
  v_product public.store_products%rowtype;
  v_settings public.store_shop_settings%rowtype;
  v_rate numeric(12, 2) := 0;
  v_key text;
  v_need_qty integer;
  v_now timestamptz := now();
  v_day text;
  v_seq integer;
  v_id text;
  v_subtotal numeric(12, 2);
  v_qty_total integer;
  v_shipping numeric(12, 2);
  v_total numeric(12, 2);
  v_lines jsonb;
  v_line_total numeric(12, 2);
  v_unit numeric(12, 2);
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object(
      'inserted', 0, 'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ข้อมูลไม่ใช่ตาราง'))
    );
  end if;
  if jsonb_array_length(p_rows) = 0 then
    return jsonb_build_object(
      'inserted', 0, 'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ไม่มีแถว'))
    );
  end if;
  if jsonb_array_length(p_rows) > 500 then
    return jsonb_build_object(
      'inserted', 0, 'updated', 0,
      'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ได้ไม่เกิน 500 แถวต่อครั้ง'))
    );
  end if;

  for v_elem in
    select t.item, t.ord::integer as ord
    from jsonb_array_elements(p_rows) with ordinality as t(item, ord)
  loop
    v_row := v_elem.item;
    v_line := v_elem.ord;
    if v_row ? 'row' and (v_row->>'row') ~ '^[0-9]+$' then
      v_line := (v_row->>'row')::integer;
    end if;
    v_row_ok := true;
    v_raw_lines := '[]'::jsonb;
    v_merged := '{}'::jsonb;

    v_name := nullif(btrim(coalesce(v_row->>'customer_name', v_row->>'name', '')), '');
    v_phone := btrim(coalesce(v_row->>'phone', v_row->>'customer_phone', ''));
    v_address := btrim(coalesce(v_row->>'address', v_row->>'customer_address', ''));
    v_note := btrim(coalesce(v_row->>'note', ''));
    v_channel := lower(btrim(coalesce(v_row->>'channel', '')));

    if v_name is null or char_length(v_name) < 2 then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ชื่อลูกค้าไม่ครบ'));
      v_row_ok := false;
    end if;
    if length(regexp_replace(v_phone, '\D', '', 'g')) < 8 then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'เบอร์โทรไม่ถูกต้อง'));
      v_row_ok := false;
    end if;
    if v_address = '' then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีที่อยู่'));
      v_row_ok := false;
    end if;

    v_status := 0;
    if v_row ? 'status' and btrim(coalesce(v_row->>'status', '')) <> '' then
      v_status_raw := lower(btrim(v_row->>'status'));
      if v_status_raw in ('0', 'pending', 'รอชำระ', 'รอชำระเงิน') then
        v_status := 0;
      elsif v_status_raw in ('1', 'paid', 'ชำระแล้ว', 'จ่ายแล้ว') then
        v_status := 1;
      elsif v_status_raw in ('2', 'preparing', 'กำลังจัดเตรียม') then
        v_status := 2;
      elsif v_status_raw in ('3', 'shipped', 'จัดส่งแล้ว') then
        v_status := 3;
      elsif v_status_raw in ('4', 'completed', 'done', 'เสร็จสิ้น') then
        v_status := 4;
      elsif v_status_raw in ('5', 'cancelled', 'canceled', 'ยกเลิก') then
        v_status := 5;
      else
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'สถานะไม่ถูกต้อง'));
        v_row_ok := false;
      end if;
    end if;

    if v_channel in ('line', 'fb', 'facebook') then
      v_method := 'other';
      v_note := btrim(
        case v_channel when 'line' then 'LINE' when 'fb' then 'Facebook' else 'Facebook' end
        || case when v_note = '' then '' else ' · ' || v_note end
      );
    elsif v_channel in ('cod', 'ปลายทาง') then
      v_method := 'cod';
    elsif v_channel in ('transfer', 'โอน') then
      v_method := 'transfer';
    elsif v_channel = 'promptpay' then
      v_method := 'promptpay';
    else
      v_method := 'other';
    end if;

    v_items_text := btrim(coalesce(v_row->>'items', ''));
    if v_items_text = '' and btrim(coalesce(v_row->>'sku', '')) <> '' then
      v_items_text := btrim(v_row->>'sku') || ':' || coalesce(nullif(btrim(coalesce(v_row->>'qty', '')), ''), '1');
    end if;
    if v_items_text = '' then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีรายการสินค้า'));
      v_row_ok := false;
    elsif v_row_ok then
      for v_token in
        select btrim(x) as token
        from regexp_split_to_table(v_items_text, '[|;]') as s(x)
        where btrim(x) <> ''
      loop
        if v_token ~ '^[^:]+:[0-9]+$' then
          v_sku := btrim(split_part(v_token, ':', 1));
          v_qty := split_part(v_token, ':', 2)::integer;
        elsif v_token ~* '^.+[[:space:]]+[x×*][[:space:]]+[0-9]+$' then
          v_sku := btrim(regexp_replace(v_token, '[[:space:]]+[x×*][[:space:]]+[0-9]+$', '', 'i'));
          v_qty := (regexp_match(v_token, '([0-9]+)$'))[1]::integer;
        else
          v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'รูปแบบสินค้าต้องเป็น SKU:จำนวน'));
          v_row_ok := false;
          exit;
        end if;
        if v_sku = '' or v_qty < 1 or v_qty > 999 then
          v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'จำนวนสินค้าไม่ถูกต้อง'));
          v_row_ok := false;
          exit;
        end if;
        v_merged := v_merged || jsonb_build_object(
          v_sku,
          coalesce((v_merged->>v_sku)::integer, 0) + v_qty
        );
      end loop;
    end if;

    if not v_row_ok then
      continue;
    end if;

    for v_pair in
      select e.key as sku, e.value::integer as qty
      from jsonb_each_text(v_merged) as e
    loop
      v_raw_lines := v_raw_lines || jsonb_build_array(
        jsonb_build_object('sku', v_pair.sku, 'qty', v_pair.qty)
      );
    end loop;

    if jsonb_array_length(v_raw_lines) = 0 then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่มีรายการสินค้า'));
      continue;
    end if;

    v_plans := v_plans || jsonb_build_array(jsonb_build_object(
      'row', v_line,
      'customer_name', v_name,
      'customer_phone', v_phone,
      'phone_display', v_phone,
      'customer_address', v_address,
      'note', v_note,
      'method', v_method,
      'status', v_status,
      'lines', v_raw_lines
    ));
  end loop;

  select coalesce(jsonb_object_agg(p.sku, jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'price', p.price,
    'stock', coalesce(p.stock, 0),
    'status', p.status,
    'emoji', coalesce(nullif(btrim(p.emoji), ''), '🧺')
  )), '{}'::jsonb)
    into v_catalog
  from public.store_products p
  where p.sku in (
    select distinct line->>'sku'
    from jsonb_array_elements(v_plans) plan,
         jsonb_array_elements(plan->'lines') line
  );

  for v_key in
    select k from jsonb_object_keys(v_catalog) as t(k)
  loop
    v_left := v_left || jsonb_build_object(v_key, coalesce((v_catalog->v_key->>'stock')::integer, 0));
  end loop;

  for v_plan in select value from jsonb_array_elements(v_plans)
  loop
    v_row_ok := true;
    v_trial := v_left;
    v_resolved := '[]'::jsonb;
    v_line := (v_plan->>'row')::integer;
    v_status := (v_plan->>'status')::integer;

    for v_piece in select value from jsonb_array_elements(v_plan->'lines')
    loop
      v_sku := v_piece->>'sku';
      v_qty := (v_piece->>'qty')::integer;
      if not (v_catalog ? v_sku) then
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'ไม่พบรหัสสินค้า ' || v_sku));
        v_row_ok := false;
        exit;
      end if;
      if (v_catalog->v_sku->>'status') is distinct from 'active' then
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_line, 'message', 'สินค้าไม่ได้เปิดขาย ' || v_sku));
        v_row_ok := false;
        exit;
      end if;
      if v_status <> 5 then
        v_have := coalesce((v_trial->>v_sku)::integer, 0);
        if v_have < v_qty then
          v_errors := v_errors || jsonb_build_array(jsonb_build_object(
            'row', v_line,
            'message', 'สต็อกไม่พอ ' || v_sku || ' (เหลือ ' || v_have || ')'
          ));
          v_row_ok := false;
          exit;
        end if;
        v_trial := jsonb_set(v_trial, array[v_sku], to_jsonb(v_have - v_qty));
      end if;
      v_resolved := v_resolved || jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', v_qty));
    end loop;

    if not v_row_ok then
      continue;
    end if;

    v_left := v_trial;
    v_inserted := v_inserted + 1;
    v_ready := v_ready || jsonb_build_array(v_plan || jsonb_build_object('lines', v_resolved));
  end loop;

  if coalesce(p_dry_run, true) or jsonb_array_length(v_errors) > 0 or jsonb_array_length(v_ready) = 0 then
    return jsonb_build_object('inserted', v_inserted, 'updated', 0, 'errors', v_errors);
  end if;

  for v_plan in select value from jsonb_array_elements(v_ready)
  loop
    if (v_plan->>'status')::integer = 5 then
      continue;
    end if;
    for v_piece in select value from jsonb_array_elements(v_plan->'lines')
    loop
      v_sku := v_piece->>'sku';
      v_need := v_need || jsonb_build_object(
        v_sku,
        coalesce((v_need->>v_sku)::integer, 0) + (v_piece->>'qty')::integer
      );
    end loop;
  end loop;

  for v_sku in
    select distinct line->>'sku' as sku
    from jsonb_array_elements(v_ready) plan,
         jsonb_array_elements(plan->'lines') line
    order by 1
  loop
    select * into v_product
    from public.store_products
    where sku = v_sku
    for update;

    if not found or v_product.status is distinct from 'active' then
      return jsonb_build_object(
        'inserted', 0,
        'updated', 0,
        'errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'ไม่พบรหัสสินค้า ' || v_sku))
      );
    end if;

    v_need_qty := coalesce((v_need->>v_sku)::integer, 0);
    if coalesce(v_product.stock, 0) < v_need_qty then
      return jsonb_build_object(
        'inserted', 0,
        'updated', 0,
        'errors', jsonb_build_array(jsonb_build_object(
          'row', 0,
          'message', 'สต็อกไม่พอ ' || v_sku || ' (เหลือ ' || coalesce(v_product.stock, 0) || ')'
        ))
      );
    end if;

    v_locked := v_locked || jsonb_build_object(v_sku, jsonb_build_object(
      'id', v_product.id,
      'name', v_product.name,
      'price', v_product.price,
      'emoji', coalesce(nullif(btrim(v_product.emoji), ''), '🧺')
    ));
  end loop;

  select * into v_settings
  from public.store_shop_settings
  where id = 'default'
  for update;

  if not found then
    insert into public.store_shop_settings (id, order_seq)
    values ('default', 1)
    returning * into v_settings;
  end if;

  v_rate := greatest(0, coalesce(v_settings.shipping_fee, 0));
  v_day := to_char(timezone('Asia/Bangkok', v_now), 'YYYYMMDD');

  for v_plan in select value from jsonb_array_elements(v_ready)
  loop
    v_subtotal := 0;
    v_qty_total := 0;
    v_lines := '[]'::jsonb;
    v_status := (v_plan->>'status')::integer;

    for v_piece in select value from jsonb_array_elements(v_plan->'lines')
    loop
      v_sku := v_piece->>'sku';
      v_qty := (v_piece->>'qty')::integer;
      v_unit := round((v_locked->v_sku->>'price')::numeric, 2);
      v_line_total := round(v_unit * v_qty, 2);
      v_subtotal := v_subtotal + v_line_total;
      v_qty_total := v_qty_total + v_qty;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_locked->v_sku->>'id',
        'name', v_locked->v_sku->>'name',
        'emoji', v_locked->v_sku->>'emoji',
        'qty', v_qty,
        'unit_price', v_unit,
        'line_total', v_line_total
      ));
    end loop;

    v_shipping := round(v_rate * v_qty_total, 2);
    v_total := v_subtotal + v_shipping;

    update public.store_shop_settings
       set order_seq = order_seq + 1,
           updated_at = v_now
     where id = 'default'
    returning order_seq - 1 into v_seq;

    v_id := format('RW%s-%s', v_day, lpad(v_seq::text, 3, '0'));

    insert into public.store_orders (
      id, customer_name, customer_phone, phone_display, customer_address, note, method,
      subtotal, promo_discount, shipping_fee, total, status_index, history,
      payment_slip, slip_uploaded_at, stock_restocked
    ) values (
      v_id,
      v_plan->>'customer_name',
      v_plan->>'customer_phone',
      v_plan->>'phone_display',
      v_plan->>'customer_address',
      coalesce(v_plan->>'note', ''),
      v_plan->>'method',
      v_subtotal,
      0,
      v_shipping,
      v_total,
      v_status,
      jsonb_build_array(jsonb_build_object(
        'index', v_status,
        'at', (extract(epoch from v_now) * 1000)::bigint
      )),
      null,
      null,
      v_status = 5
    );

    insert into public.store_order_items (
      order_id, product_id, product_name, emoji, qty, unit_price, line_total
    )
    select
      v_id,
      x->>'product_id',
      x->>'name',
      x->>'emoji',
      (x->>'qty')::integer,
      (x->>'unit_price')::numeric,
      (x->>'line_total')::numeric
    from jsonb_array_elements(v_lines) as t(x);

    if v_status <> 5 then
      for v_piece in select value from jsonb_array_elements(v_lines)
      loop
        update public.store_products
           set stock = stock - (v_piece->>'qty')::integer,
               updated_at = v_now
         where id = v_piece->>'product_id'
           and stock >= (v_piece->>'qty')::integer;
        if not found then
          raise exception 'insufficient_stock:%', v_piece->>'product_id';
        end if;
      end loop;
    end if;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'updated', 0, 'errors', '[]'::jsonb);
end;
$$;

revoke all on function public.store_admin_import_orders(jsonb, boolean) from public;
revoke all on function public.store_admin_import_orders(jsonb, boolean) from anon;
grant execute on function public.store_admin_import_orders(jsonb, boolean) to authenticated;

commit;
