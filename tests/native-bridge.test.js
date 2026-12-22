'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const { NativeBridge, cleanCookies, toNetscape, proof } = require('../electron/native-bridge');
const { callerFrom, encodeMessage, readMessages, run } = require('../electron/native-host');
const setup = require('../electron/native-setup');

const ALLOWED = `chrome-extension://${setup.allowedChromeIds()[0]}/`;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aval-native-'));
const testAddress = () => (process.platform === 'win32'
  ? `\\\\.\\pipe\\aval-test-${crypto.randomBytes(6).toString('hex')}`
  : path.join(os.tmpdir(), `aval-test-${crypto.randomBytes(6).toString('hex')}.sock`));
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function startBridge(dir, extra = {}) {
  const bridge = new NativeBridge({
    dir,
    address: testAddress(),
    isAllowedCaller: setup.isAllowedCaller,
    getPairing: () => ({ token: 'a'.repeat(64), port: 9090, version: '9.9.9', language: 'fr' }),
    ...extra,
  });
  return bridge.start().then(() => bridge);
}

/** A raw client of the pipe: sends lines, collects the lines it receives. */
function rawClient(address) {
  return new Promise((resolve) => {
    const socket = net.connect(address);
    const received = [];
    let closed = false;
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) { received.push(JSON.parse(buffer.slice(0, index))); buffer = buffer.slice(index + 1); }
    });
    socket.on('close', () => { closed = true; });
    socket.on('error', () => {});
    socket.on('connect', () => resolve({ socket, received, isClosed: () => closed, send: (m) => socket.write(`${JSON.stringify(m)}\n`) }));
  });
}

/** Waits until `done()` is true, 2 s at most. */
async function until(done, limitMs = 2000) {
  const end = Date.now() + limitMs;
  while (!done() && Date.now() < end) await wait(10);
}

/** The host's side of the handshake: hello, check the app's proof, prove the key. */
async function handshake(client, key, caller, { badProof = false } = {}) {
  const nonce = crypto.randomBytes(16).toString('hex');
  client.send({ type: 'hello', caller, nonce });
  // As soon as the answer is in, 2 s at most: a fixed short wait failed on a busy machine.
  await until(() => client.isClosed() || client.received.some(message => message.type === 'challenge'));
  const challenge = client.received.find(message => message.type === 'challenge');
  if (!challenge) return false;
  assert.equal(challenge.proof, proof(key, 'app', nonce), 'the app proves it knows the key');
  client.send({ type: 'auth', proof: badProof ? 'f'.repeat(64) : proof(key, 'host', challenge.nonce) });
  await until(() => client.isClosed() || client.received.some(message => message.type === 'paired'));
  return true;
}

test('the host knows which extension started it', () => {
  assert.equal(callerFrom(['node', 'host.js', `chrome-extension://${'a'.repeat(32)}/`, '--parent-window=0']), `chrome-extension://${'a'.repeat(32)}/`);
  assert.equal(callerFrom(['node', 'host.js', 'C:\\x\\com.aval.bridge.json', 'aval@avaldownloader.com']), 'firefox:aval@avaldownloader.com');
  assert.equal(callerFrom(['node', 'host.js', 'https://evil.example/']), '');
});

test('native messages are framed with a 32-bit length', async () => {
  const stream = new PassThrough();
  const got = [];
  readMessages(stream, (message) => got.push(message), () => got.push('too large'));
  const one = encodeMessage({ type: 'hello', n: 1 });
  const two = encodeMessage({ type: 'x', text: 'é'.repeat(10) });
  // Split across chunks, as pipes do.
  stream.write(Buffer.concat([one, two.subarray(0, 3)]));
  stream.write(two.subarray(3));
  await wait(10);
  assert.deepEqual(got, [{ type: 'hello', n: 1 }, { type: 'x', text: 'é'.repeat(10) }]);
  assert.equal(encodeMessage({ big: 'x'.repeat(2 * 1024 * 1024) }), null, 'the browser refuses messages over 1 MB');
});

test('only our host with the right key and an allowed extension is accepted', async () => {
  const dir = tmp();
  const bridge = await startBridge(dir);
  try {
    const key = fs.readFileSync(path.join(dir, 'native-host.key'), 'utf8');
    assert.match(key, /^[0-9a-f]{64}$/);

    const wrongKey = await rawClient(bridge.address);
    await handshake(wrongKey, key, ALLOWED, { badProof: true });
    assert.ok(wrongKey.isClosed(), 'a client without the key is cut off');
    assert.ok(!wrongKey.received.some(message => message.type === 'paired'));

    const otherExtension = await rawClient(bridge.address);
    assert.equal(await handshake(otherExtension, key, `chrome-extension://${'b'.repeat(32)}/`), false);
    assert.ok(otherExtension.isClosed(), 'another extension is cut off');

    const good = await rawClient(bridge.address);
    await handshake(good, key, ALLOWED);
    assert.deepEqual(good.received.filter(message => message.type === 'paired'), [{ type: 'paired', token: 'a'.repeat(64), port: 9090, version: '9.9.9', language: 'fr' }]);
    assert.ok(!JSON.stringify(good.received).includes(key), 'the key never crosses the pipe');
    assert.deepEqual(bridge.connected(), [ALLOWED]);
    good.socket.destroy();
  } finally {
    bridge.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the app gets one site\'s cookies, or the refusal, from the extension', async () => {
  const dir = tmp();
  const bridge = await startBridge(dir);
  try {
    assert.deepEqual(await bridge.cookiesFor('https://www.instagram.com/p/x/'), { error: 'NO_EXTENSION' });
    assert.deepEqual(await bridge.cookiesFor('file:///C:/secret'), { error: 'INVALID_URL' });

    const key = fs.readFileSync(path.join(dir, 'native-host.key'), 'utf8');
    const extension = await rawClient(bridge.address);
    await handshake(extension, key, ALLOWED);
    let answer = 'deny';
    extension.socket.on('data', () => {
      const request = extension.received.find(message => message.type === 'cookies_request' && !message.done);
      if (!request) return;
      request.done = true;
      if (answer === 'deny') extension.send({ type: 'cookies_response', id: request.id, error: 'DENIED' });
      else extension.send({ type: 'cookies_response', id: request.id, cookies: [{ domain: '.instagram.com', name: 'sessionid', value: 'v\tx', path: '/', secure: true, httpOnly: true, hostOnly: false, expirationDate: 2000000000.5 }] });
    });
    await wait(80);

    assert.deepEqual(await bridge.cookiesFor('https://www.instagram.com/p/x/'), { error: 'DENIED' });
    answer = 'allow';
    const result = await bridge.cookiesFor('https://www.instagram.com/p/x/');
    assert.deepEqual(result.cookies, [{ domain: '.instagram.com', name: 'sessionid', value: 'vx', path: '/', secure: true, httpOnly: true, hostOnly: false, expirationDate: 2000000000 }]);
    const request = extension.received.filter(message => message.type === 'cookies_request');
    assert.equal(request[0].url, 'https://www.instagram.com/p/x/', 'the extension is told which link, so it can name the site');
    extension.socket.destroy();
  } finally {
    bridge.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the host relays both ways and reconnects when the app starts later', async () => {
  const dir = tmp();
  const input = new PassThrough();
  const output = new PassThrough();
  const fromHost = [];
  readMessages(output, (message) => fromHost.push(message), () => {});
  const address = testAddress();
  // The host starts before the app: it says the app is not running.
  fs.writeFileSync(path.join(dir, 'pipe.txt'), address);
  const realExit = process.exit;
  process.exit = () => {};
  let bridge;
  let host;
  try {
    host = run({ dir, argv: ['node', 'host', ALLOWED], input, output });
    await wait(100);
    assert.deepEqual(fromHost[0], { type: 'app', running: false });

    bridge = new NativeBridge({ dir, address, isAllowedCaller: setup.isAllowedCaller, getPairing: () => ({ token: 'b'.repeat(64), port: 9091, version: '1', language: 'en' }) });
    await bridge.start();
    await wait(3500);
    assert.ok(fromHost.some(message => message.type === 'paired' && message.port === 9091), 'paired once the app is up');
  } finally {
    // The browser closing the connection ends the host (exit stubbed until then).
    input.end();
    if (host) host.stop();
    await wait(50);
    process.exit = realExit;
    if (bridge) bridge.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the host relays nothing to a pipe that cannot prove the key (someone else opened it first)', async () => {
  const dir = tmp();
  const address = testAddress();
  fs.writeFileSync(path.join(dir, 'pipe.txt'), address);
  fs.writeFileSync(path.join(dir, 'native-host.key'), 'c'.repeat(64));
  const seen = [];
  const impostor = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      seen.push(chunk);
      socket.write(`${JSON.stringify({ type: 'challenge', nonce: 'd'.repeat(32), proof: 'e'.repeat(64) })}\n`);
      socket.write(`${JSON.stringify({ type: 'cookies_request', id: '1', url: 'https://bank.example/' })}\n`);
    });
    socket.on('error', () => {});
  });
  await new Promise(resolve => impostor.listen(address, resolve));
  const input = new PassThrough();
  const output = new PassThrough();
  const toExtension = [];
  readMessages(output, (message) => toExtension.push(message), () => {});
  const realExit = process.exit;
  process.exit = () => {};
  const host = run({ dir, argv: ['node', 'host', ALLOWED], input, output });
  try {
    input.write(encodeMessage({ type: 'cookies_response', id: '1', cookies: [{ domain: 'x', name: 'n', value: 'secret' }] }));
    await wait(300);
    assert.ok(!toExtension.some(message => message.type === 'cookies_request'), 'no request reaches the extension');
    assert.ok(!seen.join('').includes('secret'), 'nothing from the extension reaches the impostor');
    assert.ok(!seen.join('').includes('c'.repeat(64)), 'the key is never sent');
  } finally {
    input.end();
    host.stop();
    await wait(50);
    process.exit = realExit;
    impostor.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cookies become a cookies.txt without line breaks or tabs from the values', () => {
  const cookies = cleanCookies([
    { domain: 'x.com', name: 'auth_token', value: 'abc', path: '/', secure: true, httpOnly: true, hostOnly: true, expirationDate: 1 },
    { domain: '.x.com', name: 'ct0', value: 'a\nb', path: '/', secure: false, httpOnly: false, hostOnly: false },
    { name: 'no-domain' },
    'junk',
  ]);
  assert.equal(cookies.length, 2);
  const text = toNetscape(cookies);
  assert.match(text, /^# Netscape HTTP Cookie File/);
  assert.ok(text.includes('#HttpOnly_x.com\tFALSE\t/\tTRUE\t1\tauth_token\tabc'));
  assert.ok(text.includes('.x.com\tTRUE\t/\tFALSE\t0\tct0\tab'));
});

test('the host is declared to the browsers for this user only', async () => {
  const dir = tmp();
  const calls = [];
  try {
    const result = await setup.installNativeHost({
      dir, execPath: 'C:\\Program Files\\Aval\\Aval.exe', platform: 'win32',
      runReg: async (args) => { calls.push(args); return args[0] === 'query' ? null : ''; },
    });
    const launcher = fs.readFileSync(result.launcher, 'utf8');
    assert.ok(launcher.includes('set ELECTRON_RUN_AS_NODE=1'));
    assert.ok(launcher.includes('"C:\\Program Files\\Aval\\Aval.exe"'));
    assert.ok(fs.existsSync(path.join(dir, 'native-host.js')));
    const chrome = JSON.parse(fs.readFileSync(path.join(dir, 'com.aval.bridge.chrome.json'), 'utf8'));
    assert.deepEqual(chrome.allowed_origins, setup.allowedChromeIds().map(id => `chrome-extension://${id}/`));
    assert.ok(chrome.allowed_origins.includes('chrome-extension://kkkdbigafnabpocggnodbleaomhhejli/'), 'the Chrome Web Store copy is accepted');
    assert.ok(setup.isAllowedCaller('chrome-extension://kkkdbigafnabpocggnodbleaomhhejli/'));
    assert.ok(chrome.allowed_origins.includes('chrome-extension://egcpnddcdmghbgpbpjnfngfiecclhjgl/'), 'the Edge Add-ons copy is accepted');
    assert.ok(setup.isAllowedCaller('chrome-extension://egcpnddcdmghbgpbpjnfngfiecclhjgl/'));
    const firefox = JSON.parse(fs.readFileSync(path.join(dir, 'com.aval.bridge.firefox.json'), 'utf8'));
    assert.deepEqual(firefox.allowed_extensions, ['aval@avaldownloader.com']);
    const adds = calls.filter(args => args[0] === 'add');
    assert.equal(adds.length, 5);
    assert.ok(adds.every(args => args[1].startsWith('HKCU\\')), 'never machine-wide');
    assert.ok(adds.find(args => args[1].includes('Mozilla'))[6].endsWith('firefox.json'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the bundled extension id comes from its public key', () => {
  const id = setup.extensionIdFromKey(setup.BUNDLED_PUBLIC_KEY);
  assert.match(id, /^[a-p]{32}$/);
  assert.ok(setup.isAllowedCaller(`chrome-extension://${id}/`));
  assert.ok(!setup.isAllowedCaller(`chrome-extension://${id}`), 'the exact origin form only');
  assert.ok(!setup.isAllowedCaller('firefox:someone@else'));
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../browser-extension/manifest.json'), 'utf8'));
  assert.ok(manifest.permissions.includes('nativeMessaging'));
});

test('macOS: the host is declared to the browsers that are there, and only to them', async () => {
  const dir = tmp();
  const home = tmp();
  const support = path.join(home, 'Library', 'Application Support');
  try {
    // Chrome and Brave are installed; Edge, Arc and Firefox are not.
    fs.mkdirSync(path.join(support, 'Google', 'Chrome'), { recursive: true });
    fs.mkdirSync(path.join(support, 'BraveSoftware', 'Brave-Browser'), { recursive: true });
    const execPath = '/Applications/Aval.app/Contents/MacOS/Aval';
    const result = await setup.installNativeHost({ dir, execPath, platform: 'darwin', home, runReg: async () => { throw new Error('no registry on macOS'); } });

    const launcher = fs.readFileSync(result.launcher, 'utf8');
    assert.ok(launcher.startsWith('#!/bin/sh\n'));
    assert.ok(launcher.includes(`ELECTRON_RUN_AS_NODE=1 exec '${execPath}'`));
    assert.equal(fs.statSync(result.launcher).mode & 0o777, 0o755);

    const chrome = path.join(support, 'Google', 'Chrome', 'NativeMessagingHosts', 'com.aval.bridge.json');
    const brave = path.join(support, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts', 'com.aval.bridge.json');
    for (const file of [chrome, brave]) {
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(manifest.path, result.launcher);
      assert.equal(manifest.type, 'stdio');
    }
    assert.equal(fs.existsSync(path.join(support, 'Microsoft Edge')), false, 'no folder for a browser that is not installed');
    assert.equal(fs.existsSync(path.join(support, 'Mozilla')), false);
    assert.equal(fs.existsSync(path.join(support, 'Arc')), false);

    // Firefox installed later (its profiles folder): declared at the next start.
    fs.mkdirSync(path.join(support, 'Firefox', 'Profiles'), { recursive: true });
    await setup.installNativeHost({ dir, execPath, platform: 'darwin', home });
    const firefox = JSON.parse(fs.readFileSync(path.join(support, 'Mozilla', 'NativeMessagingHosts', 'com.aval.bridge.json'), 'utf8'));
    assert.deepEqual(firefox.allowed_extensions, ['aval@avaldownloader.com']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the channel gets a new name at each launch, short enough for a macOS socket', () => {
  const { pipeAddress } = require('../electron/native-bridge');
  assert.notEqual(pipeAddress('me', 'win32'), pipeAddress('me', 'win32'));
  const mac = pipeAddress('me', 'darwin');
  assert.ok(Buffer.byteLength('/var/folders/ab/abcdefghijklmnopqrstuvwxyz0123/T/') + Buffer.byteLength(require('path').basename(mac)) < 104);
});
