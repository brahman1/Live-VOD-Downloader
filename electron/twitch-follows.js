'use strict';

const fs = require('fs');

const TWITCH_GQL = 'https://gql.twitch.tv/gql';
// Public web client id used by twitch.tv itself.
const CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

const FOLLOWS_QUERY = (withStream) => `query ${withStream ? 'FollowingLive_User' : 'FollowedChannels'} {
  currentUser {
    follows(first: 100) {
      totalCount
      edges {
        node {
          id
          login
          displayName
          profileImageURL(width: 70)
          ${withStream ? 'stream { id type }' : ''}
        }
      }
    }
  }
}`;

// Twitch gives an app the first 100 follows and refuses the next page ("failed integrity check":
// a proof only its own site can make). Its site's own request for the "Following" page takes an
// order, oldest or newest first: the first 100 from each end are all the follows up to 200.
const SITE_FOLLOWS = (order) => ({
  operationName: 'ChannelFollows',
  variables: { limit: 100, order },
  extensions: { persistedQuery: { version: 1, sha256Hash: 'eecf815273d3d949e5cf0085cc5084cd8a1b5b7b6f7990cf43cb0beadf546907' } },
});

// Whether channels are live, for those the first question did not cover.
const LIVE_QUERY = 'query ChannelsLive($logins: [String!]) { users(logins: $logins) { login stream { id type } } }';

/** The auth-token cookie from a Netscape cookies.txt (tab- or space-separated). */
function readAuthToken(raw) {
  const lines = String(raw).split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));
  for (const line of lines) {
    const parts = line.split('\t');
    if (parts.length >= 7 && parts[5].trim() === 'auth-token' && parts[6].trim()) return parts[6].trim();
  }
  const match = String(raw).match(/auth-token[\t ]+([a-zA-Z0-9_-]+)/i);
  return match ? match[1] : '';
}

/** How many channels the account follows in all. */
function totalFromResponses(responses) {
  let total = 0;
  for (const response of Array.isArray(responses) ? responses : []) {
    total = Math.max(total, Number(response?.data?.currentUser?.follows?.totalCount) || 0);
  }
  return total;
}

/** Merges the GQL batch answers into one channel list (live flag when known). */
function channelsFromResponses(responses) {
  const channels = new Map();
  for (const response of Array.isArray(responses) ? responses : []) {
    // "currentUser" in the app's own questions, "user" in the site's.
    const edges = (response?.data?.currentUser || response?.data?.user)?.follows?.edges || [];
    for (const edge of edges) {
      const node = edge?.node;
      if (!node || !node.login) continue;
      const key = node.login.toLowerCase();
      const known = channels.get(key);
      // The same channel from another answer only adds what was not known (whether it is live).
      if (known) {
        if (node.stream !== undefined) { known.isLive = known.isLive || Boolean(node.stream && node.stream.id); known.liveKnown = true; }
        continue;
      }
      channels.set(key, {
        login: node.login,
        displayName: node.displayName || node.login,
        profileImage: node.profileImageURL || undefined,
        isLive: Boolean(node.stream && node.stream.id),
        liveKnown: node.stream !== undefined,
        url: `https://www.twitch.tv/${node.login}`,
      });
    }
  }
  return [...channels.values()];
}

/** Asks which of these channels are live (100 per question); an answer that fails changes nothing. */
async function addLiveState(channels, ask) {
  const unknown = channels.filter(channel => !channel.liveKnown);
  for (let start = 0; start < unknown.length; start += 100) {
    const part = unknown.slice(start, start + 100);
    try {
      const answer = await ask({ operationName: 'ChannelsLive', query: LIVE_QUERY, variables: { logins: part.map(channel => channel.login) } });
      const live = new Set((answer?.data?.users || []).filter(user => user && user.stream && user.stream.id).map(user => String(user.login).toLowerCase()));
      for (const channel of part) channel.isLive = live.has(channel.login.toLowerCase());
    } catch (_) { /* the app checks each channel itself anyway */ }
  }
}

/** Channels followed by the account whose cookies.txt is given. */
async function fetchTwitchFollows(cookieFilePath, { fetchFn = globalThis.fetch } = {}) {
  try {
    if (!cookieFilePath || !fs.existsSync(cookieFilePath)) {
      return { success: false, errorCode: 'FILE_NOT_FOUND', error: 'cookies.txt not found' };
    }
    const authToken = readAuthToken(fs.readFileSync(cookieFilePath, 'utf-8'));
    if (!authToken) return { success: false, errorCode: 'NO_TOKEN', error: 'auth-token not found in cookies.txt' };

    const ask = async (body) => (await fetchFn(TWITCH_GQL, {
      method: 'POST',
      headers: { 'Client-ID': CLIENT_ID, Authorization: `OAuth ${authToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })).json();
    const responses = await ask([
      { operationName: 'FollowingLive_User', query: FOLLOWS_QUERY(true) },
      { operationName: 'FollowedChannels', query: FOLLOWS_QUERY(false) },
      SITE_FOLLOWS('ASC'),
      SITE_FOLLOWS('DESC'),
    ]);
    const found = channelsFromResponses(responses);
    if (found.length === 0) return { success: false, errorCode: 'TOKEN_EXPIRED', error: 'Token expired or invalid' };
    await addLiveState(found, ask);
    const channels = found.map(({ liveKnown, ...channel }) => channel);
    // Past 200 follows, those in the middle cannot be read: say how many were left out.
    return { success: true, channels, total: Math.max(totalFromResponses(responses), channels.length) };
  } catch (error) {
    return { success: false, error: `Error: ${error.message || error}` };
  }
}

module.exports = { fetchTwitchFollows, readAuthToken, channelsFromResponses, totalFromResponses, addLiveState };
