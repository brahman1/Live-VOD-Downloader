'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Aria2Tasks = require('../electron/manager-aria2');
const { isPageInsteadOfFile } = require('../electron/page-instead');

const PAGE = '\uFEFF\n <!DOCTYPE html><html lang="en"><head><title>Making sure you\'re not a bot!</title></head></html>';

function tmp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-page-'));
  return { root, file: (name, content) => { const file = path.join(root, name); fs.writeFileSync(file, content); return file; }, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('a web page under a file\'s name is recognised, a real file or a wanted page is not', () => {
  const t = tmp();
  try {
    assert.equal(isPageInsteadOfFile(t.file('vlc.dmg', PAGE)), true);
    assert.equal(isPageInsteadOfFile(t.file('setup.exe', '<html><body>Sign in</body></html>')), true);
    assert.equal(isPageInsteadOfFile(t.file('real.dmg', Buffer.from([0x42, 0x5a, 0x68, 0x39, 0x3c, 0x68, 0x74, 0x6d, 0x6c]))), false);
    assert.equal(isPageInsteadOfFile(t.file('movie.mp4', Buffer.concat([Buffer.alloc(2000), Buffer.from('<html>')]))), false, 'only the very start counts');
    assert.equal(isPageInsteadOfFile(t.file('page.html', PAGE)), false, 'a page that was asked for');
    assert.equal(isPageInsteadOfFile(t.file('index.php', PAGE)), false);
    assert.equal(isPageInsteadOfFile(t.file('README', PAGE)), false, 'no extension: nothing to compare with');
    assert.equal(isPageInsteadOfFile(t.file('empty.zip', '')), false);
    assert.equal(isPageInsteadOfFile(path.join(t.root, 'missing.zip')), false);
    assert.equal(isPageInsteadOfFile(''), false);
  } finally {
    t.done();
  }
});

/** The manager around one file download, with an aria2 that "downloads" what `serve` gives. */
function fakeManager(t, serve, extra = {}) {
  const added = [];
  const finished = [];
  const task = { id: 't1', url: 'https://mirror.example/vlc.dmg', options: { fileName: 'vlc.dmg', outputFolder: t.root, rawHeaders: { 'user-agent': 'Mozilla/5.0 Browser' }, ...extra }, finished: false };
  const manager = {
    tasks: new Map([['t1', task]]),
    gidToTask: new Map(),
    destinations: new Map(),
    getSettings: () => ({}),
    sendLog() {},
    sendToWindow() {},
    _finishTask: (id, status, error) => { task.finished = true; finished.push([status, error]); },
    aria2: {
      start: async () => {},
      has: () => false,
      add: async (url, options) => {
        added.push({ ...options, url });
        const gid = `g${added.length}`;
        fs.writeFileSync(path.join(options.dir, options.out), serve({ ...options, url }));
        // aria2 reports the end later, as it does for real.
        setImmediate(() => manager._onAria2Status({ gid, status: 'complete', totalLength: '10', completedLength: '10', files: [{ path: path.join(options.dir, options.out) }] }));
        return gid;
      },
    },
  };
  for (const name of ['_executeAria2', '_onAria2Status']) manager[name] = Aria2Tasks.prototype[name];
  const settled = () => new Promise((resolve) => { const check = () => (finished.length ? resolve() : setImmediate(check)); check(); });
  return { manager, task, added, finished, settled };
}

const asBrowser = (options) => options.headers.some(header => header.startsWith('User-Agent: Mozilla'));

test('a robot check sent to a browser: the file is fetched again under aria2\'s own name', async () => {
  const t = tmp();
  try {
    const { manager, task, added, finished, settled } = fakeManager(t, (options) => (asBrowser(options) ? PAGE : 'BZh9 the real image'));
    await manager._executeAria2(task);
    await settled();
    assert.equal(added.length, 2);
    assert.equal(asBrowser(added[0]), true, 'first as the browser that asked');
    assert.deepEqual(added[1].headers, [], 'then with no browser name');
    assert.deepEqual(finished, [['completed', undefined]]);
    assert.equal(fs.readFileSync(path.join(t.root, 'vlc.dmg'), 'utf8'), 'BZh9 the real image');
  } finally {
    t.done();
  }
});

test('still a web page the second time: the download fails and the page is not kept', async () => {
  const t = tmp();
  try {
    const { manager, task, added, finished, settled } = fakeManager(t, () => PAGE);
    await manager._executeAria2(task);
    await settled();
    assert.equal(added.length, 2, 'one new try, not a loop');
    assert.deepEqual(finished, [['failed', 'ARIA2_NOT_A_FILE']]);
    assert.equal(fs.existsSync(path.join(t.root, 'vlc.dmg')), false);
  } finally {
    t.done();
  }
});

test('a real file is finished as before, in one go', async () => {
  const t = tmp();
  try {
    const { manager, task, added, finished, settled } = fakeManager(t, () => Buffer.from([0x42, 0x5a, 0x68, 0x39, 1, 2, 3]));
    await manager._executeAria2(task);
    await settled();
    assert.equal(added.length, 1);
    assert.deepEqual(finished, [['completed', undefined]]);
  } finally {
    t.done();
  }
});

test('a waiting page in place of the file: the address the browser ended on is tried first, without the cookies', async () => {
  const t = tmp();
  try {
    const { manager, task, added, finished, settled } = fakeManager(
      t,
      (options) => (options.url.startsWith('https://mirror.example/') ? PAGE : 'MZ the real program'),
      { fallbackUrl: 'https://cdn.example/pub/vlc.dmg', includeBrowserSession: true, customCookies: 'session=secret' },
    );
    manager.getSettings = () => ({ proxy: 'http://127.0.0.1:8080' }); // cookies kept without looking the link up
    await manager._executeAria2(task);
    await settled();
    assert.deepEqual(added.map(a => a.url), ['https://mirror.example/vlc.dmg', 'https://cdn.example/pub/vlc.dmg']);
    assert.ok(added[0].headers.includes('Cookie: session=secret'), 'the link\'s own site gets its cookies');
    assert.ok(!added[1].headers.some(header => header.startsWith('Cookie:')), 'the other address does not');
    assert.equal(asBrowser(added[1]), true, 'still as the browser, which was being served the file there');
    assert.deepEqual(finished, [['completed', undefined]]);
  } finally {
    t.done();
  }
});

test('pages everywhere: the other address, then aria2\'s own name, then a clear failure', async () => {
  const t = tmp();
  try {
    const { manager, task, added, finished, settled } = fakeManager(t, () => PAGE, { fallbackUrl: 'https://cdn.example/pub/vlc.dmg' });
    await manager._executeAria2(task);
    await settled();
    assert.deepEqual(added.map(a => [a.url, a.headers.length]), [['https://mirror.example/vlc.dmg', 1], ['https://cdn.example/pub/vlc.dmg', 1], ['https://mirror.example/vlc.dmg', 0]]);
    assert.deepEqual(finished, [['failed', 'ARIA2_NOT_A_FILE']]);
  } finally {
    t.done();
  }
});
