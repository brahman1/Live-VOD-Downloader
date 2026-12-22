// In-page part of the extension: a small download button on what is under the pointer —
// a playing video, a video thumbnail (YouTube home, channel pages, feeds) or a large image.
// One click sends that video's link (or the image) to the app; the arrow offers the direct
// streams spotted on the page, the site session and hiding the button.
// It also collects the page links for "Download all".

// Texts: the app's language once the extension has found the app, else the browser's (i18n.js).
let TEXT = avalTexts('', navigator.language);

const MIN_WIDTH = 240;          // smaller videos (ads, previews, GIFs) get no button
const MIN_HEIGHT = 135;
const MIN_THUMB_WIDTH = 160;    // a link to a video must look like a thumbnail, not a title
const MIN_THUMB_HEIGHT = 90;
const MIN_IMAGE_WIDTH = 200;    // icons, avatars and emoji get no button
const MIN_IMAGE_HEIGHT = 150;
const INTRO_MS = 3500;          // visible this long when a page's main video first appears
const LEAVE_MS = 350;           // the button stays this long after the pointer leaves its target

const candidates = new Map();
// This page's own switches, as the extension gives them (it keeps the rest to itself).
let settings = { videoButton: true, hidden: false, useSession: false };
let currentPageUrl = '';
let hiddenForPage = false;
let pageVideo = null;           // the page's own player, on a video page
let target = null;              // { kind: 'video' | 'link' | 'image', el, url }
let leftAt = 0;
let ui = null;
let pointer = { x: -1, y: -1 };
let introUntil = 0;
let state = 'idle'; // idle | sending | done | error
let stateTimer = null;
let menuOpen = false;

const send = (message) => new Promise((resolve) => {
  try {
    chrome.runtime.sendMessage(message, (response) => resolve(chrome.runtime.lastError ? { success: false, error: 'EXTENSION_RELOADED' } : (response || { success: false })));
  } catch {
    resolve({ success: false, error: 'EXTENSION_RELOADED' });
  }
});

function isLikelyLivePage(url = window.location.href) {
  // TikTok: only a creator's own live page. /live, /live/gaming and /search/live list several
  // lives, and the app cannot record a list.
  let host = '';
  let path = '';
  try { ({ hostname: host, pathname: path } = new URL(url)); } catch { /* not an address: the tests below decide */ }
  if (/(^|\.)tiktok\.com$/.test(host)) return /^\/@[^/]+\/live\/?$/.test(path);
  return (url.includes('twitch.tv/') && !url.includes('/videos/') && !url.includes('/clip/')) ||
    (url.includes('kick.com/') && !url.includes('/video')) || url.includes('/live/');
}

function hostLabel(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

// ---------------------------------------------------------------------------
// Links to one video (thumbnails, posts): the app downloads that link
// ---------------------------------------------------------------------------

const VIDEO_LINKS = [
  [/(^|\.)youtube\.com$/, /^\/(watch|shorts\/|live\/)/],
  [/^youtu\.be$/, /^\/[\w-]{6,}/],
  [/(^|\.)twitch\.tv$/, /^\/(videos\/\d+|[\w]+\/clip\/)/],
  [/^clips\.twitch\.tv$/, /^\/[\w-]+/],
  [/(^|\.)kick\.com$/, /^\/[\w-]+\/videos\//],
  [/(^|\.)tiktok\.com$/, /^\/@[^/]+\/(video\/\d+|live\/?$)/],
  [/(^|\.)instagram\.com$/, /^\/([\w.]+\/)?(p|reel|reels|tv)\/[\w-]+/],
  [/(^|\.)(x|twitter)\.com$/, /^\/\w+\/status\/\d+\/?(video\/\d+)?$/],
  [/(^|\.)facebook\.com$/, /^\/(watch\/?|reel\/|[^/]+\/videos\/|share\/[rv]\/)/],
  [/^fb\.watch$/, /^\/\w+/],
  [/(^|\.)vimeo\.com$/, /^\/\d+/],
  [/(^|\.)dailymotion\.com$/, /^\/video\//],
];

/** The link if it opens one video or one live (not a photo, a profile or a search). */
function videoLink(href) {
  let url;
  try { url = new URL(href, document.baseURI); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname + (url.pathname === '/watch' || url.pathname === '/watch/' ? url.search : '');
  const ok = VIDEO_LINKS.some(([hosts, paths]) => hosts.test(host) && paths.test(path));
  return ok ? url.href : null;
}

const isVideoPage = () => Boolean(videoLink(window.location.href)) || isLikelyLivePage();

function bigEnough(rect, width, height) {
  return rect.width >= width && rect.height >= height;
}

/** The largest box drawn for a link: the link itself or its thumbnail inside. */
function thumbnailBox(link) {
  let best = link.getBoundingClientRect();
  for (const inner of link.querySelectorAll('img, video, picture, [style*="background-image"]')) {
    const rect = inner.getBoundingClientRect();
    if (rect.width * rect.height > best.width * best.height) best = rect;
  }
  return best;
}

/**
 * The post a video in a feed belongs to (X, Instagram, Facebook, TikTok): the closest link
 * to one video around it, without leaving the post (an ancestor much larger than the video
 * would reach the next posts).
 */
function postLinkFor(element) {
  const area = Math.max(1, element.getBoundingClientRect().width * element.getBoundingClientRect().height);
  let node = element.parentElement;
  for (let depth = 0; node && depth < 14; depth++, node = node.parentElement) {
    const rect = node.getBoundingClientRect();
    if (rect.width * rect.height > area * 6) break;
    for (const link of node.querySelectorAll('a[href]')) {
      const url = videoLink(link.getAttribute('href'));
      if (url) return url;
    }
  }
  return null;
}

/**
 * The page the app should download for the video under the button. Usually this page, but on
 * Twitch's home and directory pages the player shows another channel: take the channel link
 * found next to the video.
 */
function pageUrlFor(element) {
  const { hostname, pathname } = window.location;
  const onTwitchListing = /(^|\.)twitch\.tv$/.test(hostname) && (pathname === '/' || pathname.startsWith('/directory'));
  if (!onTwitchListing || !element) return window.location.href;
  const reserved = /^\/(directory|videos|settings|subscriptions|inventory|wallet|drops|search|downloads|jobs|p|turbo|prime)$/i;
  let node = element;
  for (let depth = 0; node && depth < 10; depth++, node = node.parentElement) {
    for (const link of node.querySelectorAll('a[href^="/"]')) {
      const path = link.getAttribute('href').split(/[?#]/)[0];
      if (/^\/[A-Za-z0-9_]{3,25}$/.test(path) && !reserved.test(path)) return `https://www.twitch.tv${path}`;
    }
  }
  return window.location.href;
}

// ---------------------------------------------------------------------------
// Images: the largest version the site offers
// ---------------------------------------------------------------------------

function largestFromSrcset(img) {
  let best = null;
  let bestWidth = 0;
  for (const part of String(img.srcset || '').split(',')) {
    const [src, size] = part.trim().split(/\s+/);
    const width = Number.parseInt(size, 10) || 0;
    if (src && width > bestWidth) { best = src; bestWidth = width; }
  }
  return best;
}

function imageUrl(img) {
  let src = largestFromSrcset(img) || img.currentSrc || img.src || '';
  try {
    const url = new URL(src, document.baseURI);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    // X serves small copies: name=orig is the uploaded image.
    if (url.hostname === 'pbs.twimg.com' && url.pathname.startsWith('/media/')) url.searchParams.set('name', 'orig');
    src = url.href;
  } catch {
    return null;
  }
  return src;
}

function imageFileName(img, url) {
  try {
    const parsed = new URL(url);
    let name = decodeURIComponent(parsed.pathname.split('/').pop() || 'image');
    const format = parsed.searchParams.get('format');
    if (format && !/\.\w{2,4}$/.test(name)) name += `.${format}`;
    return name.slice(0, 120);
  } catch {
    return (img.alt || 'image').slice(0, 80);
  }
}

// ---------------------------------------------------------------------------
// What is under the pointer
// ---------------------------------------------------------------------------

function targetAt(x, y) {
  if (x < 0 || y < 0) return null;
  let image = null;
  let videoEl = null;
  for (const element of document.elementsFromPoint(x, y)) {
    if (ui && element === ui.host) continue;
    // A thumbnail of a video (also under YouTube's hover preview): that video's link.
    const link = element.closest && element.closest('a[href]');
    if (link) {
      const url = videoLink(link.getAttribute('href'));
      if (url && url !== window.location.href && bigEnough(thumbnailBox(link), MIN_THUMB_WIDTH, MIN_THUMB_HEIGHT)) {
        return { kind: 'link', el: link, url };
      }
    }
    if (!videoEl && element.tagName === 'VIDEO' && bigEnough(element.getBoundingClientRect(), MIN_WIDTH, MIN_HEIGHT)) videoEl = element;
    if (!image && element.tagName === 'IMG' && bigEnough(element.getBoundingClientRect(), MIN_IMAGE_WIDTH, MIN_IMAGE_HEIGHT)
      && (!element.naturalWidth || element.naturalWidth >= 300)) image = element;
  }
  if (videoEl) {
    const url = videoEl === pageVideo || isVideoPage() && !postLinkFor(videoEl) ? pageUrlFor(videoEl) : (postLinkFor(videoEl) || pageUrlFor(videoEl));
    return { kind: 'video', el: videoEl, url };
  }
  if (image) {
    const url = imageUrl(image);
    if (url) return { kind: 'image', el: image, url };
  }
  return null;
}

const siteHidden = () => settings.hidden === true;
const enabled = () => settings.videoButton && !siteHidden() && !hiddenForPage;

// ---------------------------------------------------------------------------
// Settings and language: asked from the extension, which tells this page when they change.
// The page never reads the extension's storage (the pairing token is in it).
// ---------------------------------------------------------------------------

let language = null;
async function loadSettings() {
  const answer = await send({ action: 'page_settings' });
  if (!answer.success) return;
  settings = { videoButton: true, hidden: false, useSession: false, ...(answer.settings || {}) };
  if (answer.appLanguage !== language) {
    language = answer.appLanguage;
    TEXT = avalTexts(language, navigator.language);
    if (ui) { ui.host.remove(); ui = null; menuOpen = false; }
  }
  refresh();
}
loadSettings();

// ---------------------------------------------------------------------------
// The page's own player (on a video page)
// ---------------------------------------------------------------------------

function mainVideo() {
  let best = null;
  let bestArea = 0;
  for (const element of document.querySelectorAll('video')) {
    const rect = element.getBoundingClientRect();
    if (rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT) continue;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
    const area = rect.width * rect.height;
    if (area > bestArea) { best = element; bestArea = area; }
  }
  return best;
}

function reportVideoSources() {
  document.querySelectorAll('video').forEach((element) => {
    const source = element.currentSrc || element.src || element.querySelector('source')?.src;
    if (source && !source.startsWith('blob:') && !source.startsWith('data:')) send({ action: 'page_candidate', url: source });
  });
}

// ---------------------------------------------------------------------------
// The button (in a closed shadow root: the page's CSS can't reach it)
// ---------------------------------------------------------------------------

const ICON_DOWNLOAD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap { position: relative; font: 600 13px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff;
  opacity: 0; transform: translateY(-4px); transition: opacity .18s ease, transform .18s ease; pointer-events: none; }
.wrap.visible { opacity: 1; transform: none; pointer-events: auto; }
.pill { display: flex; align-items: stretch; height: 34px; border-radius: 999px; overflow: hidden;
  background: rgba(15, 18, 28, .78); backdrop-filter: blur(10px) saturate(140%); -webkit-backdrop-filter: blur(10px) saturate(140%);
  border: 1px solid rgba(255, 255, 255, .16); box-shadow: 0 6px 20px rgba(0, 0, 0, .35); }
button { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 7px; color: inherit; }
button:focus-visible { outline: 2px solid #60a5fa; outline-offset: -2px; }
.main { padding: 0 12px 0 11px; }
.main:hover, .more:hover { background: rgba(255, 255, 255, .12); }
.more { padding: 0 9px; border-left: 1px solid rgba(255, 255, 255, .16); }
svg { width: 17px; height: 17px; flex: none; }
.more svg { width: 16px; height: 16px; transition: transform .15s ease; }
.more[aria-expanded="true"] svg { transform: rotate(180deg); }
.live { width: 8px; height: 8px; border-radius: 50%; background: #ef4444; box-shadow: 0 0 0 3px rgba(239, 68, 68, .25); flex: none; }
.spin { width: 15px; height: 15px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, .35); border-top-color: #fff; animation: spin .7s linear infinite; flex: none; }
@keyframes spin { to { transform: rotate(360deg); } }
.pill.done { background: rgba(22, 128, 61, .9); border-color: rgba(134, 239, 172, .45); }
.pill.error { background: rgba(146, 64, 14, .92); border-color: rgba(253, 186, 116, .45); }
.bubble, .menu { position: absolute; right: 0; top: 40px; width: 272px; border-radius: 12px;
  background: rgba(15, 18, 28, .96); border: 1px solid rgba(255, 255, 255, .14); box-shadow: 0 12px 32px rgba(0, 0, 0, .45); }
.bubble { padding: 10px 12px; font-weight: 500; line-height: 1.4; color: #f1f5f9; }
.menu { padding: 6px; display: none; }
.menu.open { display: block; }
.item { width: 100%; padding: 9px 10px; border-radius: 8px; font-weight: 500; line-height: 1.3; justify-content: space-between; }
.item:hover, .item:focus-visible { background: rgba(255, 255, 255, .1); }
.item small { color: #94a3b8; font-weight: 500; font-size: 11px; }
.tag { font-size: 10px; font-weight: 700; color: #86efac; background: rgba(34, 197, 94, .14); padding: 3px 6px; border-radius: 999px; white-space: nowrap; }
.sep { height: 1px; margin: 5px 4px; background: rgba(255, 255, 255, .1); }
.check { display: flex; gap: 9px; align-items: flex-start; padding: 9px 10px; border-radius: 8px; cursor: pointer; font-weight: 500; line-height: 1.3; }
.check:hover { background: rgba(255, 255, 255, .06); }
.check input { margin: 1px 0 0; accent-color: #3b82f6; width: 15px; height: 15px; flex: none; }
.check small { display: block; margin-top: 3px; color: #94a3b8; font-size: 11px; }
.quiet { color: #cbd5e1; }
`;

/** Only a real click or key press of the user: an event made by the page's own script is ignored. */
const byUser = (handler) => (event) => { if (event.isTrusted) handler(event); };

function buildUi() {
  // A plain element: a name of our own could be claimed by the page (customElements.define),
  // whose code would then run when the button is made.
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `<style>${STYLE}</style>
    <div class="wrap">
      <div class="pill">
        <button class="main" type="button"></button>
        <button class="more" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="${TEXT.more}" title="${TEXT.more}">${ICON_CHEVRON}</button>
      </div>
      <div class="menu" role="menu"></div>
      <div class="bubble" role="status" hidden></div>
    </div>`;
  const parts = {
    host,
    wrap: shadow.querySelector('.wrap'),
    pill: shadow.querySelector('.pill'),
    main: shadow.querySelector('.main'),
    more: shadow.querySelector('.more'),
    menu: shadow.querySelector('.menu'),
    bubble: shadow.querySelector('.bubble'),
  };
  for (const [name, value] of Object.entries({ position: 'fixed', 'z-index': '2147483647', top: '0', left: '0', margin: '0', padding: '0', border: '0', display: 'block' })) {
    host.style.setProperty(name, value, 'important');
  }
  parts.main.addEventListener('click', byUser(() => startDownload({ mode: 'page' })));
  parts.more.addEventListener('click', byUser(() => setMenu(!menuOpen)));
  shadow.addEventListener('keydown', (event) => { if (event.key === 'Escape') { setMenu(false); parts.more.focus(); } });
  return parts;
}

function mountPoint() {
  const full = document.fullscreenElement;
  return full && target && full.contains(target.el) ? full : document.documentElement;
}

const targetIsLive = () => Boolean(target) && target.kind !== 'image' && isLikelyLivePage(target.url);

function renderMain() {
  if (!ui) return;
  const live = targetIsLive();
  const label = target?.kind === 'image' ? TEXT.downloadImage : live ? TEXT.record : TEXT.download;
  ui.pill.classList.toggle('done', state === 'done');
  ui.pill.classList.toggle('error', state === 'error');
  ui.main.disabled = state === 'sending';
  if (state === 'sending') ui.main.innerHTML = `<span class="spin"></span>${TEXT.sending}`;
  else if (state === 'done') ui.main.innerHTML = `${ICON_CHECK}${TEXT.added}`;
  else ui.main.innerHTML = live ? `<span class="live"></span>${label}` : `${ICON_DOWNLOAD}${label}`;
  ui.main.setAttribute('aria-label', `${label} — Aval`);
}

function renderMenu() {
  const live = targetIsLive();
  const kind = target?.kind || 'video';
  // Streams spotted on the page belong to the page's own player, not to a thumbnail or an image.
  const streams = kind === 'video' ? [...candidates.values()].slice(-4).reverse() : [];
  const escape = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const mainLabel = kind === 'image' ? TEXT.downloadImage : live ? TEXT.pageLive : TEXT.pageVideo;
  ui.menu.innerHTML = `
    <button class="item" type="button" role="menuitem" data-mode="page">${mainLabel}<span class="tag">${TEXT.recommended}</span></button>
    ${streams.map((candidate, index) => `<button class="item" type="button" role="menuitem" data-stream="${index}">
      <span>${TEXT.directStream} · ${escape(candidate.kind || 'video')}<br><small>${escape(hostLabel(candidate.url))}</small></span></button>`).join('')}
    ${kind === 'image' ? '' : `<div class="sep"></div>
    <label class="check"><input type="checkbox" class="cookies" ${settings.useSession ? 'checked' : ''}>
      <span>${TEXT.useSession}<small>${TEXT.useSessionHint}</small></span></label>`}
    <div class="sep"></div>
    <button class="item quiet" type="button" role="menuitem" data-hide="page">${TEXT.hideVideo}</button>
    <button class="item quiet" type="button" role="menuitem" data-hide="site">${TEXT.hideSite}<small>${escape(window.location.hostname.replace(/^www\./, ''))}</small></button>`;
  ui.menu.querySelector('[data-mode="page"]').addEventListener('click', byUser(() => startDownload({ mode: 'page' })));
  ui.menu.querySelectorAll('[data-stream]').forEach((item) => item.addEventListener('click', byUser(() => {
    startDownload({ mode: 'direct', selectedUrl: streams[Number(item.dataset.stream)].url });
  })));
  // For this site only; the extension keeps the choice and reads it itself when it sends.
  ui.menu.querySelector('.cookies')?.addEventListener('change', byUser((event) => {
    settings.useSession = event.target.checked;
    send({ action: 'set_site_session', enabled: settings.useSession });
  }));
  ui.menu.querySelector('[data-hide="page"]').addEventListener('click', byUser(() => { hiddenForPage = true; setMenu(false); refresh(); }));
  ui.menu.querySelector('[data-hide="site"]').addEventListener('click', byUser(() => {
    setMenu(false);
    send({ action: 'hide_site' });
  }));
}

function setMenu(open) {
  if (!ui) return;
  menuOpen = open;
  if (open) { renderMenu(); hideBubble(); }
  ui.menu.classList.toggle('open', open);
  ui.more.setAttribute('aria-expanded', String(open));
  if (open) ui.menu.querySelector('button')?.focus();
  refresh();
}

function showBubble(text, ms) {
  ui.bubble.textContent = text;
  ui.bubble.hidden = false;
  clearTimeout(showBubble.timer);
  if (ms) showBubble.timer = setTimeout(hideBubble, ms);
}
function hideBubble() { if (ui) ui.bubble.hidden = true; }

function setState(next, ms) {
  state = next;
  clearTimeout(stateTimer);
  if (ms) stateTimer = setTimeout(() => { state = 'idle'; hideBubble(); renderMain(); refresh(); }, ms);
  renderMain();
  refresh();
}

async function startDownload({ mode, selectedUrl }) {
  if (state === 'sending' || !target) return;
  const sent = target;
  setMenu(false);
  hideBubble();
  setState('sending');
  const response = sent.kind === 'image'
    ? await send({ action: 'download_image', url: sent.url, fileName: imageFileName(sent.el, sent.url) })
    : await send({
      action: 'download', mode, selectedUrl, pageUrl: sent.url,
      isLive: isLikelyLivePage(sent.url),
    });
  if (response.success) {
    setState('done', 3500);
    showBubble(sent.kind === 'image' ? TEXT.confirmLinkInApp : TEXT.confirmInApp, 3500);
    return;
  }
  const reason = response.error === 'APP_NOT_RUNNING' ? TEXT.appClosed
    : response.error === 'NOT_PAIRED' ? TEXT.notPaired
    : response.error === 'APP_TOO_OLD' ? TEXT.APP_TOO_OLD
    : TEXT.failed + (response.error || '?');
  setState('error', 7000);
  renderMain();
  showBubble(reason, 7000);
}

// ---------------------------------------------------------------------------
// Position and visibility, kept in sync with the target
// ---------------------------------------------------------------------------

function pointerOver(rect) {
  return pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
}

function targetBox() {
  return target.kind === 'link' ? thumbnailBox(target.el) : target.el.getBoundingClientRect();
}

/** Follows the pointer: a new target under it replaces the current one, unless the user is on the button. */
function updateTarget() {
  const busy = menuOpen || state !== 'idle' || (ui && !ui.bubble.hidden);
  const onButton = ui && ui.wrap.classList.contains('visible') && (() => {
    const r = ui.pill.getBoundingClientRect();
    return pointerOver({ left: r.left - 8, right: r.right + 8, top: r.top - 8, bottom: r.bottom + 8 });
  })();
  if (busy || onButton) return;
  const hit = targetAt(pointer.x, pointer.y);
  if (hit) {
    const same = target && target.el === hit.el && target.url === hit.url;
    if (!same) { target = hit; renderMain(); }
    leftAt = 0;
    return;
  }
  if (target && target.el !== pageVideo) {
    // Leaving a thumbnail: keep the button a moment so the pointer can reach it.
    if (!leftAt) { leftAt = Date.now(); setTimeout(schedule, LEAVE_MS + 20); }
    if (Date.now() - leftAt > LEAVE_MS) { target = pageVideo ? { kind: 'video', el: pageVideo, url: pageUrlFor(pageVideo) } : null; leftAt = 0; renderMain(); }
  }
}

function refresh() {
  if (enabled()) updateTarget();
  if (target && !target.el.isConnected) target = null;
  if (!enabled() || !target) {
    if (ui) ui.host.remove();
    if (menuOpen) menuOpen = false;
    return;
  }
  if (!ui) { ui = buildUi(); renderMain(); }
  const mount = mountPoint();
  if (ui.host.parentNode !== mount) mount.appendChild(ui.host);

  const rect = targetBox();
  const onScreen = rect.bottom > 30 && rect.top < window.innerHeight - 30 && rect.right > 0 && rect.left < window.innerWidth;
  const width = ui.pill.offsetWidth || 150;
  const inset = rect.width < 320 ? 6 : 12;
  const top = Math.max(rect.top, 0) + inset;
  const left = Math.max(Math.min(rect.right, window.innerWidth) - width - inset, rect.left + inset);
  ui.host.style.setProperty('transform', `translate(${Math.round(left)}px, ${Math.round(top)}px)`, 'important');

  const hostRect = ui.pill.getBoundingClientRect();
  const overButton = pointerOver({ left: hostRect.left - 8, right: hostRect.right + 8, top: hostRect.top - 8, bottom: hostRect.bottom + 8 });
  const intro = target.el === pageVideo && Date.now() < introUntil;
  const visible = onScreen && (pointerOver(rect) || overButton || Boolean(leftAt) || menuOpen || state !== 'idle' || !ui.bubble.hidden || intro
    || ui.host.matches(':focus-within'));
  ui.wrap.classList.toggle('visible', visible);
}

let frame = 0;
const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; refresh(); }); };

document.addEventListener('pointermove', (event) => { pointer = { x: event.clientX, y: event.clientY }; schedule(); }, { passive: true, capture: true });
document.addEventListener('pointerleave', () => { pointer = { x: -1, y: -1 }; schedule(); });
window.addEventListener('scroll', schedule, { passive: true, capture: true });
window.addEventListener('resize', schedule, { passive: true });
document.addEventListener('fullscreenchange', schedule);
document.addEventListener('pointerdown', (event) => {
  if (menuOpen && ui && !event.composedPath().includes(ui.host)) setMenu(false);
}, true);

/** On a video page, the page's own player gets the button (shown a moment when it appears). */
function findPageVideo() {
  const next = isVideoPage() ? mainVideo() : null;
  if (next !== pageVideo) {
    pageVideo = next;
    if (pageVideo) {
      introUntil = Date.now() + INTRO_MS;
      if (!target || target.kind === 'video') { target = { kind: 'video', el: pageVideo, url: pageUrlFor(pageVideo) }; renderMain(); }
    }
  }
  schedule();
  // The pill fades in once the intro is over or the pointer leaves: refresh then.
  if (pageVideo && Date.now() < introUntil) setTimeout(schedule, introUntil - Date.now() + 20);
}

function resetForNavigation() {
  currentPageUrl = window.location.href;
  candidates.clear();
  hiddenForPage = false;
  pageVideo = null;
  target = null;
  setTimeout(() => { reportVideoSources(); findPageVideo(); }, 500);
}

// ---------------------------------------------------------------------------
// "Download all": every downloadable link of the page (max 500)
// ---------------------------------------------------------------------------

function collectLinks() {
  const seen = new Set();
  const links = [];
  const push = (href, text) => {
    if (!href || links.length >= 500) return;
    let url;
    try { url = new URL(href, document.baseURI); } catch { return; }
    if (!['http:', 'https:', 'ftp:'].includes(url.protocol)) return;
    url.hash = '';
    const clean = url.toString();
    if (seen.has(clean)) return;
    seen.add(clean);
    links.push({ url: clean, text: (text || '').trim().replace(/\s+/g, ' ').slice(0, 200) });
  };
  document.querySelectorAll('a[href]').forEach(a => push(a.getAttribute('href'), a.textContent || a.title));
  document.querySelectorAll('video[src], audio[src], source[src]').forEach(el => push(el.src, ''));
  return links;
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === 'candidate_found' && request.candidate?.url && !request.candidate.url.startsWith('blob:')) {
    candidates.set(request.candidate.url, request.candidate);
    if (menuOpen) renderMenu();
  }
  if (request.action === 'settings_changed') loadSettings();
  if (request.action === 'collect_links') sendResponse(collectLinks());
});

setInterval(() => {
  if (currentPageUrl !== window.location.href) resetForNavigation();
  reportVideoSources();
  findPageVideo();
}, 1500);

resetForNavigation();
