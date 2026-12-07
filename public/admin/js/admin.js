(function () {
  'use strict';

  const STATUSES = [
    { i: 0, label: 'รอชำระ' },
    { i: 1, label: 'ชำระแล้ว' },
    { i: 2, label: 'กำลังจัดเตรียม' },
    { i: 3, label: 'จัดส่งแล้ว' },
    { i: 4, label: 'เสร็จสิ้น' },
    { i: 5, label: 'ยกเลิก' },
  ];

  const PROMPTS = {
    products: [
      'แปลงข้อความด้านล่างเป็น CSV เท่านั้น ห้ามมีคำอธิบาย',
      'sku,name,price,stock,is_active',
      'กติกา: sku ห้ามว่าง, price เป็นบาทไม่ติดลบ, stock เป็นจำนวนเต็มไม่ติดลบ, is_active เป็น true หรือ false',
    ].join('\n'),
    tracking: [
      'แปลงข้อความด้านล่างเป็น CSV เท่านั้น ห้ามมีคำอธิบาย',
      'order_code,tracking_no,status',
      'กติกา: order_code คือเลขออเดอร์ เว้น tracking_no ถ้าไม่เปลี่ยน ใส่ - ถ้าต้องการลบเลขพัสดุ',
      'status เป็น 0 รอชำระ, 1 ชำระแล้ว, 2 กำลังจัดเตรียม, 3 จัดส่งแล้ว, 4 เสร็จสิ้น, 5 ยกเลิก (5 คืนสต็อกครั้งเดียว)',
    ].join('\n'),
    chat: [
      'แปลงแชทสั่งซื้อด้านล่างเป็น CSV เท่านั้น ห้ามมีคำอธิบาย ห้ามใส่ราคาหรือค่าส่ง ระบบคิดเองและส่วนลดเป็น 0',
      'customer_name,phone,address,items,note,channel,status',
      'กติกา: items เป็น SKU:จำนวน คั่นด้วย | เช่น RW-12:2|RW-15:1 ต้องเป็นรหัสที่มีอยู่และสต็อกพอ',
      'channel เป็น line หรือ facebook สถานะเว้นได้ (ค่าเริ่ม 0) หรือ 0-5',
    ].join('\n'),
  };

  const HELP = {
    products: 'หัวตาราง sku,name,price,stock,is_active — รหัสเดิมจะถูกแก้ไข รหัสใหม่ต้องมีชื่อ ราคา และสต็อก',
    tracking: 'หัวตาราง order_code,tracking_no,status — ช่องว่างคือไม่เปลี่ยน ใส่ - เพื่อลบเลขพัสดุ สถานะ 5 คืนสต็อก',
    chat: 'หัวตาราง customer_name,phone,address,items,note,channel,status — หนึ่งแถวต่อหนึ่งออเดอร์ ระบบคิดราคาจากสินค้า ค่าส่งต่อชิ้น และส่วนลด 0',
  };

  const RPC = {
    products: 'store_admin_import_products',
    tracking: 'store_admin_bulk_update_orders',
    chat: 'store_admin_import_orders',
  };

  const cfg = Object.assign(
    { url: '', anonKey: '', configured: false },
    window.__RACHAWEI_SUPABASE__ || {},
  );

  let sb = null;
  let orders = [];
  let products = [];
  let productsLoaded = false;
  let productById = new Map();
  let productBySku = new Map();
  let settings = { shop_name: 'ราชาหวายสุรินทร์', phone_display: '', address_html: '', shipping_fee: 100 };
  let mode = 'products';
  let armedKey = '';
  let busy = false;

  const $ = (id) => document.getElementById(id);

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function money(value) {
    return Number(value || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function dayKey(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(iso));
  }

  function when(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short',
    }).format(new Date(iso));
  }

  function thaiDay(iso) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', year: 'numeric',
    }).formatToParts(new Date(iso));
    const get = (type) => parts.find((part) => part.type === type)?.value || '';
    return `${get('day')}/${get('month')}/${get('year')}`;
  }

  function stamp(iso) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    const get = (type) => parts.find((part) => part.type === type)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  }

  let toastTimer = 0;

  function setStatus(text) {
    $('statusLine').textContent = text || '';
  }

  function toast(message, bad) {
    const el = $('toast');
    el.textContent = message || '';
    el.classList.toggle('bad', Boolean(bad));
    el.hidden = !message;
    window.clearTimeout(toastTimer);
    if (message) toastTimer = window.setTimeout(() => { el.hidden = true; }, 2800);
  }

  function statusLabel(index) {
    return STATUSES.find((item) => item.i === Number(index))?.label || String(index);
  }

  function payLabel(order) {
    if (Number(order.status) === 5) return 'ยกเลิก';
    if (order.method === 'cod' && Number(order.status) < 4) return 'เก็บเงินปลายทาง';
    if (Number(order.status) === 0) return 'รอชำระ';
    return 'ชำระแล้ว';
  }

  function qtyOf(order) {
    return (order.items || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  }

  function csvCell(value) {
    const text = String(value ?? '');
    if (/[",\n\r]/.test(text) || /^[=+\-@]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  function downloadCsv(filename, rows) {
    const body = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + body], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function parseCsv(text) {
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const table = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"') {
          if (src[i + 1] === '"') { cell += '"'; i += 1; }
          else quoted = false;
        } else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); table.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); table.push(row); }
    return table;
  }

  function rowsFromCsv(text) {
    const table = parseCsv(text);
    if (!table.length) return { headers: [], rows: [], error: 'ไม่มีข้อมูล' };
    const headers = table[0].map((cell) => cell.trim().toLowerCase());
    const rows = [];
    for (let i = 1; i < table.length; i += 1) {
      if (table[i].every((cell) => !String(cell || '').trim())) continue;
      const obj = { row: i + 1 };
      headers.forEach((header, col) => {
        if (header) obj[header] = String(table[i][col] || '').trim();
      });
      rows.push(obj);
    }
    return { headers, rows };
  }

  function parseStatus(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return null;
    const words = {
      0: ['0', 'pending', 'รอชำระ', 'รอชำระเงิน'],
      1: ['1', 'paid', 'ชำระแล้ว', 'จ่ายแล้ว'],
      2: ['2', 'preparing', 'กำลังจัดเตรียม', 'กำลังจัดของ'],
      3: ['3', 'shipped', 'จัดส่งแล้ว', 'ส่งแล้ว'],
      4: ['4', 'completed', 'done', 'เสร็จสิ้น', 'สำเร็จ'],
      5: ['5', 'cancelled', 'canceled', 'ยกเลิก', 'ยกเลิกออเดอร์'],
    };
    for (const [index, list] of Object.entries(words)) {
      if (list.includes(raw)) return Number(index);
    }
    return undefined;
  }

  function parseItems(text) {
    const items = [];
    for (const part of String(text || '').split(/[|;]/)) {
      const token = part.trim();
      if (!token) continue;
      const colon = token.match(/^([^:]+):(\d+)$/);
      const times = token.match(/^(.+?)\s+[x×*]\s+(\d+)$/i);
      const hit = colon || times;
      if (!hit) return { error: 'รูปแบบสินค้าต้องเป็น SKU:จำนวน' };
      const qty = Number(hit[2]);
      if (!hit[1].trim() || qty < 1 || qty > 999) return { error: 'จำนวนสินค้าไม่ถูกต้อง' };
      items.push({ sku: hit[1].trim(), qty });
    }
    return { items };
  }

  function clientErrors(parsed) {
    const errors = [];
    const headers = new Set(parsed.headers);
    if (mode === 'products') {
      ['sku', 'name', 'price', 'stock', 'is_active'].forEach((name) => {
        if (!headers.has(name)) errors.push({ row: 1, message: `ไม่มีคอลัมน์ ${name}` });
      });
    } else if (mode === 'tracking') {
      if (!headers.has('order_code')) errors.push({ row: 1, message: 'ไม่มีคอลัมน์ order_code' });
    } else if (!headers.has('customer_name') || (!headers.has('items') && !headers.has('sku'))) {
      errors.push({ row: 1, message: 'ต้องมี customer_name และ items หรือ sku' });
    }
    if (!parsed.rows.length) errors.push({ row: 0, message: 'ไม่มีแถวข้อมูล' });

    const seen = new Set();
    const stockLeft = new Map();
    products.forEach((product) => stockLeft.set(product.sku, Number(product.stock) || 0));

    parsed.rows.forEach((row) => {
      if (mode === 'products') {
        if (!row.sku) errors.push({ row: row.row, message: 'ไม่มีรหัสสินค้า' });
        else if (seen.has(row.sku)) errors.push({ row: row.row, message: `รหัสสินค้าซ้ำในไฟล์ ${row.sku}` });
        else seen.add(row.sku);
        if (row.price && !/^\d+(\.\d{1,2})?$/.test(row.price.replace(/,/g, ''))) {
          errors.push({ row: row.row, message: 'ราคาไม่ถูกต้อง' });
        }
        if (row.stock && !/^\d+$/.test(row.stock)) errors.push({ row: row.row, message: 'สต็อกต้องเป็นจำนวนเต็มไม่ติดลบ' });
        if (row.is_active && parseFlag(row.is_active) == null) errors.push({ row: row.row, message: 'สถานะเปิดขายไม่ถูกต้อง' });
        const known = productBySku.get(row.sku);
        if (productsLoaded && row.sku && !known && (!row.name || row.price === '' || row.stock === '')) {
          errors.push({ row: row.row, message: 'สินค้าใหม่ต้องมีชื่อ ราคา และสต็อก' });
        }
      } else if (mode === 'tracking') {
        if (!row.order_code) errors.push({ row: row.row, message: 'ไม่มีเลขออเดอร์' });
        const status = parseStatus(row.status);
        if (row.status && status == null) errors.push({ row: row.row, message: 'สถานะไม่ถูกต้อง' });
        const hasTrack = row.tracking_no && row.tracking_no !== '';
        if (!hasTrack && !row.status) errors.push({ row: row.row, message: 'ไม่มีเลขพัสดุหรือสถานะให้แก้' });
      } else {
        if (!row.customer_name || row.customer_name.length < 2) errors.push({ row: row.row, message: 'ชื่อลูกค้าไม่ครบ' });
        if ((row.phone || '').replace(/\D/g, '').length < 8) errors.push({ row: row.row, message: 'เบอร์โทรไม่ถูกต้อง' });
        if (!row.address) errors.push({ row: row.row, message: 'ไม่มีที่อยู่' });
        const status = parseStatus(row.status);
        if (row.status && status == null) errors.push({ row: row.row, message: 'สถานะไม่ถูกต้อง' });
        const parsedItems = parseItems(row.items || (row.sku ? `${row.sku}:${row.qty || 1}` : ''));
        if (parsedItems.error) errors.push({ row: row.row, message: parsedItems.error });
        else if (!parsedItems.items.length) errors.push({ row: row.row, message: 'ไม่มีรายการสินค้า' });
        else if (productsLoaded && status !== 5) {
          const need = new Map();
          parsedItems.items.forEach((item) => need.set(item.sku, (need.get(item.sku) || 0) + item.qty));
          for (const [sku, qty] of need) {
            if (!productBySku.has(sku)) {
              errors.push({ row: row.row, message: `ไม่พบรหัสสินค้า ${sku}` });
              continue;
            }
            if (productBySku.get(sku).status !== 'active') {
              errors.push({ row: row.row, message: `สินค้าไม่ได้เปิดขาย ${sku}` });
              continue;
            }
            const left = stockLeft.get(sku) || 0;
            if (left < qty) errors.push({ row: row.row, message: `สต็อกไม่พอ ${sku} (เหลือ ${left})` });
            else stockLeft.set(sku, left - qty);
          }
        }
      }
    });
    return errors;
  }

  function parseFlag(value) {
    const flag = String(value || '').trim().toLowerCase();
    if (['1', 'true', 'yes', 'y', 'active', 'ใช่', 'เปิด', 'เปิดขาย'].includes(flag)) return true;
    if (['0', 'false', 'no', 'n', 'hidden', 'ไม่', 'ปิด', 'ซ่อน'].includes(flag)) return false;
    return null;
  }

  function payloadRows(parsed) {
    return parsed.rows.map((row) => {
      if (mode === 'products') {
        return { row: row.row, sku: row.sku, name: row.name, price: row.price, stock: row.stock, is_active: row.is_active };
      }
      if (mode === 'tracking') {
        return { row: row.row, order_code: row.order_code, tracking_no: row.tracking_no || '', status: row.status || '' };
      }
      return {
        row: row.row,
        customer_name: row.customer_name,
        phone: row.phone,
        address: row.address,
        items: row.items || (row.sku ? `${row.sku}:${row.qty || 1}` : ''),
        note: row.note || '',
        channel: row.channel || '',
        status: row.status || '',
      };
    });
  }

  function showReport(report, blocked) {
    const errors = report?.errors || [];
    const lines = [
      `เพิ่มใหม่ ${Number(report?.inserted) || 0}`,
      `แก้ไข ${Number(report?.updated) || 0}`,
    ];
    if (errors.length) {
      const nums = errors.map((item) => item.row).filter((row) => row != null);
      lines.push(`ผิดพลาด (แถว ${nums.join(', ')})`);
      errors.forEach((item) => lines.push(`แถว ${item.row}: ${item.message}`));
      lines.push('ยังไม่บันทึก เพราะมีแถวผิดพลาด');
    } else if ((Number(report?.inserted) || 0) + (Number(report?.updated) || 0) > 0) {
      lines.push('ตรวจแล้ว ไม่มีแถวผิดพลาด');
    } else {
      lines.push('ไม่มีแถวที่จะบันทึก');
    }
    $('importReport').innerHTML = lines.map((line) => (
      `<div class="${/ผิดพลาด|ยังไม่บันทึก|ไม่ถูกต้อง|ไม่พบ|ไม่พอ/.test(line) ? 'bad' : 'ok'}">${esc(line)}</div>`
    )).join('');
    const clean = !blocked && report && !errors.length
      && ((Number(report.inserted) || 0) + (Number(report.updated) || 0) > 0);
    $('confirmBtn').disabled = !clean;
  }

  function disarm() {
    armedKey = '';
    $('confirmBtn').disabled = true;
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/store-config', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && data.configured && data.url && data.anonKey) {
          cfg.url = data.url;
          cfg.anonKey = data.anonKey;
          cfg.configured = true;
          return;
        }
      }
    } catch (_) { /* injected file remains the fallback */ }
    cfg.configured = Boolean(cfg.url && cfg.anonKey && cfg.url !== cfg.anonKey);
  }

  function makeClient() {
    if (!cfg.configured || !window.supabase || typeof window.supabase.createClient !== 'function') return null;
    const client = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'rachawei-store-supabase-auth',
      },
    });
    try { client.realtime?.disconnect?.(); } catch (_) { /* optional */ }
    return client;
  }

  async function ensureAdmin() {
    const { data, error } = await sb.rpc('store_is_admin');
    if (error || data !== true) {
      await sb.auth.signOut();
      return false;
    }
    return true;
  }

  function showLogin(message) {
    $('appView').hidden = true;
    $('loginView').hidden = false;
    $('loginError').textContent = message || '';
  }

  function showApp() {
    $('loginView').hidden = true;
    $('appView').hidden = false;
    route();
    loadAll();
  }

  function route() {
    const hub = location.pathname.replace(/\/+$/, '').endsWith('/data-hub');
    $('ordersView').hidden = hub;
    $('hubView').hidden = !hub;
    document.querySelectorAll('[data-nav]').forEach((link) => {
      const on = hub ? link.getAttribute('data-nav') === 'hub' : link.getAttribute('data-nav') === 'orders';
      link.style.textDecoration = on ? 'underline' : 'none';
    });
  }

  function filteredOrders() {
    const from = $('dateFrom').value;
    const to = $('dateTo').value;
    const status = $('statusFilter').value;
    return orders.filter((order) => {
      const day = dayKey(order.createdAt);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (status !== 'all' && String(order.status) !== status) return false;
      return true;
    });
  }

  function renderOrders() {
    const list = filteredOrders();
    $('orderEmpty').hidden = list.length > 0;
    const options = STATUSES.map((item) => `<option value="${item.i}">${esc(item.label)}</option>`).join('');
    $('orderBody').innerHTML = list.map((order) => `
      <tr>
        <td data-label="เลขออเดอร์"><strong>${esc(order.id)}</strong>${order.hasSlip ? '<div class="slip-tag">มีสลิป</div>' : ''}</td>
        <td data-label="วันที่">${esc(when(order.createdAt))}</td>
        <td data-label="ลูกค้า">${esc(order.name)}<br>${esc(order.phone)}</td>
        <td data-label="ชิ้น">${qtyOf(order)}</td>
        <td data-label="ยอด">${money(order.total)}</td>
        <td data-label="สถานะ"><select data-status-for="${esc(order.id)}" aria-label="สถานะ ${esc(order.id)}">${options}</select></td>
        <td data-label="เลขพัสดุ"><input data-track-for="${esc(order.id)}" value="${esc(order.tracking)}" aria-label="เลขพัสดุ ${esc(order.id)}" /></td>
        <td class="actions" data-label="จัดการ">
          <button type="button" class="btn primary" data-act="save" data-id="${esc(order.id)}">บันทึก</button>
          <button type="button" class="btn" data-act="edit" data-id="${esc(order.id)}">แก้ไข</button>
          ${order.status === 5 ? `<button type="button" class="btn" data-act="delete" data-id="${esc(order.id)}">ลบ</button>` : ''}
          <button type="button" class="btn" data-act="slip" data-id="${esc(order.id)}" ${order.hasSlip ? '' : 'disabled'}>ดูสลิป</button>
          <button type="button" class="btn" data-act="label" data-id="${esc(order.id)}">ใบปะหน้าพัสดุ</button>
          <button type="button" class="btn" data-act="receipt" data-id="${esc(order.id)}">ใบเสร็จรับเงิน</button>
        </td>
      </tr>
    `).join('');
    list.forEach((order) => {
      const select = document.querySelector(`[data-status-for="${CSS.escape(order.id)}"]`);
      if (select) select.value = String(order.status);
    });
  }

  async function loadAll() {
    setStatus('กำลังโหลด…');
    const [orderRes, productRes, shopRes] = await Promise.all([
      sb.rpc('store_admin_list_orders', { p_limit: 500 }),
      sb.from('store_products').select('id,sku,name,price,stock,status'),
      sb.from('store_shop_settings').select('shop_name,phone_display,address_html,shipping_fee').eq('id', 'default').maybeSingle(),
    ]);
    if (shopRes.data) settings = shopRes.data;
    $('shopRate').textContent = `ค่าส่ง ${Number(settings.shipping_fee) || 0} บาท/ชิ้น · ส่วนลด 0`;

    const banner = [];
    if (orderRes.error) banner.push(mapRpcError(orderRes.error.message));
    if (productRes.error) banner.push('อ่านสินค้าไม่ได้ — ตรวจว่าได้รัน SQL 015 แล้ว');
    $('banner').hidden = banner.length === 0;
    $('banner').textContent = banner.join(' ');

    productsLoaded = !productRes.error;
    products = productsLoaded ? (productRes.data || []) : [];
    productById = new Map(products.map((product) => [product.id, product]));
    productBySku = new Map(products.filter((product) => product.sku).map((product) => [product.sku, product]));

    orders = orderRes.error ? [] : (orderRes.data || []).map((order) => ({
      id: order.id,
      createdAt: order.created_at,
      name: order.customer_name || '',
      phone: order.phone_display || order.customer_phone || '',
      address: order.customer_address || '',
      note: order.note || '',
      method: order.method || '',
      subtotal: Number(order.subtotal) || 0,
      promo: Number(order.promo_discount) || 0,
      shipping: Number(order.shipping_fee) || 0,
      total: Number(order.total) || 0,
      status: Number(order.status_index) || 0,
      tracking: order.tracking_no || '',
      hasSlip: order.has_payment_slip === true,
      history: Array.isArray(order.history) ? order.history : [],
      items: (order.items || []).map((item) => ({
        productId: item.product_id,
        name: item.product_name,
        qty: Number(item.qty) || 0,
        unitPrice: Number(item.unit_price) || 0,
        lineTotal: Number(item.line_total) || 0,
      })),
    }));
    renderOrders();
    setStatus(orderRes.error ? '' : `โหลด ${orders.length} ออเดอร์`);
  }

  function mapRpcError(message) {
    const raw = String(message || '');
    if (/กรุณายกเลิกออเดอร์เพื่อคืนสต็อกก่อนลบ/.test(raw)) return 'กรุณายกเลิกออเดอร์เพื่อคืนสต็อกก่อนลบ';
    if (/admin_update_order|admin_delete_order/i.test(raw) && /could not find the function|schema cache|PGRST202/i.test(raw)) {
      return 'ยังไม่ได้รัน SQL 016 บนฐานข้อมูล';
    }
    if (/could not find the function|schema cache|PGRST202/i.test(raw)) return 'ยังไม่ได้รัน SQL 015 บนฐานข้อมูล';
    if (/forbidden/i.test(raw)) return 'ไม่มีสิทธิ์แอดมิน';
    return raw || 'ทำรายการไม่สำเร็จ';
  }

  async function updateOrder(id, fields) {
    const { error } = await sb.rpc('admin_update_order', {
      p_order_id: id,
      p_customer_name: fields.name,
      p_phone: fields.phone,
      p_address: fields.address,
      p_note: fields.note,
      p_tracking_no: fields.tracking,
      p_status: fields.status,
    });
    if (error) throw new Error(mapRpcError(error.message));
  }

  async function saveOrder(id) {
    if (busy) return;
    const order = orders.find((item) => item.id === id);
    if (!order) return;
    const status = Number(document.querySelector(`[data-status-for="${CSS.escape(id)}"]`).value);
    const tracking = document.querySelector(`[data-track-for="${CSS.escape(id)}"]`).value.trim();
    if (status === order.status && tracking === order.tracking) {
      toast('ไม่มีอะไรเปลี่ยน');
      return;
    }
    if (status === 5 && order.status !== 5 && !window.confirm(`ยกเลิกออเดอร์ ${id} และคืนสต็อก?`)) return;
    busy = true;
    try {
      await updateOrder(id, { status, tracking });
      toast('บันทึกแล้ว');
      await loadAll();
    } catch (error) {
      toast(error.message, true);
    } finally {
      busy = false;
    }
  }

  function openEdit(id) {
    const order = orders.find((item) => item.id === id);
    if (!order) return;
    $('editCode').textContent = order.id;
    $('editForm').dataset.id = order.id;
    $('editName').value = order.name;
    $('editPhone').value = order.phone;
    $('editAddress').value = order.address;
    $('editNote').value = order.note;
    $('editStatus').value = String(order.status);
    $('editTracking').value = order.tracking;
    $('editModal').hidden = false;
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (busy) return;
    const id = $('editForm').dataset.id;
    const order = orders.find((item) => item.id === id);
    if (!order) return;
    const status = Number($('editStatus').value);
    if (status === 5 && order.status !== 5 && !window.confirm(`ยกเลิกออเดอร์ ${id} และคืนสต็อก?`)) return;
    busy = true;
    try {
      await updateOrder(id, {
        name: $('editName').value.trim(),
        phone: $('editPhone').value.trim(),
        address: $('editAddress').value.trim(),
        note: $('editNote').value.trim(),
        tracking: $('editTracking').value.trim(),
        status,
      });
      $('editModal').hidden = true;
      toast('บันทึกแล้ว');
      await loadAll();
    } catch (error) {
      toast(error.message, true);
    } finally {
      busy = false;
    }
  }

  async function deleteOrder(id) {
    if (busy) return;
    const order = orders.find((item) => item.id === id);
    if (!order || order.status !== 5) return;
    if (!window.confirm(`ลบออเดอร์ ${id} ?`)) return;
    busy = true;
    try {
      const { error } = await sb.rpc('admin_delete_order', { p_order_id: id });
      if (error) throw new Error(mapRpcError(error.message));
      toast('ลบออเดอร์แล้ว');
      await loadAll();
    } catch (error) {
      toast(error.message, true);
    } finally {
      busy = false;
    }
  }

  function itemLines(order) {
    return (order.items || []).map((item) => {
      const sku = productById.get(item.productId)?.sku || item.productId || '';
      return `${item.name} x ${item.qty}${sku ? ` (${sku})` : ''}`;
    }).join(', ');
  }

  function printOrder(id, kind) {
    const order = orders.find((item) => item.id === id);
    if (!order) return;
    const shop = settings.shop_name || 'ราชาหวายสุรินทร์';
    const phone = settings.phone_display || '';
    const address = String(settings.address_html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    let html = '';
    if (kind === 'label') {
      html = `<section class="label"><h2>ใบปะหน้าพัสดุ</h2>
        <p><strong>ผู้ส่ง</strong> ${esc(shop)} ${esc(phone)}</p>
        <p>${esc(address)}</p>
        <p><strong>ผู้รับ</strong> ${esc(order.name)}</p>
        <p><strong>โทร</strong> ${esc(order.phone)}</p>
        <p><strong>ที่อยู่</strong> ${esc(order.address)}</p>
        <p><strong>ออเดอร์</strong> ${esc(order.id)}</p>
        <p><strong>เลขพัสดุ</strong> ${esc(order.tracking || '—')}</p>
        <p><strong>รายการ</strong> ${esc(itemLines(order))}</p></section>`;
    } else {
      const rows = (order.items || []).map((item) => `<tr><td>${esc(item.name)}</td><td>${item.qty}</td><td>${money(item.unitPrice)}</td><td>${money(item.lineTotal)}</td></tr>`).join('');
      html = `<section class="receipt"><h2>ใบเสร็จรับเงิน</h2>
        <p>${esc(shop)} ${esc(phone)}</p>
        <p>เลขที่ ${esc(order.id)} · ${esc(when(order.createdAt))}</p>
        <p>ลูกค้า ${esc(order.name)} · ${esc(order.phone)}</p>
        <table><tr><th>รายการ</th><th>จำนวน</th><th>ราคา</th><th>รวม</th></tr>${rows}</table>
        <p>ยอดสินค้า ${money(order.subtotal)}</p>
        <p>ส่วนลด ${money(order.promo)}</p>
        <p>ค่าจัดส่ง ${money(order.shipping)}</p>
        <p><strong>รวมทั้งสิ้น ${money(order.total)}</strong></p>
        <p>สถานะชำระเงิน ${esc(payLabel(order))}</p></section>`;
    }
    $('printSheet').innerHTML = html;
    requestAnimationFrame(() => window.print());
  }

  function slipSrc(raw) {
    const text = String(raw || '').trim();
    if (text.startsWith('data:image/')) return text;
    if (/^https:\/\//i.test(text)) return text;
    const compact = text.replace(/\s/g, '');
    if (/^[A-Za-z0-9+/=]+$/.test(compact) && compact.length > 32) return `data:image/jpeg;base64,${compact}`;
    return '';
  }

  async function openSlip(id) {
    setStatus('กำลังเปิดสลิป…');
    const { data, error } = await sb.rpc('store_admin_get_payment_slip', { p_order_id: id });
    if (error) { setStatus(mapRpcError(error.message)); return; }
    const src = slipSrc(data);
    if (!src) { setStatus('ออเดอร์นี้ไม่มีไฟล์สลิป'); return; }
    $('slipCaption').textContent = id;
    $('slipImg').src = src;
    $('slipModal').hidden = false;
    setStatus('');
  }

  function exportProducts() {
    const rows = [['sku', 'name', 'price', 'stock', 'is_active']];
    products.slice().sort((a, b) => String(a.sku || '').localeCompare(String(b.sku || ''))).forEach((product) => {
      rows.push([product.sku || '', product.name || '', product.price, product.stock, product.status === 'active' ? 'true' : 'false']);
    });
    downloadCsv('products_stock.csv', rows);
  }

  function exportOrders() {
    const rows = [['order_code', 'created_at', 'customer_name', 'phone', 'address', 'items_summary', 'total_qty', 'tracking_no', 'status']];
    orders.forEach((order) => {
      const summary = (order.items || []).map((item) => `${item.name} x ${item.qty}`).join('; ');
      rows.push([order.id, stamp(order.createdAt), order.name, order.phone, order.address, summary, qtyOf(order), order.tracking, order.status]);
    });
    downloadCsv('orders_shipping.csv', rows);
  }

  function exportFlow() {
    const rows = [['วันที่', 'เลขที่เอกสาร', 'ชื่อลูกค้า', 'รหัสสินค้า', 'รายละเอียด', 'จำนวน', 'ราคาต่อหน่วย', 'ค่าจัดส่ง', 'ยอดรวมสุทธิ', 'สถานะชำระเงิน']];
    orders.forEach((order) => {
      const pay = payLabel(order);
      const day = thaiDay(order.createdAt);
      (order.items || []).forEach((item) => {
        const sku = productById.get(item.productId)?.sku || item.productId || '';
        rows.push([day, order.id, order.name, sku, item.name, item.qty, item.unitPrice, 0, item.lineTotal, pay]);
      });
      const qty = qtyOf(order);
      const rate = qty > 0 ? Math.round((order.shipping / qty) * 100) / 100 : order.shipping;
      rows.push([day, order.id, order.name, 'SHIP', 'ค่าจัดส่ง', qty, rate, order.shipping, order.shipping, pay]);
    });
    downloadCsv('flowaccount_sales.csv', rows);
  }

  async function dryRun() {
    if (busy) return;
    const parsed = rowsFromCsv($('csvText').value);
    const local = parsed.error ? [{ row: 0, message: parsed.error }] : clientErrors(parsed);
    if (local.length) {
      armedKey = '';
      showReport({ inserted: 0, updated: 0, errors: local }, true);
      return;
    }
    const rows = payloadRows(parsed);
    const key = JSON.stringify(rows);
    busy = true;
    $('dryRunBtn').disabled = true;
    try {
      const { data: sessionData } = await sb.auth.getSession();
      if (!sessionData.session) throw new Error('กรุณาเข้าสู่ระบบก่อน');
      const { data, error } = await sb.rpc(RPC[mode], { p_rows: rows, p_dry_run: true });
      if (error) throw new Error(mapRpcError(error.message));
      if (JSON.stringify(payloadRows(rowsFromCsv($('csvText').value))) !== key) {
        disarm();
        setStatus('ข้อมูลเปลี่ยนระหว่างตรวจ กรุณาตรวจใหม่');
        return;
      }
      armedKey = key;
      showReport(data, false);
      setStatus('ตรวจแล้ว');
    } catch (error) {
      armedKey = '';
      $('confirmBtn').disabled = true;
      $('importReport').innerHTML = `<div class="bad">${esc(error.message)}</div>`;
    } finally {
      busy = false;
      $('dryRunBtn').disabled = false;
    }
  }

  async function confirmImport() {
    if (busy || $('confirmBtn').disabled) return;
    const parsed = rowsFromCsv($('csvText').value);
    const rows = payloadRows(parsed);
    if (JSON.stringify(rows) !== armedKey) {
      disarm();
      setStatus('ข้อมูลเปลี่ยนหลังตรวจ กรุณาตรวจใหม่');
      return;
    }
    const verb = mode === 'chat' ? 'บันทึกออเดอร์และตัดสต็อก' : 'บันทึกลงฐานข้อมูล';
    if (!window.confirm(`${verb} ตามผลตรวจนี้?`)) return;
    busy = true;
    try {
      const { data, error } = await sb.rpc(RPC[mode], { p_rows: rows, p_dry_run: false });
      if (error) throw new Error(mapRpcError(error.message));
      if (data?.errors?.length) {
        armedKey = '';
        showReport(data, false);
        setStatus('ยังไม่บันทึก เพราะมีแถวผิดพลาด');
        return;
      }
      $('csvText').value = '';
      disarm();
      showReport(data, false);
      setStatus('บันทึกแล้ว');
      await loadAll();
    } catch (error) {
      setStatus(error.message);
    } finally {
      busy = false;
    }
  }

  async function copyPrompt() {
    const text = `${PROMPTS[mode]}\n\nข้อมูล:\n${$('csvText').value}`;
    try {
      await navigator.clipboard.writeText(text);
      setStatus('คัดลอกพรอมต์แล้ว นำไปวางใน AI ภายนอกได้');
    } catch (_) {
      window.prompt('คัดลอกข้อความนี้', text);
    }
  }

  function setMode(next) {
    mode = next;
    document.querySelectorAll('.tab').forEach((button) => {
      button.classList.toggle('on', button.getAttribute('data-mode') === next);
    });
    $('modeHelp').textContent = HELP[next];
    disarm();
    $('importReport').textContent = '';
  }

  function bind() {
    STATUSES.forEach((item) => {
      const option = document.createElement('option');
      option.value = String(item.i);
      option.textContent = item.label;
      $('statusFilter').appendChild(option);
    });
    $('loginForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!sb) { $('loginError').textContent = 'ยังเชื่อมต่อ Supabase ไม่ได้'; return; }
      $('loginBtn').disabled = true;
      $('loginError').textContent = '';
      const { error } = await sb.auth.signInWithPassword({
        email: $('email').value.trim().toLowerCase(),
        password: $('password').value,
      });
      $('loginBtn').disabled = false;
      if (error) { $('loginError').textContent = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'; return; }
      if (!(await ensureAdmin())) { $('loginError').textContent = 'บัญชีนี้ไม่ใช่แอดมิน'; return; }
      showApp();
    });
    $('logoutBtn').addEventListener('click', async () => {
      await sb.auth.signOut();
      showLogin();
    });
    document.querySelectorAll('[data-nav]').forEach((link) => {
      link.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        history.pushState({}, '', link.getAttribute('href'));
        route();
      });
    });
    window.addEventListener('popstate', route);
    $('filterForm').addEventListener('submit', (event) => { event.preventDefault(); renderOrders(); });
    $('reloadBtn').addEventListener('click', loadAll);
    $('orderBody').addEventListener('click', (event) => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      const id = button.getAttribute('data-id');
      const act = button.getAttribute('data-act');
      if (act === 'save') saveOrder(id);
      else if (act === 'edit') openEdit(id);
      else if (act === 'delete') deleteOrder(id);
      else if (act === 'slip') openSlip(id);
      else if (act === 'label' || act === 'receipt') printOrder(id, act);
    });
    STATUSES.forEach((item) => {
      const option = document.createElement('option');
      option.value = String(item.i);
      option.textContent = item.label;
      $('editStatus').appendChild(option);
    });
    $('editForm').addEventListener('submit', saveEdit);
    $('editClose').addEventListener('click', () => { $('editModal').hidden = true; });
    $('slipClose').addEventListener('click', () => {
      $('slipModal').hidden = true;
      $('slipImg').removeAttribute('src');
    });
    $('exportProducts').addEventListener('click', exportProducts);
    $('exportOrders').addEventListener('click', exportOrders);
    $('exportFlow').addEventListener('click', exportFlow);
    document.querySelectorAll('.tab').forEach((button) => {
      button.addEventListener('click', () => setMode(button.getAttribute('data-mode')));
    });
    $('csvText').addEventListener('input', disarm);
    $('pickCsv').addEventListener('click', () => $('csvFile').click());
    $('csvFile').addEventListener('change', () => {
      const file = $('csvFile').files && $('csvFile').files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        $('csvText').value = String(reader.result || '').replace(/^\uFEFF/, '');
        disarm();
      };
      reader.readAsText(file, 'UTF-8');
    });
    $('dryRunBtn').addEventListener('click', dryRun);
    $('confirmBtn').addEventListener('click', confirmImport);
    $('copyPromptBtn').addEventListener('click', copyPrompt);
    setMode('products');
  }

  async function boot() {
    bind();
    await loadConfig();
    sb = makeClient();
    if (!sb) {
      showLogin('ยังเชื่อมต่อ Supabase ไม่ได้');
      return;
    }
    const { data } = await sb.auth.getSession();
    if (data.session && await ensureAdmin()) showApp();
    else showLogin();
  }

  boot();
}());
