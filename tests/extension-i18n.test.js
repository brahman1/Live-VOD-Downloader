'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { AVAL_TEXTS, avalLanguage } = require('../browser-extension/i18n');
const { firefoxManifest, FILES } = require('../scripts/build-extension');

test('the extension speaks the app language, else the browser one', () => {
  assert.equal(avalLanguage('en', 'fr-FR'), 'en');
  assert.equal(avalLanguage('fr', 'en-US'), 'fr');
  assert.equal(avalLanguage('', 'fr-CA'), 'fr');
  assert.equal(avalLanguage(undefined, 'de-DE'), 'en');
  assert.deepEqual(Object.keys(AVAL_TEXTS.fr).sort(), Object.keys(AVAL_TEXTS.en).sort(), 'every text exists in both languages');
});

test('every text the extension asks for exists', () => {
  const dir = path.join(__dirname, '../browser-extension');
  const used = new Set();
  for (const file of ['content.js', 'background.js', 'popup.js', 'consent.js']) {
    for (const match of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/\b(?:TEXT|T)\.(\w+)/g)) used.add(match[1]);
  }
  for (const match of fs.readFileSync(path.join(dir, 'popup.html'), 'utf8').matchAll(/data-t="(\w+)"/g)) used.add(match[1]);
  for (const key of used) assert.ok(key in AVAL_TEXTS.en, `missing text: ${key}`);
});

test('the texts ship in both builds, loaded before the scripts that use them', () => {
  assert.ok(FILES.includes('i18n.js'));
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../browser-extension/manifest.json'), 'utf8'));
  assert.deepEqual(manifest.content_scripts[0].js, ['i18n.js', 'content.js']);
  assert.deepEqual(firefoxManifest(manifest).background.scripts, ['i18n.js', 'background.js']);
});
