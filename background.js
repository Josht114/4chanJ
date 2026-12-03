// Fetches the 4chan JSON API on behalf of content scripts.
// Done here (with host_permissions) so it isn't subject to page CORS rules.

const BOARD_RE = /^[a-z0-9]{1,10}$/i;

function respond(url, sendResponse, pick) {
  fetch(url, { cache: 'no-store' })
    .then((r) => {
      if (r.status === 404) return { status: 404 };
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json().then(pick);
    })
    .then(sendResponse)
    .catch((e) => sendResponse({ error: String(e && e.message ? e.message : e) }));
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !BOARD_RE.test(msg.board || '')) return;

  if (msg.type === 'catalog') {
    respond(`https://a.4cdn.org/${msg.board}/catalog.json`, sendResponse, (pages) => {
      const ids = [];
      const files = {}; // thread no -> OP image info (used for catalog image hover)
      for (const page of pages) {
        for (const t of page.threads || []) {
          ids.push(String(t.no));
          if (t.tim && t.ext) files[t.no] = { tim: t.tim, ext: t.ext, w: t.w, h: t.h };
        }
      }
      return { ids, files };
    });
    return true;
  }

  if (msg.type === 'thread' && /^\d+$/.test(msg.no || '')) {
    respond(`https://a.4cdn.org/${msg.board}/thread/${msg.no}.json`, sendResponse, (data) => ({
      ids: (data.posts || []).map((p) => String(p.no)),
    }));
    return true;
  }
});

// Full post data for quote hover previews (posts that aren't on the page).
const POST_FIELDS = ['no', 'resto', 'now', 'name', 'trip', 'id', 'sub', 'com', 'tim', 'ext', 'filename',
  'w', 'h', 'tn_w', 'tn_h', 'spoiler', 'filedeleted'];
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'posts' || !BOARD_RE.test(msg.board || '') || !/^\d+$/.test(msg.no || '')) return;
  respond(`https://a.4cdn.org/${msg.board}/thread/${msg.no}.json`, sendResponse, (data) => ({
    posts: (data.posts || []).map((p) => {
      const o = {};
      for (const k of POST_FIELDS) if (p[k] !== undefined) o[k] = p[k];
      return o;
    }),
  }));
  return true;
});

// Drop history older than the retention period (per-thread post history would otherwise pile up).
async function prune() {
  const all = await chrome.storage.local.get(null);
  const days = (all.settings && all.settings.retentionDays) || 14;
  const cutoff = Date.now() - days * 864e5;
  const set = {};
  const remove = [];
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('seen:') && !k.startsWith('p:')) continue;
    const kept = {};
    let changed = false;
    for (const [id, ts] of Object.entries(v || {})) {
      if (ts >= cutoff) kept[id] = ts;
      else changed = true;
    }
    if (k.startsWith('p:') && !Object.keys(kept).length) remove.push(k);
    else if (changed) set[k] = kept;
  }
  if (remove.length) await chrome.storage.local.remove(remove);
  if (Object.keys(set).length) await chrome.storage.local.set(set);
}
chrome.runtime.onStartup.addListener(prune);
chrome.runtime.onInstalled.addListener(prune);
