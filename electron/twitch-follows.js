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

/** How many channels the account follows in all (Twitch serves only the first 100). */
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
    const edges = response?.data?.currentUser?.follows?.edges || [];
    for (const edge of edges) {
      const node = edge?.node;
      if (!node || !node.login || channels.has(node.login.toLowerCase())) continue;
      channels.set(node.login.toLowerCase(), {
        login: node.login,
        displayName: node.displayName || node.login,
        profileImage: node.profileImageURL || undefined,
        isLive: Boolean(node.stream && node.stream.id),
        url: `https://www.twitch.tv/${node.login}`,
      });
    }
  }
  return [...channels.values()];
}

/** Channels followed by the account whose cookies.txt is given. */
async function fetchTwitchFollows(cookieFilePath, { fetchFn = globalThis.fetch } = {}) {
  try {
    if (!cookieFilePath || !fs.existsSync(cookieFilePath)) {
      return { success: false, errorCode: 'FILE_NOT_FOUND', error: 'cookies.txt not found' };
    }
    const authToken = readAuthToken(fs.readFileSync(cookieFilePath, 'utf-8'));
    if (!authToken) return { success: false, errorCode: 'NO_TOKEN', error: 'auth-token not found in cookies.txt' };

    const res = await fetchFn(TWITCH_GQL, {
      method: 'POST',
      headers: { 'Client-ID': CLIENT_ID, Authorization: `OAuth ${authToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([
        { operationName: 'FollowingLive_User', query: FOLLOWS_QUERY(true) },
        { operationName: 'FollowedChannels', query: FOLLOWS_QUERY(false) },
      ]),
    });
    const responses = await res.json();
    const channels = channelsFromResponses(responses);
    if (channels.length === 0) return { success: false, errorCode: 'TOKEN_EXPIRED', error: 'Token expired or invalid' };
    // Past 100, Twitch asks for an integrity token only its own site can produce: say how many were left out.
    return { success: true, channels, total: Math.max(totalFromResponses(responses), channels.length) };
  } catch (error) {
    return { success: false, error: `Error: ${error.message || error}` };
  }
}

module.exports = { fetchTwitchFollows, readAuthToken, channelsFromResponses, totalFromResponses };
