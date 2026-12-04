const candidatesByTab = new Map();
const requestHeadersByUrl = new Map();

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
  if (/\.(mp4|webm|mov|mkv)(?:$|[?#])/.test(lower)) return 'Fichier vidéo';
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

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => requestHeadersByUrl.set(details.url, pickPlaybackHeaders(details.requestHeaders)),
  { urls: ['<all_urls>'] },
  ['requestHeaders', 'extraHeaders']
);

chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    // HLS/DASH segments are not independently downloadable media.
    if (/\.(ts|m4s|cmfv|cmfa)(?:$|[?#])/i.test(details.url)) return;
    addCandidate(details.tabId, details.url, requestHeadersByUrl.get(details.url) || {});
  },
  { urls: ['<all_urls>'] },
  []
);

async function getPageCookies(pageUrl) {
  const cookies = await chrome.cookies.getAll({ url: pageUrl });
  return cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
}

async function sendDownloadRequest(request, sender) {
  const pageUrl = request.pageUrl;
  const page = new URL(pageUrl);
  if (!['http:', 'https:'].includes(page.protocol)) throw new Error('Invalid page URL');

  const mode = request.mode === 'direct' ? 'direct' : 'page';
  const tabCandidates = candidatesByTab.get(sender.tab?.id) || new Map();
  const capture = mode === 'direct' ? tabCandidates.get(request.selectedUrl) : null;
  if (mode === 'direct' && !capture) throw new Error('The selected stream has expired. Reload the page.');

  const headers = capture?.headers || {};
  const cookies = request.includeCookies === true ? await getPageCookies(pageUrl) : '';
  const url = mode === 'direct' ? capture.url : pageUrl;
  const response = await fetch('http://127.0.0.1:9090/intercept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      pageUrl,
      mode,
      isLive: request.isLive === true,
      // Cookies are never collected or sent unless the user checked the box.
      cookies,
      headers: {
        referer: headers.referer || pageUrl,
        origin: headers.origin || page.origin,
        'user-agent': headers['user-agent'] || ''
      }
    })
  });
  if (!response.ok) throw new Error(`Desktop application rejected the request (${response.status})`);
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'page_candidate') {
    addCandidate(sender.tab?.id, request.url, {});
    return;
  }
  if (request.action !== 'download') return;
  sendDownloadRequest(request, sender)
    .then(() => sendResponse({ success: true }))
    .catch((error) => sendResponse({ success: false, error: error.message }));
  return true;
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
