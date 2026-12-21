'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { menuTemplate, windowChrome } = require('../electron/mac-app');

const flatten = (items) => items.flatMap(item => [item, ...(Array.isArray(item.submenu) ? flatten(item.submenu) : [])]);

test('the macOS menu bar has the standard menus, in the app language', () => {
  const sent = [];
  const fr = menuTemplate({ language: 'fr', send: (command) => sent.push(command), openWebsite() {} });
  assert.deepEqual(fr.map(menu => menu.label), ['Aval', 'Fichier', 'Édition', 'Présentation', 'Fenêtre', 'Aide']);
  const items = flatten(fr);
  const settings = items.find(item => item.accelerator === 'Cmd+,');
  assert.equal(settings.label, 'Réglages…');
  settings.click();
  assert.deepEqual(sent, ['settings']);
  for (const role of ['about', 'hide', 'quit', 'copy', 'paste', 'selectAll', 'undo', 'minimize']) {
    assert.ok(items.some(item => item.role === role), `${role} is there`);
  }
  assert.equal(menuTemplate({ language: 'en', send() {}, openWebsite() {} })[1].label, 'File');
});

test('the page tools stay out of the released app', () => {
  const roles = (isDev) => flatten(menuTemplate({ language: 'en', send() {}, openWebsite() {}, isDev })).map(item => item.role);
  assert.ok(!roles(false).includes('toggleDevTools'));
  assert.ok(!roles(false).includes('reload'));
  assert.ok(roles(true).includes('toggleDevTools'));
});

test('only macOS gets the inset title bar', () => {
  assert.equal(windowChrome('darwin').titleBarStyle, 'hiddenInset');
  assert.deepEqual(windowChrome('win32'), {});
  assert.deepEqual(windowChrome('linux'), {});
});
