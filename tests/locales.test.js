'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const locales = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales.json'), 'utf8'));

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

test('English and French have the same keys', () => {
  const en = Object.keys(locales.en).sort();
  const fr = Object.keys(locales.fr).sort();
  assert.deepStrictEqual(en.filter(key => !(key in locales.fr)), [], 'missing in French');
  assert.deepStrictEqual(fr.filter(key => !(key in locales.en)), [], 'missing in English');
});

test('every text asked for by the interface exists', () => {
  const missing = new Set();
  for (const file of sourceFiles(path.join(root, 'src'))) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\bt\(\s*'([A-Za-z0-9_]+)'/g)) {
      if (!(match[1] in locales.en)) missing.add(`${match[1]} (${path.basename(file)})`);
    }
  }
  assert.deepStrictEqual([...missing], []);
});

test('no text is empty', () => {
  for (const [language, entries] of Object.entries(locales)) {
    const empty = Object.entries(entries).filter(([, value]) => typeof value !== 'string' || !value.trim()).map(([key]) => key);
    assert.deepStrictEqual(empty, [], `empty in ${language}`);
  }
});
