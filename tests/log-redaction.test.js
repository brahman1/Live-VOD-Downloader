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

test('cloud and CDN signatures never reach the log', () => {
  const out = redact('https://b.s3.amazonaws.com/f?X-Amz-Credential=AKIA1&X-Amz-Signature=abc&X-Amz-Security-Token=zz&api_key=1&hdnts=exp=1~hmac=2&Policy=p&Key-Pair-Id=k&ok=1');
  for (const secret of ['AKIA1', 'abc', 'zz', 'api_key=1', 'hmac', 'Policy=p', 'Key-Pair-Id=k']) assert.ok(!out.includes(secret), secret);
  assert.ok(out.endsWith('&ok=1'));
});
