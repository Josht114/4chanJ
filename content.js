(() => {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    // board / catalog pages
    mode: 'seen',          // 'seen' = scrolled past on screen, 'opened' = only threads you open
    autoRefresh: true,
    refreshSec: 60,
    // inside threads
    postsEnabled: true,
    postMarkMode: 'auto',  // 'auto' = on screen ~1s, 'manual' = only via the checkbox on each reply
    threadRefreshSec: 30,
    // shared
    dimSeen: true,
    retentionDays: 14,
  };
  const IDLE_MS = 6000;   // don't reload if the user did something this recently

  const m = location.pathname.match(/^\/([a-z0-9]+)\/(?:thread\/(\d+))?/i);
  if (!m) return;
  const board = m[1];
  const threadNo = m[2] || null;
  const onThread = !!threadNo;

  // Thread pages track replies; board/catalog pages track threads.
  const KEY = onThread ? `p:${board}:${threadNo}` : `seen:${board}`;
  const SEEN_DELAY_MS = onThread ? 1000 : 1500;
  const NOUN = onThread ? 'read posts' : 'viewed';

  let settings = { ...DEFAULTS };
  let seen = {};           // id -> timestamp viewed
  let pending = {};        // marks not yet written to storage
  let hideSet = new Set(); // seen before this page load -> hidden
  const known = new Set(); // ids present on the page
  const els = new Map();   // id -> [{ t: element to hide, cb: read checkbox or null }]

  const active = () => settings.enabled && (!onThread || settings.postsEnabled);

  // ---------- storage ----------
  async function mergeSave(key, add) {
    // merge so multiple open tabs don't overwrite each other
    const st = await chrome.storage.local.get(key);
    const cutoff = Date.now() - settings.retentionDays * 864e5;
    const merged = {};
    for (const [k, v] of Object.entries({ ...(st[key] || {}), ...add })) if (v >= cutoff) merged[k] = v;
    await chrome.storage.local.set({ [key]: merged });
  }

  let saveTimer = null;
  let dirty = false;
  function queueSave() {
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 150);
  }
  function markSeen(no) {
    if (seen[no]) return false;
    seen[no] = pending[no] = Date.now();
    queueSave();
    return true;
  }
  function unmark(no) {
    if (!seen[no]) return;
    delete seen[no];
    delete pending[no];
    hideSet.delete(no);
    queueSave();
    applyState(no);
  }
  // Writes in a single storage call that starts immediately, so it still lands when
  // the page is being refreshed or closed. `seen` already contains other tabs' marks
  // (kept in sync by storage.onChanged), so writing it whole doesn't lose anything.
  function save() {
    clearTimeout(saveTimer);
    if (!dirty) return Promise.resolve();
    dirty = false;
    pending = {};
    const cutoff = Date.now() - settings.retentionDays * 864e5;
    const out = {};
    for (const [k, v] of Object.entries(seen)) if (v >= cutoff) out[k] = v;
    return chrome.storage.local.set({ [KEY]: out });
  }

  // Inside a thread, reading a reply means everything above it has been read too.
  function markReadUpTo(no) {
    const n = Number(no);
    const changed = [];
    for (const k of known) {
      if (Number(k) <= n && markSeen(k)) changed.push(k);
    }
    if (markSeen(no)) changed.push(no);
    for (const k of changed) {
      applyState(k);
      const t = document.querySelector(`[data-cvh-obs="${k}"]`);
      if (t) io.unobserve(t);
      clearTimeout(obsTimers.get(k));
      obsTimers.delete(k);
    }
    return changed.length > 0;
  }

  // ---------- finding items on the page ----------
  function findItems() {
    const out = [];
    if (onThread) {
      for (const el of document.querySelectorAll('.thread .postContainer.replyContainer')) {
        if (el.closest('.inline, .inlined, #qp, .dialog')) continue; // 4chan X inline quotes / previews
        const idm = el.id && el.id.match(/(\d+)$/);                   // "pc123"
        if (idm) out.push({ no: idm[1], el, hideEl: el, obsEl: el });
      }
    } else {
      for (const el of document.querySelectorAll('.thread, .catalog-thread')) {
        // keep only the outermost match (4chan X nests some containers)
        if (el.parentElement && el.parentElement.closest('.thread, .catalog-thread')) continue;
        if (el.closest('#cvh-bar, #qr, .dialog')) continue;
        const no = boardThreadId(el);
        if (!no) continue;
        out.push({
          no,
          el,
          hideEl: el.closest('.catalog-container') || el,
          obsEl: el.querySelector('.opContainer, .op') || el,
        });
      }
    }
    return out;
  }

  function boardThreadId(el) {
    if (el.dataset.cvhNo) return el.dataset.cvhNo;
    let no = null;
    const idm = el.id && el.id.match(/(\d+)$/);            // "t123" (index / 4chan X) or "thread-123" (native catalog)
    if (idm) no = idm[1];
    if (!no) {
      const full = el.getAttribute('data-full-i-d') || el.dataset.fullID;  // 4chan X "board.123"
      if (full) no = full.split('.').pop();
    }
    if (!no) {
      const a = el.querySelector('a[href*="/thread/"]');
      const h = a && a.getAttribute('href').match(/\/thread\/(\d+)/);
      if (h) no = h[1];
    }
    if (no) el.dataset.cvhNo = no;
    return no;
  }

  function applyState(no) {
    for (const { t, cb } of els.get(no) || []) {
      t.classList.toggle('cvh-hidden', hideSet.has(no));
      t.classList.toggle('cvh-seen', !!seen[no]);
      if (cb) cb.checked = !!seen[no];
    }
  }

  // Catalog (native or 4chan X): only opening a thread counts — you look over / hover the whole grid.
  const isCatalog = () => /\/catalog\b/.test(location.pathname) || location.hash.includes('catalog') ||
    !!document.querySelector('#threads > .thread, .catalog-thread');
  const autoMarking = () => (onThread
    ? settings.postMarkMode !== 'manual'
    : settings.mode === 'seen' && !isCatalog());

  // "read" checkbox in each reply's header line
  function readCheckbox(it) {
    const info = it.el.querySelector('.postInfo');
    if (!info) return null;
    let cb = info.querySelector(':scope > .cvh-check-wrap > .cvh-check');
    if (cb) return cb;
    const label = document.createElement('label');
    label.className = 'cvh-check-wrap';
    label.title = 'Mark as read (also marks every reply above it)';
    cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'cvh-check';
    cb.dataset.no = it.no;
    label.append(cb, 'read');
    info.appendChild(label);
    return cb;
  }

  function processAll() {
    els.clear();
    for (const it of findItems()) {
      known.add(it.no);
      if (!els.has(it.no)) els.set(it.no, []);
      els.get(it.no).push({ t: it.hideEl, cb: onThread ? readCheckbox(it) : null });
      applyState(it.no);
      const watch = active() && autoMarking();
      if (watch && !seen[it.no] && !it.el.dataset.cvhWatched) {
        it.el.dataset.cvhWatched = '1';
        it.obsEl.dataset.cvhObs = it.no;
        io.observe(it.obsEl);
      }
    }
    updateBar();
  }

  function unwatchAll() {
    for (const el of document.querySelectorAll('[data-cvh-obs]')) { io.unobserve(el); delete el.dataset.cvhObs; }
    for (const el of document.querySelectorAll('[data-cvh-watched]')) delete el.dataset.cvhWatched;
  }

  // ---------- "seen on screen" detection ----------
  const obsTimers = new Map();
  const onScreen = new Set();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const no = e.target.dataset.cvhObs;
      const visible = e.isIntersecting &&
        (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= window.innerHeight * 0.4);
      if (visible) {
        onScreen.add(no);
        armSeenTimer(no, e.target);
      } else {
        onScreen.delete(no);
        clearTimeout(obsTimers.get(no));
        obsTimers.delete(no);
      }
    }
  }, { threshold: [0, 0.25, 0.5, 0.75, 1] });

  function armSeenTimer(no, target) {
    if (obsTimers.has(no) || seen[no] || !active() || !autoMarking()) return;
    if (document.visibilityState !== 'visible') return;
    obsTimers.set(no, setTimeout(() => {
      obsTimers.delete(no);
      if (document.visibilityState !== 'visible' || !onScreen.has(no)) return;
      if (onThread) {
        if (markReadUpTo(no)) updateBar();
      } else if (markSeen(no)) {
        applyState(no);
        if (target) io.unobserve(target);
        updateBar();
      }
    }, SEEN_DELAY_MS));
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      for (const no of onScreen) armSeenTimer(no, document.querySelector(`[data-cvh-obs="${no}"]`));
      // The only time we reload on our own: the moment you come back to the tab.
      returnedAt = Date.now();
      if (needsReload && !isBusy(true)) doReload();
      else check(true);
    } else {
      save();
    }
  });

  // Thread pages: ticking a reply's checkbox marks it (and everything above) read; unticking un-marks it.
  if (onThread) {
    document.addEventListener('change', (e) => {
      const cb = e.target;
      if (!cb.classList || !cb.classList.contains('cvh-check') || !active()) return;
      const no = cb.dataset.no;
      if (cb.checked) markReadUpTo(no);
      else unmark(no);
      applyState(no);
      updateBar();
    });
  }

  // Board pages: opening a thread (click, middle-click, ctrl-click) always counts as viewed.
  if (!onThread) {
    const onLinkClick = (e) => {
      const a = e.target.closest && e.target.closest('a[href*="/thread/"]');
      if (!a || !settings.enabled) return;
      const h = a.getAttribute('href').match(/\/thread\/(\d+)/);
      if (h && markSeen(h[1])) { applyState(h[1]); save(); updateBar(); }
    };
    document.addEventListener('click', onLinkClick, true);
    document.addEventListener('auxclick', onLinkClick, true);
  }

  // ---------- user activity (so we don't reload under you) ----------
  let lastActivity = 0;
  let returnedAt = 0; // when you last switched back to this tab
  for (const ev of ['keydown', 'mousedown', 'wheel', 'touchstart']) {
    window.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true, capture: true });
  }

  // onReturn: you just switched back to the tab, so recent scrolling/clicking elsewhere doesn't count.
  function isBusy(onReturn) {
    const ae = document.activeElement;
    if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return true;
    for (const ta of document.querySelectorAll('textarea')) if (ta.value.trim()) return true; // QR draft
    const sel = window.getSelection();
    if (sel && sel.toString()) return true;
    if (!onReturn && document.visibilityState === 'visible' && Date.now() - lastActivity < IDLE_MS) return true;
    return false;
  }

  // ---------- auto refresh ----------
  let refreshTimer = null;
  let nextCheckAt = 0;
  let statusText = '';
  let needsReload = false;
  let newCount = 0;
  let stopped = false;
  let baseline = null;          // board: thread ids that existed when we started watching
  let prevMissing = new Set();  // thread page: posts missing from the DOM on the last check

  const refreshOn = () => active() && !stopped &&
    (onThread ? settings.threadRefreshSec > 0 : settings.autoRefresh);

  // Checks for new threads/replies. It never reloads a tab you're looking at: a reload waits until
  // you next come back to the tab (onReturn), so the page never changes under you.
  async function check(onReturn) {
    clearTimeout(refreshTimer);
    if (refreshOn()) {
      let res;
      try {
        res = await chrome.runtime.sendMessage(
          onThread ? { type: 'thread', board, no: threadNo } : { type: 'catalog', board });
      } catch (e) {
        res = { error: String(e) };
      }
      statusText = '';
      if (res && res.status === 404) {
        stopped = true;
        statusText = 'Thread is gone (404)';
      } else if (res && res.ids) {
        if (onThread) {
          // Posts in the API but not on the page. 4chan X's (or 4chan's own) updater usually
          // inserts them without a reload, so only reload if they're still missing next check.
          const missing = res.ids.filter((n) => n !== threadNo && !known.has(n));
          const stillMissing = missing.filter((n) => prevMissing.has(n));
          prevMissing = new Set(missing);
          newCount = missing.length;
          if (stillMissing.length) needsReload = true;
        } else if (!baseline) {
          baseline = new Set([...res.ids, ...known]);
        } else {
          const fresh = res.ids.filter((n) => !baseline.has(n) && !known.has(n) && !seen[n]);
          newCount = fresh.length;
          if (newCount) needsReload = true;
        }
        // (only if the check came back quickly, so the page doesn't change once you've started reading)
        if (needsReload && onReturn === true && document.visibilityState === 'visible' &&
            Date.now() - returnedAt < 3000 && !isBusy(true)) {
          return doReload();
        }
      } else {
        statusText = 'API error';
      }
    }
    schedule();
  }

  function schedule() {
    clearTimeout(refreshTimer);
    if (!refreshOn()) { nextCheckAt = 0; updateBar(); return; }
    const base = onThread ? Math.max(10, settings.threadRefreshSec) : Math.max(15, settings.refreshSec);
    const ms = base * 1000;
    nextCheckAt = Date.now() + ms;
    refreshTimer = setTimeout(check, ms);
    updateBar();
  }

  async function doReload() {
    statusText = newCount ? `${newCount} new — reloading…` : 'Reloading…';
    updateBar();
    await save();
    try { sessionStorage.setItem('cvh-reloaded', '1'); } catch {}
    location.reload();
  }

  // ---------- status bar ----------
  const bar = document.createElement('div');
  bar.id = 'cvh-bar';
  bar.innerHTML =
    '<span class="cvh-status"></span>' +
    '<button type="button" data-act="toggle" title="Show/hide what you have already viewed"></button>' +
    '<button type="button" data-act="top" title="Scroll to top">▲</button>' +
    '<button type="button" data-act="bottom" title="Scroll to bottom">▼</button>' +
    '<button type="button" data-act="refresh" title="Reload now">⟳</button>' +
    '<button type="button" data-act="settings" title="Settings">⚙</button>' +
    '<button type="button" data-act="min" title="Minimise">–</button>' +
    '<div id="cvh-panel" hidden></div>';
  const statusEl = bar.querySelector('.cvh-status');
  const toggleBtn = bar.querySelector('[data-act="toggle"]');

  // Settings panel: the choice that matters on this kind of page.
  const panel = bar.querySelector('#cvh-panel');
  const PANEL = onThread
    ? { key: 'postMarkMode', title: 'Mark replies as read',
        options: [['auto', 'Automatically (after ~1s on screen)'], ['manual', 'Manually (tick the checkbox)']] }
    : { key: 'mode', title: 'Count a thread as viewed when',
        options: [['seen', 'I scroll past it (board index only)'], ['opened', 'I open it']] };
  const panelTitle = document.createElement('div');
  panelTitle.className = 'cvh-panel-title';
  panelTitle.textContent = PANEL.title;
  panel.appendChild(panelTitle);
  for (const [value, text] of PANEL.options) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'cvh-panel-opt';
    radio.value = value;
    label.append(radio, text);
    panel.appendChild(label);
  }
  function syncPanel() {
    for (const r of panel.querySelectorAll('input[type=radio]')) r.checked = settings[PANEL.key] === r.value;
  }
  panel.addEventListener('change', async (e) => {
    if (e.target.type !== 'radio') return;
    const st = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...DEFAULTS, ...(st.settings || {}), [PANEL.key]: e.target.value } });
  });
  document.addEventListener('click', (e) => { if (!bar.contains(e.target)) panel.hidden = true; });

  bar.addEventListener('click', (e) => {
    const act = e.target.dataset && e.target.dataset.act;
    if (act === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (act === 'bottom') {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    } else if (act === 'settings') {
      syncPanel();
      panel.hidden = !panel.hidden;
    } else if (act === 'toggle') {
      document.body.classList.toggle('cvh-show-hidden');
      try { sessionStorage.setItem('cvh-show-hidden', document.body.classList.contains('cvh-show-hidden') ? '1' : ''); } catch {}
      updateBar();
    } else if (act === 'refresh') {
      newCount = 0;
      doReload();
    } else if (act === 'min') {
      bar.classList.toggle('cvh-min');
      e.target.textContent = bar.classList.contains('cvh-min') ? '+' : '–';
      try { localStorage.setItem('cvh-min', bar.classList.contains('cvh-min') ? '1' : ''); } catch {}
    }
  });

  function updateBar() {
    let hidden = 0;
    for (const no of els.keys()) if (hideSet.has(no)) hidden++;
    toggleBtn.textContent = document.body.classList.contains('cvh-show-hidden')
      ? `Hide ${NOUN} (${hidden})` : `Show ${NOUN} (${hidden})`;
    let s = statusText;
    if (!s) {
      if (!refreshOn()) s = 'Auto-refresh off';
      else if (needsReload) s = `${newCount} new — reloads when you return`;
      else if (nextCheckAt) s = `Next check ${Math.max(0, Math.round((nextCheckAt - Date.now()) / 1000))}s`;
      else s = 'Watching…';
    }
    if (statusEl.textContent !== s) statusEl.textContent = s;
  }
  setInterval(updateBar, 1000);

  function applySettingsClasses() {
    document.body.classList.toggle('cvh-on', active());
    document.body.classList.toggle('cvh-dim', settings.dimSeen);
  }

  // ---------- react to settings / history changes (popup or other tabs) ----------
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      const prev = settings;
      settings = { ...DEFAULTS, ...(changes.settings.newValue || {}) };
      applySettingsClasses();
      syncPanel();
      if (prev.mode !== settings.mode || prev.postMarkMode !== settings.postMarkMode ||
          prev.postsEnabled !== settings.postsEnabled || prev.enabled !== settings.enabled) {
        unwatchAll();
        processAll();
      }
      check();
    }
    if (changes[KEY]) {
      const nv = changes[KEY].newValue || {};
      if (!Object.keys(nv).length) {
        // history cleared from the popup
        seen = {};
        pending = {};
        hideSet = new Set();
        unwatchAll();
      } else {
        seen = { ...nv, ...pending };
      }
      processAll();
    }
  });

  // ---------- watch the DOM (4chan X builds the index and inserts new posts dynamically) ----------
  let rafPending = false;
  const mo = new MutationObserver((muts) => {
    if (rafPending) return;
    if (muts.every((mu) => bar.contains(mu.target))) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; processAll(); });
  });

  // 4chan X fires this when it rebuilds its index; treat it like a fresh load.
  if (!onThread) {
    document.addEventListener('IndexRefresh', () => {
      hideSet = new Set(Object.keys(seen));
      processAll();
    });
  }

  window.addEventListener('pagehide', save);
  window.addEventListener('beforeunload', save);

  // After we reloaded a thread, jump to the first unread reply.
  function scrollToFirstUnread() {
    for (const it of findItems()) {
      if (!hideSet.has(it.no) && !seen[it.no]) {
        const header = document.querySelector('#header-bar, #boardNavMobile');
        const offset = header ? header.getBoundingClientRect().height + 8 : 8;
        window.scrollTo(0, it.el.getBoundingClientRect().top + window.scrollY - offset);
        return;
      }
    }
  }

  // ---------- init ----------
  (async () => {
    const st = await chrome.storage.local.get(['settings', KEY]);
    settings = { ...DEFAULTS, ...(st.settings || {}) };

    // Visiting a thread always counts the thread as viewed for the board/catalog view.
    if (onThread && settings.enabled) mergeSave(`seen:${board}`, { [threadNo]: Date.now() });

    const cutoff = Date.now() - settings.retentionDays * 864e5;
    for (const [k, v] of Object.entries(st[KEY] || {})) if (v >= cutoff) seen[k] = v;
    hideSet = new Set(Object.keys(seen));

    applySettingsClasses();
    try { if (sessionStorage.getItem('cvh-show-hidden')) document.body.classList.add('cvh-show-hidden'); } catch {}
    try {
      if (localStorage.getItem('cvh-min')) {
        bar.classList.add('cvh-min');
        bar.querySelector('[data-act="min"]').textContent = '+';
      }
    } catch {}
    document.body.appendChild(bar);

    processAll();
    mo.observe(document.body, { childList: true, subtree: true });

    let reloaded = false;
    try { reloaded = !!sessionStorage.getItem('cvh-reloaded'); sessionStorage.removeItem('cvh-reloaded'); } catch {}
    if (onThread && reloaded && active()) setTimeout(scrollToFirstUnread, 300);

    check(); // board: establishes the baseline immediately, then polls
  })();
})();
