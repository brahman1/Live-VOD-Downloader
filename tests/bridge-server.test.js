'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { BridgeServer, sanitizeLinks } = require('../electron/bridge-server');

const ORIGIN = 'chrome-extension://abcdefghijklmnop';

async function startBridge() {
  let token = '';
  const received = { intercept: [], links: [], sessions: [] };
  const bridge = new BridgeServer({
    getToken: () => token,
    setToken: (value) => { token = value; },
    version: '9.9.9',
    getLanguage: () => 'fr',
    onIntercept: (data) => received.intercept.push(data),
    onLinks: (data) => received.links.push(data),
    onSession: (data) => received.sessions.push(data),
  });
  const port = await bridge.listen([0]);
  const call = (path, { method = 'POST', body, auth, origin = ORIGIN } = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      ...(origin ? { Origin: origin } : {}),
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { bridge, call, received, getToken: () => token };
}

test('only extension origins are answered', async () => {
  const { bridge, call } = await startBridge();
  try {
    assert.equal((await call('/ping', { method: 'GET', origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('/ping', { method: 'GET', origin: null })).status, 403);
    const ping = await call('/ping', { method: 'GET', origin: 'moz-extension://1234-abcd' });
    assert.equal(ping.status, 200);
    assert.deepEqual(await ping.json(), { app: 'livevault', version: '9.9.9', language: 'fr', paired: false });
    // What Chrome really sends: POST carries the extension Origin, GET from an extension carries none.
    assert.equal((await call('/ping', { origin: ORIGIN })).status, 200);
    assert.equal((await call('/ping', { origin: null })).status, 403);
  } finally {
    bridge.close();
  }
});

test('downloads require the token obtained by pairing with the app code', async () => {
  const { bridge, call, received, getToken } = await startBridge();
  try {
    const link = { source: 'download', links: [{ url: 'https://example.com/a.zip' }] };
    assert.equal((await call('/links', { body: link })).status, 401);
    assert.equal((await call('/pair', { body: { code: '123456' } })).status, 410, 'no code generated yet');

    const { code } = bridge.createPairingCode();
    const wrong = code === '000000' ? '000001' : '000000';
    assert.equal((await call('/pair', { body: { code: wrong } })).status, 403);
    const paired = await call('/pair', { body: { code } });
    const { token } = await paired.json();
    assert.equal(token, getToken());
    assert.equal((await call('/pair', { body: { code } })).status, 410, 'a code works once');

    assert.equal((await call('/links', { body: link, auth: 'nope' })).status, 401);
    assert.equal((await call('/links', { body: link, auth: token })).status, 200);
    assert.equal(received.links[0].links[0].url, 'https://example.com/a.zip');
    assert.equal((await (await call('/ping', { method: 'GET', auth: token })).json()).paired, true);

    bridge.revoke();
    assert.equal((await call('/links', { body: link, auth: token })).status, 401, 'revoked tokens stop working');
  } finally {
    bridge.close();
  }
});

test('five wrong codes burn the pairing code', async () => {
  const { bridge, call } = await startBridge();
  try {
    const { code } = bridge.createPairingCode();
    const wrong = code === '999999' ? '999998' : '999999';
    for (let i = 0; i < 5; i++) await call('/pair', { body: { code: wrong } });
    assert.equal((await call('/pair', { body: { code } })).status, 410);
  } finally {
    bridge.close();
  }
});

test('a busy port falls back to the next one', async () => {
  const blocker = net.createServer();
  await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
  const busy = blocker.address().port;
  const bridge = new BridgeServer({ getToken: () => '', setToken() {}, onIntercept() {}, onLinks() {} });
  try {
    const port = await bridge.listen([busy, 0]);
    assert.notEqual(port, busy);
  } finally {
    bridge.close();
    blocker.close();
  }
});

test('links are validated, deduplicated and capped', () => {
  const data = sanitizeLinks({
    source: 'page',
    pageUrl: 'https://site.example/list',
    links: [
      { url: 'https://site.example/a.zip', text: 'A' },
      { url: 'https://site.example/a.zip' },
      { url: 'javascript:alert(1)' },
      { url: 'file:///C:/secret.txt' },
      { url: 'ftp://mirror.example/b.iso', size: 42 },
    ],
  });
  assert.deepEqual(data.links.map(l => l.url), ['https://site.example/a.zip', 'ftp://mirror.example/b.iso']);
  assert.equal(data.referer, 'https://site.example/list');
  assert.throws(() => sanitizeLinks({ links: [{ url: 'javascript:1' }] }));
  // The address the browser ended on travels with its link, when it is a real, different one.
  const followed = sanitizeLinks({ source: 'download', links: [
    { url: 'https://get.example/app.exe', finalUrl: 'https://mirror.example/pub/app.exe' },
    { url: 'https://get.example/b.exe', finalUrl: 'javascript:alert(1)' },
    { url: 'https://get.example/c.exe', finalUrl: 'https://get.example/c.exe' },
  ] });
  assert.deepEqual(followed.links.map(l => l.finalUrl), ['https://mirror.example/pub/app.exe', undefined, undefined]);
  const injected = sanitizeLinks({ cookies: 'a=1\r\nX-Evil: 1', links: [{ url: 'https://x.example/f.bin' }] });
  assert.equal(injected.cookies, 'a=1X-Evil: 1');
  const many = sanitizeLinks({ links: Array.from({ length: 900 }, (_, i) => ({ url: `https://x.example/${i}.bin` })) });
  assert.equal(many.links.length, 500);
});

test('Safari: its extension origin is answered, and a shared sign-in needs the token', async () => {
  const { bridge, call, received } = await startBridge();
  const SAFARI = 'safari-web-extension://4c1e8a5e-62d1-4a3b-9d2e-0123456789ab';
  try {
    assert.equal((await call('/ping', { origin: SAFARI })).status, 200);
    assert.equal((await call('/ping', { origin: 'safari-web-extension://evil.example/x' })).status, 403);
    const token = bridge.tokenForExtension();
    const session = { url: 'https://www.instagram.com/p/x/', domains: ['instagram.com', '.Instagram.com', 'bad domain'], cookies: [{ domain: '.instagram.com', name: 'sessionid', value: 'v' }] };
    assert.equal((await call('/session', { origin: SAFARI, body: session })).status, 401, 'never without the token');
    assert.equal(received.sessions.length, 0);
    assert.equal((await call('/session', { origin: SAFARI, body: session, auth: token })).status, 200);
    assert.deepEqual(received.sessions[0].domains, ['instagram.com']);
    assert.equal(received.sessions[0].url, 'https://www.instagram.com/p/x/');
    const empty = await call('/session', { origin: SAFARI, body: { ...session, cookies: [] }, auth: token });
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).error, 'NO_SESSION');
    assert.equal((await call('/session', { origin: SAFARI, body: { ...session, url: 'file:///etc/passwd' }, auth: token })).status, 400);
  } finally {
    bridge.close();
  }
});

test('a shared sign-in never covers a whole top-level domain', () => {
  const { sanitizeSession } = require('../electron/bridge-server');
  const cookies = [{ name: 'a', value: 'b', domain: '.example.com' }];
  assert.throws(() => sanitizeSession({ url: 'https://example.com/', domains: ['com'], cookies }), /No site/);
  assert.throws(() => sanitizeSession({ url: 'https://example.co.uk/', domains: ['.co.uk', 'localhost'], cookies }), /No site/);
  assert.deepEqual(sanitizeSession({ url: 'https://example.com/', domains: ['com', '.Example.com'], cookies }).domains, ['example.com']);
});
