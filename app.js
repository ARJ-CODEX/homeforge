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
  let corruptMainPending = false; // main key still holds unreadable bytes
  let navDepth = 0;
  let unsaved = false;
  let lastKnownRaw = null;    // last storage text this tab read or wrote
  let pendingExternal = null; // newer state from another tab, applied when idle
  let pendingExternalRaw = null; // its storage text; lastKnownRaw only advances once applied
  let pendingExternalCleared = false; // other tab removed the key / cleared storage
  let stateEpoch = 0; // bumped on wholesale state replacement; stale Undo closures check it
  let state = load();
  let view = 'dashboard';
  let filters = { query: '', room: '', category: '', status: '', warranty: '', sort: 'updated', dir: 'desc' };
  let modalStack = [];
  let deferredInstall = null;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const clearLater = t => { if (t != null) { clearTimeout(t); timers.delete(t); } };
  // Running-operation tracking for the Back/exit warning: async work
  // (native share/download, attachment open, import file reads) must
  // not be silently lost by exiting mid-flight, as the guide promises.
  let inFlight = 0;
  const beginOperation = () => { inFlight++; };
  const endOperation = () => { inFlight = Math.max(0, inFlight - 1); };
  function trackOperation(promise) {
    beginOperation();
    Promise.resolve(promise).then(endOperation, endOperation);
    return promise;
  }

  function parseStored(raw) {
    const parsed = JSON.parse(raw);
    const v = C.validateImport(parsed && parsed.data ? parsed : { app: 'HomeForge', data: parsed });
    if (!v.ok) throw new Error(v.error);
    return v.state;
  }
  // Keep unreadable bytes under a rescue key (without overwriting an
  // earlier rescue copy; up to two distinct copies). Returns true only
  // when the bytes really are preserved on this device.
  function preserveCorruptBytes(raw) {
    corruptRaw = raw;
    try {
      for (const k of [KEY + '.corrupt', KEY + '.corrupt2']) {
        const existing = localStorage.getItem(k);
        if (existing === raw) { corruptPreserved = true; return true; }
        if (!existing) { localStorage.setItem(k, raw); corruptPreserved = true; return true; }
      }
    } catch (e) { /* fall through: not preserved */ }
    corruptPreserved = false;
    return false;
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
      corruptMainPending = true;
      preserveCorruptBytes(raw);
      loadWarning = corruptPreserved
        ? 'Your saved HomeForge data could not be read, so HomeForge started empty. The original data is preserved on this device — download it from Settings before adding new items, and do not clear app data.'
        : 'Your saved HomeForge data could not be read, so HomeForge started empty. The damaged data could NOT be preserved separately (storage may be full): download it now with the button below before adding anything, and do not clear app data.';
      return C.emptyState();
    }
  }
  function corruptCopies() {
    const out = [];
    try {
      for (const k of [KEY + '.corrupt', KEY + '.corrupt2']) {
        const v = localStorage.getItem(k);
        if (v && !out.includes(v)) out.push(v);
      }
    } catch (e) { /* fall through to in-memory copy */ }
    if (corruptRaw && !out.includes(corruptRaw)) out.push(corruptRaw);
    return out;
  }
  function storedCorruptRaw() { return corruptCopies()[0] || null; }
  async function downloadCorrupt() {
    const copies = corruptCopies();
    if (!copies.length) { toast('No preserved damaged data is stored.', true); return; }
    for (let i = 0; i < copies.length; i++)
      await download('homeforge-damaged-data-' + C.todayISO() + (copies.length > 1 ? '-' + (i + 1) : '') + '.txt', copies[i], 'text/plain');
  }
  // Returns true only when the data really reached storage. Callers that
  // report success must check this instead of claiming a save that failed.
  function save() {
    // Multi-tab guard: if another tab wrote newer data since this tab
    // last read storage, refuse to overwrite it with this tab's stale
    // copy. The newer state is applied once no dialog is open.
    try {
      const currentRaw = localStorage.getItem(KEY);
      if (!currentRaw && lastKnownRaw) { // also when corruptMainPending: another tab may have deleted/replaced the unreadable bytes since load
        // Another tab deleted the data (key removed / storage cleared).
        // Refuse to resurrect this tab's stale copy over the deletion.
        pendingExternal = C.emptyState(); pendingExternalRaw = null; pendingExternalCleared = true;
        toast('HomeForge data was deleted in another tab, so this change was not saved over it. Close any open dialogs to load the empty data, then make the change again.', true);
        if (!modalStack.length) later(applyPendingExternal, 0);
        return false;
      }
      if (currentRaw && currentRaw !== lastKnownRaw) { // empty baseline (null) counts; corruptMainPending must not disable this: if the main key no longer holds the unreadable bytes seen at load, another tab wrote newer data and this stale tab must not overwrite it. Unchanged corrupt bytes equal lastKnownRaw, so the first save after a corrupt load still goes through.
        try { pendingExternal = parseStored(currentRaw); pendingExternalRaw = currentRaw; }
        catch (e) {
          // Unreadable bytes from another tab are still that tab's only
          // copy: rescue-preserve them before anything may overwrite
          // the main key. Only once preserved may the baseline advance
          // (avoiding a permanent save deadlock); if preservation
          // failed, keep refusing so the bytes are never silently lost.
          pendingExternal = null; pendingExternalRaw = null; pendingExternalCleared = false;
          if (preserveCorruptBytes(currentRaw)) {
            lastKnownRaw = currentRaw;
            toast('HomeForge data in another tab could not be read, so this change was not saved over it. The unreadable data is preserved on this device — download it from Settings. Make the change again to save it here.', true);
          } else {
            toast('HomeForge data in another tab could not be read and could not be preserved separately, so this change was not saved over it. Download the preserved damaged data in Settings and delete the old copies, then make the change again.', true);
          }
          return false;
        }
        toast('HomeForge was changed in another tab, so this change was not saved over it. Close any open dialogs to load the newer data, then make the change again.', true);
        // Apply after the caller unwinds: callers roll back on a failed
        // save (state = before, splice the deleted record back, ...), and
        // applying synchronously here would let that rollback resurrect
        // this tab's stale state over the other tab's newer data, which
        // the next save would then persist.
        if (!modalStack.length) later(applyPendingExternal, 0);
        return false;
      }
    } catch (e) { /* storage unavailable; the write below reports it */ }
    state.updatedAt = new Date().toISOString();
    unsaved = true;
    try {
      const text = JSON.stringify(state);
      localStorage.setItem(KEY, text);
      lastKnownRaw = text;
      corruptMainPending = false; // main overwritten: multi-tab guard re-arms even if rescue failed
      if (corruptPreserved) corruptRaw = null; // rescue copy stays downloadable
      unsaved = false;
      if (text.length > 4200000) toast('Storage is nearly full (' + Math.round(text.length / 1048576 * 10) / 10 + ' MB). Download a backup and remove large attachments soon.', true);
      updateStorageInfo();
      return true;
    } catch (e) {
      // Callers roll the change back, so nothing unsaved remains: clear
      // the flag or every later visibilitychange/pagehide/exit flush
      // would pointlessly rewrite the rolled-back state (bumping
      // updatedAt) and other-tab data would stay deferred forever.
      unsaved = false;
      updateStorageInfo();
      // Never claim the rolled-back change survives in memory or that
      // a backup now would contain it.
      const quotaFull = e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014 || /quota/i.test(e.message || ''));
      toast(quotaFull
        ? 'Could not save — storage is full, so this change was not saved. Remove large attachments to free space, then make the change again.'
        : 'Could not save — storage is unavailable on this device, so this change was not saved. Check that app/site storage is allowed, then make the change again.', true);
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
      // Keep any older snapshot: callers abort the destructive operation
      // when this fails, so the old snapshot still correctly undoes the
      // earlier operation it was taken for. Deleting it here would
      // destroy the only safety copy exactly when storage is full.
      return false;
    }
  }
  // Destructive/replacing operations must not proceed when the safety
  // snapshot failed: without it there is no Undo and the old data would
  // be gone for good. Abort and tell the user how to make room.
  // A destructive operation whose save is then refused (multi-tab
  // guard, cleared storage, quota) must not leave its fresh snapshot
  // behind: it would overwrite the previous safety backup and the
  // still-valid Undo for the earlier operation, with a false label.
  // Capture the previous snapshot bytes and put them back on refusal.
  function captureAutoSnapshotRaw() {
    try { return localStorage.getItem(AUTO_KEY); } catch (e) { return null; }
  }
  function restoreAutoSnapshotRaw(raw) {
    try {
      if (raw == null) localStorage.removeItem(AUTO_KEY);
      else localStorage.setItem(AUTO_KEY, raw);
    } catch (e) { /* best effort: storage may be full */ }
  }
  function snapshotFailedAbort() {
    toast('Stopped: storage is too full to keep the automatic safety backup, so nothing was changed. Download a backup file and remove large attachments to free space, then try again.', true, 'Download backup', downloadBackup);
  }
  function applyPendingExternal() {
    if (!pendingExternal) return false;
    // A modal may have opened after this apply was scheduled (doClose's
    // onClose, or a caller opening a form right after a refused save).
    // Replacing state under an open form would let that stale form save
    // over the other tab's newer data, so stay pending until the last
    // modal closes (doClose reschedules the apply then).
    if (modalStack.length) return false;
    // Unsaved Settings edits live only in the form inputs; render()
    // would rebuild them from the other tab's state and silently lose
    // the draft. Capture it and put it back after rendering, so the
    // user can still review and save it on top of the newer data.
    const draft = captureSettingsDraft();
    state = pendingExternal; pendingExternal = null; unsaved = false; stateEpoch++;
    if (pendingExternalCleared) lastKnownRaw = null;
    else if (pendingExternalRaw !== null) lastKnownRaw = pendingExternalRaw;
    pendingExternalRaw = null; pendingExternalCleared = false;
    render();
    if (draft) {
      restoreSettingsDraft(draft);
      toast('Loaded the newer HomeForge data from your other tab. Your unsaved settings edits were kept — review and save them when ready.');
    } else toast('Loaded the newer HomeForge data from your other tab.');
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
    stateEpoch++;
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
      // Undo closures splice captured records into `state`. If the whole
      // state was replaced meanwhile (import/restore/sample/delete-all or
      // newer data from another tab), splicing into the new state would
      // resurrect or duplicate records there — refuse instead.
      const epochAtToast = stateEpoch;
      b.addEventListener('click', () => {
        t.remove();
        if (actionLabel === 'Undo' && epochAtToast !== stateEpoch) {
          toast('Undo is no longer available because your data was replaced since then.', true);
          return;
        }
        actionFn();
      });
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
      b.addEventListener('click', () => guardLeave(id));
      nav.appendChild(b);
    }
  }
  function settingsDirty() {
    if (view !== 'settings') return false;
    const f = document.querySelectorAll('#main .form-grid input');
    if (f.length < 4) return false;
    return f[0].value !== state.settings.household ||
      f[1].value.trim().toUpperCase() !== String(state.settings.currency).toUpperCase() ||
      String(parseInt(f[2].value, 10)) !== String(state.settings.warnDays) ||
      f[3].checked !== !!state.settings.reducedMotion;
  }
  // Leaving Settings with unsaved edits asks first, on every route
  // (nav, header Back, browser Back, search), not only Android Back.
  function guardLeave(next) {
    if (next !== view && settingsDirty())
      confirmDialog('Discard unsaved changes?', 'Your settings changes have not been saved. Discard them?', () => go(next), ['Discard changes', 'Keep editing']);
    else go(next);
  }
  function go(next, push) {
    const same = next === view;
    view = next;
    if (push !== false) {
      try {
        if (same) history.replaceState({ view: next }, '', '#' + next);
        else { history.pushState({ view: next }, '', '#' + next); navDepth++; }
      } catch (e) { /* file:// */ }
    }
    render();
  }
  // Unsaved Settings edits live only in the form inputs. Any render
  // while staying on Settings (license key save/remove, room/category
  // add/rename/remove, install prompt, other-tab apply) rebuilds the
  // form from state, so capture the draft first and restore it after.
  function captureSettingsDraft() {
    if (!settingsDirty()) return null;
    const f = document.querySelectorAll('#main .form-grid input');
    return f.length >= 4 ? [f[0].value, f[1].value, f[2].value, f[3].checked] : null;
  }
  function restoreSettingsDraft(draft) {
    if (!draft || view !== 'settings') return;
    const f = document.querySelectorAll('#main .form-grid input');
    if (f.length >= 4) { f[0].value = draft[0]; f[1].value = draft[1]; f[2].value = draft[2]; f[3].checked = draft[3]; }
  }
  function render() {
    const settingsDraft = captureSettingsDraft();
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
    restoreSettingsDraft(settingsDraft);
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
  // Settings/rooms/categories/Pro-only customization is user data too:
  // delete-all/sample/import must snapshot it so Undo can restore it.
  function hasUserData() {
    if (state.items.length || state.reminders.length) return true;
    // Deletion tombstones alone are user data too: losing them would
    // let a later merge resurrect everything the user deleted.
    if ((state.deletedItems || []).length || (state.deletedReminders || []).length) return true;
    const d = C.emptyState();
    return JSON.stringify({ s: state.settings, r: state.rooms, c: state.categories }) !==
      JSON.stringify({ s: d.settings, r: d.rooms, c: d.categories });
  }
  function loadSample() {
    const hadData = hasUserData();
    const prevAuto = hadData ? captureAutoSnapshotRaw() : null;
    const snapshotOk = hadData ? autoSnapshot('loading the sample home') : true;
    if (!snapshotOk) { snapshotFailedAbort(); return; }
    const before = state;
    state = C.sampleState();
    if (!save()) { state = before; if (hadData) restoreAutoSnapshotRaw(prevAuto); render(); return; }
    stateEpoch++;
    render();
    toast('Sample home loaded. Remove it any time in Settings → Delete all data.', false,
      hadData ? 'Undo' : '', hadData ? restoreAutoSnapshot : null);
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
      snooze.addEventListener('click', () => { const r = state.reminders.find(x => x.id === d.id); if (!r) return; const prevDate = r.date, prevUpdated = r.updatedAt; const base = r.date > C.todayISO() ? r.date : C.todayISO(); const next = C.addDays(base, 7); if (!next) { toast('That reminder is already at the latest date HomeForge can store, so it cannot be snoozed further.', true); return; } r.date = next; r.updatedAt = new Date().toISOString(); if (save()) { render(); toast('Reminder snoozed until ' + r.date + '.'); } else { r.date = prevDate; r.updatedAt = prevUpdated; } });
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
      const curDate = x.date, curDone = x.done; x.date = prevDate; x.done = prevDone; if (save()) render(); else { x.date = curDate; x.done = curDone; render(); }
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
    search.addEventListener('input', () => { clearLater(debounce); debounce = later(() => { filters.query = search.value; shown = 120; refreshList(); }, 160); });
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
          const prevTombstones = state.deletedReminders;
          state.reminders = state.reminders.filter(x => x.id !== r.id);
          // Tombstone: merging an older backup must not resurrect it.
          state.deletedReminders = (state.deletedReminders || []).filter(t => t.id !== r.id)
            .concat({ id: r.id, deletedAt: new Date().toISOString() });
          if (!save()) { state.reminders.splice(idx, 0, removed); state.deletedReminders = prevTombstones; return; }
          render();
          toast('Reminder deleted.', false, 'Undo', () => {
            const prevUpdatedAt = removed.updatedAt, prevUndoTombstones = state.deletedReminders;
            state.reminders.splice(Math.min(idx, state.reminders.length), 0, removed);
            state.deletedReminders = (state.deletedReminders || []).filter(t => t.id !== removed.id);
            removed.updatedAt = new Date().toISOString();
            if (save()) render();
            else { state.reminders = state.reminders.filter(x => x.id !== removed.id); state.deletedReminders = prevUndoTombstones; removed.updatedAt = prevUpdatedAt; render(); }
          });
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
      card.appendChild(el('h2', '', title));
      // Some guide sections carry several paragraphs; render each as its
      // own <p> instead of letting textContent comma-join the array.
      for (const para of (Array.isArray(body) ? body : [body])) card.appendChild(el('p', '', para));
    }
    const foot = el('p', 'muted', 'HomeForge · FORGE · © A.R.J.');
    card.appendChild(foot);
    main.appendChild(card);
  }

  const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  function download(name, text, type) { return trackOperation(downloadFile(name, text, type)); }
  async function downloadFile(name, text, type) {
    // Android WebView ignores a[download] for blob URLs: write via the
    // Capacitor Filesystem plugin and hand the file to the share sheet.
    const plugins = window.Capacitor && window.Capacitor.Plugins;
    if (isNative() && plugins && plugins.Filesystem && plugins.Share) {
      try {
        const written = await plugins.Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
        await plugins.Share.share({ title: name, files: [written.uri] });
        return;
      } catch (e) { if (e && /cancel/i.test(e.message || '')) return; toast('Could not save that file on this device.', true); return; }
    }
    const blob = new Blob([text], { type: type || 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    later(() => URL.revokeObjectURL(url), 4000);
  }
  function openAttachment(a) { return trackOperation(openAttachmentFile(a)); }
  async function openAttachmentFile(a) {
    // Android WebView ignores a[download]/target=_blank on data: URLs, so
    // hand the file bytes to Filesystem + the share sheet there.
    const plugins = window.Capacitor && window.Capacitor.Plugins;
    const b64 = String(a.dataUrl).split(',')[1] || '';
    if (isNative() && plugins && plugins.Filesystem && plugins.Share) {
      try {
        const written = await plugins.Filesystem.writeFile({ path: a.name, data: b64, directory: 'CACHE' });
        await plugins.Share.share({ title: a.name, files: [written.uri] });
      } catch (e) { if (!(e && /cancel/i.test(e.message || ''))) toast('Could not open that attachment on this device.', true); }
      return;
    }
    if (isNative()) { toast('Could not open that attachment on this device.', true); return; }
    const link = document.createElement('a');
    link.href = a.dataUrl; link.download = a.name; link.target = '_blank'; link.rel = 'noopener';
    document.body.appendChild(link); link.click(); link.remove();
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
    if (isNative()) { // WebView has no print dialog: share an HTML report instead.
      download('homeforge-report-' + C.todayISO() + '.html', '<!doctype html><meta charset="utf-8"><title>HomeForge report</title>' + root.innerHTML, 'text/html');
      toast('Report file prepared — choose where to save or share it.');
      return;
    }
    window.print();
  }
  function filePicker(accept, onFile) {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.className = 'sr';
    document.body.appendChild(input);
    let settled = false;
    const cleanup = () => { if (!settled) { settled = true; input.remove(); } };
    input.addEventListener('change', () => { const f = input.files && input.files[0]; cleanup(); if (f) onFile(f); });
    // Cancelling the picker fires no 'change'; without this every
    // cancelled pick leaked a hidden input into the DOM for the
    // life of the page.
    input.addEventListener('cancel', cleanup);
    input.click();
  }
  // A.R.J links panel: on phones the bottom nav carries no icon row, so
  // the three circular links and the copyright live inside this Settings
  // panel surface. On larger screens the side-rail footer shows the set
  // instead and CSS hides this panel, so exactly one set is ever visible.
  function arjLinksPanel() {
    const panel = el('section', 'card arj-panel');
    panel.appendChild(el('h2', '', 'A.R.J'));
    const nav = el('nav', 'arj-links');
    nav.setAttribute('aria-label', 'A.R.J links');
    const mkLink = (href, label, title) => {
      const a = document.createElement('a');
      a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', label); a.title = title;
      nav.appendChild(a);
      return a;
    };
    const gh = mkLink('https://github.com/ARJ-CODEX', 'A.R.J on GitHub', 'GitHub');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z');
    svg.appendChild(path); gh.appendChild(svg);
    const home = mkLink('https://arj-apps.pages.dev', 'A.R.J apps', 'A.R.J apps');
    const homeImg = document.createElement('img'); homeImg.src = 'arj-home.webp'; homeImg.alt = '';
    home.appendChild(homeImg);
    const donate = mkLink('https://arj-donate.pages.dev', 'Support A.R.J', 'Support A.R.J');
    const donateImg = document.createElement('img'); donateImg.src = 'arj-donate.webp'; donateImg.alt = '';
    donate.appendChild(donateImg);
    panel.append(nav, el('p', 'arj-copy', '© A.R.J'));
    return panel;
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
      const prevSettings = state.settings;
      state.settings = C.sanitizeState({ ...state, settings: { ...state.settings, household: household.value, currency: currency.value, warnDays, reducedMotion: motion.checked } }).settings;
      if (save()) { render(); toast('Settings saved.'); } else state.settings = prevSettings;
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
        () => {
          try { localStorage.removeItem(KEY + '.corrupt'); localStorage.removeItem(KEY + '.corrupt2'); }
          catch (e) { toast('Could not delete the preserved copy — storage is unavailable.', true); return; }
          if (corruptCopies().some(v => v !== corruptRaw)) { toast('Could not delete every preserved copy.', true); return; }
          corruptRaw = null; corruptPreserved = false; render(); toast('Preserved damaged data deleted.');
        },
        ['Delete preserved copy', 'Keep it']));
      rescueBar.append(dlRescue, delRescue);
      rescue.appendChild(rescueBar);
      main.appendChild(rescue);
    }
    const lists = el('div', 'grid cols2'); lists.style.marginTop = '16px';
    lists.append(listManager('Rooms', 'rooms'), listManager('Categories', 'categories'));
    main.appendChild(lists);

    main.appendChild(proSection());

    main.appendChild(arjLinksPanel());

    const about = el('section', 'card'); about.style.marginTop = '16px';
    about.append(el('h2', '', 'About'), el('p', '', 'HomeForge · FORGE · © A.R.J. Installable app for Android and Windows; works fully offline with no account. See the Guide for installation, data safety and troubleshooting.'));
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
      const hadData = hasUserData();
      const prevAuto = hadData ? captureAutoSnapshotRaw() : null;
      const snapshotOk = hadData ? autoSnapshot('deleting all data') : true;
      if (!snapshotOk) { snapshotFailedAbort(); return; }
      const before = state;
      state = C.emptyState(); filters.query = ''; $('#globalSearch').value = '';
      if (!save()) { state = before; if (hadData) restoreAutoSnapshotRaw(prevAuto); render(); return; }
      stateEpoch++;
      go('dashboard');
      toast('All data deleted.', false, hadData ? 'Undo' : '', hadData ? restoreAutoSnapshot : null);
    }, ['Delete all data', 'Cancel']));
    dangerBar.append(sampleBtn, deleteBtn); danger.appendChild(dangerBar); main.appendChild(danger);
  }
  function proSection() {
    const pro = state.settings.pro || { status: 'none', keyHint: '' };
    const card = el('section', 'card'); card.style.marginTop = '16px';
    card.append(el('h2', '', 'HomeForge Pro & support'),
      el('p', '', 'Everything in HomeForge today is free and stays free: inventory, rooms, warranty and service reminders, photos and documents, reports, and full backup/restore. Nothing is locked.'),
      el('p', 'muted', 'Planned Pro extras (not available yet): cloud sync between devices, automatic scheduled backups, multiple homes, and advanced valuation reports. When A.R.J launches Pro, it will be activated with a license key. No Pro checkout is configured yet.'));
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
    const support = el('p', 'muted', 'Support HomeForge: use the coffee (donate) icon in the A.R.J panel in Settings (or in the side menu on larger screens) — it opens the official donate page. Only trust donation details on that official page; never send payment to an address or link from anywhere else.');
    card.appendChild(support);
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
        toast(title.slice(0, -1) + ' removed.', false, 'Undo', () => { state[key].splice(Math.min(idx, state[key].length), 0, name); if (save()) render(); else { state[key] = state[key].filter(x => x !== name); render(); } });
      });
      actions.append(rename, del); row.appendChild(actions); card.appendChild(row);
    }
    const addRow = el('div', 'row-actions'); addRow.style.marginTop = '10px';
    const input = document.createElement('input'); input.placeholder = 'New ' + singular; input.setAttribute('aria-label', 'New ' + singular);
    const add = el('button', 'btn small primary', 'Add'); add.type = 'button';
    add.addEventListener('click', () => {
      const name = C.str(input.value, 80); if (!name) return;
      if (state[key].some(x => x.toLowerCase() === name.toLowerCase())) { toast('That name already exists.', true); return; }
      // Refuse past the stored cap: sanitizeState truncates the list
      // on reload, so a 201st room/category would vanish silently.
      if (state[key].length >= C.LIMITS[key]) { toast('HomeForge keeps up to ' + C.LIMITS[key] + ' ' + title.toLowerCase() + '. Remove one before adding another.', true); return; }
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
    const hadData = hasUserData();
    const prevAuto = hadData ? captureAutoSnapshotRaw() : null;
    const snapshotOk = hadData ? autoSnapshot(label) : true;
    if (!snapshotOk) { snapshotFailedAbort(); return false; }
    const before = state;
    state = nextState;
    if (!save()) { state = before; if (hadData) restoreAutoSnapshotRaw(prevAuto); render(); return false; }
    stateEpoch++;
    go('dashboard');
    toast(successMsg + (hadData ? ' Your previous data is kept as an automatic safety backup in Settings.' : ''),
      false, hadData ? 'Undo' : '', hadData ? restoreAutoSnapshot : null);
    return true;
  }
  function importJSON() {
    filePicker('.json,application/json', file => {
      if (file.size > 20000000) { toast('Backup file is too large.', true); return; }
      trackOperation(file.text()).then(text => {
        let parsed; try { parsed = JSON.parse(text); } catch (e) { toast('That file is not valid JSON.', true); return; }
        const v = C.validateImport(parsed);
        if (!v.ok) { toast(v.error, true); return; }
        const current = C.summarizeState(state);
        const overlap = v.state.items.filter(i => state.items.some(x => x.id === i.id)).length;
        openModal('Restore backup — preview', (body, entry) => {
          body.appendChild(el('p', '', 'Nothing has changed yet. Check the backup, then choose how to restore it.'));
          const dl = el('dl', 'kv');
          const rows = [['Backup file', file.name],
            ['Made', v.exportedAt && !Number.isNaN(Date.parse(v.exportedAt)) ? new Date(v.exportedAt).toLocaleString('en-GB') : 'Unknown'],
            ['Household in backup', v.summary.household],
            ['Backup contains', summaryLine(v.summary)],
            ['Your current data', summaryLine(current)],
            ['Same items in both', overlap + ' (Merge keeps the newer version of each)']];
          if (v.dropped || v.droppedReminders) rows.push(['Invalid records skipped', v.dropped + ' items, ' + v.droppedReminders + ' reminders']);
          if (v.droppedServiceRecords || v.droppedAttachments) rows.push(['Backup limit warning', 'This backup holds more than HomeForge keeps per item: ' +
            [v.droppedServiceRecords ? v.droppedServiceRecords + ' service record(s) over the 500-per-item limit would not be restored' : '',
             v.droppedAttachments ? v.droppedAttachments + ' attachment(s) over the 20-per-item limit (or invalid) would not be restored' : '']
            .filter(Boolean).join('; ') + '. Cancel if that matters — nothing has changed yet.']);
          if (v.summary.metadataOnlyAttachments) rows.push(['Attachments without content', v.summary.metadataOnlyAttachments + ' attachment records have no file content stored (storage limit when the backup was made) and will restore as name-only records.']);
          const preview = C.mergePreview(state, v.state);
          rows.push(['After Merge', summaryLine(preview.summary)]);
          if (preview.droppedItems || preview.droppedReminders || preview.strippedAttachments || preview.droppedAttachments || preview.droppedServiceRecords)
            rows.push(['Merge limit warning', 'Merging would exceed HomeForge limits: ' +
              [preview.droppedItems ? preview.droppedItems + ' item(s) would not fit' : '',
               preview.droppedReminders ? preview.droppedReminders + ' reminder(s) would not fit' : '',
               preview.droppedAttachments ? preview.droppedAttachments + ' attachment(s) would be removed entirely (over the 20-per-item limit)' : '',
               preview.droppedServiceRecords ? preview.droppedServiceRecords + ' service record(s) would be removed (over the 500-per-item limit)' : '',
               preview.strippedAttachments ? preview.strippedAttachments + ' attachment file(s) would lose their content (kept as name-only records)' : '']
              .filter(Boolean).join('; ') + '. Download a backup and remove large attachments first if that matters.']);
          if (preview.keptDeletedItems || preview.keptDeletedReminders)
            rows.push(['Previously deleted', [preview.keptDeletedItems ? preview.keptDeletedItems + ' item(s)' : '',
              preview.keptDeletedReminders ? preview.keptDeletedReminders + ' reminder(s)' : ''].filter(Boolean).join(' and ') +
              ' in this backup were deleted after it was made and will stay deleted if you Merge. Replace would bring them back.']);
          const unlistedText = (rooms, categories) => [rooms ? rooms + ' room name(s)' : '',
            categories ? categories + ' category name(s)' : ''].filter(Boolean).join(' and ');
          if (v.unlistedRooms || v.unlistedCategories || preview.unlistedRooms || preview.unlistedCategories)
            rows.push(['Room/category limit warning',
              [(v.unlistedRooms || v.unlistedCategories) ? 'Replace: ' + unlistedText(v.unlistedRooms, v.unlistedCategories) + ' would be over the 200-entry list limit.' : '',
               (preview.unlistedRooms || preview.unlistedCategories) ? 'Merge: ' + unlistedText(preview.unlistedRooms, preview.unlistedCategories) + ' would be over the 200-entry list limit.' : '']
              .filter(Boolean).join(' ') +
              ' Extra names stay on their items, but cannot be renamed or removed in Settings until the list is back under the limit.']);
          const quota = C.restoreQuotaPreview(state, v.state);
          if (quota.replaceOverQuota || quota.mergeOverQuota) {
            const mb = n => (n / 1048576).toFixed(1) + ' MB';
            rows.push(['Storage warning', 'Restoring also keeps a safety backup of your current data, so it needs about ' +
              [quota.replaceOverQuota ? mb(quota.replacePeakChars) + ' for Replace' : '',
               quota.mergeOverQuota ? mb(quota.mergePeakChars) + ' for Merge' : ''].filter(Boolean).join(' and ') +
              ' of local storage, near or over the usual limit. It may be stopped to protect your data — download a backup and remove large attachments first.']);
          }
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
      trackOperation(file.text()).then(text => {
        let items; try { items = C.parseCSV(text); } catch (e) { toast(e.message, true); return; }
        if (!items.length) { toast('No valid items found in that CSV.', true); return; }
        if (state.items.length + items.length > C.LIMITS.items) { toast('That CSV would exceed the ' + C.LIMITS.items + '-item limit, so nothing was imported.', true); return; }
        openModal('Add items from spreadsheet — preview', (body, entry) => {
          body.appendChild(el('p', '', items.length + ' items will be added to your current ' + state.items.length + ' items. Spreadsheets carry item details only — no photos, documents or service history. Dates are read as YYYY-MM-DD, MM/DD/YYYY (or DD/MM/YYYY when the first number is over 12), DD.MM.YYYY or YYYY/MM/DD.'));
          const csvPreview = C.mergePreview(state, { ...C.emptyState(), items });
          if (csvPreview.unlistedRooms || csvPreview.unlistedCategories)
            body.appendChild(el('p', 'muted', 'Room/category limit warning: ' +
              [csvPreview.unlistedRooms ? csvPreview.unlistedRooms + ' room name(s)' : '',
               csvPreview.unlistedCategories ? csvPreview.unlistedCategories + ' category name(s)' : ''].filter(Boolean).join(' and ') +
              ' would be over the 200-entry list limit. Extra names stay on their items, but cannot be renamed or removed in Settings until the list is back under the limit.'));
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
      if (!modalStack.length && pendingExternal) later(applyPendingExternal, 0);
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
        if (!existing && state.items.length >= C.LIMITS.items) { toast('HomeForge holds at most ' + C.LIMITS.items + ' items. Delete an item or download a backup before adding more — nothing was added.', true); return; }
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

  // After an Undo restores a service record/attachment, the item sheet
  // that is still open shows the pre-Undo state (the delete already
  // reopened it without the record), so reopen it. Only when that
  // sheet is the top dialog — never disturb a different open form —
  // or when no dialog is open at all.
  function refreshOpenItemSheet(id) {
    const top = modalStack[modalStack.length - 1];
    if (!top) { openItem(id); return; }
    if (top.itemId === id) { top.close(); openItem(id); }
  }
  function openItem(id) {
    const item = state.items.find(i => i.id === id);
    if (!item) { toast('That item no longer exists.', true); return; }
    openModal(item.name, (body, entry) => {
      entry.itemId = id;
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
            const prevUpdatedAt = it.updatedAt, prevTombstones = it.deletedService;
            const deletedAt = new Date().toISOString();
            it.service = it.service.filter(x => x.id !== s.id); it.updatedAt = deletedAt;
            // Tombstone: merging an older backup must not resurrect it.
            it.deletedService = (it.deletedService || []).filter(t => t.id !== s.id)
              .concat({ id: s.id, deletedAt });
            if (!save()) { it.service.splice(idx, 0, s); it.deletedService = prevTombstones; it.updatedAt = prevUpdatedAt; return; }
            render(); refresh();
            toast('Service record deleted.', false, 'Undo', () => {
              const x = state.items.find(i => i.id === id); if (!x) return;
              const prevUndoUpdatedAt = x.updatedAt, prevUndoTombstones = x.deletedService;
              x.service.splice(Math.min(idx, x.service.length), 0, s);
              x.deletedService = (x.deletedService || []).filter(t => t.id !== s.id);
              x.updatedAt = new Date().toISOString();
              if (save()) { render(); refreshOpenItemSheet(id); }
              else { x.service = x.service.filter(y => y.id !== s.id); x.deletedService = prevUndoTombstones; x.updatedAt = prevUndoUpdatedAt; render(); }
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
            const open = el('button', 'btn small ghost', 'Open'); open.type = 'button';
            open.addEventListener('click', () => openAttachment(a));
            actions.appendChild(open);
          }
          const del = el('button', 'btn small ghost', 'Delete'); del.type = 'button';
          del.addEventListener('click', () => confirmDialog('Delete attachment?', a.name + ' will be removed from this item. You can undo straight after.', () => {
            const it = state.items.find(i => i.id === id);
            const idx = it.attachments.findIndex(x => x.id === a.id);
            const prevUpdatedAt = it.updatedAt, prevTombstones = it.deletedAttachments;
            const deletedAt = new Date().toISOString();
            it.attachments = it.attachments.filter(x => x.id !== a.id);
            // Deleting an attachment is an edit like any other: bump
            // updatedAt (it was missing) and leave a tombstone so
            // merging an older backup cannot resurrect the file.
            it.updatedAt = deletedAt;
            it.deletedAttachments = (it.deletedAttachments || []).filter(t => t.id !== a.id)
              .concat({ id: a.id, deletedAt });
            if (!save()) { it.attachments.splice(idx, 0, a); it.deletedAttachments = prevTombstones; it.updatedAt = prevUpdatedAt; return; }
            render(); refresh();
            toast('Attachment deleted.', false, 'Undo', () => {
              const x = state.items.find(i => i.id === id); if (!x) return;
              const prevUndoUpdatedAt = x.updatedAt, prevUndoTombstones = x.deletedAttachments;
              x.attachments.splice(Math.min(idx, x.attachments.length), 0, a);
              x.deletedAttachments = (x.deletedAttachments || []).filter(t => t.id !== a.id);
              x.updatedAt = new Date().toISOString();
              if (save()) { render(); refreshOpenItemSheet(id); }
              else { x.attachments = x.attachments.filter(y => y.id !== a.id); x.deletedAttachments = prevUndoTombstones; x.updatedAt = prevUndoUpdatedAt; render(); }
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
        if (state.items.length >= C.LIMITS.items) { toast('HomeForge holds at most ' + C.LIMITS.items + ' items, so this item was not duplicated.', true); return; }
        const copy = C.sanitizeItem({ ...JSON.parse(JSON.stringify(item)), id: C.uid('item'), name: item.name + ' (copy)', serial: '', deletedService: [], deletedAttachments: [], updatedAt: new Date().toISOString() }, { chars: 0 });
        const beforeDup = state; state = C.sanitizeState({ ...state, items: [copy].concat(state.items) }); if (!save()) { state = beforeDup; return; } entry.close(); render(); toast('Item duplicated.');
      });
      const del = el('button', 'btn danger', 'Delete item'); del.type = 'button';
      del.addEventListener('click', () => confirmDialog('Delete this item?', item.name + ' and its service history and attachments will be deleted. You can undo straight after.', () => {
        const idx = state.items.findIndex(i => i.id === id);
        const removed = state.items[idx];
        const linked = state.reminders.filter(r => r.itemId === id).map(r => r.id);
        const prevTombstones = state.deletedItems;
        state.items = state.items.filter(i => i.id !== id);
        state.reminders.forEach(r => { if (r.itemId === id) r.itemId = ''; });
        // Tombstone: merging an older backup must not resurrect it.
        state.deletedItems = (state.deletedItems || []).filter(t => t.id !== id)
          .concat({ id, deletedAt: new Date().toISOString() });
        if (!save()) { state.items.splice(idx, 0, removed); state.deletedItems = prevTombstones; state.reminders.forEach(r => { if (linked.includes(r.id)) r.itemId = id; }); return; }
        entry.close(); render();
        toast('Item deleted.', false, 'Undo', () => {
          const prevUpdatedAt = removed.updatedAt, prevUndoTombstones = state.deletedItems;
          state.items.splice(Math.min(idx, state.items.length), 0, removed);
          state.deletedItems = (state.deletedItems || []).filter(t => t.id !== id);
          removed.updatedAt = new Date().toISOString();
          state.reminders.forEach(r => { if (linked.includes(r.id)) r.itemId = id; });
          if (save()) render();
          else { state.items = state.items.filter(i => i.id !== id); state.deletedItems = prevUndoTombstones; removed.updatedAt = prevUpdatedAt; state.reminders.forEach(r => { if (linked.includes(r.id)) r.itemId = ''; }); render(); }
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
    const declared = (file.type || '').toLowerCase() === 'image/jpg' ? 'image/jpeg' : (file.type || '').toLowerCase();
    if (/^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/.test(declared)) return declared;
    // Empty or generic MIME (e.g. application/octet-stream from some file
    // managers) must fall back to the extension; the bytes are still
    // signature-checked in core before anything is stored.
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain' }[ext] || declared;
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
    const prevUpdatedAt = it.updatedAt;
    it.attachments.push(att); it.updatedAt = new Date().toISOString();
    if (!save()) { it.attachments = it.attachments.filter(x => x.id !== att.id); it.updatedAt = prevUpdatedAt; return; }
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
        beginOperation();
        let readerDone = false;
        const readerEnd = () => { if (!readerDone) { readerDone = true; endOperation(); } };
        reader.onerror = () => { readerEnd(); toast('Could not read that file.', true); };
        // readAsDataURL echoes the file's own MIME, which may be empty
        // ("data:;base64,...") for small photos picked with no type;
        // normalize to the resolved type so core validation can pass.
        reader.onload = () => { readerEnd(); storeAttachment(itemId, refresh, name, blobType,
          String(reader.result || '').replace(/^data:[^;,]*(;base64,)/i, 'data:' + blobType + '$1'), note); };
        reader.readAsDataURL(blob);
      };
      if (type.startsWith('image/') && type !== 'image/gif') {
        // Large phone photos are scaled down to a clear, storage-friendly
        // copy instead of being rejected outright.
        const url = URL.createObjectURL(file);
        const img = new Image();
        // Track decode/scale as a running operation from the start, so
        // Back/exit and reload warn instead of silently dropping the
        // photo while it is still being prepared (the file read that
        // follows tracks itself).
        beginOperation();
        let decodeDone = false;
        const decodeEnd = () => { if (!decodeDone) { decodeDone = true; endOperation(); } };
        img.onload = () => {
          // getContext can return null and drawImage/toBlob can throw
          // (corrupt or oversized image, canvas limits): never let the
          // exception escape, or the running-operation counter leaks
          // and Back/exit warn about a photo that is no longer coming.
          try {
            URL.revokeObjectURL(url);
            const maxSide = 1600;
            const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
            if (scale === 1 && file.size <= C.LIMITS.attachmentBytes) { decodeEnd(); readAsDataUrl(file, file.name, type, ''); return; }
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(blob => {
              decodeEnd();
              if (blob && blob.size <= C.LIMITS.attachmentBytes) {
                readAsDataUrl(blob, file.name.replace(/\.[^.]+$/, '') + '.jpg', 'image/jpeg', 'scaled-down copy; keep the original in your files');
              } else if (file.size <= C.LIMITS.attachmentBytes) readAsDataUrl(file, file.name, type, '');
              else toast('That image is too large to store even scaled down. Attach a smaller copy; keep the original in your files.', true);
            }, 'image/jpeg', 0.82);
          } catch (e) {
            decodeEnd();
            toast('That image could not be processed — it may be corrupt or too large. Attach a smaller copy; keep the original in your files.', true);
          }
        };
        img.onerror = () => { decodeEnd(); URL.revokeObjectURL(url); toast('That image could not be read — it may be corrupt.', true); };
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
      const initialDate = date.input.value;
      entry.dirty = () => !!(type.input.value || provider.input.value || cost.input.value || notes.input.value || nextDue.input.value || date.input.value !== initialDate);
      const foot = el('div', 'modal-foot');
      const cancel = el('button', 'btn ghost', 'Cancel'); cancel.type = 'button';
      cancel.addEventListener('click', () => entry.requestClose());
      const saveBtn = el('button', 'btn primary', 'Save record'); saveBtn.type = 'button';
      saveBtn.addEventListener('click', () => {
        const it = state.items.find(i => i.id === itemId); if (!it) return;
        if (date.input.value && nextDue.input.value && nextDue.input.value < date.input.value) {
          toast('The next due date is before the service date — check both dates.', true); nextDue.input.focus(); return;
        }
        if (it.service.length >= C.LIMITS.servicePerItem) { toast('This item already has ' + C.LIMITS.servicePerItem + ' service records — nothing was added.', true); return; }
        const before = state, prevUpdatedAt = it.updatedAt;
        const record = { id: C.uid('svc'), date: date.input.value, type: type.input.value || 'Service', provider: provider.input.value, cost: cost.input.value, nextDue: nextDue.input.value, notes: notes.input.value };
        it.service.push(record); it.updatedAt = new Date().toISOString();
        state = C.sanitizeState(state);
        if (!save()) { state = before; it.service = it.service.filter(x => x.id !== record.id); it.updatedAt = prevUpdatedAt; return; }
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
        if (!existing && state.reminders.length >= C.LIMITS.reminders) { toast('HomeForge holds at most ' + C.LIMITS.reminders + ' reminders. Delete a reminder before adding more — nothing was added.', true); return; }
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
      ok('guide quick start', window.HomeForgeGuide.some(s => s[0].startsWith('Quick start')));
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
    else if (settingsDirty()) guardLeave('dashboard');
    else if (view !== 'dashboard') { if (navDepth > 0) history.back(); else go('dashboard'); }
  });
  let globalDebounce = null;
  $('#globalSearch').addEventListener('input', e => {
    clearLater(globalDebounce);
    globalDebounce = later(() => { filters.query = e.target.value; if (view !== 'inventory') guardLeave('inventory'); else render(); }, 220);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modalStack.length) modalStack[modalStack.length - 1].requestClose();
  });
  window.addEventListener('popstate', e => {
    if (navDepth > 0) navDepth--;
    const next = (e.state && e.state.view) || (location.hash || '').slice(1) || 'dashboard';
    if (modalStack.length) {
      const before = modalStack.length;
      modalStack[modalStack.length - 1].requestClose();
      // Browser Back already consumed a history entry. If the modal (or
      // its discard confirmation) is still open, restore the entry so
      // view, hash and history stay in sync; if it closed, navigate.
      if (modalStack.length >= before) {
        try { history.pushState({ view }, '', '#' + view); navDepth++; } catch (err) { /* file:// */ }
        return;
      }
    }
    if (!TITLES[next] || next === view) { if (TITLES[next]) render(); return; }
    if (settingsDirty()) {
      try { history.pushState({ view }, '', '#' + view); navDepth++; } catch (err) { /* file:// */ }
      guardLeave(next);
      return;
    }
    view = next; render();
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
      // One Back path only: __arjBack covers modal, dirty Settings,
      // internal views and the root Stay/Exit dialog.
      if (window.__arjBack) window.__arjBack();
      else if (modalStack.length) modalStack[modalStack.length - 1].requestClose();
      else if (view !== 'dashboard') guardLeave('dashboard');
      else if (capApp.exitApp) capApp.exitApp();
    });
    capApp.addListener('appStateChange', s => { if (!s.isActive && unsaved) save(); });
  }
  // Multi-tab: another tab's save is loaded here instead of being
  // overwritten by this tab's stale copy on its next save.
  window.addEventListener('storage', e => {
    if (e.key === null || (e.key === KEY && !e.newValue)) {
      // Another tab cleared storage / deleted the data: load the empty
      // state instead of resurrecting this tab's stale copy on save.
      if (!lastKnownRaw) return;
      pendingExternal = C.emptyState(); pendingExternalRaw = null; pendingExternalCleared = true;
      if (modalStack.length || unsaved) {
        toast('HomeForge data was deleted in another tab. Finish or close the open dialog to load the empty data; saving here will not bring the old data back.', true);
      } else applyPendingExternal();
      return;
    }
    if (e.key !== KEY || e.newValue === lastKnownRaw) return;
    // Do not advance lastKnownRaw here: until the newer state is applied,
    // save() must keep refusing to overwrite it (deferred-apply guard).
    try { pendingExternal = parseStored(e.newValue); pendingExternalRaw = e.newValue; pendingExternalCleared = false; }
    catch (err) {
      // Unreadable data from another tab: rescue-preserve it now and
      // warn, instead of discarding it so this tab's next save would
      // silently overwrite the only copy. The baseline does not
      // advance here; save() re-checks and refuses until preserved.
      const kept = preserveCorruptBytes(e.newValue);
      toast(kept
        ? 'HomeForge data in another tab could not be read. It is preserved on this device — download it from Settings before saving here.'
        : 'HomeForge data in another tab could not be read and could not be preserved separately. Download the preserved damaged data in Settings and delete the old copies before saving here.', true);
      return;
    }
    if (modalStack.length || unsaved) {
      toast('HomeForge was changed in another tab. Finish or close the open dialog to load the newer data; saving here will not overwrite it.', true);
    } else applyPendingExternal();
  });
  // Reload / tab close must not silently drop a dirty form, unsaved
  // Settings edits or a running operation (the desktop View menu has
  // Reload on Ctrl+R). The browser shows its native leave prompt; in
  // Electron the close flow already asked Stay/Exit, and main.js lets
  // the unload through only after that approval (will-prevent-unload).
  window.addEventListener('beforeunload', e => {
    let warn = false;
    try {
      warn = inFlight > 0 || settingsDirty() ||
        modalStack.some(m => m.dirty && m.dirty());
    } catch (err) { warn = true; /* cannot tell: ask rather than lose work */ }
    if (warn) { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && unsaved) save(); });
  window.addEventListener('pagehide', () => { if (unsaved) save(); timers.forEach(clearTimeout); timers.clear(); });
  if (!isNative() && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) { // never cache the shell inside the Android app; updates must not go stale
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache unavailable */ }));
  }
  const initial = (location.hash || '').slice(1);
  if (TITLES[initial]) view = initial;
  render();
  // Capacitor keeps the splash screen up until the app hides it; do so
  // once the first screen is rendered. Absent on desktop/web/manual
  // shells, where this is a no-op.
  try {
    const splash = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SplashScreen;
    if (splash && splash.hide) { const hidden = splash.hide(); if (hidden && hidden.catch) hidden.catch(() => {}); }
  } catch (e) { /* splash plugin unavailable: nothing to hide */ }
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
  function warning() { try {
    var parts = [];
    if (inFlight > 0) parts.push("An operation is still running and will be cancelled if you exit.");
    if (modalStack.some(function (m) { return m.dirty && m.dirty(); })) parts.push("You have unsaved changes in the open form and they will be lost if you exit.");
    else if (settingsDirty()) parts.push("Your settings changes have not been saved and will be lost if you exit.");
    return parts.length ? parts.join(" ") : null;
  } catch (e) { return null; } }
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
      // Styles live in style.css classes, not inline style text: the CSP
      // is style-src 'self' with no 'unsafe-inline', so class styling
      // keeps the dialog correct regardless of CSSOM/CSP interpretation.
      backdropEl = document.createElement("div");
      backdropEl.className = "arj-exit-backdrop";
      backdropEl.setAttribute("role", "alertdialog");
      backdropEl.setAttribute("aria-modal", "true");
      backdropEl.setAttribute("aria-label", title);
      var panel = document.createElement("div");
      panel.className = "arj-exit-panel" + (RED_DOMINANT ? " arj-exit-panel-red" : "");
      var h = document.createElement("h2");
      h.className = "arj-exit-title";
      h.textContent = title;
      var p = document.createElement("p");
      p.className = "arj-exit-body";
      p.textContent = body;
      var row = document.createElement("div");
      row.className = "arj-exit-row";
      function button(label, primary) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.className = "arj-exit-btn " + (primary ? "arj-exit-btn-primary" : "arj-exit-btn-stay");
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
    // Back steps to the previous screen through history (popstate runs
    // the dirty-Settings guard), not always to the dashboard; pushing a
    // fresh dashboard entry would desync view, hash and history.
    if (view !== "dashboard") {
      if (navDepth > 0) { try { history.back(); return true; } catch (e) { /* fall through */ } }
      if (settingsDirty()) { showDiscard(function () { go("dashboard"); }); return true; }
      go("dashboard"); return true;
    }
    showExit();
    return true;
  };
})();

})();
