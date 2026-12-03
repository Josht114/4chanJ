// Quote hover: hold the mouse over a >>123 quote (or a backlink) to see that post beside the cursor.
// Posts on the page are cloned; posts that aren't (other threads, omitted replies on the board index)
// are fetched from the 4chan API. Works alongside 4chan X; backs off if 4chan X's own quote preview
// (or 4chan's built-in one) shows instead, so you never get two previews.
(() => {
  'use strict';

  const m = location.pathname.match(/^\/([a-z0-9]+)\/(?:thread\/(\d+))?/i);
  if (!m) return;
  const board = m[1];
  const threadNo = m[2] || null;

  let enabled = true;
  const readSettings = (s) => { s = s || {}; enabled = s.enabled !== false && s.quoteHover !== false; };
  chrome.storage.local.get('settings').then((st) => readSettings(st.settings));
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === 'local' && c.settings) { readSettings(c.settings.newValue); if (!enabled) hide(); }
  });

  // 4chan X draws #qp; 4chan's own extension draws #quote-preview, and sets a "wait" cursor on the
  // link while it fetches a post that isn't on the page. 4chan's own one only highlights a post that's
  // already on screen, so in that case this script shows the preview.
  const otherPreviewShowing = (link) =>
    !!document.querySelector('#qp, #quote-preview') || (link && link.style.cursor === 'wait');
  // If one of theirs turns up after ours (e.g. its fetch finished later), step aside.
  const otherWatch = new MutationObserver(() => { if (otherPreviewShowing()) hide(); });

  // ---------- what does a link point at? ----------
  function resolve(a) {
    if (a.closest('#cvh-qp, #cvh-bar')) return null;
    const href = a.getAttribute('href');
    if (!href) return null;
    let url;
    try { url = new URL(href, location.href); } catch { return null; }
    if (!/(^|\.)4chan(nel)?\.org$/.test(url.hostname)) return null;
    const pm = url.hash.match(/^#p(\d+)$/);
    const tm = url.pathname.match(/^\/([a-z0-9]+)\/thread\/(\d+)/i);
    if (tm) return { board: tm[1], thread: tm[2], no: pm ? pm[1] : tm[2] };
    if (!pm) return null;
    // Same-page "#p123": the thread is this one, or the one the link sits in (board index).
    if (url.pathname !== location.pathname) return null;
    const t = a.closest('.thread');
    const tid = t && t.id && t.id.match(/(\d+)$/);
    return { board, thread: threadNo || (tid && tid[1]) || null, no: pm[1] };
  }

  // The post itself, if it's on the page (and not one of 4chan X's inline copies or previews).
  function postOnPage(no) {
    for (const el of document.querySelectorAll(`[id="p${no}"]`)) {
      if (el.classList.contains('post') && !el.closest('.inline, .inlined, #qp, #quote-preview, #cvh-qp')) return el;
    }
    return null;
  }

  // ---------- posts from the API ----------
  const cache = new Map(); // "board/thread" -> { at, posts: Map(no -> post) | null, pending }
  async function apiPost(b, thread, no) {
    if (!thread) return null;
    const key = `${b}/${thread}`;
    let c = cache.get(key);
    const fresh = c && (c.pending || Date.now() - c.at < 30000);
    if (!fresh || (c.posts && !c.posts.has(no) && Date.now() - c.at > 5000)) {
      c = { at: Date.now(), posts: null };
      c.pending = chrome.runtime.sendMessage({ type: 'posts', board: b, no: thread })
        .then((r) => { c.posts = new Map(((r && r.posts) || []).map((p) => [String(p.no), p])); })
        .catch(() => { c.posts = new Map(); })
        .finally(() => { c.pending = null; c.at = Date.now(); });
      cache.set(key, c);
    }
    if (c.pending) await c.pending;
    return (c.posts && c.posts.get(no)) || null;
  }

  // 4chan's comment HTML, keeping only the harmless bits (links, quotes, spoilers, line breaks).
  const ALLOWED = new Set(['BR', 'WBR', 'SPAN', 'A', 'S', 'B', 'I', 'U', 'STRONG', 'EM', 'PRE', 'CODE', 'SMALL']);
  function safeComment(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html || '';
    const walk = (node) => {
      for (const el of [...node.children]) {
        if (!ALLOWED.has(el.tagName)) { el.replaceWith(document.createTextNode(el.textContent)); continue; }
        const href = el.tagName === 'A' ? el.getAttribute('href') : null;
        const cls = el.getAttribute('class');
        for (const at of [...el.attributes]) el.removeAttribute(at.name);
        if (cls) el.className = cls;
        if (href && !/^\s*javascript:/i.test(href)) {
          // API quote links are relative to the thread ("#p123") or the board ("/g/thread/…")
          el.setAttribute('href', href);
        }
        walk(el);
      }
    };
    walk(tpl.content);
    return tpl.content;
  }

  function buildPost(p, b) {
    const post = document.createElement('div');
    post.className = `post ${p.resto ? 'reply' : 'op'}`;
    const info = document.createElement('div');
    info.className = 'postInfo';
    if (p.sub) {
      const sub = document.createElement('span');
      sub.className = 'subject';
      sub.textContent = decode(p.sub);
      info.append(sub, ' ');
    }
    const nb = document.createElement('span');
    nb.className = 'nameBlock';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = decode(p.name || 'Anonymous');
    nb.appendChild(name);
    if (p.trip) { const t = document.createElement('span'); t.className = 'postertrip'; t.textContent = ` ${p.trip}`; nb.appendChild(t); }
    if (p.id) { const t = document.createElement('span'); t.className = 'posteruid'; t.textContent = ` (ID: ${p.id})`; nb.appendChild(t); }
    const dt = document.createElement('span');
    dt.className = 'dateTime';
    dt.textContent = p.now || '';
    const num = document.createElement('span');
    num.className = 'postNum';
    num.textContent = `No.${p.no}`;
    info.append(nb, ' ', dt, ' ', num);
    if (b !== board) info.append(` (/${b}/)`);
    post.appendChild(info);

    if (p.tim && p.ext && !p.filedeleted) {
      const file = document.createElement('div');
      file.className = 'file';
      const ft = document.createElement('div');
      ft.className = 'fileText';
      ft.textContent = `File: ${decode(p.filename || '')}${p.ext} (${p.w}x${p.h})`;
      const img = document.createElement('img');
      img.src = p.spoiler ? 'https://s.4cdn.org/image/spoiler.png' : `https://i.4cdn.org/${b}/${p.tim}s.jpg`;
      if (!p.spoiler && p.tn_w) { img.width = p.tn_w; img.height = p.tn_h; }
      img.className = 'cvh-qp-thumb';
      file.append(ft, img);
      post.appendChild(file);
    }

    const bq = document.createElement('blockquote');
    bq.className = 'postMessage';
    bq.appendChild(safeComment(p.com));
    post.appendChild(bq);
    return post;
  }

  const txt = document.createElement('textarea');
  function decode(s) { txt.innerHTML = s; return txt.value; }

  function notFound(no) {
    const post = document.createElement('div');
    post.className = 'post reply cvh-qp-missing';
    post.textContent = `Post No.${no} isn't available (deleted, or the thread is gone).`;
    return post;
  }

  // ---------- the floating preview ----------
  const box = document.createElement('div');
  box.id = 'cvh-qp';
  box.hidden = true;
  let current = null;
  let mx = 0;
  let my = 0;

  // Match the board theme's reply colours, so OP previews (which have no background of their own) look right.
  function themeColors() {
    const r = document.querySelector('.post.reply:not(#cvh-qp *)');
    if (!r) return;
    const cs = getComputedStyle(r);
    if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') box.style.backgroundColor = cs.backgroundColor;
    if (cs.borderRightColor) box.style.borderColor = cs.borderRightColor;
    box.style.color = cs.color;
  }

  function show(link, post) {
    current = link;
    box.textContent = '';
    for (const el of [post, ...post.querySelectorAll('[id]')]) el.removeAttribute('id');
    for (const el of post.querySelectorAll('.cvh-check-wrap')) el.remove();
    post.classList.remove('highlight', 'qphl', 'cvh-hidden', 'cvh-seen');
    box.appendChild(post);
    themeColors();
    if (!box.isConnected) document.body.appendChild(box);
    box.hidden = false;
    place();
    otherWatch.observe(document.body, { childList: true, subtree: true });
    // thumbnails load after we've placed the box; re-place once they have a size
    for (const img of post.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', place, { once: true });
  }

  function place() {
    if (box.hidden) return;
    const pad = 8;
    const gap = 16;
    const W = document.documentElement.clientWidth;
    const H = window.innerHeight;
    const onRight = mx < W / 2;
    box.style.maxWidth = `${Math.max(200, (onRight ? W - mx : mx) - gap - pad)}px`;
    box.style.left = onRight ? `${mx + gap}px` : '';
    box.style.right = onRight ? '' : `${W - mx + gap}px`;
    const h = box.offsetHeight;
    box.style.top = `${Math.min(Math.max(pad, my - Math.min(h / 2, 40)), Math.max(pad, H - pad - h))}px`;
  }

  function hide() {
    otherWatch.disconnect();
    current = null;
    box.hidden = true;
    box.textContent = '';
  }

  document.addEventListener('mouseover', async (e) => {
    if (!enabled || !e.target || !e.target.closest) return;
    const link = e.target.closest('a.quotelink, a.backlink');
    if (!link || link === current) return;
    const target = resolve(link);
    if (!target) return;
    mx = e.clientX;
    my = e.clientY;
    current = link;
    await new Promise((r) => setTimeout(r, 40)); // give 4chan X / 4chan a moment to show their own preview
    if (current !== link || otherPreviewShowing(link)) { if (current === link) current = null; return; }

    const local = target.board === board && postOnPage(target.no);
    if (local) return show(link, local.cloneNode(true));
    const p = await apiPost(target.board, target.thread, target.no);
    if (current !== link || otherPreviewShowing(link)) return; // moved away while loading
    show(link, p ? buildPost(p, target.board) : notFound(target.no));
  });

  document.addEventListener('mousemove', (e) => {
    mx = e.clientX;
    my = e.clientY;
    if (current) place();
  }, { passive: true });

  document.addEventListener('mouseout', (e) => {
    if (current && e.target.closest && e.target.closest('a.quotelink, a.backlink') === current &&
        !(e.relatedTarget && current.contains(e.relatedTarget))) hide();
  });
  document.addEventListener('mousedown', hide, true);
  window.addEventListener('blur', hide);
  window.addEventListener('scroll', () => { if (current && !current.matches(':hover')) hide(); }, { passive: true });
})();
