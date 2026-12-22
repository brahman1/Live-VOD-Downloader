'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fetchTwitchFollows } = require('../electron/twitch-follows');

/**
 * Twitch as it answers an app: the first 100 follows, the site's "Following" request from either
 * end, the live state of named channels, and a refusal for any second page.
 */
function twitch({ follows, live = [], siteRequest = true }) {
  const logins = Array.from({ length: follows }, (_, i) => `channel${String(i + 1).padStart(3, '0')}`);
  const isLive = (login) => live.includes(login);
  const asked = [];
  const answer = (question) => {
    asked.push(question.operationName);
    if (question.operationName === 'FollowingLive_User' || question.operationName === 'FollowedChannels') {
      const withStream = question.operationName === 'FollowingLive_User';
      return { data: { currentUser: { follows: { totalCount: follows, edges: logins.slice(0, 100).map(login => ({
        node: { id: login, login, displayName: login.toUpperCase(), ...(withStream ? { stream: isLive(login) ? { id: '1', type: 'live' } : null } : {}) },
      })) } } } };
    }
    if (question.operationName === 'ChannelFollows') {
      if (!siteRequest) return { errors: [{ message: 'PersistedQueryNotFound' }] };
      if (question.variables.cursor) return { errors: [{ message: 'failed integrity check' }], data: { user: null } };
      const ordered = question.variables.order === 'DESC' ? [...logins].reverse() : logins;
      return { data: { user: { follows: { edges: ordered.slice(0, 100).map(login => ({ cursor: login, node: { id: login, login, displayName: login.toUpperCase(), profileImageURL: `https://img.example/${login}.png` } })) } } } };
    }
    if (question.operationName === 'ChannelsLive') {
      assert.ok(question.variables.logins.length <= 100);
      return { data: { users: question.variables.logins.map(login => ({ login, stream: isLive(login) ? { id: '1', type: 'live' } : null })) } };
    }
    return { errors: [{ message: 'unknown' }] };
  };
  const fetchFn = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'OAuth token123');
    const body = JSON.parse(options.body);
    return { json: async () => (Array.isArray(body) ? body.map(answer) : answer(body)) };
  };
  return { fetchFn, asked, logins };
}

function cookiesFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-follows-'));
  const file = path.join(dir, 'twitch.cookies.txt');
  fs.writeFileSync(file, ['# Netscape HTTP Cookie File', ['.twitch.tv', 'TRUE', '/', 'TRUE', '0', 'auth-token', 'token123'].join('\t')].join('\n'));
  return { file, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('an account that follows more than 100 channels gets them all, up to 200, with who is live', async () => {
  const { file, done } = cookiesFile();
  try {
    const { fetchFn, logins } = twitch({ follows: 144, live: ['channel003', 'channel120', 'channel144'] });
    const result = await fetchTwitchFollows(file, { fetchFn });
    assert.equal(result.success, true);
    assert.equal(result.total, 144);
    assert.deepEqual(result.channels.map(c => c.login).sort(), logins, 'all 144, each once');
    assert.deepEqual(result.channels.filter(c => c.isLive).map(c => c.login).sort(), ['channel003', 'channel120', 'channel144'], 'also past the first hundred');
    assert.deepEqual(Object.keys(result.channels[0]).sort(), ['displayName', 'isLive', 'login', 'profileImage', 'url']);
    assert.equal(result.channels.find(c => c.login === 'channel144').profileImage, 'https://img.example/channel144.png');
  } finally {
    done();
  }
});

test('past 200 follows the list says how many it could not read; a small account asks nothing more', async () => {
  const { file, done } = cookiesFile();
  try {
    const large = await fetchTwitchFollows(file, { fetchFn: twitch({ follows: 250 }).fetchFn });
    assert.equal(large.channels.length, 200);
    assert.equal(large.total, 250);

    const small = twitch({ follows: 30, live: ['channel002'] });
    const result = await fetchTwitchFollows(file, { fetchFn: small.fetchFn });
    assert.equal(result.channels.length, 30);
    assert.equal(result.total, 30);
    assert.ok(!small.asked.includes('ChannelsLive'), 'every channel\'s state was already known');
  } finally {
    done();
  }
});

test('the day Twitch changes its site\'s request, the first 100 still come', async () => {
  const { file, done } = cookiesFile();
  try {
    const result = await fetchTwitchFollows(file, { fetchFn: twitch({ follows: 144, siteRequest: false }).fetchFn });
    assert.equal(result.success, true);
    assert.equal(result.channels.length, 100);
    assert.equal(result.total, 144, 'and the cut is said');
  } finally {
    done();
  }
});
