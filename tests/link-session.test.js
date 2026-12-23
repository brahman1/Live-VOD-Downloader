'use strict';

// "Allow this time" in the browser: the sign-in is lent for one link, and asked again for the next.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lendSession, KEEP_MS } = require('../electron/lent-sessions');
const { loadTypeScript } = require('./helpers/load-typescript');

const { checkLink } = loadTypeScript(path.join(__dirname, '..', 'src', 'linkCheck.ts'));
const NONE = { browser: 'none', filePath: '' };

/** A site that answers only with a session lent for that very link. */
function site({ allow = () => true, linked = true } = {}) {
  const asked = [];
  const sent = [];
  return {
    asked,
    sent,
    api: {
      linked: async () => linked,
      info: async (url, options) => {
        sent.push([url, options.cookieFilePath]);
        return options.cookieFilePath === `session for ${url}` ? { success: true, title: url } : { success: false, errorCode: 'BOT_CHECK' };
      },
      session: async (url) => { asked.push(url); return allow(url) ? { file: `session for ${url}` } : { error: 'DENIED' }; },
    },
  };
}

test('the browser is asked for each link, and a session never goes with another link', async () => {
  const { api, asked, sent } = site();
  for (const url of ['https://youtu.be/one', 'https://youtu.be/two', 'https://youtu.be/three']) {
    const { data, forgetBrowser } = await checkLink(api, url, NONE);
    assert.equal(data.success, true);
    assert.equal(data.sessionCookiePath, `session for ${url}`, 'the download gets it');
    assert.equal(forgetBrowser, false);
  }
  assert.deepEqual(asked, ['https://youtu.be/one', 'https://youtu.be/two', 'https://youtu.be/three']);
  for (const [url, file] of sent) assert.ok(!file || file === `session for ${url}`);
});

test('refused once: the link says why, and the next one asks again', async () => {
  const { api, asked } = site({ allow: url => url.endsWith('two') });
  assert.equal((await checkLink(api, 'https://youtu.be/one', NONE)).data.errorCode, 'BOT_CHECK');
  assert.equal((await checkLink(api, 'https://youtu.be/two', NONE)).data.success, true);
  assert.equal(asked.length, 2);
});

test('no browser linked, or a cookies.txt chosen by the user: nothing is asked', async () => {
  const alone = site({ linked: false });
  assert.equal((await checkLink(alone.api, 'https://youtu.be/one', NONE)).data.success, false);
  const own = site();
  await checkLink(own.api, 'https://youtu.be/one', { browser: 'file', filePath: 'C:/mine.txt' });
  assert.deepEqual([...alone.asked, ...own.asked], []);
  assert.deepEqual(own.sent, [['https://youtu.be/one', 'C:/mine.txt']]);
});

test('a browser whose cookies cannot be read is dropped when the link works without', async () => {
  const api = { info: async (_url, { useCookies }) => (useCookies ? { success: false, errorCode: 'COOKIES_UNREADABLE' } : { success: true }) };
  assert.deepEqual(await checkLink(api, 'https://x.example/v', { browser: 'edge', filePath: '' }), { data: { success: true }, forgetBrowser: true });
});

test('two links of one site: two files; the earlier ones go once no download uses them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-lent-'));
  try {
    const shared = path.join(dir, 'safari-site.cookies.txt');
    fs.writeFileSync(shared, 'shared');
    const first = lendSession(dir, 'https://www.youtube.com/watch?v=1', 'one');
    const second = lendSession(dir, 'https://www.youtube.com/watch?v=2', 'two');
    assert.notEqual(first, second);
    assert.equal(fs.readFileSync(first, 'utf8'), 'one');
    const third = lendSession(dir, 'https://www.youtube.com/watch?v=3', 'three', [second], Date.now() + KEEP_MS + 5000);
    assert.deepEqual([first, second, third, shared].map(file => fs.existsSync(file)), [false, true, true, true]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
