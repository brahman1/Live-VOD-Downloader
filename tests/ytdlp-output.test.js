'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { movedPath } = require('../electron/ytdlp-output');

test('the finished file is found alone, and among the lines read with it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-out-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'me_irl_moo_480p.mp4');
  fs.writeFileSync(file, 'x');

  assert.deepEqual(movedPath(`${file}\r\n`), { moved: file, rest: '' });
  // A small file: everything arrives in one read.
  const together = movedPath(`[download] Destination: ${file}\n[download] 100% of 2.90MiB in 00:00:00 at 9.1MiB/s\n${file}\n`);
  assert.equal(together.moved, file);
  assert.match(together.rest, /\[download\] 100%/);
  assert.doesNotMatch(together.rest, /^[^\[]*me_irl_moo_480p\.mp4\s*$/m, 'its own line is taken out');
});

test('what is not a finished file stays output', () => {
  const none = (text) => assert.equal(movedPath(text, { exists: () => true }).moved, null, text);
  none('[download] Destination: C:\\dl\\video.mp4');
  none('[Merger] Merging formats into "C:\\dl\\video.mp4"');
  none('video.mp4');
  none('');
  assert.equal(movedPath('C:\\dl\\gone.mp4', { exists: () => false }).moved, null, 'a path that is not there');
  assert.equal(movedPath('[download] 5%', { exists: () => true }).rest, '[download] 5%');
});
