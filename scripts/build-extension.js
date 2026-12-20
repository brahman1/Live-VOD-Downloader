'use strict';

// Builds the browser extension for Chrome/Edge and Firefox into dist-extension/.
// One source folder; the Firefox manifest is derived from the Chrome one.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'browser-extension');
const OUT = path.join(__dirname, '..', 'dist-extension');
const FILES = ['i18n.js', 'background.js', 'content.js', 'popup.html', 'popup.js'];
// Icons and the name and description in each language (required by the stores).
const FOLDERS = ['icons', '_locales'];
const FIREFOX_ID = 'live-vod-downloader@livevault.app';

function firefoxManifest(manifest) {
  const { service_worker: worker, ...background } = manifest.background;
  return {
    ...manifest,
    background: { ...background, scripts: ['i18n.js', worker] },
    browser_specific_settings: { gecko: { id: FIREFOX_ID, strict_min_version: '115.0' } },
  };
}

function build() {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
  const targets = { chrome: manifest, firefox: firefoxManifest(manifest) };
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
module.exports = { firefoxManifest, FILES };
