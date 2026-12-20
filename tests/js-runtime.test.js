'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { ytDlpProcess, isYtDlp } = require('../electron/js-runtime');

test('yt-dlp gets the app as its JavaScript runtime, other tools are left alone', () => {
  const [args, options] = ytDlpProcess('C:/x/bin/yt-dlp.exe', ['https://y', '-o', 'f'], { windowsHide: true }, 'C:/Aval/Aval.exe');
  assert.deepEqual(args, ['https://y', '-o', 'f', '--js-runtimes', 'node:C:/Aval/Aval.exe']);
  assert.equal(options.windowsHide, true);
  assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, undefined, 'the app itself never runs as node');

  const [ffArgs, ffOptions] = ytDlpProcess('C:/x/bin/ffmpeg.exe', ['-i', 'a'], {}, 'C:/Aval/Aval.exe');
  assert.deepEqual(ffArgs, ['-i', 'a']);
  assert.equal(ffOptions.env, undefined);
  assert.equal(isYtDlp('/usr/bin/yt-dlp_macos'), true);
  assert.equal(isYtDlp('aria2c.exe'), false);
});
