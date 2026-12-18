// Popup: bridge status, pairing with the app code, capture options.

const $ = (id) => document.getElementById(id);
const send = (message) => new Promise((resolve) => {
  chrome.runtime.sendMessage(message, (response) => resolve(response || { success: false, error: chrome.runtime.lastError?.message }));
});

const ERRORS = {
  APP_NOT_RUNNING: "L'application n'est pas lancée.",
  PAIRING_CODE_INVALID: 'Code incorrect.',
  PAIRING_EXPIRED: 'Code expiré : générez-en un nouveau dans l\'application.',
  NOT_PAIRED: 'Navigateur non associé.',
};
const showError = (error) => { $('error').textContent = error ? (ERRORS[error] || error) : ''; };

function render(state) {
  const status = $('status');
  status.className = 'status ' + (!state.running ? 'bad' : state.paired ? 'ok' : 'warn');
  $('statusText').textContent = !state.running
    ? "Application non détectée (ports 9090-9099)"
    : state.paired
      ? `Connecté à l'application${state.version ? ' v' + state.version : ''} (port ${state.port})`
      : 'Application détectée : association requise';
  $('pairing').hidden = !state.running || state.paired;
  $('unpairBtn').hidden = !state.paired;
  if (state.settings) {
    $('captureDownloads').checked = state.settings.captureDownloads;
    $('sendCookies').checked = state.settings.sendCookies;
    $('minCaptureMB').value = state.settings.minCaptureMB;
    $('videoButton').checked = state.settings.videoButton !== false;
    const hidden = (state.settings.hiddenSites || []).length;
    $('showSitesBtn').hidden = hidden === 0;
    $('showSitesBtn').textContent = `Réafficher le bouton sur ${hidden} site${hidden > 1 ? 's' : ''} masqué${hidden > 1 ? 's' : ''}`;
  }
}

async function refresh() {
  const state = await send({ action: 'status' });
  if (state.success) render(state); else showError(state.error);
}

$('pairBtn').addEventListener('click', async () => {
  const code = $('code').value.replace(/\D/g, '');
  if (code.length !== 6) return showError('Le code contient 6 chiffres.');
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

$('unpairBtn').addEventListener('click', async () => {
  await send({ action: 'unpair' });
  refresh();
});

refresh();
