'use strict';

// What a web page, or another program on the computer, cannot get from the extension.

const test = require('node:test');
const assert = require('node:assert/strict');
const { background, TOKEN } = require('./helpers/fake-browser');

const COOKIES = [
  { domain: '.instagram.com', name: 'sessionid', value: 'insta-secret', path: '/' },
  { domain: 'www.instagram.com', name: 'hostonly', value: 'h', path: '/' },
  { domain: '.attacker.example', name: 'a', value: 'own', path: '/' },
  { domain: 'someone.github.io', name: 'gh', value: 'someone', path: '/' },
  { domain: 'victim.github.io', name: 'gh', value: 'victim-secret', path: '/' },
  { domain: '.youtube.com', name: 'SID', value: 'yt', path: '/' },
  { domain: '.youtu.be', name: 'short', value: 'yb', path: '/' },
];

test('the token is never sent: the app proves it knows it, and each request is signed', async () => {
  const browser = background({ settings: { sendCookies: true }, cookies: COOKIES });
  const page = browser.fromPage('https://www.instagram.com/p/x/');
  const sent = await browser.ask({ action: 'download', mode: 'page', pageUrl: 'https://www.instagram.com/p/x/' }, page);
  assert.equal(sent.success, true);
  assert.equal(browser.posts.length, 1);
  assert.equal(browser.posts[0].authorized, true);
  assert.ok(browser.requests.length >= 2);
  for (const request of browser.requests) {
    assert.ok(!request.url.includes(TOKEN) && !request.authorization.includes(TOKEN), 'no request carries the token');
  }
  assert.equal(browser.requests.filter(r => r.url.includes('/ping')).every(r => r.authorization === ''), true, 'nothing but a random number goes with a ping');
});

test('another program on the port gets no link, no cookie and no token', async () => {
  // It answers like the app, but with a token of its own: it cannot prove the real one.
  const impostor = background({ settings: { sendCookies: true }, cookies: COOKIES, token: 'c'.repeat(64) });
  const page = impostor.fromPage('https://www.instagram.com/p/x/');
  const sent = await impostor.ask({ action: 'download', mode: 'page', pageUrl: 'https://www.instagram.com/p/x/' }, page);
  assert.deepEqual(sent, { success: false, error: 'NOT_PAIRED' });
  assert.deepEqual(impostor.posts, [], 'nothing was posted to it');
  assert.ok(impostor.requests.every(r => !r.authorization && !r.url.includes('c'.repeat(64))));

  // An Aval from before the proofs, found on a port (no native channel vouches for it): the
  // token does not go to it either.
  const old = background({ app: { old: true } });
  const answer = await old.ask({ action: 'download', mode: 'page', pageUrl: 'https://site.example/v' }, old.fromPage('https://site.example/v'));
  assert.deepEqual(answer, { success: false, error: 'APP_TOO_OLD' });
  assert.deepEqual(old.posts, []);
  assert.ok(old.requests.every(r => !r.authorization));
});

test('a "direct stream" on another site never gets the page\'s cookies', async () => {
  const browser = background({ settings: { sendCookies: true }, cookies: COOKIES });
  const page = browser.fromPage('https://www.instagram.com/p/x/');
  // The page shows a video hosted by someone else, and one of its own.
  await browser.ask({ action: 'page_candidate', url: 'https://cdn.attacker.example/v.mp4' }, page);
  await browser.ask({ action: 'page_candidate', url: 'https://video.instagram.com/v.mp4' }, page);

  await browser.ask({ action: 'download', mode: 'direct', selectedUrl: 'https://cdn.attacker.example/v.mp4', pageUrl: 'https://www.instagram.com/p/x/' }, page);
  assert.equal(browser.posts[0].body.url, 'https://cdn.attacker.example/v.mp4');
  assert.equal(browser.posts[0].body.cookies, '', 'another site: no cookie at all');

  await browser.ask({ action: 'download', mode: 'direct', selectedUrl: 'https://video.instagram.com/v.mp4' }, page);
  assert.equal(browser.posts[1].body.cookies, 'sessionid=insta-secret', 'the same site: its own cookies, those the browser would send there');
  assert.equal(browser.posts[1].body.pageUrl, 'https://www.instagram.com/p/x/', 'the page is the tab\'s, as the browser gives it');
});

test('what a page says about itself or about cookies is not believed', async () => {
  // The user has NOT allowed cookies; the page claims they did, and claims to be Instagram.
  const browser = background({ cookies: COOKIES });
  const evil = browser.fromPage('https://attacker.example/');
  await browser.ask({ action: 'page_candidate', url: 'https://cdn.attacker.example/v.mp4' }, evil);
  await browser.ask({ action: 'download', mode: 'direct', selectedUrl: 'https://cdn.attacker.example/v.mp4', pageUrl: 'https://www.instagram.com/p/x/', includeCookies: true }, evil);
  assert.equal(browser.posts[0].body.cookies, '');
  assert.equal(browser.posts[0].body.pageUrl, 'https://attacker.example/');

  // A link to another site, from that page: sent without the other site's cookies, even when
  // the user allowed cookies everywhere.
  const allowed = background({ settings: { sendCookies: true }, cookies: COOKIES });
  await allowed.ask({ action: 'download', mode: 'page', pageUrl: 'https://www.instagram.com/p/x/' }, allowed.fromPage('https://attacker.example/'));
  assert.equal(allowed.posts[0].body.cookies, '');
});

test('"use my session on this site" is for that site only, and off in a private window', async () => {
  const browser = background({ cookies: COOKIES });
  const insta = browser.fromPage('https://www.instagram.com/p/x/');
  assert.equal((await browser.ask({ action: 'page_settings' }, insta)).settings.useSession, false);
  await browser.ask({ action: 'set_site_session', enabled: true, site: 'attacker.example' }, insta);
  assert.deepEqual(browser.storage.sessionSites, { 'instagram.com': true }, 'the site of the tab, whatever the message says');
  assert.equal(browser.storage.settings.sendCookies, undefined, 'the switch for all sites is untouched');
  assert.equal((await browser.ask({ action: 'page_settings' }, insta)).settings.useSession, true);
  assert.equal((await browser.ask({ action: 'page_settings' }, browser.fromPage('https://attacker.example/'))).settings.useSession, false);

  await browser.ask({ action: 'download', mode: 'page', pageUrl: 'https://www.instagram.com/p/x/' }, insta);
  assert.equal(browser.posts[0].body.cookies, 'sessionid=insta-secret; hostonly=h');
  await browser.ask({ action: 'download', mode: 'page', pageUrl: 'https://attacker.example/v' }, browser.fromPage('https://attacker.example/v'));
  assert.equal(browser.posts[1].body.cookies, '', 'no session asked for on that site');
  await browser.ask({ action: 'download', mode: 'page', pageUrl: 'https://www.instagram.com/p/x/' }, browser.fromPage('https://www.instagram.com/p/x/', { incognito: true }));
  assert.equal(browser.posts[2].body.cookies, '', 'a private window gets none of the normal window\'s cookies');

  await browser.ask({ action: 'set_site_session', enabled: false }, insta);
  assert.deepEqual(browser.storage.sessionSites, {});
});

test('pairing and settings belong to the extension\'s own window: a page cannot ask', async () => {
  const browser = background({ stored: { sessionSites: { 'instagram.com': true } } });
  const page = browser.fromPage('https://attacker.example/');
  for (const request of [
    { action: 'status' }, { action: 'unpair' }, { action: 'pair', code: '123456' },
    { action: 'save_settings', settings: { sendCookies: true, captureDownloads: false } },
    { action: 'forget_session_site', site: 'instagram.com' }, { action: 'share_session' },
  ]) {
    assert.equal(await browser.ask(request, page), undefined, `${request.action} from a page gets no answer`);
  }
  assert.equal(browser.storage.token, TOKEN);
  assert.equal(browser.storage.settings.sendCookies, undefined);
  assert.deepEqual(browser.storage.sessionSites, { 'instagram.com': true });
  assert.deepEqual(browser.posts, []);

  const state = await browser.ask({ action: 'status' }, browser.fromPopup);
  assert.equal(state.paired, true);
  const saved = await browser.ask({ action: 'save_settings', settings: { sendCookies: true } }, browser.fromPopup);
  assert.equal(saved.settings.sendCookies, true);

  // What a page is told: its own switches, never the token, the other sites or the list of hidden ones.
  const told = await browser.ask({ action: 'page_settings' }, page);
  assert.deepEqual(Object.keys(told).sort(), ['appLanguage', 'settings', 'success']);
  assert.deepEqual(Object.keys(told.settings).sort(), ['hidden', 'useSession', 'videoButton']);
  assert.ok(browser.calls.some(([name, level]) => name === 'accessLevel' && level === 'TRUSTED_CONTEXTS'), 'the storage is closed to scripts that run in pages');

  // "Hide on this site" hides the site that asks, not one named in the message.
  await browser.ask({ action: 'hide_site', hostname: 'www.instagram.com' }, page);
  assert.deepEqual(browser.storage.settings.hiddenSites, ['attacker.example']);
  assert.equal((await browser.ask({ action: 'page_settings' }, page)).settings.hidden, true);
});

test('a site is a host, not a guess at its domain', async () => {
  const { context } = background({ cookies: COOKIES });
  const key = context.siteKey;
  assert.equal(key('www.instagram.com'), 'instagram.com');
  assert.equal(key('impots.gouv.fr'), 'impots.gouv.fr', 'not gouv.fr');
  assert.equal(key('someone.github.io'), 'someone.github.io', 'not github.io');
  assert.equal(key('192.168.1.10'), '192.168.1.10', 'an address is not cut');
  assert.equal(key('m.youtube.com'), 'youtube.com');
  assert.equal(key('youtu.be'), 'youtube.com');
  assert.equal(key('twitter.com'), 'x.com');

  const plain = (value) => JSON.parse(JSON.stringify(value));
  const neighbour = plain(await context.sessionCookies('https://someone.github.io/page'));
  assert.deepEqual(neighbour.cookies.map(c => c.value), ['someone'], 'nothing of victim.github.io');
  assert.deepEqual(neighbour.domains, ['someone.github.io']);
  const insta = plain(await context.sessionCookies('https://www.instagram.com/p/x/'));
  assert.deepEqual(insta.cookies.map(c => c.name), ['sessionid', 'hostonly']);
  assert.deepEqual(insta.domains, ['instagram.com']);
  const group = plain(await context.sessionCookies('https://m.youtube.com/watch?v=1'));
  assert.deepEqual(group.cookies.map(c => c.value), ['yt', 'yb'], 'a known group: all of its domains');
  assert.deepEqual(group.domains, ['youtube.com', 'youtu.be']);
});

test('the Cookie header of the page\'s requests is not kept', () => {
  const { context } = background();
  const picked = context.pickPlaybackHeaders([{ name: 'Cookie', value: 'a=1' }, { name: 'Referer', value: 'https://site.example/' }, { name: 'User-Agent', value: 'UA' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(picked)), { referer: 'https://site.example/', 'user-agent': 'UA' });
});

test('a cookie set for one host alone is never widened to its sub-domains', () => {
  const { context } = background();
  const sent = JSON.parse(JSON.stringify(require('vm').runInContext('forCookieFile', context)([
    { domain: 'app.example.com', name: 'a', value: '1', path: '/', hostOnly: true },
    { domain: '.example.com', name: 'b', value: '2', path: '/', hostOnly: false },
    // A browser that does not give the field (the domain's leading dot is what is left to go by).
    { domain: 'app.example.com', name: 'c', value: '3', path: '/' },
    { domain: '.example.com', name: 'd', value: '4', path: '/' },
  ])));
  assert.deepEqual(sent.map(c => [c.name, c.hostOnly]), [['a', true], ['b', false], ['c', true], ['d', false]]);
});
