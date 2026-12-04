'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeDomain, normalizeRules, matchRule, applyRule } = require('../electron/site-rules');

test('domains are normalized from what users paste', () => {
  assert.equal(normalizeDomain('https://www.Example.com/path?q=1'), 'example.com');
  assert.equal(normalizeDomain('*.cdn.example.org'), 'cdn.example.org');
  assert.equal(normalizeDomain('nodot'), '');
  assert.equal(normalizeDomain(42), '');
});

test('rules are validated and de-duplicated', () => {
  const rules = normalizeRules([
    { domain: 'example.com', folder: ' D:/Files ', connections: 99, cookieBrowser: 'firefox' },
    { domain: 'www.example.com', connections: 2 },
    { domain: '' },
    { domain: 'other.net', connections: 'x', cookieBrowser: 'netscape' },
  ]);
  assert.deepEqual(rules, [
    { domain: 'example.com', folder: 'D:/Files', connections: 16, cookieBrowser: 'firefox' },
    { domain: 'other.net', folder: '', connections: 0, cookieBrowser: '' },
  ]);
});

test('the most specific matching rule wins and is applied', () => {
  const rules = normalizeRules([
    { domain: 'example.com', folder: 'D:/All' },
    { domain: 'files.example.com', folder: 'D:/Files', connections: 4, cookieBrowser: 'edge' },
  ]);
  assert.equal(matchRule('https://files.example.com/a.zip', rules).domain, 'files.example.com');
  assert.equal(matchRule('https://www.example.com/', rules).domain, 'example.com');
  assert.equal(matchRule('https://notexample.com/', rules), null);
  assert.equal(matchRule('garbage', rules), null);

  const applied = applyRule({ outputFolder: 'C:/Downloads', useCookies: false }, matchRule('https://files.example.com/a.zip', rules));
  assert.deepEqual(applied, {
    outputFolder: 'D:/Files', baseFolder: 'D:/Files', useCookies: true, cookieBrowser: 'edge', connections: 4, siteRule: 'files.example.com',
  });
  const opts = { outputFolder: 'C:/Downloads' };
  assert.equal(applyRule(opts, null), opts);
});
