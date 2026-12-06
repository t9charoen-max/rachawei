/**
 * ราชาหวายสุรินทร์ — แอปหลัก (ตะกร้า, ชำระเงิน, แอดมิน, หน้าเพจ)
 * ต้องโหลดหลัง js/config.js
 */
/* SHOP_CONFIG → js/config.js */

    // ========== THEME (default = Light Design) ==========
    // Store design is Light. Do not follow OS prefers-color-scheme.
    // One-time migration clears older auto-dark (from OS) so Production matches Preview.
    const THEME_LS_KEY = 'rachawei_theme';
    const THEME_LIGHT_DESIGN_FLAG = 'rachawei_light_design_v1';

    (function initThemeEarly() {
      let theme = 'light';
      try {
        if (!localStorage.getItem(THEME_LIGHT_DESIGN_FLAG)) {
          localStorage.setItem(THEME_LIGHT_DESIGN_FLAG, '1');
          localStorage.removeItem(THEME_LS_KEY);
        }
        const saved = localStorage.getItem(THEME_LS_KEY);
        if (saved === 'dark' || saved === 'light') theme = saved;
      } catch (e) { /* sandbox */ }
      document.documentElement.setAttribute('data-theme', theme);
    })();

    function getTheme() {
      return document.documentElement.getAttribute('data-theme') || 'light';
    }

    function setTheme(theme) {
      const next = theme === 'dark' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem(THEME_LS_KEY, next);
      } catch (e) { /* ignore sandbox */ }
      // Also persist via IndexedDB when ready
      try {
        if (typeof idbSet === 'function' && typeof dbReady !== 'undefined' && dbReady) {
          idbSet('theme', next);
        }
      } catch (e) {}
      const btn = document.getElementById('themeBtn');
      if (btn) {
        btn.textContent = next === 'dark' ? '☀️' : '🌙';
        btn.title = next === 'dark' ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด';
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = next === 'dark' ? '#1a1612' : '#5c4033';
      const scheme = document.querySelector('meta[name="color-scheme"]');
      if (scheme) scheme.content = next === 'dark' ? 'dark' : 'light';
    }

    function toggleTheme() {
      setTheme(getTheme() === 'dark' ? 'light' : 'dark');
      if (typeof showToast === 'function') {
        showToast(getTheme() === 'dark' ? 'โหมดมืด 🌙' : 'โหมดสว่าง ☀️');
      }
    }

    // ========== DATA ==========
    // รายการสินค้าเริ่มต้น (แก้แล้ว deploy = ทุกคนเห็นถาวร)
    /* DEFAULT_PRODUCTS → js/config.js */

    // ========== PERSISTENT STORAGE (IndexedDB — รูปและข้อมูลถาวร) ==========
    let products = DEFAULT_PRODUCTS.map(p => ({ ...p }));
    let shopVideos = (typeof DEFAULT_SHOP_VIDEOS !== 'undefined' ? DEFAULT_SHOP_VIDEOS : []).map((v) => ({ ...v }));
    let cart = [];
    let orders = [];
    let orderSeq = 1;
    let db = null;
    let dbReady = false;

    const DB_NAME = 'rachawei_surin_db';
    const DB_VER = 1;
    const STORE = 'app';
    const CART_LS_KEY = 'rachawei_cart';
    function hashAdminPin(pin) {
      let h = 5381;
      const s = String(pin || '');
      for (let i = 0; i < s.length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i);
      return String(h >>> 0);
    }

    function getAdminPinHash() {
      return SHOP_CONFIG.adminPinHash || null;
    }

    function hasAdminPinConfigured() {
      return Boolean(getAdminPinHash());
    }

    function verifyAdminPin(pin) {
      const hash = getAdminPinHash();
      if (!hash) return false;
      return hashAdminPin(pin) === hash;
    }

    function migratePaymentFields() {
      if (SHOP_CONFIG.promptPayNo) return;
      const legacy = String(SHOP_CONFIG.bankAccountNo || '').trim();
      const digits = legacy.replace(/\D/g, '');
      const looksLikePhone = digits.length >= 9 && digits.length <= 10;
      if (legacy && looksLikePhone) {
        SHOP_CONFIG.promptPayNo = legacy;
        SHOP_CONFIG.bankAccountNo = '';
      } else {
        SHOP_CONFIG.promptPayNo = SHOP_CONFIG.phoneDisplay || '';
      }
    }

    function openDB() {
      return new Promise((resolve, reject) => {
        try {
          if (!window.indexedDB) {
            reject(new Error('no indexedDB'));
            return;
          }
          const req = indexedDB.open(DB_NAME, DB_VER);
          req.onupgradeneeded = (e) => {
            const database = e.target.result;
            if (!database.objectStoreNames.contains(STORE)) {
              database.createObjectStore(STORE);
            }
          };
          req.onsuccess = (e) => resolve(e.target.result);
          req.onerror = () => reject(req.error || new Error('idb open failed'));
        } catch (err) {
          reject(err);
        }
      });
    }

    function idbGet(key) {
      return new Promise((resolve, reject) => {
        if (!db) { resolve(null); return; }
        try {
          const tx = db.transaction(STORE, 'readonly');
          const req = tx.objectStore(STORE).get(key);
          req.onsuccess = () => resolve(req.result !== undefined ? req.result : null);
          req.onerror = () => reject(req.error);
        } catch (e) {
          reject(e);
        }
      });
    }

    function idbSet(key, value) {
      return new Promise((resolve, reject) => {
        if (!db) { resolve(false); return; }
        try {
          const tx = db.transaction(STORE, 'readwrite');
          const req = tx.objectStore(STORE).put(value, key);
          req.onsuccess = () => resolve(true);
          req.onerror = () => reject(req.error);
        } catch (e) {
          reject(e);
        }
      });
    }

    const PRODUCT_OVERLAY_KEYS = [
      'price', 'stock', 'size', 'widthCm', 'lengthCm', 'heightCm',
      'badge', 'desc', 'detail', 'emoji',
    ];

    function formatProductDims(p) {
      if (!p || typeof p !== 'object') return '';
      const w = Number(p.widthCm);
      const l = Number(p.lengthCm);
      const h = Number(p.heightCm);
      const parts = [];
      if (Number.isFinite(w) && w > 0) parts.push(`กว้าง ${w}`);
      if (Number.isFinite(l) && l > 0) parts.push(`ยาว ${l}`);
      if (Number.isFinite(h) && h > 0) parts.push(`สูง ${h}`);
      if (!parts.length) return '';
      return `${parts.join(' × ')} ซม.`;
    }

    function getShippingRatePerItem() {
      const fee = Number(SHOP_CONFIG.shippingFee);
      // Use only the configured / DB value. Never invent or coerce to 100.
      // Invalid / missing → 0 (Admin must set the real rate).
      return Number.isFinite(fee) && fee >= 0 ? fee : 0;
    }

    /** COD surcharge from Admin only — never invent a fee */
    function getCodFeeAmount() {
      const fromConfig = Number(SHOP_CONFIG.codFee);
      if (Number.isFinite(fromConfig) && fromConfig > 0) return fromConfig;
      const fromContent = Number(SHOP_CONFIG.content?.fulfillment?.codFee);
      if (Number.isFinite(fromContent) && fromContent > 0) return fromContent;
      return 0;
    }

    function getAppliedCodFee(method) {
      const m = method !== undefined
        ? method
        : (typeof selectedMethod !== 'undefined' ? selectedMethod : '');
      if (m !== 'cod') return 0;
      return getCodFeeAmount();
    }

    const PACK_MARKER_RE = /\[\[PACK\s+([^\]]*)\]\]/i;

    function parsePackMeta(raw) {
      const text = String(raw || '');
      const m = text.match(PACK_MARKER_RE);
      if (!m) return { type: '', items: 0, comparePrice: 0, clean: text };
      const attrs = m[1];
      const type = (attrs.match(/type="([^"]*)"/i) || attrs.match(/type=(\S+)/i) || [])[1] || '';
      const items = Number((attrs.match(/items="([^"]*)"/i) || attrs.match(/items=(\d+)/i) || [])[1]) || 0;
      const comparePrice = Number((attrs.match(/compare="([^"]*)"/i) || attrs.match(/compare=(\d+)/i) || [])[1]) || 0;
      const clean = text.replace(PACK_MARKER_RE, '').trim();
      return {
        type: ['pair', 'set', 'gift'].includes(type) ? type : '',
        items: items > 0 ? items : 0,
        comparePrice: comparePrice > 0 ? comparePrice : 0,
        clean,
      };
    }

    function composeDetailWithPack(detail, pack) {
      const base = String(detail || '').replace(PACK_MARKER_RE, '').trim();
      if (!pack || !pack.type) return base;
      const items = Number(pack.items) > 0 ? Number(pack.items) : (pack.type === 'pair' ? 2 : 0);
      const compare = Number(pack.comparePrice) > 0 ? Number(pack.comparePrice) : 0;
      const marker = `[[PACK type="${pack.type}" items="${items || 0}" compare="${compare || 0}"]]`;
      return base ? `${base}\n\n${marker}` : marker;
    }

    function getProductPack(p) {
      if (!p) return { type: '', items: 0, comparePrice: 0 };
      if (p.packType) {
        return {
          type: p.packType,
          items: Number(p.packItems) || (p.packType === 'pair' ? 2 : 0),
          comparePrice: Number(p.comparePrice) || 0,
        };
      }
      const parsed = parsePackMeta(p.detail || p.desc || '');
      return { type: parsed.type, items: parsed.items, comparePrice: parsed.comparePrice };
    }

    function truncateCardDesc(text, max = 110) {
      const s = String(text || '').replace(PACK_MARKER_RE, '').replace(/\s+/g, ' ').trim();
      if (s.length <= max) return s;
      const cut = s.slice(0, max);
      const sp = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('ๆ'), cut.lastIndexOf('ะ'));
      // Prefer breaking at whitespace; avoid chopping mid-token when possible
      const soft = sp > Math.floor(max * 0.45) ? cut.slice(0, sp) : cut;
      return `${soft.trim()}…`;
    }

    function isConfiguredLineUrl(url) {
      const u = String(url || '').trim();
      return /^https?:\/\/(line\.me|liff\.line\.me)\//i.test(u);
    }

    function buildLineOrderText(product, qty = 1) {
      const q = Math.max(1, Number(qty) || 1);
      const pack = getProductPack(product);
      const packNote = pack.type
        ? `\nประเภท: ${pack.type === 'pair' ? 'ขายเป็นคู่' : pack.type === 'gift' ? 'ชุดของขวัญ' : 'ชุดสินค้า'}${pack.items ? ` (${pack.items} ชิ้นในชุด)` : ''}`
        : '';
      return [
        '🛒 สั่งซื้อทาง LINE — ราชาหวายสุรินทร์',
        '─────────────────',
        `สินค้า: ${product.name}`,
        `ราคา: ${formatPrice(product.price)} / ชิ้น`,
        `จำนวน: ${q}`,
        `รวมสินค้า: ${formatPrice(product.price * q)}`,
        packNote,
        `ลิงก์สินค้า: ${productShareUrl(product.id)}`,
        '',
        'กรุณายืนยันสต็อก ที่อยู่จัดส่ง และวิธีชำระกับร้านค่ะ',
      ].filter((line) => line !== '').join('\n');
    }

    function buildLineOrderUrl(product, qty = 1) {
      const base = String(SHOP_CONFIG.lineUrl || '').trim();
      if (!isConfiguredLineUrl(base)) return '';
      const text = buildLineOrderText(product, qty);
      const enc = encodeURIComponent(text);
      const oa =
        base.match(/line\.me\/(?:R\/)?ti\/p\/(@[\w.-]+)/i) ||
        base.match(/line\.me\/R\/oaMessage\/(@[\w.-]+)/i);
      if (oa) return `https://line.me/R/oaMessage/${encodeURIComponent(oa[1])}/?text=${enc}`;
      const sep = base.includes('?') ? '&' : '?';
      return `${base}${sep}text=${enc}`;
    }

    function updateCartShippingNote() {
      const el = document.getElementById('cartShippingNote');
      if (!el) return;
      const rate = getShippingRatePerItem();
      const cod = getCodFeeAmount();
      let note = `* ค่าจัดส่งแยกจากราคาสินค้า — ${rate.toLocaleString('th-TH')} บาท/ชิ้น × จำนวนในตะกร้า`;
      if (cod > 0) {
        note += ` · หากเลือกชำระปลายทาง (COD) มีค่าธรรมเนียมปลายทาง ${cod.toLocaleString('th-TH')} บาท (แยกจากค่าจัดส่ง)`;
      }
      el.textContent = note;
    }

    function mapStoreCatFromCategory(category, storeCat) {
      if (storeCat) return storeCat;
      if (category === 'เก้าอี้') return 'chair';
      return 'basket';
    }

    function catalogItemToStoreProduct(item) {
      const id = Number(item.id);
      if (!Number.isFinite(id)) return null;
      const images = (item.images || []).map((file) =>
        String(file).startsWith('/') ? file : `/products/${file}`,
      );
      const badge = item.badge || (item.special ? 'พิเศษ' : null);
      return {
        id,
        name: item.name,
        cat: mapStoreCatFromCategory(item.category, item.storeCat),
        category: item.category,
        detail: item.detail || item.description || item.desc || '',
        desc: truncateCardDesc(item.description || item.desc || item.detail || '', 110),
        price: Number(item.price) || 0,
        stock: item.stock != null ? Number(item.stock) : null,
        size: item.size || '',
        widthCm: item.widthCm != null ? Number(item.widthCm) : null,
        lengthCm: item.lengthCm != null ? Number(item.lengthCm) : null,
        heightCm: item.heightCm != null ? Number(item.heightCm) : null,
        emoji: item.emoji || (item.category === 'เก้าอี้' ? '🪑' : '🧺'),
        badge,
        featured: Boolean(item.featured) || Boolean(item.special),
        sortOrder: item.sortOrder != null
          ? Number(item.sortOrder)
          : (item.sort_order != null ? Number(item.sort_order) : id),
        images,
        image: images[0] || '',
        ...(() => {
          const pack = parsePackMeta(item.detail || item.description || item.desc || '');
          return pack.type
            ? { packType: pack.type, packItems: pack.items, comparePrice: pack.comparePrice }
            : {};
        })(),
      };
    }

    function isSupabaseReady() {
      return typeof RachaweiStoreApi !== 'undefined' && RachaweiStoreApi.isConfigured();
    }

    function rememberStorefrontProducts() {
      if (!isSupabaseReady() || typeof RachaweiStoreApi.rememberPublicCache !== 'function') return;
      try {
        RachaweiStoreApi.rememberPublicCache('products', products);
      } catch (e) {
        console.warn('[rachawei] product cache write failed', e);
      }
    }

    function rememberStorefrontVideos() {
      if (!isSupabaseReady() || typeof RachaweiStoreApi.rememberPublicCache !== 'function') return;
      try {
        const active = (shopVideos || []).filter((v) => v && v.isActive !== false);
        RachaweiStoreApi.rememberPublicCache('videos', active);
      } catch (e) {
        console.warn('[rachawei] video cache write failed', e);
      }
    }

    function rememberStorefrontShop() {
      if (!isSupabaseReady() || typeof RachaweiStoreApi.rememberShopSettings !== 'function') return;
      try {
        RachaweiStoreApi.rememberShopSettings(SHOP_CONFIG);
      } catch (e) {
        console.warn('[rachawei] shop cache write failed', e);
      }
    }

    async function fetchLiveCatalogProducts(options) {
      // 1) localStorage cache (inside fetchActiveProducts) then Supabase if stale/forced
      if (isSupabaseReady()) {
        try {
          const remote = await RachaweiStoreApi.fetchActiveProducts(options);
          if (Array.isArray(remote) && remote.length) {
            return remote.sort((a, b) => a.id - b.id);
          }
        } catch (e) {
          console.warn('โหลดสินค้าจาก Supabase ไม่สำเร็จ — ใช้ไฟล์แคตตาล็อก', e);
        }
      }

      // 2) Fallback: static catalog, then caller uses DEFAULT_PRODUCTS
      const ver = typeof CATALOG_SYNC_VERSION !== 'undefined' ? CATALOG_SYNC_VERSION : 'rachawei-catalog-v2';
      try {
        const res = await fetch(`/catalog/products.json?v=${ver}`, { cache: 'no-cache' });
        if (!res.ok) return null;
        const data = await res.json();
        if (!Array.isArray(data) || !data.length) return null;
        return data
          .map(catalogItemToStoreProduct)
          .filter(Boolean)
          .sort((a, b) => a.id - b.id);
      } catch (e) {
        return null;
      }
    }

    function applyPublicShopSettings(row) {
      if (!row || typeof row !== 'object') return;
      const mapped = {
        shopName: row.shop_name,
        shopSub: row.shop_sub,
        phoneDisplay: row.phone_display,
        phoneTel: row.phone_tel,
        lineUrl: row.line_url,
        facebookUrl: row.facebook_url,
        mapUrl: row.map_url,
        addressHtml: row.address_html,
        promoMin: row.promo_min,
        promoDiscount: row.promo_discount,
        shippingFee: row.shipping_fee,
        freeShippingMin: row.free_shipping_min,
        bankName: row.bank_name,
        bankAccountName: row.bank_account_name,
        promptPayNo: row.promptpay_no,
        bankAccountNo: row.bank_account_no,
        bankNote: row.bank_note,
        heroImages: row.hero_images,
        storefrontPhotos: row.storefront_photos,
        content: row.content,
      };
      Object.keys(mapped).forEach((key) => {
        if (mapped[key] != null && mapped[key] !== '') SHOP_CONFIG[key] = mapped[key];
      });
      if (typeof mergeStoreContent === 'function' && SHOP_CONFIG.content) {
        SHOP_CONFIG.content = mergeStoreContent(SHOP_CONFIG.content);
      }
      // Fulfillment copy lives in content.jsonb (no schema change)
      const ful = SHOP_CONFIG.content?.fulfillment;
      if (ful && typeof ful === 'object') {
        if (ful.eta != null) SHOP_CONFIG.shippingEta = String(ful.eta || '');
        if (ful.carrier != null) SHOP_CONFIG.shippingCarrier = String(ful.carrier || '');
        if (ful.freeNote != null) SHOP_CONFIG.freeShippingNote = String(ful.freeNote || '');
        if (ful.codFee != null && ful.codFee !== '') {
          const n = Number(ful.codFee);
          SHOP_CONFIG.codFee = Number.isFinite(n) && n > 0 ? n : 0;
        }
      }
      migratePaymentFields();
      // If hero DOM already exists (mid-session refresh), paint immediately.
      // Cold boot still relies on initApp's post-loadPersisted applyShopConfig().
      if (typeof applyShopConfig === 'function' && document.getElementById('heroStage')) {
        applyShopConfig();
      }
    }

    function mergeCatalogWithSaved(catalogList, savedList) {
      const savedById = new Map((savedList || []).map((p) => [Number(p.id), p]));
      return catalogList.map((base) => {
        const saved = savedById.get(Number(base.id));
        if (!saved) return { ...base };
        const overlay = {};
        PRODUCT_OVERLAY_KEYS.forEach((key) => {
          if (saved[key] != null && saved[key] !== '') overlay[key] = saved[key];
        });
        return { ...base, ...overlay };
      });
    }

    function sanitizeCartForProducts() {
      const ids = new Set(products.map((p) => p.id));
      cart = cart.filter((item) => ids.has(Number(item.id)));
    }

    function normalizeCart(raw) {
      if (!Array.isArray(raw)) return [];
      return raw
        .map((item) => ({
          id: Number(item.id),
          qty: Math.max(1, Math.floor(Number(item.qty) || 1)),
        }))
        .filter((item) => Number.isFinite(item.id) && item.qty > 0);
    }

    function loadCartFromLocalStorage() {
      try {
        const raw = localStorage.getItem(CART_LS_KEY);
        if (!raw) return null;
        return normalizeCart(JSON.parse(raw));
      } catch (e) {
        return null;
      }
    }

    function saveCartToLocalStorage() {
      try {
        localStorage.setItem(CART_LS_KEY, JSON.stringify(cart));
      } catch (e) { /* quota / sandbox */ }
    }

    async function loadPersisted() {
      try {
        db = await openDB();
        dbReady = true;
        const savedProducts = await idbGet('products');
        const savedCart = await idbGet('cart');
        const savedOrders = await idbGet('orders');
        const savedSeq = await idbGet('orderSeq');
        const savedShop = await idbGet('shopSettings');
        const savedVideos = await idbGet('shopVideos');
        const savedCatalogVer = await idbGet('catalogSyncVersion');
        const savedVideoVer = await idbGet('videoSyncVersion');

        const catalogBase = await fetchLiveCatalogProducts();
        const usedSupabaseCatalog = isSupabaseReady() && Array.isArray(catalogBase) && catalogBase.length > 0;
        const baseProducts = (catalogBase && catalogBase.length)
          ? catalogBase
          : DEFAULT_PRODUCTS.map(p => ({ ...p }));
        const needsCatalogResync = savedCatalogVer !== CATALOG_SYNC_VERSION;
        const videoSyncVersion = (typeof VIDEO_SYNC_VERSION !== 'undefined')
          ? VIDEO_SYNC_VERSION
          : 'rachawei-videos-v1';
        const needsVideoResync = savedVideoVer !== videoSyncVersion;

        // เมื่อมี Supabase เป็นแหล่งจริง — ห้ามให้ IndexedDB overlay ทับข้อมูลคลาวด์
        if (usedSupabaseCatalog) {
          products = baseProducts.map(p => ({ ...p }));
          await idbSet('products', products);
          await idbSet('catalogSyncVersion', CATALOG_SYNC_VERSION);
        } else if (needsCatalogResync || !Array.isArray(savedProducts) || !savedProducts.length) {
          products = baseProducts.map(p => ({ ...p }));
        } else {
          products = mergeCatalogWithSaved(baseProducts, savedProducts);
        }

        // Paint the grid before later IndexedDB/Supabase awaits so the first
        // purchasable products are on screen, and so a fast poll cannot observe
        // products without cards.
        if (document.getElementById('productGrid')) renderProducts();

        if (!usedSupabaseCatalog && needsCatalogResync) {
          sanitizeCartForProducts();
          await idbSet('catalogSyncVersion', CATALOG_SYNC_VERSION);
          await idbSet('products', products);
        }
        if (needsVideoResync) {
          shopVideos = (typeof DEFAULT_SHOP_VIDEOS !== 'undefined' ? DEFAULT_SHOP_VIDEOS : []).map((v) => ({ ...v }));
          await idbSet('shopVideos', shopVideos);
          await idbSet('videoSyncVersion', videoSyncVersion);
        } else if (Array.isArray(savedVideos)) {
          shopVideos = savedVideos;
        }
        if (Array.isArray(savedCart)) {
          cart = normalizeCart(savedCart);
        } else {
          const lsCart = loadCartFromLocalStorage();
          if (lsCart) cart = lsCart;
        }
        sanitizeCartForProducts();
        saveCartToLocalStorage();
        if (Array.isArray(savedOrders)) orders = savedOrders;
        if (typeof savedSeq === 'number' && savedSeq > 0) orderSeq = savedSeq;
        // Theme source of truth = localStorage (Light by default).
        // Do not re-apply stale IndexedDB dark from older OS auto-detect.
        try {
          const lsTheme = localStorage.getItem(THEME_LS_KEY);
          if (lsTheme === 'dark' || lsTheme === 'light') {
            setTheme(lsTheme);
          } else {
            setTheme('light');
            await idbSet('theme', 'light');
          }
        } catch (e) {
          setTheme('light');
        }
        if (savedShop && typeof savedShop === 'object') {
          Object.assign(SHOP_CONFIG, savedShop);
          if (savedShop.adminPin && !savedShop.adminPinHash) {
            SHOP_CONFIG.adminPinHash = hashAdminPin(String(savedShop.adminPin));
            delete SHOP_CONFIG.adminPin;
          }
          migratePaymentFields();
          // Migrate older subtitle variants to the single-line brand line
          const legacySubs = [
            'งานหัตถกรรมหวาย · บ้านบุทม',
            'งานหัตถกรรมหวายบ้านบุทม',
            'งานหัตถกรรม หวาย • บ้านบุทม'
          ];
          if (!SHOP_CONFIG.shopSub || legacySubs.includes(SHOP_CONFIG.shopSub)) {
            SHOP_CONFIG.shopSub = 'งานหัตถกรรมจักสานหวายบ้านบุทม';
          }
          if (typeof mergeStoreContent === 'function') {
            SHOP_CONFIG.content = mergeStoreContent(SHOP_CONFIG.content);
          }
        }

        // Override with public shop settings from Supabase when configured
        if (isSupabaseReady()) {
          try {
            const remoteShop = await RachaweiStoreApi.fetchPublicShopSettings();
            if (remoteShop) applyPublicShopSettings(remoteShop);
          } catch (e) {
            console.warn('โหลดตั้งค่าร้านจาก Supabase ไม่สำเร็จ', e);
          }
        }
        return true;
      } catch (e) {
        db = null;
        dbReady = false;
        const lsCart = loadCartFromLocalStorage();
        if (lsCart) {
          cart = lsCart;
          sanitizeCartForProducts();
        }
        console.warn('IndexedDB ไม่พร้อม — ใช้ localStorage สำหรับตะกร้า', e);
        return false;
      }
    }

    async function persistAll() {
      if (!dbReady || !db) return;
      try {
        await idbSet('products', products);
        await idbSet('shopVideos', shopVideos);
        await idbSet('cart', cart);
        await idbSet('orders', orders);
        await idbSet('orderSeq', orderSeq);
      } catch (e) {
        console.warn('บันทึกไม่สำเร็จ', e);
      }
    }

    function saveCart() {
      saveCartToLocalStorage();
      if (dbReady && db) {
        idbSet('cart', cart).catch((e) => console.warn('บันทึกตะกร้า IndexedDB ไม่สำเร็จ', e));
      }
    }

    async function syncProductsToSupabase(productIds) {
      if (!isSupabaseReady()) {
        return { ok: false, skipped: true, reason: 'supabase_not_configured', failed: 0 };
      }
      if (!adminLoggedIn) {
        return { ok: false, skipped: true, reason: 'not_logged_in', failed: 0 };
      }
      const okAdmin = await RachaweiStoreApi.isAdminUser();
      if (!okAdmin) {
        return { ok: false, skipped: true, reason: 'not_admin', failed: 0 };
      }
      const targets = Array.isArray(productIds) && productIds.length
        ? products.filter((p) => productIds.map(Number).includes(Number(p.id)))
        : products;
      let failed = 0;
      const errors = [];
      for (const p of targets) {
        const result = await RachaweiStoreApi.upsertProduct(p);
        if (!result.ok) {
          failed += 1;
          errors.push(`${p.id}: ${result.error || 'upsert_failed'}`);
          console.warn('sync product failed', p.id, result.error);
        }
      }
      return {
        ok: failed === 0,
        failed,
        synced: targets.length - failed,
        errors,
        reason: failed ? 'upsert_failed' : null,
      };
    }

    async function saveProducts(options = {}) {
      // ซิงก์ขึ้นคลาวด์เฉพาะเมื่อ admin บันทึกโดยตั้งใจ — persist IndexedDB หลัง ack เท่านั้น
      if (options.syncRemote) {
        const remote = await syncProductsToSupabase(options.productIds);
        if (remote && remote.ok && !remote.skipped) {
          await persistAll();
        }
        return remote;
      }
      await persistAll();
      return { ok: true, localOnly: true };
    }

    /** Persistent cloud/local truth banner — never imply IndexedDB == Supabase */
    function adminCloudStatusBannerHtml() {
      const configured = isSupabaseReady();
      if (!configured) {
        return `<div class="admin-sync-banner admin-sync-banner--error" role="alert">
          <strong>ยังไม่เชื่อมต่อ Supabase</strong><br>
          การบันทึกตอนนี้เก็บเฉพาะในเบราว์เซอร์เครื่องนี้ (IndexedDB) — <em>ไม่ใช่ฐานข้อมูลคลาวด์</em>
          และลูกค้าบนเครื่องอื่นจะไม่เห็นการเปลี่ยนแปลง<br>
          ตรวจ <code>VITE_SUPABASE_URL</code> / <code>VITE_SUPABASE_ANON_KEY</code> บน Vercel แล้ว Redeploy
        </div>`;
      }
      if (!adminLoggedIn) {
        return `<div class="admin-sync-banner admin-sync-banner--error" role="alert">
          <strong>ยังไม่ได้เข้าสู่ระบบแอดมิน</strong><br>
          Supabase พร้อมแล้ว แต่ยังไม่ได้ login — การแก้ไขจะไม่ถูกบันทึกขึ้นฐานข้อมูลจนกว่าจะเข้าสู่ระบบด้วยบัญชีใน store_admins
        </div>`;
      }
      return `<div class="admin-sync-banner admin-sync-banner--ok">
        เชื่อมต่อ Supabase แล้ว · การบันทึกจากแอดมินจะซิงก์ขึ้นคลาวด์ (RLS + store_is_admin)
      </div>`;
    }

    /** Admin cloud writes: success only after Supabase ack — never treat IndexedDB as success */
    function requireAdminCloudReady(entityLabel) {
      if (!isSupabaseReady()) {
        return {
          ok: false,
          reason: 'supabase_not_configured',
          message: `บันทึก${entityLabel}ไม่สำเร็จ — ยังไม่เชื่อมต่อ Supabase ข้อมูลยังไม่เข้าฐานข้อมูล`,
        };
      }
      if (!adminLoggedIn) {
        return {
          ok: false,
          reason: 'not_logged_in',
          message: `บันทึก${entityLabel}ไม่สำเร็จ — กรุณาเข้าสู่ระบบแอดมิน (store_admins) ก่อน ข้อมูลยังไม่เข้าฐานข้อมูล`,
        };
      }
      return { ok: true };
    }

    function describeCloudSaveResult(remote, entityLabel) {
      const gate = requireAdminCloudReady(entityLabel);
      if (!gate.ok) {
        return { ok: false, localOnly: true, message: gate.message, reason: gate.reason };
      }
      if (!remote || remote.skipped) {
        const why = remote?.reason === 'not_admin'
          ? 'บัญชีนี้ไม่มีสิทธิ์ store_admins'
          : (remote?.reason || 'ข้ามการซิงก์คลาวด์');
        return {
          ok: false,
          localOnly: true,
          message: `บันทึก${entityLabel}ไม่สำเร็จ — Supabase ไม่รับข้อมูล (${why})`,
          reason: remote?.reason || 'skipped',
        };
      }
      if (remote.ok === false) {
        const detail = remote.error || remote.errors?.[0] || remote.reason || 'unknown';
        return {
          ok: false,
          localOnly: true,
          message: `บันทึก${entityLabel}ไม่สำเร็จ — ข้อผิดพลาดจาก Supabase: ${detail}`,
          reason: remote.reason || 'remote_error',
        };
      }
      return {
        ok: true,
        localOnly: false,
        message: `บันทึก${entityLabel}ขึ้น Supabase สำเร็จ ✓`,
      };
    }

    async function saveShopVideos(options = {}) {
      if (options.syncRemote === false) {
        await persistAll();
        return { ok: true, local: true, skipped: true, reason: 'sync_disabled' };
      }
      if (!isSupabaseReady()) {
        return { ok: false, local: true, skipped: true, reason: 'supabase_not_configured' };
      }
      if (!adminLoggedIn || typeof RachaweiStoreApi?.upsertVideo !== 'function') {
        return { ok: false, local: true, skipped: true, reason: adminLoggedIn ? 'api_missing' : 'not_logged_in' };
      }
      const ids = options.videoIds
        ? options.videoIds.map(String)
        : shopVideos.map((v) => String(v.id));
      let failed = 0;
      for (const id of ids) {
        const video = shopVideos.find((v) => String(v.id) === String(id));
        if (!video) continue;
        const remote = await RachaweiStoreApi.upsertVideo(video);
        if (!remote.ok) {
          failed += 1;
          console.warn('sync video failed', id, remote.error);
        } else if (remote.id != null && String(remote.id) !== String(video.id)) {
          video.id = remote.id;
          nextVideoId = Math.max(nextVideoId, Number(remote.id) + 1 || nextVideoId);
        }
      }
      if (failed) return { ok: false, error: 'video_sync_partial', reason: 'upsert_failed' };
      await persistAll();
      return { ok: true };
    }

    function saveOrders() {
      return persistAll();
    }

    function formatPrice(n) {
      const amount = Number(n);
      const value = Number.isFinite(amount) ? amount : 0;
      // Use "บาท" — the ฿ glyph often falls back to plain "B" and looks like a SKU (B350).
      return `${Math.round(value).toLocaleString('th-TH')} บาท`;
    }

    function getProductStock(p) {
      const n = Number(p?.stock);
      return Number.isFinite(n) ? n : null;
    }

    function getStockLabel(p) {
      const stock = getProductStock(p);
      if (stock === null) return { text: 'พร้อมส่ง', className: 'in-stock' };
      if (stock <= 0) return { text: 'หมดชั่วคราว', className: 'out-of-stock' };
      return { text: `คงเหลือ ${stock} ชิ้น`, className: 'in-stock' };
    }

    function isProductAvailable(p) {
      const stock = getProductStock(p);
      return stock === null || stock > 0;
    }

    function getCartCount() {
      return cart.reduce((sum, item) => sum + item.qty, 0);
    }

    function getCartSubtotal() {
      return cart.reduce((sum, item) => {
        const p = products.find(x => x.id === item.id);
        return sum + (p ? p.price * item.qty : 0);
      }, 0);
    }

    function getPromoDiscount() {
      // The 1,500-baht / 100-baht offer is no longer taken off the cart,
      // checkout, LINE summary, or the order sent to the shop.
      // Stored promo_min / promo_discount settings are left unchanged.
      return 0;
    }

    const PROMO_CTA_TARGETS = [
      { href: '#products', label: 'สินค้าแนะนำ (#products)' },
      { href: '#home', label: 'หน้าแรก (#home)' },
      { href: '#contact', label: 'ติดต่อร้าน (#contact)' },
      { href: '#story', label: 'เรื่องราว (#story)' },
      { href: '#media', label: 'สื่อ/วิดีโอ (#media)' },
      { href: '#process', label: 'ขั้นตอนงาน (#process)' },
      { href: '#care', label: 'วิธีดูแล (#care)' },
    ];

    function normalizePromoHref(raw) {
      const href = String(raw || '').trim();
      if (!href) return '#products';
      if (PROMO_CTA_TARGETS.some((t) => t.href === href)) return href;
      // Allow only safe in-store hash routes (no external URLs)
      if (/^#[A-Za-z][\w-]*$/.test(href)) return href;
      return '#products';
    }

    function getPromoBarConfig() {
      const content = typeof mergeStoreContent === 'function'
        ? mergeStoreContent(SHOP_CONFIG.content || {})
        : (SHOP_CONFIG.content || {});
      const pb = content.promoBar && typeof content.promoBar === 'object' ? content.promoBar : {};
      return {
        enabled: pb.enabled !== false,
        emoji: pb.emoji != null && String(pb.emoji).trim() !== '' ? String(pb.emoji).trim() : '🎁',
        text: String(pb.text || '').trim(),
        ctaLabel: String(pb.ctaLabel || 'เลือกสินค้า').trim() || 'เลือกสินค้า',
        ctaHref: normalizePromoHref(pb.ctaHref || '#products'),
        bgColor: String(pb.bgColor || '').trim(),
        textColor: String(pb.textColor || '').trim(),
      };
    }

    function buildPromoBarText(pb) {
      const cfg = pb || getPromoBarConfig();
      if (cfg.text) return cfg.text;
      const min = Number(SHOP_CONFIG.promoMin) || 0;
      const disc = Number(SHOP_CONFIG.promoDiscount) || 0;
      if (min === 1500 && disc === 100) return '';
      if (min <= 0 || disc <= 0) return '';
      return `${cfg.emoji} สั่งครบ ${Number(min).toLocaleString('th-TH')} บาท ลดทันที ${Number(disc).toLocaleString('th-TH')} บาท`;
    }

    function isRetiredSpendPromoMessage(text) {
      const s = String(text || '').replace(/[\s,]/g, '');
      return /สั่งครบ/.test(s) && /1500/.test(s) && /ลด/.test(s) && /100/.test(s);
    }

    function navigatePromoCta(href) {
      const target = normalizePromoHref(href);
      if (target === '#products') {
        showPage('home');
        setTimeout(() => {
          document.getElementById('products')?.scrollIntoView({ behavior: 'smooth' });
        }, 50);
        return;
      }
      if (target === '#contact') {
        showPage('home');
        setTimeout(() => {
          document.getElementById('contact')?.scrollIntoView({ behavior: 'smooth' });
        }, 50);
        return;
      }
      const page = target.replace(/^#/, '');
      if (PAGE_HASHES.includes(page)) {
        showPage(page);
        return;
      }
      showPage('home');
    }
    window.getPromoBarConfig = getPromoBarConfig;
    window.buildPromoBarText = buildPromoBarText;
    window.getPromoDiscount = getPromoDiscount;

    /** ค่าจัดส่ง = อัตราต่อชิ้น × จำนวนรวมในตะกร้า (ไม่ส่งฟรีอัตโนมัติ) */
    function getShippingFee() {
      const qty = getCartCount();
      if (qty <= 0) return 0;
      return getShippingRatePerItem() * qty;
    }

    function formatShippingLabel(shipping) {
      const qty = getCartCount();
      const rate = getShippingRatePerItem();
      if (qty <= 0) return 'ค่าจัดส่ง';
      return `ค่าจัดส่ง (${rate.toLocaleString('th-TH')}×${qty} ชิ้น)`;
    }

    function getFulfillmentNoteHtml() {
      const eta = String(SHOP_CONFIG.shippingEta || '').trim();
      const carrier = String(SHOP_CONFIG.shippingCarrier || '').trim();
      const freeNote = String(SHOP_CONFIG.freeShippingNote || '').trim();
      const bits = [];
      if (eta) bits.push(`ระยะเวลาจัดส่ง: ${escapeHtml(eta)}`);
      if (carrier) bits.push(`ขนส่ง: ${escapeHtml(carrier)}`);
      if (freeNote) bits.push(`เงื่อนไขส่งฟรี: ${escapeHtml(freeNote)}`);
      if (!bits.length) return '';
      return `<div class="cart-fulfillment-note">${bits.join('<br>')}</div>`;
    }

    function getCartTotal(method) {
      return getCartSubtotal() - getPromoDiscount() + getShippingFee() + getAppliedCodFee(method);
    }

    function isValidThaiPhone(raw) {
      const digits = String(raw || '').replace(/\D/g, '');
      if (digits.length === 10 && digits.startsWith('0')) {
        return /^0[689]\d{8}$/.test(digits);
      }
      if (digits.length === 9) {
        return /^[689]\d{8}$/.test(digits);
      }
      return false;
    }

    function formatPhoneDisplay(raw) {
      const digits = String(raw || '').replace(/\D/g, '');
      if (digits.length === 10 && digits.startsWith('0')) {
        return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
      }
      return raw.trim();
    }

    function getCustomerAddress() {
      const street = document.getElementById('custStreet')?.value.trim() || '';
      const sub = document.getElementById('custSubdistrict')?.value.trim() || '';
      const district = document.getElementById('custDistrict')?.value.trim() || '';
      const province = document.getElementById('custProvince')?.value.trim() || '';
      const zip = document.getElementById('custZip')?.value.trim() || '';
      return [street, sub, district, province, zip].filter(Boolean).join('\n');
    }

    function validateCustomerAddress() {
      const street = document.getElementById('custStreet')?.value.trim() || '';
      const sub = document.getElementById('custSubdistrict')?.value.trim() || '';
      const district = document.getElementById('custDistrict')?.value.trim() || '';
      const province = document.getElementById('custProvince')?.value.trim() || '';
      const zip = document.getElementById('custZip')?.value.trim() || '';
      const zipOk = /^\d{5}$/.test(zip);
      document.getElementById('errStreet')?.classList.toggle('show', !street);
      document.getElementById('errSubdistrict')?.classList.toggle('show', !sub);
      document.getElementById('errDistrict')?.classList.toggle('show', !district);
      document.getElementById('errProvince')?.classList.toggle('show', !province);
      document.getElementById('errZip')?.classList.toggle('show', !zipOk);
      return street && sub && district && province && zipOk;
    }

    // ========== RENDER PRODUCTS ==========
    const grid = document.getElementById('productGrid');
    const filterBtns = document.querySelectorAll('.filter-btn');
    const MAX_PRODUCT_IMAGES = 10;

    function getProductImages(p) {
      if (!p) return [];
      if (Array.isArray(p.images) && p.images.length) return p.images.filter(Boolean).slice(0, MAX_PRODUCT_IMAGES);
      if (p.image) return [p.image];
      return [];
    }

    function getCoverImage(p) {
      const imgs = getProductImages(p);
      return imgs[0] || null;
    }

    function renderProductCardMedia(p) {
      const imgs = getProductImages(p);
      if (!imgs.length) {
        return { html: '', emojiShow: '' };
      }
      if (imgs.length === 1) {
        return {
          html: `<img class="product-card-img" src="${imgs[0]}" alt="${p.name}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='inline'">`,
          emojiShow: 'display:none',
        };
      }
      const slides = imgs.map((src, i) =>
        `<div class="product-card-gallery__slide"><img src="${src}" alt="${p.name}" loading="${i === 0 ? 'eager' : 'lazy'}" draggable="false"></div>`
      ).join('');
      const dots = imgs.map((_, i) =>
        `<button type="button" class="product-card-gallery__dot${i === 0 ? ' is-active' : ''}" aria-label="รูปที่ ${i + 1}" data-index="${i}"></button>`
      ).join('');
      return {
        html: `<div class="product-card-gallery" data-pid="${p.id}">
          <div class="product-card-gallery__track">${slides}</div>
          <div class="product-card-gallery__dots">${dots}</div>
        </div>`,
        emojiShow: 'display:none',
      };
    }

    function bindProductCardGalleries() {
      document.querySelectorAll('.product-card-gallery').forEach((gallery) => {
        if (gallery.dataset.bound) return;
        gallery.dataset.bound = '1';
        const track = gallery.querySelector('.product-card-gallery__track');
        const dots = gallery.querySelectorAll('.product-card-gallery__dot');
        if (!track || !dots.length) return;

        const syncDots = () => {
          const slideW = track.clientWidth || 1;
          const idx = Math.min(dots.length - 1, Math.max(0, Math.round(track.scrollLeft / slideW)));
          dots.forEach((d, i) => d.classList.toggle('is-active', i === idx));
        };

        track.addEventListener('scroll', syncDots, { passive: true });

        dots.forEach((dot) => {
          dot.addEventListener('click', (e) => {
            e.stopPropagation();
            const i = Number(dot.dataset.index || 0);
            track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
          });
        });

        let startX = null;
        gallery._swiped = false;
        track.addEventListener('touchstart', (e) => {
          startX = e.touches[0]?.clientX ?? null;
          gallery._swiped = false;
        }, { passive: true });
        track.addEventListener('touchmove', (e) => {
          if (startX == null) return;
          if (Math.abs((e.touches[0]?.clientX ?? startX) - startX) > 10) gallery._swiped = true;
        }, { passive: true });
        track.addEventListener('touchend', () => { startX = null; });
      });
    }

    let catalogFilter = 'all';
    let catalogQuery = '';
    let catalogSort = 'default';
    let wishlist = [];
    try {
      wishlist = JSON.parse(localStorage.getItem('rachawei_wishlist') || '[]');
      if (!Array.isArray(wishlist)) wishlist = [];
    } catch (e) { wishlist = []; }

    function saveWishlist() {
      try { localStorage.setItem('rachawei_wishlist', JSON.stringify(wishlist)); } catch (e) {}
    }

    function isWished(id) { return wishlist.includes(id); }

    function toggleWish(id) {
      if (isWished(id)) wishlist = wishlist.filter(x => x !== id);
      else wishlist.push(id);
      saveWishlist();
      renderProducts(catalogFilter);
    }
    window.toggleWish = toggleWish;

    function productRating(p) {
      if (p.badge === 'ยอดนิยม') return { score: 4.9, count: 28 };
      if (p.badge === 'ใหม่') return { score: 4.8, count: 12 };
      if (p.badge === 'ของขวัญ') return { score: 4.8, count: 16 };
      return { score: 4.7, count: 9 };
    }

    function matchesCatalog(p, filter, query) {
      const q = (query || '').trim().toLowerCase();
      if (q) {
        const hay = [p.name, p.desc, p.category, p.badge].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'all' || !filter) return true;
      if (filter === 'basket' || filter === 'chair' || filter === 'home') return p.cat === filter;
      if (filter === 'new') return p.badge === 'ใหม่';
      if (filter === 'best') return p.badge === 'ยอดนิยม' || p.badge === 'สานมือ';
      if (filter === 'promo') return p.badge === 'ยอดนิยม' || p.badge === 'ของขวัญ';
      if (filter === 'gift') {
        const pack = getProductPack(p);
        return p.cat === 'gift' || pack.type === 'gift' || pack.type === 'set' || pack.type === 'pair'
          || p.badge === 'ของขวัญ' || /ขวัญ|กระเช้า|ชุด/.test(`${p.name}${p.category || ''}`);
      }
      if (filter === 'fav') return isWished(p.id);
      return true;
    }

    function isProductPublished(p) {
      const st = String(p?.status || 'active');
      return st === 'active';
    }

    function renderPopularCats() {
      const el = document.getElementById('popularCatGrid');
      if (!el) return;
      const groups = getStoreCategoryTiles();
      el.innerHTML = groups.map((g) => {
        const count = products.filter((p) => isProductPublished(p) && matchesCatalog(p, g.filter, '')).length;
        const sample = products.find((p) => isProductPublished(p) && matchesCatalog(p, g.filter, ''));
        const cover = sample ? getCoverImage(sample) : null;
        const media = cover
          ? `<img src="${cover}" alt="">`
          : `<span class="shop-cat__emoji">${g.emoji}</span>`;
        return `<button type="button" class="shop-cat" data-filter="${g.filter}">
          ${media}
          <span class="shop-cat__label"><strong>${g.name}</strong><small>${count} รายการ</small></span>
        </button>`;
      }).join('');
      el.querySelectorAll('.shop-cat').forEach((btn) => {
        btn.addEventListener('click', () => applyCatalogFilter(btn.dataset.filter, true));
      });
    }

    function applyCatalogFilter(filter, scrollToProducts) {
      catalogFilter = filter || 'all';
      document.querySelectorAll('.shop-quick__item').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.filter === catalogFilter);
      });
      renderProducts(catalogFilter);
      if (scrollToProducts) {
        const el = document.getElementById('products');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function availabilityRank(p) {
      return isProductAvailable(p) ? 0 : 1;
    }

    function merchRank(p) {
      if (p.badge === 'ยอดนิยม') return 0;
      if (p.featured || p.badge === 'พิเศษ') return 1;
      if (p.badge === 'ใหม่') return 2;
      return 3;
    }

    function sortCatalogProducts(list) {
      const arr = list.slice();
      const byStock = (a, b) => availabilityRank(a) - availabilityRank(b);
      switch (catalogSort) {
        case 'price-asc':
          return arr.sort((a, b) => byStock(a, b) || (Number(a.price) || 0) - (Number(b.price) || 0));
        case 'price-desc':
          return arr.sort((a, b) => byStock(a, b) || (Number(b.price) || 0) - (Number(a.price) || 0));
        case 'name':
          return arr.sort((a, b) => byStock(a, b) || String(a.name || '').localeCompare(String(b.name || ''), 'th'));
        default:
          return arr.sort((a, b) => {
            const stock = byStock(a, b);
            if (stock) return stock;
            const merch = merchRank(a) - merchRank(b);
            if (merch) return merch;
            const sa = a.sortOrder != null ? Number(a.sortOrder) : Number(a.id) || 0;
            const sb = b.sortOrder != null ? Number(b.sortOrder) : Number(b.id) || 0;
            return sa - sb || (Number(a.id) || 0) - (Number(b.id) || 0);
          });
      }
    }

    function renderProducts(filter = catalogFilter) {
      catalogFilter = filter || 'all';
      const filtered = sortCatalogProducts(
        products.filter((p) => isProductPublished(p) && matchesCatalog(p, catalogFilter, catalogQuery)),
      );

      if (!filtered.length) {
        grid.innerHTML = `<div class="product-card" style="grid-column:1/-1;min-height:120px;align-items:center;justify-content:center;padding:1.25rem;text-align:center;">ไม่พบสินค้าที่ตรงกับรายการนี้</div>`;
        renderPopularCats();
        refreshHeroSlides();
        return;
      }

      grid.innerHTML = filtered.map((p, idx) => {
        const cardMedia = renderProductCardMedia(p);
        const delay = Math.min(idx * 0.05, 0.4);
        const wish = isWished(p.id) ? '♥' : '♡';
        const badgeLabel = p.badge === 'ยอดนิยม' ? 'ขายดี' : p.badge;
        const stock = getStockLabel(p);
        const available = isProductAvailable(p);
        return `
        <article class="product-card product-card--buy stagger${available ? '' : ' is-oos'}" data-cat="${p.cat}" data-pid="${p.id}" style="animation-delay:${delay}s">
          <div class="product-image">
            ${badgeLabel ? `<span class="product-badge">${badgeLabel}</span>` : ''}
            <button type="button" class="shop-wish" aria-label="ถูกใจ" onclick="event.stopPropagation();toggleWish(${p.id})">${wish}</button>
            ${cardMedia.html}
            <span class="emoji" style="${cardMedia.emojiShow}">${p.emoji || '🧺'}</span>
          </div>
          <div class="product-body">
            <h3 class="product-title"><button type="button" class="product-title__open" onclick="navigateToProduct(${p.id})">${p.name}</button></h3>
            <div class="product-card-buyrow">
              <div class="product-price">${formatPrice(p.price)}</div>
              <div class="product-stock product-stock--${stock.className}">${stock.text}</div>
            </div>
            ${(() => {
              const dims = formatProductDims(p);
              const sizeLine = dims || (p.size ? String(p.size) : '');
              return sizeLine ? `<div class="product-size">ขนาด: ${escapeHtml(sizeLine)}</div>` : '';
            })()}
            ${(() => {
              const cardDesc = truncateCardDesc(p.desc || parsePackMeta(p.detail || '').clean || '', 110);
              const pack = getProductPack(p);
              const packHint = pack.type
                ? `<div class="product-pack-hint">${pack.type === 'pair' ? 'ขายเป็นคู่' : pack.type === 'gift' ? 'ชุดของขวัญ' : 'ชุดสินค้า'}${pack.items ? ` · ${pack.items} ชิ้น` : ''}</div>`
                : '';
              return `${packHint}${cardDesc ? `<p class="product-card-desc">${escapeHtml(cardDesc)}</p>` : ''}`;
            })()}
            <button type="button" class="btn btn-primary btn-add-full" ${available ? '' : 'disabled'} onclick="addToCart(${p.id})" aria-label="ใส่ ${p.name} ลงตะกร้า">
              🛒 ใส่ตะกร้า
            </button>
            <button type="button" class="product-detail-link" onclick="navigateToProduct(${p.id})">ดูรายละเอียด</button>
          </div>
        </article>
      `;
      }).join('');

      renderPopularCats();
      refreshHeroSlides();
      bindProductCardGalleries();
      renderShopVideos();
    }

    document.getElementById('productGrid').addEventListener('click', (e) => {
      const gallery = e.target.closest('.product-card-gallery');
      if (gallery && gallery._swiped) {
        e.preventDefault();
        e.stopPropagation();
        gallery._swiped = false;
        return;
      }
      if (e.target.closest('.btn-add-full, .shop-wish, .product-detail-link, .product-title__open, .product-card-gallery__dot')) return;
      const image = e.target.closest('.product-image');
      if (!image) return;
      const card = image.closest('.product-card[data-pid]');
      const id = Number(card?.dataset.pid);
      if (id) navigateToProduct(id);
    }, true);

    // ========== SHOP VIDEOS (ราชาหวาย VIDEO) ==========
    let nextVideoId = Math.max(...shopVideos.map((v) => v.id), 0) + 1;
    let editingVideoId = null;

    function extractYoutubeId(url) {
      if (!url) return null;
      const s = String(url).trim();
      const patterns = [
        /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([\w-]{11})/i,
        /^([\w-]{11})$/,
      ];
      for (const pattern of patterns) {
        const match = s.match(pattern);
        if (match) return match[1];
      }
      return null;
    }

    function formatViewCount(n) {
      const v = Number(n) || 0;
      if (v >= 1000000) return `${(v / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
      if (v >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k`;
      return String(v);
    }

    function getShopVideoThumbnail(video) {
      if (video.thumbnail) return video.thumbnail;
      const yt = extractYoutubeId(video.videoUrl);
      if (yt) return `https://img.youtube.com/vi/${yt}/hqdefault.jpg`;
      const product = video.productId ? products.find((p) => p.id === video.productId) : null;
      return product ? getCoverImage(product) : '';
    }

    function bumpShopVideoViews(id) {
      const video = shopVideos.find((v) => v.id === id);
      if (!video) return;
      video.views = (Number(video.views) || 0) + 1;
      saveShopVideos();
      renderShopVideos();
    }

    function renderShopVideos() {
      const block = document.getElementById('shopVideosBlock');
      const track = document.getElementById('shopVideosTrack');
      if (!block || !track) return;

      const items = shopVideos.slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
      if (!items.length) {
        block.hidden = true;
        track.innerHTML = '';
        return;
      }

      block.hidden = false;
      track.innerHTML = items.map((video) => {
        const product = video.productId ? products.find((p) => p.id === video.productId) : null;
        const thumb = getShopVideoThumbnail(video);
        const title = video.title || product?.name || 'วิดีโอแนะนำสินค้า';
        const views = formatViewCount(video.views);
        const thumbHtml = thumb
          ? `<img src="${thumb}" alt="" loading="lazy" draggable="false">`
          : `<span class="shop-video-card__placeholder">🎬</span>`;
        const priceHtml = product
          ? `<div class="shop-video-card__price">${formatPrice(product.price)}</div>`
          : '';
        const buyHtml = product
          ? `<button type="button" class="shop-video-card__buy" onclick="event.stopPropagation();buyFromShopVideo(${video.id})">ซื้อเลย</button>`
          : '';

        return `
          <article class="shop-video-card" data-video-id="${video.id}">
            <button type="button" class="shop-video-card__media" onclick="playShopVideo(${video.id})" aria-label="เล่นวิดีโอ ${title.replace(/"/g, '&quot;')}">
              ${thumbHtml}
              <span class="shop-video-card__overlay">
                <span class="shop-video-card__play" aria-hidden="true">▶</span>
                <span class="shop-video-card__views">${views}</span>
              </span>
            </button>
            <div class="shop-video-card__body">
              <div class="shop-video-card__title">${title}</div>
              ${priceHtml}
              ${buyHtml}
            </div>
          </article>
        `;
      }).join('');
    }

    function playShopVideo(id) {
      const video = shopVideos.find((v) => v.id === id);
      if (!video || !video.videoUrl) return;
      bumpShopVideoViews(id);
      const title = video.title || 'ราชาหวาย VIDEO';
      if (typeof window.openShopVideo === 'function') {
        window.openShopVideo(video.videoUrl, title);
        return;
      }
      window.open(video.videoUrl, '_blank', 'noopener,noreferrer');
    }

    function buyFromShopVideo(id) {
      const video = shopVideos.find((v) => v.id === id);
      if (!video || !video.productId) {
        showToast('ยังไม่ได้เชื่อมสินค้ากับวิดีโอนี้');
        return;
      }
      addToCart(video.productId);
    }

    window.playShopVideo = playShopVideo;
    window.buyFromShopVideo = buyFromShopVideo;

    // ========== HERO BACKGROUND SLIDES ==========
    let heroIndex = 0;
    let heroTimer = null;
    let heroPausedUntil = 0;
    const HERO_AUTO_MS = 4200;

    function collectHeroImages() {
      const configured = Array.isArray(SHOP_CONFIG.heroImages)
        ? SHOP_CONFIG.heroImages.filter(Boolean)
        : [];
      if (configured.length) return configured.slice(0, 10);

      const urls = [];
      products.forEach((p) => {
        getProductImages(p).forEach((src) => {
          if (src && !urls.includes(src)) urls.push(src);
        });
      });
      if (!urls.length) {
        [
          '/images/promo/usage-shopping.png',
          '/images/promo/usage-market.png',
          '/images/promo/usage-community.png',
          '/images/promo/usage-decor.png',
          '/images/promo/usage-temple.png',
        ].forEach((src) => urls.push(src));
      }
      return urls.slice(0, 8);
    }

    function setHeroSlide(index) {
      const slides = document.querySelectorAll('#heroSlides .hero-slide');
      const dots = document.querySelectorAll('#heroDots .hero-dot');
      if (!slides.length) return;
      heroIndex = ((index % slides.length) + slides.length) % slides.length;
      slides.forEach((el, i) => el.classList.toggle('is-active', i === heroIndex));
      dots.forEach((el, i) => el.classList.toggle('is-active', i === heroIndex));
    }

    function startHeroAutoplay() {
      if (heroTimer) clearInterval(heroTimer);
      const slides = document.querySelectorAll('#heroSlides .hero-slide');
      if (slides.length < 2) return;
      heroTimer = setInterval(() => {
        if (Date.now() < heroPausedUntil) return;
        setHeroSlide(heroIndex + 1);
      }, HERO_AUTO_MS);
    }

    function refreshHeroSlides() {
      const stage = document.getElementById('heroSlides');
      const dots = document.getElementById('heroDots');
      if (!stage || !dots) return;
      const images = collectHeroImages();
      if (!images.length) {
        stage.innerHTML = '';
        dots.innerHTML = '';
        return;
      }
      stage.innerHTML = images.map((src, i) =>
        `<div class="hero-slide${i === 0 ? ' is-active' : ''}"><img src="${src}" alt="" loading="${i === 0 ? 'eager' : 'lazy'}" decoding="async" draggable="false" /></div>`
      ).join('');
      dots.innerHTML = images.map((_, i) =>
        `<button type="button" class="hero-dot${i === 0 ? ' is-active' : ''}" aria-label="ภาพที่ ${i + 1}" data-index="${i}"></button>`
      ).join('');
      dots.querySelectorAll('.hero-dot').forEach((dot) => {
        dot.addEventListener('click', () => {
          setHeroSlide(Number(dot.dataset.index || 0));
          heroPausedUntil = Date.now() + 2500;
        });
      });

      const heroStage = document.getElementById('heroStage');
      if (heroStage && !heroStage.dataset.swipeBound) {
        heroStage.dataset.swipeBound = '1';
        let startX = null;
        heroStage.addEventListener('touchstart', (e) => {
          startX = e.changedTouches[0]?.clientX ?? null;
        }, { passive: true });
        heroStage.addEventListener('touchend', (e) => {
          if (startX == null) return;
          const endX = e.changedTouches[0]?.clientX ?? startX;
          const delta = endX - startX;
          startX = null;
          if (Math.abs(delta) < 40) return;
          setHeroSlide(heroIndex + (delta < 0 ? 1 : -1));
          heroPausedUntil = Date.now() + 2500;
        }, { passive: true });
      }

      heroIndex = 0;
      startHeroAutoplay();
    }

    // ========== INSTALL BANNER ==========
    // Disabled: แถบติดตั้งแอปซ้ำซ้อนกับแถบโปร — คง element ไว้แต่ไม่แสดง
    // อย่าเรียก schedulePromoAfterInstall ที่นี่ (promoBar ประกาศทีหลัง — จะ TDZ)
    function initInstallBanner() {
      const banner = document.getElementById('installBanner');
      if (banner) banner.hidden = true;
    }

    initInstallBanner();

    // Register SW so installed app / icons refresh with cache version bumps
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      });
    }


    // ========== PRODUCT DETAIL ==========
    let pdImages = [];
    let pdIndex = 0;
    let pdProductId = null;
    const PAGE_HASHES = ['home', 'story', 'process', 'care', 'media'];

    function parseProductHash() {
      const h = (location.hash || '').replace('#', '');
      const m = h.match(/^product\/(\d+)$/);
      return m ? Number(m[1]) : null;
    }

    function productShareUrl(id) {
      const base = `${location.origin}${location.pathname}`;
      return `${base}#product/${id}`;
    }

    function openProductDetail(id, opts = {}) {
      const p = products.find(x => x.id === id);
      if (!p) return;
      pdProductId = id;
      pdImages = getProductImages(p);
      pdIndex = 0;
      const pack = getProductPack(p);

      document.getElementById('pdCat').textContent = p.category || '';
      document.getElementById('pdName').textContent = p.name;
      const priceBits = [formatPrice(p.price)];
      if (pack.type === 'pair') priceBits.push('<small>/ คู่</small>');
      else if (pack.type === 'set' || pack.type === 'gift') priceBits.push('<small>/ ชุด</small>');
      if (p.size) priceBits.push(`<small>${escapeHtml(String(p.size))}</small>`);
      if (p.stock != null) {
        priceBits.push(`<small>${p.stock > 0 ? `คงเหลือ ${p.stock} ชิ้น` : 'หมดชั่วคราว'}</small>`);
      }
      document.getElementById('pdPrice').innerHTML = priceBits.join(' ');

      const bundleEl = document.getElementById('pdBundle');
      if (bundleEl) {
        if (pack.type) {
          const typeLabel = pack.type === 'pair' ? 'สินค้าขายเป็นคู่' : pack.type === 'gift' ? 'ชุดของขวัญ / กระเช้า' : 'ชุดสินค้า';
          const bits = [`<strong>${typeLabel}</strong>`];
          if (pack.items > 0) bits.push(`รวม ${pack.items} ชิ้นในชุด`);
          if (pack.comparePrice > p.price) {
            const save = pack.comparePrice - p.price;
            bits.push(
              `ราคาแยกชิ้นรวม ${formatPrice(pack.comparePrice)} → ชุดนี้ ${formatPrice(p.price)} (คุ้มกว่า ${formatPrice(save)})`,
            );
          }
          bundleEl.innerHTML = bits.join('<br>');
          bundleEl.hidden = false;
        } else {
          bundleEl.innerHTML = '';
          bundleEl.hidden = true;
        }
      }

      const meta = document.getElementById('pdMeta');
      let chips = '';
      if (p.badge) chips += `<span class="pd-chip">${escapeHtml(p.badge)}</span>`;
      if (pack.type === 'pair') chips += `<span class="pd-chip">ขายเป็นคู่</span>`;
      if (pack.type === 'set') chips += `<span class="pd-chip">ชุดสินค้า</span>`;
      if (pack.type === 'gift') chips += `<span class="pd-chip">ชุดของขวัญ</span>`;
      chips += `<span class="pd-chip">สานมือ</span>`;
      chips += `<span class="pd-chip">หวายธรรมชาติ</span>`;
      chips += `<span class="pd-chip">${escapeHtml(p.category || 'สินค้า')}</span>`;
      if (pdImages.length > 1) chips += `<span class="pd-chip">${pdImages.length} รูป</span>`;
      meta.innerHTML = chips;

      let descText = parsePackMeta(p.detail || p.desc || '').clean;
      if (!String(descText).includes('ดูแล')) {
        descText += (descText ? '\n\n' : '') +
          'การดูแลเบื้องต้น: เช็ดด้วยผ้าแห้งหรือหมาดเล็กน้อย ผึ่งลมในที่ร่ม หลีกเลี่ยงแช่น้ำและแดดจัด — ดูคู่มือเต็มด้านล่างหน้าเว็บ';
      }
      document.getElementById('pdDesc').textContent = descText;

      const lineBtn = document.getElementById('pdLineOrder');
      if (lineBtn) {
        const lineHref = buildLineOrderUrl(p, 1);
        if (lineHref) {
          lineBtn.href = lineHref;
          lineBtn.hidden = false;
          lineBtn.setAttribute('aria-label', `สั่งซื้อ ${p.name} ทาง LINE`);
        } else {
          lineBtn.removeAttribute('href');
          lineBtn.hidden = true;
        }
      }

      const addBtn = document.getElementById('pdAddCart');
      if (addBtn) {
        const available = isProductAvailable(p);
        addBtn.disabled = !available;
        addBtn.textContent = available ? '🛒 ใส่ตะกร้า' : 'หมดชั่วคราว';
      }

      renderPdGallery();
      document.getElementById('productDetailModal').classList.add('open');
      document.title = `${p.name} — ${SHOP_CONFIG.shopName || 'ราชาหวายสุรินทร์'}`;

      if (!opts.skipHash) {
        const hash = `product/${id}`;
        const state = { product: id };
        if (opts.pushState !== false) history.pushState(state, '', `#${hash}`);
        else history.replaceState(state, '', `#${hash}`);
      }
    }

    function closeProductDetail(fromPopState = false) {
      document.getElementById('productDetailModal').classList.remove('open');
      pdProductId = null;
      document.title = `${SHOP_CONFIG.shopName || 'ราชาหวายสุรินทร์'} — งานหัตถกรรมหวาย`;
      if (fromPopState) return;
      if (parseProductHash()) {
        if (history.state && history.state.product) history.back();
        else history.replaceState(null, '', `${location.pathname}${location.search}`);
      }
    }

    function navigateToProduct(id) {
      openProductDetail(id);
    }

    function renderPdGallery() {
      const main = document.getElementById('pdMainImg');
      const thumbs = document.getElementById('pdThumbs');
      const p = products.find(x => x.id === pdProductId);

      if (pdImages.length === 0) {
        main.innerHTML = `<span class="emoji-lg">${(p && p.emoji) || '🧺'}</span>`;
        thumbs.innerHTML = '';
        return;
      }

      const src = pdImages[pdIndex];
      const showNav = pdImages.length > 1;
      main.innerHTML = `
        ${showNav ? `<button class="pd-nav prev" onclick="pdPrev(event)">‹</button>` : ''}
        <img src="${src}" alt="" onerror="this.style.display='none'">
        ${showNav ? `<button class="pd-nav next" onclick="pdNext(event)">›</button>` : ''}
      `;

      thumbs.innerHTML = pdImages.map((img, i) => `
        <button type="button" class="pd-thumb ${i === pdIndex ? 'active' : ''}" onclick="pdGo(${i})">
          <img src="${img}" alt="" onerror="this.parentNode.textContent='🖼️'">
        </button>
      `).join('');
    }

    function pdGo(i) {
      pdIndex = i;
      renderPdGallery();
    }

    function pdPrev(e) {
      if (e) e.stopPropagation();
      pdIndex = (pdIndex - 1 + pdImages.length) % pdImages.length;
      renderPdGallery();
    }

    function pdNext(e) {
      if (e) e.stopPropagation();
      pdIndex = (pdIndex + 1) % pdImages.length;
      renderPdGallery();
    }

    document.getElementById('pdClose').addEventListener('click', () => closeProductDetail());
    document.getElementById('pdCloseBtn').addEventListener('click', () => closeProductDetail());
    document.getElementById('productDetailModal').addEventListener('click', (e) => {
      if (e.target.id === 'productDetailModal') closeProductDetail();
    });
    document.getElementById('pdAddCart').addEventListener('click', () => {
      if (pdProductId != null) {
        addToCart(pdProductId);
        closeProductDetail();
      }
    });

    window.openProductDetail = openProductDetail;
    window.navigateToProduct = navigateToProduct;
    window.productShareUrl = productShareUrl;
    window.buildLineOrderUrl = buildLineOrderUrl;
    window.getCodFeeAmount = getCodFeeAmount;
    window.getProductPack = getProductPack;
    window.truncateCardDesc = truncateCardDesc;
    window.getShippingRatePerItem = getShippingRatePerItem;
    window.pdGo = pdGo;
    window.pdPrev = pdPrev;
    window.pdNext = pdNext;

    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        applyCatalogFilter(btn.dataset.filter, true);
      });
    });

    document.querySelectorAll('.shop-quick__item').forEach((btn) => {
      btn.addEventListener('click', () => applyCatalogFilter(btn.dataset.filter, true));
    });

    const searchForm = document.getElementById('productSearchForm');
    const searchInput = document.getElementById('productSearch');
    if (searchForm && searchInput) {
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        catalogQuery = searchInput.value || '';
        showPage('home');
        applyCatalogFilter(catalogQuery ? catalogFilter : 'all', true);
      });
    }
    const sortSelect = document.getElementById('productSort');
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        catalogSort = sortSelect.value || 'default';
        renderProducts(catalogFilter);
      });
    }
    document.getElementById('viewAllProducts')?.addEventListener('click', () => {
      catalogQuery = '';
      if (searchInput) searchInput.value = '';
      applyCatalogFilter('all', true);
    });

    document.getElementById('shopTabbar')?.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#shopTabbar button').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        const tab = btn.dataset.tab;
        if (tab === 'home') {
          catalogQuery = '';
          if (searchInput) searchInput.value = '';
          document.body.classList.remove('show-contact');
          showPage('home');
          applyCatalogFilter('all');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (tab === 'cats') {
          document.body.classList.remove('show-contact');
          showPage('home');
          document.getElementById('popularCats')?.scrollIntoView({ behavior: 'smooth' });
        } else if (tab === 'fav') {
          document.body.classList.remove('show-contact');
          showPage('home');
          applyCatalogFilter('fav', true);
        } else if (tab === 'orders') {
          document.getElementById('statusBtn')?.click();
        } else if (tab === 'account') {
          document.body.classList.add('show-contact');
          showPage('home');
          setTimeout(() => document.getElementById('contact')?.scrollIntoView({ behavior: 'smooth' }), 50);
        }
      });
    });

    // ========== CART UI ==========
    const cartBtn = document.getElementById('cartBtn');
    const cartBadge = document.getElementById('cartBadge');
    const cartOverlay = document.getElementById('cartOverlay');
    const cartDrawer = document.getElementById('cartDrawer');
    const cartClose = document.getElementById('cartClose');
    const cartBody = document.getElementById('cartBody');
    const cartFooter = document.getElementById('cartFooter');
    const cartCountText = document.getElementById('cartCountText');
    const cartTotalText = document.getElementById('cartTotalText');
    const toast = document.getElementById('toast');

    function updateBadge() {
      const count = getCartCount();
      const prev = parseInt(cartBadge.dataset.count || '0', 10);
      cartBadge.textContent = count;
      cartBadge.dataset.count = count;
      if (count !== prev) {
        cartBadge.classList.remove('pop');
        void cartBadge.offsetWidth;
        cartBadge.classList.add('pop');
      }
    }

    function renderCart() {
      updateBadge();
      const count = getCartCount();
      const subtotal = getCartSubtotal();
      const promo = getPromoDiscount();
      const shipping = getShippingFee();
      const codHint = getCodFeeAmount();
      const total = getCartTotal();

      cartCountText.textContent = count + ' ชิ้น';
      cartTotalText.textContent = formatPrice(total);
      updateCartShippingNote();

      const breakdown = document.getElementById('cartBreakdown');
      if (breakdown) {
        let lines = `<div class="cart-total-row"><span>ยอดสินค้า</span><span>${formatPrice(subtotal)}</span></div>`;
        if (promo > 0) {
          lines += `<div class="cart-total-row cart-total-row--promo"><span>ส่วนลดโปรโมชั่น</span><span>-${formatPrice(promo)}</span></div>`;
        }
        lines += `<div class="cart-total-row"><span>${formatShippingLabel(shipping)}</span><span>${formatPrice(shipping)}</span></div>`;
        if (codHint > 0) {
          lines += `<div class="cart-total-row cart-total-row--cod-hint"><span>ค่าธรรมเนียมปลายทาง (COD) — หากเลือกชำระปลายทาง</span><span>${formatPrice(codHint)}</span></div>`;
        }
        lines += getFulfillmentNoteHtml();
        breakdown.innerHTML = lines;
      }

      if (cart.length === 0) {
        cartBody.innerHTML = `
          <div class="cart-empty">
            <div class="empty-icon">🛒</div>
            <p>ยังไม่มีสินค้าในตะกร้า</p>
            <p style="font-size:0.85rem;margin-top:0.4rem;">เลือกสินค้าที่ชอบแล้วกด “ใส่ตะกร้า”</p>
          </div>
        `;
        cartFooter.style.display = 'none';
        return;
      }

      cartFooter.style.display = 'block';

      cartBody.innerHTML = cart.map(item => {
        const p = products.find(x => Number(x.id) === Number(item.id));
        if (!p) return '';
        const stock = getProductStock(p);
        const maxAttr = stock !== null ? ` max="${stock}"` : '';
        const stockHint = stock !== null ? `<div class="cart-item-stock">คงเหลือ ${stock} ชิ้น</div>` : '';
        return `
          <div class="cart-item" data-cart-id="${p.id}">
            <div class="cart-item-emoji">${p.emoji}</div>
            <div class="cart-item-info">
              <div class="cart-item-name">${p.name}</div>
              <div class="cart-item-price">${formatPrice(p.price)} / ชิ้น</div>
              ${stockHint}
              <div class="cart-item-row">
                <div class="qty-stepper">
                  <button type="button" class="qty-btn" data-qty-action="dec" data-id="${p.id}" aria-label="ลดจำนวน ${p.name}">−</button>
                  <input type="number" class="qty-input" min="1"${maxAttr} value="${item.qty}" data-id="${p.id}" inputmode="numeric" pattern="[0-9]*" aria-label="จำนวน ${p.name}" />
                  <button type="button" class="qty-btn" data-qty-action="inc" data-id="${p.id}" aria-label="เพิ่มจำนวน ${p.name}">+</button>
                </div>
                <div class="cart-item-subtotal">${formatPrice(p.price * item.qty)}</div>
              </div>
              <button type="button" class="cart-item-remove" data-remove-id="${p.id}">ลบรายการ</button>
            </div>
          </div>
        `;
      }).join('');
    }

    function isCartOpen() {
      return Boolean(cartDrawer?.classList.contains('open'));
    }

    function openCart() {
      cartOverlay.classList.add('open');
      cartDrawer.classList.add('open');
      document.body.classList.add('cart-open');
      cartDrawer.setAttribute('aria-hidden', 'false');
      cartOverlay.setAttribute('aria-hidden', 'false');
      renderCart();
      // Focus close control so mobile users can dismiss without hunting under overlays.
      window.setTimeout(() => cartClose?.focus?.(), 40);
    }

    function closeCart() {
      cartOverlay.classList.remove('open');
      cartDrawer.classList.remove('open');
      document.body.classList.remove('cart-open');
      cartDrawer.setAttribute('aria-hidden', 'true');
      cartOverlay.setAttribute('aria-hidden', 'true');
    }

    cartBtn.addEventListener('click', () => {
      if (isCartOpen()) closeCart();
      else openCart();
    });
    cartClose.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeCart();
    });
    cartOverlay.addEventListener('click', closeCart);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isCartOpen()) {
        e.preventDefault();
        closeCart();
      }
    });

    // In-store home navigation (not landing / "เปิดตัว"). Close cart first if open.
    const storeBackHome = document.getElementById('storeBackHome');
    if (storeBackHome) {
      storeBackHome.addEventListener('click', (e) => {
        e.preventDefault();
        if (isCartOpen()) closeCart();
        if (document.getElementById('productDetailModal')?.classList.contains('open')) {
          closeProductDetail();
        }
        showPage('home');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    cartBody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-qty-action]');
      if (btn) {
        const id = Number(btn.dataset.id);
        if (btn.dataset.qtyAction === 'inc') changeQty(id, 1);
        else if (btn.dataset.qtyAction === 'dec') changeQty(id, -1);
        return;
      }
      const removeBtn = e.target.closest('[data-remove-id]');
      if (removeBtn) removeFromCart(Number(removeBtn.dataset.removeId));
    });

    cartBody.addEventListener('change', (e) => {
      const input = e.target.closest('.qty-input');
      if (!input) return;
      setCartQty(Number(input.dataset.id), input.value);
    });

    cartBody.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const input = e.target.closest('.qty-input');
      if (!input) return;
      e.preventDefault();
      input.blur();
    });

    // ========== CART ACTIONS ==========
    function findCartItem(id) {
      return cart.find(x => Number(x.id) === Number(id));
    }

    function getMaxQtyForProduct(p) {
      const stock = p ? getProductStock(p) : null;
      return stock !== null ? stock : 999;
    }

    function setCartQty(id, qty) {
      const item = findCartItem(id);
      if (!item) return;
      const p = products.find(x => Number(x.id) === Number(id));
      const maxQty = getMaxQtyForProduct(p);
      let n = Math.floor(Number(qty));
      if (!Number.isFinite(n) || n < 1) n = 1;
      if (n > maxQty) {
        n = maxQty;
        if (maxQty < 999) showToast(`มีในสต็อก ${maxQty} ชิ้น`);
      }
      if (item.qty === n) {
        renderCart();
        return;
      }
      item.qty = n;
      saveCart();
      renderCart();
    }

    function addToCart(id) {
      const numId = Number(id);
      const p = products.find(item => Number(item.id) === numId);
      if (p && !isProductAvailable(p)) {
        showToast('สินค้าหมดชั่วคราว');
        return;
      }
      const maxQty = getMaxQtyForProduct(p);
      const existing = findCartItem(numId);
      const nextQty = (existing?.qty || 0) + 1;
      if (nextQty > maxQty) {
        showToast(maxQty < 999 ? `มีในสต็อก ${maxQty} ชิ้น` : 'ไม่สามารถเพิ่มได้');
        return;
      }
      if (existing) {
        existing.qty += 1;
      } else {
        cart.push({ id: numId, qty: 1 });
      }
      saveCart();
      updateBadge();
      showToast('เพิ่มลงตะกร้าแล้ว ✓ — แตะ 🛒 ด้านบนเพื่อชำระเงิน');
    }

    function changeQty(id, delta) {
      const item = findCartItem(id);
      if (!item) return;
      const next = item.qty + delta;
      if (next <= 0) {
        removeFromCart(id);
        return;
      }
      if (delta > 0) {
        const p = products.find(x => Number(x.id) === Number(id));
        const maxQty = getMaxQtyForProduct(p);
        if (item.qty >= maxQty) {
          if (maxQty < 999) showToast(`มีในสต็อก ${maxQty} ชิ้น`);
          return;
        }
      }
      setCartQty(id, next);
    }

    function removeFromCart(id) {
      cart = cart.filter(x => Number(x.id) !== Number(id));
      saveCart();
      renderCart();
      showToast('ลบสินค้าออกแล้ว');
    }

    document.getElementById('clearCartBtn').addEventListener('click', () => {
      if (cart.length === 0) return;
      if (confirm('ล้างสินค้าทั้งหมดในตะกร้า?')) {
        cart = [];
        saveCart();
        renderCart();
        showToast('ล้างตะกร้าแล้ว');
      }
    });

    // ========== TOAST ==========
    let toastTimer;
    function showToast(msg) {
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
    }

    let adminSaveStatusTimer;
    function setAdminSaveStatus(state, message) {
      const el = document.getElementById('adminSaveStatus');
      if (!el) return;
      clearTimeout(adminSaveStatusTimer);
      if (!state || !message) {
        el.hidden = true;
        el.className = 'admin-save-status';
        el.textContent = '';
        return;
      }
      el.hidden = false;
      el.className = `admin-save-status is-${state}`;
      el.textContent = message;
      if (state === 'ok') {
        adminSaveStatusTimer = setTimeout(() => {
          el.hidden = true;
        }, 3200);
      }
    }

    function getStoreCategoryTiles() {
      const content = (typeof mergeStoreContent === 'function')
        ? mergeStoreContent(SHOP_CONFIG.content)
        : (SHOP_CONFIG.content || {});
      const defaults = [
        { filter: 'basket', name: 'ตะกร้าหวาย', emoji: '🧺' },
        { filter: 'chair', name: 'เก้าอี้หวาย', emoji: '🪑' },
        { filter: 'home', name: 'ของใช้ในบ้าน', emoji: '🏡' },
        { filter: 'gift', name: 'ของขวัญ/ของฝาก', emoji: '🎁' },
      ];
      const raw = content?.home?.categories;
      if (!Array.isArray(raw) || !raw.length) return defaults;
      return defaults.map((d) => {
        const hit = raw.find((x) => String(x.filter || '') === d.filter);
        if (!hit) return { ...d };
        return {
          filter: d.filter,
          name: String(hit.name || d.name).trim() || d.name,
          emoji: String(hit.emoji || d.emoji).trim() || d.emoji,
        };
      });
    }

    // ========== PAYMENT INFO (ดึงจาก SHOP_CONFIG — แก้ที่หัวสคริปต์) ==========
    function getPaymentInfo() {
      migratePaymentFields();
      const promptPayNo = SHOP_CONFIG.promptPayNo || SHOP_CONFIG.phoneDisplay;
      const bankAccountNo = String(SHOP_CONFIG.bankAccountNo || '').trim();
      return {
        promptpay: {
          id: promptPayNo,
          name: SHOP_CONFIG.bankAccountName || SHOP_CONFIG.shopName
        },
        bank: {
          bank: SHOP_CONFIG.bankName || 'ธนาคาร',
          account: bankAccountNo,
          name: SHOP_CONFIG.bankAccountName || SHOP_CONFIG.shopName
        }
      };
    }

    // ========== CHECKOUT / PAYMENT ==========
    const checkoutModal = document.getElementById('checkoutModal');
    const orderSummary = document.getElementById('orderSummary');
    const checkoutClose = document.getElementById('checkoutClose');
    const copyOrderBtn = document.getElementById('copyOrderBtn');
    let payStep = 1;
    let selectedMethod = 'promptpay';
    let pendingSlip = null;
    let successPendingSlip = null;

    function resetPendingSlip() {
      pendingSlip = null;
      const preview = document.getElementById('slipPreview');
      const placeholder = document.getElementById('slipUploadPlaceholder');
      const removeBtn = document.getElementById('slipRemoveBtn');
      const input = document.getElementById('slipFileInput');
      if (preview) {
        preview.hidden = true;
        preview.removeAttribute('src');
      }
      if (placeholder) placeholder.style.display = '';
      if (removeBtn) removeBtn.style.display = 'none';
      if (input) input.value = '';
    }

    function resetSuccessSlipUI() {
      successPendingSlip = null;
      const preview = document.getElementById('successSlipPreview');
      const placeholder = document.getElementById('successSlipPlaceholder');
      const submitBtn = document.getElementById('successSlipSubmitBtn');
      const input = document.getElementById('successSlipFileInput');
      if (preview) {
        preview.hidden = true;
        preview.removeAttribute('src');
      }
      if (placeholder) placeholder.style.display = '';
      if (submitBtn) submitBtn.style.display = 'none';
      if (input) input.value = '';
    }

    function updateSlipPreview(dataUrl) {
      pendingSlip = dataUrl;
      const preview = document.getElementById('slipPreview');
      const placeholder = document.getElementById('slipUploadPlaceholder');
      const removeBtn = document.getElementById('slipRemoveBtn');
      if (preview) {
        preview.src = dataUrl;
        preview.hidden = false;
      }
      if (placeholder) placeholder.style.display = 'none';
      if (removeBtn) removeBtn.style.display = 'inline-flex';
    }

    function toggleSlipUploadUI(show) {
      const section = document.getElementById('slipUploadSection');
      const alt = document.getElementById('slipAltLinks');
      if (section) section.style.display = show ? 'block' : 'none';
      if (alt) alt.style.display = show ? 'block' : 'none';
    }

    function paymentNeedsSlip(method) {
      return method === 'promptpay' || method === 'bank' || method === 'transfer';
    }

    function renderSuccessSlipSection(order) {
      const section = document.getElementById('successSlipSection');
      const attached = document.getElementById('successSlipAttached');
      if (!section || !attached) return;
      resetSuccessSlipUI();
      const needsSlip = paymentNeedsSlip(order.method);
      if (order.paymentSlip) {
        section.style.display = 'none';
        attached.style.display = needsSlip ? 'block' : 'none';
        return;
      }
      attached.style.display = 'none';
      section.style.display = needsSlip ? 'block' : 'none';
    }

    function setPayStep(n) {
      payStep = n;
      const panels = [
        document.getElementById('payPanel1'),
        document.getElementById('payPanel2'),
        document.getElementById('payPanel3'),
        document.getElementById('payPanel4'),
      ];
      panels.forEach((panel, idx) => {
        if (!panel) return;
        const active = idx + 1 === n;
        panel.style.display = active ? 'block' : 'none';
        panel.style.pointerEvents = active ? 'auto' : 'none';
        panel.setAttribute('aria-hidden', active ? 'false' : 'true');
      });
      [1, 2, 3].forEach(i => {
        const el = document.getElementById('step' + i);
        if (!el) return;
        el.classList.remove('active', 'done');
        if (n === 4 || i < n) el.classList.add('done');
        if (i === n) el.classList.add('active');
      });
      const titles = {
        1: '💳 ข้อมูลผู้สั่งซื้อ',
        2: '💳 เลือกวิธีชำระเงิน',
        3: '💳 ยืนยันและชำระเงิน',
        4: '✅ สั่งซื้อสำเร็จ'
      };
      document.getElementById('payTitle').textContent = titles[n] || titles[1];
    }

    function openCheckout() {
      if (cart.length === 0) return;
      resetPendingSlip();
      resetSuccessSlipUI();
      setPayStep(1);
      checkoutModal.classList.add('open');
      closeCart();
    }

    document.getElementById('checkoutBtn').addEventListener('click', openCheckout);

    checkoutClose.addEventListener('click', () => checkoutModal.classList.remove('open'));
    checkoutModal.addEventListener('click', (e) => {
      if (e.target === checkoutModal) checkoutModal.classList.remove('open');
    });

    // Step 1 → 2
    document.getElementById('toStep2').addEventListener('click', () => {
      const name = document.getElementById('custName').value.trim();
      const phone = document.getElementById('custPhone').value.trim();
      const phoneOk = isValidThaiPhone(phone);
      let ok = true;
      document.getElementById('errName').classList.toggle('show', !name);
      document.getElementById('errPhone').classList.toggle('show', !phoneOk);
      if (!validateCustomerAddress()) ok = false;
      if (!name || !phoneOk) ok = false;
      if (ok) setPayStep(2);
    });

    document.getElementById('backTo1').addEventListener('click', () => setPayStep(1));
    document.getElementById('backTo2').addEventListener('click', () => setPayStep(2));

    // Payment method selection — use native radio hit areas (avoid misaligned label clicks)
    document.querySelectorAll('.pay-method input[name="payMethod"]').forEach((input) => {
      input.addEventListener('change', () => {
        selectedMethod = input.value;
        document.querySelectorAll('.pay-method').forEach((m) => {
          m.classList.toggle('selected', m.dataset.method === selectedMethod);
        });
        // Refresh totals when COD surcharge applies / is cleared
        const step3 = document.getElementById('payStep3');
        if (step3 && step3.style.display !== 'none' && !step3.hidden) {
          try { renderPayConfirm(); } catch (_) { /* ignore */ }
        }
        renderCart();
      });
    });

    // Step 2 → 3
    document.getElementById('toStep3').addEventListener('click', () => {
      renderPayConfirm();
      setPayStep(3);
    });

    function methodLabel(m) {
      if (m === 'promptpay') return 'พร้อมเพย์ (PromptPay)';
      if (m === 'bank' || m === 'transfer') return 'โอนเงินผ่านธนาคาร';
      return 'ชำระเมื่อรับสินค้า (COD)';
    }

    function renderPayConfirm() {
      const subtotal = getCartSubtotal();
      const promo = getPromoDiscount();
      const shipping = getShippingFee();
      const codFee = getAppliedCodFee(selectedMethod);
      const total = getCartTotal(selectedMethod);
      const lines = document.getElementById('payOrderLines');
      let html = '';
      cart.forEach(item => {
        const p = products.find(x => x.id === item.id);
        if (p) {
          html += `<div><span>${p.emoji} ${p.name} × ${item.qty}</span><span>${formatPrice(p.price * item.qty)}</span></div>`;
        }
      });
      html += `<div><span>ยอดสินค้า</span><span>${formatPrice(subtotal)}</span></div>`;
      if (promo > 0) html += `<div><span>ส่วนลดโปรโมชั่น</span><span>-${formatPrice(promo)}</span></div>`;
      html += `<div><span>${formatShippingLabel(shipping)}</span><span>${formatPrice(shipping)}</span></div>`;
      if (codFee > 0) {
        html += `<div><span>ค่าธรรมเนียมปลายทาง (COD)</span><span>${formatPrice(codFee)}</span></div>`;
      } else if (selectedMethod === 'cod' && getCodFeeAmount() === 0) {
        html += `<div style="font-size:0.82rem;color:var(--text-soft);border:none;"><span>ค่าธรรมเนียมปลายทาง</span><span>ไม่มี (ตามที่ร้านตั้ง)</span></div>`;
      }
      const fulfillNote = getFulfillmentNoteHtml();
      if (fulfillNote) html += `<div class="pay-fulfillment-note" style="display:block;border:none;padding:0.35rem 0;font-size:0.82rem;color:var(--text-soft);">${fulfillNote.replace(/^<div[^>]*>|<\/div>$/g, '')}</div>`;
      html += `<div style="font-weight:700;border:none;padding-top:0.5rem;"><span>รวมทั้งสิ้น</span><span>${formatPrice(total)}</span></div>`;
      lines.innerHTML = html;

      const box = document.getElementById('payDetailBox');
      const payment = getPaymentInfo();
      if (selectedMethod === 'promptpay') {
        box.innerHTML = `
          <div style="font-size:0.85rem;color:var(--text-soft);">โอนเข้าพร้อมเพย์ตามหมายเลขด้านล่าง (แนะนำ)</div>
          <div class="pay-qr pay-qr--sample" role="img" aria-label="ภาพตัวอย่าง QR ไม่ใช่ QR รับเงินจริง" title="ตัวอย่างเท่านั้น — ยังไม่ใช่ QR รับเงินของร้าน">
            <span class="pay-qr__sample-label">ตัวอย่าง QR<br><small>ยังไม่ใช่ QR รับเงินจริง</small></span>
          </div>
          <p class="pay-qr-sample-note">ขณะนี้ยังไม่มี QR พร้อมเพย์จริงของร้าน — กรุณาโอนตามเบอร์พร้อมเพย์ด้านล่าง แล้วแนบสลิป</p>
          <div class="pay-amount">${formatPrice(total)}</div>
          <div class="pay-account">
            <strong>พร้อมเพย์:</strong> ${payment.promptpay.id}<br>
            <strong>ชื่อรับเงิน:</strong> ${payment.promptpay.name}<br>
            <span style="font-size:0.78rem;color:var(--text-soft);">* โอนแล้วแนบสลิปด้านล่างได้เลย หรือส่งทาง Facebook/LINE (ไม่บังคับ)</span>
          </div>
        `;
      } else if (selectedMethod === 'bank') {
        const accountLine = payment.bank.account
          ? `<strong>เลขบัญชี:</strong> ${payment.bank.account}<br>`
          : `<span style="font-size:0.82rem;color:var(--text-soft);">ยังไม่ได้ตั้งเลขบัญชี — โทร ${SHOP_CONFIG.phoneDisplay} เพื่อขอเลขบัญชี</span><br>`;
        box.innerHTML = `
          <div style="font-size:0.85rem;color:var(--text-soft);">โอนเงินเข้าบัญชีธนาคาร</div>
          <div class="pay-amount">${formatPrice(total)}</div>
          <div class="pay-account">
            <strong>ธนาคาร:</strong> ${payment.bank.bank}<br>
            ${accountLine}
            <strong>ชื่อบัญชี:</strong> ${payment.bank.name}<br>
            <span style="font-size:0.78rem;color:var(--text-soft);">* โอนแล้วแนบสลิปด้านล่างได้เลย หรือส่งทาง Facebook/LINE (ไม่บังคับ)</span>
          </div>
        `;
      } else {
        const codNote = codFee > 0
          ? `<br><span style="font-size:0.82rem;color:var(--rattan-deep);">รวมค่าธรรมเนียมปลายทาง ${formatPrice(codFee)} (แยกจากค่าจัดส่ง)</span>`
          : '';
        box.innerHTML = `
          <div style="font-size:1.5rem;margin-bottom:0.4rem;">🏠</div>
          <div style="font-weight:600;color:var(--rattan-deep);">ชำระเมื่อรับสินค้า</div>
          <div class="pay-amount">${formatPrice(total)}</div>
          <div class="pay-account" style="text-align:center;">
            จ่ายเงินสดตอนรับของ${codNote}<br>
            <span style="font-size:0.78rem;color:var(--text-soft);">ร้านจะติดต่อยืนยันที่อยู่และเวลานัดรับ</span>
          </div>
        `;
      }

      toggleSlipUploadUI(paymentNeedsSlip(selectedMethod));
      if (!paymentNeedsSlip(selectedMethod)) resetPendingSlip();

      // Build full order text for copy
      const name = document.getElementById('custName').value.trim();
      const phone = document.getElementById('custPhone').value.trim();
      const address = getCustomerAddress();
      const note = document.getElementById('custNote').value.trim();

      let text = '🛒 สั่งซื้อจากร้านราชาหวายสุรินทร์\n';
      text += '─────────────────\n';
      text += `ชื่อ: ${name}\n`;
      text += `โทร: ${phone}\n`;
      if (address) text += `ที่อยู่: ${address}\n`;
      if (note) text += `หมายเหตุ: ${note}\n`;
      text += `วิธีชำระ: ${methodLabel(selectedMethod)}\n`;
      text += '─────────────────\n';
      cart.forEach(item => {
        const p = products.find(x => x.id === item.id);
        if (p) {
          text += `• ${p.name}\n  ${item.qty} ชิ้น × ${formatPrice(p.price)} = ${formatPrice(p.price * item.qty)}\n`;
        }
      });
      text += '─────────────────\n';
      text += `ยอดสินค้า: ${formatPrice(getCartSubtotal())}\n`;
      if (getPromoDiscount() > 0) text += `ส่วนลด: -${formatPrice(getPromoDiscount())}\n`;
      text += `${formatShippingLabel(getShippingFee())}: ${formatPrice(getShippingFee())}\n`;
      if (codFee > 0) text += `ค่าธรรมเนียมปลายทาง (COD): ${formatPrice(codFee)}\n`;
      if (SHOP_CONFIG.shippingEta) text += `ระยะเวลาจัดส่ง: ${SHOP_CONFIG.shippingEta}\n`;
      if (SHOP_CONFIG.shippingCarrier) text += `ขนส่ง: ${SHOP_CONFIG.shippingCarrier}\n`;
      if (SHOP_CONFIG.freeShippingNote) text += `เงื่อนไขส่งฟรี: ${SHOP_CONFIG.freeShippingNote}\n`;
      text += `รวมทั้งสิ้น: ${formatPrice(total)}\n`;
      text += `จำนวน: ${getCartCount()} ชิ้น\n\n`;
      if (selectedMethod === 'promptpay') {
        text += `พร้อมเพย์: ${getPaymentInfo().promptpay.id}\nชื่อรับเงิน: ${getPaymentInfo().promptpay.name}\n`;
      } else if (selectedMethod === 'bank') {
        const bank = getPaymentInfo().bank;
        text += `โอน ${bank.bank}\nบัญชี: ${bank.account || '(ติดต่อร้าน)'}\nชื่อ: ${bank.name}\n`;
      } else {
        text += 'ชำระเงินสดตอนรับสินค้า\n';
      }
      text += '\n* ราคาเป็นราคาประมาณ รบกวนยืนยันกับร้านอีกครั้ง\nขอบคุณครับ/ค่ะ';
      orderSummary.textContent = text;
    }

    function copyText(text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
      }
      return Promise.resolve(fallbackCopy(text));
    }

    function fallbackCopy(text) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
    }

    copyOrderBtn.addEventListener('click', () => {
      const text = orderSummary.textContent;
      copyText(text).then(() => {
        showToast('คัดลอกสรุปคำสั่งซื้อแล้ว ✓');
        copyOrderBtn.textContent = '✓ คัดลอกแล้ว';
        setTimeout(() => { copyOrderBtn.textContent = '📋 คัดลอกสรุปคำสั่งซื้อ'; }, 2000);
      });
    });

    // ========== ORDER STATUS SYSTEM ==========
    const STATUS_FLOW = [
      { key: 'pending', label: 'รอชำระเงิน / รอแจ้งสลิป', badge: 'pending' },
      { key: 'confirmed', label: 'ชำระแล้ว / ร้านรับออเดอร์', badge: 'paid' },
      { key: 'preparing', label: 'กำลังจัดเตรียมสินค้า', badge: 'preparing' },
      { key: 'shipping', label: 'จัดส่งแล้ว', badge: 'shipping' },
      { key: 'completed', label: 'เสร็จสิ้น', badge: 'done' },
      { key: 'cancelled', label: 'ยกเลิกออเดอร์', badge: 'cancelled' },
    ];

    const COD_FLOW = [
      { key: 'pending', label: 'รอร้านยืนยันออเดอร์', badge: 'cod' },
      { key: 'confirmed', label: 'ร้านรับออเดอร์แล้ว', badge: 'paid' },
      { key: 'preparing', label: 'กำลังจัดเตรียมสินค้า', badge: 'preparing' },
      { key: 'shipping', label: 'ออกจัดส่ง / นัดรับ', badge: 'shipping' },
      { key: 'completed', label: 'รับสินค้าและชำระแล้ว', badge: 'done' },
      { key: 'cancelled', label: 'ยกเลิกออเดอร์', badge: 'cancelled' },
    ];

    const ORDER_CANCELLED_INDEX = 5;

    let lastOrderId = null;
    let currentTrackOrder = null;

    function genOrderId() {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const seq = String(orderSeq++).padStart(3, '0');
      return `RW${y}${m}${day}-${seq}`;
    }

    function formatDateTime(ts) {
      const d = new Date(ts);
      return d.toLocaleString('th-TH', {
        day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
    }

    let orderSubmitting = false;

    function buildOrderPayload() {
      const name = document.getElementById('custName').value.trim();
      const phoneRaw = document.getElementById('custPhone').value.trim();
      const phoneDisplay = formatPhoneDisplay(phoneRaw);
      const address = getCustomerAddress();
      const note = document.getElementById('custNote').value.trim();
      const subtotal = getCartSubtotal();
      const promo = getPromoDiscount();
      const shipping = getShippingFee();
      const codFee = getAppliedCodFee(selectedMethod);
      const total = getCartTotal(selectedMethod);
      const items = cart.map(item => {
        const p = products.find((x) => String(x.id) === String(item.id));
        return p
          ? { id: p.id, name: p.name, emoji: p.emoji, qty: item.qty, price: p.price }
          : null;
      }).filter(Boolean);

      return {
        name,
        phone: phoneDisplay.replace(/\D/g, ''),
        phoneDisplay,
        address,
        note,
        method: selectedMethod,
        items,
        subtotal,
        promoDiscount: promo,
        shippingFee: shipping,
        codFee,
        total,
        paymentSlip: pendingSlip || null,
      };
    }

    async function createOrder() {
      const payload = buildOrderPayload();
      const now = Date.now();
      let id = null;

      if (!payload.items.length) {
        throw new Error('ไม่พบรายการสินค้าในตะกร้า — ลองเพิ่มสินค้าแล้วสั่งใหม่');
      }

      // Always refresh runtime config before checkout (Production uses /api/store-config)
      if (typeof RachaweiStoreApi !== 'undefined') {
        try {
          await RachaweiStoreApi.init();
        } catch (_) { /* continue — status checked below */ }
      }

      if (isSupabaseReady()) {
        const remoteMethod =
          payload.method === 'bank' ? 'transfer' : payload.method;
        const remote = await RachaweiStoreApi.createOrderRemote({
          customerName: payload.name,
          customerPhone: payload.phone,
          phoneDisplay: payload.phoneDisplay,
          customerAddress: payload.address,
          note: payload.note,
          method: remoteMethod,
          subtotal: payload.subtotal,
          promoDiscount: payload.promoDiscount,
          shippingFee: payload.shippingFee,
          total: payload.total,
          paymentSlip:
            payload.paymentSlip && payload.paymentSlip.length <= 140000
              ? payload.paymentSlip
              : null,
          items: payload.items.map((it) => ({
            id: String(it.id),
            name: it.name,
            emoji: it.emoji,
            qty: it.qty,
            price: it.price,
          })),
        });
        if (!remote.ok) {
          throw new Error(remote.message || remote.error || 'สร้างออเดอร์ไม่สำเร็จ');
        }
        id = remote.orderId;
        // Refresh catalog so stock reflects server decrement (after SQL 009)
        try {
          const fresh = await fetchLiveCatalogProducts({ force: true });
          if (Array.isArray(fresh) && fresh.length) {
            products = fresh;
            nextProductId = Math.max(...products.map((p) => Number(p.id) || 0), 0) + 1;
            renderProducts(catalogFilter);
          }
        } catch (_) { /* keep local catalog */ }
      } else {
        const status =
          typeof RachaweiStoreApi !== 'undefined' && RachaweiStoreApi.getConfigStatus
            ? RachaweiStoreApi.getConfigStatus()
            : null;
        // Production / server misconfigured → never fake a successful local-only order
        if (status?.requiresCloudOrders) {
          const detail = status.sameValue
            ? 'VITE_SUPABASE_URL ต้องเป็น https://xxx.supabase.co (คนละค่ากับ ANON_KEY)'
            : (status.hint || 'ตั้ง VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY แล้ว Redeploy');
          throw new Error(
            `ระบบบันทึกออเดอร์ยังไม่พร้อม — ออเดอร์ยังไม่ได้ถูกบันทึก (${detail})`,
          );
        }
        id = genOrderId();
      }

      const order = {
        id,
        name: payload.name,
        phone: payload.phone,
        phoneDisplay: payload.phoneDisplay,
        address: payload.address,
        note: payload.note,
        method: payload.method,
        items: payload.items,
        subtotal: payload.subtotal,
        promoDiscount: payload.promoDiscount,
        shippingFee: payload.shippingFee,
        total: payload.total,
        statusIndex: 0,
        history: [{ index: 0, at: now }],
        createdAt: now,
        paymentSlip: payload.paymentSlip,
        slipUploadedAt: payload.paymentSlip ? now : null
      };
      orders.unshift(order);
      lastOrderId = id;

      // clear cart after order
      cart = [];
      saveOrders();
      saveCart();
      updateBadge();

      return order;
    }

    document.getElementById('confirmOrderBtn').addEventListener('click', async () => {
      if (orderSubmitting) return;
      if (cart.length === 0) {
        showToast('ตะกร้าว่าง — เลือกสินค้าก่อนสั่งซื้อ');
        return;
      }
      const name = document.getElementById('custName').value.trim();
      if (name.length < 2) {
        showToast('กรุณากรอกชื่อผู้สั่งซื้อ');
        return;
      }

      const btn = document.getElementById('confirmOrderBtn');
      orderSubmitting = true;
      if (btn) {
        btn.disabled = true;
        btn.dataset.prevLabel = btn.textContent;
        btn.textContent = 'กำลังบันทึก…';
      }
      try {
        const order = await createOrder();
        resetPendingSlip();
        document.getElementById('successOrderBox').innerHTML = `
          <div>เลขที่ออเดอร์</div>
          <strong id="successOrderId">${order.id}</strong>
          <div style="margin-top:0.5rem;font-size:0.85rem;">
            ลูกค้า: ${order.name}<br>
            โทร: ${order.phoneDisplay}<br>
            ยอดรวม: ${formatPrice(order.total)}<br>
            วิธีชำระ: ${methodLabel(order.method)}
          </div>
        `;
        renderSuccessSlipSection(order);
        setPayStep(4);
        if (order.paymentSlip) {
          showToast('บันทึกคำสั่งซื้อและสลิปแล้ว ✓');
        } else {
          showToast('บันทึกคำสั่งซื้อแล้ว ✓');
        }
      } catch (e) {
        console.error(e);
        const detail = String(e?.message || e || '').trim();
        showToast(
          detail && detail.length < 160
            ? `บันทึกคำสั่งซื้อไม่สำเร็จ — ${detail}`
            : 'บันทึกคำสั่งซื้อไม่สำเร็จ — ลองใหม่อีกครั้ง',
        );
      } finally {
        orderSubmitting = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = btn.dataset.prevLabel || 'ยืนยันคำสั่งซื้อ';
        }
      }
    });

    async function processSlipFile(file, target) {
      if (!file || !file.type.startsWith('image/')) {
        showToast('กรุณาเลือกไฟล์รูปภาพ (JPG, PNG)');
        return null;
      }
      if (file.size > 8 * 1024 * 1024) {
        showToast('ไฟล์ใหญ่เกินไป กรุณาเลือกรูปไม่เกิน 8 MB');
        return null;
      }
      try {
        const dataUrl = await readFileAsDataURL(file);
        let slip = await compressSlipImage(dataUrl, 960, 0.62);
        if (slip && slip.length > 140000) slip = await compressSlipImage(dataUrl, 720, 0.5);
        if (slip && slip.length > 140000) {
          showToast('รูปสลิปยังใหญ่เกินกว่าที่แผนฟรีรับได้ — ถ่ายให้ใกล้ขึ้นหรือครอปให้เล็กลง');
          return null;
        }
        return slip;
      } catch (e) {
        showToast('อ่านไฟล์ไม่สำเร็จ ลองใหม่อีกครั้ง');
        return null;
      }
    }

    document.getElementById('slipFileInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const compressed = await processSlipFile(file, 'checkout');
      if (compressed) {
        updateSlipPreview(compressed);
        showToast('แนบสลิปแล้ว ✓');
      }
    });

    document.getElementById('slipRemoveBtn')?.addEventListener('click', () => {
      resetPendingSlip();
      showToast('ลบรูปสลิปแล้ว');
    });

    document.getElementById('successSlipFileInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const compressed = await processSlipFile(file, 'success');
      if (!compressed) return;
      successPendingSlip = compressed;
      const preview = document.getElementById('successSlipPreview');
      const placeholder = document.getElementById('successSlipPlaceholder');
      const submitBtn = document.getElementById('successSlipSubmitBtn');
      if (preview) {
        preview.src = compressed;
        preview.hidden = false;
      }
      if (placeholder) placeholder.style.display = 'none';
      if (submitBtn) submitBtn.style.display = 'inline-flex';
    });

    document.getElementById('successSlipSubmitBtn')?.addEventListener('click', async () => {
      if (!lastOrderId || !successPendingSlip) return;
      const order = orders.find(x => x.id === lastOrderId);
      if (!order) return;
      const submitBtn = document.getElementById('successSlipSubmitBtn');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'กำลังส่ง…';
      }
      try {
        if (isSupabaseReady() && typeof RachaweiStoreApi.attachPaymentSlipRemote === 'function') {
          const remote = await RachaweiStoreApi.attachPaymentSlipRemote(
            order.id,
            order.phone || order.phoneDisplay,
            successPendingSlip,
          );
          if (!remote.ok) {
            showToast(remote.message || remote.error || 'ส่งสลิปขึ้นคลาวด์ไม่สำเร็จ');
            return;
          }
        }
        order.paymentSlip = successPendingSlip;
        order.slipUploadedAt = Date.now();
        saveOrders();
        renderSuccessSlipSection(order);
        showToast('ส่งสลิปให้ร้านแล้ว ✓');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'ส่งสลิปให้ร้าน';
        }
      }
    });

    document.getElementById('copyOrderIdBtn').addEventListener('click', () => {
      if (!lastOrderId) return;
      copyText(lastOrderId).then(() => {
        showToast('คัดลอกเลขที่ออเดอร์แล้ว ✓');
      });
    });

    document.getElementById('closeSuccessBtn').addEventListener('click', () => {
      checkoutModal.classList.remove('open');
    });

    document.getElementById('viewStatusBtn').addEventListener('click', () => {
      checkoutModal.classList.remove('open');
      openStatusModal(lastOrderId);
    });

    // Status modal
    const statusModal = document.getElementById('statusModal');
    const statusClose = document.getElementById('statusClose');
    const trackInput = document.getElementById('trackInput');
    const trackBtn = document.getElementById('trackBtn');
    const statusResult = document.getElementById('statusResult');
    const statusNotFound = document.getElementById('statusNotFound');
    const statusOrderInfo = document.getElementById('statusOrderInfo');
    const statusTimeline = document.getElementById('statusTimeline');

    function openStatusModal(prefill) {
      statusResult.classList.remove('show');
      statusNotFound.classList.remove('show');
      trackInput.value = prefill || '';
      document.getElementById('errTrack').classList.remove('show');
      statusModal.classList.add('open');
      if (prefill) {
        setTimeout(() => doTrack(), 100);
      }
    }

    document.getElementById('statusBtn').addEventListener('click', () => openStatusModal());
    statusClose.addEventListener('click', () => statusModal.classList.remove('open'));
    statusModal.addEventListener('click', (e) => {
      if (e.target === statusModal) statusModal.classList.remove('open');
    });

    function findOrders(query) {
      const q = query.trim().toLowerCase().replace(/[-\s]/g, '');
      if (!q) return [];
      return orders.filter(o => {
        const idNorm = o.id.toLowerCase().replace(/-/g, '');
        const phoneNorm = o.phone.replace(/[-\s]/g, '');
        return idNorm.includes(q) || phoneNorm.includes(q) || o.id.toLowerCase() === query.trim().toLowerCase();
      });
    }

    function getFlow(order) {
      return order.method === 'cod' ? COD_FLOW : STATUS_FLOW;
    }

    function renderStatus(order) {
      currentTrackOrder = order;
      const flow = getFlow(order);
      const cur = flow[order.statusIndex];
      const itemsText = order.items.map(i => `${i.emoji} ${i.name} × ${i.qty}`).join('<br>');

      statusOrderInfo.innerHTML = `
        <div>เลขที่ออเดอร์ <strong>${order.id}</strong></div>
        <div style="margin-top:0.35rem;font-size:0.85rem;">
          ${order.name} · ${order.phoneDisplay}<br>
          ยอดประมาณ ${formatPrice(order.total)} · ${methodLabel(order.method)}
        </div>
        <span class="status-badge-tag ${cur.badge}">${cur.label}</span>
        <div style="margin-top:0.6rem;font-size:0.82rem;color:var(--text-soft);">${itemsText}</div>
      `;

      statusTimeline.innerHTML = flow.map((s, i) => {
        let cls = '';
        if (i < order.statusIndex) cls = 'done';
        else if (i === order.statusIndex) cls = 'current';
        const hist = order.history.find(h => h.index === i);
        const time = hist ? formatDateTime(hist.at) : '';
        return `
          <div class="timeline-item ${cls}">
            <div class="timeline-dot"></div>
            <div class="timeline-label">${s.label}</div>
            ${time ? `<div class="timeline-time">${time}</div>` : ''}
          </div>
        `;
      }).join('');

      statusNotFound.classList.remove('show');
      statusResult.classList.add('show');

      const advBtn = document.getElementById('advanceStatusBtn');
      if (!advBtn) { /* ok */ }
      else if (isSupabaseReady() && !adminLoggedIn) {
        advBtn.style.display = 'none';
      } else if (order.statusIndex === ORDER_CANCELLED_INDEX) {
        advBtn.style.display = 'none';
      } else if (order.statusIndex >= flow.length - 1) {
        advBtn.style.display = 'none';
      } else {
        advBtn.style.display = 'inline-flex';
      }
    }

    async function doTrack() {
      const q = trackInput.value.trim();
      document.getElementById('errTrack').classList.toggle('show', !q);
      if (!q) return;

      let found = findOrders(q);
      if (!found.length && isSupabaseReady() && typeof RachaweiStoreApi.lookupOrdersRemote === 'function') {
        try {
          const remote = await RachaweiStoreApi.lookupOrdersRemote(q);
          if (remote.ok && Array.isArray(remote.orders) && remote.orders.length) {
            found = remote.orders;
            remote.orders.forEach((ro) => {
              const idx = orders.findIndex((x) => x.id === ro.id);
              if (idx >= 0) {
                orders[idx] = { ...orders[idx], ...ro, paymentSlip: orders[idx].paymentSlip || null };
              } else {
                orders.unshift(ro);
              }
            });
            saveOrders();
          }
        } catch (e) {
          console.warn('lookupOrdersRemote failed', e);
        }
      }
      if (found.length === 0) {
        statusResult.classList.remove('show');
        statusNotFound.classList.add('show');
        currentTrackOrder = null;
        return;
      }
      renderStatus(found[0]);
    }

    trackBtn.addEventListener('click', () => { void doTrack(); });
    trackInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void doTrack();
    });

    document.getElementById('advanceStatusBtn').addEventListener('click', () => {
      if (!currentTrackOrder) return;
      // Production: only admin may advance status (customers track read-only)
      if (isSupabaseReady() && !adminLoggedIn) {
        showToast('สถานะออเดอร์อัปเดตโดยร้านเท่านั้น — รีเฟรชเพื่อดูสถานะล่าสุด');
        return;
      }
      const flow = getFlow(currentTrackOrder);
      if (currentTrackOrder.statusIndex >= flow.length - 1) return;
      currentTrackOrder.statusIndex += 1;
      currentTrackOrder.history.push({
        index: currentTrackOrder.statusIndex,
        at: Date.now()
      });
      renderStatus(currentTrackOrder);
      showToast('อัปเดตสถานะแล้ว ✓');
    });

    // ========== PRINT SHIPPING LABEL ==========
    const SENDER = {
      name: 'ร้านราชาหวายสุรินทร์',
      address: '126 หมู่ 4 บ้านบุทม\nตำบลเมืองที อำเภอเมือง\nจังหวัดสุรินทร์ 32000',
      phone: '081-470-7089'
    };

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/\n/g, '<br>');
    }

    /** Escape for HTML attribute / inline JS string contexts (no <br> rewrite). */
    function escapeAttr(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    /** Probe / seed order ids — never auto-mutate in tests; extra confirm in UI. */
    const PROTECTED_TEST_ORDER_IDS = Object.freeze([
      'RW-TEST-DIRECT',
      'RW-DIRECT-SHOULD-FAIL',
    ]);

    function isProtectedTestOrder(id) {
      const raw = String(id || '').trim().toUpperCase();
      if (!raw) return false;
      return PROTECTED_TEST_ORDER_IDS.some((p) => raw === p || raw.startsWith(`${p}-`) || raw.startsWith(`${p}_`));
    }

    function printShippingLabel(order) {
      if (!order) {
        showToast('ไม่พบข้อมูลออเดอร์');
        return;
      }
      if (!order.address) {
        showToast('ไม่มีที่อยู่จัดส่ง');
        return;
      }

      const itemsList = (order.items || [])
        .map(i => `${i.name} × ${i.qty}`)
        .join(', ');

      const html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>ใบปะหน้า ${order.id}</title>
  <style>
    @page { size: A5 portrait; margin: 8mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Sarabun', 'Tahoma', 'Segoe UI', sans-serif;
      color: #1a1a1a;
      padding: 0;
      background: #fff;
    }
    .sheet {
      width: 100%;
      max-width: 148mm;
      margin: 0 auto;
      border: 2px solid #222;
      padding: 10mm 8mm;
    }
    .header {
      text-align: center;
      border-bottom: 2px solid #222;
      padding-bottom: 6px;
      margin-bottom: 10px;
    }
    .header h1 {
      font-size: 16pt;
      font-weight: 700;
      letter-spacing: 0.05em;
    }
    .header .sub {
      font-size: 9pt;
      margin-top: 2px;
    }
    .meta {
      display: flex;
      justify-content: space-between;
      font-size: 9pt;
      margin-bottom: 10px;
      gap: 8px;
    }
    .box {
      border: 1.5px solid #333;
      border-radius: 4px;
      padding: 8px 10px;
      margin-bottom: 10px;
      page-break-inside: avoid;
    }
    .box-title {
      font-size: 9pt;
      font-weight: 700;
      background: #222;
      color: #fff;
      display: inline-block;
      padding: 2px 8px;
      margin: -8px 0 8px -10px;
      border-radius: 4px 0 4px 0;
    }
    .role {
      font-size: 8pt;
      color: #555;
      margin-bottom: 2px;
    }
    .name {
      font-size: 13pt;
      font-weight: 700;
      margin-bottom: 4px;
    }
    .addr {
      font-size: 11pt;
      line-height: 1.45;
      margin-bottom: 4px;
      white-space: pre-line;
    }
    .phone {
      font-size: 10pt;
      margin-top: 4px;
    }
    .items {
      font-size: 9pt;
      border-top: 1px dashed #999;
      margin-top: 8px;
      padding-top: 6px;
    }
    .footer {
      margin-top: 12px;
      font-size: 8pt;
      color: #555;
      display: flex;
      justify-content: space-between;
      border-top: 1px solid #ccc;
      padding-top: 6px;
    }
    .barcode {
      text-align: center;
      font-family: 'Courier New', monospace;
      font-size: 12pt;
      letter-spacing: 0.15em;
      font-weight: 700;
      margin: 8px 0 4px;
      padding: 6px;
      border: 1px dashed #666;
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .no-print { display: none !important; }
    }
    .no-print {
      text-align: center;
      margin: 12px;
    }
    .no-print button {
      font-family: inherit;
      font-size: 14px;
      padding: 10px 20px;
      margin: 0 6px;
      cursor: pointer;
      border-radius: 8px;
      border: 1px solid #5c4033;
      background: #5c4033;
      color: #fff;
    }
    .no-print button.secondary {
      background: #fff;
      color: #5c4033;
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button onclick="window.print()">🖨️ พิมพ์ใบปะหน้า</button>
    <button class="secondary" onclick="window.close()">ปิดหน้าต่าง</button>
  </div>
  <div class="sheet">
    <div class="header">
      <h1>ใบปะหน้าพัสดุ</h1>
      <div class="sub">ร้านราชาหวายสุรินทร์ · งานหัตถกรรมหวายบ้านบุทม</div>
    </div>
    <div class="meta">
      <div>เลขที่ออเดอร์: <strong>${escapeHtml(order.id)}</strong></div>
      <div>วันที่: ${formatDateTime(order.createdAt)}</div>
    </div>
    <div class="barcode">${escapeHtml(order.id)}</div>

    <div class="box">
      <div class="box-title">ผู้ส่ง (FROM)</div>
      <div class="role">ต้นทาง</div>
      <div class="name">${escapeHtml(SENDER.name)}</div>
      <div class="addr">${escapeHtml(SENDER.address)}</div>
      <div class="phone">โทร. ${escapeHtml(SENDER.phone)}</div>
    </div>

    <div class="box">
      <div class="box-title">ผู้รับ (TO)</div>
      <div class="role">ปลายทาง</div>
      <div class="name">${escapeHtml(order.name)}</div>
      <div class="addr">${escapeHtml(order.address)}</div>
      <div class="phone">โทร. ${escapeHtml(order.phoneDisplay || order.phone)}</div>
      ${order.note ? `<div class="items">หมายเหตุ: ${escapeHtml(order.note)}</div>` : ''}
    </div>

    <div class="items">
      <strong>รายการ:</strong> ${escapeHtml(itemsList || '-')}<br>
      <strong>ยอดประมาณ:</strong> ${formatPrice(order.total || 0)} · ${escapeHtml(methodLabel(order.method))}
    </div>
    <div class="footer">
      <span>กรุณาจัดการด้วยความระมัดระวัง</span>
      <span>www · ราชาหวายสุรินทร์</span>
    </div>
  </div>
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 300);
    };
  <\/script>
</body>
</html>`;

      const w = window.open('', '_blank', 'width=700,height=900');
      if (!w) {
        showToast('กรุณาอนุญาตป๊อปอัปเพื่อพิมพ์ใบปะหน้า');
        return;
      }
      w.document.open();
      w.document.write(html);
      w.document.close();
    }

    // Shipping-label print is admin-only (see adminPrintOrder). No customer UI buttons.

    // ========== ADMIN PANEL ==========
    let adminLoggedIn = false;
    let adminTab = 'dash';
    let adminOrdersError = null;
    let adminOrdersSource = null;
    let adminOrdersLoading = false;
    let adminOrderQuery = '';
    let adminOrderStatusFilter = 'all';
    let adminOrderSlipFilter = 'all';
    let adminOrderDateFrom = '';
    let editingProductId = null;
    let nextProductId = Math.max(...products.map(p => p.id), 0) + 1;

    const categoryMap = {
      basket: 'ตะกร้าหวาย',
      chair: 'เก้าอี้หวาย',
      home: 'ของใช้ในบ้าน',
      gift: 'ชุดของขวัญ',
    };

    const categoryReverseMap = {
      basket: 'basket',
      chair: 'chair',
      home: 'home',
      gift: 'gift',
      'ตะกร้าหวาย': 'basket',
      'เก้าอี้หวาย': 'chair',
      'ของใช้ในบ้าน': 'home',
      'ชุดของขวัญ': 'gift',
      'ของขวัญ': 'gift',
      'กระเช้า': 'gift',
    };

    const PRODUCT_IMPORT_HEADERS = [
      'ชื่อสินค้า',
      'ราคา',
      'หมวดหมู่',
      'รายละเอียดสั้น',
      'รายละเอียดเต็ม',
      'ป้าย',
      'อีโมจิ',
      'ลิงก์รูป',
    ];

    function normalizeImportHeader(value) {
      return String(value || '')
        .replace(/^\uFEFF/, '')
        .replace(/\*$/, '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '');
    }

    const PRODUCT_IMPORT_ALIASES = {
      'ชื่อสินค้า': 'name',
      name: 'name',
      'ราคา': 'price',
      price: 'price',
      'หมวดหมู่': 'cat',
      cat: 'cat',
      category: 'cat',
      'รายละเอียดสั้น': 'desc',
      desc: 'desc',
      'รายละเอียดเต็ม': 'detail',
      detail: 'detail',
      'ป้าย': 'badge',
      badge: 'badge',
      'อีโมจิ': 'emoji',
      emoji: 'emoji',
      'ลิงก์รูป': 'images',
      images: 'images',
      'ลิงก์รูปภาพ': 'images',
      imageurls: 'images',
    };

    function parseCsvText(text) {
      const rows = [];
      let row = [];
      let cell = '';
      let inQuotes = false;
      const src = String(text || '').replace(/^\uFEFF/, '');
      for (let i = 0; i < src.length; i++) {
        const c = src[i];
        const next = src[i + 1];
        if (inQuotes) {
          if (c === '"' && next === '"') {
            cell += '"';
            i++;
          } else if (c === '"') {
            inQuotes = false;
          } else {
            cell += c;
          }
        } else if (c === '"') {
          inQuotes = true;
        } else if (c === ',') {
          row.push(cell);
          cell = '';
        } else if (c === '\r' && next === '\n') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
          i++;
        } else if (c === '\n' || c === '\r') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += c;
        }
      }
      if (cell.length || row.length) {
        row.push(cell);
        rows.push(row);
      }
      return rows.filter((r) => r.some((v) => String(v || '').trim()));
    }

    function csvEscape(value) {
      const s = String(value ?? '');
      if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    }

    function buildProductImportTemplateRows() {
      return [
        PRODUCT_IMPORT_HEADERS.map((h, i) => (i < 2 ? `${h}*` : h)),
        [
          'ตะกร้าหวายทรงกลม 2 ชั้น',
          '550',
          'ตะกร้าหวาย',
          'กลม 2 ชั้น พิเศษ สานมือ',
          'เหมาะใส่ของใช้ในบ้าน ของฝาก หรือตั้งโชว์',
          'ขายดี',
          '🧺',
          '',
        ],
        [
          'เก้าอี้หวายพักผ่อน',
          '1290',
          'เก้าอี้หวาย',
          'นั่งสบาย โครงแข็ง',
          'รายละเอียดเพิ่มเติม ขนาด วัสดุ วิธีดูแล',
          '',
          '🪑',
          'https://example.com/photo1.jpg|https://example.com/photo2.jpg',
        ],
        [
          'ที่รองจานหวาย',
          '180',
          'ของใช้ในบ้าน',
          'ลายสานสวย ใช้บนโต๊ะอาหาร',
          '',
          'ใหม่',
          '🏡',
          '',
        ],
      ];
    }

    function rowsToCsv(rows) {
      return rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
    }

    function downloadProductImportTemplate() {
      const rows = buildProductImportTemplateRows();
      const csv = '\uFEFF' + rowsToCsv(rows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'rachawei-sanpham-template.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('ดาวน์โหลดเทมเพลตแล้ว — เปิดด้วย Excel แล้วกรอกข้อมูล');
    }

    function exportProductsToCsv() {
      const rows = [
        PRODUCT_IMPORT_HEADERS,
        ...products.map((p) => [
          p.name || '',
          p.price ?? '',
          categoryMap[p.cat] || p.cat || '',
          p.desc || '',
          p.detail || '',
          p.badge || '',
          p.emoji || '',
          getProductImages(p).join('|'),
        ]),
      ];
      const csv = '\uFEFF' + rowsToCsv(rows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'rachawei-sanpham-export.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('ส่งออกรายการสินค้าเป็น CSV แล้ว');
    }

    let sheetJsPromise = null;
    function loadSheetJs() {
      if (window.XLSX) return Promise.resolve(window.XLSX);
      if (sheetJsPromise) return sheetJsPromise;
      sheetJsPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
        script.async = true;
        script.onload = () => resolve(window.XLSX);
        script.onerror = () => reject(new Error('โหลดตัวอ่าน Excel ไม่สำเร็จ'));
        document.head.appendChild(script);
      });
      return sheetJsPromise;
    }

    async function readSpreadsheetRows(file) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (ext === 'csv' || ext === 'txt') {
        const text = await file.text();
        return parseCsvText(text);
      }
      if (ext === 'xlsx' || ext === 'xls') {
        const XLSX = await loadSheetJs();
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) return [];
        const sheet = wb.Sheets[sheetName];
        return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
      }
      throw new Error('รองรับไฟล์ CSV หรือ Excel (.xlsx, .xls) เท่านั้น');
    }

    function mapImportRow(row, headerMap) {
      const data = {};
      row.forEach((value, index) => {
        const key = headerMap[index];
        if (!key) return;
        data[key] = String(value ?? '').trim();
      });
      return data;
    }

    function parseImportImageUrls(raw) {
      if (!raw) return [];
      return raw
        .split(/[|;,]/)
        .map((s) => s.trim())
        .filter((s) => s.startsWith('http'))
        .slice(0, MAX_PRODUCT_IMAGES);
    }

    function resolveImportCategory(raw) {
      const key = String(raw || '').trim();
      if (!key) return 'basket';
      return categoryReverseMap[key] || categoryReverseMap[key.toLowerCase()] || 'basket';
    }

    function parseProductImportRows(rows) {
      if (!rows.length) {
        return { items: [], errors: ['ไฟล์ว่างหรือไม่มีข้อมูล'] };
      }

      const headerRowIndex = rows.findIndex((row) =>
        row.some((cell) => {
          const norm = normalizeImportHeader(cell);
          return norm.includes('ชื่อสินค้า') || norm === 'name';
        })
      );
      if (headerRowIndex < 0) {
        return { items: [], errors: ['ไม่พบหัวคอลัมน์ "ชื่อสินค้า" ในไฟล์'] };
      }

      const headerMap = rows[headerRowIndex].map((cell) => {
        const norm = normalizeImportHeader(cell);
        return PRODUCT_IMPORT_ALIASES[norm] || PRODUCT_IMPORT_ALIASES[cell.trim()] || null;
      });

      const items = [];
      const errors = [];

      for (let i = headerRowIndex + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || !row.some((v) => String(v || '').trim())) continue;

        const data = mapImportRow(row, headerMap);
        const name = data.name || '';
        const priceRaw = (data.price || '').replace(/[^\d.]/g, '');
        const price = parseFloat(priceRaw);

        if (!name) {
          errors.push(`แถว ${i + 1}: ไม่มีชื่อสินค้า — ข้าม`);
          continue;
        }
        if (!priceRaw || isNaN(price) || price < 0) {
          errors.push(`แถว ${i + 1}: ราคา "${data.price || ''}" ไม่ถูกต้อง — ข้าม`);
          continue;
        }

        const cat = resolveImportCategory(data.cat);
        const images = parseImportImageUrls(data.images);
        items.push({
          name,
          price,
          cat,
          category: categoryMap[cat] || cat,
          desc: data.desc || '',
          detail: data.detail || '',
          badge: data.badge || null,
          emoji: data.emoji || '🧺',
          images,
          image: images[0] || null,
        });
      }

      return { items, errors };
    }

    async function previewProductImport(file) {
      const rows = await readSpreadsheetRows(file);
      return parseProductImportRows(rows);
    }

    async function applyProductImport(items, mode) {
      if (!items.length) return { added: 0, updated: 0, ok: false, error: 'empty' };

      const gate = requireAdminCloudReady('สินค้า');
      if (!gate.ok) {
        return { added: 0, updated: 0, ok: false, error: gate.reason, message: gate.message };
      }

      const prevSnapshot = JSON.parse(JSON.stringify(products));
      const prevNextId = nextProductId;
      const prevCart = cart.slice();

      if (mode === 'replace') {
        products.length = 0;
      }

      let added = 0;
      const newIds = [];
      items.forEach((item) => {
        const id = nextProductId++;
        products.push({
          id,
          name: item.name,
          price: item.price,
          cat: item.cat,
          category: item.category,
          desc: item.desc,
          detail: item.detail,
          badge: item.badge,
          emoji: item.emoji,
          images: item.images,
          image: item.image,
        });
        newIds.push(id);
        added++;
      });

      nextProductId = Math.max(...products.map((p) => p.id), 0) + 1;
      const validIds = new Set(products.map((p) => p.id));
      cart = cart.filter((c) => validIds.has(c.id));

      const remote = await syncProductsToSupabase(mode === 'replace' ? undefined : newIds);
      const outcome = describeCloudSaveResult(remote, 'สินค้า');
      if (!outcome.ok) {
        products.length = 0;
        prevSnapshot.forEach((p) => products.push(p));
        nextProductId = prevNextId;
        cart = prevCart;
        saveCart();
        updateBadge();
        renderProducts(document.querySelector('.filter-btn.active')?.dataset.filter || 'all');
        return { added: 0, updated: 0, ok: false, error: remote?.reason || 'remote_error', message: outcome.message };
      }

      await persistAll();
      rememberStorefrontProducts();
      saveCart();
      updateBadge();
      renderProducts(document.querySelector('.filter-btn.active')?.dataset.filter || 'all');
      return { added, updated: 0, ok: true, message: outcome.message };
    }

    const adminOverlay = document.getElementById('adminOverlay');
    const adminContent = document.getElementById('adminContent');
    const adminLoginView = document.getElementById('adminLoginView');
    const adminMainView = document.getElementById('adminMainView');

    /** PIN typed by user — validate from this state, never from password-dot visuals. */
    let adminPinState = '';
    /** Frozen at panel open so late Supabase init cannot switch the login path mid-entry. */
    let adminAuthUiMode = 'local'; // 'local' | 'supabase'
    let storeAppReady = false;
    let pendingAdminOpen = false;
    const ADMIN_EMAIL_LS_KEY = 'rachawei_admin_email';

    function getAdminPinStateValue() {
      return String(adminPinState ?? '').trim();
    }

    function isAdminPinLongEnough(pin) {
      return String(pin ?? '').trim().length >= 4;
    }

    function isAdminPasswordLongEnough(password) {
      // Supabase Auth default minimum is 6
      return String(password ?? '').length >= 6;
    }

    function getAdminEmailValue() {
      return String(document.getElementById('adminEmail')?.value || '').trim().toLowerCase();
    }

    function isAdminEmailValid(email) {
      const e = String(email || '').trim();
      return e.length >= 5 && e.includes('@') && !/@example\.com$/i.test(e);
    }

    function rememberAdminEmail(email) {
      try {
        if (email) localStorage.setItem(ADMIN_EMAIL_LS_KEY, email);
      } catch (_) { /* ignore */ }
    }

    function loadRememberedAdminEmail() {
      try {
        return String(localStorage.getItem(ADMIN_EMAIL_LS_KEY) || '').trim();
      } catch (_) {
        return '';
      }
    }

    function syncAdminPinControls() {
      const pin = getAdminPinStateValue();
      const btn = document.getElementById('adminLoginBtn');
      const err = document.getElementById('errAdminPin');

      if (adminAuthUiMode === 'supabase') {
        const email = getAdminEmailValue();
        const ready = isAdminEmailValid(email) && isAdminPasswordLongEnough(pin);
        if (btn) btn.disabled = !ready;
        if (err) {
          if (/@example\.com$/i.test(email)) {
            err.textContent = 'ห้ามใช้อีเมลตัวอย่าง — กรอกอีเมลจริงของเจ้าของร้านใน Supabase Auth';
            err.classList.add('show');
          } else if (ready) {
            err.classList.remove('show');
          }
        }
        return;
      }

      const longEnough = isAdminPinLongEnough(pin);
      if (btn) btn.disabled = !longEnough;
      if (!err) return;

      if (!hasAdminPinConfigured()) {
        err.textContent = 'กรุณาตั้งรหัสอย่างน้อย 4 หลัก';
        if (longEnough) err.classList.remove('show');
        else if (pin.length > 0) err.classList.add('show');
        else err.classList.remove('show');
        return;
      }

      if (longEnough) err.classList.remove('show');
    }

    function setAdminPinState(next, { syncInput = false } = {}) {
      adminPinState = String(next ?? '');
      if (syncInput) {
        const pinInput = document.getElementById('adminPin');
        if (pinInput && pinInput.value !== adminPinState) pinInput.value = adminPinState;
      }
      syncAdminPinControls();
    }

    function captureAdminPinFromInput(el) {
      // Read the real .value from the field into state (iOS/Safari input + change).
      setAdminPinState(el ? el.value : '', { syncInput: false });
    }

    function refreshAdminLoginView() {
      const title = document.getElementById('adminLoginTitle');
      const hint = document.getElementById('adminLoginHint');
      const btn = document.getElementById('adminLoginBtn');
      const err = document.getElementById('errAdminPin');
      const emailGroup = document.getElementById('adminEmailGroup');
      const pinLabel = document.getElementById('adminPinLabel');
      const pinInput = document.getElementById('adminPin');
      const supabaseMode = adminAuthUiMode === 'supabase';

      if (emailGroup) emailGroup.style.display = supabaseMode ? 'block' : 'none';
      if (pinLabel) pinLabel.textContent = supabaseMode ? 'รหัสผ่าน (Supabase Auth)' : 'รหัสผ่าน';
      if (pinInput) {
        pinInput.maxLength = supabaseMode ? 72 : 12;
        pinInput.placeholder = supabaseMode ? 'รหัสผ่านบัญชีเจ้าของร้าน' : '••••';
        pinInput.setAttribute('inputmode', supabaseMode ? 'text' : 'numeric');
        if (supabaseMode) pinInput.removeAttribute('pattern');
        else pinInput.setAttribute('pattern', '[0-9]*');
        pinInput.setAttribute('autocomplete', supabaseMode ? 'current-password' : 'one-time-code');
      }

      if (supabaseMode) {
        if (title) title.textContent = 'เข้าสู่ระบบหลังร้าน';
        if (hint) {
          hint.innerHTML =
            'เข้าด้วยบัญชีเจ้าของร้านจาก <strong>Supabase Auth</strong><br>' +
            '<small>ต้องถูกเพิ่มใน <code>store_admins</code> แล้วเท่านั้น — <strong>ไม่มีสิทธิ์แอดมินอัตโนมัติ</strong>จากการสมัครครั้งแรก<br>' +
            'เพิ่มสิทธิ์ด้วย <code>store_link_admin_by_email</code> ใน SQL Editor หรือ <code>/api/store-admin-bootstrap</code></small>';
        }
        if (btn) btn.textContent = 'เข้าสู่ระบบ';
        if (err) err.textContent = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
        const emailEl = document.getElementById('adminEmail');
        if (emailEl && !emailEl.value) {
          const remembered = loadRememberedAdminEmail();
          if (remembered && !/@example\.com$/i.test(remembered)) emailEl.value = remembered;
        }
        syncAdminPinControls();
        return;
      }

      const setup = hasAdminPinConfigured();
      if (title) title.textContent = setup ? 'เข้าสู่ระบบหลังร้าน' : 'ตั้งรหัสหลังร้านครั้งแรก';
      if (hint) {
        hint.innerHTML = setup
          ? 'รหัสผ่านสำหรับเจ้าของร้าน<br><small>โหมดท้องถิ่น (ยังไม่ตั้ง VITE_SUPABASE_*) — เข้าผ่านลิงก์ #admin</small>'
          : 'ยังไม่มีรหัสในเครื่องนี้ — ตั้งรหัส 4 หลักขึ้นไป (เก็บเฉพาะเบราว์เซอร์นี้)';
      }
      if (btn) btn.textContent = setup ? 'เข้าสู่ระบบ' : 'บันทึกรหัสและเข้าใช้งาน';
      if (err) err.textContent = setup ? 'รหัสผ่านไม่ถูกต้อง' : 'กรุณาตั้งรหัสอย่างน้อย 4 หลัก';
      syncAdminPinControls();
    }

    async function restoreAdminSession() {
      if (!isSupabaseReady()) return;
      try {
        const session = await RachaweiStoreApi.getSession();
        if (!session) return;
        const access = await RachaweiStoreApi.ensureAdminAccess();
        if (!access.ok) {
          await RachaweiStoreApi.signOut();
          adminLoggedIn = false;
          return;
        }
        adminLoggedIn = true;
        const label = document.getElementById('adminUserLabel');
        if (label && session.user?.email) {
          label.textContent = session.user.email;
          rememberAdminEmail(session.user.email);
        }
        await refreshAdminOrdersFromSupabase();
      } catch (e) {
        console.warn('restore admin session failed', e);
      }
    }

    async function refreshAdminOrdersFromSupabase() {
      if (!adminLoggedIn) {
        return { ok: false, skipped: true };
      }

      if (!isSupabaseReady()) {
        adminOrdersError =
          'Supabase ยังไม่พร้อม — Dashboard แสดงเฉพาะออเดอร์ในเครื่องนี้ ไม่ใช่ข้อมูลคลาวด์';
        adminOrdersSource = 'local';
        // ลอง init อีกครั้งเผื่อ runtime /api/store-config พร้อมแล้ว
        try {
          if (typeof RachaweiStoreApi !== 'undefined') {
            await RachaweiStoreApi.init();
            if (RachaweiStoreApi.isConfigured()) {
              // fall through to cloud path below by recursion once
              return refreshAdminOrdersFromSupabase();
            }
          }
        } catch (_) { /* keep local warning */ }
        return { ok: false, error: adminOrdersError, source: 'local' };
      }

      adminOrdersLoading = true;
      try {
        const result = await RachaweiStoreApi.fetchOrdersForAdmin();
        if (result && result.ok && Array.isArray(result.orders)) {
          orders = result.orders;
          adminOrdersError = null;
          adminOrdersSource = result.source || 'supabase';
          saveOrders();
          return { ok: true, count: orders.length, source: adminOrdersSource };
        }
        adminOrdersError =
          (result && result.error) ||
          'อ่านออเดอร์จาก Supabase ไม่สำเร็จ — ไม่แสดง 0 แทนข้อมูลจริง';
        adminOrdersSource = (result && result.source) || 'error';
        return { ok: false, error: adminOrdersError, source: adminOrdersSource };
      } catch (e) {
        adminOrdersError = `โหลดออเดอร์จาก Supabase ไม่สำเร็จ: ${e?.message || e}`;
        adminOrdersSource = 'exception';
        console.warn(adminOrdersError, e);
        return { ok: false, error: adminOrdersError, source: 'exception' };
      } finally {
        adminOrdersLoading = false;
      }
    }

    function adminOrdersStatusBannerHtml() {
      if (adminOrdersLoading) {
        return `<div class="admin-sync-banner admin-sync-banner--info">กำลังโหลดออเดอร์จาก Supabase…</div>`;
      }
      if (!isSupabaseReady()) {
        return `<div class="admin-sync-banner admin-sync-banner--error" role="alert">
          <strong>ยังไม่เชื่อมต่อ Supabase</strong><br>
          Dashboard ด้านล่างเป็นออเดอร์ในเครื่องนี้เท่านั้น — ลูกค้าคนอื่นสั่งซื้อแล้ว Admin จะไม่เห็น<br>
          ตั้ง <code>VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co</code> และ
          <code>VITE_SUPABASE_ANON_KEY</code> คนละค่าใน Vercel แล้ว Redeploy
          <div style="margin-top:0.55rem;">
            <button type="button" class="btn btn-outline btn-xs" id="adminRetryOrdersBtn">ตรวจการเชื่อมต่ออีกครั้ง</button>
          </div>
        </div>`;
      }
      if (adminOrdersError) {
        return `<div class="admin-sync-banner admin-sync-banner--error" role="alert">
          <strong>อ่านออเดอร์จากคลาวด์ไม่สำเร็จ</strong><br>
          ${escapeHtml(adminOrdersError)}
          <div style="margin-top:0.55rem;">
            <button type="button" class="btn btn-outline btn-xs" id="adminRetryOrdersBtn">ลองโหลดใหม่</button>
          </div>
        </div>`;
      }
      if (adminLoggedIn && adminOrdersSource) {
        return `<div class="admin-sync-banner admin-sync-banner--ok">
          ข้อมูลออเดอร์จาก Supabase (${escapeHtml(String(adminOrdersSource))}) · สถิติคำนวณจาก store_orders จริง
          <button type="button" class="btn btn-outline btn-xs" id="adminRetryOrdersBtn" style="margin-left:0.5rem;">รีเฟรช</button>
        </div>`;
      }
      return '';
    }

    function bindAdminOrdersRetry() {
      document.getElementById('adminRetryOrdersBtn')?.addEventListener('click', () => {
        void (async () => {
          await refreshAdminOrdersFromSupabase();
          renderAdminTab(adminTab);
        })();
      });
    }

    function openAdminPanel() {
      if (!storeAppReady) {
        pendingAdminOpen = true;
        adminOverlay.classList.add('open');
        return;
      }
      pendingAdminOpen = false;
      adminOverlay.classList.add('open');
      if (adminLoggedIn) {
        showAdminMain();
      } else {
        adminLoginView.style.display = 'block';
        adminMainView.style.display = 'none';
        // Freeze auth UI mode at open so async Supabase init cannot flip the path under the user.
        adminAuthUiMode = isSupabaseReady() ? 'supabase' : 'local';
        setAdminPinState('', { syncInput: true });
        const emailEl = document.getElementById('adminEmail');
        if (emailEl) {
          const remembered = loadRememberedAdminEmail();
          emailEl.value = emailEl.value || remembered || '';
          if (/@example\.com$/i.test(emailEl.value)) emailEl.value = '';
        }
        const errEl = document.getElementById('errAdminPin');
        if (errEl) errEl.classList.remove('show');
        refreshAdminLoginView();
      }
    }

    document.getElementById('adminOpenBtn')?.addEventListener('click', openAdminPanel);

    document.getElementById('adminCloseBtn').addEventListener('click', () => {
      adminOverlay.classList.remove('open');
    });
    adminOverlay.addEventListener('click', (e) => {
      if (e.target === adminOverlay) adminOverlay.classList.remove('open');
    });

    document.getElementById('adminLoginBtn').addEventListener('click', () => { void doAdminLogin(); });
    const adminPinEl = document.getElementById('adminPin');
    if (adminPinEl) {
      const onPinLive = (e) => captureAdminPinFromInput(e.target);
      adminPinEl.addEventListener('input', onPinLive);
      adminPinEl.addEventListener('change', onPinLive);
      adminPinEl.addEventListener('keyup', onPinLive);
      adminPinEl.addEventListener('paste', (e) => {
        // After paste, read the updated value on next tick (Safari-safe).
        setTimeout(() => captureAdminPinFromInput(e.target), 0);
      });
      adminPinEl.addEventListener('keydown', (e) => {
        captureAdminPinFromInput(e.target);
        if (e.key === 'Enter' && isAdminPinLongEnough(getAdminPinStateValue())) {
          void doAdminLogin();
        }
      });
    }
    document.getElementById('adminEmail')?.addEventListener('input', () => syncAdminPinControls());
    document.getElementById('adminEmail')?.addEventListener('change', () => syncAdminPinControls());
    document.getElementById('adminEmail')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const ready =
          adminAuthUiMode === 'supabase'
            ? isAdminEmailValid(getAdminEmailValue()) && isAdminPasswordLongEnough(getAdminPinStateValue())
            : isAdminPinLongEnough(getAdminPinStateValue());
        if (ready) void doAdminLogin();
      }
    });
    document.getElementById('adminLogoutBtn')?.addEventListener('click', () => { void doAdminLogout(); });
    document.getElementById('adminTopLogoutBtn')?.addEventListener('click', () => { void doAdminLogout(); });

    async function doAdminLogout() {
      if (isSupabaseReady()) await RachaweiStoreApi.signOut();
      adminLoggedIn = false;
      const topLogout = document.getElementById('adminTopLogoutBtn');
      if (topLogout) topLogout.style.display = 'none';
      const label = document.getElementById('adminUserLabel');
      if (label) label.textContent = 'ราชาหวายสุรินทร์';
      adminLoginView.style.display = 'block';
      adminMainView.style.display = 'none';
      showToast('ออกจากระบบแล้ว');
      adminAuthUiMode = isSupabaseReady() ? 'supabase' : 'local';
      setAdminPinState('', { syncInput: true });
      refreshAdminLoginView();
    }

    async function doAdminLogin() {
      const pinInput = document.getElementById('adminPin');
      if (pinInput) captureAdminPinFromInput(pinInput);
      const pin = getAdminPinStateValue();
      const errEl = document.getElementById('errAdminPin');
      const btn = document.getElementById('adminLoginBtn');

      // Use frozen UI mode from panel open — do not re-read live isSupabaseReady().
      if (adminAuthUiMode === 'supabase') {
        const email = getAdminEmailValue();
        if (!isAdminEmailValid(email)) {
          if (errEl) {
            errEl.textContent =
              /@example\.com$/i.test(email)
                ? 'ห้ามใช้อีเมลตัวอย่าง — กรอกอีเมลจริงของเจ้าของร้านใน Supabase Auth'
                : 'กรุณากรอกอีเมลเจ้าของร้านให้ถูกต้อง';
            errEl.classList.add('show');
          }
          return;
        }
        if (!isAdminPasswordLongEnough(pin)) {
          if (errEl) {
            errEl.textContent = 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร';
            errEl.classList.add('show');
          }
          if (btn) btn.disabled = true;
          return;
        }
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'กำลังเข้าสู่ระบบ…';
        }
        try {
          const result = await RachaweiStoreApi.signIn(email, pin);
          if (!result.ok) {
            if (errEl) {
              errEl.textContent = result.message || 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
              errEl.classList.add('show');
            }
            return;
          }
          const access = await RachaweiStoreApi.ensureAdminAccess();
          if (!access.ok) {
            await RachaweiStoreApi.signOut();
            if (errEl) {
              errEl.textContent =
                access.message ||
                'บัญชีนี้ไม่มีสิทธิ์แอดมิน — ต้องอยู่ในตาราง store_admins';
              errEl.classList.add('show');
            }
            return;
          }
          rememberAdminEmail(email);
          adminLoggedIn = true;
          if (errEl) errEl.classList.remove('show');
          const label = document.getElementById('adminUserLabel');
          if (label) label.textContent = email;
          await refreshAdminOrdersFromSupabase();
          showAdminMain();
          showToast('เข้าสู่ระบบหลังร้านแล้ว ✓');
        } catch (e) {
          if (errEl) {
            errEl.textContent = 'เข้าสู่ระบบไม่สำเร็จ — ลองใหม่อีกครั้ง';
            errEl.classList.add('show');
          }
        } finally {
          if (btn) {
            btn.textContent = 'เข้าสู่ระบบ';
            syncAdminPinControls();
          }
        }
        return;
      }

      if (!isAdminPinLongEnough(pin)) {
        if (errEl) {
          if (!hasAdminPinConfigured()) {
            errEl.textContent = 'กรุณาตั้งรหัสอย่างน้อย 4 หลัก';
          } else {
            errEl.textContent = 'รหัสผ่านไม่ถูกต้อง';
          }
          errEl.classList.add('show');
        }
        if (btn) btn.disabled = true;
        return;
      }

      if (!hasAdminPinConfigured()) {
        // Local PIN bootstrap only (no Supabase) — never claim cloud save success
        SHOP_CONFIG.adminPinHash = hashAdminPin(pin);
        if (dbReady) {
          try {
            await idbSet('shopSettings', {
              shopName: SHOP_CONFIG.shopName,
              shopSub: SHOP_CONFIG.shopSub,
              phoneDisplay: SHOP_CONFIG.phoneDisplay,
              phoneTel: SHOP_CONFIG.phoneTel,
              lineUrl: SHOP_CONFIG.lineUrl,
              facebookUrl: SHOP_CONFIG.facebookUrl,
              addressHtml: SHOP_CONFIG.addressHtml,
              mapUrl: SHOP_CONFIG.mapUrl,
              adminPinHash: getAdminPinHash(),
              promoMin: SHOP_CONFIG.promoMin,
              promoDiscount: SHOP_CONFIG.promoDiscount,
              shippingFee: SHOP_CONFIG.shippingFee,
              freeShippingMin: SHOP_CONFIG.freeShippingMin,
              bankName: SHOP_CONFIG.bankName,
              bankAccountName: SHOP_CONFIG.bankAccountName,
              promptPayNo: SHOP_CONFIG.promptPayNo,
              bankAccountNo: SHOP_CONFIG.bankAccountNo,
              bankNote: SHOP_CONFIG.bankNote,
              heroImages: Array.isArray(SHOP_CONFIG.heroImages) ? SHOP_CONFIG.heroImages : [],
              storefrontPhotos: Array.isArray(SHOP_CONFIG.storefrontPhotos) ? SHOP_CONFIG.storefrontPhotos : [],
              content: SHOP_CONFIG.content || null,
            });
          } catch (e) { console.warn(e); }
        }
        adminLoggedIn = true;
        if (errEl) errEl.classList.remove('show');
        showAdminMain();
        showToast('ตั้งรหัสหลังร้านแล้ว (โหมดท้องถิ่น) — การบันทึกข้อมูลร้านต้องเชื่อม Supabase');
        return;
      }
      if (verifyAdminPin(pin)) {
        adminLoggedIn = true;
        if (errEl) errEl.classList.remove('show');
        showAdminMain();
        showToast('เข้าสู่ระบบหลังร้านแล้ว ✓');
      } else {
        if (errEl) {
          errEl.textContent = 'รหัสผ่านไม่ถูกต้อง';
          errEl.classList.add('show');
        }
      }
    }

    function showAdminMain() {
      adminLoginView.style.display = 'none';
      adminMainView.style.display = 'flex';
      const topLogout = document.getElementById('adminTopLogoutBtn');
      if (topLogout) topLogout.style.display = 'inline-flex';
      renderAdminTab(adminTab);
    }

    document.querySelectorAll('.admin-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        adminTab = tab.dataset.tab;
        editingProductId = null;
        editingVideoId = null;
        renderAdminTab(adminTab);
      });
    });

    function renderAdminTab(tab) {
      if (tab === 'dash') {
        void (async () => {
          adminContent.innerHTML = '<div class="empty-admin">กำลังโหลดแดชบอร์ด…</div>';
          setAdminSaveStatus('saving', 'กำลังโหลดภาพรวม…');
          await refreshAdminOrdersFromSupabase();
          if (typeof RachaweiStoreApi?.fetchVideosForAdmin === 'function' && isSupabaseReady() && adminLoggedIn) {
            try {
              const vids = await RachaweiStoreApi.fetchVideosForAdmin();
              if (vids.ok && Array.isArray(vids.videos)) {
                shopVideos = vids.videos;
                saveShopVideos({ syncRemote: false });
              }
            } catch (_) { /* keep local */ }
          }
          renderAdminDash();
          setAdminSaveStatus(null);
        })();
      } else if (tab === 'products') renderAdminProducts();
      else if (tab === 'categories') renderAdminCategories();
      else if (tab === 'media') renderAdminMedia();
      else if (tab === 'videos') {
        void (async () => {
          adminContent.innerHTML = '<div class="empty-admin">กำลังโหลดวิดีโอ…</div>';
          if (typeof RachaweiStoreApi?.fetchVideosForAdmin === 'function' && isSupabaseReady() && adminLoggedIn) {
            const vids = await RachaweiStoreApi.fetchVideosForAdmin();
            if (vids.ok && Array.isArray(vids.videos)) {
              shopVideos = vids.videos;
              await saveShopVideos({ syncRemote: false });
            }
          }
          renderAdminVideos();
        })();
      }
      else if (tab === 'orders') {
        void (async () => {
          adminContent.innerHTML = '<div class="empty-admin">กำลังโหลดออเดอร์จาก Supabase…</div>';
          await refreshAdminOrdersFromSupabase();
          renderAdminOrders();
        })();
      }
      else if (tab === 'content') {
        if (typeof renderAdminFrontContent === 'function') renderAdminFrontContent();
        else document.getElementById('adminContent').innerHTML = '<p>โหลดแท็บเนื้อหาไม่สำเร็จ</p>';
      }
      else if (tab === 'banners') renderAdminBanners();
      else if (tab === 'customers') renderAdminCustomers();
      else if (tab === 'settings') renderAdminSettings();
    }

    async function saveShopSettings(partial) {
      setAdminSaveStatus('saving', 'กำลังบันทึกขึ้น Supabase…');
      const gate = requireAdminCloudReady('การตั้งค่า/เนื้อหา');
      if (!gate.ok) {
        setAdminSaveStatus('error', gate.message);
        showToast(gate.message);
        return { ok: false, error: gate.reason, localOnly: true };
      }

      const prevSnapshot = {
        shopName: SHOP_CONFIG.shopName,
        shopSub: SHOP_CONFIG.shopSub,
        phoneDisplay: SHOP_CONFIG.phoneDisplay,
        phoneTel: SHOP_CONFIG.phoneTel,
        lineUrl: SHOP_CONFIG.lineUrl,
        facebookUrl: SHOP_CONFIG.facebookUrl,
        addressHtml: SHOP_CONFIG.addressHtml,
        mapUrl: SHOP_CONFIG.mapUrl,
        adminPinHash: getAdminPinHash(),
        promoMin: SHOP_CONFIG.promoMin,
        promoDiscount: SHOP_CONFIG.promoDiscount,
        shippingFee: SHOP_CONFIG.shippingFee,
        freeShippingMin: SHOP_CONFIG.freeShippingMin,
        bankName: SHOP_CONFIG.bankName,
        bankAccountName: SHOP_CONFIG.bankAccountName,
        promptPayNo: SHOP_CONFIG.promptPayNo,
        bankAccountNo: SHOP_CONFIG.bankAccountNo,
        bankNote: SHOP_CONFIG.bankNote,
        heroImages: Array.isArray(SHOP_CONFIG.heroImages) ? SHOP_CONFIG.heroImages.slice() : [],
        storefrontPhotos: Array.isArray(SHOP_CONFIG.storefrontPhotos)
          ? SHOP_CONFIG.storefrontPhotos.map((p) => (p && typeof p === 'object' ? { ...p } : p))
          : [],
        content: SHOP_CONFIG.content
          ? (typeof mergeStoreContent === 'function'
            ? mergeStoreContent(SHOP_CONFIG.content)
            : JSON.parse(JSON.stringify(SHOP_CONFIG.content)))
          : null,
      };

      Object.assign(SHOP_CONFIG, partial);
      if (partial && partial.content && typeof mergeStoreContent === 'function') {
        SHOP_CONFIG.content = mergeStoreContent(partial.content);
      }
      if (partial && partial.codFee != null) {
        const n = Number(partial.codFee);
        SHOP_CONFIG.codFee = Number.isFinite(n) && n > 0 ? n : 0;
        const contentNext = typeof mergeStoreContent === 'function'
          ? mergeStoreContent(SHOP_CONFIG.content || {})
          : { ...(SHOP_CONFIG.content || {}) };
        contentNext.fulfillment = {
          ...(contentNext.fulfillment || {}),
          codFee: SHOP_CONFIG.codFee,
        };
        SHOP_CONFIG.content = contentNext;
      }
      const toSave = {
        shopName: SHOP_CONFIG.shopName,
        shopSub: SHOP_CONFIG.shopSub,
        phoneDisplay: SHOP_CONFIG.phoneDisplay,
        phoneTel: SHOP_CONFIG.phoneTel,
        lineUrl: SHOP_CONFIG.lineUrl,
        facebookUrl: SHOP_CONFIG.facebookUrl,
        addressHtml: SHOP_CONFIG.addressHtml,
        mapUrl: SHOP_CONFIG.mapUrl,
        adminPinHash: getAdminPinHash(),
        promoMin: SHOP_CONFIG.promoMin,
        promoDiscount: SHOP_CONFIG.promoDiscount,
        shippingFee: SHOP_CONFIG.shippingFee,
        freeShippingMin: SHOP_CONFIG.freeShippingMin,
        bankName: SHOP_CONFIG.bankName,
        bankAccountName: SHOP_CONFIG.bankAccountName,
        promptPayNo: SHOP_CONFIG.promptPayNo,
        bankAccountNo: SHOP_CONFIG.bankAccountNo,
        bankNote: SHOP_CONFIG.bankNote,
        heroImages: Array.isArray(SHOP_CONFIG.heroImages) ? SHOP_CONFIG.heroImages : [],
        storefrontPhotos: Array.isArray(SHOP_CONFIG.storefrontPhotos) ? SHOP_CONFIG.storefrontPhotos : [],
        content: SHOP_CONFIG.content || null
      };

      const remote = await RachaweiStoreApi.saveShopSettingsRemote(toSave);
      const outcome = describeCloudSaveResult(remote, 'การตั้งค่า/เนื้อหา');
      if (!outcome.ok) {
        Object.assign(SHOP_CONFIG, prevSnapshot);
        if (prevSnapshot.content && typeof mergeStoreContent === 'function') {
          SHOP_CONFIG.content = mergeStoreContent(prevSnapshot.content);
        }
        applyShopConfig();
        renderPopularCats();
        refreshHeroSlides();
        setAdminSaveStatus('error', outcome.message);
        showToast(outcome.message);
        return { ok: false, error: remote?.error || remote?.reason || outcome.reason, localOnly: true };
      }

      applyShopConfig();
      renderPopularCats();
      refreshHeroSlides();
      rememberStorefrontShop();
      if (dbReady) {
        try {
          await idbSet('shopSettings', toSave);
        } catch (e) { console.warn(e); }
      }
      setAdminSaveStatus('ok', outcome.message);
      showToast(outcome.message);
      return { ok: true };
    }

    function renderAdminSettings() {
      const c = SHOP_CONFIG;
      const el = document.getElementById('adminContent');
      const heroImages = Array.isArray(c.heroImages) ? c.heroImages.filter(Boolean) : [];
      window._heroImagesDraft = heroImages.slice();

      el.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        <div class="admin-section-title">ตั้งค่าร้าน (แก้ไขได้ตลอด)</div>
        <p style="font-size:0.85rem;color:var(--text-soft);margin-bottom:1rem;line-height:1.55;">
          ค่าเหล่านี้แสดงบนหน้าร้านทันทีหลังบันทึก ·
          ${isSupabaseReady() && adminLoggedIn
            ? 'โหมดคลาวด์: บันทึกจะซิงก์ขึ้น <code>store_shop_settings</code> ให้ลูกค้าทุกคนเห็น'
            : '<strong style="color:#a93226;">ถ้ายังไม่เชื่อมต่อหรือยังไม่ login การบันทึกจะอยู่แค่เครื่องนี้ — ไม่ขึ้นฐานข้อมูล</strong>'}
        </p>
        <div style="display:grid;gap:0.75rem;max-width:560px;">
          <label style="font-size:0.82rem;font-weight:600;">ชื่อร้าน
            <input class="admin-input" id="setShopName" value="${escapeHtml(c.shopName||'')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">คำโปรยใต้ชื่อร้าน
            <input class="admin-input" id="setShopSub" value="${escapeHtml(c.shopSub||'')}" placeholder="เช่น งานหัตถกรรมจักสานหวายบ้านบุทม" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">เบอร์แสดงผล
            <input class="admin-input" id="setPhoneDisplay" value="${escapeHtml(c.phoneDisplay||'')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">เบอร์โทร (รูปแบบ +66…)
            <input class="admin-input" id="setPhoneTel" value="${escapeHtml(c.phoneTel||'')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">ลิงก์ LINE Official Account
            <input class="admin-input" id="setLine" value="${escapeHtml(c.lineUrl||'')}" placeholder="https://line.me/..." style="width:100%;margin-top:0.25rem;"></label>
          <p style="font-size:0.78rem;color:var(--text-soft);margin:0;line-height:1.45;">
            ใช้กับปุ่ม «สั่งซื้อทาง LINE» บนหน้ารายละเอียดสินค้า — ใส่เฉพาะ URL จริงของร้าน (เช่น line.me) ห้ามใส่ลิงก์ปลอม
            ถ้าเว้นว่าง ปุ่มสั่งซื้อทาง LINE จะไม่แสดง
          </p>
          <label style="font-size:0.82rem;font-weight:600;">ลิงก์ Facebook
            <input class="admin-input" id="setFb" value="${escapeHtml(c.facebookUrl||'')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">ที่อยู่ (รองรับ HTML ขึ้นบรรทัดใหม่ด้วย &lt;br&gt;)
            <textarea class="admin-input" id="setAddress" rows="3" style="width:100%;margin-top:0.25rem;">${escapeHtml(c.addressHtml||'')}</textarea></label>
          <label style="font-size:0.82rem;font-weight:600;">ลิงก์ Google Maps
            <input class="admin-input" id="setMapUrl" value="${escapeHtml(c.mapUrl||'')}" placeholder="https://maps.app.goo.gl/..." style="width:100%;margin-top:0.25rem;"></label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.6rem;">
            <label style="font-size:0.82rem;font-weight:600;">โปร ยอดขั้นต่ำ (บาท)
              <input class="admin-input" type="number" id="setPromoMin" value="${c.promoMin||0}" style="width:100%;margin-top:0.25rem;"></label>
            <label style="font-size:0.82rem;font-weight:600;">ส่วนลด (บาท)
              <input class="admin-input" type="number" id="setPromoDisc" value="${c.promoDiscount||0}" style="width:100%;margin-top:0.25rem;"></label>
          </div>
          <p style="font-size:0.78rem;color:var(--text-soft);margin:0;line-height:1.45;">
            ตัวเลขโปรใช้คำนวณ Checkout — แก้ข้อความ/เปิดปิดแถบโปรได้ที่แท็บ <strong>แบนเนอร์ → แถบโปรโมชัน</strong>
          </p>
          <label style="font-size:0.82rem;font-weight:600;">ค่าจัดส่งมาตรฐาน (บาท / ชิ้น)
            <input class="admin-input" type="number" id="setShippingFee" value="${c.shippingFee ?? 100}" min="0" step="10" style="width:100%;margin-top:0.25rem;">
          </label>
          <p style="font-size:0.78rem;color:var(--text-soft);margin:0;line-height:1.45;">
            คิดจากจำนวนชิ้นในตะกร้า เช่น 100×3 = 300 บาท — <strong>ไม่ถูกส่งฟรีอัตโนมัติ</strong>
            เงื่อนไขส่งฟรีใส่เป็นข้อความด้านล่างให้ลูกค้าอ่านเท่านั้น
          </p>
          <label style="font-size:0.82rem;font-weight:600;">ระยะเวลาจัดส่ง (ข้อความจริงจากร้าน)
            <input class="admin-input" id="setShippingEta" value="${escapeHtml(c.shippingEta || '')}" placeholder="เช่น 3–5 วันทำการ หลังยืนยันชำระเงิน" style="width:100%;margin-top:0.25rem;">
          </label>
          <label style="font-size:0.82rem;font-weight:600;">บริษัทขนส่ง
            <input class="admin-input" id="setShippingCarrier" value="${escapeHtml(c.shippingCarrier || '')}" placeholder="เช่น Kerry / Flash / ไปรษณีย์" style="width:100%;margin-top:0.25rem;">
          </label>
          <label style="font-size:0.82rem;font-weight:600;">เงื่อนไขส่งฟรี (ข้อความ — ไม่เปลี่ยนอัตราต่อชิ้น)
            <textarea class="admin-input" id="setFreeShippingNote" rows="2" placeholder="ว่างไว้ถ้ายังไม่มีเงื่อนไขจริง" style="width:100%;margin-top:0.25rem;">${escapeHtml(c.freeShippingNote || '')}</textarea>
          </label>
          <label style="font-size:0.82rem;font-weight:600;">ค่าธรรมเนียมปลายทาง COD (บาท)
            <input class="admin-input" type="number" id="setCodFee" value="${c.codFee ?? 0}" min="0" step="10" style="width:100%;margin-top:0.25rem;">
          </label>
          <p style="font-size:0.78rem;color:var(--text-soft);margin:0;line-height:1.45;">
            ใส่ 0 หรือว่าง = ไม่มีค่าธรรมเนียม — จะแจ้งลูกค้าก่อนยืนยันออเดอร์เมื่อเลือก COD เท่านั้น (แยกจากค่าจัดส่งชัดเจน)
          </p>
          <input type="hidden" id="setFreeShippingMin" value="${c.freeShippingMin || 0}" />
          <p style="font-size:0.78rem;color:var(--text-soft);margin:0;line-height:1.45;">ค่าจัดส่งต่อชิ้นใช้ทั้งหน้าร้านและตอนสร้างออเดอร์บนเซิร์ฟเวอร์</p>
          <label style="font-size:0.82rem;font-weight:600;">ธนาคาร
            <input class="admin-input" id="setBankName" value="${escapeHtml(c.bankName||'')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">ชื่อบัญชี
            <input class="admin-input" id="setBankAccName" value="${escapeHtml(c.bankAccountName||'')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">พร้อมเพย์ (เบอร์/เลข)
            <input class="admin-input" id="setPromptPayNo" value="${escapeHtml(c.promptPayNo || c.phoneDisplay || '')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">เลขบัญชีธนาคาร
            <input class="admin-input" id="setBankAccNo" value="${escapeHtml(c.bankAccountNo || '')}" placeholder="แยกจากพร้อมเพย์" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">หมายเหตุการโอน
            <input class="admin-input" id="setBankNote" value="${escapeHtml(c.bankNote||'')}" style="width:100%;margin-top:0.25rem;"></label>
          <label style="font-size:0.82rem;font-weight:600;">รหัสหลังร้าน (PIN ใหม่)
            <input class="admin-input" type="password" id="setAdminPin" placeholder="เว้นว่าง = ไม่เปลี่ยน" autocomplete="new-password" style="width:100%;margin-top:0.25rem;"></label>

          <div class="admin-section-title" style="margin-top:0.5rem;">ภาพพื้นหลังหน้าแรก</div>
          <p style="font-size:0.82rem;color:var(--text-soft);margin:0;line-height:1.5;">
            อัปโหลดรูปเพื่อสไลด์พื้นหลังฮีโร่ (แนะนำแนวนอน 1–8 รูป) เรียงลำดับ/ลบได้ แล้วกดบันทึกตั้งค่า
          </p>
          <div id="heroImageList" class="hero-admin-list"></div>
          <label class="btn btn-outline btn-sm" style="justify-content:center;cursor:pointer;">
            ➕ เพิ่มภาพพื้นหลัง
            <input type="file" id="heroImageUpload" accept="image/*" multiple hidden />
          </label>
          <button type="button" class="btn btn-outline btn-sm" id="btnResetHeroImages" style="justify-content:center;">รีเซ็ตภาพพื้นหลังเป็นค่าเริ่มต้น</button>

          <button type="button" class="btn btn-primary" id="btnSaveShopSettings" style="justify-content:center;">💾 บันทึกตั้งค่า</button>
        </div>
        <hr style="margin:1.4rem 0;border:none;border-top:1px solid rgba(196,164,132,0.35);">
        <div class="admin-section-title">ทำให้สินค้าถาวรบนเซิร์ฟเวอร์</div>
        <p style="font-size:0.85rem;color:var(--text-soft);margin-bottom:0.75rem;line-height:1.55;">
          สินค้าที่แก้ในหลังร้านเห็นเฉพาะเครื่องนี้ หากต้องการให้ลูกค้าทุกคนเห็นรายการเดียวกัน
          ให้กดส่งออก แล้วนำไฟล์ไปใส่ในโค้ดตอน deploy รอบถัดไป หรือเก็บเป็นสำรอง
        </p>
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;">
          <button type="button" class="btn btn-outline btn-sm" id="btnExportProductsJson">⬇️ ส่งออกสินค้า (JSON)</button>
          <button type="button" class="btn btn-outline btn-sm" id="btnResetProductsDefault">รีเซ็ตสินค้าเป็นค่าเริ่มต้น</button>
        </div>
      `;

      function paintHeroList() {
        const list = document.getElementById('heroImageList');
        if (!list) return;
        const imgs = window._heroImagesDraft || [];
        if (!imgs.length) {
          list.innerHTML = '<p style="font-size:0.82rem;color:var(--text-soft);margin:0;">ยังไม่มีภาพ — จะใช้ภาพโปรโมชันเริ่มต้น</p>';
          return;
        }
        list.innerHTML = imgs.map((src, i) => `
          <div class="hero-admin-item" data-index="${i}">
            <img src="${src}" alt="พื้นหลัง ${i + 1}" />
            <div class="hero-admin-item__actions">
              <button type="button" class="btn btn-outline btn-sm" data-hero-up ${i === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="btn btn-outline btn-sm" data-hero-down ${i === imgs.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="btn btn-outline btn-sm" data-hero-del>ลบ</button>
            </div>
          </div>
        `).join('');

        list.querySelectorAll('.hero-admin-item').forEach((row) => {
          const idx = Number(row.dataset.index);
          row.querySelector('[data-hero-up]')?.addEventListener('click', () => {
            if (idx <= 0) return;
            const arr = window._heroImagesDraft;
            [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
            paintHeroList();
          });
          row.querySelector('[data-hero-down]')?.addEventListener('click', () => {
            const arr = window._heroImagesDraft;
            if (idx >= arr.length - 1) return;
            [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
            paintHeroList();
          });
          row.querySelector('[data-hero-del]')?.addEventListener('click', () => {
            window._heroImagesDraft.splice(idx, 1);
            paintHeroList();
          });
        });
      }

      paintHeroList();

      document.getElementById('heroImageUpload').onchange = async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        for (const file of files) {
          if (window._heroImagesDraft.length >= 10) {
            showToast('ใส่ได้สูงสุด 10 รูป');
            break;
          }
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
            const compressed = await compressImage(dataUrl, 1400, 0.78);
            window._heroImagesDraft.push(compressed);
          } catch (err) {
            console.warn(err);
            showToast('อัปโหลดรูปไม่สำเร็จ');
          }
        }
        paintHeroList();
      };

      document.getElementById('btnResetHeroImages').onclick = () => {
        window._heroImagesDraft = [
          '/images/promo/usage-shopping.png',
          '/images/promo/usage-market.png',
          '/images/promo/usage-community.png',
          '/images/promo/usage-decor.png',
          '/images/promo/usage-temple.png'
        ];
        paintHeroList();
        showToast('ตั้งภาพพื้นหลังกลับเป็นค่าเริ่มต้นแล้ว (อย่าลืมกดบันทึก)');
      };

      document.getElementById('btnSaveShopSettings').onclick = () => {
        const phoneDisplay = document.getElementById('setPhoneDisplay').value.trim();
        let phoneTel = document.getElementById('setPhoneTel').value.trim();
        if (!phoneTel && phoneDisplay) {
          const digits = phoneDisplay.replace(/\D/g, '');
          phoneTel = digits.startsWith('0') ? '+66' + digits.slice(1) : (digits ? '+' + digits : SHOP_CONFIG.phoneTel);
        }
        const nextPin = document.getElementById('setAdminPin').value.trim();
        if (nextPin && !isAdminPinLongEnough(nextPin)) {
          alert('รหัสผ่านต้องมีอย่างน้อย 4 หลัก');
          return;
        }
        const shippingEta = document.getElementById('setShippingEta')?.value.trim() || '';
        const shippingCarrier = document.getElementById('setShippingCarrier')?.value.trim() || '';
        const freeShippingNote = document.getElementById('setFreeShippingNote')?.value.trim() || '';
        const codFeeRaw = document.getElementById('setCodFee')?.value;
        const codFee = Math.max(0, Number(codFeeRaw) || 0);
        const lineUrlRaw = document.getElementById('setLine').value.trim();
        const contentNext = typeof mergeStoreContent === 'function'
          ? mergeStoreContent(SHOP_CONFIG.content || {})
          : { ...(SHOP_CONFIG.content || {}) };
        contentNext.fulfillment = {
          ...(contentNext.fulfillment || {}),
          eta: shippingEta,
          carrier: shippingCarrier,
          freeNote: freeShippingNote,
          codFee,
        };
        const settingsPatch = {
          shopName: document.getElementById('setShopName').value.trim() || SHOP_CONFIG.shopName,
          shopSub: document.getElementById('setShopSub')?.value.trim() || SHOP_CONFIG.shopSub || '',
          phoneDisplay: phoneDisplay || SHOP_CONFIG.phoneDisplay,
          phoneTel: phoneTel || SHOP_CONFIG.phoneTel,
          lineUrl: lineUrlRaw,
          facebookUrl: document.getElementById('setFb').value.trim() || SHOP_CONFIG.facebookUrl,
          addressHtml: document.getElementById('setAddress').value.trim() || SHOP_CONFIG.addressHtml,
          mapUrl: document.getElementById('setMapUrl').value.trim() || SHOP_CONFIG.mapUrl,
          promoMin: Number(document.getElementById('setPromoMin').value) || 0,
          promoDiscount: Number(document.getElementById('setPromoDisc').value) || 0,
          shippingFee: Math.max(0, Number(document.getElementById('setShippingFee').value) || 0),
          freeShippingMin: Math.max(0, Number(document.getElementById('setFreeShippingMin')?.value) || 0),
          shippingEta,
          shippingCarrier,
          freeShippingNote,
          codFee,
          bankName: document.getElementById('setBankName').value.trim(),
          bankAccountName: document.getElementById('setBankAccName').value.trim(),
          promptPayNo: document.getElementById('setPromptPayNo').value.trim(),
          bankAccountNo: document.getElementById('setBankAccNo').value.trim(),
          bankNote: document.getElementById('setBankNote').value.trim(),
          heroImages: (window._heroImagesDraft || []).slice(0, 10),
          content: contentNext,
        };
        if (nextPin) settingsPatch.adminPinHash = hashAdminPin(nextPin);
        void (async () => {
          await saveShopSettings(settingsPatch);
          refreshHeroSlides();
        })();
      };

      document.getElementById('btnExportProductsJson').onclick = () => {
        const blob = new Blob([JSON.stringify(products, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'rachawei-products.json';
        a.click();
        URL.revokeObjectURL(a.href);
        showToast('ดาวน์โหลดไฟล์สินค้าแล้ว');
      };

      document.getElementById('btnResetProductsDefault').onclick = async () => {
        if (isSupabaseReady()) {
          showToast('โหมดคลาวด์: ห้ามรีเซ็ตทับสินค้าบน Supabase — แก้ทีละรายการจากแท็บสินค้า');
          return;
        }
        if (!confirm('รีเซ็ตสินค้ากลับเป็นรายการเริ่มต้นในไฟล์เว็บ?')) return;
        products = JSON.parse(JSON.stringify(DEFAULT_PRODUCTS));
        await saveProducts();
        renderProducts();
        showToast('รีเซ็ตสินค้าแล้ว');
      };
    }

    // ========== BACKUP ENCRYPTION (AES-GCM + PBKDF2) ==========
    function bufToB64(buf) {
      const bytes = new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s);
    }

    function b64ToBuf(b64) {
      const s = atob(b64);
      const bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
      return bytes.buffer;
    }

    async function deriveKey(password, salt) {
      const enc = new TextEncoder();
      const baseKey = await crypto.subtle.importKey(
        'raw',
        enc.encode(password),
        'PBKDF2',
        false,
        ['deriveKey']
      );
      return crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    }

    async function encryptBackupPayload(payload, password) {
      if (!window.crypto || !crypto.subtle) {
        throw new Error('เบราว์เซอร์ไม่รองรับการเข้ารหัส');
      }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await deriveKey(password, salt);
      const plain = new TextEncoder().encode(JSON.stringify(payload));
      const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
      return {
        app: 'rachawei-surin',
        encrypted: true,
        version: 2,
        algo: 'AES-GCM-256',
        kdf: 'PBKDF2-SHA256-120000',
        exportedAt: new Date().toISOString(),
        salt: bufToB64(salt),
        iv: bufToB64(iv),
        data: bufToB64(cipher)
      };
    }

    async function decryptBackupFile(obj, password) {
      if (!obj || !obj.encrypted || !obj.data || !obj.salt || !obj.iv) {
        throw new Error('ไม่ใช่ไฟล์สำรองที่เข้ารหัส');
      }
      if (!window.crypto || !crypto.subtle) {
        throw new Error('เบราว์เซอร์ไม่รองรับการถอดรหัส');
      }
      const salt = new Uint8Array(b64ToBuf(obj.salt));
      const iv = new Uint8Array(b64ToBuf(obj.iv));
      const key = await deriveKey(password, salt);
      try {
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          key,
          b64ToBuf(obj.data)
        );
        return JSON.parse(new TextDecoder().decode(plainBuf));
      } catch (e) {
        throw new Error('รหัสผ่านไม่ถูกต้อง หรือไฟล์เสียหาย');
      }
    }

    function buildBackupPayload() {
      return {
        app: 'rachawei-surin',
        version: 1,
        exportedAt: new Date().toISOString(),
        products,
        shopVideos,
        orders,
        cart,
        orderSeq
      };
    }

    function askBackupPassword(mode) {
      // mode: 'export' | 'import'
      const title = mode === 'export' ? 'ตั้งรหัสผ่านไฟล์สำรอง' : 'ใส่รหัสผ่านไฟล์สำรอง';
      const hint = mode === 'export'
        ? 'รหัสนี้ใช้เปิดไฟล์สำรองในภายหลัง อย่าลืมรหัสผ่าน'
        : 'ใส่รหัสผ่านที่ใช้ตอนดาวน์โหลดไฟล์สำรอง';
      const p1 = prompt(`${title}\n\n${hint}`);
      if (p1 === null) return null;
      if (!p1 || p1.length < 4) {
        alert('รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร');
        return null;
      }
      if (mode === 'export') {
        const p2 = prompt('ยืนยันรหัสผ่านอีกครั้ง');
        if (p2 === null) return null;
        if (p1 !== p2) {
          alert('รหัสผ่านไม่ตรงกัน');
          return null;
        }
      }
      return p1;
    }

    async function downloadBackup() {
      try {
        if (!window.crypto || !crypto.subtle) {
          showToast('เบราว์เซอร์นี้ไม่รองรับการเข้ารหัส');
          return;
        }
        const password = askBackupPassword('export');
        if (!password) return;

        showToast('กำลังเข้ารหัสข้อมูล...');
        const payload = buildBackupPayload();
        const encrypted = await encryptBackupPayload(payload, password);
        const json = JSON.stringify(encrypted, null, 2);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const d = new Date();
        const stamp = `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}-${String(d.getHours()).padStart(2,'0')}${String(d.getMinutes()).padStart(2,'0')}`;
        a.href = url;
        a.download = `rachawei-backup-${stamp}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        const sizeKB = Math.round(json.length / 1024);
        showToast(`ดาวน์โหลดไฟล์เข้ารหัสแล้ว (~${sizeKB} KB) 🔒`);
      } catch (e) {
        showToast('สำรองข้อมูลไม่สำเร็จ');
        console.warn(e);
      }
    }

    function applyBackupData(data) {
      if (!data || data.app !== 'rachawei-surin') {
        throw new Error('ไฟล์ไม่ใช่ไฟล์สำรองของราชาหวายสุรินทร์');
      }
      if (!Array.isArray(data.products)) {
        throw new Error('ไฟล์สำรองไม่มีข้อมูลสินค้า');
      }
      products = data.products;
      shopVideos = Array.isArray(data.shopVideos) ? data.shopVideos : shopVideos;
      orders = Array.isArray(data.orders) ? data.orders : [];
      cart = Array.isArray(data.cart) ? data.cart : [];
      orderSeq = typeof data.orderSeq === 'number' ? data.orderSeq : 1;
      nextProductId = Math.max(...products.map(p => p.id), 0) + 1;
      nextVideoId = Math.max(...shopVideos.map((v) => v.id), 0) + 1;
      persistAll();
      renderProducts(document.querySelector('.filter-btn.active')?.dataset.filter || 'all');
      renderShopVideos();
      updateBadge();
    }

    function importBackupFile(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const obj = JSON.parse(reader.result);

          // Encrypted backup (v2)
          if (obj.encrypted) {
            const password = askBackupPassword('import');
            if (!password) return;
            showToast('กำลังถอดรหัส...');
            const data = await decryptBackupFile(obj, password);
            applyBackupData(data);
            showToast('กู้คืนข้อมูลสำเร็จ ✓ 🔓');
            renderAdminDash();
            return;
          }

          // Legacy plain backup (v1) — still accepted
          if (obj.app === 'rachawei-surin' && Array.isArray(obj.products)) {
            if (!confirm('ไฟล์นี้ไม่ได้เข้ารหัส ต้องการนำเข้าหรือไม่?')) return;
            applyBackupData(obj);
            showToast('กู้คืนข้อมูลสำเร็จ ✓');
            renderAdminDash();
            return;
          }

          throw new Error('รูปแบบไฟล์ไม่ถูกต้อง');
        } catch (e) {
          showToast(e.message || 'ไฟล์สำรองไม่ถูกต้อง');
          console.warn(e);
        }
      };
      reader.onerror = () => showToast('อ่านไฟล์ไม่สำเร็จ');
      reader.readAsText(file, 'UTF-8');
    }

    function resetToDefault() {
      if (!confirm('ล้างข้อมูลทั้งหมดแล้วกลับเป็นสินค้าเริ่มต้น?\n(แนะนำให้สำรองข้อมูลก่อน)')) return;
      products = DEFAULT_PRODUCTS.map(p => ({ ...p }));
      shopVideos = (typeof DEFAULT_SHOP_VIDEOS !== 'undefined' ? DEFAULT_SHOP_VIDEOS : []).map((v) => ({ ...v }));
      orders = [];
      cart = [];
      orderSeq = 1;
      nextProductId = Math.max(...products.map(p => p.id), 0) + 1;
      nextVideoId = Math.max(...shopVideos.map((v) => v.id), 0) + 1;
      persistAll();
      renderProducts();
      renderShopVideos();
      updateBadge();
      showToast('รีเซ็ตข้อมูลแล้ว');
      renderAdminDash();
    }

    function jumpAdminTab(tab) {
      const btn = document.querySelector(`.admin-tab[data-tab="${tab}"]`);
      if (btn) btn.click();
      else {
        adminTab = tab;
        document.querySelectorAll('.admin-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
        renderAdminTab(tab);
      }
    }

    function renderAdminDash() {
      const cloudMode = isSupabaseReady();
      const statsBlocked = Boolean(adminOrdersError) && cloudMode;
      const totalSales = statsBlocked ? null : orders.reduce((s, o) => s + (Number(o.total) || 0), 0);
      const pending = statsBlocked
        ? null
        : orders.filter((o) => {
            if (o.statusIndex === ORDER_CANCELLED_INDEX) return false;
            if (o.statusIndex >= 4) return false;
            if (paymentNeedsSlip(o.method) && !o.paymentSlip && o.statusIndex === 0) return true;
            return o.statusIndex < 2;
          }).length;
      const orderCount = statsBlocked ? null : orders.length;
      const activeProducts = products.filter((p) => (p.status || 'active') !== 'hidden').length;
      const storageLabel = cloudMode
        ? (adminOrdersError
          ? 'Supabase อ่านออเดอร์ไม่ได้'
          : 'เชื่อมต่อ Supabase แล้ว')
        : (dbReady ? 'โหมดท้องถิ่น (IndexedDB)' : 'หน่วยความจำชั่วคราว');

      const fmtStat = (v) => (v == null ? '—' : String(v));
      const fmtMoney = (v) => (v == null ? '—' : formatPrice(v));

      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        ${adminOrdersStatusBannerHtml()}
        <div class="admin-dash-hero">
          <h3>${escapeHtml(SHOP_CONFIG.shopName || 'ราชาหวายสุรินทร์')}</h3>
          <p>${escapeHtml(SHOP_CONFIG.shopSub || 'จัดการหน้าร้าน · สินค้า · ออเดอร์')} · ${storageLabel}</p>
        </div>

        <div class="admin-stats">
          <div class="stat-card"><div class="num">${activeProducts}</div><div class="lbl">สินค้าเผยแพร่</div></div>
          <div class="stat-card"><div class="num">${shopVideos.length}</div><div class="lbl">วิดีโอ</div></div>
          <div class="stat-card"><div class="num">${fmtStat(orderCount)}</div><div class="lbl">ออเดอร์</div></div>
          <div class="stat-card"><div class="num">${fmtStat(pending)}</div><div class="lbl">รอดำเนินการ</div></div>
          <div class="stat-card"><div class="num">${fmtMoney(totalSales)}</div><div class="lbl">ยอดรวม</div></div>
        </div>

        <div class="admin-section-title"><span>ไปยังเมนูจัดการ</span></div>
        <div class="admin-quick-nav">
          <button type="button" class="admin-quick-nav__btn" data-jump="products"><span>สินค้า</span><small>เพิ่ม แก้ไข ปิดการขาย</small></button>
          <button type="button" class="admin-quick-nav__btn" data-jump="orders"><span>ออเดอร์</span><small>รายละเอียด สถานะ สลิป</small></button>
          <button type="button" class="admin-quick-nav__btn" data-jump="banners"><span>แบนเนอร์</span><small>ภาพปกและข้อความฮีโร่</small></button>
          <button type="button" class="admin-quick-nav__btn" data-jump="content"><span>เนื้อหาหน้าแรก</span><small>ข้อความ รีวิว เรื่องราว</small></button>
          <button type="button" class="admin-quick-nav__btn" data-jump="media"><span>รูปภาพและสื่อ</span><small>ภาพหน้าร้าน / รีวิว</small></button>
          <button type="button" class="admin-quick-nav__btn" data-jump="settings"><span>ตั้งค่าร้าน</span><small>ติดต่อ โปร ชำระเงิน</small></button>
        </div>

        <div class="admin-section-title">ออเดอร์ล่าสุด</div>
        ${statsBlocked
          ? '<div class="empty-admin">ไม่สามารถแสดงออเดอร์ได้จนกว่าจะเชื่อมต่อ Supabase สำเร็จ<br><small>กด «ลองโหลดใหม่» ด้านบนหลังแก้ env / RLS</small></div>'
          : (orders.length === 0
            ? '<div class="empty-admin">ยังไม่มีออเดอร์ในระบบ<br><small>เมื่อลูกค้าสั่งซื้อ จะแสดงที่นี่</small></div>'
            : `
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead>
                <tr><th>เลขที่</th><th>ลูกค้า</th><th>ยอด</th><th>สถานะ</th></tr>
              </thead>
              <tbody>
                ${orders.slice(0, 6).map((o) => {
                  const flow = o.method === 'cod' ? COD_FLOW : STATUS_FLOW;
                  const st = flow[o.statusIndex] || flow[0];
                  return `<tr>
                    <td><strong>${escapeHtml(o.id)}</strong></td>
                    <td>${escapeHtml(o.name)}<br><small>${escapeHtml(o.phoneDisplay || '')}</small></td>
                    <td>${formatPrice(o.total)}</td>
                    <td><span class="status-badge-tag ${st.badge}">${st.label}</span></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div class="admin-actions" style="margin-top:0.75rem;">
            <button type="button" class="btn btn-outline btn-sm" data-jump="orders">ดูออเดอร์ทั้งหมด</button>
          </div>
        `)}

        <details class="admin-form-card" style="margin-top:1.2rem;">
          <summary style="cursor:pointer;font-weight:700;color:var(--rattan-deep);">สำรองและกู้คืนข้อมูล</summary>
          <p style="font-size:0.85rem;color:var(--text-soft);margin:0.7rem 0 0.9rem;line-height:1.5;">
            ไฟล์สำรองเข้ารหัส AES-256 · ใช้เมื่อย้ายเครื่องหรือสำรองฉุกเฉิน
          </p>
          <div class="admin-actions" style="flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" id="backupExportBtn">ดาวน์โหลดไฟล์เข้ารหัส</button>
            <button class="btn btn-outline btn-sm" id="backupImportBtn">นำเข้าไฟล์สำรอง</button>
            <button class="btn btn-outline btn-sm" id="backupResetBtn" style="color:#c0392b;border-color:#e8b4b4;">รีเซ็ตข้อมูลท้องถิ่น</button>
          </div>
          <input type="file" id="backupFileInput" accept=".json,application/json" style="display:none;" />
        </details>
      `;

      bindAdminOrdersRetry();
      adminContent.querySelectorAll('[data-jump]').forEach((btn) => {
        btn.addEventListener('click', () => jumpAdminTab(btn.getAttribute('data-jump')));
      });
      document.getElementById('backupExportBtn')?.addEventListener('click', () => downloadBackup());
      document.getElementById('backupImportBtn')?.addEventListener('click', () => {
        document.getElementById('backupFileInput')?.click();
      });
      document.getElementById('backupFileInput')?.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) importBackupFile(file);
        e.target.value = '';
      });
      document.getElementById('backupResetBtn')?.addEventListener('click', resetToDefault);
    }

    function productThumb(p) {
      const cover = getCoverImage(p);
      if (cover) {
        return `<div class="admin-thumb"><img src="${cover}" alt="" onerror="this.parentNode.innerHTML='${p.emoji || '🧺'}'"></div>`;
      }
      return `<div class="admin-thumb">${p.emoji || '🧺'}</div>`;
    }

    function renderAdminProducts() {
      const formTitle = editingProductId ? 'แก้ไขสินค้า' : 'เพิ่มสินค้าใหม่';
      const editP = editingProductId ? products.find(p => p.id === editingProductId) : null;

      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        <div class="admin-import-card">
          <div class="admin-import-card__head">
            <h3>📥 นำเข้าจาก Excel</h3>
            <p>ดาวน์โหลดเทมเพลต → กรอกใน Excel / Google Sheets → นำเข้า · รูปและรายละเอียดอื่นแก้ไขทีหลังได้</p>
          </div>
          <div class="admin-import-steps">
            <span>1. ดาวน์โหลดเทมเพลต</span>
            <span>2. กรอกชื่อ ราคา หมวด (รูปว่างไว้ได้)</span>
            <span>3. บันทึกแล้วนำเข้า</span>
          </div>
          <div class="admin-import-actions">
            <button type="button" class="btn btn-primary btn-sm" id="apDownloadTemplateBtn">⬇️ ดาวน์โหลดเทมเพลต</button>
            <button type="button" class="btn btn-outline btn-sm" id="apExportCsvBtn">📤 ส่งออก CSV ปัจจุบัน</button>
            <label class="btn btn-outline btn-sm admin-import-file-btn">
              📂 เลือกไฟล์
              <input type="file" id="apImportFile" accept=".csv,.xlsx,.xls,text/csv" hidden />
            </label>
          </div>
          <div class="admin-import-meta">
            รองรับ CSV และ Excel (.xlsx) · คอลัมน์ <strong>ชื่อสินค้า</strong> และ <strong>ราคา</strong> จำเป็น ·
            หมวดหมู่: ตะกร้าหวาย / เก้าอี้หวาย / ของใช้ในบ้าน · ลิงก์รูปคั่นด้วย <code>|</code> (ไม่บังคับ)
          </div>
          <div class="admin-import-preview" id="apImportPreview" hidden></div>
        </div>

        <div class="admin-form-card">
          <h3>${editP ? '✏️ ' : '➕ '}${formTitle}</h3>
          <p class="admin-form-sub">
            เพิ่มทีละรายการ หรือแก้ไขรูป/รายละเอียดหลังนำเข้า Excel ·
            schema เดิมมีราคาเดียว (<code>store_products.price</code>) — ยังไม่มีคอลัมน์ราคาพิเศษแยก ·
            ใช้ป้าย «พิเศษ / ยอดนิยม» เพื่อทำเครื่องหมายสินค้าพิเศษ
          </p>
          <div class="form-row">
            <div class="form-group">
              <label>ชื่อสินค้า *</label>
              <input type="text" id="apName" value="${editP ? editP.name.replace(/"/g, '&quot;') : ''}" placeholder="ชื่อสินค้า" />
            </div>
            <div class="form-group">
              <label>ราคาขาย (บาท) *</label>
              <input type="number" id="apPrice" value="${editP ? editP.price : ''}" min="0" step="10" placeholder="0" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>หมวดหมู่</label>
              <select id="apCat">
                <option value="basket" ${!editP || editP.cat === 'basket' ? 'selected' : ''}>ตะกร้าหวาย</option>
                <option value="chair" ${editP && editP.cat === 'chair' ? 'selected' : ''}>เก้าอี้หวาย</option>
                <option value="home" ${editP && editP.cat === 'home' ? 'selected' : ''}>ของใช้ในบ้าน</option>
                <option value="gift" ${editP && editP.cat === 'gift' ? 'selected' : ''}>ชุดของขวัญ / กระเช้า</option>
              </select>
            </div>
            <div class="form-group">
              <label>อีโมจิ (ถ้าไม่มีรูป)</label>
              <input type="text" id="apEmoji" value="${editP ? (editP.emoji || '') : '🧺'}" placeholder="🧺" maxlength="4" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>ประเภทชุด / คู่</label>
              <select id="apPackType">
                <option value="" ${!editP || !getProductPack(editP).type ? 'selected' : ''}>สินค้าชิ้นเดียว</option>
                <option value="pair" ${editP && getProductPack(editP).type === 'pair' ? 'selected' : ''}>ขายเป็นคู่</option>
                <option value="set" ${editP && getProductPack(editP).type === 'set' ? 'selected' : ''}>ชุดสินค้า</option>
                <option value="gift" ${editP && getProductPack(editP).type === 'gift' ? 'selected' : ''}>ชุดของขวัญ / กระเช้า</option>
              </select>
            </div>
            <div class="form-group">
              <label>จำนวนชิ้นในชุด</label>
              <input type="number" id="apPackItems" value="${editP && getProductPack(editP).items ? getProductPack(editP).items : ''}" min="0" step="1" placeholder="เช่น 2" />
            </div>
          </div>
          <div class="form-group">
            <label>ราคาแยกชิ้นรวม (บาท) — ใช้เทียบความคุ้มค่า</label>
            <input type="number" id="apComparePrice" value="${editP && getProductPack(editP).comparePrice ? getProductPack(editP).comparePrice : ''}" min="0" step="10" placeholder="ว่างไว้ถ้าไม่มีตัวเลขจริง" />
            <p style="font-size:0.75rem;color:var(--text-soft);margin:0.25rem 0 0;line-height:1.4;">แสดงบนหน้าร้านเฉพาะเมื่อมากกว่าและมีข้อมูลจริง — ไม่บังคับ</p>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>สต็อก (ชิ้น)</label>
              <input type="number" id="apStock" value="${editP && editP.stock != null ? editP.stock : 10}" min="0" step="1" placeholder="0" />
            </div>
            <div class="form-group">
              <label>ขนาด / สเปก (ข้อความ)</label>
              <input type="text" id="apSize" value="${editP && editP.size ? String(editP.size).replace(/"/g, '&quot;') : ''}" placeholder="เช่น เส้นผ่านศูนย์กลาง 30 ซม." />
            </div>
          </div>
          <div class="form-row" style="grid-template-columns:1fr 1fr 1fr;">
            <div class="form-group">
              <label>กว้าง (ซม.)</label>
              <input type="number" id="apWidthCm" value="${editP && editP.widthCm != null && editP.widthCm !== '' ? editP.widthCm : ''}" min="0" step="0.1" placeholder="ว่างได้" />
            </div>
            <div class="form-group">
              <label>ยาว (ซม.)</label>
              <input type="number" id="apLengthCm" value="${editP && editP.lengthCm != null && editP.lengthCm !== '' ? editP.lengthCm : ''}" min="0" step="0.1" placeholder="ว่างได้" />
            </div>
            <div class="form-group">
              <label>สูง (ซม.)</label>
              <input type="number" id="apHeightCm" value="${editP && editP.heightCm != null && editP.heightCm !== '' ? editP.heightCm : ''}" min="0" step="0.1" placeholder="ว่างได้" />
            </div>
          </div>
          <p style="font-size:0.78rem;color:var(--text-soft);margin:-0.35rem 0 0.6rem;line-height:1.45;">ช่อง ก×ย×ส ไม่บังคับ — กรอกเฉพาะเมื่อมีขนาดจริง</p>
          <div class="form-group">
            <label>รายละเอียดสั้น (บนการ์ด)</label>
            <textarea id="apDesc" placeholder="คำอธิบายสั้น ๆ แสดงบนการ์ดสินค้า">${editP ? editP.desc : ''}</textarea>
          </div>
          <div class="form-group">
            <label>รายละเอียดเต็ม (หน้ารายละเอียด)</label>
            <textarea id="apDetail" placeholder="รายละเอียดเพิ่มเติม เช่น ขนาด วัสดุ วิธีดูแล เหมาะกับ...">${editP ? (editP.detail || '') : ''}</textarea>
          </div>
          <div class="form-group">
            <label>รูปสินค้า (หลายรูปได้)</label>
            <input type="file" id="apFile" accept="image/jpeg,image/png,image/webp,image/gif" multiple style="font-size:0.85rem;margin-bottom:0.5rem;" />
            <div style="font-size:0.75rem;color:var(--text-soft);line-height:1.4;margin-bottom:0.5rem;">
              ใส่ได้สูงสุด ${MAX_PRODUCT_IMAGES} รูปต่อสินค้า · JPG/PNG/WebP · ระบบจะปรับให้พอดีกรอบอัตโนมัติ
            </div>
            <div style="display:flex;gap:0.5rem;margin-bottom:0.5rem;">
              <input type="url" id="apImageUrl" placeholder="หรือวางลิงก์รูป แล้วกดเพิ่ม" style="font-size:0.85rem;flex:1;" />
              <button type="button" class="btn btn-outline btn-xs" id="apAddUrlBtn">เพิ่มลิงก์</button>
            </div>
            <div class="admin-gallery-list" id="apGalleryList"></div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>ป้ายสินค้า (เช่น ยอดนิยม, ใหม่)</label>
              <input type="text" id="apBadge" value="${editP && editP.badge ? editP.badge : ''}" placeholder="ว่างไว้ถ้าไม่มี" />
            </div>
            <div class="form-group">
              <label>สถานะเผยแพร่</label>
              <select id="apStatus">
                <option value="active" ${!editP || (editP.status || 'active') === 'active' ? 'selected' : ''}>เผยแพร่ (ลูกค้าเห็น)</option>
                <option value="hidden" ${editP && editP.status === 'hidden' ? 'selected' : ''}>ปิดการขาย / ซ่อน</option>
                <option value="draft" ${editP && editP.status === 'draft' ? 'selected' : ''}>แบบร่าง</option>
              </select>
            </div>
          </div>
          <div id="apPreview" class="admin-form-card" style="margin:0.5rem 0 0;padding:0.85rem;background:#fff;">
            <div style="font-size:0.78rem;color:var(--text-soft);margin-bottom:0.35rem;">ตัวอย่างก่อนบันทึก</div>
            <strong id="apPreviewName">${editP ? escapeHtml(editP.name) : 'ชื่อสินค้า'}</strong>
            <div id="apPreviewMeta" style="font-size:0.85rem;margin-top:0.25rem;color:var(--text-soft);">
              ${editP ? `${formatPrice(editP.price)} · สต็อก ${editP.stock != null ? editP.stock : '—'} · ${categoryMap[editP.cat] || editP.cat}` : 'กรอกชื่อและราคาแล้วดูตัวอย่างที่นี่'}
            </div>
          </div>
          <div class="admin-actions" style="margin-top:0.75rem;">
            <button class="btn btn-primary btn-sm" id="apSaveBtn">${editP ? 'บันทึกการแก้ไข' : 'เพิ่มสินค้า'}</button>
            ${editP ? '<button class="btn btn-outline btn-sm" id="apCancelBtn">ยกเลิก</button>' : ''}
          </div>
        </div>

        <div class="admin-section-title">
          <span>รายการสินค้า (${products.length})</span>
        </div>
        <div class="admin-product-list">
          ${products.map((p) => `
            <article class="admin-product-card">
              ${productThumb(p)}
              <div class="admin-product-card__body">
                <div class="admin-product-card__name">${escapeHtml(p.name)}</div>
                <div class="admin-product-card__meta">
                  ${formatPrice(p.price)} · สต็อก ${p.stock != null ? p.stock : '—'} · ${escapeHtml(categoryMap[p.cat] || p.cat || '')}
                  · ${(p.status || 'active') === 'active' ? 'เผยแพร่' : ((p.status === 'hidden') ? 'ซ่อน' : 'แบบร่าง')}
                </div>
              </div>
              <div class="admin-product-card__actions">
                <button type="button" class="btn btn-outline btn-xs" onclick="adminEditProduct(${p.id})">แก้ไข</button>
                <button type="button" class="btn btn-outline btn-xs" style="color:#c0392b;border-color:#e8b4b4;" onclick="adminDeleteProduct(${p.id})">ลบ</button>
              </div>
            </article>
          `).join('') || '<div class="empty-admin">ยังไม่มีสินค้า</div>'}
        </div>
        <div class="admin-table-wrap admin-products-table-wrap">
          <table class="admin-table">
            <thead>
              <tr><th>รูป</th><th>ชื่อ</th><th>ราคา</th><th>สต็อก</th><th>สถานะ</th><th>หมวด</th><th>จัดการ</th></tr>
            </thead>
            <tbody>
              ${products.map((p) => `
                <tr>
                  <td>${productThumb(p)}</td>
                  <td class="admin-product-name"><strong>${escapeHtml(p.name)}</strong><br><small style="color:var(--text-soft)">${escapeHtml((p.desc || '').slice(0, 48))}${(p.desc || '').length > 48 ? '…' : ''}</small></td>
                  <td>${formatPrice(p.price)}</td>
                  <td>${p.stock != null ? p.stock : '—'}</td>
                  <td>${(p.status || 'active') === 'active' ? 'เผยแพร่' : ((p.status === 'hidden') ? 'ซ่อน' : 'แบบร่าง')}</td>
                  <td>${escapeHtml(categoryMap[p.cat] || p.cat || '')}</td>
                  <td>
                    <div class="admin-actions">
                      <button type="button" class="btn btn-outline btn-xs" onclick="adminEditProduct(${p.id})">แก้ไข</button>
                      <button type="button" class="btn btn-outline btn-xs" style="color:#c0392b;border-color:#e8b4b4;" onclick="adminDeleteProduct(${p.id})">ลบ</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;

      // Multi-image gallery state for form
      window._apImages = editP ? getProductImages(editP).slice() : [];
      renderApGalleryList();

      document.getElementById('apDownloadTemplateBtn').addEventListener('click', downloadProductImportTemplate);
      document.getElementById('apExportCsvBtn').addEventListener('click', exportProductsToCsv);

      const importPreview = document.getElementById('apImportPreview');
      document.getElementById('apImportFile').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;

        importPreview.hidden = false;
        importPreview.innerHTML = '<div class="admin-import-preview__loading">กำลังอ่านไฟล์...</div>';

        try {
          const { items, errors } = await previewProductImport(file);
          if (!items.length) {
            importPreview.innerHTML = `
              <div class="admin-import-preview__empty">
                <strong>ไม่พบรายการที่นำเข้าได้</strong>
                ${errors.length ? `<ul>${errors.slice(0, 5).map((err) => `<li>${err}</li>`).join('')}</ul>` : ''}
              </div>`;
            return;
          }

          const sample = items.slice(0, 5).map((item) =>
            `<li><strong>${item.name}</strong> · ${formatPrice(item.price)} · ${item.category}${item.images.length ? ` · ${item.images.length} รูป` : ''}</li>`
          ).join('');

          importPreview.innerHTML = `
            <div class="admin-import-preview__summary">
              <strong>พร้อมนำเข้า ${items.length} รายการ</strong> จากไฟล์ ${file.name}
              ${errors.length ? `<div class="admin-import-preview__warn">ข้าม/เตือน ${errors.length} แถว</div>` : ''}
            </div>
            <ul class="admin-import-preview__list">${sample}${items.length > 5 ? `<li>… และอีก ${items.length - 5} รายการ</li>` : ''}</ul>
            ${errors.length ? `<details class="admin-import-preview__errors"><summary>ดูข้อความเตือน</summary><ul>${errors.slice(0, 8).map((err) => `<li>${err}</li>`).join('')}</ul></details>` : ''}
            <div class="admin-import-preview__actions">
              <label class="admin-import-mode">
                <input type="radio" name="apImportMode" value="append" checked />
                เพิ่มต่อจากรายการเดิม
              </label>
              <label class="admin-import-mode admin-import-mode--danger">
                <input type="radio" name="apImportMode" value="replace" />
                แทนที่สินค้าทั้งหมด
              </label>
              <button type="button" class="btn btn-primary btn-sm" id="apConfirmImportBtn">✓ ยืนยันนำเข้า</button>
              <button type="button" class="btn btn-outline btn-sm" id="apCancelImportBtn">ยกเลิก</button>
            </div>
          `;

          document.getElementById('apCancelImportBtn').addEventListener('click', () => {
            importPreview.hidden = true;
            importPreview.innerHTML = '';
          });

          document.getElementById('apConfirmImportBtn').addEventListener('click', () => {
            void (async () => {
              const mode = document.querySelector('input[name="apImportMode"]:checked')?.value || 'append';
              if (mode === 'replace' && !confirm(`แทนที่สินค้าทั้งหมด (${products.length} รายการ) ด้วย ${items.length} รายการจากไฟล์?`)) {
                return;
              }
              setAdminSaveStatus('saving', 'กำลังนำเข้าสินค้าขึ้น Supabase…');
              const result = await applyProductImport(items, mode);
              importPreview.hidden = true;
              importPreview.innerHTML = '';
              if (!result.ok) {
                setAdminSaveStatus('error', result.message || 'นำเข้าไม่สำเร็จ');
                showToast(result.message || 'นำเข้าสินค้าไม่สำเร็จ — ข้อมูลยังไม่เข้า Supabase');
                renderAdminProducts();
                return;
              }
              setAdminSaveStatus('ok', result.message || `นำเข้า ${result.added} รายการขึ้น Supabase แล้ว ✓`);
              showToast(result.message || `นำเข้า ${result.added} รายการขึ้น Supabase แล้ว ✓`);
              renderAdminProducts();
            })();
          });
        } catch (err) {
          importPreview.innerHTML = `<div class="admin-import-preview__empty"><strong>อ่านไฟล์ไม่สำเร็จ</strong><br>${err.message || err}</div>`;
        }
      });

      document.getElementById('apSaveBtn').addEventListener('click', () => { void saveAdminProduct(); });
      const cancelBtn = document.getElementById('apCancelBtn');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          editingProductId = null;
          renderAdminProducts();
        });
      }
      const refreshPreview = () => {
        const name = document.getElementById('apName')?.value.trim() || 'ชื่อสินค้า';
        const price = parseFloat(document.getElementById('apPrice')?.value);
        const stockRaw = document.getElementById('apStock')?.value;
        const stock = stockRaw === '' || stockRaw == null ? '—' : Math.max(0, Math.floor(Number(stockRaw) || 0));
        const cat = document.getElementById('apCat')?.value || 'basket';
        const status = document.getElementById('apStatus')?.value || 'active';
        const nameEl = document.getElementById('apPreviewName');
        const metaEl = document.getElementById('apPreviewMeta');
        if (nameEl) nameEl.textContent = name;
        if (metaEl) {
          metaEl.textContent = `${Number.isFinite(price) ? formatPrice(price) : '—'} · สต็อก ${stock} · ${categoryMap[cat] || cat} · ${status === 'active' ? 'เผยแพร่' : (status === 'hidden' ? 'ซ่อน' : 'แบบร่าง')}`;
        }
      };
      ['apName', 'apPrice', 'apStock', 'apCat', 'apStatus'].forEach((id) => {
        document.getElementById(id)?.addEventListener('input', refreshPreview);
        document.getElementById(id)?.addEventListener('change', refreshPreview);
      });
      refreshPreview();

      // Multi file upload
      const fileInput = document.getElementById('apFile');
      fileInput.addEventListener('change', async () => {
        const files = Array.from(fileInput.files || []);
        if (!files.length) return;
        let added = 0;
        for (const file of files) {
          if (!file.type.startsWith('image/')) continue;
          if ((window._apImages || []).length >= MAX_PRODUCT_IMAGES) {
            showToast(`ใส่ได้สูงสุด ${MAX_PRODUCT_IMAGES} รูปต่อสินค้า`);
            break;
          }
          try {
            const dataUrl = await readFileAsDataURL(file);
            const compressed = await compressImage(dataUrl, { purpose: 'product' });
            window._apImages.push(compressed);
            added++;
          } catch (e) {
            console.warn(e);
            showToast(`${file.name} อ่านไม่ได้`);
          }
        }
        fileInput.value = '';
        renderApGalleryList();
        if (added) showToast(`เพิ่ม ${added} รูปแล้ว ✓`);
      });

      document.getElementById('apAddUrlBtn').addEventListener('click', () => {
        const url = document.getElementById('apImageUrl').value.trim();
        if (!url.startsWith('http')) {
          showToast('กรุณาใส่ลิงก์รูปที่ถูกต้อง');
          return;
        }
        if ((window._apImages || []).length >= MAX_PRODUCT_IMAGES) {
          showToast(`ใส่ได้สูงสุด ${MAX_PRODUCT_IMAGES} รูปต่อสินค้า`);
          return;
        }
        window._apImages.push(url);
        document.getElementById('apImageUrl').value = '';
        renderApGalleryList();
        showToast('เพิ่มลิงก์รูปแล้ว ✓');
      });
    }

    function renderApGalleryList() {
      const box = document.getElementById('apGalleryList');
      if (!box) return;
      const imgs = window._apImages || [];
      if (!imgs.length) {
        box.innerHTML = '<span style="font-size:0.8rem;color:var(--text-soft);">ยังไม่มีรูป — อัปโหลดหรือวางลิงก์ได้</span>';
        return;
      }
      box.innerHTML = imgs.map((src, i) => `
        <div class="admin-gallery-item">
          <img src="${src}" alt="" onerror="this.style.opacity=0.3">
          <button type="button" title="ลบรูป" onclick="removeApImage(${i})">×</button>
        </div>
      `).join('') + `<span style="font-size:0.75rem;color:var(--text-soft);align-self:center;">${imgs.length} รูป</span>`;
    }

    window.removeApImage = function(i) {
      if (!window._apImages) return;
      window._apImages.splice(i, 1);
      renderApGalleryList();
    };

    function readFileAsDataURL(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }

    function compressSlipImage(dataUrl, maxEdge = 960, quality = 0.62) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (Math.max(w, h) > maxEdge) {
            const scale = maxEdge / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/jpeg', quality));
          } catch (e) {
            resolve(dataUrl);
          }
        };
        img.onerror = reject;
        img.src = dataUrl;
      });
    }

    function compressImage(dataUrl, optionsOrMaxWidth, legacyQuality) {
      const defaults = {
        product: { aspectRatio: 1, mode: 'contain', maxEdge: 1200, background: '#efe6d6', quality: 0.82 },
        hero: { aspectRatio: 16 / 10, mode: 'contain', maxEdge: 1400, background: '#1a120c', quality: 0.78 },
      };

      let opts;
      if (typeof optionsOrMaxWidth === 'number') {
        opts = { ...defaults.hero, maxEdge: optionsOrMaxWidth, quality: legacyQuality ?? defaults.hero.quality };
      } else {
        const purpose = optionsOrMaxWidth?.purpose === 'hero' ? 'hero' : 'product';
        opts = { ...defaults[purpose], ...optionsOrMaxWidth };
      }

      const { aspectRatio, mode, maxEdge, background, quality } = opts;

      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          let canvasW;
          let canvasH;
          if (aspectRatio >= 1) {
            canvasW = maxEdge;
            canvasH = Math.max(1, Math.round(maxEdge / aspectRatio));
          } else {
            canvasH = maxEdge;
            canvasW = Math.max(1, Math.round(maxEdge * aspectRatio));
          }

          const sourceEdge = Math.max(img.width, img.height);
          if (sourceEdge < maxEdge) {
            const shrink = sourceEdge / maxEdge;
            canvasW = Math.max(1, Math.round(canvasW * shrink));
            canvasH = Math.max(1, Math.round(canvasH * shrink));
            if (aspectRatio >= 1) {
              canvasH = Math.max(1, Math.round(canvasW / aspectRatio));
            } else {
              canvasW = Math.max(1, Math.round(canvasH * aspectRatio));
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = canvasW;
          canvas.height = canvasH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }

          ctx.fillStyle = background;
          ctx.fillRect(0, 0, canvasW, canvasH);

          const scale = mode === 'cover'
            ? Math.max(canvasW / img.width, canvasH / img.height)
            : Math.min(canvasW / img.width, canvasH / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          const x = (canvasW - drawW) / 2;
          const y = (canvasH - drawH) / 2;
          ctx.drawImage(img, x, y, drawW, drawH);

          try {
            resolve(canvas.toDataURL('image/jpeg', quality));
          } catch (e) {
            resolve(dataUrl);
          }
        };
        img.onerror = reject;
        img.src = dataUrl;
      });
    }

    async function saveAdminProduct() {
      const name = document.getElementById('apName').value.trim();
      const price = parseFloat(document.getElementById('apPrice').value);
      const cat = document.getElementById('apCat').value;
      const emoji = document.getElementById('apEmoji').value.trim() || '🧺';
      const desc = document.getElementById('apDesc').value.trim();
      const detail = document.getElementById('apDetail').value.trim();
      const badge = document.getElementById('apBadge').value.trim() || null;
      const status = document.getElementById('apStatus')?.value || 'active';
      const stockRaw = document.getElementById('apStock')?.value;
      const stock = stockRaw === '' || stockRaw == null ? 0 : Math.max(0, Math.floor(Number(stockRaw) || 0));
      const size = (document.getElementById('apSize')?.value || '').trim();
      const parseDim = (id) => {
        const raw = document.getElementById(id)?.value;
        if (raw === '' || raw == null) return null;
        const n = Number(raw);
        return Number.isFinite(n) && n > 0 ? n : null;
      };
      const widthCm = parseDim('apWidthCm');
      const lengthCm = parseDim('apLengthCm');
      const heightCm = parseDim('apHeightCm');
      const packType = (document.getElementById('apPackType')?.value || '').trim();
      const packItemsRaw = document.getElementById('apPackItems')?.value;
      const packItems = packItemsRaw === '' || packItemsRaw == null
        ? (packType === 'pair' ? 2 : 0)
        : Math.max(0, Math.floor(Number(packItemsRaw) || 0));
      const compareRaw = document.getElementById('apComparePrice')?.value;
      const comparePrice = compareRaw === '' || compareRaw == null
        ? 0
        : Math.max(0, Number(compareRaw) || 0);
      const images = (window._apImages || []).slice(0, MAX_PRODUCT_IMAGES);
      const image = images[0] || null;
      const detailWithPack = composeDetailWithPack(detail, packType
        ? { type: packType, items: packItems, comparePrice }
        : null);
      const cardDesc = truncateCardDesc(desc || parsePackMeta(detailWithPack).clean, 110);

      if (!name) {
        setAdminSaveStatus('error', 'กรุณากรอกชื่อสินค้า');
        showToast('กรุณากรอกชื่อสินค้า');
        document.getElementById('apName')?.focus();
        return;
      }
      if (!Number.isFinite(price) || price < 0 || price > 1000000) {
        setAdminSaveStatus('error', 'ราคาไม่ถูกต้อง (0–1,000,000 บาท)');
        showToast('กรุณากรอกราคาให้ถูกต้อง');
        document.getElementById('apPrice')?.focus();
        return;
      }
      if (!Number.isFinite(stock) || stock < 0 || stock > 100000) {
        setAdminSaveStatus('error', 'สต็อกไม่ถูกต้อง');
        showToast('กรุณากรอกสต็อกเป็นจำนวนเต็มไม่ติดลบ');
        document.getElementById('apStock')?.focus();
        return;
      }

      const gate = requireAdminCloudReady('สินค้า');
      if (!gate.ok) {
        setAdminSaveStatus('error', gate.message);
        showToast(gate.message);
        return;
      }

      setAdminSaveStatus('saving', 'กำลังบันทึกสินค้าขึ้น Supabase…');
      const prevSnapshot = JSON.parse(JSON.stringify(products));
      const prevNextId = nextProductId;
      const wasEditing = editingProductId;
      const fields = {
        name,
        price,
        cat,
        category: categoryMap[cat],
        emoji,
        desc: cardDesc,
        detail: detailWithPack,
        images,
        image,
        badge: badge || (packType === 'gift' ? 'ของขวัญ' : null),
        stock,
        size,
        widthCm,
        lengthCm,
        heightCm,
        status,
        packType: packType || '',
        packItems: packType ? packItems : 0,
        comparePrice: packType ? comparePrice : 0,
        featured: badge === 'พิเศษ' || badge === 'ยอดนิยม',
      };

      let syncedId = wasEditing;
      if (wasEditing) {
        const p = products.find((x) => x.id === wasEditing);
        if (!p) {
          setAdminSaveStatus('error', 'ไม่พบสินค้าที่กำลังแก้ไข');
          showToast('ไม่พบสินค้าที่กำลังแก้ไข');
          return;
        }
        Object.assign(p, fields);
      } else {
        syncedId = nextProductId++;
        products.push({ id: syncedId, ...fields });
      }

      const remote = await syncProductsToSupabase(syncedId != null ? [syncedId] : undefined);
      const outcome = describeCloudSaveResult(remote, 'สินค้า');
      if (!outcome.ok) {
        products.length = 0;
        prevSnapshot.forEach((p) => products.push(p));
        nextProductId = prevNextId;
        editingProductId = wasEditing;
        renderProducts(catalogFilter);
        renderPopularCats();
        renderAdminProducts();
        setAdminSaveStatus('error', outcome.message);
        showToast(outcome.message);
        return;
      }

      editingProductId = null;
      window._apImages = [];
      await persistAll();
      rememberStorefrontProducts();
      renderProducts(catalogFilter);
      renderPopularCats();
      renderAdminProducts();
      setAdminSaveStatus('ok', outcome.message);
      showToast(outcome.message);
    }

    window.adminEditProduct = function(id) {
      editingProductId = id;
      renderAdminProducts();
      adminContent.scrollTop = 0;
    };

    window.adminDeleteProduct = async function(id) {
      const p = products.find((x) => x.id === id);
      const label = p ? `${p.name} (${formatPrice(p.price)})` : String(id);
      if (!confirm(`ยืนยันลบสินค้า?\n\n${label}\n\nการลบจากคลาวด์จะทำให้ลูกค้าไม่เห็นสินค้านี้ — กดยกเลิกหากไม่แน่ใจ`)) return;

      const gate = requireAdminCloudReady('สินค้า');
      if (!gate.ok) {
        const msg = gate.message.replace('บันทึก', 'ลบ');
        setAdminSaveStatus('error', msg);
        showToast(msg);
        return;
      }

      setAdminSaveStatus('saving', 'กำลังลบสินค้าจาก Supabase…');
      const remote = await RachaweiStoreApi.deleteProductRemote(id);
      const outcome = describeCloudSaveResult(
        remote?.ok ? remote : { ok: false, error: remote?.error || 'delete_failed' },
        'สินค้า',
      );
      if (!outcome.ok) {
        const msg = outcome.message.replace('บันทึก', 'ลบ');
        setAdminSaveStatus('error', msg);
        showToast(msg);
        return;
      }

      const idx = products.findIndex((x) => x.id === id);
      if (idx >= 0) products.splice(idx, 1);
      cart = cart.filter((c) => c.id !== id);
      shopVideos.forEach((v) => {
        if (Number(v.productId) === Number(id)) v.productId = null;
      });
      await persistAll();
      rememberStorefrontProducts();
      saveCart();
      updateBadge();
      renderProducts(catalogFilter);
      renderAdminProducts();
      setAdminSaveStatus('ok', 'ลบสินค้าจาก Supabase แล้ว ✓');
      showToast('ลบสินค้าจาก Supabase แล้ว ✓');
    };

    function resolveAdminVideoTitle(rawTitle, productId, videoUrl) {
      const trimmed = (rawTitle || '').trim();
      if (trimmed) return trimmed;
      if (productId) {
        const product = products.find((p) => p.id === productId);
        if (product?.name) return product.name;
      }
      if (videoUrl) return 'วิดีโอแนะนำสินค้า';
      return '';
    }

    function showAdminVideoFormError(msg, fieldIds = []) {
      const errEl = document.getElementById('avFormError');
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.add('show');
      }
      document.querySelectorAll('#avTitle, #avUrl, #avProductId').forEach((el) => el.classList.remove('input-invalid'));
      fieldIds.forEach((id) => document.getElementById(id)?.classList.add('input-invalid'));
      showToast(msg);
      const focusId = fieldIds[0];
      const focusEl = focusId ? document.getElementById(focusId) : null;
      if (focusEl) {
        focusEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        focusEl.focus({ preventScroll: true });
      }
    }

    function clearAdminVideoFormError() {
      document.getElementById('avFormError')?.classList.remove('show');
      document.querySelectorAll('#avTitle, #avUrl, #avProductId').forEach((el) => el.classList.remove('input-invalid'));
    }

    function renderAdminVideos() {
      const editV = editingVideoId ? shopVideos.find((v) => v.id === editingVideoId) : null;
      const formTitle = editV ? 'แก้ไขวิดีโอ' : 'เพิ่มวิดีโอใหม่';
      const productOptions = products.map((p) =>
        `<option value="${p.id}" ${editV && editV.productId === p.id ? 'selected' : ''}>${p.name} (${formatPrice(p.price)})</option>`
      ).join('');

      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        <div class="admin-form-card">
          <h3>${editV ? '✏️ ' : '➕ '}${formTitle}</h3>
          <p class="admin-form-sub">วิดีโอจะแสดงใต้รายการสินค้าในหน้าร้าน · ซิงก์ตาราง <code>store_videos</code> เมื่อ login แอดมิน · รองรับ YouTube / MP4 / TikTok / Facebook Reels</p>
          <div class="admin-form-error" id="avFormError" role="alert"></div>
          <div class="form-group">
            <label>ลิงก์วิดีโอ *</label>
            <input type="url" id="avUrl" value="${editV ? (editV.videoUrl || '').replace(/"/g, '&quot;') : ''}" placeholder="https://www.youtube.com/watch?v=..." />
          </div>
          <div class="form-group">
            <label>หัวข้อวิดีโอ <small style="font-weight:400;color:var(--text-soft)">(ว่างไว้ใช้ชื่อสินค้าอัตโนมัติ)</small></label>
            <input type="text" id="avTitle" value="${editV ? editV.title.replace(/"/g, '&quot;') : ''}" placeholder="เช่น ตะกร้าหวายทรงกลม 2 ชั้น" />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>เชื่อมกับสินค้า (กดซื้อเลย)</label>
              <select id="avProductId">
                <option value="">— ไม่เชื่อมสินค้า —</option>
                ${productOptions}
              </select>
            </div>
            <div class="form-group">
              <label>จำนวนวิว (แสดงบนการ์ด)</label>
              <input type="number" id="avViews" min="0" step="1" value="${editV ? (editV.views || 0) : 0}" />
            </div>
          </div>
          <div class="form-group">
            <label>รูปปก (ไม่บังคับ — ว่างไว้ใช้จาก YouTube/สินค้า)</label>
            <input type="url" id="avThumb" value="${editV ? (editV.thumbnail || '').replace(/"/g, '&quot;') : ''}" placeholder="https://..." />
          </div>
          <div class="admin-actions" style="margin-top:0.5rem;">
            <button type="button" class="btn btn-primary btn-sm" id="avSaveBtn">${editV ? 'บันทึกการแก้ไข' : 'เพิ่มวิดีโอ'}</button>
            ${editV ? '<button type="button" class="btn btn-outline btn-sm" id="avCancelBtn">ยกเลิก</button>' : ''}
          </div>
        </div>

        <div class="admin-section-title">
          <span>วิดีโอทั้งหมด (${shopVideos.length})</span>
        </div>
        ${shopVideos.length === 0 ? '<div class="empty-admin">ยังไม่มีวิดีโอ<br><small>เพิ่มวิดีโอแรกด้านบน — จะแสดงใต้รายการสินค้าเมื่อมีคลิป</small></div>' : `
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead>
                <tr><th>ปก</th><th>หัวข้อ</th><th>สินค้า</th><th>วิว</th><th>จัดการ</th></tr>
              </thead>
              <tbody>
                ${shopVideos.slice().sort((a, b) => a.id - b.id).map((v) => {
                  const product = v.productId ? products.find((p) => p.id === v.productId) : null;
                  const thumb = getShopVideoThumbnail(v);
                  const thumbCell = thumb
                    ? `<div class="admin-thumb"><img src="${thumb}" alt=""></div>`
                    : '<div class="admin-thumb">🎬</div>';
                  return `<tr>
                    <td>${thumbCell}</td>
                    <td><strong>${v.title || '—'}</strong><br><small style="color:var(--text-soft)">${(v.videoUrl || '').slice(0, 42)}${(v.videoUrl || '').length > 42 ? '…' : ''}</small></td>
                    <td>${product ? product.name : '<span style="color:var(--text-soft)">—</span>'}</td>
                    <td>${formatViewCount(v.views)}</td>
                    <td>
                      <div class="admin-actions">
                        <button class="btn btn-outline btn-xs" onclick="adminEditVideo(${v.id})">แก้ไข</button>
                        <button class="btn btn-outline btn-xs" style="color:#c0392b;border-color:#e8b4b4;" onclick="adminDeleteVideo(${v.id})">ลบ</button>
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      `;

      document.getElementById('avSaveBtn').addEventListener('click', saveAdminVideo);
      const productSelect = document.getElementById('avProductId');
      const titleInput = document.getElementById('avTitle');
      productSelect.addEventListener('change', () => {
        if (!titleInput.value.trim()) {
          const pid = productSelect.value ? Number(productSelect.value) : null;
          const autoTitle = resolveAdminVideoTitle('', pid, document.getElementById('avUrl').value.trim());
          if (autoTitle && autoTitle !== 'วิดีโอแนะนำสินค้า') titleInput.value = autoTitle;
        }
      });
      ['avUrl', 'avTitle', 'avProductId'].forEach((id) => {
        document.getElementById(id)?.addEventListener('input', clearAdminVideoFormError);
      });
      const cancelBtn = document.getElementById('avCancelBtn');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          editingVideoId = null;
          renderAdminVideos();
        });
      }
    }

    async function saveAdminVideo() {
      const rawTitle = document.getElementById('avTitle').value.trim();
      const videoUrl = document.getElementById('avUrl').value.trim();
      const productRaw = document.getElementById('avProductId').value;
      const productId = productRaw ? Number(productRaw) : null;
      const views = parseInt(document.getElementById('avViews').value, 10) || 0;
      const thumbnail = document.getElementById('avThumb').value.trim();

      clearAdminVideoFormError();

      if (!videoUrl) {
        showAdminVideoFormError('กรุณากรอกลิงก์วิดีโอ', ['avUrl']);
        return;
      }
      if (!/^https?:\/\//i.test(videoUrl)) {
        showAdminVideoFormError('ลิงก์วิดีโอต้องขึ้นต้นด้วย http:// หรือ https://', ['avUrl']);
        return;
      }

      const title = resolveAdminVideoTitle(rawTitle, productId, videoUrl);
      if (!title) {
        showAdminVideoFormError('กรุณากรอกหัวข้อวิดีโอ หรือเลือกสินค้าเพื่อใช้ชื่ออัตโนมัติ', ['avTitle', 'avProductId']);
        return;
      }

      const gate = requireAdminCloudReady('วิดีโอ');
      if (!gate.ok) {
        setAdminSaveStatus('error', gate.message);
        showAdminVideoFormError(gate.message);
        return;
      }

      setAdminSaveStatus('saving', 'กำลังบันทึกวิดีโอขึ้น Supabase…');
      const prevSnapshot = JSON.parse(JSON.stringify(shopVideos));
      const prevNextId = nextVideoId;
      const wasEditing = editingVideoId;
      let syncedId = wasEditing;

      if (wasEditing) {
        const video = shopVideos.find((v) => v.id === wasEditing);
        if (!video) {
          showAdminVideoFormError('ไม่พบวิดีโอที่กำลังแก้ไข');
          return;
        }
        video.title = title;
        video.videoUrl = videoUrl;
        video.productId = productId;
        video.views = views;
        video.thumbnail = thumbnail;
        video.isActive = true;
      } else {
        const created = {
          id: nextVideoId++,
          title,
          videoUrl,
          productId,
          views,
          thumbnail,
          isActive: true,
        };
        shopVideos.push(created);
        syncedId = created.id;
      }

      // Cloud-first: upsert without writing IndexedDB until Supabase ack
      const ids = syncedId != null ? [String(syncedId)] : [];
      let failed = 0;
      let lastError = null;
      let resolvedId = syncedId;
      for (const id of ids) {
        const video = shopVideos.find((v) => String(v.id) === String(id));
        if (!video) continue;
        const remoteUpsert = await RachaweiStoreApi.upsertVideo(video);
        if (!remoteUpsert.ok) {
          failed += 1;
          lastError = remoteUpsert.error || 'upsert_failed';
        } else if (remoteUpsert.id != null && String(remoteUpsert.id) !== String(video.id)) {
          video.id = remoteUpsert.id;
          resolvedId = remoteUpsert.id;
          nextVideoId = Math.max(nextVideoId, Number(remoteUpsert.id) + 1 || nextVideoId);
        }
      }
      const remote = failed
        ? { ok: false, error: lastError || 'video_sync_failed', reason: 'upsert_failed' }
        : { ok: true, id: resolvedId };
      const outcome = describeCloudSaveResult(remote, 'วิดีโอ');
      if (!outcome.ok) {
        shopVideos.length = 0;
        prevSnapshot.forEach((v) => shopVideos.push(v));
        nextVideoId = prevNextId;
        editingVideoId = wasEditing;
        renderShopVideos();
        renderAdminVideos();
        setAdminSaveStatus('error', outcome.message);
        showToast(outcome.message);
        return;
      }

      editingVideoId = null;
      await persistAll();
      rememberStorefrontVideos();
      renderShopVideos();
      renderAdminVideos();
      setAdminSaveStatus('ok', outcome.message);
      showToast(outcome.message);
    }

    window.adminEditVideo = function(id) {
      editingVideoId = id;
      renderAdminVideos();
      adminContent.scrollTop = 0;
    };

    window.adminDeleteVideo = async function(id) {
      if (!confirm('ลบวิดีโอนี้?')) return;

      const gate = requireAdminCloudReady('วิดีโอ');
      if (!gate.ok) {
        const msg = gate.message.replace('บันทึก', 'ลบ');
        setAdminSaveStatus('error', msg);
        showToast(msg);
        return;
      }

      setAdminSaveStatus('saving', 'กำลังลบวิดีโอจาก Supabase…');
      const remote = typeof RachaweiStoreApi.deleteVideoRemote === 'function'
        ? await RachaweiStoreApi.deleteVideoRemote(id)
        : { ok: false, error: 'api_missing' };
      const outcome = describeCloudSaveResult(
        remote?.ok ? remote : { ok: false, error: remote?.error || 'delete_failed' },
        'วิดีโอ',
      );
      if (!outcome.ok) {
        const msg = outcome.message.replace('บันทึก', 'ลบ');
        setAdminSaveStatus('error', msg);
        showToast(msg);
        return;
      }

      const idx = shopVideos.findIndex((v) => v.id === id);
      if (idx >= 0) shopVideos.splice(idx, 1);
      if (editingVideoId === id) editingVideoId = null;
      await persistAll();
      rememberStorefrontVideos();
      renderShopVideos();
      renderAdminVideos();
      setAdminSaveStatus('ok', 'ลบวิดีโอจาก Supabase แล้ว ✓');
      showToast('ลบวิดีโอจาก Supabase แล้ว ✓');
    };

    function renderAdminCategories() {
      const tiles = getStoreCategoryTiles();
      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        <div class="admin-section-title"><span>หมวดหมู่บนหน้าร้าน</span></div>
        <p style="font-size:0.88rem;color:var(--text-soft);margin:0 0 1rem;line-height:1.5;">
          แก้ไขชื่อและอีโมจิของหมวดที่แสดงใน «หมวดยอดนิยม» — คีย์หมวดผูกกับสินค้าเดิม (ตะกร้า / เก้าอี้ / ของใช้ / ของขวัญ)
          ไม่สร้างตารางใหม่ บันทึกใน <code>store_shop_settings.content</code>
        </p>
        <div class="admin-form-card" style="display:grid;gap:0.85rem;">
          ${tiles.map((t, i) => `
            <div class="form-row">
              <div class="form-group">
                <label>ชื่อหมวด (${escapeHtml(t.filter)})</label>
                <input class="admin-input" id="catName_${i}" data-filter="${escapeAttr(t.filter)}" value="${escapeAttr(t.name)}" />
              </div>
              <div class="form-group">
                <label>อีโมจิ</label>
                <input class="admin-input" id="catEmoji_${i}" value="${escapeAttr(t.emoji)}" maxlength="8" />
              </div>
            </div>
            <div style="font-size:0.8rem;color:var(--text-soft);margin-top:-0.45rem;">
              สินค้าในหมวดนี้: ${products.filter((p) => isProductPublished(p) && matchesCatalog(p, t.filter, '')).length} รายการเผยแพร่
            </div>
          `).join('')}
          <div class="admin-actions">
            <button type="button" class="btn btn-primary btn-sm" id="catSaveBtn">บันทึกหมวดหมู่</button>
          </div>
        </div>
      `;
      document.getElementById('catSaveBtn')?.addEventListener('click', async () => {
        const next = tiles.map((t, i) => ({
          filter: t.filter,
          name: document.getElementById(`catName_${i}`)?.value.trim() || t.name,
          emoji: document.getElementById(`catEmoji_${i}`)?.value.trim() || t.emoji,
        }));
        const content = mergeStoreContent(SHOP_CONFIG.content || {});
        content.home = content.home || {};
        content.home.categories = next;
        await saveShopSettings({ content });
        renderAdminCategories();
      });
    }

    function renderAdminBanners() {
      const content = mergeStoreContent(SHOP_CONFIG.content || {});
      const pb = content.promoBar || {};
      window._cmsHeroDraft = (Array.isArray(SHOP_CONFIG.heroImages) ? SHOP_CONFIG.heroImages : []).filter(Boolean).slice();
      const ctaOpts = PROMO_CTA_TARGETS.map((t) =>
        `<option value="${escapeAttr(t.href)}" ${normalizePromoHref(pb.ctaHref || '#products') === t.href ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
      ).join('');
      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        <div class="admin-section-title"><span>แถบโปรโมชัน</span></div>
        <p style="font-size:0.88rem;color:var(--text-soft);margin:0 0 1rem;line-height:1.5;">
          แถบข้อความด้านบนหน้าร้าน — ใช้ <code>content.promoBar</code> + <code>promo_min</code>/<code>promo_discount</code>
          ใน <code>store_shop_settings</code> ชุดเดียวกับ Checkout (ไม่สร้างตารางใหม่)
        </p>
        <div class="admin-form-card admin-promo-bar-card" style="display:grid;gap:0.75rem;max-width:560px;">
          <label class="admin-check-row" style="display:flex;align-items:center;gap:0.55rem;font-size:0.9rem;font-weight:600;">
            <input type="checkbox" id="pbEnabled" ${pb.enabled !== false ? 'checked' : ''} style="width:1.15rem;height:1.15rem;" />
            แสดงแถบโปรโมชันบนหน้าร้าน
          </label>
          <div style="display:grid;grid-template-columns:5.5rem 1fr;gap:0.6rem;">
            <label style="font-size:0.82rem;font-weight:600;">สัญลักษณ์
              <input class="admin-input" id="pbEmoji" value="${escapeAttr(pb.emoji != null ? pb.emoji : '🎁')}" maxlength="8" style="margin-top:0.25rem;text-align:center;" /></label>
            <label style="font-size:0.82rem;font-weight:600;">ข้อความแถบ (เว้นว่าง = สร้างอัตโนมัติจากยอดขั้นต่ำ/ส่วนลด)
              <input class="admin-input" id="pbText" value="${escapeAttr(pb.text || '')}" placeholder="เช่น สั่งครบ 1,500 บาท ลดทันที 100 บาท" style="margin-top:0.25rem;" /></label>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.6rem;">
            <label style="font-size:0.82rem;font-weight:600;">ยอดซื้อขั้นต่ำ (บาท)
              <input class="admin-input" type="number" id="pbPromoMin" min="0" step="50" value="${Number(SHOP_CONFIG.promoMin) || 0}" style="margin-top:0.25rem;" /></label>
            <label style="font-size:0.82rem;font-weight:600;">ส่วนลด (บาท)
              <input class="admin-input" type="number" id="pbPromoDisc" min="0" step="10" value="${Number(SHOP_CONFIG.promoDiscount) || 0}" style="margin-top:0.25rem;" /></label>
          </div>
          <p style="font-size:0.78rem;color:#7a4a12;background:#fff8e8;border:1px solid rgba(180,120,40,0.35);border-radius:10px;padding:0.55rem 0.7rem;margin:0;line-height:1.45;">
            ตัวเลขสองช่องนี้ใช้คำนวณส่วนลดตอน Checkout จริง — ห้ามตั้งข้อความโฆษณาให้ต่างจากยอดที่ลดจริง
          </p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.6rem;">
            <label style="font-size:0.82rem;font-weight:600;">ข้อความปุ่ม
              <input class="admin-input" id="pbCtaLabel" value="${escapeAttr(pb.ctaLabel || 'เลือกสินค้า')}" style="margin-top:0.25rem;" /></label>
            <label style="font-size:0.82rem;font-weight:600;">ปลายทางปุ่ม (ในร้าน)
              <select class="admin-input" id="pbCtaHref" style="margin-top:0.25rem;">${ctaOpts}</select></label>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.6rem;">
            <label style="font-size:0.82rem;font-weight:600;">สีพื้นหลัง
              <input class="admin-input" type="color" id="pbBgColor" value="${escapeAttr(pb.bgColor && /^#/.test(pb.bgColor) ? pb.bgColor : '#5c4033')}" style="margin-top:0.25rem;min-height:2.75rem;padding:0.2rem;" />
              <span style="display:block;font-size:0.72rem;color:var(--text-soft);margin-top:0.2rem;">
                <label style="font-weight:500;"><input type="checkbox" id="pbBgDefault" ${pb.bgColor ? '' : 'checked'} /> ใช้สีเริ่มต้นของธีม</label>
              </span>
            </label>
            <label style="font-size:0.82rem;font-weight:600;">สีตัวอักษร
              <input class="admin-input" type="color" id="pbTextColor" value="${escapeAttr(pb.textColor && /^#/.test(pb.textColor) ? pb.textColor : '#fff8ef')}" style="margin-top:0.25rem;min-height:2.75rem;padding:0.2rem;" />
              <span style="display:block;font-size:0.72rem;color:var(--text-soft);margin-top:0.2rem;">
                <label style="font-weight:500;"><input type="checkbox" id="pbTextDefault" ${pb.textColor ? '' : 'checked'} /> ใช้สีเริ่มต้นของธีม</label>
              </span>
            </label>
          </div>
          <div class="admin-promo-preview-wrap">
            <div class="admin-section-title" style="margin:0.15rem 0 0.4rem;font-size:0.9rem;">ตัวอย่างแถบ</div>
            <div class="admin-promo-preview" id="pbPreview" aria-live="polite"></div>
          </div>
          <div class="admin-actions" style="flex-wrap:wrap;gap:0.5rem;">
            <button type="button" class="btn btn-primary" id="pbSaveBtn" style="min-height:2.75rem;">💾 บันทึกแถบโปรโมชัน</button>
            <button type="button" class="btn btn-outline" id="pbPreviewRefresh" style="min-height:2.75rem;">รีเฟรชตัวอย่าง</button>
          </div>
        </div>

        <div class="admin-section-title" style="margin-top:1.5rem;"><span>แบนเนอร์ / ภาพปกหน้าแรก</span></div>
        <p style="font-size:0.88rem;color:var(--text-soft);margin:0 0 1rem;line-height:1.5;">
          ข้อความฮีโร่และรูปสไลด์พื้นหลัง — ใช้ข้อมูลเดิมในตั้งค่าร้าน/เนื้อหา (hero_images + content.hero)
        </p>
        <div class="admin-form-card" style="display:grid;gap:0.75rem;max-width:560px;">
          <label style="font-size:0.82rem;font-weight:600;">หัวข้อหลัก
            <input class="admin-input" id="bnHeroTitle" value="${escapeAttr(content.hero?.title || '')}" style="margin-top:0.25rem;" /></label>
          <label style="font-size:0.82rem;font-weight:600;">คำโปรย
            <textarea class="admin-input" id="bnHeroDesc" rows="2" style="margin-top:0.25rem;">${escapeAttr(content.hero?.desc || '')}</textarea></label>
          <label style="font-size:0.82rem;font-weight:600;">ข้อความปุ่ม
            <input class="admin-input" id="bnHeroCta" value="${escapeAttr(content.hero?.cta || '')}" style="margin-top:0.25rem;" /></label>
          <div class="admin-section-title" style="margin:0.2rem 0 0;">รูปสไลด์ (${(window._cmsHeroDraft || []).length}/10)</div>
          <div id="bnHeroList" class="hero-admin-list"></div>
          <label class="btn btn-outline btn-sm" style="justify-content:center;cursor:pointer;">อัปโหลดรูปสไลด์
            <input type="file" id="bnHeroUpload" accept="image/*" multiple hidden /></label>
          <div class="admin-actions">
            <button type="button" class="btn btn-primary btn-sm" id="bnSaveBtn">บันทึกแบนเนอร์</button>
          </div>
        </div>
      `;

      function readPromoBarDraft() {
        const useBgDefault = document.getElementById('pbBgDefault')?.checked;
        const useTextDefault = document.getElementById('pbTextDefault')?.checked;
        return {
          enabled: Boolean(document.getElementById('pbEnabled')?.checked),
          emoji: document.getElementById('pbEmoji')?.value.trim() || '🎁',
          text: document.getElementById('pbText')?.value.trim() || '',
          ctaLabel: document.getElementById('pbCtaLabel')?.value.trim() || 'เลือกสินค้า',
          ctaHref: normalizePromoHref(document.getElementById('pbCtaHref')?.value || '#products'),
          bgColor: useBgDefault ? '' : (document.getElementById('pbBgColor')?.value || ''),
          textColor: useTextDefault ? '' : (document.getElementById('pbTextColor')?.value || ''),
          promoMin: Math.max(0, Number(document.getElementById('pbPromoMin')?.value) || 0),
          promoDiscount: Math.max(0, Number(document.getElementById('pbPromoDisc')?.value) || 0),
        };
      }

      function paintPromoPreview() {
        const preview = document.getElementById('pbPreview');
        if (!preview) return;
        const draft = readPromoBarDraft();
        if (!draft.enabled) {
          preview.innerHTML = '<div class="admin-promo-preview__off">แถบโปรโมชันถูกปิด — จะไม่แสดงบนหน้าร้าน</div>';
          return;
        }
        const prevMin = SHOP_CONFIG.promoMin;
        const prevDisc = SHOP_CONFIG.promoDiscount;
        SHOP_CONFIG.promoMin = draft.promoMin;
        SHOP_CONFIG.promoDiscount = draft.promoDiscount;
        const text = buildPromoBarText(draft);
        SHOP_CONFIG.promoMin = prevMin;
        SHOP_CONFIG.promoDiscount = prevDisc;
        const bg = draft.bgColor || '';
        const fg = draft.textColor || '';
        preview.innerHTML = `
          <div class="admin-promo-preview__bar" style="${bg ? `background:${escapeAttr(bg)};` : ''}${fg ? `color:${escapeAttr(fg)};` : ''}">
            <span class="admin-promo-preview__text">${escapeHtml(text)}</span>
            <span class="admin-promo-preview__cta">${escapeHtml(draft.ctaLabel)}</span>
          </div>
          <p class="admin-promo-preview__meta">ปลายทาง: ${escapeHtml(draft.ctaHref)} · ลด ${draft.promoDiscount.toLocaleString('th-TH')} บาท เมื่อครบ ${draft.promoMin.toLocaleString('th-TH')}</p>
        `;
      }

      ['pbEnabled', 'pbEmoji', 'pbText', 'pbPromoMin', 'pbPromoDisc', 'pbCtaLabel', 'pbCtaHref', 'pbBgColor', 'pbTextColor', 'pbBgDefault', 'pbTextDefault']
        .forEach((id) => {
          document.getElementById(id)?.addEventListener('input', paintPromoPreview);
          document.getElementById(id)?.addEventListener('change', paintPromoPreview);
        });
      document.getElementById('pbPreviewRefresh')?.addEventListener('click', paintPromoPreview);
      paintPromoPreview();

      document.getElementById('pbSaveBtn')?.addEventListener('click', async () => {
        const draft = readPromoBarDraft();
        const contentNext = mergeStoreContent(SHOP_CONFIG.content || {});
        contentNext.promoBar = {
          enabled: draft.enabled,
          emoji: draft.emoji,
          text: draft.text,
          ctaLabel: draft.ctaLabel,
          ctaHref: draft.ctaHref,
          bgColor: draft.bgColor,
          textColor: draft.textColor,
        };
        const result = await saveShopSettings({
          content: contentNext,
          promoMin: draft.promoMin,
          promoDiscount: draft.promoDiscount,
        });
        if (result?.ok) {
          try {
            sessionStorage.removeItem('rachawei_promo_dismissed');
            localStorage.removeItem('rachawei_promo_dismissed');
          } catch (_) { /* ignore */ }
          applyPromoBar();
          renderAdminBanners();
        }
      });

      const paint = () => {
        const list = document.getElementById('bnHeroList');
        if (!list) return;
        const imgs = window._cmsHeroDraft || [];
        list.innerHTML = imgs.length
          ? imgs.map((src, idx) => `
            <div class="hero-admin-item">
              <img src="${src}" alt="">
              <button type="button" class="btn btn-outline btn-xs" data-bn-remove="${idx}">ลบ</button>
            </div>`).join('')
          : '<div class="empty-admin">ยังไม่มีรูปสไลด์</div>';
        list.querySelectorAll('[data-bn-remove]').forEach((btn) => {
          btn.addEventListener('click', () => {
            window._cmsHeroDraft.splice(Number(btn.getAttribute('data-bn-remove')), 1);
            paint();
          });
        });
      };
      paint();
      document.getElementById('bnHeroUpload')?.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        for (const file of files) {
          if ((window._cmsHeroDraft || []).length >= 10) {
            showToast('ใส่ได้สูงสุด 10 รูป');
            break;
          }
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
            const compressed = await compressImage(dataUrl, 1400, 0.78);
            window._cmsHeroDraft.push(compressed);
          } catch (_) {
            showToast('อัปโหลดรูปไม่สำเร็จ');
          }
        }
        paint();
      });
      document.getElementById('bnSaveBtn')?.addEventListener('click', async () => {
        const contentNext = mergeStoreContent(SHOP_CONFIG.content || {});
        const titleInput = document.getElementById('bnHeroTitle')?.value ?? '';
        const descInput = document.getElementById('bnHeroDesc')?.value ?? '';
        const ctaInput = document.getElementById('bnHeroCta')?.value ?? '';
        contentNext.hero = {
          ...(contentNext.hero || {}),
          title: titleInput.trim() || contentNext.hero?.title || '',
          desc: descInput.trim() || contentNext.hero?.desc || '',
          cta: ctaInput.trim() || contentNext.hero?.cta || '',
        };
        const result = await saveShopSettings({
          content: contentNext,
          heroImages: (window._cmsHeroDraft || []).slice(0, 10),
        });
        // Always re-hydrate storefront from SHOP_CONFIG (same source as public load)
        applyShopConfig();
        if (typeof applyStoreContent === 'function') applyStoreContent();
        refreshHeroSlides();
        if (result?.ok) renderAdminBanners();
      });
    }

    function renderAdminMedia() {
      const photos = Array.isArray(SHOP_CONFIG.storefrontPhotos)
        ? SHOP_CONFIG.storefrontPhotos.map((p) => ({ ...p }))
        : [];
      window._cmsStorefrontDraft = photos;
      const reviews = mergeStoreContent(SHOP_CONFIG.content || {}).reviews?.items || [];
      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        <div class="admin-section-title"><span>รูปภาพและสื่อ</span></div>
        <p style="font-size:0.88rem;color:var(--text-soft);margin:0 0 1rem;line-height:1.5;">
          จัดการภาพหน้าร้าน (<code>storefront_photos</code>) และสรุปรูปรีวิว —
          ระบบเดิมเก็บเป็น URL / data URL ใน jsonb (ยังไม่มี Supabase Storage bucket) — ไม่สร้าง bucket ใหม่
        </p>
        <div class="admin-form-card">
          <h3>ภาพหน้าร้าน (${photos.length})</h3>
          <div id="mediaStorefrontList" class="admin-gallery-list" style="margin:0.6rem 0;"></div>
          <label class="btn btn-outline btn-sm" style="justify-content:center;cursor:pointer;">เพิ่มรูปหน้าร้าน
            <input type="file" id="mediaStorefrontUpload" accept="image/*" multiple hidden /></label>
          <div class="admin-actions" style="margin-top:0.75rem;">
            <button type="button" class="btn btn-primary btn-sm" id="mediaSaveBtn">บันทึกภาพหน้าร้าน</button>
            <button type="button" class="btn btn-outline btn-sm" data-jump-content>แก้รูปรีวิวในเนื้อหา</button>
          </div>
        </div>
        <div class="admin-section-title" style="margin-top:1.2rem;"><span>รูปรีวิว (${reviews.length})</span></div>
        <div class="admin-product-list">
          ${reviews.slice(0, 8).map((r) => `
            <article class="admin-product-card">
              <div class="admin-thumb">${r.img ? `<img src="${escapeAttr(r.img)}" alt="">` : '📷'}</div>
              <div class="admin-product-card__body">
                <div class="admin-product-card__name">${escapeHtml(r.name || 'ผู้รีวิว')}</div>
                <div class="admin-product-card__meta">${escapeHtml((r.quote || '').slice(0, 80))}</div>
              </div>
            </article>
          `).join('') || '<div class="empty-admin">ยังไม่มีรีวิว</div>'}
        </div>
      `;
      const paint = () => {
        const list = document.getElementById('mediaStorefrontList');
        if (!list) return;
        const items = window._cmsStorefrontDraft || [];
        list.innerHTML = items.map((p, idx) => `
          <div class="admin-gallery-item">
            <img src="${escapeAttr(p.src || p.url || p)}" alt="">
            <button type="button" data-media-rm="${idx}">ลบ</button>
          </div>`).join('') || '<div class="empty-admin">ยังไม่มีภาพหน้าร้าน</div>';
        list.querySelectorAll('[data-media-rm]').forEach((btn) => {
          btn.addEventListener('click', () => {
            window._cmsStorefrontDraft.splice(Number(btn.getAttribute('data-media-rm')), 1);
            paint();
          });
        });
      };
      paint();
      document.getElementById('mediaStorefrontUpload')?.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        for (const file of files) {
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
            const compressed = await compressImage(dataUrl, 1200, 0.8);
            window._cmsStorefrontDraft.push({ src: compressed, alt: file.name || 'ภาพหน้าร้าน' });
          } catch (_) {
            showToast('อัปโหลดไม่สำเร็จ');
          }
        }
        paint();
      });
      document.getElementById('mediaSaveBtn')?.addEventListener('click', async () => {
        await saveShopSettings({ storefrontPhotos: (window._cmsStorefrontDraft || []).slice() });
        if (typeof applyStoreContent === 'function') applyStoreContent();
        renderAdminMedia();
      });
      adminContent.querySelector('[data-jump-content]')?.addEventListener('click', () => jumpAdminTab('content'));
    }

    let adminCustomerQuery = '';
    let adminCustomerSearchRows = null; // null = show summary from loaded orders
    let adminCustomerSearchMeta = '';

    function summarizeCustomersFromOrders(list) {
      const map = new Map();
      (list || []).forEach((o) => {
        const phone = String(o.phone || o.phoneDisplay || '').replace(/\D/g, '') || String(o.phoneDisplay || o.name || o.id);
        const prev = map.get(phone) || {
          phone: o.phoneDisplay || o.phone || '—',
          name: o.name || '—',
          address: o.address || '',
          orders: 0,
          total: 0,
          lastAt: 0,
          lastId: '',
          statusIndex: o.statusIndex,
          items: o.items || [],
        };
        prev.orders += 1;
        prev.total += Number(o.total) || 0;
        const created = Number(o.createdAt) || 0;
        if (created >= prev.lastAt) {
          prev.lastAt = created;
          prev.lastId = o.id;
          prev.name = o.name || prev.name;
          prev.phone = o.phoneDisplay || o.phone || prev.phone;
          prev.address = o.address || prev.address;
          prev.statusIndex = o.statusIndex;
          prev.items = o.items || prev.items;
        }
        map.set(phone, prev);
      });
      return Array.from(map.values()).sort((a, b) => b.lastAt - a.lastAt);
    }

    function statusLabelForIndex(idx) {
      const s = STATUS_FLOW[Number(idx)] || STATUS_FLOW[0];
      return s?.label || `สถานะ ${idx}`;
    }

    async function runAdminCustomerSearch(rawQuery) {
      const q = String(rawQuery || '').trim();
      adminCustomerQuery = q;
      if (!q) {
        adminCustomerSearchRows = null;
        adminCustomerSearchMeta = '';
        renderAdminCustomers();
        return;
      }
      setAdminSaveStatus('saving', 'กำลังค้นหาลูกค้า…');
      let remote = null;
      if (typeof RachaweiStoreApi !== 'undefined' && typeof RachaweiStoreApi.searchOrdersForAdmin === 'function') {
        remote = await RachaweiStoreApi.searchOrdersForAdmin(q, 50);
      }
      if (remote?.ok) {
        adminCustomerSearchRows = remote.orders || [];
        adminCustomerSearchMeta = remote.orders?.length
          ? `พบ ${remote.orders.length} ออเดอร์จากฐานข้อมูล`
          : 'ไม่พบข้อมูลที่ตรงกับคำค้นหา';
        setAdminSaveStatus(remote.orders?.length ? 'ok' : 'error', adminCustomerSearchMeta);
        renderAdminCustomers();
        return;
      }
      // Fallback: local filter on already-loaded admin orders (still requires admin session to have loaded them)
      const qLower = q.toLowerCase();
      const qDigits = q.replace(/\D/g, '');
      const phoneMode = /^[0-9+().\-\s]+$/.test(q) && qDigits.length >= 3;
      const local = orders.filter((o) => {
        const id = String(o.id || '').toLowerCase();
        const name = String(o.name || '').toLowerCase();
        const phoneDigits = String(o.phoneDisplay || o.phone || '').replace(/\D/g, '');
        const address = String(o.address || '').toLowerCase();
        return (
          id.includes(qLower)
          || name.includes(qLower)
          || address.includes(qLower)
          // Avoid false positives from letters+digits (e.g. ZZZNOMATCH999 → 999)
          || (phoneMode && qDigits.length >= 3 && phoneDigits.includes(qDigits))
          || (phoneMode && qDigits.length >= 9 && phoneDigits.slice(-9) === qDigits.slice(-9))
        );
      });
      adminCustomerSearchRows = local;
      adminCustomerSearchMeta = remote?.message
        ? `${remote.message} — ใช้รายการในเครื่องชั่วคราว${local.length ? ` (พบ ${local.length})` : ' (ไม่พบ)'}`
        : (local.length ? `พบ ${local.length} ออเดอร์ (กรองจากรายการที่โหลดแล้ว)` : 'ไม่พบข้อมูลที่ตรงกับคำค้นหา');
      setAdminSaveStatus(local.length ? 'ok' : 'error', adminCustomerSearchMeta);
      renderAdminCustomers();
    }

    function renderAdminCustomers() {
      const searching = adminCustomerSearchRows != null;
      const hitOrders = searching ? adminCustomerSearchRows : [];
      const rows = searching
        ? hitOrders.map((o) => ({
            phone: o.phoneDisplay || o.phone || '—',
            name: o.name || '—',
            address: o.address || '',
            orders: 1,
            total: Number(o.total) || 0,
            lastAt: Number(o.createdAt) || 0,
            lastId: o.id,
            statusIndex: o.statusIndex,
            items: o.items || [],
            order: o,
          }))
        : summarizeCustomersFromOrders(orders);

      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        ${adminOrdersStatusBannerHtml()}
        <div class="admin-section-title"><span>ค้นหาลูกค้า / ออเดอร์</span></div>
        <p style="font-size:0.88rem;color:var(--text-soft);margin:0 0 0.75rem;line-height:1.5;">
          ค้นด้วย <strong>เบอร์โทร</strong> หรือ <strong>เลขที่คำสั่งซื้อ</strong> — เฉพาะแอดมินที่ login แล้ว
          (RPC <code>store_admin_search_orders</code> / SQL 011)
        </p>
        <div class="admin-order-filters" style="margin-bottom:1rem;">
          <input type="search" class="admin-input" id="adminCustomerSearch"
            placeholder="เช่น 0814707089 หรือ RW2026…"
            value="${escapeHtml(adminCustomerQuery)}"
            autocomplete="off" />
          <button type="button" class="btn btn-primary btn-sm" id="adminCustomerSearchBtn">ค้นหา</button>
          <button type="button" class="btn btn-outline btn-sm" id="adminCustomerSearchClear">ล้าง</button>
        </div>
        ${adminCustomerSearchMeta
          ? `<p style="font-size:0.85rem;margin:0 0 0.75rem;color:var(--text-soft);">${escapeHtml(adminCustomerSearchMeta)}</p>`
          : ''}
        <div class="admin-section-title"><span>${searching ? `ผลค้นหา (${rows.length})` : `ลูกค้าจากออเดอร์ที่โหลดแล้ว (${rows.length})`}</span></div>
        ${rows.length === 0
          ? `<div class="empty-admin">${searching ? 'ไม่พบข้อมูล' : 'ยังไม่มีข้อมูลลูกค้าจากออเดอร์'}</div>`
          : `
          <div class="admin-product-list" style="display:flex;">
            ${rows.slice(0, 80).map((c) => {
              const itemLine = (c.items || [])
                .slice(0, 4)
                .map((it) => `${it.emoji || '🧺'} ${it.name || it.product_name || ''} × ${it.qty || 0}`)
                .join('<br>');
              return `
              <article class="admin-product-card" style="grid-template-columns:1fr;">
                <div class="admin-product-card__body">
                  <div class="admin-product-card__name">${escapeHtml(c.name)}</div>
                  <div class="admin-product-card__meta">
                    โทร: ${escapeHtml(c.phone)}
                    ${c.lastId ? `<br>ออเดอร์: <strong>${escapeHtml(c.lastId)}</strong>` : ''}
                    ${c.statusIndex != null ? `<br>สถานะ: ${escapeHtml(statusLabelForIndex(c.statusIndex))}` : ''}
                    ${c.address ? `<br>ที่อยู่: ${escapeHtml(c.address)}` : ''}
                    <br>${searching ? `ยอด ${formatPrice(c.total)}` : `${c.orders} ออเดอร์ · รวม ${formatPrice(c.total)}`}
                    ${c.lastAt ? `<br>ล่าสุด ${formatDateTime(c.lastAt)}` : ''}
                    ${itemLine ? `<br><span style="opacity:0.9">${itemLine}</span>` : ''}
                  </div>
                  ${c.lastId ? `<div class="admin-actions" style="margin-top:0.45rem;">
                    <button type="button" class="btn btn-outline btn-xs" data-open-order="${escapeAttr(c.lastId)}">เปิดออเดอร์</button>
                  </div>` : ''}
                </div>
              </article>`;
            }).join('')}
          </div>`}
      `;

      const run = () => {
        const input = document.getElementById('adminCustomerSearch');
        void runAdminCustomerSearch(input?.value || '');
      };
      document.getElementById('adminCustomerSearchBtn')?.addEventListener('click', run);
      document.getElementById('adminCustomerSearch')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          run();
        }
      });
      document.getElementById('adminCustomerSearchClear')?.addEventListener('click', () => {
        adminCustomerQuery = '';
        adminCustomerSearchRows = null;
        adminCustomerSearchMeta = '';
        renderAdminCustomers();
      });
      adminContent.querySelectorAll('[data-open-order]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-open-order');
          const hit = (adminCustomerSearchRows || []).find((x) => String(x.id) === String(id));
          if (hit && !orders.some((x) => String(x.id) === String(id))) {
            orders.unshift(hit);
          }
          if (id && typeof window.adminViewOrderDetail === 'function') {
            window.adminViewOrderDetail(id);
          } else if (id) {
            adminOrderQuery = id;
            jumpAdminTab('orders');
          }
        });
      });
    }

    function getFilteredAdminOrders() {
      const q = String(adminOrderQuery || '').trim().toLowerCase();
      const qDigits = q.replace(/\D/g, '');
      return orders.filter((o) => {
        if (adminOrderStatusFilter !== 'all' && String(o.statusIndex) !== String(adminOrderStatusFilter)) {
          return false;
        }
        if (adminOrderSlipFilter === 'has' && !o.paymentSlip) return false;
        if (adminOrderSlipFilter === 'wait' && (!paymentNeedsSlip(o.method) || o.paymentSlip)) return false;
        if (adminOrderDateFrom) {
          const from = Date.parse(`${adminOrderDateFrom}T00:00:00`);
          const created = Number(o.createdAt) || 0;
          if (created < from) return false;
        }
        if (!q) return true;
        const id = String(o.id || '').toLowerCase();
        const name = String(o.name || '').toLowerCase();
        const phone = String(o.phoneDisplay || o.phone || '').toLowerCase();
        const phoneDigits = phone.replace(/\D/g, '');
        const address = String(o.address || '').toLowerCase();
        return (
          id.includes(q)
          || name.includes(q)
          || phone.includes(q)
          || address.includes(q)
          || (qDigits.length >= 3 && phoneDigits.includes(qDigits))
        );
      });
    }

    function renderAdminOrders() {
      closeAllAdminOrderMenus();
      const cloudMode = isSupabaseReady();
      const blocked = Boolean(adminOrdersError) && cloudMode;
      const filtered = blocked ? [] : getFilteredAdminOrders();
      const statusOptions = STATUS_FLOW.map((s, i) =>
        `<option value="${i}" ${String(adminOrderStatusFilter) === String(i) ? 'selected' : ''}>${s.label}</option>`
      ).join('');
      adminContent.innerHTML = `
        ${adminCloudStatusBannerHtml()}
        ${adminOrdersStatusBannerHtml()}
        <div class="admin-section-title">
          <span>ออเดอร์ทั้งหมด ${blocked ? '' : `(${filtered.length}${filtered.length !== orders.length ? ` / ${orders.length}` : ''})`}</span>
        </div>
        ${blocked
          ? `<div class="empty-admin">ไม่สามารถแสดงรายการออเดอร์ได้<br><small>${escapeHtml(adminOrdersError)}</small></div>`
          : (orders.length === 0
            ? '<div class="empty-admin">ยังไม่มีออเดอร์<br><small>เมื่อลูกค้าสั่งซื้อ จะแสดงที่นี่จาก public.store_orders</small></div>'
            : `
          <div class="admin-order-filters">
            <input type="search" class="admin-input" id="adminOrderSearch" placeholder="ค้นหา เลขออเดอร์ / ชื่อ / เบอร์ / ที่อยู่" value="${escapeHtml(adminOrderQuery)}" />
            <input type="date" class="admin-input" id="adminOrderDateFrom" aria-label="ตั้งแต่วันที่" value="${escapeHtml(adminOrderDateFrom)}" />
            <select class="admin-input" id="adminOrderStatusFilter" aria-label="กรองสถานะ">
              <option value="all" ${adminOrderStatusFilter === 'all' ? 'selected' : ''}>ทุกสถานะ</option>
              ${statusOptions}
            </select>
            <select class="admin-input" id="adminOrderSlipFilter" aria-label="กรองสลิป">
              <option value="all" ${adminOrderSlipFilter === 'all' ? 'selected' : ''}>สลิปทั้งหมด</option>
              <option value="wait" ${adminOrderSlipFilter === 'wait' ? 'selected' : ''}>รอสลิป</option>
              <option value="has" ${adminOrderSlipFilter === 'has' ? 'selected' : ''}>มีสลิปแล้ว</option>
            </select>
          </div>
          ${filtered.length === 0
            ? '<div class="empty-admin">ไม่พบออเดอร์ที่ตรงเงื่อนไข</div>'
            : `
          <div class="admin-table-wrap">
            <table class="admin-table admin-orders-table">
              <thead>
                <tr>
                  <th>เลขที่</th>
                  <th>ลูกค้า / ที่อยู่</th>
                  <th>รายการ</th>
                  <th>ยอด</th>
                  <th>สลิป</th>
                  <th>สถานะ</th>
                  <th>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.map(o => {
                  const flow = o.method === 'cod' ? COD_FLOW : STATUS_FLOW;
                  const st = flow[o.statusIndex] || flow[0];
                  const items = (o.items || []).map(i => `${i.emoji || ''} ${escapeHtml(i.name || '')}×${i.qty}`).join('<br>');
                  const opts = flow.map((s, i) =>
                    `<option value="${i}" ${i === o.statusIndex ? 'selected' : ''}>${s.label}</option>`
                  ).join('');
                  const breakdown = [
                    `สินค้า ${formatPrice(o.subtotal || 0)}`,
                    (o.promoDiscount > 0 ? `โปร −${formatPrice(o.promoDiscount)}` : null),
                    `ส่ง ${formatPrice(o.shippingFee || 0)}`,
                  ].filter(Boolean).join(' · ');
                  const oid = escapeAttr(o.id);
                  const testBadge = isProtectedTestOrder(o.id)
                    ? '<span class="admin-order-test-badge" title="รายการทดสอบ — ห้ามลบ/แก้สถานะอัตโนมัติ">TEST</span>'
                    : '';
                  return `<tr data-order-id="${oid}">
                    <td><strong>${escapeHtml(o.id)}</strong>${testBadge}<br><small>${formatDateTime(o.createdAt)}</small></td>
                    <td>
                      <strong>${escapeHtml(o.name || '')}</strong><br>
                      <small>${escapeHtml(o.phoneDisplay || '')}</small><br>
                      <small style="color:var(--text-soft)">${escapeHtml((o.address || '').replace(/\n/g, ', ').slice(0, 80))}</small>
                      ${o.note ? `<br><small style="color:var(--rattan-deep)">โน้ต: ${escapeHtml(o.note)}</small>` : ''}
                    </td>
                    <td style="font-size:0.8rem;">${items || '—'}</td>
                    <td>${formatPrice(o.total)}<br><small>${methodLabel(o.method)}</small><br><small style="color:var(--text-soft)">${breakdown}</small></td>
                    <td style="font-size:0.78rem;">
                      ${o.paymentSlip && o.paymentSlip !== '__remote__'
                        ? `<div class="admin-slip-actions">
                            <button type="button" class="btn btn-outline btn-xs" onclick="adminViewSlip('${oid}')">🧾 ดู</button>
                            <button type="button" class="btn btn-primary btn-xs" onclick="adminConfirmPayment('${oid}')">✓ ยืนยัน</button>
                            <button type="button" class="btn btn-outline btn-xs" onclick="adminRejectSlip('${oid}')">✕ ปฏิเสธ</button>
                          </div>`
                        : (o.paymentSlip === '__remote__'
                          ? `<div class="admin-slip-actions">
                            <span style="color:#2e7d32;">มีสลิป</span>
                            <button type="button" class="btn btn-outline btn-xs" onclick="adminViewSlip('${oid}')">🧾 ดู</button>
                            <button type="button" class="btn btn-primary btn-xs" onclick="adminConfirmPayment('${oid}')">✓ ยืนยัน</button>
                            <button type="button" class="btn btn-outline btn-xs" onclick="adminRejectSlip('${oid}')">✕ ปฏิเสธ</button>
                          </div>`
                          : (paymentNeedsSlip(o.method) ? '<span style="color:var(--text-soft);">รอสลิป</span>' : '—'))}
                    </td>
                    <td><span class="status-badge-tag ${st.badge}">${st.label}</span></td>
                    <td>
                      <div class="admin-order-manage">
                        <button type="button" class="btn btn-primary btn-xs admin-order-detail-btn" data-order-action="detail" data-order-id="${oid}">ดูรายละเอียด</button>
                        <select class="status-select" aria-label="เปลี่ยนสถานะออเดอร์ ${oid}" data-order-action="status" data-order-id="${oid}">
                          ${opts}
                        </select>
                        <div class="admin-actions">
                          <button type="button" class="btn btn-outline btn-xs admin-order-print-btn" data-order-action="print" data-order-id="${oid}">🖨️ ใบปะหน้า</button>
                          <div class="admin-order-menu">
                            <button type="button" class="btn btn-outline btn-xs admin-order-menu-btn" aria-label="เมนูออเดอร์" aria-haspopup="true" aria-expanded="false" data-order-action="menu" data-order-id="${oid}">⋯</button>
                            <div class="admin-order-menu-panel" id="adminOrderMenu-${oid}" hidden data-order-menu-panel="${oid}">
                              <button type="button" class="admin-order-menu-item" data-order-action="detail" data-order-id="${oid}">ดูรายละเอียด</button>
                              <button type="button" class="admin-order-menu-item admin-order-menu-item--danger" data-order-action="delete" data-order-id="${oid}">ลบออเดอร์</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
        `)}
      `;
      bindAdminOrdersRetry();
      bindAdminOrderMenus();
      const searchEl = document.getElementById('adminOrderSearch');
      const statusEl = document.getElementById('adminOrderStatusFilter');
      const slipEl = document.getElementById('adminOrderSlipFilter');
      const dateEl = document.getElementById('adminOrderDateFrom');
      if (searchEl) {
        searchEl.addEventListener('input', () => {
          adminOrderQuery = searchEl.value;
          renderAdminOrders();
          const again = document.getElementById('adminOrderSearch');
          if (again) {
            again.focus();
            const len = again.value.length;
            again.setSelectionRange(len, len);
          }
        });
      }
      if (statusEl) {
        statusEl.addEventListener('change', () => {
          adminOrderStatusFilter = statusEl.value;
          renderAdminOrders();
        });
      }
      if (slipEl) {
        slipEl.addEventListener('change', () => {
          adminOrderSlipFilter = slipEl.value;
          renderAdminOrders();
        });
      }
      if (dateEl) {
        dateEl.addEventListener('change', () => {
          adminOrderDateFrom = dateEl.value || '';
          renderAdminOrders();
        });
      }
    }

    window.adminConfirmPayment = async function(id) {
      const o = orders.find((x) => x.id === id);
      if (!o) return;
      if (o.statusIndex === ORDER_CANCELLED_INDEX) {
        showToast('ออเดอร์นี้ยกเลิกแล้ว');
        return;
      }
      const idx = 1;
      o.statusIndex = idx;
      if (!o.history.find((h) => h.index === idx)) {
        o.history.push({ index: idx, at: Date.now(), note: 'admin_confirm_payment' });
      }
      saveOrders();
      if (isSupabaseReady() && adminLoggedIn) {
        const remote = await RachaweiStoreApi.updateOrderStatus(id, o.statusIndex, o.history);
        if (!remote.ok) {
          showToast('ยืนยันชำระบนคลาวด์ไม่สำเร็จ');
          renderAdminOrders();
          return;
        }
      }
      showToast('ยืนยันการชำระแล้ว ✓');
      renderAdminOrders();
    };

    window.adminRejectSlip = async function(id) {
      const o = orders.find((x) => x.id === id);
      if (!o) return;
      if (!confirm(`ปฏิเสธสลิปออเดอร์ ${id}?\n\nสลิปจะถูกลบและสถานะกลับเป็นรอชำระ/รอสลิป`)) return;
      if (isSupabaseReady() && adminLoggedIn && typeof RachaweiStoreApi.rejectPaymentSlipForAdmin === 'function') {
        const remote = await RachaweiStoreApi.rejectPaymentSlipForAdmin(id);
        if (!remote.ok) {
          showToast(remote.message || remote.error || 'ปฏิเสธสลิปไม่สำเร็จ');
          return;
        }
      }
      o.paymentSlip = null;
      o.slipUploadedAt = null;
      o.statusIndex = 0;
      o.history.push({ index: 0, at: Date.now(), note: 'admin_reject_slip' });
      saveOrders();
      await refreshAdminOrdersFromSupabase();
      renderAdminOrders();
      showToast('ปฏิเสธสลิปแล้ว — รอลูกค้าแนบใหม่');
    };

    let adminOrderDetailOpenId = null;
    let adminDeleteBusy = false;
    let adminOrderMenuPortalHome = null;

    function closeAllAdminOrderMenus() {
      document.querySelectorAll('.admin-order-menu-panel').forEach((panel) => {
        panel.hidden = true;
        panel.classList.remove('is-open');
        panel.style.top = '';
        panel.style.left = '';
        panel.style.right = '';
        // Return portaled panels to their original host so re-render stays consistent
        const homeId = panel.getAttribute('data-menu-home');
        if (homeId) {
          const home = document.getElementById(homeId);
          if (home && panel.parentElement !== home) home.appendChild(panel);
        } else if (adminOrderMenuPortalHome && panel.parentElement === document.body) {
          adminOrderMenuPortalHome.appendChild(panel);
        }
      });
      document.querySelectorAll('.admin-order-menu-btn').forEach((btn) => {
        btn.setAttribute('aria-expanded', 'false');
      });
      document.querySelectorAll('.admin-table-wrap--menu-open').forEach((wrap) => {
        wrap.classList.remove('admin-table-wrap--menu-open');
      });
      adminOrderMenuPortalHome = null;
    }

    function bindAdminOrderMenus() {
      if (bindAdminOrderMenus._bound) return;
      bindAdminOrderMenus._bound = true;

      // Event delegation — reliable on iOS Safari (avoids inline onclick + scroll races)
      document.addEventListener('click', (e) => {
        const actionEl = e.target.closest('[data-order-action]');
        if (actionEl) {
          const action = actionEl.getAttribute('data-order-action');
          const orderId = String(actionEl.getAttribute('data-order-id') || '').trim();
          if (action === 'menu') {
            e.preventDefault();
            e.stopPropagation();
            adminToggleOrderMenu(e, orderId, actionEl);
            return;
          }
          if (action === 'detail') {
            e.preventDefault();
            e.stopPropagation();
            adminViewOrderDetail(orderId);
            return;
          }
          if (action === 'delete') {
            e.preventDefault();
            e.stopPropagation();
            void adminDeleteOrder(orderId);
            return;
          }
          if (action === 'print') {
            e.preventDefault();
            e.stopPropagation();
            adminPrintOrder(orderId);
            return;
          }
          if (action === 'close-detail') {
            e.preventDefault();
            e.stopPropagation();
            closeAdminOrderDetail();
            return;
          }
          if (action === 'save-status') {
            e.preventDefault();
            e.stopPropagation();
            const sel = document.getElementById('adminOrderDetailStatus');
            void adminSetOrderStatus(orderId, sel ? sel.value : '');
            return;
          }
          if (action === 'view-slip') {
            e.preventDefault();
            e.stopPropagation();
            adminViewSlip(orderId);
            return;
          }
        }

        // Outside click closes ⋯ menu (but not when tapping inside portaled panel)
        if (e.target.closest('.admin-order-menu') || e.target.closest('.admin-order-menu-panel')) return;
        closeAllAdminOrderMenus();
      }, false);

      document.addEventListener('change', (e) => {
        const el = e.target.closest('[data-order-action="status"]');
        if (!el) return;
        const orderId = String(el.getAttribute('data-order-id') || '').trim();
        void adminSetOrderStatus(orderId, el.value);
      }, false);

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          closeAllAdminOrderMenus();
          closeAdminOrderDetail();
        }
      });
      window.addEventListener('resize', () => closeAllAdminOrderMenus(), { passive: true });
      // Do NOT close menus on scroll/capture — iOS Safari fires scroll when the
      // address bar moves or overflow rubber-bands, which closed the ⋯ menu
      // before users could tap "ดูรายละเอียด" / "ลบออเดอร์".
    }

    function positionAdminOrderMenu(panel, btn) {
      const rect = btn.getBoundingClientRect();
      const panelWidth = Math.max(152, panel.offsetWidth || 152);
      const gap = 6;
      let top = rect.bottom + gap;
      let left = rect.right - panelWidth;
      const vw = window.innerWidth || document.documentElement.clientWidth;
      const vh = window.innerHeight || document.documentElement.clientHeight;
      if (left < 8) left = 8;
      if (left + panelWidth > vw - 8) left = Math.max(8, vw - panelWidth - 8);
      panel.hidden = false;
      panel.classList.add('is-open');
      // Measure after unhiding
      const ph = panel.offsetHeight || 88;
      if (top + ph > vh - 8) {
        top = Math.max(8, rect.top - ph - gap);
      }
      panel.style.top = `${Math.round(top)}px`;
      panel.style.left = `${Math.round(left)}px`;
      panel.style.right = 'auto';
    }

    window.adminToggleOrderMenu = function(event, id, btnEl) {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      const orderId = String(id || '').trim();
      const panel = document.getElementById(`adminOrderMenu-${orderId}`)
        || document.querySelector(`[data-order-menu-panel="${CSS.escape ? CSS.escape(orderId) : orderId}"]`);
      const btn = btnEl
        || (event && event.currentTarget && event.currentTarget.getAttribute?.('data-order-action') === 'menu'
          ? event.currentTarget
          : null)
        || document.querySelector(`.admin-order-menu-btn[data-order-id="${orderId}"]`);
      if (!panel) {
        showToast('เปิดเมนูออเดอร์ไม่สำเร็จ');
        return;
      }
      const willOpen = panel.hidden || !panel.classList.contains('is-open');
      closeAllAdminOrderMenus();
      if (willOpen && btn) {
        const wrap = btn.closest('.admin-table-wrap');
        if (wrap) wrap.classList.add('admin-table-wrap--menu-open');
        // Portal to <body> so position:fixed is not trapped by admin-overlay
        // backdrop-filter (iOS Safari containing-block bug).
        const home = panel.parentElement;
        if (home && home !== document.body) {
          if (!panel.id) panel.id = `adminOrderMenu-${orderId}`;
          panel.setAttribute('data-menu-home', home.id || (home.id = `adminOrderMenuHome-${orderId}`));
          adminOrderMenuPortalHome = home;
          document.body.appendChild(panel);
        }
        positionAdminOrderMenu(panel, btn);
        btn.setAttribute('aria-expanded', 'true');
      }
    };

    const adminOrderDetailModal = document.getElementById('adminOrderDetailModal');
    const adminOrderDetailBody = document.getElementById('adminOrderDetailBody');
    const adminOrderDetailActions = document.getElementById('adminOrderDetailActions');
    const adminOrderDetailTitle = document.getElementById('adminOrderDetailTitle');

    function setAdminOrdersBackdropInert(inert) {
      const overlay = document.getElementById('adminOverlay');
      if (!overlay) return;
      if (inert) {
        overlay.classList.add('admin-overlay--detail-open');
        overlay.setAttribute('aria-hidden', 'true');
        try { overlay.inert = true; } catch (_) { /* older WebKit */ }
      } else {
        overlay.classList.remove('admin-overlay--detail-open');
        overlay.removeAttribute('aria-hidden');
        try { overlay.inert = false; } catch (_) { /* older WebKit */ }
      }
    }

    function closeAdminOrderDetail() {
      if (!adminOrderDetailModal) return;
      adminOrderDetailOpenId = null;
      adminOrderDetailModal.classList.remove('open');
      adminOrderDetailModal.hidden = true;
      adminOrderDetailModal.setAttribute('hidden', '');
      adminOrderDetailModal.removeAttribute('data-open-order-id');
      if (adminOrderDetailBody) adminOrderDetailBody.innerHTML = '';
      if (adminOrderDetailActions) adminOrderDetailActions.innerHTML = '';
      if (adminOrderDetailTitle) adminOrderDetailTitle.textContent = 'รายละเอียดออเดอร์';
      setAdminOrdersBackdropInert(false);
    }

    function renderAdminOrderDetailContent(o) {
      const flow = o.method === 'cod' ? COD_FLOW : STATUS_FLOW;
      const st = flow[o.statusIndex] || flow[0];
      const oid = escapeAttr(o.id);
      const testBadge = isProtectedTestOrder(o.id)
        ? '<span class="admin-order-test-badge">TEST</span>'
        : '';
      const itemRows = (o.items || []).map((i) => {
        const line = (Number(i.price) || 0) * (Number(i.qty) || 0);
        return `<tr>
          <td>${i.emoji ? `${escapeHtml(i.emoji)} ` : ''}${escapeHtml(i.name || '—')}</td>
          <td>${Number(i.qty) || 0}</td>
          <td>${formatPrice(i.price || 0)}</td>
          <td>${formatPrice(line)}</td>
        </tr>`;
      }).join('') || '<tr><td colspan="4">ไม่มีรายการสินค้า</td></tr>';
      const opts = flow.map((s, i) =>
        `<option value="${i}" ${i === o.statusIndex ? 'selected' : ''}>${s.label}</option>`
      ).join('');
      const slipLabel = o.paymentSlip
        ? (o.paymentSlip === '__remote__' ? 'มีสลิปบนคลาวด์' : 'มีสลิปแนบ')
        : (paymentNeedsSlip(o.method) ? 'รอสลิป' : '—');
      const deleteDisabled = adminDeleteBusy ? 'disabled' : '';

      if (adminOrderDetailTitle) {
        adminOrderDetailTitle.innerHTML = `ออเดอร์ ${escapeHtml(o.id)}${testBadge}`;
      }
      if (adminOrderDetailBody) {
        adminOrderDetailBody.innerHTML = `
          <dl class="admin-order-detail-grid">
            <div class="admin-order-detail-row"><dt>เลขออเดอร์</dt><dd><strong>${escapeHtml(o.id)}</strong>${testBadge}</dd></div>
            <div class="admin-order-detail-row"><dt>วันเวลา</dt><dd>${formatDateTime(o.createdAt)}</dd></div>
            <div class="admin-order-detail-row"><dt>ลูกค้า</dt><dd>${escapeHtml(o.name || '—')}<br><small>${escapeHtml(o.phoneDisplay || o.phone || '')}</small></dd></div>
            <div class="admin-order-detail-row"><dt>ที่อยู่</dt><dd>${escapeHtml(o.address || '—')}</dd></div>
            ${o.note ? `<div class="admin-order-detail-row"><dt>โน้ต</dt><dd>${escapeHtml(o.note)}</dd></div>` : ''}
            <div class="admin-order-detail-row"><dt>ชำระเงิน</dt><dd>${methodLabel(o.method)} · สลิป: ${slipLabel}</dd></div>
            <div class="admin-order-detail-row"><dt>สถานะ</dt><dd><span class="status-badge-tag ${st.badge}">${st.label}</span></dd></div>
          </dl>
          <table class="admin-order-detail-items">
            <thead><tr><th>สินค้า</th><th>จำนวน</th><th>ราคา</th><th>รวม</th></tr></thead>
            <tbody>${itemRows}</tbody>
          </table>
          <dl class="admin-order-detail-grid">
            <div class="admin-order-detail-row"><dt>สินค้า</dt><dd>${formatPrice(o.subtotal || 0)}</dd></div>
            ${(o.promoDiscount > 0) ? `<div class="admin-order-detail-row"><dt>โปรโมชัน</dt><dd>−${formatPrice(o.promoDiscount)}</dd></div>` : ''}
            <div class="admin-order-detail-row"><dt>ค่าส่ง</dt><dd>${formatPrice(o.shippingFee || 0)}</dd></div>
            <div class="admin-order-detail-row"><dt>ยอดรวม</dt><dd><strong>${formatPrice(o.total)}</strong></dd></div>
          </dl>
        `;
      }
      if (adminOrderDetailActions) {
        adminOrderDetailActions.innerHTML = `
          <div class="admin-order-status-row">
            <label class="visually-hidden" for="adminOrderDetailStatus">สถานะออเดอร์</label>
            <select class="status-select" id="adminOrderDetailStatus" aria-label="เปลี่ยนสถานะออเดอร์" data-order-action="status" data-order-id="${oid}">
              ${opts}
            </select>
            <button type="button" class="btn btn-primary btn-xs" id="adminOrderDetailSaveStatus" data-order-action="save-status" data-order-id="${oid}">บันทึกสถานะ</button>
          </div>
          <button type="button" class="btn btn-outline" data-order-action="print" data-order-id="${oid}">🖨️ พิมพ์ใบปะหน้า</button>
          ${o.paymentSlip && o.paymentSlip !== '__remote__'
            ? `<button type="button" class="btn btn-outline" data-order-action="view-slip" data-order-id="${oid}">🧾 ดูสลิป</button>`
            : ''}
          <button type="button" class="btn btn-outline admin-order-delete-btn" style="color:#a93226;border-color:rgba(169,50,38,0.35);" data-order-action="delete" data-order-id="${oid}" ${deleteDisabled}>${adminDeleteBusy ? 'กำลังลบ…' : 'ลบออเดอร์'}</button>
          <button type="button" class="btn btn-outline" id="adminOrderDetailClose2" data-order-action="close-detail">ปิด</button>
        `;
        // Direct listener backup (in addition to delegation) — reliable when modal scrolls on iOS
        document.getElementById('adminOrderDetailClose2')?.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeAdminOrderDetail();
        });
      }
      if (adminOrderDetailModal) {
        adminOrderDetailModal.setAttribute('data-open-order-id', o.id);
      }
    }

    window.adminViewOrderDetail = function(id) {
      closeAllAdminOrderMenus();
      const orderId = String(id || '').trim();
      const o = orders.find((x) => x.id === orderId);
      if (!o) {
        showToast('ไม่พบออเดอร์นี้ในรายการ');
        return;
      }
      if (!adminOrderDetailModal) {
        showToast('เปิดหน้ารายละเอียดไม่สำเร็จ');
        return;
      }
      // Clear stale content first so a previous order never flashes/sticks
      if (adminOrderDetailBody) adminOrderDetailBody.innerHTML = '';
      if (adminOrderDetailActions) adminOrderDetailActions.innerHTML = '';
      if (adminOrderDetailTitle) adminOrderDetailTitle.textContent = 'กำลังโหลด…';
      adminOrderDetailOpenId = orderId;
      renderAdminOrderDetailContent(o);
      // Re-check — avoid showing wrong order if list changed mid-open
      if (adminOrderDetailOpenId !== orderId) return;
      adminOrderDetailModal.hidden = false;
      adminOrderDetailModal.removeAttribute('hidden');
      adminOrderDetailModal.classList.add('open');
      setAdminOrdersBackdropInert(true);
      try {
        document.getElementById('adminOrderDetailClose2')?.focus({ preventScroll: true });
      } catch (_) { /* ignore */ }
    };

    document.getElementById('adminOrderDetailClose')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAdminOrderDetail();
    });
    adminOrderDetailModal?.addEventListener('click', (e) => {
      // Backdrop only — do not stopPropagation on the card (delegation needs bubble)
      if (e.target === adminOrderDetailModal) closeAdminOrderDetail();
    });

    function confirmProtectedTestOrderAction(orderId, actionLabel) {
      if (!isProtectedTestOrder(orderId)) return true;
      return confirm(
        `รายการนี้เป็นออเดอร์ทดสอบ (${orderId})\n\nยืนยันที่จะ${actionLabel}จริงหรือไม่?\n\nห้ามลบ/แก้สถานะอัตโนมัติ — กดยกเลิกหากไม่แน่ใจ`,
      );
    }

    function refreshOpenAdminOrderDetail(orderId) {
      if (!adminOrderDetailModal?.classList.contains('open')) return;
      const openId = adminOrderDetailOpenId || adminOrderDetailModal.getAttribute('data-open-order-id');
      if (orderId && openId && orderId !== openId) return;
      const fresh = orders.find((x) => x.id === (orderId || openId));
      if (fresh) renderAdminOrderDetailContent(fresh);
      else closeAdminOrderDetail();
    }

    window.adminSetOrderStatus = async function(id, idxStr) {
      const orderId = String(id || '').trim();
      const o = orders.find((x) => x.id === orderId);
      if (!o) {
        showToast('ไม่พบออเดอร์นี้ในรายการ');
        return;
      }
      const idx = parseInt(idxStr, 10);
      if (Number.isNaN(idx)) {
        showToast('สถานะไม่ถูกต้อง');
        renderAdminOrders();
        refreshOpenAdminOrderDetail(orderId);
        return;
      }
      if (idx === o.statusIndex) {
        showToast('สถานะนี้ถูกเลือกอยู่แล้ว');
        return;
      }
      if (!confirmProtectedTestOrderAction(orderId, 'เปลี่ยนสถานะ')) {
        renderAdminOrders();
        refreshOpenAdminOrderDetail(orderId);
        return;
      }
      if (idx === ORDER_CANCELLED_INDEX && !confirm(`ยกเลิกออเดอร์ ${orderId}?\n\nระบบจะคืนสต็อกสินค้า (หลังรัน SQL 010) และไม่สามารถกู้คืนออเดอร์ได้`)) {
        renderAdminOrders();
        refreshOpenAdminOrderDetail(orderId);
        return;
      }

      const prevIndex = o.statusIndex;
      const prevHistory = Array.isArray(o.history) ? o.history.slice() : [];
      o.statusIndex = idx;
      if (!o.history.find((h) => h.index === idx)) {
        o.history.push({ index: idx, at: Date.now() });
      }
      saveOrders();

      if (isSupabaseReady() && adminLoggedIn) {
        const remote = await RachaweiStoreApi.updateOrderStatus(orderId, o.statusIndex, o.history);
        if (!remote.ok) {
          o.statusIndex = prevIndex;
          o.history = prevHistory;
          saveOrders();
          showToast(remote.message || remote.error || 'อัปเดตสถานะบนคลาวด์ไม่สำเร็จ');
          renderAdminOrders();
          refreshOpenAdminOrderDetail(orderId);
          return;
        }
        if (idx === ORDER_CANCELLED_INDEX) {
          try {
            const fresh = await fetchLiveCatalogProducts({ force: true });
            if (Array.isArray(fresh) && fresh.length) {
              products = fresh;
              renderProducts(catalogFilter);
            }
          } catch (_) { /* ignore */ }
        }
        await refreshAdminOrdersFromSupabase();
      } else if (isSupabaseReady() && !adminLoggedIn) {
        o.statusIndex = prevIndex;
        o.history = prevHistory;
        saveOrders();
        showToast('ต้องเข้าสู่ระบบแอดมินก่อนเปลี่ยนสถานะ');
        renderAdminOrders();
        refreshOpenAdminOrderDetail(orderId);
        return;
      }

      showToast(idx === ORDER_CANCELLED_INDEX ? 'ยกเลิกออเดอร์และคืนสต็อกแล้ว ✓' : 'อัปเดตสถานะแล้ว ✓');
      renderAdminOrders();
      refreshOpenAdminOrderDetail(orderId);
    };

    window.adminDeleteOrder = async function(id) {
      closeAllAdminOrderMenus();
      const orderId = String(id || '').trim();
      if (!orderId) return;
      if (adminDeleteBusy) {
        showToast('กำลังลบออเดอร์อยู่ กรุณารอสักครู่');
        return;
      }
      const o = orders.find((x) => x.id === orderId);
      if (!o) {
        showToast('ไม่พบออเดอร์นี้ในรายการ');
        return;
      }

      const itemCount = Array.isArray(o.items) ? o.items.length : 0;
      const hasSlip = Boolean(o.paymentSlip);
      const confirmed = confirm(
        `ยืนยันลบออเดอร์?\n\nเลขที่: ${orderId}\nลูกค้า: ${o.name || '—'}\nรายการสินค้า: ${itemCount} รายการ\nสลิป/ชำระเงิน: ${hasSlip ? 'มีข้อมูลแนบ' : 'ไม่มี'}\n\nการลบจะลบรายการสินค้าในออเดอร์นี้ด้วย และไม่สามารถกู้คืนได้`,
      );
      if (!confirmed) return;
      if (!confirmProtectedTestOrderAction(orderId, 'ลบ')) return;

      if (!adminLoggedIn) {
        showToast('ต้องเข้าสู่ระบบแอดมินก่อนลบออเดอร์');
        return;
      }
      if (!isSupabaseReady() || typeof RachaweiStoreApi.deleteOrderForAdmin !== 'function') {
        showToast('ลบออเดอร์ไม่สำเร็จ: ยังไม่ได้เชื่อมต่อ Supabase — ไม่ได้ลบรายการออกจากหน้าจอ');
        return;
      }

      const setDeleteButtonsBusy = (busy) => {
        document.querySelectorAll(`[data-order-action="delete"][data-order-id="${orderId}"]`).forEach((btn) => {
          btn.disabled = busy;
          btn.textContent = busy ? 'กำลังลบ…' : 'ลบออเดอร์';
        });
      };

      // Claim busy BEFORE any await so a second click cannot race past the guard
      adminDeleteBusy = true;
      setDeleteButtonsBusy(true);
      showToast('กำลังลบออเดอร์…');

      try {
        // Local PIN UI can look "logged in" without a Supabase session — gate before RPC
        if (typeof RachaweiStoreApi.getSession === 'function') {
          try {
            const session = await RachaweiStoreApi.getSession();
            if (!session) {
              console.error('[rachawei] adminDeleteOrder blocked: no_session', { orderId });
              showToast('ยังไม่ได้เข้าสู่ระบบแอดมิน — กรุณา login ด้วยบัญชี Supabase ก่อนลบออเดอร์');
              return;
            }
          } catch (sessionErr) {
            console.error('[rachawei] adminDeleteOrder session check failed', sessionErr);
            showToast('ตรวจ session ไม่สำเร็จ — ลอง login ใหม่แล้วลบอีกครั้ง');
            return;
          }
        }

        let remote;
        try {
          remote = await RachaweiStoreApi.deleteOrderForAdmin(orderId);
        } catch (err) {
          remote = {
            ok: false,
            error: err?.message || 'delete_failed',
            message: err?.message || 'ลบออเดอร์ไม่สำเร็จ',
          };
        }

        if (!remote || !remote.ok) {
          console.error('[rachawei] adminDeleteOrder failed', { orderId, remote });
          // Keep the row on screen — never hide on failure
          showToast(remote?.message || remote?.error || 'ลบออเดอร์ไม่สำเร็จ');
          refreshOpenAdminOrderDetail(orderId);
          return;
        }

        // Only remove locally after Supabase confirms delete
        orders = orders.filter((x) => x.id !== orderId);
        saveOrders();
        closeAdminOrderDetail();

        let refresh = { ok: false };
        try {
          refresh = await refreshAdminOrdersFromSupabase();
        } catch (refreshErr) {
          console.error('[rachawei] adminDeleteOrder refresh failed', refreshErr);
          refresh = { ok: false, error: refreshErr?.message || 'refresh_failed' };
        }

        const stillPresent = orders.some((x) => x.id === orderId);
        if (refresh?.ok && stillPresent) {
          // RPC claimed success but authoritative list still has the order — never false success
          console.error('[rachawei] adminDeleteOrder: order still present after refresh', {
            orderId,
            refresh,
          });
          showToast('ลบออเดอร์ไม่สำเร็จ: ออเดอร์ยังอยู่ในฐานข้อมูลหลังลบ — ลองรีเฟรชหรือตรวจสิทธิ์แอดมิน');
          renderAdminTab(adminTab);
          return;
        }

        renderAdminTab(adminTab);
        if (!refresh?.ok) {
          console.warn('[rachawei] adminDeleteOrder: deleted remotely but list refresh failed', {
            orderId,
            refresh,
          });
          showToast(`ลบออเดอร์ ${orderId} สำเร็จ — แต่รีเฟรชรายการไม่สำเร็จ ลองกดรีเฟรช`);
          return;
        }
        showToast(`ลบออเดอร์ ${orderId} สำเร็จ`);
      } finally {
        adminDeleteBusy = false;
        setDeleteButtonsBusy(false);
      }
    };

    window.closeAdminOrderDetail = closeAdminOrderDetail;

    window.adminPrintOrder = function(id) {
      const orderId = String(id || '').trim();
      const o = orders.find((x) => x.id === orderId);
      if (!o) {
        showToast('ไม่พบออเดอร์นี้ในรายการ');
        return;
      }
      printShippingLabel(o);
    };

    window.adminViewSlip = async function(id) {
      const o = orders.find(x => x.id === id);
      if (!o?.paymentSlip) return;
      let src = o.paymentSlip;
      if (src === '__remote__' || src === '[attached]') {
        if (!isSupabaseReady() || typeof RachaweiStoreApi.fetchPaymentSlipForAdmin !== 'function') {
          showToast('โหลดสลิปจากคลาวด์ไม่ได้');
          return;
        }
        showToast('กำลังโหลดสลิป…');
        const remote = await RachaweiStoreApi.fetchPaymentSlipForAdmin(id);
        if (!remote?.ok || !remote.slip) {
          showToast(remote?.message || 'โหลดสลิปไม่สำเร็จ');
          return;
        }
        src = remote.slip;
        o.paymentSlip = src;
      }
      if (!String(src).startsWith('data:') && !String(src).startsWith('http') && !String(src).startsWith('blob:')) {
        showToast('ออเดอร์นี้ไม่มีไฟล์สลิป');
        return;
      }
      const w = window.open('', '_blank', 'noopener,noreferrer');
      if (!w) {
        showToast('เปิดหน้าต่างดูสลิปไม่ได้ — ลองปลดบล็อก popup');
        return;
      }
      w.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>สลิป ${o.id}</title></head><body style="margin:0;background:#1a1612;display:flex;justify-content:center;padding:1rem;"><img src="${src}" alt="สลิป ${o.id}" style="max-width:100%;height:auto;border-radius:8px;" /></body></html>`);
      w.document.close();
    };

    // Also persist when customer advances status in track modal
    const _origAdvance = document.getElementById('advanceStatusBtn');
    // already updates currentTrackOrder which is in orders array — hook after advance
    document.getElementById('advanceStatusBtn').addEventListener('click', () => {
      saveOrders();
    });

    // Expose for inline onclick
    window.addToCart = addToCart;
    window.getStoreProductsForAi = function getStoreProductsForAi() {
      return (products || []).map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        stock: p.stock,
        size: p.size || '',
        desc: p.desc || '',
        detail: p.detail || '',
        category: p.category || '',
        badge: p.badge || '',
        emoji: p.emoji || '🧺',
        images: Array.isArray(p.images) ? p.images.slice() : [],
        image: p.image || (Array.isArray(p.images) ? p.images[0] : '') || '',
      }));
    };
    window.saveShopSettings = saveShopSettings;
    window.saveProducts = saveProducts;
    window.adminCloudStatusBannerHtml = adminCloudStatusBannerHtml;
    window.renderProducts = renderProducts;
    window.refreshHeroSlides = refreshHeroSlides;
    window.renderPopularCats = renderPopularCats;
    window.changeQty = changeQty;
    window.removeFromCart = removeFromCart;

    // Theme button
    document.getElementById('themeBtn').addEventListener('click', toggleTheme);
    // Sync icon with current theme
    setTheme(getTheme());

    // ========== PROMO BAR (thin strip — no modal) ==========
    const PROMO_KEY = 'rachawei_promo_dismissed';
    const promoBar = document.getElementById('promoBar');

    function isPromoDismissed() {
      try {
        const raw = sessionStorage.getItem(PROMO_KEY) || localStorage.getItem(PROMO_KEY);
        if (!raw) return false;
        if (raw === '1') return true;
        const t = parseInt(raw, 10);
        if (!isNaN(t) && Date.now() - t < 12 * 60 * 60 * 1000) return true;
      } catch (e) {}
      return false;
    }

    function dismissPromo(rememberHours) {
      if (promoBar) promoBar.hidden = true;
      try {
        const val = rememberHours ? String(Date.now()) : '1';
        sessionStorage.setItem(PROMO_KEY, val);
        if (rememberHours) localStorage.setItem(PROMO_KEY, val);
      } catch (e) {}
      if (typeof syncStickyNavOffset === 'function') syncStickyNavOffset();
    }
    window.dismissPromo = dismissPromo;

    function showPromo() {
      if (!promoBar) return;
      const pb = getPromoBarConfig();
      const message = buildPromoBarText(pb);
      if (!pb.enabled || !message || isRetiredSpendPromoMessage(message)) {
        promoBar.hidden = true;
        if (typeof syncStickyNavOffset === 'function') syncStickyNavOffset();
        return;
      }
      if (isPromoDismissed()) return;
      const install = document.getElementById('installBanner');
      if (install && !install.hidden) return;
      promoBar.hidden = false;
      if (typeof syncStickyNavOffset === 'function') syncStickyNavOffset();
    }

    function applyPromoBar() {
      const pb = getPromoBarConfig();
      const bar = document.getElementById('promoBar');
      const textEl = document.getElementById('promoBarText');
      const linkEl = document.getElementById('promoBarShop');
      if (!bar) return;
      bar.dataset.adminEnabled = pb.enabled ? '1' : '0';
      if (textEl) textEl.textContent = buildPromoBarText(pb);
      if (linkEl) {
        linkEl.textContent = pb.ctaLabel;
        linkEl.setAttribute('href', pb.ctaHref);
      }
      if (pb.bgColor) {
        bar.style.background = pb.bgColor;
      } else {
        bar.style.background = '';
      }
      if (pb.textColor) {
        bar.style.color = pb.textColor;
        if (linkEl) linkEl.style.color = pb.textColor;
      } else {
        bar.style.color = '';
        if (linkEl) linkEl.style.color = '';
      }
      const message = buildPromoBarText(pb);
      if (!pb.enabled || !message || isRetiredSpendPromoMessage(message)) {
        bar.hidden = true;
      } else if (!isPromoDismissed()) {
        showPromo();
      } else {
        bar.hidden = true;
      }
      if (typeof syncStickyNavOffset === 'function') syncStickyNavOffset();
    }
    window.applyPromoBar = applyPromoBar;

    let promoTimer = null;
    function schedulePromoAfterInstall(delayMs = 900) {
      if (promoTimer) clearTimeout(promoTimer);
      promoTimer = setTimeout(showPromo, delayMs);
    }
    window.schedulePromoAfterInstall = schedulePromoAfterInstall;

    function setPromoCollapsed(collapsed) {
      const bar = document.getElementById('promoBar');
      const toggle = document.getElementById('promoBarToggle');
      if (!bar) return;
      bar.classList.toggle('is-collapsed', collapsed);
      if (toggle) toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      const chev = document.getElementById('promoBarChev');
      if (chev) chev.textContent = collapsed ? '▸' : '▾';
      if (typeof syncStickyNavOffset === 'function') syncStickyNavOffset();
    }

    document.getElementById('promoBarToggle')?.addEventListener('click', () => {
      const bar = document.getElementById('promoBar');
      if (!bar) return;
      setPromoCollapsed(!bar.classList.contains('is-collapsed'));
    });

    document.getElementById('promoBarClose')?.addEventListener('click', () => dismissPromo(true));
    document.getElementById('promoBarShop')?.addEventListener('click', (e) => {
      e.preventDefault();
      const href = document.getElementById('promoBarShop')?.getAttribute('href') || '#products';
      dismissPromo(true);
      navigatePromoCta(href);
    });


    // ========== PAGE NAV ==========
    function syncStickyNavOffset() {
      const header = document.querySelector('header');
      if (!header) return;
      const promo = document.getElementById('promoBar');
      let promoH = 0;
      if (promo && !promo.hidden) {
        const measured = promo.getBoundingClientRect().height;
        if (measured > 0) promoH = Math.ceil(measured);
      }
      const headerH = Math.ceil(header.getBoundingClientRect().height);
      const root = document.documentElement;
      root.style.setProperty('--shop-promo-height', `${promoH}px`);
      root.style.setProperty('--promo-sticky-h', `${promoH}px`);
      const stickyTop = headerH + promoH;
      if (stickyTop > 0) {
        root.style.setProperty('--shop-sticky-top', `${stickyTop}px`);
      }
    }

    function showPage(name) {
      if (document.getElementById('productDetailModal')?.classList.contains('open')) {
        closeProductDetail(true);
      }
      document.querySelectorAll('.page-panel').forEach(p => p.classList.remove('active'));
      document.querySelectorAll('#mainNav button').forEach(b => b.classList.remove('active'));
      const panel = document.getElementById('page-' + name);
      if (panel) panel.classList.add('active');
      const btn = document.querySelector('#mainNav button[data-page="' + name + '"]');
      if (btn) btn.classList.add('active');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      try { history.replaceState(null, '', '#' + name); } catch (e) {}
    }
    document.querySelectorAll('#mainNav button').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        showPage(btn.getAttribute('data-page'));
      });
    });
    syncStickyNavOffset();
    window.addEventListener('resize', syncStickyNavOffset);
    window.addEventListener('orientationchange', () => setTimeout(syncStickyNavOffset, 120));
    if (typeof ResizeObserver !== 'undefined') {
      const stickyObserver = new ResizeObserver(syncStickyNavOffset);
      const headerEl = document.querySelector('header');
      const promoEl = document.getElementById('promoBar');
      if (headerEl) stickyObserver.observe(headerEl);
      if (promoEl) stickyObserver.observe(promoEl);
    }
    document.querySelectorAll('a[href="#products"]').forEach(a => {
      // promoBarShop has its own CTA handler (destination configurable from Admin)
      if (a.id === 'promoBarShop') return;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        showPage('home');
        setTimeout(() => {
          const el = document.getElementById('products');
          if (el) el.scrollIntoView({ behavior: 'smooth' });
        }, 50);
      });
    });
    document.querySelectorAll('a[href="#contact"]').forEach(a => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const el = document.getElementById('contact');
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      });
    });
    // Logo + "← หน้าแรก" stay inside /store/ SPA home (not landing "เปิดตัว").
    const logoEl = document.querySelector('header .logo');
    if (logoEl) {
      logoEl.addEventListener('click', (e) => {
        e.preventDefault();
        showPage('home');
      });
    }
    (function () {
      const h = (location.hash || '').replace('#', '');
      if (PAGE_HASHES.includes(h)) showPage(h);
    })();

    window.addEventListener('popstate', () => {
      const productId = parseProductHash();
      if (productId) {
        openProductDetail(productId, { skipHash: true });
        return;
      }
      if (document.getElementById('productDetailModal')?.classList.contains('open')) {
        closeProductDetail(true);
      }
      const h = (location.hash || '').replace('#', '');
      if (PAGE_HASHES.includes(h)) showPage(h);
    });

    window.addEventListener('hashchange', () => {
      if (location.hash === '#admin') openAdminPanel();
      const productId = parseProductHash();
      if (productId) openProductDetail(productId, { skipHash: true });
    });

    // Defer #admin open until after Supabase/IndexedDB init (see initApp).
    // Opening earlier freezes local-PIN UI, then login click races into Supabase path.


    // ========== VIDEO MODAL ==========
    (function setupVideoModal() {
      const overlay = document.getElementById('videoModal');
      const player = document.getElementById('videoModalPlayer');
      const fallback = document.getElementById('videoModalFallback');
      const titleEl = document.getElementById('videoModalTitle');
      const ytLink = document.getElementById('videoModalYtLink');
      const openBtn = document.getElementById('videoModalOpenBtn');
      const copyBtn = document.getElementById('videoModalCopyBtn');
      if (!overlay || !player) return;

      function parseYoutubeId(url) {
        if (!url) return null;
        const s = String(url).trim();
        const patterns = [
          /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([\w-]{11})/i,
          /^([\w-]{11})$/,
        ];
        for (const pattern of patterns) {
          const match = s.match(pattern);
          if (match) return match[1];
        }
        return null;
      }

      function isDirectVideo(url) {
        return /\.(mp4|webm|mov)(\?|$)/i.test(String(url || ''));
      }

      function ytUrl(id) {
        return 'https://www.youtube.com/watch?v=' + id;
      }
      function embedUrl(id) {
        return 'https://www.youtube.com/embed/' + id + '?autoplay=1&rel=0&modestbranding=1';
      }

      function clearPlayer() {
        player.querySelectorAll('iframe, video').forEach((n) => n.remove());
        if (fallback) fallback.classList.remove('show');
      }

      function closeVideo() {
        overlay.classList.remove('open');
        clearPlayer();
      }

      function openVideo(id, title) {
        if (!id) return;
        const url = ytUrl(id);
        titleEl.textContent = title || 'วิดีโออ้างอิง';
        ytLink.href = url;
        openBtn.href = url;
        clearPlayer();

        const iframe = document.createElement('iframe');
        iframe.src = embedUrl(id);
        iframe.title = title || 'YouTube video';
        iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
        iframe.setAttribute('allowfullscreen', '');
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        player.appendChild(iframe);
        overlay.classList.add('open');
      }

      window.openShopVideo = function openShopVideo(url, title) {
        const raw = String(url || '').trim();
        if (!raw) return;
        const yt = parseYoutubeId(raw);
        if (yt) {
          openVideo(yt, title || 'ราชาหวาย VIDEO');
          return;
        }
        if (isDirectVideo(raw)) {
          titleEl.textContent = title || 'ราชาหวาย VIDEO';
          ytLink.href = raw;
          openBtn.href = raw;
          clearPlayer();
          const video = document.createElement('video');
          video.src = raw;
          video.controls = true;
          video.autoplay = true;
          video.playsInline = true;
          video.style.width = '100%';
          video.style.height = '100%';
          video.style.objectFit = 'contain';
          player.appendChild(video);
          overlay.classList.add('open');
          return;
        }
        titleEl.textContent = title || 'ราชาหวาย VIDEO';
        ytLink.href = raw;
        openBtn.href = raw;
        clearPlayer();
        if (fallback) fallback.classList.add('show');
        overlay.classList.add('open');
      };

      function bindMediaVideos() {
        // Event delegation — works after CMS re-renders media cards
      }
      window.bindMediaVideos = bindMediaVideos;

      document.addEventListener('click', (e) => {
        const el = e.target.closest?.('.video-frame[data-yt], .yt-open-btn[data-yt]');
        if (!el) return;
        e.preventDefault();
        openVideo(el.getAttribute('data-yt'), el.getAttribute('data-title'));
      });
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const el = e.target.closest?.('.video-frame[data-yt], .yt-open-btn[data-yt]');
        if (!el || e.target !== el) return;
        e.preventDefault();
        openVideo(el.getAttribute('data-yt'), el.getAttribute('data-title'));
      });

      document.getElementById('videoModalClose').addEventListener('click', closeVideo);
      document.getElementById('videoModalClose2').addEventListener('click', closeVideo);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeVideo();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && overlay.classList.contains('open')) closeVideo();
      });

      copyBtn.addEventListener('click', async () => {
        const href = openBtn.href;
        try {
          await navigator.clipboard.writeText(href);
          copyBtn.textContent = 'คัดลอกแล้ว ✓';
          setTimeout(() => { copyBtn.textContent = 'คัดลอกลิงก์'; }, 1500);
        } catch (e) {
          prompt('คัดลอกลิงก์นี้:', href);
        }
      });
    })();


    function renderStorefrontPhotos(photos) {
      const grid = document.getElementById('shopFrontPhotosGrid');
      const section = document.getElementById('shopFrontPhotos');
      if (!grid || !section) return;
      const items = Array.isArray(photos) ? photos.filter((p) => p && p.src) : [];
      if (items.length === 0) {
        section.hidden = true;
        return;
      }
      section.hidden = false;
      grid.classList.toggle('shop-front-photos__grid--solo', items.length === 1);
      grid.innerHTML = items.map((p) => `
        <figure class="shop-front-photo">
          <img src="${p.src}" alt="${(p.alt || 'ภาพหน้าร้าน').replace(/"/g, '&quot;')}" loading="lazy" />
          ${p.caption ? `<figcaption>${p.caption}</figcaption>` : ''}
        </figure>
      `).join('');
    }
    window.renderStorefrontPhotos = renderStorefrontPhotos;

    // ========== APPLY SHOP CONFIG TO PAGE ==========
    function applyShopConfig() {
      const c = SHOP_CONFIG;
      // phone links
      document.querySelectorAll('a[href^="tel:"]').forEach(a => {
        a.href = 'tel:' + c.phoneTel;
        if (a.textContent.includes('081') || a.textContent.includes('โทร')) {
          if (a.textContent.trim().match(/^0\d/)) a.textContent = c.phoneDisplay;
        }
      });
      // LINE links (skip product-order button — it carries prefilled order text)
      document.querySelectorAll('a[href*="line.me"]').forEach((a) => {
        if (a.id === 'pdLineOrder' || a.classList.contains('pd-line-order')) return;
        if (c.lineUrl) a.href = c.lineUrl;
      });
      const lineFab = document.getElementById('shopLineBtn');
      if (lineFab && isConfiguredLineUrl(c.lineUrl)) lineFab.href = c.lineUrl;
      const pdLine = document.getElementById('pdLineOrder');
      if (pdLine && pdProductId != null) {
        const p = products.find((x) => x.id === pdProductId);
        const href = p ? buildLineOrderUrl(p, 1) : '';
        if (href) {
          pdLine.href = href;
          pdLine.hidden = false;
        } else {
          pdLine.hidden = true;
        }
      }
      // Facebook
      document.querySelectorAll('a[href*="facebook.com"]').forEach(a => {
        a.href = c.facebookUrl;
      });
      // Google Maps
      const mapUrl = c.mapUrl || '';
      ['shopMapCard', 'shopMapBtn'].forEach((id) => {
        const el = document.getElementById(id);
        if (el && mapUrl) el.href = mapUrl;
      });
      // admin label
      const lbl = document.getElementById('adminUserLabel');
      if (lbl) lbl.textContent = c.shopName;
      const logoText = document.querySelector('.logo-text');
      if (logoText && c.shopName) logoText.textContent = c.shopName;
      const logoSub = document.querySelector('.logo-sub');
      if (logoSub && c.shopSub) logoSub.textContent = c.shopSub;
      // contact address card if present
      const mapCard = document.getElementById('shopMapCard');
      if (mapCard) {
        const p = mapCard.querySelector('p');
        if (p) p.innerHTML = c.addressHtml;
      }
      const contactCards = document.querySelectorAll('.contact-card:not(.contact-card--map)');
      contactCards.forEach(card => {
        const h = card.querySelector('h3');
        if (h && h.textContent.includes('โทร')) {
          const p = card.querySelector('p');
          if (p) p.innerHTML = '<a href="tel:' + c.phoneTel + '">' + c.phoneDisplay + '</a>';
        }
      });
      // promo values if elements exist
      document.querySelectorAll('.promo-deal .label').forEach(el => {
        el.textContent = 'เมื่อสั่งครบ ' + c.promoMin.toLocaleString('th-TH') + ' บาท';
      });
      document.querySelectorAll('.promo-deal .value').forEach(el => {
        el.textContent = 'ลดทันที ' + c.promoDiscount + ' บาท';
      });
      applyPromoBar();
      renderStorefrontPhotos(c.storefrontPhotos);
      if (typeof refreshHeroSlides === 'function') refreshHeroSlides();
      if (typeof applyStoreContent === 'function') applyStoreContent();
    }

    // Init — โหลด config Supabase แล้วค่อยโหลดข้อมูลถาวร
    (async function initApp() {
      if (typeof RachaweiStoreApi !== 'undefined' && typeof RachaweiStoreApi.init === 'function') {
        try {
          await RachaweiStoreApi.init();
        } catch (e) {
          console.warn('Supabase init ไม่สำเร็จ — ใช้แคตตาล็อกท้องถิ่น', e);
        }
      }
      // Paint once with build defaults, then again after IndexedDB/Supabase hydrate.
      // Without the second pass, hero CMS text stays stuck on HTML defaults even when
      // store_shop_settings.content.hero was saved correctly.
      applyShopConfig();
      const ok = await loadPersisted();
      migratePaymentFields();
      applyShopConfig();
      if (!Array.isArray(products) || products.length === 0) {
        products = DEFAULT_PRODUCTS.map(p => ({ ...p }));
      }
      if (isSupabaseReady() && typeof RachaweiStoreApi.fetchActiveVideos === 'function') {
        try {
          const vids = await RachaweiStoreApi.fetchActiveVideos();
          if (vids.ok && Array.isArray(vids.videos) && vids.videos.length) {
            shopVideos = vids.videos;
          }
        } catch (e) {
          console.warn('โหลดวิดีโอจาก Supabase ไม่สำเร็จ — ใช้รายการท้องถิ่น', e);
        }
      }
      nextProductId = Math.max(...products.map(p => p.id), 0) + 1;
      nextVideoId = Math.max(...shopVideos.map((v) => Number(v.id) || 0), 0) + 1;
      if (!ok && cart.length === 0) {
        const lsCart = loadCartFromLocalStorage();
        if (lsCart?.length) {
          cart = lsCart;
          sanitizeCartForProducts();
        }
      }
      await restoreAdminSession();
      renderProducts();
      updateBadge();
      setTheme(getTheme());
      if (ok) {
        console.log(
          isSupabaseReady()
            ? 'โหลดข้อมูลร้านพร้อม Supabase'
            : 'โหลดข้อมูลถาวรจาก IndexedDB สำเร็จ',
        );
      } else if (!products.length) {
        grid.innerHTML = `<div class="product-card" style="grid-column:1/-1;min-height:120px;align-items:center;justify-content:center;padding:1.25rem;text-align:center;color:#8a4b12;">โหลดรายการสินค้าไม่สำเร็จ — กรุณารีเฟรชหน้า</div>`;
      }

      const deepProductId = parseProductHash();
      if (deepProductId) openProductDetail(deepProductId, { skipHash: true, pushState: false });

      storeAppReady = true;
      if (pendingAdminOpen || location.hash === '#admin') openAdminPanel();

      schedulePromoAfterInstall(900);

      // Scroll reveal
      try {
        const els = document.querySelectorAll('.reveal');
        if ('IntersectionObserver' in window) {
          const io = new IntersectionObserver((entries) => {
            entries.forEach((en) => {
              if (en.isIntersecting) {
                en.target.classList.add('visible');
                io.unobserve(en.target);
              }
            });
          }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
          els.forEach((el) => io.observe(el));
        } else {
          els.forEach((el) => el.classList.add('visible'));
        }
      } catch (e) {}

      // วิดีโอเปิดบน YouTube โดยตรง (ลิงก์ภายนอก) เพื่อหลีกเลี่ยงการบล็อก embed
    })();
