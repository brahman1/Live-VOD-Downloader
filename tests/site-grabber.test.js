'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractLinks, grabSite } = require('../electron/site-grabber');

const html = (body, type = 'text/html; charset=utf-8') => ({
  ok: true,
  url: '',
  headers: { get: (name) => (name.toLowerCase() === 'content-type' ? type : null) },
  text: async () => body,
});

test('links and media sources are extracted and resolved', () => {
  const links = extractLinks(`
    <base href="https://site.example/files/">
    <a href="a.zip">Archive <b>A</b></a>
    <a href='/doc.pdf?x=1&amp;y=2#top'>Doc</a>
    <a href="javascript:alert(1)">bad</a>
    <a href="mailto:me@example.com">mail</a>
    <!-- <a href="hidden.zip">x</a> -->
    <script>var s = '<a href="script.zip">x</a>';</script>
    <img src="//cdn.example/pic.jpg">
    <video><source src="clip.mp4" type="video/mp4"></video>
    <a href="a.zip">duplicate</a>
  `, 'https://site.example/index.html');
  assert.deepEqual(links, [
    { url: 'https://site.example/files/a.zip', text: 'Archive A' },
    { url: 'https://site.example/doc.pdf?x=1&y=2', text: 'Doc' },
    { url: 'https://cdn.example/pic.jpg', text: '' },
    { url: 'https://site.example/files/clip.mp4', text: '' },
  ]);
});

test('depth 2 crawls same-site pages but lists only files', async () => {
  const pages = {
    'https://site.example/': html('<a href="/sub">Sub</a><a href="https://other.example/page">Other</a><a href="/top.zip">Top</a>'),
    'https://site.example/sub': html('<a href="https://cdn.example/deep.iso">Deep</a><a href="/">Home</a>'),
  };
  const requested = [];
  const fetchFn = async (url) => {
    requested.push(url);
    return pages[url] || html('', 'application/zip');
  };

  const shallow = await grabSite('https://site.example/', { depth: 1, fetchFn });
  assert.deepEqual(shallow.links.map(l => l.url), ['https://site.example/top.zip']);

  requested.length = 0;
  const deep = await grabSite('https://site.example/', { depth: 2, fetchFn });
  assert.deepEqual(deep.links.map(l => l.url), ['https://site.example/top.zip', 'https://cdn.example/deep.iso']);
  assert.equal(deep.pages, 2);
  assert.deepEqual(requested, ['https://site.example/', 'https://site.example/sub'], 'other sites are never crawled');
});

test('unreachable pages and bad URLs are reported', async () => {
  await assert.rejects(grabSite('ftp://x.example/', { fetchFn: async () => html('') }), /INVALID_URL/);
  await assert.rejects(grabSite('https://x.example/', { fetchFn: async () => { throw new Error('offline'); } }), /PAGE_UNREACHABLE/);
});

test('a hostile page cannot stall the link search', () => {
  const { extractLinks } = require('../electron/site-grabber');
  const started = Date.now();
  extractLinks('<!--'.repeat(200000), 'https://a.example/');
  extractLinks('<a href=x>'.repeat(50000), 'https://a.example/');
  extractLinks('<script>'.repeat(200000), 'https://a.example/');
  assert.ok(Date.now() - started < 5000, 'stays fast on unclosed tags');
});

test('a page sent without its length is only read up to the limit', async () => {
  const { grabSite } = require('../electron/site-grabber');
  let sent = 0;
  const chunk = new TextEncoder().encode('<a href="/f.zip">f</a>'.padEnd(65536, ' '));
  const body = new ReadableStream({ pull(controller) { sent += chunk.length; controller.enqueue(chunk); } });
  const fetchFn = async () => new Response(body, { headers: { 'content-type': 'text/html' } });
  const { links } = await grabSite('https://endless.example/', { depth: 1, fetchFn });
  assert.ok(sent <= 6 * 1024 * 1024, 'stopped reading near 5 MB');
  assert.ok(links.some((link) => link.url === 'https://endless.example/f.zip'));
});
