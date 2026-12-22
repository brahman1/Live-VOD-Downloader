'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const fs = require('fs');
const {
  Aria2Engine, bitfieldToBuckets, toProgress, formatEta, globalOptionsFromSettings,
} = require('../electron/aria2-engine');

/** Fake aria2c: a process stub plus a JSON-RPC handler. */
function fakeAria2({ spawnError, statuses = {} } = {}) {
  const calls = [];
  let spawnArgs = null;
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = () => proc.emit('exit', null);

  let conf = '';
  const spawnFn = (bin, args) => {
    spawnArgs = args;
    const confArg = args.find(a => a.startsWith('--conf-path='));
    if (confArg) conf = fs.readFileSync(confArg.slice('--conf-path='.length), 'utf8');
    if (spawnError) setImmediate(() => proc.emit('error', Object.assign(new Error('spawn failed'), { code: spawnError })));
    return proc;
  };
  const results = {
    'aria2.getVersion': () => ({ version: '1.37.0' }),
    'aria2.addUri': () => 'gid1',
    'aria2.forcePause': () => 'gid1',
    'aria2.unpause': () => 'gid1',
    'aria2.forceRemove': () => 'gid1',
    'aria2.removeDownloadResult': () => 'OK',
    'aria2.tellStatus': (params) => ({ status: 'removed', gid: params[1] }),
  };
  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    let payload;
    if (body.method === 'system.multicall') {
      // Like real aria2: multicall takes only the array; tokens live in each inner call.
      payload = Array.isArray(body.params[0])
        ? { result: body.params[0].map(call => [statuses[call.params[1]]]) }
        : { error: { code: 1, message: 'multicall expects an array' } };
    } else {
      const handler = results[body.method];
      payload = handler ? { result: handler(body.params.slice(1)) } : { error: { code: 1, message: 'unknown' } };
    }
    return { json: async () => payload };
  };
  return { spawnFn, fetchFn, calls, proc, get args() { return spawnArgs; }, get conf() { return conf; } };
}

test('bitfield buckets reflect completed pieces in order', () => {
  // 8 pieces, first 4 done: 0xF0
  assert.deepEqual(bitfieldToBuckets('f0', 8, 4), [1, 1, 0, 0]);
  assert.deepEqual(bitfieldToBuckets('a0', 4, 2), [0.5, 0.5]);
  assert.deepEqual(bitfieldToBuckets('ff', 3, 48), [1, 1, 1], 'never more buckets than pieces');
  assert.deepEqual(bitfieldToBuckets('', 10), []);
});

test('progress maps aria2 numbers to the app format', () => {
  const p = toProgress({
    totalLength: String(100 * 1024 * 1024), completedLength: String(25 * 1024 * 1024),
    downloadSpeed: String(5 * 1024 * 1024), connections: '16', numPieces: '4', bitfield: '80',
    files: [{ path: 'C:/dl/file.zip' }],
  });
  assert.equal(p.percent, 25);
  assert.equal(p.speed, '5.00MiB/s');
  assert.equal(p.eta, '00:15');
  assert.equal(p.size, '100.00MiB');
  assert.equal(p.connections, 16);
  assert.deepEqual(p.segments, [1, 0, 0, 0]);
  assert.equal(p.destination, 'C:/dl/file.zip');
  assert.equal(formatEta(3725), '1:02:05');
});

test('settings become aria2 global options; SOCKS proxies are refused', () => {
  assert.deepEqual(globalOptionsFromSettings({ speedLimitKBps: 0, proxy: '' }),
    { 'max-overall-download-limit': '0', 'all-proxy': '' });
  assert.deepEqual(globalOptionsFromSettings({ speedLimitKBps: 800, proxy: 'http://p:3128' }),
    { 'max-overall-download-limit': '800K', 'all-proxy': 'http://p:3128' });
  assert.throws(() => globalOptionsFromSettings({ speedLimitKBps: 0, proxy: 'socks5://127.0.0.1:1080' }),
    { code: 'ARIA2_PROXY_UNSUPPORTED' });
});

test('engine starts aria2 locked to localhost with a secret, and tracks downloads', async () => {
  const fake = fakeAria2({ statuses: { gid1: { gid: 'gid1', status: 'complete' } } });
  const engine = new Aria2Engine({ binPath: 'aria2c', spawnFn: fake.spawnFn, fetchFn: fake.fetchFn, pollMs: 60_000 });
  await engine.start({ 'max-overall-download-limit': '500K' });

  assert.ok(fake.args.includes('--rpc-listen-all=false'));
  assert.ok(!fake.args.some(a => a.includes('rpc-secret')), 'the secret is never on the command line');
  const confPath = fake.args.find(a => a.startsWith('--conf-path=')).slice('--conf-path='.length);
  assert.equal(fs.existsSync(confPath), false, 'the settings file is gone once aria2 is up');
  assert.ok(fake.args.includes(`--stop-with-process=${process.pid}`));
  assert.ok(fake.args.includes('--max-overall-download-limit=500K'));
  const secret = /^rpc-secret=([0-9a-f]{32})$/m.exec(fake.conf)[1];
  assert.ok(fake.calls.every(c => c.params[0] === `token:${secret}`), 'every call is authenticated');
  // (multicall is checked below: its inner calls carry the token)

  const gid = await engine.add('https://example.com/a.zip', { dir: 'C:/dl', out: 'a.zip', headers: ['Referer: https://example.com'] });
  assert.equal(gid, 'gid1');
  const addCall = fake.calls.find(c => c.method === 'aria2.addUri');
  assert.deepEqual(addCall.params[1], ['https://example.com/a.zip']);
  assert.equal(addCall.params[2].out, 'a.zip');
  assert.equal(addCall.params[2].split, '16');

  const seen = [];
  engine.on('status', s => seen.push(s.status));
  await engine.poll();
  assert.deepEqual(seen, ['complete']);
  const multicall = fake.calls.find(c => c.method === 'system.multicall');
  assert.ok(multicall.params[0].every(inner => inner.params[0] === `token:${secret}`));
  assert.equal(engine.has('gid1'), false, 'finished downloads are no longer tracked');
  engine.stop();
});

test('a missing aria2c binary is reported as ARIA2_MISSING', async () => {
  const fake = fakeAria2({ spawnError: 'ENOENT' });
  const engine = new Aria2Engine({ binPath: 'aria2c', spawnFn: fake.spawnFn, fetchFn: async () => { throw new Error('refused'); } });
  await assert.rejects(engine.start(), { code: 'ARIA2_MISSING' });
  assert.equal(engine.isRunning(), false);
});

test('a plain file never turns into a torrent, and a new one never writes into an existing file', async () => {
  const fake = fakeAria2();
  const engine = new Aria2Engine({ binPath: 'aria2c', spawnFn: fake.spawnFn, fetchFn: fake.fetchFn, pollMs: 60_000 });
  await engine.start();
  await engine.add('https://example.com/a.zip', { dir: 'C:/dl', out: 'a.zip', plainFile: true, fresh: true });
  const options = fake.calls.find(c => c.method === 'aria2.addUri').params[2];
  assert.equal(options['follow-torrent'], 'false');
  assert.equal(options['follow-metalink'], 'false');
  assert.equal(options.continue, 'false');
  engine.stop();
});
