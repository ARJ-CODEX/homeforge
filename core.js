/* HomeForge core logic — A.R.J. Pure, dependency-free, testable in Node and browser. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HomeForgeCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const VERSION = 1;
  const LIMITS = { items: 5000, rooms: 200, categories: 200, reminders: 2000, servicePerItem: 500, attachmentsPerItem: 20, deletedServicePerItem: 1000, deletedAttachmentsPerItem: 200, deletedItems: 5000, deletedReminders: 2000, attachmentBytes: 1500000, totalAttachmentChars: 8000000, text: 500, notes: 5000 };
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
    return { status, keyHint: status === 'none' ? '' : hint, updatedAt: status === 'none' ? '' : validTimestamp(r.updatedAt) };
  }
  function isEntitled(state, feature) {
    const f = FEATURES[feature];
    if (!f) return false;
    if (f.tier === 'free') return true;
    return !!(state && state.settings && state.settings.pro && state.settings.pro.status === 'active');
  }

  // Fast unique ids: one random suffix per load plus a counter, instead of
  // a crypto call per record (imports can create thousands of ids).
  const UID_SUFFIX = (typeof crypto !== 'undefined' && crypto.getRandomValues)
    ? Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('')
    : Math.random().toString(16).slice(2, 14);
  let uidCounter = 0;
  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + (uidCounter++).toString(36) + UID_SUFFIX;
  }
  function str(v, max) {
    if (typeof v !== 'string') return '';
    // Strip control chars (keep newline/tab in long notes) and cap length.
    return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max || LIMITS.text).trim();
  }
  function num(v, min, max) {
    // Spreadsheet numbers arrive in both conventions: US 1,234.56 and
    // European 1.234,56 / 12,50 (semicolon CSV). Stripping every comma
    // turned 12,50 into 1250 (x100), so decide the decimal separator:
    // when both appear the last one is decimal; a lone comma followed
    // by 1-2 digits (or repeated groups ending that way) is decimal,
    // while 1,234-style groups of three stay thousands separators.
    let clean = typeof v === 'string' ? v.trim().replace(/[\s\u00A0]/g, '') : '';
    if (clean && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(clean)) {
      const body = clean.replace(/[^0-9.,\-]/g, '');
      const lastComma = body.lastIndexOf(','), lastDot = body.lastIndexOf('.');
      if (lastComma > lastDot && (lastDot >= 0 || !/^[+-]?\d{1,3}(,\d{3})+$/.test(body)))
        clean = body.replace(/\./g, '').replace(',', '.');
      // European dot-thousands with no decimal part (1.234.567): two or
      // more dot groups can only be thousands separators. A single
      // group (1.234) keeps the documented decimal reading.
      else if (/^[+-]?\d{1,3}(\.\d{3}){2,}$/.test(body))
        clean = body.replace(/\./g, '');
      else clean = body.replace(/,/g, '');
    }
    const n = typeof v === 'number' ? v
      : /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(clean) ? parseFloat(clean)
      : parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    if (!Number.isFinite(n)) return 0;
    return Math.min(max == null ? 1e12 : max, Math.max(min == null ? 0 : min, Math.round(n * 100) / 100));
  }
  function int(v, min, max) { return Math.round(num(v, min, max)); }
  // Fast civil-date math (no Date allocation per call): stats/due/filter
  // run these per item, so at the 5000-item cap Date parsing dominated.
  function isLeap(y) { return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0); }
  function daysInMonth(y, m) { return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }
  function parseDateParts(v) {
    if (typeof v !== 'string' || v.length !== 10 || v[4] !== '-' || v[7] !== '-') return null;
    const y = +v.slice(0, 4), m = +v.slice(5, 7), d = +v.slice(8, 10);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (String(y).padStart(4, '0') !== v.slice(0, 4) || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
    return [y, m, d];
  }
  function validDate(v) { return parseDateParts(v) ? v : ''; }
  // Only real ISO timestamps may win a merge: a hostile/garbage updatedAt
  // like 'zzzz' sorts after every ISO string and would win forever.
  function validTimestamp(v) {
    if (typeof v !== 'string') return '';
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(v.trim());
    if (!m || !parseDateParts(m[1]) || +m[2] > 23 || +m[3] > 59 || +(m[4] || 0) > 59) return '';
    const t = Date.parse(v.trim());
    return Number.isNaN(t) ? '' : new Date(t).toISOString();
  }
  function daysFromCivil(y, m, d) {
    y -= m <= 2 ? 1 : 0;
    const era = Math.floor(y / 400), yoe = y - era * 400;
    const mp = (m + 9) % 12, doy = Math.floor((153 * mp + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function civilFromDays(z) {
    z += 719468;
    const era = Math.floor(z / 146097), doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const y = yoe + era * 400, doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153), d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const m = mp + (mp < 10 ? 3 : -9);
    return [y + (m <= 2 ? 1 : 0), m, d];
  }
  function formatDate(y, m, d) {
    const pad = n => String(n).padStart(2, '0');
    return String(y).padStart(4, '0') + '-' + pad(m) + '-' + pad(d);
  }
  // 'Today' is the user's local calendar day, not UTC: a warranty expiring
  // tomorrow must not read as 'today' during the local evening (or the
  // reverse after midnight). A YYYY-MM-DD string is taken as that exact day.
  function todayISO(now) {
    if (typeof now === 'string' && validDate(now)) return now;
    const d = now ? new Date(now) : new Date();
    if (Number.isNaN(d.getTime())) return todayISO();
    return formatDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  function addDays(dateStr, days) {
    const p = parseDateParts(dateStr);
    if (!p) return '';
    const c = civilFromDays(daysFromCivil(p[0], p[1], p[2]) + int(days, -36500, 36500));
    // Past 9999-12-31 (or before year 0000) the result is not a valid
    // YYYY-MM-DD date: return '' instead of a five-digit year that
    // sanitize would silently drop on the next load (snoozing a
    // 9999-12-31 reminder used to delete it).
    return validDate(formatDate(c[0], c[1], c[2]));
  }
  function daysUntil(dateStr, now) {
    const b = parseDateParts(dateStr);
    if (!b) return null;
    const a = parseDateParts(todayISO(now));
    return daysFromCivil(b[0], b[1], b[2]) - daysFromCivil(a[0], a[1], a[2]);
  }
  function addMonths(dateStr, months) {
    const p = parseDateParts(dateStr);
    if (!p) return '';
    const total = p[0] * 12 + (p[1] - 1) + int(months, -12000, 12000);
    const y = Math.floor(total / 12), m = total - y * 12 + 1;
    return validDate(formatDate(y, m, Math.min(p[2], daysInMonth(y, m))));
  }
  function nextRepeat(dateStr, repeat) {
    if (repeat === 'monthly') return addMonths(dateStr, 1);
    if (repeat === 'quarterly') return addMonths(dateStr, 3);
    if (repeat === 'yearly') return addMonths(dateStr, 12);
    return '';
  }
  // Completing a repeating reminder that is several periods overdue must
  // land in the future, not step one period and stay overdue.
  function advanceRepeat(dateStr, repeat, now) {
    const step = repeat === 'monthly' ? 1 : repeat === 'quarterly' ? 3 : repeat === 'yearly' ? 12 : 0;
    const from = parseDateParts(dateStr);
    if (!step || !from) return '';
    const today = todayISO(now);
    const t = parseDateParts(today);
    // Jump arithmetically: a reminder created decades ago (or imported
    // with an ancient date) must still land in the future. Stepping one
    // period at a time with a fixed guard gave up after 1200 months and
    // returned a date still overdue. Adding from the original date also
    // keeps the original day-of-month instead of drifting after a
    // short month clamps it.
    const monthDiff = (t[0] - from[0]) * 12 + (t[1] - from[1]);
    let periods = Math.max(1, Math.floor(monthDiff / step) - 1);
    // Compute the target month directly: addMonths clamps its offset,
    // which would strand a very ancient date in the past (and loop).
    const at = p => {
      const total = from[0] * 12 + (from[1] - 1) + p * step;
      const y = Math.floor(total / 12), m = total - y * 12 + 1;
      return formatDate(y, m, Math.min(from[2], daysInMonth(y, m)));
    };
    let next = at(periods);
    // A far-future date (e.g. 9999-12-31) must not enter the catch-up
    // loop: string comparison would treat year 10000 as <= today and
    // spin for millennia, returning an invalid five-digit year.
    if (dateStr > today) return validDate(next) ? next : '';
    while (next <= today) { periods++; next = at(periods); if (!validDate(next)) return ''; }
    return next;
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

  // Magic-byte signatures so a file cannot masquerade as another type
  // (e.g. HTML renamed to .png) and corrupt/truncated base64 is rejected
  // instead of being stored and failing later at open time.
  function attachmentBytesOk(type, b64) {
    let bin;
    try { bin = atob(b64.slice(0, 64)); } catch (e) { return false; }
    const b = i => bin.charCodeAt(i);
    if (type === 'image/png') return b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47;
    if (type === 'image/jpeg') return b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff;
    if (type === 'image/gif') return bin.startsWith('GIF8');
    if (type === 'image/webp') return bin.startsWith('RIFF') && bin.slice(8, 12) === 'WEBP';
    if (type === 'application/pdf') return bin.startsWith('%PDF');
    if (type === 'text/plain') return !bin.includes('\u0000');
    return false;
  }
  function sanitizeAttachment(raw, budget) {
    if (!isPlainObject(raw)) return null;
    // Path-traversal guard: an imported attachment name must never carry
    // directory separators or control characters into a download filename.
    const name = (str(raw.name, 160).split(/[\\/]/).pop() || '')
      .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim() || 'Attachment';
    const type = str(raw.type, 80).toLowerCase();
    const allowed = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/.test(type);
    if (!allowed) return null;
    let dataUrl = typeof raw.dataUrl === 'string' ? raw.dataUrl : '';
    let size = int(raw.size, 0, LIMITS.attachmentBytes);
    // Only accept inline data URLs whose declared type matches the actual
    // bytes; never remote/script URLs, never non-canonical base64.
    if (dataUrl) {
      const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
      if (!m || m[1].toLowerCase() !== type) return null;
      const b64 = m[2].replace(/\s+/g, '');
      if (!b64 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
      const decoded = (b64.length / 4) * 3 - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
      if (decoded <= 0 || decoded > LIMITS.attachmentBytes) return null;
      if (typeof atob === 'function' && !attachmentBytesOk(type, b64)) return null;
      dataUrl = 'data:' + type + ';base64,' + b64;
      size = decoded; // trust the bytes, not a declared size that may lie
      if (budget) {
        budget.chars += dataUrl.length;
        if (budget.chars > LIMITS.totalAttachmentChars) { dataUrl = ''; budget.stripped = (budget.stripped || 0) + 1; }
      }
    }
    return { id: str(raw.id, 80) || uid('att'), name, type, size, dataUrl, kind: type.startsWith('image/') ? 'photo' : 'document', addedAt: validDate(String(raw.addedAt || '').slice(0, 10)) || todayISO(), note: str(raw.note, 300) };
  }
  function sanitizeService(raw) {
    if (!isPlainObject(raw)) return null;
    return { id: str(raw.id, 80) || uid('svc'), date: validDate(raw.date), type: str(raw.type, 80) || 'Service', provider: str(raw.provider, 160), cost: num(raw.cost), nextDue: validDate(raw.nextDue), notes: str(raw.notes, LIMITS.notes) };
  }
  // Lightweight deletion tombstones for service records/attachments.
  // Without them merge cannot tell "deleted here" from "only exists in
  // the other copy", so merging an older backup resurrects deletions.
  function sanitizeTombstones(raw, cap) {
    const byId = new Map();
    for (const t of (Array.isArray(raw) ? raw : [])) {
      if (!isPlainObject(t)) continue;
      const id = str(t.id, 80), deletedAt = validTimestamp(t.deletedAt);
      if (!id || !deletedAt) continue;
      const existing = byId.get(id);
      if (!existing || deletedAt > existing.deletedAt) byId.set(id, { id, deletedAt });
    }
    return Array.from(byId.values())
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.id.localeCompare(b.id))
      .slice(0, cap);
  }
  function sanitizeItem(raw, budget) {
    if (!isPlainObject(raw)) return null;
    const name = str(raw.name, 200);
    if (!name) return null;
    const purchaseDate = validDate(raw.purchaseDate);
    let warrantyEnd = validDate(raw.warrantyEnd);
    const warrantyMonths = int(raw.warrantyMonths, 0, 600);
    if (!warrantyEnd && purchaseDate && warrantyMonths) warrantyEnd = addMonths(purchaseDate, warrantyMonths);
    const updatedAt = validTimestamp(raw.updatedAt) || '1970-01-01T00:00:00.000Z';
    let deletedService = sanitizeTombstones(raw.deletedService, LIMITS.deletedServicePerItem);
    let deletedAttachments = sanitizeTombstones(raw.deletedAttachments, LIMITS.deletedAttachmentsPerItem);
    // Resolve a record/tombstone pair in one copy by time: a tombstone
    // at/after this copy's edit deletes the record; a record present in
    // a copy edited after the tombstone was restored, so it wins and
    // the tombstone is spent. Absent records keep their tombstone so a
    // later merge with an older backup cannot resurrect them.
    const resolveTombstones = (records, tombstones) => {
      const byId = new Map(tombstones.map(t => [t.id, t]));
      const kept = records.filter(r => {
        const t = byId.get(r.id);
        if (!t) return true;
        if (updatedAt > t.deletedAt) { byId.delete(r.id); return true; }
        return false;
      });
      return { records: kept, tombstones: sanitizeTombstones(Array.from(byId.values()), tombstones.length || 1) };
    };
    // Resolve tombstones before applying the per-item caps: slicing
    // first would let a deleted record waste a cap slot and push a
    // live record past the cap.
    const svc = resolveTombstones(
      (Array.isArray(raw.service) ? raw.service : []).map(sanitizeService).filter(Boolean),
      deletedService);
    const att = resolveTombstones(
      (Array.isArray(raw.attachments) ? raw.attachments : []).map(a => sanitizeAttachment(a, budget)).filter(Boolean),
      deletedAttachments);
    const service = svc.records.slice(0, LIMITS.servicePerItem);
    const attachments = att.records.slice(0, LIMITS.attachmentsPerItem);
    deletedService = svc.tombstones; deletedAttachments = att.tombstones;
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
      deletedService, deletedAttachments,
      createdAt: validTimestamp(raw.createdAt) || (budget && budget.nowISO) || new Date().toISOString(),
      updatedAt
    };
  }
  function sanitizeReminder(raw, itemIds) {
    if (!isPlainObject(raw)) return null;
    const title = str(raw.title, 200), date = validDate(raw.date);
    if (!title || !date) return null;
    const itemId = str(raw.itemId, 80);
    return { id: str(raw.id, 80) || uid('rem'), title, date, itemId: itemIds && itemIds.has(itemId) ? itemId : '', repeat: oneOf(raw.repeat, REPEATS, 'none'), done: raw.done === true, notes: str(raw.notes, LIMITS.notes), updatedAt: validTimestamp(raw.updatedAt) };
  }
  function dedupeIds(list) {
    const seen = new Set();
    for (const x of list) { while (seen.has(x.id)) x.id = uid('id'); seen.add(x.id); }
    return list;
  }
  function sanitizeState(raw) {
    const base = emptyState();
    if (!isPlainObject(raw) || hasDangerousKey(raw)) return base;
    const budget = { chars: 0, nowISO: new Date().toISOString() };
    // Item/reminder deletion tombstones, same rule as the per-item
    // service/attachment ones: a record edited after its tombstone was
    // restored and wins (tombstone spent); otherwise the tombstone
    // deletes it, and absent records keep their tombstone so merging
    // an older backup cannot resurrect a deleted item or reminder.
    // Backups from before tombstones existed simply have none.
    const resolveDeleted = (records, rawTombstones, cap) => {
      const byId = new Map(sanitizeTombstones(rawTombstones, cap).map(t => [t.id, t]));
      const kept = records.filter(r => {
        const t = byId.get(r.id);
        if (!t) return true;
        if ((r.updatedAt || '') > t.deletedAt) { byId.delete(r.id); return true; }
        return false;
      });
      return { records: kept, tombstones: sanitizeTombstones(Array.from(byId.values()), cap) };
    };
    // Resolve tombstones before applying the caps: slicing first
    // would let a deleted record waste a cap slot and push a live
    // record past the cap (e.g. a merge at the item limit where the
    // other copy's tombstone frees room for its new item).
    const itemResult = resolveDeleted(
      dedupeIds((Array.isArray(raw.items) ? raw.items : []).map(i => sanitizeItem(i, budget)).filter(Boolean)),
      raw.deletedItems, LIMITS.deletedItems);
    const items = itemResult.records.slice(0, LIMITS.items);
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
    const reminderResult = resolveDeleted(
      dedupeIds((Array.isArray(raw.reminders) ? raw.reminders : []).map(r => sanitizeReminder(r, itemIds)).filter(Boolean)),
      raw.deletedReminders, LIMITS.deletedReminders);
    reminderResult.records = reminderResult.records.slice(0, LIMITS.reminders);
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
      reminders: reminderResult.records,
      deletedItems: itemResult.tombstones, deletedReminders: reminderResult.tombstones,
      updatedAt: validTimestamp(raw.updatedAt) || new Date().toISOString()
    };
  }
  function emptyState() {
    return { version: VERSION, settings: { household: 'My Home', currency: 'USD', warnDays: 30, reducedMotion: false, pro: { status: 'none', keyHint: '', updatedAt: '' } }, rooms: DEFAULT_ROOMS.slice(), categories: DEFAULT_CATEGORIES.slice(), items: [], reminders: [], deletedItems: [], deletedReminders: [], updatedAt: new Date().toISOString() };
  }
  function summarizeState(state) {
    let attachments = 0, attachmentsWithData = 0, serviceRecords = 0;
    for (const i of state.items) {
      serviceRecords += i.service.length;
      for (const a of i.attachments) { attachments++; if (a.dataUrl) attachmentsWithData++; }
    }
    return { items: state.items.length, reminders: state.reminders.length, rooms: state.rooms.length,
      categories: state.categories.length, attachments, attachmentsWithData,
      metadataOnlyAttachments: attachments - attachmentsWithData, serviceRecords,
      household: state.settings.household };
  }
  function validateImport(raw) {
    if (!isPlainObject(raw)) return { ok: false, error: 'Backup must be a JSON object.' };
    if (hasDangerousKey(raw)) return { ok: false, error: 'Backup contains forbidden keys and was rejected.' };
    if (raw.app !== undefined && raw.app !== 'HomeForge') return { ok: false, error: 'This backup belongs to a different application.' };
    const data = isPlainObject(raw.data) ? raw.data : raw;
    // A backup from a newer HomeForge may hold fields this version cannot
    // read; refuse it plainly instead of silently dropping data.
    const version = Math.max(int(raw.version, 0, 100000), int(data.version, 0, 100000));
    if (version > VERSION) return { ok: false, error: 'This backup was made by a newer version of HomeForge (format ' + version + '). Update HomeForge first, then restore — nothing was changed.' };
    if (!Array.isArray(data.items)) return { ok: false, error: 'Backup has no items list.' };
    for (const k of ['settings']) if (data[k] !== undefined && !isPlainObject(data[k])) return { ok: false, error: 'Backup ' + k + ' is malformed and was rejected.' };
    for (const k of ['rooms', 'categories', 'reminders']) if (data[k] !== undefined && !Array.isArray(data[k])) return { ok: false, error: 'Backup ' + k + ' list is malformed and was rejected.' };
    if (data.items.length > LIMITS.items) return { ok: false, error: 'Backup exceeds the item limit (' + LIMITS.items + ').' };
    const state = sanitizeState(data);
    const summary = summarizeState(state);
    // Report per-item cap truncation too: service records over the
    // 500-per-item cap and attachments over 20-per-item (or invalid)
    // must not vanish silently behind post-truncation counts.
    let rawService = 0, rawAttachments = 0;
    for (const i of data.items) if (isPlainObject(i)) {
      rawService += Array.isArray(i.service) ? i.service.length : 0;
      rawAttachments += Array.isArray(i.attachments) ? i.attachments.length : 0;
    }
    // Records a deletion tombstone kept out were deleted on purpose,
    // not invalid: do not report them as skipped.
    const tombstonedIds = (rawList, tombstones) => {
      const tombIds = new Set(tombstones.map(t => t.id));
      return new Set((Array.isArray(rawList) ? rawList : [])
        .filter(x => isPlainObject(x) && tombIds.has(str(x.id, 80))).map(x => str(x.id, 80))).size;
    };
    // Item rooms/categories past the 200-entry lists stay on their
    // items but cannot be renamed/removed in Settings: report them so
    // the import preview can warn instead of hiding the limit.
    const unlisted = key => new Set(state.items.map(i => i[key])
      .filter(v => !state[key === 'room' ? 'rooms' : 'categories'].includes(v))).size;
    return { ok: true, state, summary, exportedAt: str(raw.exportedAt, 40),
      dropped: Math.max(0, data.items.length - state.items.length - tombstonedIds(data.items, state.deletedItems)),
      droppedReminders: Math.max(0, (Array.isArray(data.reminders) ? data.reminders.length : 0) - state.reminders.length - tombstonedIds(data.reminders, state.deletedReminders)),
      unlistedRooms: unlisted('room'), unlistedCategories: unlisted('category'),
      droppedServiceRecords: Math.max(0, rawService - summary.serviceRecords),
      droppedAttachments: Math.max(0, rawAttachments - summary.attachments) };
  }
  function mergeStates(current, incoming) {
    const a = sanitizeState(current), b = sanitizeState(incoming);
    // Same id on both sides: only a strictly newer edit wins, so merging
    // never silently overwrites local work on a tie or missing timestamps.
    // Attachments/service from the losing copy are unioned in (by id,
    // content-bearing attachments first) so merge cannot drop file bytes
    // that only exist on one side — except records a deletion tombstone
    // covers: merging an older backup must not resurrect a service
    // record or attachment the user deleted after that backup. A copy
    // edited after the tombstone that still holds the record restored
    // it, so the record wins and the tombstone is spent.
    const newer = (x, y) => (y.updatedAt || '') > (x.updatedAt || '') ? y : x;
    const unionById = (keep, extra) => { const ids = new Set(keep.map(x => x.id)); return keep.concat(extra.filter(x => !ids.has(x.id))); };
    // Same attachment id on both sides: if the winning copy is
    // metadata-only (dataUrl stripped by the storage budget) but the
    // losing copy still holds the file bytes, keep the bytes — a
    // metadata-only edit must not silently destroy the stored file.
    const unionAttachments = (keep, extra) => {
      const byAttId = new Map(keep.map(a => [a.id, a]));
      for (const a of extra) {
        const existing = byAttId.get(a.id);
        if (!existing) byAttId.set(a.id, a);
        else if (!existing.dataUrl && a.dataUrl)
          byAttId.set(a.id, { ...existing, dataUrl: a.dataUrl, size: a.size || existing.size });
      }
      return Array.from(byAttId.values());
    };
    const mergeSubrecords = (records, x, y, recordsField, tombField, cap) => {
      const tombstones = sanitizeTombstones([].concat(x[tombField] || [], y[tombField] || []), cap);
      const byId = new Map(tombstones.map(t => [t.id, t]));
      const sourceAt = new Map();
      for (const item of [x, y]) for (const r of item[recordsField])
        if ((item.updatedAt || '') > (sourceAt.get(r.id) || '')) sourceAt.set(r.id, item.updatedAt || '');
      const kept = records.filter(r => {
        const t = byId.get(r.id);
        if (!t) return true;
        if ((sourceAt.get(r.id) || '') > t.deletedAt) { byId.delete(r.id); return true; }
        return false;
      });
      return { records: kept, tombstones: sanitizeTombstones(Array.from(byId.values()), cap) };
    };
    const mergeItem = (x, y) => { const win = newer(x, y), lose = win === x ? y : x;
      const svc = mergeSubrecords(unionById(win.service, lose.service), x, y,
        'service', 'deletedService', LIMITS.deletedServicePerItem);
      const att = mergeSubrecords(unionAttachments(win.attachments, lose.attachments), x, y,
        'attachments', 'deletedAttachments', LIMITS.deletedAttachmentsPerItem);
      const atts = att.records.sort((m, n) => (n.dataUrl ? 1 : 0) - (m.dataUrl ? 1 : 0));
      return { ...win, attachments: atts, service: svc.records,
        deletedService: svc.tombstones, deletedAttachments: att.tombstones }; };
    const byId = new Map(a.items.map(i => [i.id, i]));
    for (const i of b.items) byId.set(i.id, byId.has(i.id) ? mergeItem(byId.get(i.id), i) : i);
    const remById = new Map(a.reminders.map(r => [r.id, r]));
    for (const r of b.reminders) remById.set(r.id, remById.has(r.id) ? newer(remById.get(r.id), r) : r);
    // Item/reminder tombstones union from both sides: an item or
    // reminder deleted after the other copy was made stays deleted
    // (sanitizeState resolves record vs tombstone by edit time, so a
    // copy edited after the deletion still restores it). The merged
    // tombstones are carried forward for the next merge.
    return sanitizeState({ settings: a.settings, rooms: a.rooms.concat(b.rooms), categories: a.categories.concat(b.categories),
      items: Array.from(byId.values()), reminders: Array.from(remById.values()),
      deletedItems: a.deletedItems.concat(b.deletedItems),
      deletedReminders: a.deletedReminders.concat(b.deletedReminders) });
  }

  // Preview a merge without applying it: report what the caps / total
  // attachment budget would silently strip, so the UI can warn first.
  function mergePreview(current, incoming) {
    const a = sanitizeState(current), b = sanitizeState(incoming);
    const merged = mergeStates(a, b);
    const itemIds = new Set([...a.items, ...b.items].map(i => i.id));
    const remIds = new Set([...a.reminders, ...b.reminders].map(r => r.id));
    // Distinguish attachments deleted outright (per-item cap slice in
    // sanitizeState after the union) from ones kept as name-only records
    // (total-bytes budget): the warning text differs, and counting a
    // fully deleted file as "kept name-only" would mislead the user.
    const beforeAtts = new Map();
    for (const i of [...a.items, ...b.items]) for (const at of i.attachments) {
      const k = i.id + '/' + at.id;
      beforeAtts.set(k, !!(beforeAtts.get(k) || at.dataUrl));
    }
    const afterAtts = new Map();
    for (const i of merged.items) for (const at of i.attachments)
      afterAtts.set(i.id + '/' + at.id, !!at.dataUrl);
    const beforeService = new Set(), afterService = new Set();
    for (const i of [...a.items, ...b.items]) for (const sv of i.service) beforeService.add(i.id + '/' + sv.id);
    for (const i of merged.items) for (const sv of i.service) afterService.add(i.id + '/' + sv.id);
    // Records a deletion tombstone kept out of the merge were deleted
    // on purpose, not dropped by a cap: do not warn about them.
    const deletedServiceKeys = new Set(), deletedAttKeys = new Set();
    for (const i of merged.items) {
      for (const t of i.deletedService) deletedServiceKeys.add(i.id + '/' + t.id);
      for (const t of i.deletedAttachments) deletedAttKeys.add(i.id + '/' + t.id);
    }
    let droppedServiceRecords = 0;
    for (const k of beforeService) if (!afterService.has(k) && !deletedServiceKeys.has(k)) droppedServiceRecords++;
    let droppedAttachments = 0, strippedAttachments = 0;
    for (const [k, hadData] of beforeAtts) {
      if (!afterAtts.has(k)) { if (!deletedAttKeys.has(k)) droppedAttachments++; }
      else if (hadData && !afterAtts.get(k)) strippedAttachments++;
    }
    const sum = summarizeState(merged);
    // Items/reminders a deletion tombstone kept out were deleted on
    // purpose, not dropped by a cap: count them separately so the
    // preview can say so instead of warning about limits.
    const keptDeletedItems = merged.deletedItems.filter(t => itemIds.has(t.id)).length;
    const keptDeletedReminders = merged.deletedReminders.filter(t => remIds.has(t.id)).length;
    const unlisted = key => new Set(merged.items.map(i => i[key])
      .filter(v => !merged[key === 'room' ? 'rooms' : 'categories'].includes(v))).size;
    return { state: merged, summary: sum,
      droppedItems: Math.max(0, itemIds.size - merged.items.length - keptDeletedItems),
      droppedReminders: Math.max(0, remIds.size - merged.reminders.length - keptDeletedReminders),
      keptDeletedItems, keptDeletedReminders,
      unlistedRooms: unlisted('room'), unlistedCategories: unlisted('category'),
      droppedAttachments, strippedAttachments, droppedServiceRecords };
  }
  // Restore needs room for BOTH the result and the automatic safety
  // snapshot of current data (peak: snapshot+current while writing the
  // snapshot, then snapshot+result). localStorage quotas are commonly
  // ~5M chars, so warn in the preview instead of failing mid-restore.
  const STORAGE_QUOTA_CHARS = 4800000;
  function restoreQuotaPreview(current, incoming) {
    const cur = JSON.stringify(sanitizeState(current)).length;
    const rep = JSON.stringify(sanitizeState(incoming)).length;
    const mer = JSON.stringify(mergeStates(current, incoming)).length;
    const peak = result => Math.max(cur * 2, cur + result);
    return { currentChars: cur, replaceChars: rep, mergeChars: mer,
      replacePeakChars: peak(rep), mergePeakChars: peak(mer),
      quotaChars: STORAGE_QUOTA_CHARS,
      replaceOverQuota: peak(rep) > STORAGE_QUOTA_CHARS,
      mergeOverQuota: peak(mer) > STORAGE_QUOTA_CHARS };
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
    // Null-prototype maps: room/category names are user/import-controlled,
    // so names like '__proto__' or 'constructor' must total as data, not
    // read/write Object.prototype members.
    const byRoom = Object.create(null), byCategory = Object.create(null), spendByYear = Object.create(null);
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
    for (const r of state.reminders) if (!r.done && daysUntil(r.date, now) <= warn) out.push({ kind: 'reminder', id: r.id, title: r.title, date: r.date, days: daysUntil(r.date, now), itemId: r.itemId, repeat: r.repeat });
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
  // One definition of 'needs attention' shared by Home, Items and Reports:
  // warranty expiring/expired, or a service date due within the warning window.
  function itemNeedsAttention(item, warnDays, now) {
    if (item.status === 'Disposed') return false;
    const w = warrantyState(item, warnDays, now);
    if (w.key === 'expiring' || w.key === 'expired') return true;
    return (item.service || []).some(sv => { const d = daysUntil(sv.nextDue, now); return d !== null && d <= (warnDays || 30); });
  }
  function needsAttention(state, now) {
    return state.items.filter(i => itemNeedsAttention(i, state.settings.warnDays, now));
  }
  function filterItems(state, f, now) {
    f = f || {};
    const q = str(f.query, 200).toLowerCase();
    let list = state.items.filter(i => {
      if (f.room && i.room !== f.room) return false;
      if (f.category && i.category !== f.category) return false;
      if (f.status && i.status !== f.status) return false;
      if (f.warranty === 'attention') { if (!itemNeedsAttention(i, state.settings.warnDays, now)) return false; }
      else if (f.warranty && warrantyState(i, state.settings.warnDays, now).key !== f.warranty) return false;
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
  // Tags are stored in one CSV cell separated by '; '. A tag may itself
  // contain ';' or start with an apostrophe, so escape the separator,
  // the escape character and a leading apostrophe; plain external CSV
  // tags (no escapes) still parse exactly as before.
  function encodeTags(tags) {
    return (tags || []).map(t => String(t)
      .replace(/\\/g, '\\\\').replace(/;/g, '\\;')
      .replace(/^'/, "\\'")).join('; ');
  }
  function decodeTags(cell) {
    const out = []; let cur = '';
    const text = String(cell == null ? '' : cell);
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '\\' && i + 1 < text.length && '\\;\''.includes(text[i + 1])) { cur += text[i + 1]; i++; }
      else if (c === ';') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out.map(t => t.trim()).filter(Boolean);
  }
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    // Spreadsheet formula-injection guard. A value that itself starts
    // with apostrophes before a formula character ('=x) gets one more
    // apostrophe, so parseCSV can tell the guard from a real apostrophe
    // and the round trip keeps the original text exactly.
    if (/^'*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function toCSV(state) {
    const head = ['Name', 'Room', 'Category', 'Brand', 'Model', 'Serial', 'Barcode', 'Quantity', 'Condition', 'Status', 'Location', 'Purchase date', 'Purchase price', 'Store', 'Replacement value', 'Warranty provider', 'Warranty months', 'Warranty end', 'Tags', 'Notes'];
    const rows = state.items.map(i => [i.name, i.room, i.category, i.brand, i.model, i.serial, i.barcode, i.quantity, i.condition, i.status, i.location, i.purchaseDate, i.purchasePrice, i.store, i.replacementValue, i.warrantyProvider, i.warrantyMonths, i.warrantyEnd, encodeTags(i.tags), i.notes]);
    return [head].concat(rows).map(r => r.map(csvCell).join(',')).join('\r\n');
  }
  // Spreadsheet dates arrive as ISO, YYYY/MM/DD, DD.MM.YYYY, or slash dates.
  // Slash dates are read as MM/DD/YYYY unless the first part cannot be a
  // month (>12), in which case they are DD/MM/YYYY.
  function parseCSVDate(v) {
    const t = String(v == null ? '' : v).trim();
    if (validDate(t)) return t;
    let m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(t) || /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
    if (m) {
      const iso = m[1].length === 4
        ? m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0')
        : m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
      return validDate(iso);
    }
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
    if (m) {
      const a = +m[1], b = +m[2];
      const month = a > 12 ? b : a, day = a > 12 ? a : b;
      return validDate(m[3] + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0'));
    }
    return '';
  }
  function parseCSV(text) {
    if (typeof text !== 'string' || text.length > 5000000) throw new Error('CSV file is too large or unreadable.');
    text = text.replace(/^\uFEFF/, '');
    // Many locales export semicolon-delimited CSV; detect from the header row.
    const firstLine = text.slice(0, text.indexOf('\n') < 0 ? text.length : text.indexOf('\n'));
    const delim = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
      else if (c === '"') quoted = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
      else cell += c;
      if (rows.length > LIMITS.items + 1) throw new Error('CSV exceeds the item limit.');
    }
    row.push(cell); if (row.some(x => x.trim())) rows.push(row);
    if (rows.length < 2) return [];
    const head = rows[0].map(h => h.trim().toLowerCase());
    const idx = names => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
    const col = { name: idx(['name', 'item']), room: idx(['room']), category: idx(['category']), brand: idx(['brand']), model: idx(['model']), serial: idx(['serial']), barcode: idx(['barcode']), quantity: idx(['quantity', 'qty']), condition: idx(['condition']), status: idx(['status']), location: idx(['location']), purchaseDate: idx(['purchase date', 'purchasedate']), purchasePrice: idx(['purchase price', 'price']), store: idx(['store']), replacementValue: idx(['replacement value', 'value']), warrantyProvider: idx(['warranty provider']), warrantyMonths: idx(['warranty months', 'warrantymonths']), warrantyEnd: idx(['warranty end', 'warranty']), tags: idx(['tags']), notes: idx(['notes']) };
    if (col.name < 0) throw new Error('CSV needs a Name column.');
    const budget = { chars: 0 };
    return rows.slice(1).map(r => {
      // Undo csvCell's formula guard so export->import round trips do not
      // accumulate a leading apostrophe on every cycle.
      const g = k => { const v = col[k] >= 0 ? r[col[k]] : ''; return typeof v === 'string' ? v.replace(/^'(?='*[=+\-@\t\r])/, '') : v; };
      return sanitizeItem({ name: g('name'), room: g('room'), category: g('category'), brand: g('brand'), model: g('model'), serial: g('serial'), barcode: g('barcode'), quantity: g('quantity'), condition: g('condition'), status: g('status'), location: g('location'), purchaseDate: parseCSVDate(g('purchaseDate')), purchasePrice: g('purchasePrice'), store: g('store'), replacementValue: g('replacementValue'), warrantyProvider: g('warrantyProvider'), warrantyMonths: g('warrantyMonths'), warrantyEnd: parseCSVDate(g('warrantyEnd')), tags: decodeTags(g('tags')), notes: g('notes') }, budget);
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
  return { VERSION, LIMITS, addDays, advanceRepeat, summarizeState, itemNeedsAttention, needsAttention, parseCSVDate, STATUSES, CONDITIONS, REPEATS, FEATURES, licenseKeyCheckChar, validateLicenseKey, sanitizePro, isEntitled, uid, str, num, validDate, todayISO, daysUntil, addMonths, nextRepeat, sanitizeState, sanitizeItem, sanitizeAttachment, emptyState, validateImport, mergeStates, mergePreview, restoreQuotaPreview, warrantyState, itemValue, serviceSpend, computeStats, dueList, filterItems, toCSV, parseCSV, formatMoney, sampleState, hasDangerousKey };
});
