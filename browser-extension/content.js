let panel;
let currentPageUrl = '';
const candidates = new Map();

function isLikelyLivePage(url = window.location.href) {
  return (url.includes('twitch.tv/') && !url.includes('/videos/')) ||
    (url.includes('kick.com/') && !url.includes('/video/')) ||
    (url.includes('tiktok.com/') && url.includes('/live')) || url.includes('/live/');
}

function isSupportedPage(url = window.location.href) {
  return /youtube\.com\/watch|youtu\.be\/|twitch\.tv\/|kick\.com\/|tiktok\.com\/|instagram\.com\/(reel|p)\/|facebook\.com\/(watch|reel)|facebook\.com\/.*\/videos\/|fb\.watch\/|x\.com\/.*\/status|twitter\.com\/.*\/status/i.test(url);
}

function readableCandidate(candidate) {
  try { return `${candidate.kind} — ${new URL(candidate.url).hostname}`; }
  catch { return candidate.kind; }
}

function ensurePanel() {
  if (panel?.isConnected) return panel;
  panel = document.createElement('section');
  panel.className = 'lvdl-extension-panel';
  panel.setAttribute('aria-label', 'Live & VOD Downloader');
  document.documentElement.appendChild(panel);
  return panel;
}

function addCandidate(candidate) {
  if (!candidate?.url || candidate.url.startsWith('blob:')) return;
  candidates.set(candidate.url, candidate);
  render();
}

function findVideoSources() {
  document.querySelectorAll('video').forEach((video) => {
    const source = video.currentSrc || video.src || video.querySelector('source')?.src;
    if (source && !source.startsWith('blob:')) chrome.runtime.sendMessage({ action: 'page_candidate', url: source });
  });
}

function resetForNavigation() {
  currentPageUrl = window.location.href;
  candidates.clear();
  render();
  setTimeout(findVideoSources, 500);
}

function render() {
  const shouldShow = isSupportedPage() || document.querySelector('video') || candidates.size > 0;
  if (!shouldShow) { if (panel) panel.remove(); return; }
  const root = ensurePanel();
  const candidateOptions = [...candidates.values()]
    .map((candidate) => `<option value="${encodeURIComponent(candidate.url)}">Flux direct — ${readableCandidate(candidate)}</option>`).join('');
  const live = isLikelyLivePage();
  root.innerHTML = `
    <div class="lvdl-title"><span class="lvdl-dot"></span> Vidéo détectée <button class="lvdl-close" title="Masquer">×</button></div>
    <select class="lvdl-choice" aria-label="Mode de téléchargement">
      <option value="page">Page ${live ? 'live' : 'vidéo'} — recommandé (yt-dlp)</option>${candidateOptions}
    </select>
    <label class="lvdl-session"><input type="checkbox" class="lvdl-cookies"> Partager ma session navigateur si nécessaire</label>
    <div class="lvdl-actions"><button class="lvdl-download">Télécharger</button></div>
    <div class="lvdl-status" aria-live="polite"></div>`;
  root.querySelector('.lvdl-close').addEventListener('click', () => root.remove());
  root.querySelector('.lvdl-download').addEventListener('click', () => startDownload(root, live));
}

function startDownload(root, isLive) {
  const choice = root.querySelector('.lvdl-choice');
  const status = root.querySelector('.lvdl-status');
  const button = root.querySelector('.lvdl-download');
  const selected = choice.value;
  const mode = selected === 'page' ? 'page' : 'direct';
  button.disabled = true;
  status.textContent = 'Envoi à l’application…';
  chrome.runtime.sendMessage({
    action: 'download', mode, selectedUrl: mode === 'direct' ? decodeURIComponent(selected) : undefined,
    pageUrl: window.location.href, isLive, includeCookies: root.querySelector('.lvdl-cookies').checked
  }, (response) => {
    button.disabled = false;
    if (chrome.runtime.lastError || !response?.success) {
      status.textContent = `Erreur : ${response?.error || 'application non disponible'}`;
      return;
    }
    status.textContent = 'Envoyé — confirmez dans Live & VOD Downloader.';
  });
}

/** Every downloadable link of the page for "Download all" (max 500). */
function collectLinks() {
  const seen = new Set();
  const links = [];
  const push = (href, text) => {
    if (!href || seen.has(href) || links.length >= 500) return;
    let url;
    try { url = new URL(href, document.baseURI); } catch { return; }
    if (!['http:', 'https:', 'ftp:'].includes(url.protocol)) return;
    url.hash = '';
    const clean = url.toString();
    if (seen.has(clean)) return;
    seen.add(clean);
    links.push({ url: clean, text: (text || '').trim().replace(/s+/g, ' ').slice(0, 200) });
  };
  document.querySelectorAll('a[href]').forEach(a => push(a.getAttribute('href'), a.textContent || a.title));
  document.querySelectorAll('video[src], audio[src], source[src]').forEach(el => push(el.src, ''));
  return links;
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === 'candidate_found') addCandidate(request.candidate);
  if (request.action === 'collect_links') sendResponse(collectLinks());
});

setInterval(() => {
  if (currentPageUrl !== window.location.href) resetForNavigation();
  findVideoSources();
}, 1500);

resetForNavigation();
