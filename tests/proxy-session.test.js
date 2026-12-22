'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chromiumProxy, ProxySessions } = require('../electron/proxy-session');

test('the proxy of the settings becomes Chromium\'s, and never a direct connection by accident', () => {
  assert.deepEqual(chromiumProxy(''), { config: { mode: 'direct' }, credentials: null });
  assert.deepEqual(chromiumProxy('http://10.0.0.1:8080').config, { mode: 'fixed_servers', proxyRules: 'http://10.0.0.1:8080' });
  assert.equal(chromiumProxy('socks5://127.0.0.1:9050').config.proxyRules, 'socks5://127.0.0.1:9050');
  assert.equal(chromiumProxy('socks5h://proxy.example').config.proxyRules, 'socks5://proxy.example:1080', 'Chromium resolves names through a SOCKS5 proxy');
  assert.equal(chromiumProxy('socks4a://proxy.example:1081').config.proxyRules, 'socks4://proxy.example:1081');
  assert.equal(chromiumProxy('https://proxy.example').config.proxyRules, 'https://proxy.example:443');
  assert.equal(chromiumProxy('http://[::1]:3128').config.proxyRules, 'http://[::1]:3128');

  const withPassword = chromiumProxy('http://user%40corp:p%3Ass@proxy.example:3128');
  assert.equal(withPassword.config.proxyRules, 'http://proxy.example:3128', 'the password is not in the rule');
  assert.deepEqual(withPassword.credentials, { host: 'proxy.example', port: 3128, username: 'user@corp', password: 'p:ss' });

  // What Chromium cannot use goes nowhere, not around the proxy.
  for (const unusable of ['socks5://user:pass@proxy.example:1080', 'ftp://proxy.example', 'not a proxy']) {
    const { config, credentials } = chromiumProxy(unusable);
    assert.equal(config.mode, 'fixed_servers', unusable);
    assert.match(config.proxyRules, /127\.0\.0\.1:9$/, unusable);
    assert.equal(credentials, null);
  }
});

function fakeSession() {
  const calls = [];
  return { calls, setProxy: async (config) => { calls.push(config); }, closeAllConnections: async () => { calls.push('closed'); } };
}

test('every session follows the setting, and open connections are closed when it changes', async () => {
  let proxy = 'http://10.0.0.1:8080';
  const proxies = new ProxySessions({ getProxy: () => proxy });
  const main = fakeSession();
  const signIn = fakeSession();
  await proxies.add(main);
  await proxies.add(signIn);
  assert.deepEqual(main.calls, [{ mode: 'fixed_servers', proxyRules: 'http://10.0.0.1:8080' }, 'closed']);
  proxy = '';
  await proxies.refresh();
  assert.deepEqual(main.calls.slice(2), [{ mode: 'direct' }, 'closed']);
  assert.deepEqual(signIn.calls.slice(2), [{ mode: 'direct' }, 'closed']);
});

test('the proxy\'s password answers the proxy only', async () => {
  const proxies = new ProxySessions({ getProxy: () => 'http://user:secret@proxy.example:3128' });
  await proxies.add(fakeSession());
  const ask = (authInfo) => {
    const answer = { prevented: false, given: null };
    proxies.onLogin({ preventDefault: () => { answer.prevented = true; } }, authInfo, (...args) => { answer.given = args; });
    return answer;
  };
  assert.deepEqual(ask({ isProxy: true, host: 'proxy.example', port: 3128 }), { prevented: true, given: ['user', 'secret'] });
  assert.deepEqual(ask({ isProxy: false, host: 'proxy.example', port: 3128 }), { prevented: false, given: null }, 'a website asking for a password');
  assert.deepEqual(ask({ isProxy: true, host: 'evil.example', port: 3128 }), { prevented: false, given: null }, 'another proxy');
  assert.deepEqual(ask({ isProxy: true, host: 'proxy.example', port: 8080 }), { prevented: false, given: null });
  // A password the proxy refuses is not sent for ever.
  ask({ isProxy: true, host: 'proxy.example', port: 3128 });
  ask({ isProxy: true, host: 'proxy.example', port: 3128 });
  assert.deepEqual(ask({ isProxy: true, host: 'proxy.example', port: 3128 }), { prevented: true, given: [] });
});

test('a proxy with a password: the session is given it by a request of the app\'s own', async () => {
  const { signInToProxy } = require('../electron/proxy-session');
  const asked = [];
  // Electron's net.request, as far as it is used: the proxy asks once, then answers.
  const net = {
    request: (options) => {
      const handlers = {};
      return {
        on: (name, fn) => { handlers[name] = fn; },
        end: () => handlers.login({ isProxy: true }, (...given) => {
          asked.push({ url: options.url, method: options.method, given });
          handlers.response({ on: (name, fn) => { if (name === 'end') fn(); } });
        }),
      };
    },
  };
  let proxy = 'http://user:secret@proxy.example:3128';
  const signedIn = [];
  const signIn = signInToProxy(net, 'https://updates.example/');
  const proxies = new ProxySessions({ getProxy: () => proxy, signIn: (ses, credentials) => { signedIn.push(credentials.username); return signIn(ses, credentials); } });
  const ses = { ...fakeSession(), clearAuthCache: async () => { signedIn.push('forgotten'); } };
  await proxies.add(ses);
  assert.deepEqual(asked, [{ url: 'https://updates.example/', method: 'HEAD', given: ['user', 'secret'] }]);
  // The proxy is removed: the password is forgotten and nothing is asked.
  proxy = '';
  await proxies.refresh();
  assert.deepEqual(signedIn, ['forgotten', 'user', 'forgotten']);
});
