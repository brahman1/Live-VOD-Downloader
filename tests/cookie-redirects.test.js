'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cookieSafeTarget } = require('../electron/cookie-redirects');

const site = (routes) => {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, cookie: init.headers.Cookie, redirect: init.redirect });
    const to = routes[url];
    return to
      ? { status: 302, headers: new Map([['location', to]]), body: null }
      : { status: 206, headers: new Map(), body: null };
  };
  return { fetchFn, seen };
};

test('a redirect to another site keeps the cookies away from it', async () => {
  const { fetchFn, seen } = site({ 'https://bank.example/out?to=x': 'https://evil.example/a.zip' });
  const target = await cookieSafeTarget('https://bank.example/out?to=x', { cookie: 'sid=1', fetchFn });
  assert.deepEqual(target, { url: 'https://evil.example/a.zip', keepCookie: false });
  assert.ok(seen.every((hop) => !hop.url.startsWith('https://evil.example')), 'the other site is never asked with the cookies');
  assert.ok(seen.every((hop) => hop.redirect === 'manual'));
});

test('redirects inside the same site keep the cookies', async () => {
  const { fetchFn } = site({ 'https://files.example/get/1': '/dl/1/file.zip' });
  const target = await cookieSafeTarget('https://files.example/get/1', { cookie: 'sid=1', fetchFn });
  assert.deepEqual(target, { url: 'https://files.example/get/1', keepCookie: true });
});

test('a step down to plain http drops the cookies', async () => {
  const { fetchFn } = site({ 'https://files.example/a': 'http://files.example/a' });
  const target = await cookieSafeTarget('https://files.example/a', { cookie: 'sid=1', fetchFn });
  assert.equal(target.keepCookie, false);
});

test('no redirect: the link goes as it is, with its cookies', async () => {
  const { fetchFn } = site({});
  assert.deepEqual(await cookieSafeTarget('https://files.example/a.zip', { cookie: 'sid=1', fetchFn }),
    { url: 'https://files.example/a.zip', keepCookie: true });
});

test('an endless redirect loop gives up without the cookies', async () => {
  const { fetchFn } = site({ 'https://loop.example/a': '/b', 'https://loop.example/b': '/a' });
  const target = await cookieSafeTarget('https://loop.example/a', { cookie: 'sid=1', fetchFn, maxHops: 4 });
  assert.equal(target.keepCookie, false);
});
