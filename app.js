/* HomeForge app — A.R.J. Installable Android/Windows app; shared web code is the implementation foundation. */
(function () {
  'use strict';
  const C = window.HomeForgeCore;
  const KEY = 'homeforge.v1';
  const $ = (s, r) => (r || document).querySelector(s);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const AUTO_KEY = 'homeforge.v1.autobackup';
  let loadWarning = '';
  let corruptRaw = null;      // unreadable bytes kept for download/recovery
  let corruptPreserved = false;
  let unsaved = false;
  let lastKnownRaw = null;    // last storage text this tab read or wrote
  let pendingExternal = null; // newer state from another tab, applied when idle
  let state = load();
  let view = 'dashboard';
  let filters = { query: '', room: '', category: '', status: '', warranty: '', sort: 'updated', dir: 'desc' };
  let modalStack = [];
  let deferredInstall = null;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };

  function parseStored(raw) {
    const parsed = JSON.parse(raw);
    const v = C.validateImport(parsed && parsed.data ? parsed : { app: 'HomeForge', data: parsed });
    if (!v.ok) throw new Error(v.error);
    return v.state;
  }
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* storage unavailable */ }
    lastKnownRaw = raw;
    if (!raw) return C.emptyState();
    try {
      return parseStored(raw);
    } catch (e) {
      // Never silently discard unreadable data: keep the original bytes
      // under a rescue key (without overwriting an earlier rescue copy),
      // keep them downloadable from Settings, and tell the user plainly
      // whether preservation actually succeeded.
      corruptRaw = raw;
      try {
        const existing = localStorage.getItem(KEY + '.corrupt');
        if (!existing) { localStorage.setItem(KEY + '.corrupt', raw); corruptPreserved = true; }
        else corruptPreserved = existing === raw;
      } catch (e2) { corruptPreserved = false; }
      loadWarning = corruptPreserved
        ? 'Your saved HomeForge data could not be read, so HomeForge started empty. The original data is preserved on this device — download it from Settings before adding new items, and do not clear app data.'
        : 'Your saved HomeForge data could not be read, so HomeForge started empty. The damaged data could NOT be preserved separately (storage may be full): download it now with the button below before adding anything, and do not clear app data.';
      return C.emptyState();
    }
  }
  function storedCorruptRaw() {
    try { return localStorage.getItem(KEY + '.corrupt') || corruptRaw; }
    catch (e) { return corruptRaw; }
  }
  function downloadCorrupt() {
    const raw = storedCorruptRaw();
    if (!raw) { toast('No preserved damaged data is stored.', true); return; }
    download('homeforge-damaged-data-' + C.todayISO() + '.txt', raw, 'text/plain');
  }
  // Returns true only when the data really reached storage. Callers that
  // report success must check this instead of claiming a save that failed.
  function save() {
    // Multi-tab guard: if another tab wrote newer data since this tab
    // last read storage, refuse to overwrite it with this tab's stale
    // copy. The newer state is applied once no dialog is open.
    try {
      const currentRaw = localStorage.getItem(KEY);
      if (currentRaw && lastKnownRaw !== null && currentRaw !== lastKnownRaw && !corruptRaw) {
        try { pendingExternal = parseStored(currentRaw); } catch (e) { pendingExternal = null; }
        lastKnownRaw = currentRaw;
        toast('HomeForge was changed in another tab, so this change was not saved over it. Close any open dialogs to load the newer data, then make the change again.', true);
        if (!modalStack.length) applyPendingExternal();
        return false;
      }
    } catch (e) { /* storage unavailable; the write below reports it */ }
    state.updatedAt = new Date().toISOString();
    unsaved = true;
    try {
      const text = JSON.stringify(state);
      localStorage.setItem(KEY, text);
      lastKnownRaw = text;
      if (corruptPreserved) corruptRaw = null; // rescue copy stays; multi-tab guard re-arms
      unsaved = false;
      if (text.length > 4200000) toast('Storage is nearly full (' + Math.round(text.length / 1048576 * 10) / 10 + ' MB). Download a backup and remove large attachments soon.', true);
      updateStorageInfo();
      return true;
    } catch (e) {
      updateStorageInfo();
      toast('Could not save — storage is full. Your latest change is only in memory: download a backup now, then remove large attachments.', true, 'Download backup', downloadBackup);
      return false;
    }
  }
  function downloadBackup() {
    download('homeforge-backup-' + C.todayISO() + '.json',
      JSON.stringify({ app: 'HomeForge', version: C.VERSION, exportedAt: new Date().toISOString(), data: state }, null, 2));
  }
  // One automatic safety snapshot before destructive/replacing operations.
  function autoSnapshot(label) {
    try {
      localStorage.setItem(AUTO_KEY, JSON.stringify({ label, at: new Date().toISOString(), data: state }));
      return true;
    } catch (e) {
      // Remove any older snapshot so Undo can never restore the wrong
      // (earlier) state while claiming to undo this operation.
      try { localStorage.removeItem(AUTO_KEY); } catch (e2) { /* ignore */ }
      return false;
    }
  }
  function snapshotNote(ok) {
    return ok ? '' : ' Warning: the automatic safety backup could not be saved (storage full), so Undo is not available for this change. Download a backup file to stay safe.';
  }
  function applyPendingExternal() {
    if (!pendingExternal) return false;
    state = pendingExternal; pendingExternal = null; unsaved = false;
    render();
    toast('Loaded the newer HomeForge data from your other tab.');
    return true;
  }
  function readAutoSnapshot() {
    try {
      const raw = localStorage.getItem(AUTO_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const v = C.validateImport({ app: 'HomeForge', data: parsed.data });
      return v.ok ? { label: String(parsed.label || 'previous data'), at: String(parsed.at || ''), state: v.state } : null;
    } catch (e) { return null; }
  }
  function restoreAutoSnapshot() {
    const snap = readAutoSnapshot();
    if (!snap) { toast('No automatic safety backup is stored.', true); return; }
    const before = state;
    state = snap.state;
    if (!save()) { state = before; return; }
    try { localStorage.removeItem(AUTO_KEY); } catch (e) { /* ignore */ }
    go('dashboard');
    toast('Restored your data from before: ' + snap.label + '.');
  }
  function money(n) { return C.formatMoney(n, state.settings.currency); }
  function toast(msg, isErr, actionLabel, actionFn) {
    const t = el('div', 'toast' + (isErr ? ' err' : ''));
    t.appendChild(el('span', '', msg));
    if (actionLabel && actionFn) {
      const b = el('button', 'btn small toast-action', actionLabel); b.type = 'button';
      b.addEventListener('click', () => { t.remove(); actionFn(); });
      t.appendChild(b);
    }
    $('#toastRoot').appendChild(t);
    later(() => t.remove(), actionLabel ? 10000 : 4200);
  }
  function updateStorageInfo() {
    let bytes = 0;
    try { bytes = (localStorage.getItem(KEY) || '').length; } catch (e) { /* ignore */ }
    const n = $('#storageInfo');
    if (n) n.textContent = state.items.length + ' items · ' + (bytes / 1024).toFixed(0) + ' KB on this device' + (bytes > 4200000 ? ' · storage nearly full' : '');
  }

  const REPO_URL = 'https://github.com/ARJ-CODEX/HomeForge';
  const VIEWS = [
    ['dashboard', '⌂', 'Home'], ['inventory', '▦', 'Items'], ['rooms', '⌗', 'Rooms'],
    ['reminders', '◔', 'Reminders'], ['reports', '▤', 'Reports'], ['guide', '?', 'Guide'], ['settings', '⚙', 'Settings']
  ];
  const TITLES = { dashboard: ['Home', 'Your home at a glance'], inventory: ['Items', 'Everything you own, findable in seconds'], rooms: ['Rooms', 'Tap a room to see what is in it'], reminders: ['Reminders', 'Warranties, service and tasks due'], reports: ['Reports', 'Values, costs and a printable record'], guide: ['Guide', 'How to use HomeForge'], settings: ['Settings', 'Household, backup and data'] };

  function renderNav() {
    const nav = $('#nav'); nav.textContent = '';
    const due = C.dueList(state).filter(d => d.days <= 0).length;
    for (const [id, ico, label] of VIEWS) {
      const b = el('button', view === id ? 'active' : '');
      b.type = 'button'; b.setAttribute('aria-current', view === id ? 'page' : 'false');
      b.append(el('span', 'ico', ico), el('span', 'nav-label', label));
      if (id === 'reminders' && due) b.appendChild(el('span', 'badge', String(due)));
      b.addEventListener('click', () => go(id));
      nav.appendChild(b);
    }
  }
  function go(next, push) {
    view = next;
    if (push !== false) { try { history.pushState({ view: next }, '', '#' + next); } catch (e) { /* file:// */ } }
    render();
  }
  function render() {
    document.body.classList.toggle('reduced-motion', !!state.settings.reducedMotion);
    renderNav(); updateStorageInfo();
    const [title, sub] = TITLES[view];
    $('#viewTitle').textContent = title;
    $('#viewSub').textContent = view === 'dashboard' && state.settings.household !== 'My Home' ? state.settings.household + ' · ' + sub : sub;
    // No dead controls: Back only appears away from Home, and search only once there is something to search.
    $('#backBtn').hidden = view === 'dashboard';
    $('.global-search').hidden = !state.items.length || view === 'inventory'; // Items has its own search field
    const main = $('#main'); main.textContent = '';
    if (storedCorruptRaw()) {
      const banner = el('section', 'card danger-card alert-banner');
      banner.append(el('h2', '', 'Damaged data preserved'),
        el('p', '', 'HomeForge could not read some saved data and preserved the original bytes on this device. Download them for recovery, then delete the preserved copy in Settings when you no longer need it.'));
      const dl = el('button', 'btn primary', 'Download preserved damaged data'); dl.type = 'button';
      dl.addEventListener('click', downloadCorrupt);
      banner.appendChild(dl);
      main.appendChild(banner);
    }
    ({ dashboard: viewDashboard, inventory: viewInventory, rooms: viewRooms, reminders: viewReminders, reports: viewReports, guide: viewGuide, settings: viewSettings }[view] || viewDashboard)(main);
  }
  function chip(text, cls) { return el('span', 'chip' + (cls ? ' ' + cls : ''), text); }
  function warrantyChip(item) {
    const w = C.warrantyState(item, state.settings.warnDays);
    return chip(w.label, w.key === 'expired' ? 'red' : w.key === 'expiring' ? 'warn' : w.key === 'active' ? 'ok' : '');
  }
  function emptyState(main, icon, title, text, actionLabel, action, secondaryLabel, secondaryAction) {
    const box = el('div', 'card empty');
    box.append(el('span', 'big', icon), el('h2', '', title), el('p', '', text));
    if (actionLabel) {
      const row = el('div', 'empty-actions');
      const b = el('button', 'btn primary', actionLabel); b.type = 'button'; b.addEventListener('click', action); row.appendChild(b);
      if (secondaryLabel) { const b2 = el('button', 'btn', secondaryLabel); b2.type = 'button'; b2.addEventListener('click', secondaryAction); row.appendChild(b2); }
      box.appendChild(row);
    }
    main.appendChild(box);
    return box;
  }
  function loadSample() {
    const hadData = state.items.length > 0;
    const snapshotOk = hadData ? autoSnapshot('loading the sample home') : true;
    const before = state;
    state = C.sampleState();
    if (!save()) { state = before; render(); return; }
    render();
    toast('Sample home loaded. Remove it any time in Settings → Delete all data.' + snapshotNote(snapshotOk), !snapshotOk,
      hadData && snapshotOk ? 'Undo' : '', hadData && snapshotOk ? restoreAutoSnapshot : null);
  }
  function bars(title, map, red) {
    const card = el('section', 'card'); card.appendChild(el('h3', '', title));
    const entries = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (!entries.length) card.appendChild(el('p', 'muted', 'No data yet.'));
    const max = Math.max(1, ...entries.map(e => e[1]));
    for (const [k, v] of entries) {
      const row = el('div', 'bar-row');
      const bar = el('div', 'bar' + (red ? ' red' : '')); const fill = el('i'); fill.style.width = Math.round(v / max * 100) + '%'; bar.appendChild(fill);
      row.append(el('span', '', k), bar, el('span', '', money(v)));
      card.appendChild(row);
    }
    return card;
  }
  function dueRow(d) {
    const tr = document.createElement('tr');
    const when = el('td', d.days < 0 ? 'due-over' : d.days <= 7 ? 'due-soon' : '', d.days < 0 ? Math.abs(d.days) + 'd overdue' : d.days === 0 ? 'Today' : 'in ' + d.days + 'd');
    const title = el('td', '', d.title);
    const kind = el('td'); kind.appendChild(chip({ warranty: 'Warranty', service: 'Service', reminder: 'Reminder' }[d.kind] || d.kind, d.kind === 'warranty' ? 'red' : d.kind === 'service' ? 'warn' : 'gold'));
    const date = el('td', '', d.date);
    const act = el('td'); const wrap = el('div', 'row-actions');
    if (d.itemId) { const b = el('button', 'btn small ghost', 'View item'); b.type = 'button'; b.addEventListener('click', () => openItem(d.itemId)); wrap.appendChild(b); }
    if (d.kind === 'reminder') {
      const done = el('button', 'btn small', 'Done'); done.type = 'button';
      done.addEventListener('click', () => completeReminder(d.id));
      const snooze = el('button', 'btn small ghost', 'Snooze 7 days'); snooze.type = 'button';
      snooze.addEventListener('click', () => { const r = state.reminders.find(x => x.id === d.id); if (r) { const base = r.date > C.todayISO() ? r.date : C.todayISO(); r.date = C.addDays(base, 7); r.updatedAt = new Date().toISOString(); if (save()) { render(); toast('Reminder snoozed until ' + r.date + '.'); } } });
      wrap.append(done, snooze);
    }
    act.appendChild(wrap);
    tr.append(when, title, kind, date, act);
    return tr;
  }
  function completeReminder(id) {
    const r = state.reminders.find(x => x.id === id); if (!r) return;
    const prevDate = r.date, prevDone = r.done;
    const next = C.advanceRepeat(r.date, r.repeat);
    if (next) r.date = next; else r.done = true;
    r.updatedAt = new Date().toISOString();
    if (!save()) { r.date = prevDate; r.done = prevDone; return; }
    render();
    toast(next ? 'Done. Next occurrence: ' + next : 'Reminder completed.', false, 'Undo', () => {
      const x = state.reminders.find(y => y.id === id); if (!x) return;
      x.date = prevDate; x.done = prevDone; if (save()) render();
    });
  }
  function dueTable(list, limit) {
    const card = el('section', 'card');
    if (!list.length) { card.appendChild(el('p', 'muted', 'Nothing due. Warranties, service dates and reminders will appear here.')); return card; }
    const table = el('table'); const thead = el('thead'); const hr = document.createElement('tr');
    ['When', 'What', 'Type', 'Date', 'Action'].forEach(h => hr.appendChild(el('th', '', h)));
    thead.appendChild(hr); table.appendChild(thead);
    const tb = el('tbody');
    list.slice(0, limit || 50).forEach(d => tb.appendChild(dueRow(d)));
    table.appendChild(tb); card.appendChild(table);
    return card;
  }

  function viewDashboard(main) {
    const s = C.computeStats(state);
    if (!state.items.length) {
      const box = emptyState(main, '⌂', 'Welcome to HomeForge', 'Keep a record of what is in your home — with photos, receipts, warranties and service history — so insurance, repairs and replacements are never guesswork. No account, nothing leaves this device.', 'Add your first item', () => openEditor(), 'Explore a sample home', loadSample);
      const steps = el('ol', 'steps');
      ['Add an item — only a name is required; add details now or later.',
       'Open the item to attach a photo, receipt or manual.',
       'HomeForge then warns you before warranties expire or service is due.'].forEach(t => steps.appendChild(el('li', '', t)));
      box.insertBefore(steps, box.querySelector('.empty-actions'));
      const note = el('p', 'muted small', 'The sample home is just for exploring — remove it any time in Settings → Delete all data.');
      box.appendChild(note);
      const guideBtn = el('button', 'btn ghost small', 'Read the 1-minute guide'); guideBtn.type = 'button';
      guideBtn.addEventListener('click', () => go('guide'));
      box.appendChild(guideBtn);
      return;
    }
    const due = C.dueList(state);
    const grid = el('div', 'grid cols4');
    const stat = (num, lbl, red) => { const c = el('div', 'card stat' + (red ? ' red' : '')); c.append(el('div', 'num', num), el('div', 'lbl', lbl)); return c; };
    grid.append(stat(String(s.count), s.units + ' units in ' + s.roomsUsed + ' rooms'),
      stat(money(s.replacement), 'Replacement value'),
      stat(money(s.totalCost), 'Purchase + service cost'),
      stat(String(due.filter(d => d.days <= 0).length), 'Overdue / due today', due.some(d => d.days < 0)));
    main.appendChild(grid);
    const cols = el('div', 'grid cols2'); cols.style.marginTop = '16px';
    cols.append(bars('Value by room', s.byRoom), bars('Value by category', s.byCategory, true));
    main.appendChild(cols);
    const attention = C.needsAttention(state);
    const h = el('h2', '', 'Needs attention'); h.style.color = 'var(--gold-l)'; main.appendChild(h);
    const attBar = el('div', 'row-actions'); attBar.style.marginBottom = '10px';
    attBar.append(chip(due.filter(d => d.days < 0).length + ' overdue', due.some(d => d.days < 0) ? 'red' : ''),
      chip(due.filter(d => d.days >= 0).length + ' due within ' + state.settings.warnDays + ' days', 'warn'),
      chip(attention.length + ' item' + (attention.length === 1 ? '' : 's') + ' with warranty/service attention', 'gold'));
    if (attention.length) {
      const viewAtt = el('button', 'btn small', 'View items needing attention'); viewAtt.type = 'button';
      viewAtt.addEventListener('click', () => { filters.warranty = 'attention'; go('inventory'); });
      attBar.appendChild(viewAtt);
    }
    main.appendChild(attBar);
    main.appendChild(dueTable(due, 8));
    const recent = state.items.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
    const h2 = el('h2', '', 'Recently updated'); h2.style.color = 'var(--gold-l)'; main.appendChild(h2);
    main.appendChild(itemGrid(recent));
  }
  function itemCard(item) {
    const b = el('button', 'card item-card'); b.type = 'button';
    const photo = item.attachments.find(a => a.kind === 'photo' && a.dataUrl);
    if (photo) { const img = el('img', 'thumb'); img.src = photo.dataUrl; img.alt = 'Photo of ' + item.name; img.loading = 'lazy'; b.appendChild(img); }
    b.appendChild(el('h3', '', item.name));
    const subtitle = [item.brand, item.model].filter(Boolean).join(' ') || item.location;
    if (subtitle) b.appendChild(el('div', 'muted small', subtitle));
    const chips = el('div');
    chips.append(chip(item.room, 'gold'), chip(item.category));
    if (item.status !== 'In use') chips.appendChild(chip(item.status));
    if (C.warrantyState(item, state.settings.warnDays).key !== 'none') chips.appendChild(warrantyChip(item));
    if (item.quantity > 1) chips.appendChild(chip('× ' + item.quantity));
    if (item.attachments.length) chips.appendChild(chip(item.attachments.length + ' photo/document' + (item.attachments.length > 1 ? 's' : '')));
    b.appendChild(chips);
    const value = C.itemValue(item);
    b.appendChild(el('div', value ? '' : 'muted small', (value ? money(value) : 'No value recorded yet') + (item.serial ? ' · S/N ' + item.serial : '')));
    b.addEventListener('click', () => openItem(item.id));
    return b;
  }
  function itemGrid(list) {
    const g = el('div', 'item-grid');
    list.forEach(i => g.appendChild(itemCard(i)));
    return g;
  }
  function selectField(label, value, options, onChange) {
    const lab = el('label', '', label);
    const sel = document.createElement('select');
    for (const [v, t] of options) { const o = el('option', '', t); o.value = v; if (v === value) o.selected = true; sel.appendChild(o); }
    sel.addEventListener('change', () => onChange(sel.value));
    lab.appendChild(sel);
    return lab;
  }
  function viewInventory(main) {
    if (!state.items.length) {
      emptyState(main, '▦', 'No items yet', 'Add the things in your home — appliances, furniture, electronics, tools and valuables. Only a name is required to start; photos, receipts and warranty dates can be added later.', 'Add your first item', () => openEditor(), 'Explore a sample home', loadSample);
      return;
    }
    const activeFilters = () => [filters.room, filters.category, filters.status, filters.warranty].filter(Boolean).length + (filters.sort !== 'updated' || filters.dir !== 'desc' ? 1 : 0);
    const bar = el('div', 'toolbar');
    const searchLab = el('label', 'grow', 'Search your items');
    const search = document.createElement('input'); search.type = 'search'; search.value = filters.query;
    search.placeholder = 'Name, brand, serial, tag, note…'; search.setAttribute('aria-label', 'Search your items');
    let debounce = null;
    search.addEventListener('input', () => { clearTimeout(debounce); debounce = later(() => { filters.query = search.value; shown = 120; refreshList(); }, 160); });
    searchLab.appendChild(search); bar.appendChild(searchLab);
    const toggle = el('button', 'btn', ''); toggle.type = 'button';
    const panel = el('div', 'toolbar filters-panel');
    let panelOpen = activeFilters() > 0;
    const syncToggle = () => {
      const n = activeFilters();
      toggle.textContent = 'Filters & sort' + (n ? ' (' + n + ' on)' : '') + (panelOpen ? ' ▴' : ' ▾');
      toggle.setAttribute('aria-expanded', String(panelOpen));
      panel.hidden = !panelOpen;
    };
    toggle.addEventListener('click', () => { panelOpen = !panelOpen; syncToggle(); });
    bar.appendChild(toggle);
    main.appendChild(bar);
    panel.append(
      selectField('Room', filters.room, [['', 'All rooms']].concat(state.rooms.map(r => [r, r])), v => { filters.room = v; shown = 120; syncToggle(); refreshList(); }),
      selectField('Category', filters.category, [['', 'All categories']].concat(state.categories.map(r => [r, r])), v => { filters.category = v; shown = 120; syncToggle(); refreshList(); }),
      selectField('Status', filters.status, [['', 'All statuses']].concat(C.STATUSES.map(r => [r, r])), v => { filters.status = v; shown = 120; syncToggle(); refreshList(); }),
      selectField('Warranty', filters.warranty, [['', 'Any warranty'], ['active', 'Active'], ['expiring', 'Expiring soon'], ['expired', 'Expired'], ['none', 'No date'], ['attention', 'Needs attention (warranty/service)']], v => { filters.warranty = v; shown = 120; syncToggle(); refreshList(); }),
      selectField('Sort by', filters.sort, [['updated', 'Last updated'], ['name', 'Name'], ['value', 'Value'], ['purchase', 'Purchase date'], ['warranty', 'Warranty end'], ['room', 'Room']], v => { filters.sort = v; shown = 120; syncToggle(); refreshList(); }),
      selectField('Order', filters.dir, [['desc', 'Descending'], ['asc', 'Ascending']], v => { filters.dir = v; shown = 120; syncToggle(); refreshList(); })
    );
    const clear = el('button', 'btn ghost', 'Clear search & filters'); clear.type = 'button';
    clear.addEventListener('click', clearAll);
    panel.appendChild(clear);
    main.appendChild(panel);
    syncToggle();
    const summary = el('p', 'muted'); summary.id = 'invSummary'; summary.setAttribute('aria-live', 'polite'); main.appendChild(summary);
    const holder = el('div'); holder.id = 'invHolder'; main.appendChild(holder);
    function clearAll() { filters = { query: '', room: '', category: '', status: '', warranty: '', sort: 'updated', dir: 'desc' }; $('#globalSearch').value = ''; render(); }
    let shown = 120;
    function refreshList() {
      const list = C.filterItems(state, filters);
      const total = list.reduce((sum, i) => sum + C.itemValue(i), 0);
      summary.textContent = 'Showing ' + list.length + ' of ' + state.items.length + ' items' + (total ? ' · ' + money(total) + ' replacement value' : '') + '. Tap an item to view or edit it.';
      holder.textContent = '';
      if (!list.length) emptyState(holder, '▦', 'Nothing matches', 'No item matches this search and filter combination. Clear them to see everything again.', 'Clear search & filters', clearAll, 'Add an item', () => openEditor());
      else {
        // Cap the first paint so a very large inventory stays smooth;
        // the rest is one tap away instead of thousands of DOM cards.
        holder.appendChild(itemGrid(list.slice(0, shown)));
        if (list.length > shown) {
          const more = el('button', 'btn', 'Show more items (' + shown + ' of ' + list.length + ' shown)'); more.type = 'button';
          more.style.marginTop = '14px';
          more.addEventListener('click', () => { shown += 240; refreshList(); });
          holder.appendChild(more);
        }
      }
    }
    refreshList();
  }
  function viewRooms(main) {
    if (!state.items.length) {
      emptyState(main, '⌗', 'Your rooms are ready', 'HomeForge starts with ' + state.rooms.length + ' rooms (' + state.rooms.slice(0, 4).join(', ') + '…). Add an item and choose its room; each room tile will then show its items and value. You can rename rooms or add your own in Settings.', 'Add your first item', () => openEditor(), 'Rename or add rooms', () => go('settings'));
      return;
    }
    main.appendChild(el('p', 'muted', 'Tap a room to see only its items.'));
    const s = C.computeStats(state);
    const plan = el('div', 'room-plan');
    for (const room of state.rooms) {
      const items = state.items.filter(i => i.room === room && i.status !== 'Disposed');
      const tile = el('button', 'card room-tile'); tile.type = 'button';
      tile.setAttribute('aria-label', room + ': ' + (items.length ? items.length + ' items' : 'no items yet'));
      tile.append(el('h3', '', room), el('div', 'muted', items.length ? items.length + ' item' + (items.length > 1 ? 's' : '') : 'No items yet'));
      if (s.byRoom[room]) tile.appendChild(el('div', '', money(s.byRoom[room])));
      const cats = [...new Set(items.map(i => i.category))].slice(0, 4);
      const chips = el('div'); cats.forEach(c => chips.appendChild(chip(c))); tile.appendChild(chips);
      tile.addEventListener('click', () => { filters.room = room; go('inventory'); });
      plan.appendChild(tile);
    }
    main.appendChild(plan);
    const manage = el('button', 'btn ghost', 'Add, rename or remove rooms'); manage.type = 'button'; manage.style.marginTop = '16px';
    manage.addEventListener('click', () => go('settings'));
    main.appendChild(manage);
  }
  function viewReminders(main) {
    const due = C.dueList(state);
    main.appendChild(el('p', 'muted', 'Warranty expiries and service due dates appear here automatically from your items. You can also add your own reminders (for example, checking smoke alarms). HomeForge warns you ' + state.settings.warnDays + ' days ahead — change that in Settings.'));
    if (!due.length) {
      emptyState(main, '◔', 'Nothing due', state.items.length ? 'No warranty, service date or reminder is due in the warning window. Add a warranty or service date to an item, or create your own reminder.' : 'Once you add items with warranty or service dates, due dates will appear here automatically. You can also create your own reminder now.', 'Add a reminder', () => openReminderEditor(), state.items.length ? '' : 'Add your first item', () => openEditor());
    } else {
      const bar = el('div', 'toolbar');
      const add = el('button', 'btn primary', '+ Add reminder'); add.type = 'button';
      add.addEventListener('click', () => openReminderEditor());
      bar.appendChild(add);
      main.appendChild(bar);
      main.appendChild(dueTable(due, 200));
    }
    // Every reminder stays visible and manageable here, including ones due
    // far beyond the warning window (they are not 'due' yet, so they do not
    // belong in the table above or on Home).
    if (state.reminders.length) {
      const h = el('h2', '', 'All reminders'); h.style.color = 'var(--gold-l)'; main.appendChild(h);
      const card = el('div', 'card');
      state.reminders.slice().sort((a, b) => (a.done - b.done) || a.date.localeCompare(b.date)).forEach(r => {
        const row = el('div', 'row-actions reminder-row');
        const label = el('span', 'reminder-label', r.title + ' · ' + r.date +
          (r.repeat !== 'none' ? ' · repeats ' + r.repeat : '') + (r.done ? ' · completed' : ''));
        row.appendChild(label);
        const actions = el('div', 'row-actions');
        if (!r.done) {
          const doneBtn = el('button', 'btn small ghost', 'Done'); doneBtn.type = 'button';
          doneBtn.addEventListener('click', () => completeReminder(r.id));
          actions.appendChild(doneBtn);
        }
        const edit = el('button', 'btn small ghost', 'Edit'); edit.type = 'button';
        edit.addEventListener('click', () => openReminderEditor(r));
        const del = el('button', 'btn small ghost', 'Delete'); del.type = 'button';
        del.addEventListener('click', () => {
          const idx = state.reminders.findIndex(x => x.id === r.id);
          const removed = state.reminders[idx];
          state.reminders = state.reminders.filter(x => x.id !== r.id);
          if (!save()) { state.reminders.splice(idx, 0, removed); return; }
          render();
          toast('Reminder deleted.', false, 'Undo', () => { state.reminders.splice(Math.min(idx, state.reminders.length), 0, removed); if (save()) render(); });
        });
        actions.append(edit, del); row.appendChild(actions); card.appendChild(row);
      });
      main.appendChild(card);
    }
  }
  function viewReports(main) {
    if (!state.items.length) {
      emptyState(main, '▤', 'No report yet', 'Once you add items with purchase prices or replacement values, this page totals what your home contents are worth and can print a clean record for insurance. Add an item to get started, or explore the sample home first.', 'Add your first item', () => openEditor(), 'Explore a sample home', loadSample);
      return;
    }
    const s = C.computeStats(state);
    const grid = el('div', 'grid cols4');
    const stat = (num, lbl) => { const c = el('div', 'card stat'); c.append(el('div', 'num', num), el('div', 'lbl', lbl)); return c; };
    grid.append(stat(money(s.purchase), 'Total purchase price'), stat(money(s.replacement), 'Replacement value'),
      stat(money(s.service), 'Service & repair spend'), stat(String(s.documents), 'Photos & documents stored'));
    main.appendChild(grid);
    const cols = el('div', 'grid cols2'); cols.style.marginTop = '16px';
    cols.append(bars('Replacement value by room', s.byRoom), bars('Replacement value by category', s.byCategory, true));
    main.appendChild(cols);
    const years = {}; Object.entries(s.spendByYear).forEach(([y, v]) => { years[y] = v; });
    const yb = bars('Service spend by year', years); yb.style.marginTop = '16px'; main.appendChild(yb);
    const bar = el('div', 'toolbar'); bar.style.marginTop = '18px';
    const print = el('button', 'btn primary', 'Print / save PDF report'); print.type = 'button';
    print.addEventListener('click', printReport);
    const csv = el('button', 'btn', 'Download spreadsheet (CSV)'); csv.type = 'button';
    csv.addEventListener('click', () => download('homeforge-inventory.csv', C.toCSV(state), 'text/csv'));
    bar.append(print, csv); main.appendChild(bar);
    if (s.warranties.length) {
      const h = el('h2', '', 'Warranties needing attention'); h.style.color = 'var(--gold-l)'; main.appendChild(h);
      main.appendChild(dueTable(C.dueList(state).filter(d => d.kind === 'warranty'), 50));
    }
  }
  function viewGuide(main) {
    const card = el('article', 'card guide');
    card.appendChild(el('p', 'muted', 'HomeForge is an installable Android and Windows app by A.R.J. This guide is also available as GUIDE.md with the app files.'));
    for (const [title, body] of window.HomeForgeGuide) {
      card.append(el('h2', '', title), el('p', '', body));
    }
    const foot = el('p', 'muted');
    foot.append(document.createTextNode('HomeForge · FORGE · © A.R.J · '));
    const link = el('a', '', 'github.com/ARJ-CODEX/HomeForge'); link.href = REPO_URL; link.target = '_blank'; link.rel = 'noopener';
    foot.appendChild(link);
    card.appendChild(foot);
    main.appendChild(card);
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type: type || 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    later(() => URL.revokeObjectURL(url), 4000);
  }
  function printReport() {
    const s = C.computeStats(state);
    const root = $('#printRoot'); root.textContent = '';
    root.appendChild(el('h1', '', 'HomeForge inventory report — ' + state.settings.household));
    root.appendChild(el('p', '', 'Generated ' + new Date().toLocaleString('en-GB') + ' · ' + s.count + ' items · Replacement value ' + money(s.replacement) + ' · Purchase total ' + money(s.purchase) + ' · Service spend ' + money(s.service)));
    const table = el('table'); const hr = document.createElement('tr');
    ['Item', 'Room', 'Category', 'Brand / model', 'Serial', 'Purchased', 'Price', 'Replacement', 'Warranty end'].forEach(h => hr.appendChild(el('th', '', h)));
    table.appendChild(hr);
    for (const i of C.filterItems(state, { sort: 'room', dir: 'asc' }).filter(x => x.status !== 'Disposed')) {
      const tr = document.createElement('tr');
      [i.name + (i.quantity > 1 ? ' ×' + i.quantity : ''), i.room, i.category, [i.brand, i.model].filter(Boolean).join(' '), i.serial, i.purchaseDate, money(i.purchasePrice), money(C.itemValue(i)), i.warrantyEnd].forEach(v => tr.appendChild(el('td', '', v || '—')));
      table.appendChild(tr);
    }
    root.appendChild(table);
    root.appendChild(el('p', '', 'HomeForge · FORGE · © A.R.J'));
    window.print();
  }
  function filePicker(accept, onFile) {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.className = 'sr';
    document.body.appendChild(input);
    input.addEventListener('change', () => { if (input.files[0]) onFile(input.files[0]); input.remove(); });
    input.click();
  }
  function viewSettings(main) {
    const s = state.settings;
    const card = el('section', 'card'); card.appendChild(el('h2', '', 'Household'));
    const form = el('div', 'form-grid');
    const field = (label, value, type) => { const lab = el('label', '', label); const i = document.createElement('input'); i.type = type || 'text'; i.value = value; lab.appendChild(i); form.appendChild(lab); return i; };
    const household = field('Household name', s.household);
    const currency = field('Currency (3-letter code, e.g. USD, EUR, GBP)', s.currency);
    const warn = field('Warn me this many days before a warranty or service date is due', s.warnDays, 'number');
    const motionLab = el('label', '', 'Reduce motion');
    const motion = document.createElement('input'); motion.type = 'checkbox'; motion.checked = !!s.reducedMotion; motion.style.width = 'auto';
    motionLab.appendChild(motion); form.appendChild(motionLab);
    card.appendChild(form);
    const saveBtn = el('button', 'btn primary', 'Save settings'); saveBtn.type = 'button'; saveBtn.style.marginTop = '14px';
    saveBtn.addEventListener('click', () => {
      if (!/^[A-Za-z]{3}$/.test(currency.value.trim())) { toast('Currency must be a 3-letter code such as USD, EUR or GBP.', true); currency.focus(); return; }
      const warnDays = parseInt(warn.value, 10);
      if (!Number.isFinite(warnDays) || warnDays < 1 || warnDays > 365) { toast('Warning days must be between 1 and 365.', true); warn.focus(); return; }
      state.settings = C.sanitizeState({ ...state, settings: { ...state.settings, household: household.value, currency: currency.value, warnDays, reducedMotion: motion.checked } }).settings;
      if (save()) { render(); toast('Settings saved.'); }
    });
    card.appendChild(saveBtn); main.appendChild(card);

    const data = el('section', 'card'); data.style.marginTop = '16px';
    data.append(el('h2', '', 'Backup and transfer'),
      el('p', 'muted', 'Your data lives only on this device, so download a backup regularly and keep it somewhere safe. A backup file (JSON) includes everything — items, service history, reminders and attachments — and can be restored on a new phone or computer. A spreadsheet (CSV) is for viewing in Excel/Sheets and does not include attachments.'),
      el('p', 'muted', 'Restoring first shows a preview of the backup next to your current data — nothing changes until you choose Replace or Merge there. Before either is applied, HomeForge keeps one automatic safety backup of your current data on this device so you can undo.'));
    const bar = el('div', 'row-actions');
    const mk = (label, cls, fn) => { const b = el('button', 'btn ' + cls, label); b.type = 'button'; b.addEventListener('click', fn); bar.appendChild(b); return b; };
    mk('Download backup (JSON)', 'primary', downloadBackup);
    mk('Download spreadsheet (CSV)', '', () => download('homeforge-inventory-' + C.todayISO() + '.csv', C.toCSV(state), 'text/csv'));
    mk('Restore backup…', '', importJSON);
    mk('Add items from spreadsheet (CSV)…', '', importCSV);
    data.appendChild(bar);
    const snap = readAutoSnapshot();
    if (snap) {
      const sum = C.summarizeState(snap.state);
      data.appendChild(el('p', 'muted', 'Automatic safety backup available: your data from before ' + snap.label +
        (snap.at ? ' (' + snap.at.slice(0, 16).replace('T', ' ') + ')' : '') + ' — ' + sum.items + ' items, ' + sum.reminders + ' reminders.'));
      const snapBar = el('div', 'row-actions');
      const restoreSnap = el('button', 'btn', 'Undo — restore safety backup'); restoreSnap.type = 'button';
      restoreSnap.addEventListener('click', () => confirmDialog('Restore safety backup?',
        'This replaces your current ' + state.items.length + ' items with the ' + sum.items + ' items from before ' + snap.label + '.',
        restoreAutoSnapshot, ['Restore safety backup', 'Keep current data']));
      const dlSnap = el('button', 'btn ghost', 'Download safety backup'); dlSnap.type = 'button';
      dlSnap.addEventListener('click', () => download('homeforge-safety-backup-' + C.todayISO() + '.json',
        JSON.stringify({ app: 'HomeForge', version: C.VERSION, exportedAt: snap.at, data: snap.state }, null, 2)));
      snapBar.append(restoreSnap, dlSnap); data.appendChild(snapBar);
    }
    main.appendChild(data);

    if (storedCorruptRaw()) {
      const rescue = el('section', 'card danger-card'); rescue.style.marginTop = '16px';
      rescue.append(el('h2', '', 'Preserved damaged data'),
        el('p', 'muted', 'HomeForge could not read some saved data and preserved the original bytes on this device instead of discarding them. Download the file for recovery or inspection. Delete the preserved copy only when you are sure you no longer need it; deleting it cannot be undone.'));
      const rescueBar = el('div', 'row-actions');
      const dlRescue = el('button', 'btn primary', 'Download preserved damaged data'); dlRescue.type = 'button';
      dlRescue.addEventListener('click', downloadCorrupt);
      const delRescue = el('button', 'btn danger', 'Delete preserved copy'); delRescue.type = 'button';
      delRescue.addEventListener('click', () => confirmDialog('Delete preserved damaged data?',
        'This permanently deletes the preserved copy of the unreadable data on this device. Your current HomeForge data is not affected.',
        () => { try { localStorage.removeItem(KEY + '.corrupt'); } catch (e) { /* ignore */ } corruptRaw = null; render(); toast('Preserved damaged data deleted.'); },
        ['Delete preserved copy', 'Keep it']));
      rescueBar.append(dlRescue, delRescue);
      rescue.appendChild(rescueBar);
      main.appendChild(rescue);
    }
    const lists = el('div', 'grid cols2'); lists.style.marginTop = '16px';
    lists.append(listManager('Rooms', 'rooms'), listManager('Categories', 'categories'));
    main.appendChild(lists);

    main.appendChild(proSection());

    const about = el('section', 'card'); about.style.marginTop = '16px';
    about.append(el('h2', '', 'About'), el('p', '', 'HomeForge · FORGE · © A.R.J. Installable app for Android and Windows; works fully offline with no account. See the Guide for installation, data safety and troubleshooting.'));
    const repo = el('p', 'muted');
    repo.append(document.createTextNode('Project page: '));
    const repoLink = el('a', '', 'github.com/ARJ-CODEX/HomeForge'); repoLink.href = REPO_URL; repoLink.target = '_blank'; repoLink.rel = 'noopener';
    repo.appendChild(repoLink); about.appendChild(repo);
    if (deferredInstall) {
      const install = el('button', 'btn primary small', 'Install HomeForge on this device'); install.type = 'button';
      install.addEventListener('click', async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; render(); });
      about.appendChild(install);
    }
    const diag = el('button', 'btn ghost small', 'Check app health'); diag.type = 'button';
    diag.addEventListener('click', () => { const r = runSelfTest(); toast(r, r.startsWith('FAIL')); });
    about.appendChild(diag); main.appendChild(about);

    const danger = el('section', 'card danger-card'); danger.style.marginTop = '16px';
    danger.append(el('h2', '', 'Start over'),
      el('p', 'muted', 'Loading the sample home or deleting all data replaces everything currently in HomeForge on this device. Download a backup first if you need your records.'));
    const dangerBar = el('div', 'row-actions');
    const sampleBtn = el('button', 'btn ghost', 'Load sample home'); sampleBtn.type = 'button';
    sampleBtn.addEventListener('click', () => confirmDialog('Load sample home?', 'This replaces your current data with sample items. Download a backup first if you need your records.', loadSample, ['Load sample', 'Cancel']));
    const deleteBtn = el('button', 'btn danger', 'Delete all data'); deleteBtn.type = 'button';
    deleteBtn.addEventListener('click', () => confirmDialog('Delete all HomeForge data?', 'Every item, reminder and attachment on this device will be deleted. HomeForge keeps one automatic safety backup on this device so you can undo, but download a backup file first for real safety.', () => {
      const hadData = state.items.length > 0;
      const snapshotOk = hadData ? autoSnapshot('deleting all data') : true;
      const before = state;
      state = C.emptyState(); filters.query = ''; $('#globalSearch').value = '';
      if (!save()) { state = before; render(); return; }
      go('dashboard');
      toast('All data deleted.' + snapshotNote(snapshotOk), !snapshotOk, hadData && snapshotOk ? 'Undo' : '', hadData && snapshotOk ? restoreAutoSnapshot : null);
    }, ['Delete all data', 'Cancel']));
    dangerBar.append(sampleBtn, deleteBtn); danger.appendChild(dangerBar); main.appendChild(danger);
  }
  function proSection() {
    const pro = state.settings.pro || { status: 'none', keyHint: '' };
    const card = el('section', 'card'); card.style.marginTop = '16px';
    card.append(el('h2', '', 'HomeForge Pro & support'),
      el('p', '', 'Everything in HomeForge today is free and stays free: inventory, rooms, warranty and service reminders, photos and documents, reports, and full backup/restore. Nothing is locked.'),
      el('p', 'muted', 'Planned Pro extras (not available yet): cloud sync between devices, automatic scheduled backups, multiple homes, and advanced valuation reports. When A.R.J launches Pro, it will be activated with a license key; sponsor and crypto payment options will be published on the project page first.'));
    const status = el('p', '');
    status.append(el('strong', '', 'Current plan: '),
      document.createTextNode(pro.status === 'pending'
        ? 'Free — license key ' + pro.keyHint + ' saved, awaiting verification when Pro launches. No payment has been taken and nothing is unlocked yet.'
        : 'Free — all current features included.'));
    card.appendChild(status);
    const lab = el('label', '', 'License key (for when Pro launches)');
    const input = document.createElement('input');
    input.placeholder = 'HF-XXXX-XXXX-XXXX-XXXX'; input.autocomplete = 'off'; input.spellcheck = false;
    input.setAttribute('aria-label', 'License key');
    lab.appendChild(input);
    lab.appendChild(el('span', 'hint', 'Keys are not issued yet. Saving a key only checks its format and remembers its last 4 characters on this device — it does not pay for or unlock anything.'));
    card.appendChild(lab);
    const bar = el('div', 'row-actions'); bar.style.marginTop = '10px';
    const saveKey = el('button', 'btn primary', 'Save license key'); saveKey.type = 'button';
    saveKey.addEventListener('click', () => {
      const v = C.validateLicenseKey(input.value);
      if (!v.ok) { toast(v.error, true); input.focus(); return; }
      const prevPro = state.settings.pro;
      state.settings.pro = { status: 'pending', keyHint: v.hint, updatedAt: new Date().toISOString() };
      if (!save()) { state.settings.pro = prevPro; return; }
      render();
      toast('License key format is valid and saved as pending verification. Pro is not launched yet, so nothing has been charged or unlocked.');
    });
    bar.appendChild(saveKey);
    if (pro.status === 'pending') {
      const remove = el('button', 'btn ghost', 'Remove saved key'); remove.type = 'button';
      remove.addEventListener('click', () => { const prevPro = state.settings.pro; state.settings.pro = { status: 'none', keyHint: '', updatedAt: '' }; if (!save()) { state.settings.pro = prevPro; return; } render(); toast('Saved license key removed.'); });
      bar.appendChild(remove);
    }
    card.appendChild(bar);
    const support = el('p', 'muted', 'Support HomeForge: sponsor links and a crypto payment option are coming soon. They will only ever be published by A.R.J on the project page (github.com/ARJ-CODEX/HomeForge) — never send payment to an address from anywhere else.');
    card.appendChild(support);
    const supportBar = el('div', 'row-actions');
    for (const label of ['Sponsor HomeForge — coming soon', 'Pay with crypto — coming soon']) {
      const b = el('button', 'btn ghost', label); b.type = 'button'; b.disabled = true;
      b.setAttribute('aria-disabled', 'true');
      supportBar.appendChild(b);
    }
    card.appendChild(supportBar);
    return card;
  }
  function listManager(title, key) {
    const card = el('section', 'card'); card.appendChild(el('h3', '', title));
    const singular = key === 'rooms' ? 'room' : 'category';
    for (const name of state[key]) {
      const count = state.items.filter(i => i[singular] === name).length;
      const row = el('div', 'row-actions'); row.style.justifyContent = 'space-between'; row.style.padding = '5px 0';
      row.appendChild(el('span', '', name + ' (' + count + ')'));
      const actions = el('div', 'row-actions');
      const rename = el('button', 'btn small ghost', 'Rename'); rename.type = 'button';
      rename.addEventListener('click', () => promptDialog('Rename ' + singular, name, next => {
        next = C.str(next, 80); if (!next) return;
        if (state[key].some(x => x.toLowerCase() === next.toLowerCase() && x !== name)) { toast('That name already exists.', true); return; }
        state[key] = state[key].map(x => x === name ? next : x);
        state.items.forEach(i => { if (i[singular] === name) i[singular] = next; });
        if (!save()) {
          state[key] = state[key].map(x => x === next ? name : x);
          state.items.forEach(i => { if (i[singular] === next) i[singular] = name; });
          return;
        }
        render(); toast('Renamed to ' + next + '.');
      }));
      const del = el('button', 'btn small ghost', 'Remove'); del.type = 'button';
      del.addEventListener('click', () => {
        if (count) { toast('Move the ' + count + ' item(s) first — a ' + singular + ' in use cannot be removed.', true); return; }
        if (state[key].length <= 1) { toast('Keep at least one ' + singular + '.', true); return; }
        const idx = state[key].indexOf(name);
        state[key] = state[key].filter(x => x !== name);
        if (!save()) { state[key].splice(idx, 0, name); return; }
        render();
        toast(title.slice(0, -1) + ' removed.', false, 'Undo', () => { state[key].splice(Math.min(idx, state[key].length), 0, name); if (save()) render(); });
      });
      actions.append(rename, del); row.appendChild(actions); card.appendChild(row);
    }
    const addRow = el('div', 'row-actions'); addRow.style.marginTop = '10px';
    const input = document.createElement('input'); input.placeholder = 'New ' + singular; input.setAttribute('aria-label', 'New ' + singular);
    const add = el('button', 'btn small primary', 'Add'); add.type = 'button';
    add.addEventListener('click', () => {
      const name = C.str(input.value, 80); if (!name) return;
      if (state[key].some(x => x.toLowerCase() === name.toLowerCase())) { toast('That name already exists.', true); return; }
      state[key].push(name);
      if (!save()) { state[key] = state[key].filter(x => x !== name); return; }
      render();
    });
    addRow.append(input, add); card.appendChild(addRow);
    return card;
  }
  function summaryLine(sum) {
    return sum.items + ' items · ' + sum.reminders + ' reminders · ' + sum.serviceRecords + ' service records · ' +
      sum.attachments + ' attachments' + (sum.metadataOnlyAttachments ? ' (' + sum.metadataOnlyAttachments + ' without file content)' : '') +
      ' · ' + sum.rooms + ' rooms';
  }
  function applyImported(nextState, label, successMsg) {
    const snapshotOk = state.items.length ? autoSnapshot(label) : true;
    const before = state;
    state = nextState;
    if (!save()) { state = before; render(); return false; }
    go('dashboard');
    toast(successMsg + (snapshotOk && before.items.length ? ' Your previous data is kept as an automatic safety backup in Settings.' : '') + snapshotNote(snapshotOk),
      !snapshotOk, before.items.length && snapshotOk ? 'Undo' : '', before.items.length && snapshotOk ? restoreAutoSnapshot : null);
    return true;
  }
  function importJSON() {
    filePicker('.json,application/json', file => {
      if (file.size > 20000000) { toast('Backup file is too large.', true); return; }
      file.text().then(text => {
        let parsed; try { parsed = JSON.parse(text); } catch (e) { toast('That file is not valid JSON.', true); return; }
        const v = C.validateImport(parsed);
        if (!v.ok) { toast(v.error, true); return; }
        const current = C.summarizeState(state);
        const overlap = v.state.items.filter(i => state.items.some(x => x.id === i.id)).length;
        openModal('Restore backup — preview', (body, entry) => {
          body.appendChild(el('p', '', 'Nothing has changed yet. Check the backup, then choose how to restore it.'));
          const dl = el('dl', 'kv');
          const rows = [['Backup file', file.name],
            ['Made', v.exportedAt ? v.exportedAt.slice(0, 16).replace('T', ' ') : 'Unknown'],
            ['Household in backup', v.summary.household],
            ['Backup contains', summaryLine(v.summary)],
            ['Your current data', summaryLine(current)],
            ['Same items in both', overlap + ' (Merge keeps the newer version of each)']];
          if (v.dropped || v.droppedReminders) rows.push(['Invalid records skipped', v.dropped + ' items, ' + v.droppedReminders + ' reminders']);
          if (v.summary.metadataOnlyAttachments) rows.push(['Attachments without content', v.summary.metadataOnlyAttachments + ' attachment records have no file content stored (storage limit when the backup was made) and will restore as name-only records.']);
          for (const [k, val] of rows) dl.append(el('dt', '', k), el('dd', '', val));
          body.appendChild(dl);
          body.appendChild(el('p', 'muted', 'Replace swaps your current data for the backup, including its household name and settings. Merge adds the backup to your current data and keeps your current settings. Either way, your current data is first kept as an automatic safety backup on this device so you can undo.'));
          const foot = el('div', 'modal-foot');
          const cancel = el('button', 'btn ghost', 'Cancel'); cancel.type = 'button';
          cancel.addEventListener('click', () => entry.close());
          const dlBtn = el('button', 'btn', 'Download current backup first'); dlBtn.type = 'button';
          dlBtn.addEventListener('click', downloadBackup);
          const mergeBtn = el('button', 'btn', 'Merge into current data'); mergeBtn.type = 'button';
          mergeBtn.addEventListener('click', () => { entry.close(); const merged = C.mergeStates(state, v.state); applyImported(merged, 'merging a backup', 'Merged the backup: ' + merged.items.length + ' items in total (was ' + state.items.length + '; backup had ' + v.state.items.length + ').'); });
          const replaceBtn = el('button', 'btn danger', 'Replace current data'); replaceBtn.type = 'button';
          replaceBtn.addEventListener('click', () => { entry.close(); applyImported(v.state, 'restoring a backup (replace)', 'Restored ' + v.state.items.length + ' items from the backup.'); });
          foot.append(cancel, dlBtn, mergeBtn, replaceBtn); body.appendChild(foot);
        }, { wide: true });
      }).catch(() => toast('Could not read that file.', true));
    });
  }
  function importCSV() {
    filePicker('.csv,text/csv', file => {
      if (file.size > 5000000) { toast('CSV file is too large.', true); return; }
      file.text().then(text => {
        let items; try { items = C.parseCSV(text); } catch (e) { toast(e.message, true); return; }
        if (!items.length) { toast('No valid items found in that CSV.', true); return; }
        openModal('Add items from spreadsheet — preview', (body, entry) => {
          body.appendChild(el('p', '', items.length + ' items will be added to your current ' + state.items.length + ' items. Spreadsheets carry item details only — no photos, documents or service history. Dates are read as YYYY-MM-DD, MM/DD/YYYY (or DD/MM/YYYY when the first number is over 12), DD.MM.YYYY or YYYY/MM/DD.'));
          const list = el('ul', 'preview-list');
          items.slice(0, 12).forEach(i => list.appendChild(el('li', '', i.name + ' — ' + i.room + ' · ' + i.category)));
          if (items.length > 12) list.appendChild(el('li', '', '…and ' + (items.length - 12) + ' more'));
          body.appendChild(list);
          const foot = el('div', 'modal-foot');
          const cancel = el('button', 'btn ghost', 'Cancel'); cancel.type = 'button';
          cancel.addEventListener('click', () => entry.close());
          const add = el('button', 'btn primary', 'Add ' + items.length + ' items'); add.type = 'button';
          add.addEventListener('click', () => {
            entry.close();
            const mergedCsv = C.mergeStates(state, { ...C.emptyState(), items });
            if (applyImported(mergedCsv, 'adding items from a spreadsheet', 'Imported from CSV: ' + mergedCsv.items.length + ' items in total (was ' + state.items.length + ').')) go('inventory');
          });
          foot.append(cancel, add); body.appendChild(foot);
        }, { wide: true });
      }).catch(() => toast('Could not read that file.', true));
    });
  }

  /* ---------- Modals ---------- */
  function openModal(title, build, opts) {
    opts = opts || {};
    const back = el('div', 'modal-back');
    const modal = el('div', 'modal' + (opts.wide ? ' wide' : ''));
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', title);
    const head = el('div', 'modal-head');
    const backBtn = el('button', 'icon-btn', '‹'); backBtn.type = 'button'; backBtn.setAttribute('aria-label', 'Back');
    const closeBtn = el('button', 'icon-btn', '×'); closeBtn.type = 'button'; closeBtn.setAttribute('aria-label', 'Close');
    head.append(backBtn, el('h2', '', title), closeBtn);
    const body = el('div');
    modal.append(head, body); back.appendChild(modal);
    const previouslyFocused = document.activeElement;
    const entry = { back, dirty: () => false, close: null };
    const requestClose = () => {
      if (entry.dirty()) confirmDialog('Discard unsaved changes?', 'You have unsaved changes in this form. Discard them?', () => doClose(), ['Discard changes', 'Keep editing']);
      else doClose();
    };
    const doClose = () => {
      back.remove();
      modalStack = modalStack.filter(m => m !== entry);
      if (!modalStack.length && pendingExternal) setTimeout(applyPendingExternal, 0);
      if (previouslyFocused && previouslyFocused.focus && document.contains(previouslyFocused)) previouslyFocused.focus();
      if (opts.onClose) opts.onClose();
    };
    back.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const focusables = [...modal.querySelectorAll('button:not([disabled]), input, select, textarea, a[href], summary')]
        .filter(n => n.offsetParent !== null || n === document.activeElement);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    entry.close = doClose; entry.requestClose = requestClose;
    backBtn.addEventListener('click', requestClose);
    closeBtn.addEventListener('click', requestClose);
    back.addEventListener('mousedown', e => { if (e.target === back) requestClose(); });
    $('#modalRoot').appendChild(back);
    modalStack.push(entry);
    build(body, entry);
    const first = modal.querySelector('input,select,textarea,button.btn');
    if (first) later(() => first.focus(), 60);
    return entry;
  }
  function confirmDialog(title, text, onYes, labels) {
    openModal(title, (body, entry) => {
      body.appendChild(el('p', '', text));
      const foot = el('div', 'modal-foot');
      const no = el('button', 'btn', (labels && labels[1]) || 'Cancel'); no.type = 'button';
      no.addEventListener('click', () => entry.close());
      const yes = el('button', 'btn danger', (labels && labels[0]) || 'Yes, continue'); yes.type = 'button';
      yes.addEventListener('click', () => { entry.close(); onYes(); });
      foot.append(no, yes); body.appendChild(foot);
    });
  }
  function promptDialog(title, value, onSave) {
    openModal(title, (body, entry) => {
      const lab = el('label', '', 'Name');
      const input = document.createElement('input'); input.value = value; lab.appendChild(input);
      body.appendChild(lab);
      const foot = el('div', 'modal-foot');
      const cancel = el('button', 'btn ghost', 'Cancel'); cancel.type = 'button';
      cancel.addEventListener('click', () => entry.close());
      const ok = el('button', 'btn primary', 'Save'); ok.type = 'button';
      ok.addEventListener('click', () => { entry.close(); onSave(input.value); });
      foot.append(cancel, ok); body.appendChild(foot);
    });
  }

  function field(label, value, type, attrs) {
    const lab = el('label', '', label);
    const i = document.createElement(type === 'textarea' ? 'textarea' : 'input');
    if (type && type !== 'textarea') i.type = type;
    i.value = value == null ? '' : value;
    if (attrs) Object.entries(attrs).forEach(([k, v]) => { if (k !== 'hint') i.setAttribute(k, v); });
    lab.appendChild(i);
    if (attrs && attrs.hint) lab.appendChild(el('span', 'hint', attrs.hint));
    return { lab, input: i };
  }
  function selectInput(label, value, options) {
    const lab = el('label', '', label);
    const sel = document.createElement('select');
    for (const o of options) { const v = Array.isArray(o) ? o[0] : o; const opt = el('option', '', Array.isArray(o) ? o[1] : o); opt.value = v; if (v === value) opt.selected = true; sel.appendChild(opt); }
    lab.appendChild(sel);
    return { lab, input: sel };
  }

  function openEditor(existing) {
    const item = existing ? JSON.parse(JSON.stringify(existing)) : { id: C.uid('item'), name: '', room: state.rooms[0], category: state.categories[0], brand: '', model: '', serial: '', barcode: '', quantity: 1, condition: 'Good', status: 'In use', location: '', purchaseDate: '', purchasePrice: 0, store: '', replacementValue: 0, warrantyProvider: '', warrantyMonths: 0, warrantyEnd: '', notes: '', tags: [], service: [], attachments: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    let snapshot = '';
    openModal(existing ? 'Edit item' : 'Add item', (body, entry) => {
      const f = {};
      body.appendChild(el('p', 'muted', existing ? 'Change anything below, then save. Only the name is required.' : 'Only a name is required. Add what you know now — you can edit everything later, and attach photos or receipts after saving.'));
      const section = (legend, fields) => {
        const fs = el('fieldset'); fs.appendChild(el('legend', '', legend));
        const grid = el('div', 'form-grid');
        fields.forEach(x => grid.appendChild(x.lab));
        fs.appendChild(grid); body.appendChild(fs);
      };
      f.name = field('Item name (required)', item.name, 'text', { required: '', maxlength: '200', placeholder: 'e.g. Refrigerator' });
      f.room = selectInput('Room', item.room, state.rooms.includes(item.room) ? state.rooms : state.rooms.concat(item.room));
      f.category = selectInput('Category', item.category, state.categories.includes(item.category) ? state.categories : state.categories.concat(item.category));
      f.brand = field('Brand', item.brand); f.model = field('Model', item.model);
      f.serial = field('Serial number', item.serial, 'text', { hint: 'On the label or receipt — very useful for warranty claims.' }); f.barcode = field('Barcode', item.barcode);
      f.quantity = field('Quantity', item.quantity, 'number', { min: '1', max: '100000' });
      f.condition = selectInput('Condition', item.condition, C.CONDITIONS);
      f.status = selectInput('Status', item.status, C.STATUSES);
      f.location = field('Exact location', item.location, 'text', { placeholder: 'e.g. Shelf B, left cupboard' });
      f.tags = field('Tags (comma separated)', item.tags.join(', '));
      section('The basics', [f.name, f.room, f.category, f.brand, f.model, f.serial, f.quantity]);
      f.purchaseDate = field('Purchase date', item.purchaseDate, 'date');
      f.purchasePrice = field('Purchase price', item.purchasePrice || '', 'number', { min: '0', step: '0.01' });
      f.store = field('Store / seller', item.store);
      f.replacementValue = field('Replacement value', item.replacementValue || '', 'number', { min: '0', step: '0.01' });
      f.warrantyProvider = field('Warranty provider', item.warrantyProvider);
      f.warrantyMonths = field('Warranty length (months)', item.warrantyMonths || '', 'number', { min: '0', max: '600', hint: 'With a purchase date, HomeForge works out the end date for you.' });
      f.warrantyEnd = field('Warranty end date (only if you know it)', item.warrantyEnd, 'date');
      section('Purchase & warranty (optional)', [f.purchaseDate, f.purchasePrice, f.replacementValue, f.warrantyMonths, f.warrantyEnd]);
      // Less-common fields stay one tap away instead of overwhelming a first item;
      // the section opens itself when editing an item that already uses them.
      const more = el('details', 'optional');
      const advancedFilled = !!(item.barcode || item.location || item.store || item.warrantyProvider || item.notes || item.tags.length || item.condition !== 'Good' || item.status !== 'In use');
      if (advancedFilled) more.open = true;
      more.appendChild(el('summary', '', 'More details (optional) — condition, status, exact location, barcode, store, tags, notes'));
      const moreGrid = el('div', 'form-grid');
      f.notes = field('Notes', item.notes, 'textarea');
      f.notes.lab.classList.add('full');
      [f.condition, f.status, f.location, f.barcode, f.store, f.warrantyProvider, f.tags, f.notes].forEach(x => moreGrid.appendChild(x.lab));
      more.appendChild(moreGrid);
      body.appendChild(more);
      const collect = () => ({
        ...item, name: f.name.input.value, room: f.room.input.value, category: f.category.input.value,
        brand: f.brand.input.value, model: f.model.input.value, serial: f.serial.input.value, barcode: f.barcode.input.value,
        quantity: f.quantity.input.value, condition: f.condition.input.value, status: f.status.input.value,
        location: f.location.input.value, tags: f.tags.input.value,
        purchaseDate: f.purchaseDate.input.value, purchasePrice: f.purchasePrice.input.value, store: f.store.input.value,
        replacementValue: f.replacementValue.input.value, warrantyProvider: f.warrantyProvider.input.value,
        warrantyMonths: f.warrantyMonths.input.value, warrantyEnd: f.warrantyEnd.input.value, notes: f.notes.input.value
      });
      snapshot = JSON.stringify(collect());
      entry.dirty = () => JSON.stringify(collect()) !== snapshot;
      const foot = el('div', 'modal-foot');
      const cancel = el('button', 'btn ghost', 'Cancel'); cancel.type = 'button';
      cancel.addEventListener('click', () => entry.requestClose());
      const doSave = (addAnother, skipDuplicateCheck) => {
        if (!C.str(f.name.input.value, 200)) { toast('Give the item a name first.', true); f.name.input.focus(); return; }
        if (f.purchaseDate.input.value && f.warrantyEnd.input.value && f.warrantyEnd.input.value < f.purchaseDate.input.value) {
          toast('The warranty end date is before the purchase date — check both dates.', true); f.warrantyEnd.input.focus(); return;
        }
        if (!existing && !skipDuplicateCheck) {
          const serial = C.str(f.serial.input.value, 120).toLowerCase();
          const dup = state.items.find(i => (serial && i.serial.toLowerCase() === serial) ||
            (i.name.toLowerCase() === C.str(f.name.input.value, 200).toLowerCase() && i.room === f.room.input.value));
          if (dup) {
            confirmDialog('Possible duplicate', '“' + dup.name + '” already exists in ' + dup.room +
              (serial && dup.serial.toLowerCase() === serial ? ' with the same serial number' : '') +
              '. Add this as a separate item anyway?',
              () => doSave(addAnother, true), ['Add anyway', 'Keep editing']);
            return;
          }
        }
        const cleaned = C.sanitizeItem({ ...collect(), updatedAt: new Date().toISOString() }, { chars: 0 });
        const before = state;
        if (existing) state = { ...state, items: state.items.map(i => i.id === existing.id ? cleaned : i) };
        else state = { ...state, items: [cleaned].concat(state.items) };
        state = C.sanitizeState(state);
        if (!save()) { state = before; return; } // keep the form open; nothing was stored
        entry.close(); render();
        toast(existing ? 'Item saved.' : 'Item added to ' + cleaned.room + '.');
        if (addAnother) openEditor();
        else if (!existing) openItem(cleaned.id);
      };
      const saveBtn = el('button', 'btn primary', existing ? 'Save changes' : 'Add item'); saveBtn.type = 'button';
      saveBtn.addEventListener('click', () => doSave(false));
      foot.append(cancel, saveBtn);
      if (!existing) {
        const another = el('button', 'btn', 'Add & add another'); another.type = 'button';
        another.addEventListener('click', () => doSave(true));
        foot.appendChild(another);
      }
      body.appendChild(foot);
      // Quick add: name + Enter is enough for a first record.
      f.name.input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSave(false); } });
    }, { wide: true });
  }

  function openItem(id) {
    const item = state.items.find(i => i.id === id);
    if (!item) { toast('That item no longer exists.', true); return; }
    openModal(item.name, (body, entry) => {
      const refresh = () => { entry.close(); openItem(id); };
      const chips = el('div');
      chips.append(chip(item.room, 'gold'), chip(item.category), chip(item.status), chip(item.condition), warrantyChip(item));
      item.tags.forEach(t => chips.appendChild(chip(t)));
      body.appendChild(chips);
      const dl = el('dl', 'kv'); dl.style.marginTop = '14px';
      const rows = [['Brand / model', [item.brand, item.model].filter(Boolean).join(' ')], ['Serial number', item.serial], ['Barcode', item.barcode],
        ['Quantity', String(item.quantity)], ['Location', item.location], ['Purchased', item.purchaseDate], ['Purchase price', item.purchasePrice ? money(item.purchasePrice) : ''],
        ['Store', item.store], ['Replacement value', money(C.itemValue(item))], ['Warranty provider', item.warrantyProvider],
        ['Warranty ends', item.warrantyEnd], ['Service spend', money(C.serviceSpend(item))], ['Notes', item.notes]];
      for (const [k, v] of rows) if (v) { dl.append(el('dt', '', k), el('dd', '', v)); }
      body.appendChild(dl);

      const svcH = el('h3', '', 'Service history'); svcH.style.color = 'var(--gold-l)'; body.appendChild(svcH);
      if (item.service.length) {
        const table = el('table'); const hr = document.createElement('tr');
        ['Date', 'Type', 'Provider', 'Cost', 'Next due', ''].forEach(h => hr.appendChild(el('th', '', h)));
        table.appendChild(hr);
        item.service.slice().sort((a, b) => b.date.localeCompare(a.date)).forEach(s => {
          const tr = document.createElement('tr');
          [s.date, s.type + (s.notes ? ' — ' + s.notes : ''), s.provider, money(s.cost), s.nextDue].forEach(v => tr.appendChild(el('td', '', v || '—')));
          const td = el('td'); const del = el('button', 'btn small ghost', 'Delete'); del.type = 'button';
          del.addEventListener('click', () => confirmDialog('Delete service record?', s.type + ' on ' + (s.date || 'unknown date') + ' will be removed. You can undo straight after.', () => {
            const it = state.items.find(i => i.id === id);
            const idx = it.service.findIndex(x => x.id === s.id);
            it.service = it.service.filter(x => x.id !== s.id); it.updatedAt = new Date().toISOString();
            if (!save()) { it.service.splice(idx, 0, s); return; }
            render(); refresh();
            toast('Service record deleted.', false, 'Undo', () => {
              const x = state.items.find(i => i.id === id); if (!x) return;
              x.service.splice(Math.min(idx, x.service.length), 0, s);
              if (save()) { render(); if (!modalStack.length) openItem(id); }
            });
          }, ['Delete', 'Keep']));
          td.appendChild(del); tr.appendChild(td); table.appendChild(tr);
        });
        body.appendChild(table);
      } else body.appendChild(el('p', 'muted', 'No service records yet. Add one to track costs and get a reminder when the next service is due.'));
      const addSvc = el('button', 'btn small', '+ Add service record'); addSvc.type = 'button';
      addSvc.addEventListener('click', () => openServiceEditor(id, refresh));
      body.appendChild(addSvc);

      const attH = el('h3', '', 'Photos & documents'); attH.style.color = 'var(--gold-l)'; body.appendChild(attH);
      if (item.attachments.length) {
        const grid = el('div', 'attach-grid');
        item.attachments.forEach(a => {
          const card = el('div', 'attach');
          if (a.kind === 'photo' && a.dataUrl) { const img = el('img'); img.src = a.dataUrl; img.alt = a.name; card.appendChild(img); }
          card.append(el('div', '', a.name), el('div', 'muted', a.type + ' · ' + Math.max(1, Math.round(a.size / 1024)) + ' KB · ' + a.addedAt));
          if (!a.dataUrl) card.appendChild(el('div', 'muted', 'Metadata only (file content not stored).'));
          const actions = el('div', 'row-actions'); actions.style.marginTop = '8px';
          if (a.dataUrl) {
            const open = el('a', 'btn small ghost', 'Open'); open.href = a.dataUrl; open.download = a.name; open.target = '_blank'; open.rel = 'noopener';
            actions.appendChild(open);
          }
          const del = el('button', 'btn small ghost', 'Delete'); del.type = 'button';
          del.addEventListener('click', () => confirmDialog('Delete attachment?', a.name + ' will be removed from this item. You can undo straight after.', () => {
            const it = state.items.find(i => i.id === id);
            const idx = it.attachments.findIndex(x => x.id === a.id);
            it.attachments = it.attachments.filter(x => x.id !== a.id);
            if (!save()) { it.attachments.splice(idx, 0, a); return; }
            render(); refresh();
            toast('Attachment deleted.', false, 'Undo', () => {
              const x = state.items.find(i => i.id === id); if (!x) return;
              x.attachments.splice(Math.min(idx, x.attachments.length), 0, a);
              if (save()) { render(); if (!modalStack.length) openItem(id); }
            });
          }, ['Delete', 'Keep']));
          actions.appendChild(del); card.appendChild(actions); grid.appendChild(card);
        });
        body.appendChild(grid);
      } else body.appendChild(el('p', 'muted', 'Nothing attached yet. A photo of the item and its receipt or warranty card are the most useful things to add.'));
      const addAtt = el('button', 'btn small' + (item.attachments.length ? '' : ' primary'), '+ Add photo / document'); addAtt.type = 'button';
      addAtt.addEventListener('click', () => addAttachment(id, refresh));
      body.appendChild(addAtt);

      const foot = el('div', 'modal-foot');
      const dup = el('button', 'btn ghost', 'Duplicate'); dup.type = 'button';
      dup.addEventListener('click', () => {
        const copy = C.sanitizeItem({ ...JSON.parse(JSON.stringify(item)), id: C.uid('item'), name: item.name + ' (copy)', serial: '', updatedAt: new Date().toISOString() }, { chars: 0 });
        const beforeDup = state; state = C.sanitizeState({ ...state, items: [copy].concat(state.items) }); if (!save()) { state = beforeDup; return; } entry.close(); render(); toast('Item duplicated.');
      });
      const del = el('button', 'btn danger', 'Delete item'); del.type = 'button';
      del.addEventListener('click', () => confirmDialog('Delete this item?', item.name + ' and its service history and attachments will be deleted. You can undo straight after.', () => {
        const idx = state.items.findIndex(i => i.id === id);
        const removed = state.items[idx];
        const linked = state.reminders.filter(r => r.itemId === id).map(r => r.id);
        state.items = state.items.filter(i => i.id !== id);
        state.reminders.forEach(r => { if (r.itemId === id) r.itemId = ''; });
        if (!save()) { state.items.splice(idx, 0, removed); state.reminders.forEach(r => { if (linked.includes(r.id)) r.itemId = id; }); return; }
        entry.close(); render();
        toast('Item deleted.', false, 'Undo', () => {
          state.items.splice(Math.min(idx, state.items.length), 0, removed);
          state.reminders.forEach(r => { if (linked.includes(r.id)) r.itemId = id; });
          if (save()) render();
        });
      }, ['Delete item', 'Keep item']));
      const edit = el('button', 'btn primary', 'Edit item'); edit.type = 'button';
      edit.addEventListener('click', () => { entry.close(); openEditor(item); });
      const close = el('button', 'btn', 'Close'); close.type = 'button';
      close.addEventListener('click', () => entry.close());
      foot.append(edit, close, dup, del); body.appendChild(foot);
    }, { wide: true });
  }
  function attachmentType(file) {
    if (file.type) return file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain' }[ext] || '';
  }
  function storeAttachment(itemId, refresh, name, type, dataUrl, note) {
    const it = state.items.find(i => i.id === itemId); if (!it) return;
    if (it.attachments.length >= C.LIMITS.attachmentsPerItem) { toast('This item already has 20 attachments.', true); return; }
    const att = C.sanitizeAttachment({ name, type, dataUrl, addedAt: C.todayISO(), note }, { chars: 0 });
    if (!att || !att.dataUrl) { toast('That file could not be stored — it may be corrupt or an unsupported type. Use PNG, JPEG, GIF, WebP, PDF or plain text.', true); return; }
    let stored = 0;
    try { stored = (localStorage.getItem(KEY) || '').length; } catch (e) { /* ignore */ }
    if (stored + att.dataUrl.length > 4600000) {
      toast('Not enough local storage for this file. Download a backup, then remove large attachments before adding more.', true, 'Download backup', downloadBackup);
      return;
    }
    it.attachments.push(att); it.updatedAt = new Date().toISOString();
    if (!save()) { it.attachments = it.attachments.filter(x => x.id !== att.id); return; }
    render(); refresh();
    toast(note ? 'Attachment added (' + note + ').' : 'Attachment added.');
  }
  function addAttachment(itemId, refresh) {
    filePicker('image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain', file => {
      const type = attachmentType(file);
      if (!/^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/.test(type)) {
        toast('That file type is not supported. Use PNG, JPEG, GIF, WebP, PDF or plain text.', true); return;
      }
      const readAsDataUrl = (blob, name, blobType, note) => {
        const reader = new FileReader();
        reader.onerror = () => toast('Could not read that file.', true);
        reader.onload = () => storeAttachment(itemId, refresh, name, blobType, String(reader.result || ''), note);
        reader.readAsDataURL(blob);
      };
      if (type.startsWith('image/') && type !== 'image/gif') {
        // Large phone photos are scaled down to a clear, storage-friendly
        // copy instead of being rejected outright.
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          const maxSide = 1600;
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
          if (scale === 1 && file.size <= C.LIMITS.attachmentBytes) { readAsDataUrl(file, file.name, type, ''); return; }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(blob => {
            if (blob && blob.size <= C.LIMITS.attachmentBytes) {
              readAsDataUrl(blob, file.name.replace(/\.[^.]+$/, '') + '.jpg', 'image/jpeg', 'scaled-down copy; keep the original in your files');
            } else if (file.size <= C.LIMITS.attachmentBytes) readAsDataUrl(file, file.name, type, '');
            else toast('That image is too large to store even scaled down. Attach a smaller copy; keep the original in your files.', true);
          }, 'image/jpeg', 0.82);
        };
        img.onerror = () => { URL.revokeObjectURL(url); toast('That image could not be read — it may be corrupt.', true); };
        img.src = url;
        return;
      }
      if (file.size > C.LIMITS.attachmentBytes) { toast('File is larger than 1.5 MB. Attach a smaller copy; keep the original in your files.', true); return; }
      readAsDataUrl(file, file.name, type, '');
    });
  }
  function openServiceEditor(itemId, refresh) {
    openModal('Add service record', (body, entry) => {
      const grid = el('div', 'form-grid');
      const date = field('Date', C.todayISO(), 'date');
      const type = field('Type', '', 'text', { placeholder: 'e.g. Annual service, filter change' });
      const provider = field('Provider', '');
      const cost = field('Cost', '', 'number', { min: '0', step: '0.01' });
      const nextDue = field('Next due date', '', 'date');
      const notes = field('Notes', '', 'textarea'); notes.lab.classList.add('full');
      [date, type, provider, cost, nextDue, notes].forEach(x => grid.appendChild(x.lab));
      body.appendChild(grid);
      entry.dirty = () => !!(type.input.value || provider.input.value || cost.input.value || notes.input.value);
      const foot = el('div', 'modal-foot');
      const cancel = el('button', 'btn ghost', 'Cancel'); cancel.type = 'button';
      cancel.addEventListener('click', () => entry.requestClose());
      const saveBtn = el('button', 'btn primary', 'Save record'); saveBtn.type = 'button';
      saveBtn.addEventListener('click', () => {
        const it = state.items.find(i => i.id === itemId); if (!it) return;
        if (date.input.value && nextDue.input.value && nextDue.input.value < date.input.value) {
          toast('The next due date is before the service date — check both dates.', true); nextDue.input.focus(); return;
        }
        const before = state;
        it.service.push({ id: C.uid('svc'), date: date.input.value, type: type.input.value || 'Service', provider: provider.input.value, cost: cost.input.value, nextDue: nextDue.input.value, notes: notes.input.value });
        state = C.sanitizeState(state);
        if (!save()) { state = before; return; }
        entry.close(); render(); refresh(); toast('Service record saved.');
      });
      foot.append(cancel, saveBtn); body.appendChild(foot);
    });
  }
  function openReminderEditor(existing) {
    openModal(existing ? 'Edit reminder' : 'Add reminder', (body, entry) => {
      const grid = el('div', 'form-grid');
      const title = field('Title *', existing ? existing.title : '', 'text', { placeholder: 'e.g. Check smoke alarms' });
      const date = field('Due date *', existing ? existing.date : C.addMonths(C.todayISO(), 1), 'date');
      const itemLab = el('label', '', 'Linked item (optional)');
      const itemSel = document.createElement('select');
      const none = el('option', '', 'No linked item'); none.value = ''; itemSel.appendChild(none);
      state.items.forEach(i => { const o = el('option', '', i.name + ' (' + i.room + ')'); o.value = i.id; if (existing && existing.itemId === i.id) o.selected = true; itemSel.appendChild(o); });
      itemLab.appendChild(itemSel);
      const repeat = selectInput('Repeat', existing ? existing.repeat : 'none', [['none', 'Does not repeat'], ['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['yearly', 'Every year']]);
      const notes = field('Notes', existing ? existing.notes : '', 'textarea'); notes.lab.classList.add('full');
      [title, date, { lab: itemLab }, repeat, notes].forEach(x => grid.appendChild(x.lab));
      body.appendChild(grid);
      const snap = JSON.stringify([title.input.value, date.input.value, itemSel.value, repeat.input.value, notes.input.value]);
      entry.dirty = () => JSON.stringify([title.input.value, date.input.value, itemSel.value, repeat.input.value, notes.input.value]) !== snap;
      const foot = el('div', 'modal-foot');
      const cancel = el('button', 'btn ghost', 'Cancel'); cancel.type = 'button';
      cancel.addEventListener('click', () => entry.requestClose());
      const saveBtn = el('button', 'btn primary', existing ? 'Save changes' : 'Save reminder'); saveBtn.type = 'button';
      saveBtn.addEventListener('click', () => {
        if (!C.str(title.input.value, 200) || !C.validDate(date.input.value)) { toast('Give the reminder a title and a valid date.', true); return; }
        const before = state;
        const record = { id: existing ? existing.id : C.uid('rem'), title: title.input.value, date: date.input.value, itemId: itemSel.value, repeat: repeat.input.value, done: existing ? existing.done : false, notes: notes.input.value, updatedAt: new Date().toISOString() };
        state = C.sanitizeState({ ...state, reminders: existing ? state.reminders.map(r => r.id === existing.id ? record : r) : state.reminders.concat(record) });
        if (!save()) { state = before; return; }
        entry.close(); render(); toast(existing ? 'Reminder updated.' : 'Reminder saved.');
      });
      foot.append(cancel, saveBtn); body.appendChild(foot);
    });
  }

  /* ---------- Self-test (also used by automated browser tests) ---------- */
  function runSelfTest() {
    const checks = [];
    const ok = (name, cond) => checks.push((cond ? 'PASS ' : 'FAIL ') + name);
    try {
      const sample = C.sampleState();
      ok('sample items', sample.items.length === 5);
      ok('stats value', C.computeStats(sample).replacement > 0);
      ok('search filter', C.filterItems(sample, { query: 'fridge refrigerator' }).length >= 0 && C.filterItems(sample, { query: 'refrigerator' }).length === 1);
      ok('hostile import rejected', !C.validateImport(JSON.parse('{"app":"HomeForge","data":{"items":[],"__proto__":{"x":1}}}')).ok);
      ok('xss name kept as text', C.sanitizeItem({ name: '<img src=x onerror=alert(1)>' }).name.includes('<img'));
      ok('csv round trip', C.parseCSV(C.toCSV(sample)).length === 5);
      ok('no horizontal overflow', document.documentElement.scrollWidth <= window.innerWidth + 1);
      ok('nav present', document.querySelectorAll('#nav button').length === 7);
      ok('plain nav labels', [...document.querySelectorAll('#nav .nav-label')].map(n => n.textContent).join(',') === 'Home,Items,Rooms,Reminders,Reports,Guide,Settings');
      ok('free features entitled', C.isEntitled(state, 'inventory') && C.isEntitled(state, 'backup'));
      ok('planned pro not fake-unlocked', !C.isEntitled(state, 'cloudSync'));
      ok('license key format', !C.validateLicenseKey('HF-XXXX').ok);
      ok('guide quick start', window.HomeForgeGuide[0][0].startsWith('Quick start'));
      ok('local today', C.todayISO('2026-12-16') === '2026-12-16' && C.addDays('2026-12-16', 7) === '2026-12-23');
      ok('repeat advances past overdue', C.advanceRepeat('2026-09-01', 'monthly', '2026-12-16') > '2026-12-16');
      ok('fake attachment rejected', !C.sanitizeAttachment({ name: 'x.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + btoa('<html>evil</html>') }));
      ok('future backup rejected', !C.validateImport({ app: 'HomeForge', version: 99, data: { version: 99, items: [] } }).ok);
      ok('needs attention filter', C.filterItems(sample, { warranty: 'attention' }, '2026-12-16').length >= 1);
      ok('title', document.title.includes('HomeForge'));
    } catch (e) { checks.push('FAIL exception ' + e.message); }
    const failed = checks.filter(c => c.startsWith('FAIL')).length;
    return (failed ? 'FAIL' : 'PASS') + ' self-test ' + (checks.length - failed) + '/' + checks.length + ' — ' + checks.join('; ');
  }

  /* ---------- Wiring, lifecycle, cleanup ---------- */
  $('#addBtn').addEventListener('click', () => openEditor());
  $('#backBtn').addEventListener('click', () => {
    if (modalStack.length) modalStack[modalStack.length - 1].requestClose();
    else if (view !== 'dashboard') go('dashboard');
  });
  let globalDebounce = null;
  $('#globalSearch').addEventListener('input', e => {
    clearTimeout(globalDebounce);
    globalDebounce = later(() => { filters.query = e.target.value; if (view !== 'inventory') go('inventory'); else render(); }, 220);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modalStack.length) modalStack[modalStack.length - 1].requestClose();
  });
  window.addEventListener('popstate', e => {
    if (modalStack.length) { modalStack[modalStack.length - 1].requestClose(); return; }
    const next = (e.state && e.state.view) || (location.hash || '').slice(1) || 'dashboard';
    if (TITLES[next]) { view = next; render(); }
  });
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); deferredInstall = e;
    const b = $('#installBtn'); b.hidden = false;
  });
  $('#installBtn').addEventListener('click', async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null; $('#installBtn').hidden = true;
  });
  // Android (Capacitor) hardware back + lifecycle, when running in the native shell.
  const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (capApp && capApp.addListener) {
    capApp.addListener('backButton', () => {
      if (modalStack.length) modalStack[modalStack.length - 1].requestClose();
      else if (view !== 'dashboard') go('dashboard');
      else if (window.__arjRequestExit) window.__arjRequestExit(); else if (capApp.exitApp) capApp.exitApp();
    });
    capApp.addListener('appStateChange', s => { if (!s.isActive && unsaved) save(); });
  }
  // Multi-tab: another tab's save is loaded here instead of being
  // overwritten by this tab's stale copy on its next save.
  window.addEventListener('storage', e => {
    if (e.key !== KEY || e.newValue === lastKnownRaw) return;
    lastKnownRaw = e.newValue;
    if (!e.newValue) return;
    try { pendingExternal = parseStored(e.newValue); } catch (err) { return; }
    if (modalStack.length || unsaved) {
      toast('HomeForge was changed in another tab. Finish or close the open dialog to load the newer data; saving here will not overwrite it.', true);
    } else applyPendingExternal();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && unsaved) save(); });
  window.addEventListener('pagehide', () => { if (unsaved) save(); timers.forEach(clearTimeout); timers.clear(); });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache unavailable */ }));
  }
  const initial = (location.hash || '').slice(1);
  if (TITLES[initial]) view = initial;
  render();
  if (loadWarning) toast(loadWarning, true, 'Download damaged data', downloadCorrupt);
  if (new URLSearchParams(location.search).has('selftest')) {
    const out = el('pre', '', runSelfTest()); out.id = 'selftest-result';
    document.body.appendChild(out);
    document.title = out.textContent.slice(0, 60);
  }
  window.HomeForgeApp = { getState: () => state, go, openItem, openEditor, runSelfTest };

/* ---- Back law (2026-12-17) by A.R.J ----
   Internal Back is immediate unless unsaved data or a running operation
   would be lost. Back on the root screen (Android) and closing the desktop
   window ask Stay/Exit first. The Android shell calls __arjBack(); the
   desktop shell calls __arjRequestExit() and closes only if it resolves
   true. */
(function () {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var NAME = "HomeForge", RED_DOMINANT = false;
  var open = false, settle = null, backdropEl = null, lastFocus = null;
  function settingsDirty() {
    if (view !== "settings") return false;
    var f = document.querySelectorAll("#main .form-grid input");
    if (f.length < 4) return false;
    return f[0].value !== state.settings.household ||
      f[1].value.trim().toUpperCase() !== String(state.settings.currency).toUpperCase() ||
      String(parseInt(f[2].value, 10)) !== String(state.settings.warnDays) ||
      f[3].checked !== !!state.settings.reducedMotion;
  }
  function warning() { try { return (settingsDirty() ? "Your settings changes have not been saved and will be lost if you exit." : null) || null; } catch (e) { return null; } }
  function flush() { try { if (unsaved) save(); } catch (e) { /* best effort before exit */ } }
  function closeDialog(result) {
    if (!open) return;
    open = false;
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    var s = settle; settle = null;
    if (s) s(result);
  }
  function exitNow() {
    flush();
    closeDialog(true);
    try {
      if (window.ArjNative && window.ArjNative.exitApp) { window.ArjNative.exitApp(); return; }
      var cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (cap && cap.exitApp) { cap.exitApp(); return; }
    } catch (e) { /* desktop shell closes via the resolved promise */ }
  }
  function showDialog(title, body, stayLabel, exitLabel, onExit) {
    if (open) return Promise.resolve(false);
    open = true;
    lastFocus = document.activeElement;
    return new Promise(function (resolve) {
      settle = resolve;
      var gold = "#f5c542", red = "#e8102e";
      backdropEl = document.createElement("div");
      backdropEl.setAttribute("role", "alertdialog");
      backdropEl.setAttribute("aria-modal", "true");
      backdropEl.setAttribute("aria-label", title);
      backdropEl.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;" +
        "align-items:center;justify-content:center;padding:20px;box-sizing:border-box;" +
        "background:rgba(0,0,0,.66);backdrop-filter:blur(3px)";
      var panel = document.createElement("div");
      panel.style.cssText = "max-width:420px;width:100%;box-sizing:border-box;border-radius:18px;" +
        "padding:24px;color:#fff;font:inherit;border:1px solid " + gold + ";" +
        "box-shadow:0 24px 60px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.25);" +
        "background:" + (RED_DOMINANT
          ? "linear-gradient(150deg,#5c0a12 0%,#a30d20 34%,#160507 72%,#0b0b0f 100%)"
          : "linear-gradient(150deg,#26262e 0%,#0b0b0f 55%,#1a0508 100%)");
      var h = document.createElement("h2");
      h.textContent = title;
      h.style.cssText = "margin:0 0 10px;font-size:1.35rem;line-height:1.25;color:" + gold;
      var p = document.createElement("p");
      p.textContent = body;
      p.style.cssText = "margin:0 0 20px;line-height:1.55;font-size:1rem";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;justify-content:flex-end";
      function button(label, primary) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.style.cssText = "min-height:48px;padding:12px 26px;border-radius:999px;cursor:pointer;" +
          "font:inherit;font-weight:700;font-size:1rem;" +
          (primary
            ? "border:1px solid " + gold + ";color:#fff;background:linear-gradient(180deg,#ff3350," + red + " 55%,#8f0a1d);box-shadow:0 8px 22px rgba(232,16,46,.45),inset 0 1px 0 rgba(255,255,255,.5)"
            : "border:1px solid " + gold + ";color:" + gold + ";background:linear-gradient(180deg,#2c2c34,#0b0b0f);box-shadow:inset 0 1px 0 rgba(255,255,255,.25)");
        return b;
      }
      var stay = button(stayLabel, false), exit = button(exitLabel, true);
      stay.addEventListener("click", function () { closeDialog(false); });
      exit.addEventListener("click", function () { onExit(); });
      backdropEl.addEventListener("mousedown", function (e) { if (e.target === backdropEl) closeDialog(false); });
      backdropEl.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDialog(false); }
        if (e.key === "Tab") {
          e.preventDefault();
          (document.activeElement === stay ? exit : stay).focus();
        }
      });
      row.appendChild(stay); row.appendChild(exit);
      panel.appendChild(h); panel.appendChild(p); panel.appendChild(row);
      backdropEl.appendChild(panel);
      document.body.appendChild(backdropEl);
      stay.focus();
    });
  }
  function showExit() {
    var w = warning();
    return showDialog("Exit " + NAME + "?",
      w ? w + " Exit anyway, or stay?" : "You are on the main screen. Exit " + NAME + ", or stay?",
      "Stay", "Exit", exitNow);
  }
  function showDiscard(onDiscard) {
    return showDialog("Discard unsaved changes?",
      "These settings have not been saved. Discard them, or keep editing?",
      "Keep editing", "Discard changes", function () { closeDialog(true); onDiscard(); });
  }
  window.__arjRequestExit = function () { return showExit(); };
  window.__arjBack = function () {
    if (open) { closeDialog(false); return true; }
    if (document.querySelector(".arj-guide-backdrop")) { try { history.back(); } catch (e) {} return true; }
    if (modalStack.length) { modalStack[modalStack.length - 1].requestClose(); return true; }
    if (settingsDirty()) { showDiscard(function () { go("dashboard"); }); return true; }
    if (view !== "dashboard") { go("dashboard"); return true; }
    showExit();
    return true;
  };
})();

})();
