'use strict';

// A paired extension tells the app it is there, with a signed request that asks for nothing:
// the app stops proposing to install an extension that a browser already has.

const test = require('node:test');
const assert = require('node:assert');
const { background, TOKEN } = require('./helpers/fake-browser');

const settle = () => new Promise(resolve => setTimeout(resolve, 150));
const hellos = (browser) => browser.requests.filter(r => r.url.endsWith('/hello'));

test('once paired, the extension says hello to the app: signed, without the token, once', async () => {
  const browser = background({ stored: {} });
  await browser.context.onNativeMessage({ type: 'paired', token: TOKEN, port: 9090 });
  await settle();
  const sent = hellos(browser);
  assert.equal(sent.length, 1);
  assert.match(sent[0].authorization, /^Aval [0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.ok(!sent[0].authorization.includes(TOKEN));
  // The app repeating the pairing (a language change, a reconnection) is not a new hello.
  await browser.context.onNativeMessage({ type: 'paired', token: TOKEN, port: 9090 });
  await settle();
  assert.equal(hellos(browser).length, 1);
});

test('a new token (the app unpaired its browsers) is a new hello', async () => {
  let current = TOKEN;
  const other = 'b'.repeat(64);
  const browser = background({ stored: {}, app: { token: () => current } });
  await browser.context.onNativeMessage({ type: 'paired', token: TOKEN, port: 9090 });
  await settle();
  current = other;
  await browser.context.onNativeMessage({ type: 'paired', token: other, port: 9090 });
  await settle();
  assert.equal(hellos(browser).length, 2);
  await browser.context.onNativeMessage({ type: 'paired', token: other, port: 9090 });
  await settle();
  assert.equal(hellos(browser).length, 2);
});

test('no pairing, no hello', async () => {
  const browser = background({ stored: {} });
  await browser.context.onNativeMessage({ type: 'paired', token: 'not-a-token', port: 9090 });
  await browser.context.onNativeMessage({ type: 'status' });
  await settle();
  assert.equal(hellos(browser).length, 0);
});
