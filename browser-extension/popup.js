// Popup: bridge status, pairing with the app code, capture options.

const $ = (id) => document.getElementById(id);
const send = (message) => new Promise((resolve) => {
  chrome.runtime.sendMessage(message, (response) => resolve(response || { success: false, error: chrome.runtime.lastError?.message }));
});

// Texts: the app's language once known, else the browser's (i18n.js).
let T = avalTexts('', chrome.i18n.getUILanguage());
function applyTexts() {
  document.documentElement.lang = T === AVAL_TEXTS.fr ? 'fr' : 'en';
  document.querySelectorAll('[data-t]').forEach((element) => { element.textContent = T[element.dataset.t]; });
}
const ERROR_KEYS = ['APP_NOT_RUNNING', 'PAIRING_CODE_INVALID', 'PAIRING_EXPIRED', 'NOT_PAIRED', 'NO_SESSION', 'APP_TOO_OLD'];
const showError = (error) => { $('error').textContent = error ? (ERROR_KEYS.includes(error) ? T[error] : error) : ''; };

function render(state) {
  const status = $('status');
  status.className = 'status ' + (!state.running ? 'bad' : state.paired ? 'ok' : 'warn');
  $('statusText').textContent = !state.running
    ? T.statusNotFound
    : state.native && state.paired
      ? T.statusLinked.replace('{version}', state.version ? ` v${state.version}` : '')
      : state.paired
      ? T.statusConnected.replace('{version}', state.version ? ` v${state.version}` : '').replace('{port}', state.port)
      : T.statusNeedsPairing;
  $('pairing').hidden = !state.running || state.paired || state.native;
  // Linked through the native channel: unpairing would only pair again at once.
  $('unpairBtn').hidden = !state.paired || state.native;
  // Safari: its downloads cannot be taken over; a sign-in is shared from here, on a click.
  $('captureRow').hidden = state.safari === true;
  $('minCaptureRow').hidden = state.safari === true;
  $('share').hidden = !(state.safari && state.site && state.running && state.paired);
  $('shareBtn').textContent = T.shareSession.replace('{site}', state.site || '');
  $('shareBtn').dataset.site = state.site || '';
  const sites = state.sessionSites || [];
  $('sessions').hidden = sites.length === 0;
  $('sessionSites').replaceChildren(...sites.map((site) => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = site;
    const forget = document.createElement('button');
    forget.className = 'secondary';
    forget.textContent = T.forget;
    forget.addEventListener('click', async () => { await send({ action: 'forget_session_site', site }); refresh(); });
    item.append(name, forget);
    return item;
  }));
  if (state.settings) {
    $('captureDownloads').checked = state.settings.captureDownloads;
    $('sendCookies').checked = state.settings.sendCookies;
    $('minCaptureMB').value = state.settings.minCaptureMB;
    $('videoButton').checked = state.settings.videoButton !== false;
    const hidden = (state.settings.hiddenSites || []).length;
    $('showSitesBtn').hidden = hidden === 0;
    $('showSitesBtn').textContent = T.showSites.replace('{n}', hidden);
  }
}

async function refresh() {
  const state = await send({ action: 'status' });
  // The status check finds the app, which stores its language.
  const { appLanguage } = await chrome.storage.local.get('appLanguage');
  T = avalTexts(appLanguage, chrome.i18n.getUILanguage());
  applyTexts();
  if (state.success) { render(state); if (state.appTooOld) showError('APP_TOO_OLD'); } else showError(state.error);
}

$('pairBtn').addEventListener('click', async () => {
  const code = $('code').value.replace(/\D/g, '');
  if (code.length !== 6) return showError(T.codeDigits);
  $('pairBtn').disabled = true;
  const result = await send({ action: 'pair', code });
  $('pairBtn').disabled = false;
  showError(result.success ? '' : result.error);
  if (result.success) $('code').value = '';
  refresh();
});
$('code').addEventListener('keydown', (event) => { if (event.key === 'Enter') $('pairBtn').click(); });

async function saveSettings() {
  const result = await send({
    action: 'save_settings',
    settings: {
      captureDownloads: $('captureDownloads').checked,
      sendCookies: $('sendCookies').checked,
      minCaptureMB: Number($('minCaptureMB').value),
      videoButton: $('videoButton').checked,
    },
  });
  showError(result.success ? '' : result.error);
}
['captureDownloads', 'sendCookies', 'minCaptureMB', 'videoButton'].forEach(id => $(id).addEventListener('change', saveSettings));
$('showSitesBtn').addEventListener('click', async () => {
  await send({ action: 'save_settings', settings: { hiddenSites: [] } });
  refresh();
});

$('shareBtn').addEventListener('click', async () => {
  $('shareBtn').disabled = true;
  const result = await send({ action: 'share_session' });
  $('shareBtn').disabled = false;
  showError(result.success ? '' : result.error);
  $('shareDone').textContent = result.success ? T.shareSessionDone.replace('{site}', result.site) : '';
});

$('unpairBtn').addEventListener('click', async () => {
  await send({ action: 'unpair' });
  refresh();
});

chrome.storage.local.get('appLanguage').then(({ appLanguage }) => { T = avalTexts(appLanguage, chrome.i18n.getUILanguage()); applyTexts(); });
refresh();
