-- =============================================================================
-- Rachawei-store — 016 admin order edit and delete
--
-- Run this whole file once in the Rachawei-store SQL editor after 015.
-- Idempotent. Does not drop columns and does not replace store_create_order.
--
-- admin_update_order: NULL text/status keeps the current value.
--   Empty p_tracking_no or p_note clears that field.
--   Status 5 (cancelled) calls store_restore_order_stock only when the order
--   is not already cancelled. That function claims stock_restocked atomically.
-- admin_delete_order: hard-deletes only when status_index is already 5.
--   It does not restore stock again.
-- =============================================================================

begin;

create or replace function public.admin_update_order(
  p_order_id text,
  p_customer_name text default null,
  p_phone text default null,
  p_address text default null,
  p_note text default null,
  p_tracking_no text default null,
  p_status integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := nullif(btrim(coalesce(p_order_id, '')), '');
  v_order public.store_orders%rowtype;
  v_status integer;
  v_name text;
  v_phone text;
  v_address text;
  v_note text;
  v_track text;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_id is null then
    raise exception 'missing_order_id';
  end if;

  select * into v_order
  from public.store_orders
  where id = v_id
  for update;

  if not found then
    raise exception 'order_not_found';
  end if;

  if v_order.status_index = 5 and p_status is not null and p_status <> 5 then
    raise exception 'ออเดอร์ที่ยกเลิกแล้วไม่สามารถเปลี่ยนสถานะได้ กรุณาสร้างออเดอร์ใหม่';
  end if;

  if p_status is null then
    v_status := v_order.status_index;
  else
    v_status := p_status;
    if v_status < 0 or v_status > 5 then
      raise exception 'invalid_status';
    end if;
  end if;

  -- Entering cancelled (5) restores stock once. Already cancelled does not.
  if v_status = 5 and v_order.status_index is distinct from 5 then
    perform public.store_restore_order_stock(v_id, false);
  end if;

  v_name := case when p_customer_name is null then v_order.customer_name else btrim(p_customer_name) end;
  if v_name is null or char_length(v_name) < 1 then
    raise exception 'customer_name_required';
  end if;

  v_phone := case when p_phone is null then v_order.customer_phone else btrim(p_phone) end;
  v_address := case when p_address is null then v_order.customer_address else btrim(p_address) end;
  v_note := case when p_note is null then v_order.note else btrim(p_note) end;
  v_track := case
    when p_tracking_no is null then v_order.tracking_no
    else nullif(btrim(p_tracking_no), '')
  end;

  update public.store_orders
     set customer_name = v_name,
         customer_phone = v_phone,
         phone_display = case when p_phone is null then phone_display else v_phone end,
         customer_address = v_address,
         note = coalesce(v_note, ''),
         tracking_no = v_track,
         status_index = v_status,
         history = case
           when v_status is distinct from v_order.status_index then
             coalesce(history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
               'index', v_status,
               'at', (extract(epoch from now()) * 1000)::bigint
             ))
           else history
         end,
         updated_at = now()
   where id = v_id;

  return jsonb_build_object('ok', true, 'order_id', v_id, 'status_index', v_status);
end;
$$;

revoke all on function public.admin_update_order(text, text, text, text, text, text, integer) from public;
revoke all on function public.admin_update_order(text, text, text, text, text, text, integer) from anon;
grant execute on function public.admin_update_order(text, text, text, text, text, text, integer) to authenticated;

create or replace function public.admin_delete_order(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := nullif(btrim(coalesce(p_order_id, '')), '');
  v_status integer;
  v_deleted_items integer := 0;
begin
  if not public.store_is_admin() then
    raise exception 'forbidden';
  end if;

  if v_id is null then
    raise exception 'missing_order_id';
  end if;

  select status_index into v_status
  from public.store_orders
  where id = v_id
  for update;

  if not found then
    raise exception 'order_not_found';
  end if;

  if v_status is distinct from 5 then
    raise exception 'กรุณายกเลิกออเดอร์เพื่อคืนสต็อกก่อนลบ';
  end if;

  delete from public.store_order_items where order_id = v_id;
  get diagnostics v_deleted_items = row_count;

  delete from public.store_orders where id = v_id;

  return jsonb_build_object('ok', true, 'order_id', v_id, 'deleted_items', v_deleted_items);
end;
$$;

revoke all on function public.admin_delete_order(text) from public;
revoke all on function public.admin_delete_order(text) from anon;
grant execute on function public.admin_delete_order(text) to authenticated;

commit;
