/* HomeForge core logic — A.R.J. Pure, dependency-free, testable in Node and browser. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HomeForgeCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const VERSION = 1;
  const LIMITS = { items: 5000, rooms: 200, categories: 200, reminders: 2000, servicePerItem: 500, attachmentsPerItem: 20, attachmentBytes: 1500000, totalAttachmentChars: 8000000, text: 500, notes: 5000 };
  const STATUSES = ['In use', 'Stored', 'Lent out', 'In repair', 'Disposed'];
  const CONDITIONS = ['New', 'Excellent', 'Good', 'Fair', 'Poor', 'Broken'];
  const REPEATS = ['none', 'monthly', 'quarterly', 'yearly'];
  const DEFAULT_ROOMS = ['Living Room', 'Kitchen', 'Bedroom', 'Bathroom', 'Office', 'Garage', 'Garden', 'Storage'];
  const DEFAULT_CATEGORIES = ['Appliance', 'Furniture', 'Electronics', 'Heating & Cooling', 'Plumbing', 'Electrical', 'Tools', 'Vehicle', 'Document', 'Valuable', 'Other'];
  const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
  // Entitlement architecture: everything shipped today is free. Planned Pro
  // features are declared here so future builds can gate them in one place;
  // no current feature is locked, and no payment is taken in the app yet.
  const FEATURES = {
    inventory: { tier: 'free', label: 'Home inventory, rooms and categories' },
    warranties: { tier: 'free', label: 'Warranty and service reminders' },
    attachments: { tier: 'free', label: 'Photos, receipts and documents' },
    reports: { tier: 'free', label: 'Reports, print/PDF and CSV' },
    backup: { tier: 'free', label: 'Full backup, restore and transfer' },
    cloudSync: { tier: 'pro', label: 'Cloud sync between devices (planned)' },
    automaticBackup: { tier: 'pro', label: 'Automatic scheduled backups (planned)' },
    multiHome: { tier: 'pro', label: 'Multiple homes / properties (planned)' },
    advancedReports: { tier: 'pro', label: 'Advanced valuation reports (planned)' }
  };
  const LICENSE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function licenseKeyCheckChar(body) {
    let sum = 0;
    for (const ch of String(body || '')) sum += LICENSE_ALPHABET.indexOf(ch) + 1;
    return LICENSE_ALPHABET[sum % LICENSE_ALPHABET.length];
  }
  // Format validation only: HF-XXXX-XXXX-XXXX-XXXC, where C is a check
  // character over the preceding 15 characters. A well-formed key is NOT
  // proof of purchase; real verification will happen when A.R.J launches
  // Pro, so a saved key stays 'pending' and unlocks nothing by itself.
  function validateLicenseKey(key) {
    const normalized = String(key == null ? '' : key).trim().toUpperCase().replace(/\s+/g, '');
    if (!/^HF-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalized)) {
      return { ok: false, error: 'Enter a key in the form HF-XXXX-XXXX-XXXX-XXXX (letters and numbers).' };
    }
    const body = normalized.replace(/^HF-/, '').replace(/-/g, '');
    if (licenseKeyCheckChar(body.slice(0, 15)) !== body[15]) {
      return { ok: false, error: 'That key does not look complete — check it for typing mistakes.' };
    }
    return { ok: true, normalized, hint: '••••-' + body.slice(12) };
  }
  function sanitizePro(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const hint = /^••••-[A-Z0-9]{4}$/.test(str(r.keyHint, 12)) ? str(r.keyHint, 12) : '';
    // Local data can never grant Pro: an imported or edited 'active' status
    // is downgraded to 'pending' until A.R.J verification exists.
    const status = hint && (r.status === 'pending' || r.status === 'active') ? 'pending' : 'none';
    return { status, keyHint: status === 'none' ? '' : hint, updatedAt: status === 'none' ? '' : str(r.updatedAt, 40) };
  }
  function isEntitled(state, feature) {
    const f = FEATURES[feature];
    if (!f) return false;
    if (f.tier === 'free') return true;
    return !!(state && state.settings && state.settings.pro && state.settings.pro.status === 'active');
  }

  function uid(prefix) {
    const r = (typeof crypto !== 'undefined' && crypto.getRandomValues)
      ? Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('')
      : Math.random().toString(16).slice(2, 18);
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + r;
  }
  function str(v, max) {
    if (typeof v !== 'string') return '';
    // Strip control chars (keep newline/tab in long notes) and cap length.
    return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max || LIMITS.text).trim();
  }
  function num(v, min, max) {
    const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    if (!Number.isFinite(n)) return 0;
    return Math.min(max == null ? 1e12 : max, Math.max(min == null ? 0 : min, Math.round(n * 100) / 100));
  }
  function int(v, min, max) { return Math.round(num(v, min, max)); }
  function validDate(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
    const d = new Date(v + 'T00:00:00Z');
    return (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v) ? v : '';
  }
  function todayISO(now) { const d = now ? new Date(now) : new Date(); return d.toISOString().slice(0, 10); }
  function daysUntil(dateStr, now) {
    if (!validDate(dateStr)) return null;
    const a = Date.parse(todayISO(now) + 'T00:00:00Z'), b = Date.parse(dateStr + 'T00:00:00Z');
    return Math.round((b - a) / 86400000);
  }
  function addMonths(dateStr, months) {
    if (!validDate(dateStr)) return '';
    const d = new Date(dateStr + 'T00:00:00Z'); const day = d.getUTCDate();
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return d.toISOString().slice(0, 10);
  }
  function nextRepeat(dateStr, repeat) {
    if (repeat === 'monthly') return addMonths(dateStr, 1);
    if (repeat === 'quarterly') return addMonths(dateStr, 3);
    if (repeat === 'yearly') return addMonths(dateStr, 12);
    return '';
  }
  function oneOf(v, list, fallback) { return list.includes(v) ? v : fallback; }
  function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function hasDangerousKey(v, depth) {
    if (!isPlainObject(v) && !Array.isArray(v)) return false;
    if ((depth || 0) > 12) return true;
    for (const k of Object.keys(v)) {
      if (DANGEROUS_KEYS.has(k)) return true;
      if (hasDangerousKey(v[k], (depth || 0) + 1)) return true;
    }
    return false;
  }

  function sanitizeAttachment(raw, budget) {
    if (!isPlainObject(raw)) return null;
    const name = str(raw.name, 160) || 'Attachment';
    const type = str(raw.type, 80).toLowerCase();
    const allowed = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/.test(type);
    if (!allowed) return null;
    let dataUrl = typeof raw.dataUrl === 'string' ? raw.dataUrl : '';
    // Only accept inline data URLs whose declared type matches; never remote/script URLs.
    if (dataUrl) {
      const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
      if (!m || m[1].toLowerCase() !== type) return null;
      if (dataUrl.length > LIMITS.attachmentBytes * 1.4) return null;
      if (budget) { budget.chars += dataUrl.length; if (budget.chars > LIMITS.totalAttachmentChars) dataUrl = ''; }
    }
    return { id: str(raw.id, 80) || uid('att'), name, type, size: int(raw.size, 0, LIMITS.attachmentBytes), dataUrl, kind: type.startsWith('image/') ? 'photo' : 'document', addedAt: validDate(String(raw.addedAt || '').slice(0, 10)) || todayISO(), note: str(raw.note, 300) };
  }
  function sanitizeService(raw) {
    if (!isPlainObject(raw)) return null;
    return { id: str(raw.id, 80) || uid('svc'), date: validDate(raw.date), type: str(raw.type, 80) || 'Service', provider: str(raw.provider, 160), cost: num(raw.cost), nextDue: validDate(raw.nextDue), notes: str(raw.notes, LIMITS.notes) };
  }
  function sanitizeItem(raw, budget) {
    if (!isPlainObject(raw)) return null;
    const name = str(raw.name, 200);
    if (!name) return null;
    const purchaseDate = validDate(raw.purchaseDate);
    let warrantyEnd = validDate(raw.warrantyEnd);
    const warrantyMonths = int(raw.warrantyMonths, 0, 600);
    if (!warrantyEnd && purchaseDate && warrantyMonths) warrantyEnd = addMonths(purchaseDate, warrantyMonths);
    const service = (Array.isArray(raw.service) ? raw.service : []).slice(0, LIMITS.servicePerItem).map(sanitizeService).filter(Boolean);
    const attachments = (Array.isArray(raw.attachments) ? raw.attachments : []).slice(0, LIMITS.attachmentsPerItem).map(a => sanitizeAttachment(a, budget)).filter(Boolean);
    const tags = (Array.isArray(raw.tags) ? raw.tags : String(raw.tags || '').split(',')).map(t => str(t, 40)).filter(Boolean).slice(0, 20);
    return {
      id: str(raw.id, 80) || uid('item'), name,
      room: str(raw.room, 80) || 'Storage', category: str(raw.category, 80) || 'Other',
      brand: str(raw.brand, 120), model: str(raw.model, 120), serial: str(raw.serial, 120), barcode: str(raw.barcode, 80),
      quantity: Math.max(1, int(raw.quantity == null ? 1 : raw.quantity, 1, 100000)),
      condition: oneOf(raw.condition, CONDITIONS, 'Good'), status: oneOf(raw.status, STATUSES, 'In use'),
      location: str(raw.location, 200),
      purchaseDate, purchasePrice: num(raw.purchasePrice), store: str(raw.store, 160),
      replacementValue: num(raw.replacementValue),
      warrantyProvider: str(raw.warrantyProvider, 160), warrantyMonths, warrantyEnd,
      notes: str(raw.notes, LIMITS.notes), tags, service, attachments,
      createdAt: str(raw.createdAt, 40) || new Date().toISOString(),
      updatedAt: str(raw.updatedAt, 40) || new Date().toISOString()
    };
  }
  function sanitizeReminder(raw, itemIds) {
    if (!isPlainObject(raw)) return null;
    const title = str(raw.title, 200), date = validDate(raw.date);
    if (!title || !date) return null;
    const itemId = str(raw.itemId, 80);
    return { id: str(raw.id, 80) || uid('rem'), title, date, itemId: itemIds && itemIds.has(itemId) ? itemId : '', repeat: oneOf(raw.repeat, REPEATS, 'none'), done: raw.done === true, notes: str(raw.notes, LIMITS.notes) };
  }
  function dedupeIds(list) {
    const seen = new Set();
    for (const x of list) { while (seen.has(x.id)) x.id = uid('id'); seen.add(x.id); }
    return list;
  }
  function sanitizeState(raw) {
    const base = emptyState();
    if (!isPlainObject(raw) || hasDangerousKey(raw)) return base;
    const budget = { chars: 0 };
    const items = dedupeIds((Array.isArray(raw.items) ? raw.items : []).slice(0, LIMITS.items).map(i => sanitizeItem(i, budget)).filter(Boolean));
    const itemIds = new Set(items.map(i => i.id));
    const names = (arr, fallback, cap) => {
      const out = [];
      for (const v of (Array.isArray(arr) ? arr : fallback)) {
        const n = str(isPlainObject(v) ? v.name : v, 80);
        if (n && !out.some(x => x.toLowerCase() === n.toLowerCase())) out.push(n);
        if (out.length >= cap) break;
      }
      return out.length ? out : fallback.slice();
    };
    const rooms = names(raw.rooms, DEFAULT_ROOMS, LIMITS.rooms);
    const categories = names(raw.categories, DEFAULT_CATEGORIES, LIMITS.categories);
    // Keep item room/category values represented in the lists.
    for (const i of items) {
      if (!rooms.includes(i.room) && rooms.length < LIMITS.rooms) rooms.push(i.room);
      if (!categories.includes(i.category) && categories.length < LIMITS.categories) categories.push(i.category);
    }
    const s = isPlainObject(raw.settings) ? raw.settings : {};
    return {
      version: VERSION,
      settings: {
        household: str(s.household, 120) || 'My Home',
        currency: /^[A-Z]{3}$/.test(str(s.currency, 3).toUpperCase()) ? str(s.currency, 3).toUpperCase() : 'USD',
        warnDays: Math.min(365, Math.max(1, int(s.warnDays == null ? 30 : s.warnDays, 1, 365))),
        reducedMotion: s.reducedMotion === true,
        pro: sanitizePro(s.pro)
      },
      rooms, categories, items,
      reminders: dedupeIds((Array.isArray(raw.reminders) ? raw.reminders : []).slice(0, LIMITS.reminders).map(r => sanitizeReminder(r, itemIds)).filter(Boolean)),
      updatedAt: str(raw.updatedAt, 40) || new Date().toISOString()
    };
  }
  function emptyState() {
    return { version: VERSION, settings: { household: 'My Home', currency: 'USD', warnDays: 30, reducedMotion: false, pro: { status: 'none', keyHint: '', updatedAt: '' } }, rooms: DEFAULT_ROOMS.slice(), categories: DEFAULT_CATEGORIES.slice(), items: [], reminders: [], updatedAt: new Date().toISOString() };
  }
  function validateImport(raw) {
    if (!isPlainObject(raw)) return { ok: false, error: 'Backup must be a JSON object.' };
    if (hasDangerousKey(raw)) return { ok: false, error: 'Backup contains forbidden keys and was rejected.' };
    if (raw.app !== undefined && raw.app !== 'HomeForge') return { ok: false, error: 'This backup belongs to a different application.' };
    const data = isPlainObject(raw.data) ? raw.data : raw;
    if (!Array.isArray(data.items)) return { ok: false, error: 'Backup has no items list.' };
    if (data.items.length > LIMITS.items) return { ok: false, error: 'Backup exceeds the item limit (' + LIMITS.items + ').' };
    const state = sanitizeState(data);
    return { ok: true, state, dropped: data.items.length - state.items.length };
  }
  function mergeStates(current, incoming) {
    const a = sanitizeState(current), b = sanitizeState(incoming);
    const byId = new Map(a.items.map(i => [i.id, i]));
    for (const i of b.items) byId.set(i.id, i);
    const remById = new Map(a.reminders.map(r => [r.id, r]));
    for (const r of b.reminders) remById.set(r.id, r);
    return sanitizeState({ settings: a.settings, rooms: a.rooms.concat(b.rooms), categories: a.categories.concat(b.categories), items: Array.from(byId.values()), reminders: Array.from(remById.values()) });
  }

  function warrantyState(item, warnDays, now) {
    const d = daysUntil(item.warrantyEnd, now);
    if (d === null) return { key: 'none', label: 'No warranty date', days: null };
    if (d < 0) return { key: 'expired', label: 'Expired ' + Math.abs(d) + 'd ago', days: d };
    if (d <= (warnDays || 30)) return { key: 'expiring', label: d === 0 ? 'Expires today' : 'Expires in ' + d + 'd', days: d };
    return { key: 'active', label: 'Active · ' + d + 'd left', days: d };
  }
  function itemValue(i) { return (i.replacementValue || i.purchasePrice || 0) * (i.quantity || 1); }
  function serviceSpend(i) { return (i.service || []).reduce((s, x) => s + (x.cost || 0), 0); }
  function computeStats(state, now) {
    const items = state.items.filter(i => i.status !== 'Disposed');
    const byRoom = {}, byCategory = {}, spendByYear = {};
    let purchase = 0, replacement = 0, service = 0, units = 0;
    for (const i of items) {
      purchase += (i.purchasePrice || 0) * i.quantity; replacement += itemValue(i); units += i.quantity;
      byRoom[i.room] = (byRoom[i.room] || 0) + itemValue(i);
      byCategory[i.category] = (byCategory[i.category] || 0) + itemValue(i);
      for (const s of i.service) { service += s.cost || 0; const y = (s.date || '').slice(0, 4); if (y) spendByYear[y] = (spendByYear[y] || 0) + (s.cost || 0); }
    }
    const warn = state.settings.warnDays;
    const warranties = items.map(i => ({ item: i, w: warrantyState(i, warn, now) })).filter(x => x.w.key === 'expiring' || x.w.key === 'expired')
      .sort((a, b) => a.w.days - b.w.days);
    return { count: items.length, units, purchase, replacement, service, totalCost: purchase + service, byRoom, byCategory, spendByYear, warranties,
      roomsUsed: Object.keys(byRoom).length, documents: items.reduce((s, i) => s + i.attachments.length, 0) };
  }
  function dueList(state, now) {
    const out = [];
    const warn = state.settings.warnDays;
    for (const r of state.reminders) if (!r.done) out.push({ kind: 'reminder', id: r.id, title: r.title, date: r.date, days: daysUntil(r.date, now), itemId: r.itemId, repeat: r.repeat });
    for (const i of state.items) {
      if (i.status === 'Disposed') continue;
      const w = warrantyState(i, warn, now);
      if (w.key === 'expiring' || w.key === 'expired') out.push({ kind: 'warranty', id: 'w-' + i.id, title: 'Warranty: ' + i.name, date: i.warrantyEnd, days: w.days, itemId: i.id });
      for (const s of i.service) if (s.nextDue) {
        const d = daysUntil(s.nextDue, now);
        if (d !== null && d <= warn) out.push({ kind: 'service', id: 's-' + s.id, title: 'Service due: ' + i.name + ' (' + s.type + ')', date: s.nextDue, days: d, itemId: i.id });
      }
    }
    return out.sort((a, b) => a.days - b.days);
  }
  function filterItems(state, f, now) {
    f = f || {};
    const q = str(f.query, 200).toLowerCase();
    let list = state.items.filter(i => {
      if (f.room && i.room !== f.room) return false;
      if (f.category && i.category !== f.category) return false;
      if (f.status && i.status !== f.status) return false;
      if (f.warranty && warrantyState(i, state.settings.warnDays, now).key !== f.warranty) return false;
      if (q) {
        const hay = [i.name, i.brand, i.model, i.serial, i.barcode, i.room, i.category, i.location, i.store, i.notes, i.tags.join(' ')].join(' ').toLowerCase();
        if (!q.split(/\s+/).every(w => hay.includes(w))) return false;
      }
      return true;
    });
    const dir = f.dir === 'asc' ? 1 : -1;
    const key = {
      name: i => i.name.toLowerCase(), value: i => itemValue(i), purchase: i => i.purchaseDate || '',
      warranty: i => i.warrantyEnd || '9999', updated: i => i.updatedAt || '', room: i => i.room.toLowerCase()
    }[f.sort] || (i => i.updatedAt || '');
    list = list.slice().sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * dir; });
    return list;
  }
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula-injection guard
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function toCSV(state) {
    const head = ['Name', 'Room', 'Category', 'Brand', 'Model', 'Serial', 'Barcode', 'Quantity', 'Condition', 'Status', 'Location', 'Purchase date', 'Purchase price', 'Store', 'Replacement value', 'Warranty provider', 'Warranty end', 'Tags', 'Notes'];
    const rows = state.items.map(i => [i.name, i.room, i.category, i.brand, i.model, i.serial, i.barcode, i.quantity, i.condition, i.status, i.location, i.purchaseDate, i.purchasePrice, i.store, i.replacementValue, i.warrantyProvider, i.warrantyEnd, i.tags.join('; '), i.notes]);
    return [head].concat(rows).map(r => r.map(csvCell).join(',')).join('\r\n');
  }
  function parseCSV(text) {
    if (typeof text !== 'string' || text.length > 5000000) throw new Error('CSV file is too large or unreadable.');
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
      else if (c === '"') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
      else cell += c;
      if (rows.length > LIMITS.items + 1) throw new Error('CSV exceeds the item limit.');
    }
    row.push(cell); if (row.some(x => x.trim())) rows.push(row);
    if (rows.length < 2) return [];
    const head = rows[0].map(h => h.trim().toLowerCase());
    const idx = names => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
    const col = { name: idx(['name', 'item']), room: idx(['room']), category: idx(['category']), brand: idx(['brand']), model: idx(['model']), serial: idx(['serial']), barcode: idx(['barcode']), quantity: idx(['quantity', 'qty']), condition: idx(['condition']), status: idx(['status']), location: idx(['location']), purchaseDate: idx(['purchase date', 'purchasedate']), purchasePrice: idx(['purchase price', 'price']), store: idx(['store']), replacementValue: idx(['replacement value', 'value']), warrantyProvider: idx(['warranty provider']), warrantyEnd: idx(['warranty end', 'warranty']), tags: idx(['tags']), notes: idx(['notes']) };
    if (col.name < 0) throw new Error('CSV needs a Name column.');
    const budget = { chars: 0 };
    return rows.slice(1).map(r => {
      const g = k => col[k] >= 0 ? r[col[k]] : '';
      return sanitizeItem({ name: g('name'), room: g('room'), category: g('category'), brand: g('brand'), model: g('model'), serial: g('serial'), barcode: g('barcode'), quantity: g('quantity'), condition: g('condition'), status: g('status'), location: g('location'), purchaseDate: g('purchaseDate'), purchasePrice: g('purchasePrice'), store: g('store'), replacementValue: g('replacementValue'), warrantyProvider: g('warrantyProvider'), warrantyEnd: g('warrantyEnd'), tags: String(g('tags') || '').split(';'), notes: g('notes') }, budget);
    }).filter(Boolean);
  }
  function formatMoney(n, currency) {
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 2 }).format(n || 0); }
    catch (e) { return (currency || 'USD') + ' ' + (n || 0).toFixed(2); }
  }
  function sampleState(now) {
    const t = todayISO(now);
    const s = emptyState();
    s.items = [
      { name: 'Refrigerator', room: 'Kitchen', category: 'Appliance', brand: 'Example', model: 'RF-500', serial: 'SN-1001', quantity: 1, condition: 'Excellent', status: 'In use', location: 'North wall', purchaseDate: addMonths(t, -14), purchasePrice: 1299, store: 'Home Store', replacementValue: 1499, warrantyProvider: 'Example Care', warrantyMonths: 24, notes: 'Keep the receipt and manual attached.', tags: ['kitchen', 'essential'], service: [{ date: addMonths(t, -2), type: 'Filter change', provider: 'Self', cost: 39, nextDue: addMonths(t, 4), notes: 'Water filter.' }], attachments: [] },
      { name: 'Washing Machine', room: 'Bathroom', category: 'Appliance', brand: 'Example', model: 'WM-8', serial: 'SN-2044', quantity: 1, condition: 'Good', status: 'In use', purchaseDate: addMonths(t, -23), purchasePrice: 749, replacementValue: 849, warrantyProvider: 'Example Care', warrantyMonths: 23, tags: ['laundry'], service: [], attachments: [] },
      { name: 'Sofa', room: 'Living Room', category: 'Furniture', quantity: 1, condition: 'Good', status: 'In use', purchaseDate: addMonths(t, -36), purchasePrice: 1800, replacementValue: 2200, tags: ['furniture'], service: [], attachments: [] },
      { name: 'Drill Set', room: 'Garage', category: 'Tools', quantity: 1, condition: 'Excellent', status: 'Stored', location: 'Shelf B', purchaseDate: addMonths(t, -6), purchasePrice: 159, replacementValue: 179, warrantyMonths: 36, tags: ['tools'], service: [], attachments: [] },
      { name: 'Laptop', room: 'Office', category: 'Electronics', quantity: 1, condition: 'Excellent', status: 'In use', purchaseDate: addMonths(t, -11), purchasePrice: 1199, replacementValue: 1299, warrantyMonths: 12, tags: ['work'], service: [], attachments: [] }
    ].map(i => sanitizeItem(i, { chars: 0 }));
    s.reminders = [{ id: uid('rem'), title: 'Check smoke alarms', date: addMonths(t, 1), itemId: '', repeat: 'yearly', done: false, notes: 'Test every alarm and replace batteries if needed.' },
      { id: uid('rem'), title: 'Clean refrigerator coils', date: addMonths(t, 2), itemId: s.items[0].id, repeat: 'yearly', done: false, notes: '' }];
    return sanitizeState(s);
  }
  return { VERSION, LIMITS, STATUSES, CONDITIONS, REPEATS, FEATURES, licenseKeyCheckChar, validateLicenseKey, sanitizePro, isEntitled, uid, str, num, validDate, todayISO, daysUntil, addMonths, nextRepeat, sanitizeState, sanitizeItem, sanitizeAttachment, emptyState, validateImport, mergeStates, warrantyState, itemValue, serviceSpend, computeStats, dueList, filterItems, toCSV, parseCSV, formatMoney, sampleState, hasDangerousKey };
});
