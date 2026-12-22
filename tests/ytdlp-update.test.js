'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const update = require('../electron/ytdlp-update');
const { verifyDetached } = require('../electron/openpgp-verify');

// --- A signer of our own, to make releases for the tests ---------------------------------------

const signer = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = signer.publicKey.export({ format: 'jwk' });
const KEY = { n: jwk.n, e: jwk.e };
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

/** A detached OpenPGP signature as gpg makes it (version 4, binary file, RSA, SHA-256). */
function sign(data, { when = 2_000_000_000, privateKey = signer.privateKey } = {}) {
  const time = Buffer.alloc(4);
  time.writeUInt32BE(when);
  const hashed = Buffer.concat([Buffer.from([5, 2]), time]); // one subpacket: when it was made
  const head = Buffer.concat([Buffer.from([4, 0, 1, 8, hashed.length >> 8, hashed.length & 255]), hashed]);
  const trailer = Buffer.from([4, 0xff, 0, 0, 0, 0]);
  trailer.writeUInt32BE(head.length, 2);
  const value = crypto.createSign('sha256').update(data).update(head).update(trailer).sign(privateKey);
  const bits = Buffer.alloc(2);
  bits.writeUInt16BE(value.length * 8 - Math.clz32(value[0]) + 24);
  const body = Buffer.concat([head, Buffer.from([0, 0, 0, 0]), bits, value]); // no unhashed part, 2 bytes of hash
  return Buffer.concat([Buffer.from([0xc2, 255, 0, 0, body.length >> 8, body.length & 255]), body]);
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const sumsFor = (files) => Buffer.from(Object.entries(files).map(([name, data]) => `${sha256(data)}  ${name}`).join('\n') + '\n');
const NAME = 'yt-dlp.exe';
const OPTIONS = { key: KEY, notBefore: 1_900_000_000 };

function tempBin() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-ytdlp-'));
  const shipped = path.join(dir, 'shipped', NAME);
  const file = path.join(dir, 'user', NAME);
  fs.mkdirSync(path.dirname(shipped));
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(shipped, 'yt-dlp as shipped');
  return { dir, shipped, file, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** yt-dlp's release pages: the "latest" redirect, the signed list, the program. */
function releases({ version = '2027.01.05', program = Buffer.from('yt-dlp 2027.01.05'), sums, signature, when } = {}) {
  const list = sums || sumsFor({ [NAME]: program, 'yt-dlp_linux': Buffer.from('linux') });
  const files = { 'SHA2-256SUMS': list, 'SHA2-256SUMS.sig': signature || sign(list, { when }), [NAME]: program };
  const asked = [];
  const fetchFn = async (url) => {
    asked.push(url.split('/').pop());
    if (url.endsWith('/releases/latest')) return { headers: new Headers({ location: `https://github.com/yt-dlp/yt-dlp/releases/tag/${version}` }) };
    const data = files[url.split('/').pop()];
    if (!data || !url.includes(`/download/${version}/`)) return { ok: false, status: 404 };
    return { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.length), body: new Response(data).body };
  };
  return { fetchFn, asked, version, program };
}

// --- The real thing: yt-dlp's key and one of its releases ---------------------------------------

test('yt-dlp\'s own key checks a release as yt-dlp published it', () => {
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'yt-dlp-2026.12.12-sums.json'), 'utf8'));
  const sums = Buffer.from(real.sums, 'base64');
  const signature = Buffer.from(real.signature, 'base64');
  assert.equal(verifyDetached(sums, signature, update.YTDLP_SIGNING_KEY), true);
  assert.equal(update.signedAt(signature), update.PINNED.signedAt, 'the oldest release accepted is the one shipped');
  const hashes = update.signedHashes(sums, signature);
  assert.match(hashes.get('yt-dlp.exe'), /^[0-9a-f]{64}$/);

  // What the installers are built with is that release, by the same hashes.
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'download-bins.js'), 'utf8');
  assert.match(script, /YTDLP_VERSION = require\('\.\.\/electron\/ytdlp-update'\)\.PINNED\.version/);
  assert.equal(update.PINNED.version, '2026.12.12');
  for (const name of ['yt-dlp.exe', 'yt-dlp_linux']) {
    assert.ok(script.includes(`name: '${name}', sha256: '${hashes.get(name)}'`), `${name}: the pinned hash is the signed one`);
  }

  // One character changed, or a release signed before the shipped one: refused.
  const altered = Buffer.from(sums.toString('utf8').replace(/^./, (c) => (c === '0' ? '1' : '0')));
  assert.equal(update.signedHashes(altered, signature), null);
  assert.equal(update.signedHashes(sums, signature, { notBefore: update.PINNED.signedAt + 1 }), null);
});

test('a list of hashes counts only when yt-dlp signed it', () => {
  const list = sumsFor({ [NAME]: Buffer.from('a') });
  assert.equal(update.signedHashes(list, sign(list), OPTIONS).get(NAME), sha256('a'));
  assert.equal(update.signedHashes(list, sign(list, { privateKey: other.privateKey }), OPTIONS), null, 'signed by someone else');
  assert.equal(update.signedHashes(Buffer.concat([list, Buffer.from('x')]), sign(list), OPTIONS), null, 'changed after signing');
  assert.equal(update.signedHashes(list, sign(list, { when: 1_800_000_000 }), OPTIONS), null, 'an old release put back');
  assert.equal(update.signedHashes(list, Buffer.from('not a signature'), OPTIONS), null);
  assert.equal(update.signedHashes(list, Buffer.alloc(0), OPTIONS), null);
});

// --- Before yt-dlp is used ---------------------------------------------------------------------

test('the yt-dlp in the user\'s folder runs only when it is the shipped one or a signed release', () => {
  const { shipped, file, done } = tempBin();
  try {
    const check = () => update.ensureTrusted(file, { bundledFile: shipped, ...OPTIONS });
    assert.equal(check(), 'replaced', 'first start: the shipped one is copied');
    assert.equal(check(), 'shipped');

    // Something else was put in its place.
    fs.writeFileSync(file, 'not yt-dlp');
    assert.equal(check(), 'replaced');
    assert.equal(fs.readFileSync(file, 'utf8'), 'yt-dlp as shipped');

    // A release installed by Aval: its signed list is next to it.
    const program = Buffer.from('yt-dlp 2027.01.05');
    const list = sumsFor({ [NAME]: program });
    fs.writeFileSync(file, program);
    fs.writeFileSync(`${file}.SHA2-256SUMS`, list);
    fs.writeFileSync(`${file}.SHA2-256SUMS.sig`, sign(list));
    fs.writeFileSync(`${file}.version`, '2027.01.05\n');
    assert.equal(check(), 'signed');
    assert.equal(update.installedVersion(file), '2027.01.05');

    // The program changed afterwards, its list left in place: no longer the signed one.
    fs.writeFileSync(file, 'yt-dlp 2027.01.05 with something added');
    assert.equal(check(), 'replaced');
    assert.equal(fs.readFileSync(file, 'utf8'), 'yt-dlp as shipped');
    assert.deepEqual(fs.readdirSync(path.dirname(file)), [NAME], 'the list of the refused file is gone too');
    assert.equal(update.installedVersion(file), update.PINNED.version);

    // An old yt-dlp with its (real, old) signed list: refused as well.
    fs.writeFileSync(file, program);
    fs.writeFileSync(`${file}.SHA2-256SUMS`, list);
    fs.writeFileSync(`${file}.SHA2-256SUMS.sig`, sign(list, { when: 1_800_000_000 }));
    assert.equal(check(), 'replaced');

    // From the source folder, with nothing shipped to compare with: left as it is.
    fs.writeFileSync(file, 'a developer\'s yt-dlp');
    assert.equal(update.ensureTrusted(file, { bundledFile: path.join(path.dirname(shipped), 'none'), ...OPTIONS }), 'unchecked');
    assert.equal(fs.readFileSync(file, 'utf8'), 'a developer\'s yt-dlp');
  } finally {
    done();
  }
});

// --- Updates -----------------------------------------------------------------------------------

test('a new release is installed once its hash is found in the list yt-dlp signed', async () => {
  const { shipped, file, done } = tempBin();
  try {
    fs.copyFileSync(shipped, file);
    const { fetchFn, asked, program } = releases();
    const result = await update.update({ file, fetchFn, runExe: async () => '2027.01.05', isIdle: () => true, ...OPTIONS });
    assert.deepEqual(result, { updated: true, version: '2027.01.05' });
    assert.deepEqual(fs.readFileSync(file), program);
    assert.deepEqual(asked, ['latest', 'SHA2-256SUMS', 'SHA2-256SUMS.sig', NAME]);
    assert.equal(update.ensureTrusted(file, { bundledFile: shipped, ...OPTIONS }), 'signed', 'and it is accepted at the next start');
    assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), [NAME, `${NAME}.SHA2-256SUMS`, `${NAME}.SHA2-256SUMS.sig`, `${NAME}.version`], 'nothing left behind');

    // Nothing newer: nothing is downloaded.
    const again = releases();
    assert.deepEqual(await update.update({ file, fetchFn: again.fetchFn, ...OPTIONS }), { updated: false, version: '2027.01.05' });
    assert.deepEqual(again.asked, ['latest']);
  } finally {
    done();
  }
});

test('an update that cannot be proven yt-dlp\'s changes nothing', async () => {
  const cases = [
    ['a list signed by someone else', (list) => ({ signature: sign(list, { privateKey: other.privateKey }) }), /not signed by yt-dlp/],
    ['a list changed after signing', (list) => ({ sums: Buffer.concat([list, Buffer.from('\n')]), signature: sign(list) }), /not signed by yt-dlp/],
    ['an old release offered as the latest', () => ({ when: 1_800_000_000 }), /not signed by yt-dlp/],
    ['a program that is not the one in the list', (list) => ({ sums: list, program: Buffer.from('something else') }), /SHA-256 mismatch/],
    ['a list without this program', () => ({ sums: sumsFor({ 'yt-dlp_linux': Buffer.from('linux') }), signature: sign(sumsFor({ 'yt-dlp_linux': Buffer.from('linux') })) }), /no SHA-256 for yt-dlp\.exe/],
  ];
  for (const [what, change, error] of cases) {
    const { shipped, file, done } = tempBin();
    try {
      fs.copyFileSync(shipped, file);
      const list = sumsFor({ [NAME]: Buffer.from('yt-dlp 2027.01.05') });
      let ran = false;
      const result = await update.update({ file, fetchFn: releases(change(list)).fetchFn, runExe: async () => { ran = true; return '2027.01.05'; }, ...OPTIONS });
      assert.equal(result.updated, false, what);
      assert.match(result.error, error, what);
      assert.equal(ran, false, `${what}: the file was never run`);
      assert.equal(fs.readFileSync(file, 'utf8'), 'yt-dlp as shipped', what);
      assert.deepEqual(fs.readdirSync(path.dirname(file)), [NAME], what);
    } finally {
      done();
    }
  }

  // A real but older yt-dlp behind the "latest" name: it says its own version, and is not kept.
  const { shipped, file, done } = tempBin();
  try {
    fs.copyFileSync(shipped, file);
    const result = await update.update({ file, fetchFn: releases().fetchFn, runExe: async () => '2026.12.20', ...OPTIONS });
    assert.match(result.error, /reports 2026\.12\.20, not 2027\.01\.05/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'yt-dlp as shipped');
  } finally {
    done();
  }
});
