'use strict';

const fs = require('fs');
const path = require('path');

// Names under which a web page is what was asked for.
const PAGE_LIKE = /\.(html?|xhtml|mhtml?|php\d?|aspx?|jspx?|cgi|xml|svg|txt|md|json|js|css)$/i;

/**
 * True when a downloaded file is a web page although its name says otherwise
 * (a "vlc.dmg" that starts with <!doctype html>): a mirror's "are you a robot?"
 * check or a sign-in page, sent in place of the file.
 */
function isPageInsteadOfFile(file) {
  if (!file || !path.extname(file) || PAGE_LIKE.test(file)) return false;
  let start;
  try {
    const handle = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(1024);
      start = buffer.subarray(0, fs.readSync(handle, buffer, 0, buffer.length, 0)).toString('latin1');
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return false;
  }
  return /^(<!doctype html|<html[\s>]|<head[\s>])/i.test(start.replace(/^\xEF\xBB\xBF/, '').trimStart());
}

module.exports = { isPageInsteadOfFile };
