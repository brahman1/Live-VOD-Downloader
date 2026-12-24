'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { privateArgs, configText, splitSecrets, hideSecrets } = require('../electron/private-config');
const { EventEmitter } = require('events');
const { checkLive } = require('../electron/live-check');

test('cookies go in a private file, never on the command line', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-test-'));
  const cookie = `Cookie: a=1; b="x y"; c=it's`;
  const run = privateArgs(['--add-header', cookie], base);
  assert.equal(run.args[0], '--config-locations');
  assert.ok(!run.args.join(' ').includes('a=1'), 'the cookie value is not an argument');
  const file = run.args[1];
  assert.equal(fs.readFileSync(file, 'utf8'), `--add-header 'Cookie: a=1; b="x y"; c=it'"'"'s'\n`);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }
  run.dispose();
  run.dispose();
  assert.equal(fs.existsSync(path.dirname(file)), false, 'removed when the run ends');
  fs.rmSync(base, { recursive: true, force: true });
});

test('nothing to hide: no file', () => {
  const run = privateArgs([]);
  assert.deepEqual(run.args, []);
});

test('a value cannot add a second option line', () => {
  assert.throws(() => configText(['--add-header', 'Cookie: a=1\n--exec calc']));
  assert.throws(() => configText(['not-an-option']));
  assert.equal(configText(['--no-mtime']), '--no-mtime\n');
});

test('a proxy and its password leave the command line, whatever starts yt-dlp', async () => {
  const proxy = 'http://alice:S3cret-pw@proxy.example:8080';
  assert.deepEqual(splitSecrets(['https://x', '--limit-rate', '50K', '--proxy', proxy, '--no-playlist']),
    { open: ['https://x', '--limit-rate', '50K', '--no-playlist'], secret: ['--proxy', proxy] });

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-test-'));
  const run = hideSecrets(['https://x', '--proxy', proxy, '--quiet'], base);
  assert.deepEqual(run.args.slice(2), ['https://x', '--quiet']);
  assert.ok(!run.args.join(' ').includes('S3cret'));
  assert.equal(fs.readFileSync(run.args[1], 'utf8'), `--proxy '${proxy}'\n`);
  run.dispose();
  assert.deepEqual(fs.readdirSync(base), [], 'removed when the run ends');
  fs.rmSync(base, { recursive: true, force: true });

  const plain = hideSecrets(['https://x', '--quiet']);
  assert.deepEqual(plain.args, ['https://x', '--quiet'], 'no proxy: no file');

  // The live check, as the app starts it every few minutes for each watched channel.
  let started = null;
  let fileWhileRunning = '';
  const spawnFn = (_bin, args) => {
    started = args;
    fileWhileRunning = fs.readFileSync(args[args.indexOf('--config-locations') + 1], 'utf8');
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.kill = () => {};
    setImmediate(() => { proc.stdout.emit('data', Buffer.from('True|is_live|42\n')); proc.emit('close', 0); });
    return proc;
  };
  assert.deepEqual(await checkLive('yt-dlp', 'https://www.twitch.tv/someone', ['--proxy', proxy], spawnFn), { state: 'live', liveId: '42' });
  assert.ok(!started.join(' ').includes('S3cret') && !started.includes('--proxy'), 'not an argument');
  assert.ok(fileWhileRunning.includes(proxy), 'yt-dlp still gets it');
  assert.equal(fs.existsSync(started[started.indexOf('--config-locations') + 1]), false, 'and the file is gone after the check');
});
