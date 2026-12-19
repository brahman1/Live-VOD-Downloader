'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { redact } = require('../electron/log-redaction');

test('no cookie, token, proxy password or license key reaches the log', () => {
  const samples = {
    'Process: yt-dlp --proxy socks5://bob:hunter2@10.0.0.1:1080 x': 'hunter2',
    'Cookie: SID=abcdef; HSID=ghi': 'abcdef',
    'https://cdn.example/v.m3u8?sig=deadbeef&token=s3cr3t&x=1': 's3cr3t',
    'Authorization: Bearer abcdefghijkl': 'abcdefghijkl',
    'license ABCD1-EFGH2-IJKL3-MNOP4 refused': 'EFGH2',
  };
  for (const [text, secret] of Object.entries(samples)) assert.equal(redact(text).includes(secret), false, redact(text));
  const plain = 'Démarrage: https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=10';
  assert.equal(redact(plain), plain);
});
