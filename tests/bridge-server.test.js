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

// --- Proofs: the token itself is never sent (extension 3.5 and later) -------------------------

const crypto = require('crypto');
const { bridgeProof } = require('../electron/bridge-server');

async function provingBridge({ onLinks, decisionWaitMs, onExtension } = {}) {
  const token = 'd'.repeat(64);
  const links = [];
  const bridge = new BridgeServer({
    getToken: () => token, setToken: () => {}, version: '9.9.9', getLanguage: () => 'en',
    onIntercept: () => {}, onLinks: onLinks || ((data) => { links.push(data); }), decisionWaitMs, onExtension,
  });
  const port = await bridge.listen([0]);
  const raw = (path, { authorization, text } = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body: text,
  });
  const ping = async () => {
    const nonce = crypto.randomBytes(16).toString('hex');
    return { nonce, answer: await (await raw(`/ping?n=${nonce}`)).json() };
  };
  /** A request signed as the extension signs it. */
  const signed = async (path, body, change = {}) => {
    const { answer } = await ping();
    const text = JSON.stringify(body);
    const digest = crypto.createHash('sha256').update(text).digest('hex');
    const proof = bridgeProof(change.token || token, 'ext', answer.challenge, change.path || path, digest);
    return { challenge: answer.challenge, authorization: `Aval ${answer.challenge}:${proof}`, text: change.text || text };
  };
  return { bridge, raw, ping, signed, links, token };
}

const LINK = { source: 'download', links: [{ url: 'https://example.com/a.zip' }] };

test('the app proves it knows the token, without the token being sent to it', async () => {
  const { bridge, ping, raw, token } = await provingBridge();
  try {
    const { nonce, answer } = await ping();
    assert.equal(answer.proof, bridgeProof(token, 'app', nonce));
    assert.match(answer.challenge, /^[0-9a-f]{32}$/);
    assert.ok(!JSON.stringify(answer).includes(token));
    assert.notEqual((await ping()).answer.proof, answer.proof, 'another number, another proof: nothing to replay');
    const plain = await (await raw('/ping')).json();
    assert.equal(plain.proof, undefined, 'no number given, nothing signed');
    assert.equal((await (await raw('/ping?n=zz')).json()).proof, undefined);
  } finally {
    bridge.close();
  }
});

test('a request signed for this address and this content passes once, and only that', async () => {
  const { bridge, raw, signed, links } = await provingBridge();
  try {
    const good = await signed('/links', LINK);
    assert.equal((await raw('/links', good)).status, 200);
    assert.equal(links.length, 1);
    assert.equal((await raw('/links', good)).status, 401, 'the same signature does not pass twice');

    const otherBody = await signed('/links', LINK, { text: JSON.stringify({ source: 'download', links: [{ url: 'https://evil.example/b.zip' }] }) });
    assert.equal((await raw('/links', otherBody)).status, 401, 'signed for another content');
    const otherPath = await signed('/links', LINK, { path: '/intercept' });
    assert.equal((await raw('/links', otherPath)).status, 401, 'signed for another address');
    const otherToken = await signed('/links', LINK, { token: 'e'.repeat(64) });
    assert.equal((await raw('/links', otherToken)).status, 401, 'signed with another token');
    assert.equal((await raw('/links', { authorization: `Aval ${'0'.repeat(32)}:${'0'.repeat(64)}`, text: JSON.stringify(LINK) })).status, 401, 'a number the app never gave');
    assert.equal(links.length, 1, 'none of them reached the app');
  } finally {
    bridge.close();
  }
});

test('a download handed over waits for the user\'s answer in the app', async () => {
  let decide;
  const { bridge, raw, signed } = await provingBridge({ onLinks: () => new Promise((resolve) => { decide = resolve; }), decisionWaitMs: 40 });
  try {
    const first = await (await raw('/links', await signed('/links', { ...LINK, wait: true }))).json();
    assert.equal(first.decision, 'pending', 'not answered yet: the extension asks again');
    assert.match(first.ticket, /^[0-9a-f]{32}$/);
    assert.equal((await (await raw('/decision', await signed('/decision', { ticket: first.ticket }))).json()).decision, 'pending');
    decide('accepted');
    const last = await (await raw('/decision', await signed('/decision', { ticket: first.ticket }))).json();
    assert.equal(last.decision, 'accepted');
    assert.equal((await raw('/decision', await signed('/decision', { ticket: first.ticket }))).status, 404, 'answered: the ticket is gone');
    assert.equal((await raw('/decision', { text: JSON.stringify({ ticket: first.ticket }) })).status, 401, 'and it is not for an unpaired caller');

    // Without "wait" (a right-click, an older extension), the answer is immediate.
    const quick = await (await raw('/links', await signed('/links', LINK))).json();
    assert.deepEqual(quick, { success: true });
  } finally {
    bridge.close();
  }
});

test('a token that exists is not an extension: only a caller that holds it is one', async () => {
  let token = '';
  let seen = 0;
  const bridge = new BridgeServer({
    getToken: () => token, setToken: (value) => { token = value; },
    onIntercept() {}, onLinks() {}, onExtension: () => { seen++; },
  });
  const port = await bridge.listen([0]);
  const ping = (auth) => fetch(`http://127.0.0.1:${port}/ping`, {
    method: 'POST', headers: { Origin: ORIGIN, ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
  });
  try {
    // What macOS does when the app starts, for the Safari extension: no browser is involved.
    const made = bridge.tokenForExtension();
    assert.equal(bridge.isPaired(), true);
    assert.equal(seen, 0);
    await ping();
    await ping('f'.repeat(64));
    assert.equal(seen, 0);
    assert.equal((await (await ping(made)).json()).paired, true);
    assert.equal(seen, 1);
  } finally {
    bridge.close();
  }
});

test('a signed request counts as an extension only once its proof is checked; a hello asks for nothing', async () => {
  let seen = 0;
  const { bridge, raw, ping, signed, links } = await provingBridge({ onExtension: () => { seen++; } });
  try {
    // Anyone gets a number from a ping: a made-up proof on it is refused, and counts for nothing.
    const { answer } = await ping();
    const forged = { authorization: `Aval ${answer.challenge}:${'0'.repeat(64)}`, text: '{}' };
    assert.equal((await raw('/hello', forged)).status, 401);
    assert.equal((await raw('/links', await signed('/links', LINK, { token: 'e'.repeat(64) }))).status, 401);
    assert.equal((await raw('/hello', { text: '{}' })).status, 401);
    assert.equal(seen, 0);
    assert.equal((await raw('/hello', await signed('/hello', {}))).status, 200);
    assert.equal(seen, 1);
    assert.equal(links.length, 0, 'a hello starts nothing');
  } finally {
    bridge.close();
  }
});
