'use strict';

const fs = require('fs');
const path = require('path');

/**
 * The partial file a live recording is writing right now.
 *
 * Several downloads share one folder (two lives at once, a live next to a video): the newest
 * ".part" of the folder may belong to another of them. Taking it showed that other download's
 * size as this live's progress and, when the live was stopped, turned the other download's
 * data into this live's video and deleted it. So only the names yt-dlp announced for THIS
 * download count: it writes "<name>.part", or "<name without extension>.f<format>.<ext>.part"
 * when picture and sound come separately.
 *
 * @param {string} workDir the folder yt-dlp writes in; nothing outside it is looked at
 * @param {string[]} names the file names yt-dlp announced for this download
 * @param {number} since ms: a file last written before the recording started is an old one
 * @returns {{ fullPath: string, stat: fs.Stats } | null} the most recently written one
 */
function ownLivePart(workDir, names, since = 0) {
  const fold = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
  const own = [...new Set(names || [])]
    .filter((name) => typeof name === 'string' && name)
    .map((name) => {
      const base = fold(path.win32.basename(name));
      return { whole: `${base}.part`, stem: `${base.replace(/\.[^.]+$/, '')}.f` };
    });
  if (!own.length) return null;
  let entries;
  try { entries = fs.readdirSync(workDir, { withFileTypes: true }); } catch (_) { return null; }
  let best = null;
  for (const entry of entries) {
    const name = fold(entry.name);
    // A fragment waiting to be added to the file is not the recording.
    if (!entry.isFile() || !name.endsWith('.part') || /-frag\d+/i.test(name)) continue;
    if (!own.some(({ whole, stem }) => name === whole || name.startsWith(stem))) continue;
    const fullPath = path.join(workDir, entry.name);
    let stat;
    try { stat = fs.statSync(fullPath); } catch (_) { continue; }
    if (stat.mtimeMs < since) continue;
    if (!best || stat.mtimeMs > best.stat.mtimeMs || (stat.mtimeMs === best.stat.mtimeMs && stat.size > best.stat.size)) best = { fullPath, stat };
  }
  return best;
}

/**
 * A signature of everything this download has in its folder (the file, its parts, its
 * fragments): it changes while something is still being written.
 */
function ownFilesState(workDir, names) {
  const stems = [...new Set(names || [])]
    .filter((name) => typeof name === 'string' && name)
    .map((name) => path.win32.basename(name).replace(/\.[^.]+$/, ''));
  if (!stems.length) return '';
  let entries;
  try { entries = fs.readdirSync(workDir, { withFileTypes: true }); } catch (_) { return ''; }
  return entries
    .filter((entry) => entry.isFile() && stems.some((stem) => entry.name.startsWith(stem)))
    .map((entry) => {
      try { const stat = fs.statSync(path.join(workDir, entry.name)); return `${entry.name}:${stat.size}:${stat.mtimeMs}`; } catch (_) { return `${entry.name}:gone`; }
    })
    .sort()
    .join('|');
}

module.exports = { ownLivePart, ownFilesState };
