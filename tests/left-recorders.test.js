'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { leftBehind, stopLeftBehind, listProcesses } = require('../electron/left-recorders');

const YT = '/Applications/Aval.app/Contents/Resources/bin/yt-dlp_macos';
const FF = '/Applications/Aval.app/Contents/Resources/bin/ffmpeg';
const PART = '/Users/me/Downloads/live/Channel_123_1080p.mp4';
const mac = { platform: 'darwin', self: 900 };
const win = { platform: 'win32', self: 900 };

test('macOS, Linux: the group yt-dlp was started in is what a forced close left behind', () => {
  const processes = [
    { pid: 500, ppid: 1, pgid: 500, command: `${YT} --ignore-config https://twitch.tv/channel` },
    { pid: 501, ppid: 500, pgid: 500, command: `${FF} -y -i https://x/y.m3u8 file:${PART}.part` },
    { pid: 700, ppid: 1, pgid: 700, command: '/usr/local/bin/yt-dlp https://example.org/a' },
    { pid: 900, ppid: 1, pgid: 900, command: '/Applications/Aval.app/Contents/MacOS/Aval' },
  ];
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: [YT, FF], files: [PART] }, mac), { pids: [500, 501], group: 500 });
});

test('a process number reused by another program is left alone', () => {
  const processes = [
    { pid: 500, ppid: 1, pgid: 500, command: '/usr/bin/some-editor notes.txt' },
    { pid: 502, ppid: 500, pgid: 500, command: '/usr/bin/helper' },
  ];
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: [YT, FF], files: [PART] }, mac), { pids: [], group: null });
  const windows = [{ pid: 500, ppid: 4, pgid: null, command: 'C:\\Windows\\notepad.exe' }, { pid: 502, ppid: 500, pgid: null, command: 'C:\\Windows\\helper.exe' }];
  assert.deepEqual(leftBehind(windows, { pid: 500, programs: ['C:\\Aval\\bin\\yt-dlp.exe'], files: [] }, win), { pids: [], group: null });
});

test('a yt-dlp that is not Aval\'s, and another download\'s FFmpeg, are never touched', () => {
  const processes = [
    { pid: 700, ppid: 1, pgid: 700, command: '/usr/local/bin/yt-dlp https://twitch.tv/channel' },
    { pid: 710, ppid: 1, pgid: 710, command: `${YT} https://twitch.tv/other` },
    { pid: 711, ppid: 710, pgid: 710, command: `${FF} -y file:/Users/me/Downloads/live/Other_9_1080p.mp4.part` },
  ];
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: [YT, FF], files: [PART] }, mac).pids, []);
});

test('a video player showing the recording, or an FFmpeg that is not Aval\'s, is left alone', () => {
  const processes = [
    { pid: 800, ppid: 1, pgid: 800, command: `/Applications/VLC.app/Contents/MacOS/VLC ${PART}.part` },
    { pid: 801, ppid: 1, pgid: 801, command: `/opt/homebrew/bin/ffmpeg -i ${PART}.part copy.mkv` },
  ];
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: [YT, FF], files: [PART] }, mac).pids, []);
  const windows = [{ pid: 800, ppid: 4, pgid: null, command: '"C:\\Program Files\\VideoLAN\\VLC\\vlc.exe" "D:\\live\\a_1.mp4.part"' }];
  assert.deepEqual(leftBehind(windows, { pid: 500, programs: ['C:\\Aval\\bin\\ffmpeg.exe'], files: ['D:\\live\\a_1.mp4'] }, win).pids, []);
});

test('Windows: a path written with the other slashes or another case is the same program', () => {
  const processes = [{ pid: 520, ppid: 77, pgid: null, command: '"c:/aval/BIN/ffmpeg.exe" -y "file:D:/live/a_1.mp4.part"' }];
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: ['C:\\Aval\\bin\\ffmpeg.exe'], files: ['D:\\live\\a_1.mp4'] }, win).pids, [520]);
});

test('no number kept (a recording begun by an older version): Aval\'s FFmpeg writing the file', () => {
  const processes = [
    { pid: 500, ppid: 1, pgid: 500, command: `${YT} https://twitch.tv/channel` },
    { pid: 501, ppid: 500, pgid: 500, command: `${FF} -y file:${PART}.part` },
  ];
  assert.deepEqual(leftBehind(processes, { programs: [YT, FF], files: [PART] }, mac), { pids: [501], group: null });
});

test('Windows: yt-dlp, what it started, and an FFmpeg whose yt-dlp has already ended', () => {
  const yt = 'C:\\Program Files\\Aval\\resources\\bin\\yt-dlp.exe';
  const ff = 'C:\\Program Files\\Aval\\resources\\bin\\ffmpeg.exe';
  const part = 'D:\\Vidéos\\live\\Chaîne_123_1080p.mp4';
  const tree = [
    { pid: 500, ppid: 44, pgid: null, command: `"${yt}" --ignore-config https://twitch.tv/channel` },
    { pid: 510, ppid: 500, pgid: null, command: `"${yt.toUpperCase()}" --ignore-config https://twitch.tv/channel` },
    { pid: 520, ppid: 510, pgid: null, command: `"${ff}" -y -i https://x/y.m3u8 "file:${part}.part"` },
    { pid: 600, ppid: 4, pgid: null, command: '"C:\\Tools\\yt-dlp.exe" https://example.org' },
    { pid: 900, ppid: 4, pgid: null, command: '"C:\\Program Files\\Aval\\Aval.exe"' },
  ];
  assert.deepEqual(leftBehind(tree, { pid: 500, programs: [yt, ff], files: [part] }, win).pids.sort(), [500, 510, 520]);
  // yt-dlp ended by itself when Aval was killed; its FFmpeg goes on writing the file.
  const alone = [tree[2], tree[3], tree[4]];
  assert.deepEqual(leftBehind(alone, { pid: 500, programs: [yt, ff], files: [part] }, win).pids, [520]);
});

test('a yt-dlp that updated itself since: any program of Aval\'s own folders is Aval\'s', () => {
  const folder = '/Users/me/Library/Application Support/LiveAndVODDownloader/bin';
  const processes = [{ pid: 500, ppid: 1, pgid: 500, command: `${folder}/yt-dlp-2026.12.01/yt-dlp_macos --ignore-config https://twitch.tv/channel` }];
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: [YT, FF] }, mac).pids, [], 'the program run now is another file');
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: [YT, FF, folder] }, mac), { pids: [500], group: 500 });
});

test('Aval itself is never in the list, whatever its number', () => {
  const processes = [{ pid: 900, ppid: 1, pgid: 500, command: `${YT} wrapper` }, { pid: 500, ppid: 1, pgid: 500, command: YT }];
  assert.deepEqual(leftBehind(processes, { pid: 500, programs: [YT] }, mac).pids, [500]);
});

test('macOS, Linux: the group is asked to stop, like a normal stop, and the wait ends when it has', async () => {
  const alive = new Set([500, 501]);
  const sent = [];
  const kill = (pid, signal) => {
    if (signal === 0) { if (!alive.has(pid)) throw Object.assign(new Error('none'), { code: 'ESRCH' }); return true; }
    sent.push([pid, signal]);
    if (signal === 'SIGINT') setTimeout(() => alive.clear(), 30);
    return true;
  };
  assert.equal(await stopLeftBehind({ pids: [500, 501], group: 500 }, { platform: 'linux', kill, lookEveryMs: 10 }), true);
  assert.deepEqual(sent, [[-500, 'SIGINT']]);
});

test('a recorder that ignores the request is ended for good once nothing is written any more', async () => {
  const alive = new Set([500]);
  const sent = [];
  const kill = (pid, signal) => {
    if (signal === 0) { if (!alive.has(pid)) throw Object.assign(new Error('none'), { code: 'ESRCH' }); return true; }
    sent.push(signal);
    if (signal === 'SIGKILL') alive.clear();
    return true;
  };
  assert.equal(await stopLeftBehind({ pids: [500], group: 500 }, { platform: 'darwin', kill, lookEveryMs: 5, patienceMs: 10 }), true);
  assert.deepEqual(sent, ['SIGINT', 'SIGINT', 'SIGINT', 'SIGTERM', 'SIGKILL']);
});

test('Windows: each one is ended with its children; nothing left means nothing to do', async () => {
  const alive = new Set([520]);
  const runs = [];
  const run = (file, args, options, done) => { runs.push(args.join(' ')); alive.clear(); done(null, '', ''); };
  const kill = (pid) => { if (!alive.has(pid)) throw Object.assign(new Error('none'), { code: 'ESRCH' }); return true; };
  assert.equal(await stopLeftBehind({ pids: [520], group: null }, { platform: 'win32', kill, run, lookEveryMs: 5 }), true);
  assert.deepEqual(runs, ['/pid 520 /T /F']);
  assert.equal(await stopLeftBehind({ pids: [], group: null }, { platform: 'win32', kill, run }), true);
  assert.equal(runs.length, 1);
});

test('the real list of processes holds this very test, with its command line', async () => {
  const processes = await listProcesses();
  const me = processes.find(item => item.pid === process.pid);
  assert.ok(me, `this process among ${processes.length}`);
  assert.match(me.command, /node/i);
  if (process.platform !== 'win32') assert.ok(me.pgid > 0);
});

test('a system that cannot be asked gives an empty list: nothing is then touched', async () => {
  const run = (file, args, options, done) => done(new Error('not found'), '', '');
  assert.deepEqual(await listProcesses({ platform: 'linux', run }), []);
  assert.deepEqual(await listProcesses({ platform: 'win32', run }), []);
  const garbled = (file, args, options, done) => done(null, 'not json', '');
  assert.deepEqual(await listProcesses({ platform: 'win32', run: garbled }), []);
});
