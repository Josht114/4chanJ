// Image hover: hold the mouse over a thumbnail to see the full image (or video) beside the cursor.
// Works in threads, on the board index, and on catalog thread previews.
// Works alongside 4chan X; backs off only if 4chan X's own Image Hover (or 4chan's built-in one) is turned on.
(() => {
  'use strict';

  const m = location.pathname.match(/^\/([a-z0-9]+)\//i);
  if (!m) return;
  const board = m[1];

  let enabled = true;
  let expandEnabled = true;
  const readSettings = (s) => {
    s = s || {};
    enabled = s.enabled !== false && s.imageHover !== false;
    expandEnabled = s.enabled !== false && s.imageExpand !== false;
  };
  chrome.storage.local.get('settings').then((st) => readSettings(st.settings));
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === 'local' && c.settings) { readSettings(c.settings.newValue); if (!enabled) hide(); }
  });

  // 4chan's own built-in hover (Settings → Image hover)
  function nativeHoverOn() {
    try { return !!JSON.parse(localStorage.getItem('4chan-settings') || '{}').imageHover; } catch { return false; }
  }
  // 4chan X's Image Hover (off by default) draws #ihover; if it's showing, let it handle this one.
  const fourchanXHoverShowing = () => !!document.getElementById('ihover');

  // ---------- catalog: full-image info comes from the API (not in the page) ----------
  let files = {};
  let fetching = null;
  let lastFetch = 0;
  async function catalogFile(no) {
    if (files[no]) return files[no];
    if (!fetching && Date.now() - lastFetch > 10000) {
      lastFetch = Date.now();
      fetching = chrome.runtime.sendMessage({ type: 'catalog', board })
        .then((r) => { if (r && r.files) files = r.files; })
        .catch(() => {})
        .finally(() => { fetching = null; });
    }
    if (fetching) await fetching;
    return files[no];
  }

  // Work out what full-size file a thumbnail belongs to.
  function resolve(img) {
    if (img.closest('#cvh-hover, #cvh-bar')) return null;
    if (img.classList.contains('expandedImg') || img.classList.contains('expanded-thumb') ||
        img.classList.contains('cvh-expanded')) return null;

    // Threads and board index: <a class="fileThumb" href="full image"><img></a>
    const a = img.closest('a.fileThumb');
    if (a) {
      if (a.querySelector('.expandedImg, video, .cvh-expanded')) return null; // already expanded inline
      const href = a.getAttribute('href');
      if (!href) return null;
      const file = a.closest('.file');
      const dims = file && (file.querySelector('.fileText') || file).textContent.match(/(\d+)x(\d+)/);
      return {
        url: new URL(href, location.href).href,
        w: dims ? +dims[1] : 0,
        h: dims ? +dims[2] : 0,
        thumb: img.src,
      };
    }

    // Native catalog: <div class="thread" id="thread-123"><a href=".../thread/123"><img class="thumb"></a>
    const t = img.closest('#threads .thread, .catalog-thread');
    if (t) {
      const idm = t.id && t.id.match(/(\d+)$/);
      const link = img.closest('a[href*="/thread/"]');
      const lm = link && link.getAttribute('href').match(/\/thread\/(\d+)/);
      const no = (idm && idm[1]) || (lm && lm[1]);
      if (no) return { catalogNo: no, thumb: img.src };
    }
    return null;
  }

  // ---------- the floating preview ----------
  const box = document.createElement('div');
  box.id = 'cvh-hover';
  box.hidden = true;
  let current = null;
  let size = { w: 0, h: 0 };
  let mx = 0;
  let my = 0;

  function show(img, info) {
    current = img;
    size = { w: info.w || 0, h: info.h || 0 };
    box.textContent = '';
    box.style.backgroundImage = info.thumb ? `url("${info.thumb.replace(/"/g, '%22')}")` : '';
    const isVideo = /\.(webm|mp4)(\?|$)/i.test(info.url);
    const media = document.createElement(isVideo ? 'video' : 'img');
    if (isVideo) Object.assign(media, { muted: true, autoplay: true, loop: true, playsInline: true });
    media.addEventListener(isVideo ? 'loadedmetadata' : 'load', () => {
      if (!size.w) {
        size = { w: media.videoWidth || media.naturalWidth, h: media.videoHeight || media.naturalHeight };
        place();
      }
    });
    media.src = info.url;
    box.appendChild(media);
    if (!box.isConnected) document.body.appendChild(box);
    box.hidden = false;
    place();
  }

  function place() {
    if (box.hidden) return;
    const pad = 8;
    const gap = 24;
    const W = document.documentElement.clientWidth;
    const H = window.innerHeight;
    const spaceR = W - mx - gap - pad;
    const spaceL = mx - gap - pad;
    const onRight = spaceR >= spaceL;
    let w = size.w || 320;
    let h = size.h || 320;
    const s = Math.min(1, Math.max(spaceR, spaceL) / w, (H - pad * 2) / h);
    w = Math.round(w * s);
    h = Math.round(h * s);
    box.style.width = `${w}px`;
    box.style.height = `${h}px`;
    box.style.left = `${onRight ? mx + gap : mx - gap - w}px`;
    box.style.top = `${Math.min(Math.max(pad, my - h / 2), H - pad - h)}px`;
  }

  function hide() {
    current = null;
    box.hidden = true;
    box.textContent = ''; // stops video playback / pending downloads
  }

  document.addEventListener('mouseover', async (e) => {
    if (!enabled || !e.target || e.target.tagName !== 'IMG' || e.target === current) return;
    if (nativeHoverOn()) return;
    const img = e.target;
    let info = resolve(img);
    if (!info) return;
    mx = e.clientX;
    my = e.clientY;
    current = img;
    await new Promise((r) => setTimeout(r, 40)); // give 4chan X a moment to show its own preview
    if (current !== img || fourchanXHoverShowing()) { if (current === img) current = null; return; }
    if (info.catalogNo) {
      const f = await catalogFile(info.catalogNo);
      if (current !== img || !f) return; // moved away while loading, or no image
      info = { url: `https://i.4cdn.org/${board}/${f.tim}${f.ext}`, w: f.w, h: f.h, thumb: img.src };
    }
    show(img, info);
  });

  document.addEventListener('mousemove', (e) => {
    mx = e.clientX;
    my = e.clientY;
    if (current) place();
  }, { passive: true });

  document.addEventListener('mouseout', (e) => { if (current && e.target === current) hide(); });
  document.addEventListener('mousedown', hide, true); // clicking expands / opens the thread
  window.addEventListener('blur', hide);
  window.addEventListener('scroll', () => { if (current && !current.matches(':hover')) hide(); }, { passive: true });

  // ---------- click a thumbnail to expand it in place (instead of opening a new tab) ----------
  function collapse(a) {
    for (const el of a.querySelectorAll(':scope > .cvh-expanded, :scope > .cvh-close')) el.remove();
    a.classList.remove('cvh-open', 'cvh-loading');
    // if the big image pushed the post's top off screen, bring it back
    const post = a.closest('.postContainer') || a;
    if (post.getBoundingClientRect().top < 0) post.scrollIntoView();
  }

  function expand(a) {
    const url = a.href;
    const isVideo = /\.(webm|mp4)(\?|$)/i.test(url);
    const el = document.createElement(isVideo ? 'video' : 'img');
    el.className = 'cvh-expanded';
    if (isVideo) Object.assign(el, { controls: true, autoplay: true, loop: true });
    // fit the width of the page from where the image starts
    const room = document.documentElement.clientWidth - a.getBoundingClientRect().left - 24;
    el.style.maxWidth = `${Math.max(200, room)}px`;
    // keep the thumbnail showing until the full file has loaded
    a.classList.add('cvh-loading');
    el.addEventListener(isVideo ? 'loadeddata' : 'load', () => {
      a.classList.remove('cvh-loading');
      a.classList.add('cvh-open');
    }, { once: true });
    el.addEventListener('error', () => collapse(a), { once: true });
    el.src = url;
    if (isVideo) {
      const close = document.createElement('span');
      close.className = 'cvh-close';
      close.textContent = '✕ close';
      a.appendChild(close);
    }
    a.appendChild(el);
  }

  // Runs after 4chan's and 4chan X's own handlers (window is last in the bubble path):
  // if either already expanded the image, the click is defaultPrevented and we leave it alone.
  window.addEventListener('click', (e) => {
    if (!expandEnabled || e.defaultPrevented || e.button !== 0) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // keep "open in new tab" shortcuts
    const a = e.target.closest && e.target.closest('a.fileThumb');
    if (!a || a.closest('#qp, #cvh-hover')) return;
    e.preventDefault();
    if (e.target.tagName === 'VIDEO') return; // let the video's own controls work
    if (a.querySelector(':scope > .cvh-expanded')) collapse(a);
    else expand(a);
  });
})();
