'use strict';

// Builds the browser extension for Chrome/Edge, Firefox and Safari into dist-extension/.
// One source folder; the Firefox and Safari manifests are derived from the Chrome one.
// (Safari's copy goes inside Aval.app as an app extension: scripts/build-safari.js.)

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'browser-extension');
const OUT = path.join(__dirname, '..', 'dist-extension');
const FILES = ['i18n.js', 'background.js', 'content.js', 'popup.html', 'popup.js', 'consent.html', 'consent.js'];
// Icons and the name and description in each language (required by the stores).
const FOLDERS = ['icons', '_locales'];
const FIREFOX_ID = 'aval@avaldownloader.com';
// What the extension hands over outside itself (to the app on the same computer), as Firefox asks
// new add-ons to declare: page addresses, page content and media links, downloads, and one
// site's sign-in cookies when the user agrees. Declaring it needs Firefox 140 or later.
const FIREFOX_DATA = ['authenticationInfo', 'browsingActivity', 'websiteActivity', 'websiteContent'];
// The copy shipped with the app carries a public key: a fixed id, so the app's native host
// accepts it wherever it is loaded from. The store copies get their id from the store.
const APP_KEY = fs.readFileSync(path.join(__dirname, '..', 'electron', 'extension-key.pub'), 'utf8').trim();

function firefoxManifest(manifest) {
  const { service_worker: worker, ...background } = manifest.background;
  return {
    ...manifest,
    background: { ...background, scripts: ['i18n.js', worker] },
    browser_specific_settings: {
      gecko: { id: FIREFOX_ID, strict_min_version: '140.0', data_collection_permissions: { required: FIREFOX_DATA } },
    },
  };
}

/**
 * Safari: a background page loaded on demand (its MV3 form), and no downloads permission
 * (Safari has no such API: the extension checks what is there, see background.js).
 */
function safariManifest(manifest) {
  const { service_worker: worker } = manifest.background;
  return {
    ...manifest,
    background: { scripts: ['i18n.js', worker], persistent: false },
    permissions: manifest.permissions.filter(permission => permission !== 'downloads'),
  };
}

function build() {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
  const targets = { chrome: manifest, app: { ...manifest, key: APP_KEY }, firefox: firefoxManifest(manifest), safari: safariManifest(manifest) };
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const [name, targetManifest] of Object.entries(targets)) {
    const dir = path.join(OUT, name);
    fs.mkdirSync(dir, { recursive: true });
    for (const file of FILES) fs.copyFileSync(path.join(SRC, file), path.join(dir, file));
    for (const folder of FOLDERS) fs.cpSync(path.join(SRC, folder), path.join(dir, folder), { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(targetManifest, null, 2) + '\n');
    console.log(`[extension] ${name} -> ${path.relative(process.cwd(), dir)}`);
  }
}

if (require.main === module) build();
module.exports = { firefoxManifest, safariManifest, FILES };
