'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isWithinWindow, Scheduler } = require('../electron/scheduler');
const { categoryFor, folderNameFor } = require('../electron/categories');
const { normalizeSettings } = require('../electron/settings');

const at = (h, m = 0) => new Date(2026, 0, 1, h, m);

test('daily window, including windows that cross midnight', () => {
  assert.equal(isWithinWindow(at(3), '02:00', '08:00'), true);
  assert.equal(isWithinWindow(at(8), '02:00', '08:00'), false, 'stop time is exclusive');
  assert.equal(isWithinWindow(at(23, 30), '23:00', '07:00'), true);
  assert.equal(isWithinWindow(at(6, 59), '23:00', '07:00'), true);
  assert.equal(isWithinWindow(at(12), '23:00', '07:00'), false);
  assert.equal(isWithinWindow(at(12), '05:00', '05:00'), true, 'same start and stop = all day');
});

test('scheduler only reports transitions', () => {
  let clock = at(1);
  const settings = { scheduleEnabled: true, scheduleStart: '02:00', scheduleStop: '08:00' };
  const changes = [];
  const scheduler = new Scheduler({ getSettings: () => settings, onChange: open => changes.push(open), now: () => clock });
  scheduler.check();
  scheduler.check();
  clock = at(2, 30);
  scheduler.check();
  settings.scheduleEnabled = false;
  clock = at(12);
  scheduler.check();
  assert.deepEqual(changes, [false, true]);
});

test('categories follow the engine, format and extension', () => {
  assert.equal(categoryFor({ engine: 'ytdlp', format: 'video_all' }), 'video');
  assert.equal(categoryFor({ engine: 'ytdlp', format: 'audio' }), 'music');
  assert.equal(categoryFor({ engine: 'aria2', fileName: 'setup.EXE' }), 'programs');
  assert.equal(categoryFor({ engine: 'aria2', url: 'https://x.org/pub/file.tar.gz?sig=1' }), 'compressed');
  assert.equal(categoryFor({ engine: 'aria2', fileName: 'unknown.blob' }), 'other');
  assert.equal(folderNameFor('compressed', 'fr'), 'Archives');
  assert.equal(folderNameFor('nope', 'en'), 'Other');
});

test('schedule and toggles are validated', () => {
  const s = normalizeSettings({ scheduleStart: '25:00', scheduleStop: '07:30', afterDone: 'format-disk', clipboardMonitor: 'yes', notifications: false });
  assert.equal(s.scheduleStart, '02:00');
  assert.equal(s.scheduleStop, '07:30');
  assert.equal(s.afterDone, 'none');
  assert.equal(s.clipboardMonitor, false);
  assert.equal(s.notifications, false);
});
