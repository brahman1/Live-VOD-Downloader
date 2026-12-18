'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { userAgents, currentMajor } = require('../electron/user-agents');

test('browser versions follow the 4-week release cycle instead of aging', () => {
  assert.equal(currentMajor(120, Date.UTC(2023, 11, 5)), 120);
  assert.equal(currentMajor(120, Date.UTC(2026, 11, 18)), 159, 'Chrome 159 is current in December 2026');
  assert.equal(currentMajor(120, Date.UTC(2020, 0, 1)), 120, 'never below the base version');
  const [chrome, , firefox] = userAgents(Date.UTC(2026, 11, 18));
  assert.match(chrome, /Chrome\/159\.0\.0\.0 Safari\/537\.36$/);
  assert.match(firefox, /rv:160\.0\) Gecko\/20100101 Firefox\/160\.0$/);
});
