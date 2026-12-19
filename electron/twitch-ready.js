'use strict';

const path = require('path');

// Rules of the "Ready for Twitch" output: which streams to pick, how to prepare
// the file without touching the picture, and how to judge the result. Pure
// functions only; manager-twitch.js runs the tools.

const LIMITS = Object.freeze({
  width: 1920,
  height: 1080,
  fps: 60,
  videoKbps: 6000,
  sampleRate: 48000,
  channels: 2,
  /** Twitch advises a keyframe every 2 s; up to 4 s is accepted in practice. */
  keyframeGood: 2,
  keyframeUsable: 4,
});
const AUDIO_KBPS = 160;
const DEFAULT_REENCODE_KBPS = 4500;
const MIN_REENCODE_KBPS = 1500;
// Frame durations are not round numbers (29.97 fps gives 2.002 s, some files average 60.02 fps).
const KEYFRAME_TOLERANCE = 0.05;
const FPS_TOLERANCE = 0.5;
const SOURCE_SUFFIX = '.source';
const INFO_PREFIX = 'LVD-TWITCH|';

/** The mode covers videos and VODs: not lives being recorded, plain files or sound-only downloads. */
function isTwitchReady(options = {}) {
  return options.outputProfile === 'twitch'
    && !options.isLive
    && options.engine !== 'aria2'
    && options.format !== 'audio'
    && options.format !== 'video_only';
}

/** yt-dlp arguments: H.264 only (unless the user asked for re-encoding), stereo AAC first. */
function formatArguments({ maxHeight = LIMITS.height, reencode = false } = {}) {
  const size = `[height<=?${Math.min(maxHeight, LIMITS.height)}][width<=?${LIMITS.width}][fps<=?${LIMITS.fps}]`;
  if (reencode) {
    return ['-f', `bv*${size}[dynamic_range=SDR]+ba/bv*${size}+ba/b${size}`, '--merge-output-format', 'mkv'];
  }
  const h264 = `[vcodec~='^(avc|h264)']${size}`;
  return [
    '-f', [
      `bv*${h264}+ba[acodec^=mp4a][audio_channels<=?2]`,
      `bv*${h264}+ba[acodec^=mp4a]`,
      `bv*${h264}+ba`,
      `b${h264}`,
      `bv*${h264}`,
    ].join('/'),
    '--merge-output-format', 'mp4',
  ];
}

/** The video id is in the name: two videos of one channel on the same day never share a file. */
const OUTPUT_TEMPLATE = `%(uploader,channel,title).40s_%(upload_date|video)s_%(id)s_%(height|0)sp${SOURCE_SUFFIX}.%(ext)s`;
const INFO_TEMPLATE = `before_dl:${INFO_PREFIX}%(duration|0)s|%(filesize,filesize_approx|0)s|%(tbr|0)s|%(filename)s`;

/** Takes the announced duration and size out of yt-dlp's output. */
function takeInfo(output) {
  let info = null;
  const rest = output.split(/\r?\n/).filter((line) => {
    if (!line.startsWith(INFO_PREFIX)) return true;
    const [duration, size, tbr, ...name] = line.slice(INFO_PREFIX.length).split('|');
    const seconds = Number.parseFloat(duration) || 0;
    const bytes = Number.parseFloat(size) || (Number.parseFloat(tbr) || 0) * 125 * seconds;
    info = { duration: seconds, size: Math.round(bytes), fileName: path.basename(name.join('|').trim()) };
    return false;
  }).join('\n');
  return { info, rest };
}

/** Family names of the codecs yt-dlp lists, for the message shown when there is no H.264. */
function codecFamilies(vcodecs) {
  const families = new Set();
  for (const codec of Array.isArray(vcodecs) ? vcodecs : []) {
    const name = String(codec || '').toLowerCase();
    if (/^(avc|h264)/.test(name)) families.add('H.264');
    else if (/^av0?1/.test(name)) families.add('AV1');
    else if (/^vp0?9/.test(name)) families.add('VP9');
    else if (/^(hev|hvc|h265|hevc)/.test(name)) families.add('HEVC');
    else if (/^vp0?8/.test(name)) families.add('VP8');
  }
  return [...families];
}

function rate(value) {
  const [n, d = '1'] = String(value || '').split('/');
  const result = Number(n) / Number(d);
  return Number.isFinite(result) && result > 0 ? result : 0;
}

/** Keeps what matters from `ffprobe -show_streams -show_format -of json`. */
function readProbe(json) {
  const streams = Array.isArray(json?.streams) ? json.streams : [];
  const v = streams.find(s => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const a = streams.find(s => s.codec_type === 'audio');
  const total = Number.parseFloat(json?.format?.duration) || 0;
  return {
    duration: total,
    video: v ? {
      codec: v.codec_name || '', pixFmt: v.pix_fmt || '', width: Number(v.width) || 0, height: Number(v.height) || 0,
      fps: rate(v.avg_frame_rate) || rate(v.r_frame_rate), duration: Number.parseFloat(v.duration) || total,
    } : null,
    audio: a ? {
      codec: a.codec_name || '', profile: a.profile || '', sampleRate: Number(a.sample_rate) || 0,
      channels: Number(a.channels) || 0, duration: Number.parseFloat(a.duration) || total,
    } : null,
  };
}

/** AAC-LC 48 kHz stereo is kept as it is; anything else is converted. */
function audioIsReady(audio) {
  return Boolean(audio) && audio.codec === 'aac' && (!audio.profile || audio.profile === 'LC')
    && audio.sampleRate === LIMITS.sampleRate && audio.channels === LIMITS.channels;
}

function audioArguments(audio) {
  return audioIsReady(audio)
    ? ['-c:a', 'copy']
    : ['-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`, '-ar', String(LIMITS.sampleRate), '-ac', String(LIMITS.channels)];
}

const COMMON = ['-hide_banner', '-y', '-v', 'error', '-nostats', '-progress', 'pipe:1'];

/**
 * One pass, one written file: picture copied, SEI units removed, sound converted if needed.
 * An SEI unit placed after the keyframe makes ffmpeg lose the timestamps once the
 * video goes through MPEG-TS ("Packet is missing PTS").
 */
function prepareArguments(source, target, audio) {
  return [
    ...COMMON, '-i', source, '-map', '0:v:0', '-map', '0:a:0',
    '-c:v', 'copy', '-bsf:v', 'filter_units=remove_types=6',
    ...audioArguments(audio), '-map_metadata', '0', '-f', 'mp4', target,
  ];
}

/** Hardware first, in the order they are tried; libx264 always works. */
const ENCODERS = [
  { name: 'h264_amf', args: ['-quality', 'balanced'] },
  { name: 'h264_nvenc', args: ['-forced-idr', '1'] },
  { name: 'h264_qsv', args: ['-forced_idr', '1'] },
  { name: 'libx264', args: ['-preset', 'veryfast'] },
];

const clampBitrate = (kbps) => {
  const n = Math.round(Number(kbps));
  return Number.isFinite(n) ? Math.min(LIMITS.videoKbps, Math.max(MIN_REENCODE_KBPS, n)) : DEFAULT_REENCODE_KBPS;
};

function encodeVideoArguments(encoder, video, kbps, maxHeight = LIMITS.height) {
  const bitrate = clampBitrate(kbps);
  const fps = video.fps > LIMITS.fps + FPS_TOLERANCE || !video.fps ? LIMITS.fps : video.fps;
  const filters = [
    `scale=w='min(${LIMITS.width},iw)':h='min(${Math.min(maxHeight, LIMITS.height)},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    ...(fps !== video.fps ? [`fps=${fps}`] : []),
    'format=yuv420p',
  ];
  return [
    '-vf', filters.join(','), '-c:v', encoder.name, ...encoder.args, '-profile:v', 'high',
    '-b:v', `${bitrate}k`, '-maxrate', `${bitrate}k`, '-bufsize', `${bitrate * 2}k`,
    '-g', String(Math.max(1, Math.floor(fps * LIMITS.keyframeGood))),
    '-force_key_frames', `expr:gte(t,n_forced*${LIMITS.keyframeGood})`,
  ];
}

/** Tries an encoder on the first seconds of the real video before the long run. */
function encoderTestArguments(source, encoder, video, kbps, maxHeight) {
  return ['-hide_banner', '-v', 'error', '-t', '3', '-i', source, '-map', '0:v:0',
    ...encodeVideoArguments(encoder, video, kbps, maxHeight), '-f', 'null', '-'];
}

function reencodeArguments(source, target, probe, encoder, kbps, maxHeight) {
  return [
    ...COMMON, '-i', source, '-map', '0:v:0', '-map', '0:a:0',
    ...encodeVideoArguments(encoder, probe.video, kbps, maxHeight),
    ...audioArguments(probe.audio), '-f', 'mp4', target,
  ];
}

/** Reads `-progress` blocks: position in the video and encoding speed. */
function readProgress(chunk) {
  const times = [...chunk.matchAll(/out_time_us=(\d+)/g)];
  const speeds = [...chunk.matchAll(/speed=\s*([\d.]+)x/g)];
  if (!times.length) return null;
  return {
    seconds: Number(times[times.length - 1][1]) / 1e6,
    speed: speeds.length ? Number(speeds[speeds.length - 1][1]) : 0,
  };
}

/** Feeds on `ffprobe -show_entries packet=pts_time,size,flags -of csv=p=0` lines, over the whole file. */
class KeyframeScan {
  constructor() {
    this.bytes = 0;
    this.end = 0;
    this.first = null;
    this.last = null;
    this.maxGap = 0;
    this.keyframes = 0;
  }

  line(text) {
    const [time, size, flags = ''] = text.trim().split(',');
    const seconds = Number.parseFloat(time);
    if (Number.isFinite(Number(size))) this.bytes += Number(size);
    if (!Number.isFinite(seconds)) return;
    if (this.first === null || seconds < this.first) this.first = seconds;
    if (seconds > this.end) this.end = seconds;
    if (!flags.includes('K')) return;
    this.keyframes++;
    if (this.last !== null) this.maxGap = Math.max(this.maxGap, seconds - this.last);
    this.last = seconds;
  }

  result() {
    // The stretch after the last keyframe counts too: it may be the longest one.
    const tail = this.last === null ? Infinity : this.end - this.last;
    const span = this.end - (this.first || 0);
    return {
      maxGap: Math.max(this.maxGap, tail),
      keyframes: this.keyframes,
      kbps: span > 0 ? Math.round((this.bytes * 8) / span / 1000) : 0,
    };
  }
}

const trim = (n, digits = 1) => String(Number(n.toFixed(digits)));
const near = (announced) => Math.max(3, announced * 0.001);

/**
 * Judges the finished file. Each check has a level: ok, usable, warn (to check) or
 * fail (Twitch would refuse it, or the file is not whole). Values are language-neutral.
 */
function judge({ probe, scan, announced = 0, chain, framesIdentical = null, reencoded = false, encoder = '' }) {
  const checks = [];
  const add = (id, level, value = '') => checks.push({ id, level, value });
  const { video, audio } = probe;

  if (!video) add('video', 'fail');
  else {
    const fits = video.codec === 'h264' && video.pixFmt === 'yuv420p'
      && video.width <= LIMITS.width && video.height <= LIMITS.height && video.fps <= LIMITS.fps + FPS_TOLERANCE;
    add('video', fits ? 'ok' : 'fail',
      `${video.codec === 'h264' ? 'H.264' : video.codec.toUpperCase()} · ${video.pixFmt || '?'} · ${video.width}×${video.height} · ${trim(video.fps, 2)} fps`);
  }
  if (!audio) add('audio', 'fail');
  else add('audio', audioIsReady(audio) ? 'ok' : 'fail', `${audio.codec.toUpperCase()} · ${trim(audio.sampleRate / 1000)} kHz · ${audio.channels} ch`);

  if (scan && video) add('bitrate', scan.kbps <= LIMITS.videoKbps ? 'ok' : 'warn', `${scan.kbps} kb/s`);
  if (video && audio) {
    const gap = Math.abs(video.duration - audio.duration);
    add('sync', gap <= 1 ? 'ok' : 'warn', `${trim(gap, 2)} s`);
  }
  if (video && announced > 0) {
    const got = audio ? Math.min(video.duration, audio.duration) : video.duration;
    const diff = got - announced;
    add('duration', diff < -near(announced) ? 'fail' : diff > near(announced) ? 'warn' : 'ok', `${trim(got)} s / ${trim(announced)} s`);
  }
  if (scan && video) {
    const gap = scan.maxGap;
    const level = gap <= LIMITS.keyframeGood + KEYFRAME_TOLERANCE ? 'ok' : gap <= LIMITS.keyframeUsable + KEYFRAME_TOLERANCE ? 'usable' : 'warn';
    add('keyframes', level, Number.isFinite(gap) ? `${trim(gap, 2)} s` : '');
  }
  if (framesIdentical !== null) add('frames', framesIdentical ? 'ok' : 'fail');
  if (chain) add('chain', chain.ok ? 'ok' : 'fail', chain.ok ? '' : chain.error || '');

  const failed = checks.filter(c => c.level === 'fail').map(c => c.id);
  const warned = checks.filter(c => c.level === 'warn').map(c => c.id);
  const state = failed.length ? 'incompatible' : warned.length ? 'check' : 'ready';
  // Re-encoding fixes the picture, its bitrate and its keyframes; it cannot restore missing minutes or sound.
  const canReencode = !reencoded && !failed.includes('duration') && Boolean(video && audio)
    && [...failed, ...warned].some(id => ['video', 'bitrate', 'keyframes', 'chain'].includes(id));
  return { state, checks, reencoded, encoder, canReencode };
}

/** Where the finished file goes: <name>_Twitch.mp4 next to the source, never over an existing file. */
function targetFor(source, { reencoded = false, exists = () => false } = {}) {
  const { dir, name } = path.parse(source);
  const base = name.replace(/\.source$/i, '').replace(/_Twitch(_reencode)?(_\d+)?$/i, '');
  const stem = path.join(dir, `${base}_Twitch${reencoded ? '_reencode' : ''}`);
  let target = `${stem}.mp4`;
  for (let n = 2; exists(target); n++) target = `${stem}_${n}.mp4`;
  return target;
}

module.exports = {
  LIMITS, DEFAULT_REENCODE_KBPS, MIN_REENCODE_KBPS, ENCODERS, SOURCE_SUFFIX, OUTPUT_TEMPLATE, INFO_TEMPLATE,
  isTwitchReady, formatArguments, takeInfo, codecFamilies, readProbe, audioIsReady, prepareArguments,
  encoderTestArguments, reencodeArguments, readProgress, clampBitrate, KeyframeScan, judge, targetFor,
};
