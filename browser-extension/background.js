// Aval — browser extension background.
// Talks to the desktop app over a local HTTP bridge (127.0.0.1:9090-9099), authenticated
// with a token. The token comes by itself through the native channel the app declares to
// the browser (no code to type); a pairing code shown in the app remains the fallback.

// Chrome loads i18n.js here; Firefox lists it before this script in the manifest.
if (typeof avalTexts === 'undefined') importScripts('i18n.js');

// Texts follow the app's language (stored when the app is found), else the browser's.
let T = avalTexts('', chrome.i18n.getUILanguage());
chrome.storage.local.get('appLanguage').then(({ appLanguage }) => { T = avalTexts(appLanguage, chrome.i18n.getUILanguage()); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.appLanguage) return;
  T = avalTexts(changes.appLanguage.newValue, chrome.i18n.getUILanguage());
  createMenus();
});

// Safari: no downloads API, no channel the app can open; pairing goes through the extension's
// native handler inside Aval.app, and a sign-in is shared from the popup (see shareSession).
const IS_SAFARI = chrome.runtime.getURL('').startsWith('safari-web-extension:');

const PORTS = [9090, 9091, 9092, 9093, 9094, 9095, 9096, 9097, 9098, 9099];
const DEFAULT_SETTINGS = { captureDownloads: true, sendCookies: false, minCaptureMB: 10, videoButton: true, hiddenSites: [] };
// Browser downloads with these extensions go to the app (IDM-style capture).
const CAPTURE_EXT = /\.(zip|rar|7z|gz|tgz|bz2|xz|zst|tar|cab|exe|msi|msix|dmg|pkg|deb|rpm|apk|appimage|iso|img|mp4|mkv|webm|avi|mov|wmv|flv|m4v|mp3|m4a|flac|wav|ogg|opus|aac|pdf|epub)$/i;

const candidatesByTab = new Map();
const requestHeadersByUrl = new Map();

// ---------------------------------------------------------------------------
// Bridge to the desktop app
// ---------------------------------------------------------------------------

async function getStored() {
  const data = await chrome.storage.local.get(['token', 'port', 'settings']);
  return { token: data.token || '', port: data.port || null, settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) } };
}

async function ping(port, token) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 800);
  try {
    // POST: Chrome leaves the Origin header out of an extension's GET, and the app requires it.
    const response = await fetch(`http://127.0.0.1:${port}/ping`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: controller.signal,
    });
    const data = await response.json();
    return data && data.app === 'livevault' ? { port, ...data } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Finds the running app: last known port first, then every bridge port. */
async function findApp() {
  const { token, port } = await getStored();
  const remember = async (app) => {
    const { appLanguage } = await chrome.storage.local.get('appLanguage');
    if (app.language && app.language !== appLanguage) await chrome.storage.local.set({ appLanguage: app.language });
    return app;
  };
  if (port) {
    const known = await ping(port, token);
    if (known) return remember(known);
  }
  const results = await Promise.all(PORTS.map(p => ping(p, token)));
  const found = results.find(Boolean) || null;
  if (found) {
    await chrome.storage.local.set({ port: found.port });
    await remember(found);
  }
  return found;
}

async function appPost(path, body, retried = false) {
  const app = await findApp();
  if (!app) throw new Error('APP_NOT_RUNNING');
  const { token } = await getStored();
  // Token refused while the native channel is up: ask it for the current one, then try again.
  if (!retried && nativePort && !app.paired) {
    nativePort.postMessage({ type: 'hello_again' });
    await new Promise(resolve => setTimeout(resolve, 600));
    return appPost(path, body, true);
  }
  if (!retried && IS_SAFARI && !app.paired) {
    await helloSafari();
    return appPost(path, body, true);
  }
  const response = await fetch(`http://127.0.0.1:${app.port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error('NOT_PAIRED');
  if (!response.ok || data.success === false) throw new Error(data.error || `HTTP_${response.status}`);
  return data;
}

async function pair(code) {
  const app = await findApp();
  if (!app) throw new Error('APP_NOT_RUNNING');
  const response = await fetch(`http://127.0.0.1:${app.port}/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: String(code || '').trim() }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token) throw new Error(data.error || `HTTP_${response.status}`);
  await chrome.storage.local.set({ token: data.token, port: app.port });
}

function flagError(error) {
  const message = String(error?.message || error);
  chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
  chrome.action.setBadgeText({ text: '!' });
  chrome.action.setTitle({ title: `Aval — ${message === 'NOT_PAIRED' ? T.titlePairing : message === 'APP_NOT_RUNNING' ? T.titleAppClosed : message}` });
}

function clearError() {
  chrome.action.setBadgeText({ text: '' });
  chrome.action.setTitle({ title: 'Aval' });
}

async function getCookies(url) {
  try {
    const cookies = await chrome.cookies.getAll({ url });
    return cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  } catch {
    return '';
  }
}

async function sendLinks(payload) {
  try {
    await appPost('/links', payload);
    clearError();
    return true;
  } catch (error) {
    flagError(error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Stream detection for the in-page panel (unchanged behaviour)
// ---------------------------------------------------------------------------

function pickPlaybackHeaders(headers = []) {
  const picked = {};
  for (const { name, value } of headers) {
    const lower = name.toLowerCase();
    if (['cookie', 'referer', 'origin', 'user-agent'].includes(lower) && value) picked[lower] = value;
  }
  return picked;
}

function getKind(url) {
  const lower = url.toLowerCase();
  if (lower.includes('.m3u8')) return 'HLS';
  if (lower.includes('.mpd')) return 'DASH';
  if (lower.includes('pull-flv') || lower.includes('.flv')) return 'FLV';
  if (/\.(mp4|webm|mov|mkv)(?:$|[?#])/.test(lower)) return T.videoFile;
  return null;
}

function addCandidate(tabId, url, requestHeaders = {}) {
  const kind = getKind(url);
  if (tabId < 0 || !kind || url.length > 16_384) return;
  const tabCandidates = candidatesByTab.get(tabId) || new Map();
  const existing = tabCandidates.get(url) || {};
  const candidate = { url, kind, headers: { ...existing.headers, ...requestHeaders }, discoveredAt: Date.now() };
  tabCandidates.set(url, candidate);
  candidatesByTab.set(tabId, tabCandidates);
  chrome.tabs.sendMessage(tabId, { action: 'candidate_found', candidate: { url, kind } }).catch(() => {});
}

const recordHeaders = (details) => requestHeadersByUrl.set(details.url, pickPlaybackHeaders(details.requestHeaders));
// Safari may not offer webRequest here: streams are then found by the page script only.
if (chrome.webRequest?.onBeforeSendHeaders) {
  try {
    chrome.webRequest.onBeforeSendHeaders.addListener(recordHeaders, { urls: ['<all_urls>'] }, ['requestHeaders', 'extraHeaders']);
  } catch {
    // Firefox has no 'extraHeaders' option.
    try { chrome.webRequest.onBeforeSendHeaders.addListener(recordHeaders, { urls: ['<all_urls>'] }, ['requestHeaders']); } catch { /* not offered */ }
  }
}

try {
  chrome.webRequest?.onResponseStarted?.addListener(
    (details) => {
      // HLS/DASH segments are not independently downloadable media.
      if (/\.(ts|m4s|cmfv|cmfa)(?:$|[?#])/i.test(details.url)) return;
      addCandidate(details.tabId, details.url, requestHeadersByUrl.get(details.url) || {});
    },
    { urls: ['<all_urls>'] },
    []
  );
} catch { /* not offered (Safari) */ }

async function sendStreamRequest(request, sender) {
  const pageUrl = request.pageUrl;
  const page = new URL(pageUrl);
  if (!['http:', 'https:'].includes(page.protocol)) throw new Error('Invalid page URL');

  const mode = request.mode === 'direct' ? 'direct' : 'page';
  const tabCandidates = candidatesByTab.get(sender.tab?.id) || new Map();
  const capture = mode === 'direct' ? tabCandidates.get(request.selectedUrl) : null;
  if (mode === 'direct' && !capture) throw new Error('The selected stream has expired. Reload the page.');

  const headers = capture?.headers || {};
  // Cookies are never collected or sent unless the user checked the box.
  const cookies = request.includeCookies === true ? await getCookies(pageUrl) : '';
  await appPost('/intercept', {
    url: mode === 'direct' ? capture.url : pageUrl,
    pageUrl,
    mode,
    isLive: request.isLive === true,
    cookies,
    headers: {
      referer: headers.referer || pageUrl,
      origin: headers.origin || page.origin,
      'user-agent': headers['user-agent'] || '',
    },
  });
}

/** An image under the pointer: a plain file for the app (confirmed there, like a link). */
async function sendImage(request) {
  const url = new URL(String(request.url || ''));
  const page = new URL(String(request.pageUrl || ''));
  if (!['http:', 'https:'].includes(url.protocol) || !['http:', 'https:'].includes(page.protocol)) throw new Error('Invalid image URL');
  const fileName = String(request.fileName || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').slice(0, 120);
  await appPost('/links', { source: 'link', pageUrl: page.href, referer: page.href, links: [{ url: url.href, fileName }] });
}

// ---------------------------------------------------------------------------
// IDM-style capture of regular browser downloads
// ---------------------------------------------------------------------------

function fileNameOf(path) {
  return String(path || '').split(/[\\/]/).pop() || '';
}

function urlFileName(url) {
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch { return ''; }
}

/** CDNs put the real name in a signed URL's query: ...&response-content-disposition=attachment; filename=x.exe */
function dispositionFileName(url) {
  try {
    for (const value of new URL(url).searchParams.values()) {
      const match = /filename\*?=(?:UTF-8'')?"?([^";&]+)/i.exec(value);
      if (match) return fileNameOf(decodeURIComponent(match[1].trim()));
    }
  } catch { /* not a URL */ }
  return '';
}

/**
 * Hands a download the browser has just started to the app. True when the app has it (the
 * browser's own copy is then cancelled), false when the download stays in the browser.
 */
async function captureDownload(item) {
  const { settings } = await getStored();
  if (!settings.captureDownloads) return false;
  // The link the page used: it does not expire, unlike the signed address many sites
  // redirect to (GitHub, CDNs), and the app follows the redirect itself.
  const url = /^(https?|ftp):/i.test(item.url) ? item.url : item.finalUrl || '';
  // blob:/data: downloads only exist inside the browser: leave them alone.
  if (!/^(https?|ftp):/i.test(url) || item.byExtensionId === chrome.runtime.id) return false;
  if (item.state && item.state !== 'in_progress') return false;

  // Chrome only knows the final file name later: look at every place it can show up.
  const names = [fileNameOf(item.filename), urlFileName(item.url), urlFileName(item.finalUrl),
    dispositionFileName(item.finalUrl), dispositionFileName(item.url)].filter(Boolean);
  const fileName = names.find(name => CAPTURE_EXT.test(name)) || names[0] || '';
  const size = item.totalBytes > 0 ? item.totalBytes : item.fileSize > 0 ? item.fileSize : null;
  const bigEnough = size !== null && size >= settings.minCaptureMB * 1024 * 1024;
  if (!CAPTURE_EXT.test(fileName) && !bigEnough) return false;

  // Where the browser was really receiving the file from. Some sites answer the first address
  // with a waiting page that sends the browser on after a few seconds: that page, not the
  // file, is what the first address gives the app. The app falls back to this one.
  const finalUrl = /^https?:/i.test(item.finalUrl || '') && item.finalUrl !== url ? item.finalUrl : undefined;
  const cookies = settings.sendCookies ? await getCookies(url) : '';
  const sent = await sendLinks({
    source: 'download',
    pageUrl: item.referrer || '',
    referer: item.referrer || '',
    cookies,
    links: [{ url, finalUrl, fileName, size }],
  });
  // Only take the download away from the browser once the app has it.
  if (sent) {
    try {
      const [current] = await chrome.downloads.search({ id: item.id });
      // A small file may already be complete: the app downloads it, so no second copy.
      if (current && current.state === 'complete') await chrome.downloads.removeFile(item.id);
      else await chrome.downloads.cancel(item.id);
      await chrome.downloads.erase({ id: item.id });
    } catch { /* already removed */ }
  }
  return sent;
}

// How long the browser is kept waiting for the app before it goes on with the download itself.
const CAPTURE_WAIT_MS = 4000;

// Safari has no downloads API: its downloads stay in Safari (the popup hides the option).
if (chrome.downloads?.onDeterminingFilename) {
  // Chromium asks for the file's name before it shows its "Save as" box, and waits for the
  // answer. The download is handed to the app during that wait, so the box never opens for a
  // download the app takes: one question, in the app, instead of one in each.
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    let answered = false;
    // No name of ours: the browser keeps the one it chose.
    const goOn = () => { if (!answered) { answered = true; try { suggest(); } catch { /* download gone */ } } };
    const timer = setTimeout(goOn, CAPTURE_WAIT_MS);
    captureDownload(item).catch(() => false).then(() => { clearTimeout(timer); goOn(); });
    return true; // the answer comes later
  });
} else {
  // Firefox has no such question: the download is taken as soon as it starts.
  chrome.downloads?.onCreated.addListener((item) => { captureDownload(item).catch(() => {}); });
}

// ---------------------------------------------------------------------------
// Context menus
// ---------------------------------------------------------------------------

function createMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'lvdl-link', title: T.menuLink, contexts: ['link'] });
    chrome.contextMenus.create({ id: 'lvdl-media', title: T.menuMedia, contexts: ['video', 'audio', 'image'] });
    chrome.contextMenus.create({ id: 'lvdl-page', title: T.menuPage, contexts: ['page'] });
    chrome.contextMenus.create({ id: 'lvdl-all', title: T.menuAll, contexts: ['page'] });
  });
}
chrome.runtime.onInstalled.addListener(createMenus);
chrome.runtime.onStartup.addListener(createMenus);

async function sendPageVideo(pageUrl) {
  try {
    await appPost('/intercept', { url: pageUrl, pageUrl, mode: 'page', isLive: false, cookies: '', headers: { referer: pageUrl } });
    clearError();
  } catch (error) {
    flagError(error);
  }
}

chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  const pageUrl = info.pageUrl || tab?.url || '';
  const { settings } = await getStored();
  if (info.menuItemId === 'lvdl-link' && info.linkUrl) {
    const cookies = settings.sendCookies ? await getCookies(info.linkUrl) : '';
    await sendLinks({ source: 'link', pageUrl, referer: pageUrl, cookies, links: [{ url: info.linkUrl, text: info.selectionText || '' }] });
  } else if (info.menuItemId === 'lvdl-media') {
    const src = info.srcUrl || '';
    // MSE players expose blob: URLs; the page itself is what yt-dlp can extract.
    if (!src || src.startsWith('blob:')) await sendPageVideo(pageUrl);
    else await sendLinks({ source: 'link', pageUrl, referer: pageUrl, links: [{ url: src }] });
  } else if (info.menuItemId === 'lvdl-page') {
    await sendPageVideo(pageUrl);
  } else if (info.menuItemId === 'lvdl-all' && tab?.id !== undefined) {
    let links = [];
    try {
      links = await chrome.tabs.sendMessage(tab.id, { action: 'collect_links' });
    } catch {
      flagError(new Error(T.reloadPage));
      return;
    }
    if (Array.isArray(links) && links.length > 0) {
      await sendLinks({ source: 'page', pageUrl, referer: pageUrl, links });
    }
  }
});

// ---------------------------------------------------------------------------
// Native channel with the app: pairing without a code, and the browser's sessions
// ---------------------------------------------------------------------------

const NATIVE_HOST = 'com.aval.bridge';
let nativePort = null;
let nativeApp = false;
let nativeRetry = null;

function connectNative() {
  if (IS_SAFARI) { helloSafari(); return; }
  if (nativePort || !chrome.runtime.connectNative) return;
  let port;
  try {
    port = chrome.runtime.connectNative(NATIVE_HOST);
  } catch {
    scheduleNative();
    return;
  }
  nativePort = port;
  port.onMessage.addListener(onNativeMessage);
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // host not installed (no app, or an old one): the code stays
    nativePort = null;
    nativeApp = false;
    scheduleNative();
  });
}

/** Safari: the native handler inside Aval.app answers with the pairing Aval left for it. */
async function helloSafari() {
  try {
    const api = globalThis.browser?.runtime?.sendNativeMessage ? globalThis.browser : chrome;
    const answer = await api.runtime.sendNativeMessage(NATIVE_HOST, { type: 'hello' });
    await onNativeMessage(answer);
  } catch { /* no handler (an old app): the pairing code stays */ }
}

function scheduleNative(ms = 60_000) {
  if (!nativeRetry) nativeRetry = setTimeout(() => { nativeRetry = null; connectNative(); }, ms);
}

async function onNativeMessage(message) {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'paired' && typeof message.token === 'string' && /^[0-9a-f]{64}$/.test(message.token)) {
    nativeApp = true;
    const update = { token: message.token };
    if (Number.isInteger(message.port)) update.port = message.port;
    if (message.language === 'fr' || message.language === 'en') update.appLanguage = message.language;
    await chrome.storage.local.set(update);
    clearError();
  }
  if (message.type === 'app') nativeApp = message.running === true;
  if (message.type === 'cookies_request' && typeof message.id === 'string') answerCookieRequest(message.id, message.url);
}

// --- Sessions: one site's cookies for the app, with the user's consent ---------------------

// Sites whose sign-in lives on several domains (one group = one consent).
const SITE_GROUPS = [
  ['x.com', 'twitter.com'],
  ['youtube.com', 'youtu.be'],
  ['facebook.com', 'fb.watch', 'fb.com'],
];
const TWO_PART_SUFFIXES = /\.(co|com|org|net|gov|ac|edu|ne|or)\.[a-z]{2}$/;

/** The site a host belongs to: its registrable domain (www.instagram.com -> instagram.com). */
function siteOf(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  const parts = host.split('.');
  const site = parts.slice(TWO_PART_SUFFIXES.test(host) ? -3 : -2).join('.');
  const group = SITE_GROUPS.find(domains => domains.includes(site));
  return group ? group[0] : site;
}

const domainsOf = (site) => SITE_GROUPS.find(domains => domains[0] === site) || [site];

const consents = new Map();

/** Asks the user in a small window; resolves to 'once', 'always' or 'deny'. */
function askConsent(id, site) {
  return new Promise((resolve) => {
    const finish = (answer) => {
      const waiting = consents.get(id);
      if (!waiting) return;
      consents.delete(id);
      clearTimeout(waiting.timer);
      if (waiting.windowId) chrome.windows.remove(waiting.windowId).catch(() => {});
      resolve(answer);
    };
    consents.set(id, { finish, timer: setTimeout(() => finish('deny'), 110_000), windowId: null });
    const url = chrome.runtime.getURL(`consent.html?id=${encodeURIComponent(id)}&site=${encodeURIComponent(site)}`);
    chrome.windows.create({ url, type: 'popup', width: 460, height: 330, focused: true })
      .then((win) => { const waiting = consents.get(id); if (waiting) waiting.windowId = win.id; })
      .catch(() => finish('deny'));
  });
}

chrome.windows.onRemoved.addListener((windowId) => {
  for (const waiting of consents.values()) if (waiting.windowId === windowId) { waiting.windowId = null; waiting.finish('deny'); }
});

/** Only what a cookies.txt holds; nothing from other sites. */
const forCookieFile = (cookies) => cookies.map(({ domain, name, value, path, secure, httpOnly, hostOnly, expirationDate }) =>
  ({ domain, name, value, path, secure, httpOnly, hostOnly, expirationDate }));

/** The site of the active tab, when it is a web page. */
async function activeSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const page = new URL(String(tab?.url || ''));
    return ['http:', 'https:'].includes(page.protocol) ? { page: page.href, site: siteOf(page.hostname) } : null;
  } catch {
    return null;
  }
}

/** Safari: the user clicked "Share my sign-in": this site's cookies go to the app. */
async function shareSession() {
  const active = await activeSite();
  if (!active) throw new Error('INVALID_URL');
  const domains = domainsOf(active.site);
  const cookies = [];
  for (const domain of domains) {
    try { cookies.push(...await chrome.cookies.getAll({ domain })); } catch { /* none */ }
  }
  if (cookies.length === 0) throw new Error('NO_SESSION');
  await appPost('/session', { url: active.page, domains, cookies: forCookieFile(cookies) });
  return { site: active.site };
}

async function answerCookieRequest(id, url) {
  const respond = (payload) => { if (nativePort) nativePort.postMessage({ type: 'cookies_response', id, ...payload }); };
  let site;
  try {
    const parsed = new URL(String(url));
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('scheme');
    site = siteOf(parsed.hostname);
  } catch {
    respond({ error: 'INVALID_URL' });
    return;
  }
  const { sessionSites = {} } = await chrome.storage.local.get('sessionSites');
  if (sessionSites[site] !== true) {
    const answer = await askConsent(id, site);
    if (answer === 'deny') { respond({ error: 'DENIED' }); return; }
    if (answer === 'always') await chrome.storage.local.set({ sessionSites: { ...sessionSites, [site]: true } });
  }
  const cookies = [];
  for (const domain of domainsOf(site)) {
    try { cookies.push(...await chrome.cookies.getAll({ domain })); } catch { /* none */ }
  }
  respond({ cookies: forCookieFile(cookies) });
}

connectNative();

// ---------------------------------------------------------------------------
// Messages from the in-page panel and the popup
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'page_candidate') {
    addCandidate(sender.tab?.id, request.url, {});
    return;
  }
  const reply = (promise) => {
    promise
      .then((data) => sendResponse({ success: true, ...(data || {}) }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  };
  if (request.action === 'download') return reply(sendStreamRequest(request, sender).then(clearError));
  if (request.action === 'download_image') return reply(sendImage(request).then(clearError));
  if (request.action === 'status') {
    return reply((async () => {
      // Safari: the handler's answer (the token) must be in before the app is asked.
      if (IS_SAFARI) await helloSafari(); else connectNative();
      const app = await findApp();
      const { settings, } = await getStored();
      const { sessionSites = {} } = await chrome.storage.local.get('sessionSites');
      return {
        running: Boolean(app), paired: Boolean(app?.paired), port: app?.port || null, version: app?.version || '', settings,
        native: Boolean((nativePort || IS_SAFARI) && nativeApp), sessionSites: Object.keys(sessionSites).filter(site => sessionSites[site] === true),
        safari: IS_SAFARI, site: IS_SAFARI ? (await activeSite())?.site || '' : '',
      };
    })());
  }
  // The consent window's answer (only that page of the extension can give it).
  if (request.action === 'consent_answer') {
    if (!String(sender.url || '').startsWith(chrome.runtime.getURL('consent.html'))) return;
    const waiting = consents.get(String(request.id || ''));
    if (waiting) waiting.finish(['once', 'always'].includes(request.answer) ? request.answer : 'deny');
    return;
  }
  if (request.action === 'forget_session_site') {
    return reply((async () => {
      const { sessionSites = {} } = await chrome.storage.local.get('sessionSites');
      delete sessionSites[String(request.site || '')];
      await chrome.storage.local.set({ sessionSites });
      return {};
    })());
  }
  if (request.action === 'pair') return reply(pair(request.code).then(clearError));
  // From the popup only, on the user's click.
  if (request.action === 'share_session') {
    if (!String(sender.url || '').startsWith(chrome.runtime.getURL('popup.html'))) return;
    return reply(shareSession());
  }
  if (request.action === 'save_settings') {
    return reply((async () => {
      const { settings } = await getStored();
      const next = { ...settings };
      if (typeof request.settings?.captureDownloads === 'boolean') next.captureDownloads = request.settings.captureDownloads;
      if (typeof request.settings?.sendCookies === 'boolean') next.sendCookies = request.settings.sendCookies;
      if (typeof request.settings?.videoButton === 'boolean') next.videoButton = request.settings.videoButton;
      // Only clearing the list comes from the popup; sites are added one by one with hide_site.
      if (Array.isArray(request.settings?.hiddenSites) && request.settings.hiddenSites.length === 0) next.hiddenSites = [];
      const mb = Number(request.settings?.minCaptureMB);
      if (Number.isFinite(mb) && mb >= 0 && mb <= 100_000) next.minCaptureMB = mb;
      await chrome.storage.local.set({ settings: next });
      return { settings: next };
    })());
  }
  if (request.action === 'hide_site') {
    return reply((async () => {
      const hostname = String(request.hostname || '').toLowerCase();
      if (!/^[a-z0-9.-]{1,253}$/.test(hostname)) throw new Error('Invalid site');
      const { settings } = await getStored();
      const hiddenSites = [...new Set([...(settings.hiddenSites || []), hostname])].slice(-500);
      await chrome.storage.local.set({ settings: { ...settings, hiddenSites } });
      return {};
    })());
  }
  if (request.action === 'unpair') return reply(chrome.storage.local.remove('token').then(() => ({})));
});

// Keep signed URLs and captured request context for no more than five minutes.
setInterval(() => {
  const expiry = Date.now() - 5 * 60_000;
  for (const [tabId, candidates] of candidatesByTab) {
    for (const [url, candidate] of candidates) if (candidate.discoveredAt < expiry) candidates.delete(url);
    if (candidates.size === 0) candidatesByTab.delete(tabId);
  }
  requestHeadersByUrl.clear();
}, 60_000);
