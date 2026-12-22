'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { ytDlpProcess, isYtDlp } = require('../electron/js-runtime');

test('yt-dlp gets the app as its JavaScript runtime, other tools are left alone', () => {
  const [args, options] = ytDlpProcess('C:/x/bin/yt-dlp.exe', ['https://y', '-o', 'f'], { windowsHide: true }, 'C:/Aval/Aval.exe');
  assert.deepEqual(args, ['--ignore-config', 'https://y', '-o', 'f', '--js-runtimes', 'node:C:/Aval/Aval.exe']);
  assert.equal(options.windowsHide, true);
  assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, undefined, 'the app itself never runs as node');

  const [ffArgs, ffOptions] = ytDlpProcess('C:/x/bin/ffmpeg.exe', ['-i', 'a'], {}, 'C:/Aval/Aval.exe');
  assert.deepEqual(ffArgs, ['-i', 'a']);
  assert.equal(ffOptions.env, undefined);
  assert.equal(isYtDlp('/usr/bin/yt-dlp_macos'), true);
  assert.equal(isYtDlp('aria2c.exe'), false);
});

test('yt-dlp never reads a config file it finds on disk', () => {
  const [args] = ytDlpProcess('/opt/Aval/bin/yt-dlp_linux', ['-P', 'home:/home/u/Downloads', 'https://y'], {}, '');
  assert.deepEqual(args, ['--ignore-config', '-P', 'home:/home/u/Downloads', 'https://y']);
});

test('every yt-dlp run in the app goes through the helper', () => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', 'electron');
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(dir, name), 'utf8');
    // A yt-dlp binary spawned with a bare argument list would read yt-dlp.conf again.
    assert.ok(!/spawn\(\s*ytDlpPath\s*,\s*\[/.test(source), `${name} spawns yt-dlp without ytDlpProcess`);
  }
});
