// In-page part of the extension: a small download button attached to the page's main video,
// shown when the pointer is over the video. One click sends the page to the app; the arrow
// offers the direct streams spotted on the page, the site session and hiding the button.
// It also collects the page links for "Download all".

const FR = (navigator.language || '').toLowerCase().startsWith('fr');
const TEXT = FR ? {
  download: 'Télécharger',
  record: 'Enregistrer',
  more: 'Plus de choix',
  sending: 'Envoi…',
  added: 'Ajouté à l’app',
  pageVideo: 'Vidéo de la page',
  pageLive: 'Live de la page',
  recommended: 'recommandé',
  directStream: 'Flux direct',
  useSession: 'Utiliser ma session sur ce site',
  useSessionHint: 'Pour le contenu réservé aux abonnés ou aux membres.',
  hideVideo: 'Masquer pour cette vidéo',
  hideSite: 'Masquer sur ce site',
  appClosed: 'Ouvrez Live & VOD Downloader, puis réessayez.',
  notPaired: 'Extension non associée : cliquez sur son icône et entrez le code affiché dans l’app.',
  failed: 'Échec de l’envoi : ',
  confirmInApp: 'Choisissez la qualité dans l’app.',
} : {
  download: 'Download',
  record: 'Record',
  more: 'More choices',
  sending: 'Sending…',
  added: 'Added to the app',
  pageVideo: 'Video of this page',
  pageLive: 'Live of this page',
  recommended: 'recommended',
  directStream: 'Direct stream',
  useSession: 'Use my session on this site',
  useSessionHint: 'For subscriber-only or members-only content.',
  hideVideo: 'Hide for this video',
  hideSite: 'Hide on this site',
  appClosed: 'Open Live & VOD Downloader, then try again.',
  notPaired: 'Extension not paired: click its icon and enter the code shown in the app.',
  failed: 'Could not send: ',
  confirmInApp: 'Pick the quality in the app.',
};

const MIN_WIDTH = 240;   // smaller videos (ads, previews, GIFs) get no button
const MIN_HEIGHT = 135;
const INTRO_MS = 3500;   // visible this long when a video first appears

const candidates = new Map();
let settings = { videoButton: true, sendCookies: false, hiddenSites: [] };
let currentPageUrl = '';
let hiddenForPage = false;
let video = null;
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
  return (url.includes('twitch.tv/') && !url.includes('/videos/') && !url.includes('/clip/')) ||
    (url.includes('kick.com/') && !url.includes('/video')) ||
    (url.includes('tiktok.com/') && url.includes('/live')) || url.includes('/live/');
}

function hostLabel(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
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

const siteHidden = () => settings.hiddenSites.includes(window.location.hostname);
const enabled = () => settings.videoButton && !siteHidden() && !hiddenForPage;

// ---------------------------------------------------------------------------
// Settings (shared with the popup through chrome.storage)
// ---------------------------------------------------------------------------

function applySettings(stored) {
  settings = { videoButton: true, sendCookies: false, hiddenSites: [], ...(stored || {}) };
  if (!Array.isArray(settings.hiddenSites)) settings.hiddenSites = [];
  refresh();
}
chrome.storage.local.get('settings').then(({ settings: stored }) => applySettings(stored)).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) applySettings(changes.settings.newValue);
});

// ---------------------------------------------------------------------------
// Which video gets the button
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

function buildUi() {
  const host = document.createElement('lvdl-video-button');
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
  parts.main.addEventListener('click', () => startDownload({ mode: 'page' }));
  parts.more.addEventListener('click', () => setMenu(!menuOpen));
  shadow.addEventListener('keydown', (event) => { if (event.key === 'Escape') { setMenu(false); parts.more.focus(); } });
  return parts;
}

function mountPoint() {
  const full = document.fullscreenElement;
  return full && video && full.contains(video) ? full : document.documentElement;
}

function renderMain() {
  if (!ui) return;
  const live = isLikelyLivePage();
  ui.pill.classList.toggle('done', state === 'done');
  ui.pill.classList.toggle('error', state === 'error');
  ui.main.disabled = state === 'sending';
  if (state === 'sending') ui.main.innerHTML = `<span class="spin"></span>${TEXT.sending}`;
  else if (state === 'done') ui.main.innerHTML = `${ICON_CHECK}${TEXT.added}`;
  else ui.main.innerHTML = live ? `<span class="live"></span>${TEXT.record}` : `${ICON_DOWNLOAD}${TEXT.download}`;
  ui.main.setAttribute('aria-label', `${live ? TEXT.record : TEXT.download} — Live & VOD Downloader`);
}

function renderMenu() {
  const live = isLikelyLivePage();
  const streams = [...candidates.values()].slice(-4).reverse();
  const escape = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  ui.menu.innerHTML = `
    <button class="item" type="button" role="menuitem" data-mode="page">${live ? TEXT.pageLive : TEXT.pageVideo}<span class="tag">${TEXT.recommended}</span></button>
    ${streams.map((candidate, index) => `<button class="item" type="button" role="menuitem" data-stream="${index}">
      <span>${TEXT.directStream} · ${escape(candidate.kind || 'video')}<br><small>${escape(hostLabel(candidate.url))}</small></span></button>`).join('')}
    <div class="sep"></div>
    <label class="check"><input type="checkbox" class="cookies" ${settings.sendCookies ? 'checked' : ''}>
      <span>${TEXT.useSession}<small>${TEXT.useSessionHint}</small></span></label>
    <div class="sep"></div>
    <button class="item quiet" type="button" role="menuitem" data-hide="page">${TEXT.hideVideo}</button>
    <button class="item quiet" type="button" role="menuitem" data-hide="site">${TEXT.hideSite}<small>${escape(window.location.hostname.replace(/^www\./, ''))}</small></button>`;
  ui.menu.querySelector('[data-mode="page"]').addEventListener('click', () => startDownload({ mode: 'page' }));
  ui.menu.querySelectorAll('[data-stream]').forEach((item) => item.addEventListener('click', () => {
    startDownload({ mode: 'direct', selectedUrl: streams[Number(item.dataset.stream)].url });
  }));
  ui.menu.querySelector('.cookies').addEventListener('change', (event) => {
    settings.sendCookies = event.target.checked;
    send({ action: 'save_settings', settings: { sendCookies: settings.sendCookies } });
  });
  ui.menu.querySelector('[data-hide="page"]').addEventListener('click', () => { hiddenForPage = true; setMenu(false); refresh(); });
  ui.menu.querySelector('[data-hide="site"]').addEventListener('click', () => {
    setMenu(false);
    send({ action: 'hide_site', hostname: window.location.hostname });
  });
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
  if (state === 'sending') return;
  setMenu(false);
  hideBubble();
  setState('sending');
  const response = await send({
    action: 'download', mode, selectedUrl, pageUrl: pageUrlFor(video),
    isLive: isLikelyLivePage(pageUrlFor(video)), includeCookies: settings.sendCookies === true,
  });
  if (response.success) {
    setState('done', 3500);
    showBubble(TEXT.confirmInApp, 3500);
    return;
  }
  const reason = response.error === 'APP_NOT_RUNNING' ? TEXT.appClosed
    : response.error === 'NOT_PAIRED' ? TEXT.notPaired
    : TEXT.failed + (response.error || '?');
  setState('error', 7000);
  ui.main.innerHTML = `${ICON_DOWNLOAD}${TEXT.download}`;
  showBubble(reason, 7000);
}

// ---------------------------------------------------------------------------
// Position and visibility, kept in sync with the video
// ---------------------------------------------------------------------------

function pointerOver(rect) {
  return pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
}

function refresh() {
  if (!enabled() || !video || !video.isConnected) {
    if (ui) { ui.host.remove(); }
    if (menuOpen) menuOpen = false;
    return;
  }
  if (!ui) { ui = buildUi(); renderMain(); }
  const mount = mountPoint();
  if (ui.host.parentNode !== mount) mount.appendChild(ui.host);

  const rect = video.getBoundingClientRect();
  const onScreen = rect.bottom > 60 && rect.top < window.innerHeight - 40 && rect.right > 0 && rect.left < window.innerWidth;
  const width = ui.pill.offsetWidth || 150;
  const top = Math.max(rect.top, 0) + 12;
  const left = Math.min(rect.right, window.innerWidth) - width - 12;
  ui.host.style.setProperty('transform', `translate(${Math.round(left)}px, ${Math.round(top)}px)`, 'important');

  const hostRect = ui.pill.getBoundingClientRect();
  const overButton = pointerOver({ left: hostRect.left - 8, right: hostRect.right + 8, top: hostRect.top - 8, bottom: hostRect.bottom + 8 });
  const visible = onScreen && (pointerOver(rect) || overButton || menuOpen || state !== 'idle' || !ui.bubble.hidden || Date.now() < introUntil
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

function findVideo() {
  const next = mainVideo();
  if (next !== video) {
    video = next;
    if (video) introUntil = Date.now() + INTRO_MS;
    if (!video && menuOpen) setMenu(false);
  }
  schedule();
}

function resetForNavigation() {
  currentPageUrl = window.location.href;
  candidates.clear();
  hiddenForPage = false;
  video = null;
  setTimeout(() => { reportVideoSources(); findVideo(); }, 500);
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
  if (request.action === 'collect_links') sendResponse(collectLinks());
});

setInterval(() => {
  if (currentPageUrl !== window.location.href) resetForNavigation();
  reportVideoSources();
  findVideo();
}, 1500);

resetForNavigation();
