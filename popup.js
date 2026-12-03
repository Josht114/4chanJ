const DEFAULTS = {
  enabled: true,
  mode: 'seen',
  autoRefresh: true,
  refreshSec: 60,
  postsEnabled: true,
  postMarkMode: 'auto',
  threadRefreshSec: 30,
  dimSeen: true,
  imageHover: true,
  imageExpand: true,
  quoteHover: true,
  retentionDays: 14,
};
const $ = (id) => document.getElementById(id);
const FIELDS = Object.keys(DEFAULTS);
let currentBoard = null;

async function load() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = { ...DEFAULTS, ...(settings || {}) };
  for (const k of FIELDS) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!s[k];
    else el.value = s[k];
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const m = tab && tab.url && tab.url.match(/^https:\/\/boards\.4chan(?:nel)?\.org\/([a-z0-9]+)\//i);
    if (m) {
      currentBoard = m[1];
      $('clearBoard').hidden = false;
      $('clearBoard').textContent = `Clear /${currentBoard}/`;
    }
  } catch {}
  await stats();
}

async function stats() {
  const all = await chrome.storage.local.get(null);
  let threads = 0;
  let posts = 0;
  for (const [k, v] of Object.entries(all)) {
    const n = Object.keys(v || {}).length;
    if (k.startsWith('seen:')) threads += n;
    else if (k.startsWith('p:')) posts += n;
  }
  $('stats').textContent = threads || posts
    ? `Remembering ${threads} viewed threads and ${posts} read replies.`
    : 'Nothing tracked yet.';
}

async function saveSettings() {
  const s = {};
  for (const k of FIELDS) {
    const el = $(k);
    s[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
  }
  s.refreshSec = Math.max(15, s.refreshSec || DEFAULTS.refreshSec);
  s.threadRefreshSec = Math.max(10, s.threadRefreshSec || DEFAULTS.threadRefreshSec);
  s.retentionDays = Math.min(365, Math.max(1, s.retentionDays || DEFAULTS.retentionDays));
  await chrome.storage.local.set({ settings: s });
}

for (const k of FIELDS) $(k).addEventListener('change', saveSettings);

async function clearWhere(test) {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter(test);
  if (keys.length) await chrome.storage.local.remove(keys);
  stats();
}

$('clearBoard').addEventListener('click', () => {
  if (!currentBoard) return;
  clearWhere((k) => k === `seen:${currentBoard}` || k.startsWith(`p:${currentBoard}:`));
});

$('clearAll').addEventListener('click', () => {
  if (!confirm('Forget every viewed thread and read reply on all boards?')) return;
  clearWhere((k) => k.startsWith('seen:') || k.startsWith('p:'));
});

load();
