// Consent window: may the app use this browser's sign-in on one site?
// The background opens it with the request id and the site; the answer goes back to it.

const params = new URLSearchParams(location.search);
const id = params.get('id') || '';
const site = (params.get('site') || '').replace(/[^a-z0-9.-]/gi, '');

chrome.storage.local.get('appLanguage').then(({ appLanguage }) => {
  const T = avalTexts(appLanguage, chrome.i18n.getUILanguage());
  document.documentElement.lang = T === AVAL_TEXTS.fr ? 'fr' : 'en';
  const fill = (text) => text.split('{site}').join(site);
  document.getElementById('title').textContent = fill(T.consentTitle);
  document.getElementById('body').textContent = fill(T.consentBody);
  document.getElementById('once').textContent = T.consentOnce;
  document.getElementById('always').textContent = fill(T.consentAlways);
  document.getElementById('deny').textContent = T.consentDeny;
  document.getElementById('note').textContent = T.consentNote;
  document.title = `Aval — ${site}`;
  document.getElementById('once').focus();
});

for (const answer of ['once', 'always', 'deny']) {
  document.getElementById(answer).addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'consent_answer', id, answer });
  });
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') chrome.runtime.sendMessage({ action: 'consent_answer', id, answer: 'deny' });
});
