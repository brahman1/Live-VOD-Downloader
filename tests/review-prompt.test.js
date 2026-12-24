'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ReviewPrompt, REVIEW_URL, FIRST_AFTER_MS, AGAIN_AFTER_MS, STORE_KEY } = require('../electron/review-prompt');

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);

function setup({ saved, firstLaunch = START } = {}) {
  const data = saved === undefined ? {} : { [STORE_KEY]: saved };
  const opened = [];
  const clock = { now: START };
  const prompt = new ReviewPrompt({
    store: { get: (key, fallback) => (key in data ? data[key] : fallback), set: (key, value) => { data[key] = value; } },
    firstLaunch: typeof firstLaunch === 'function' ? firstLaunch : () => firstLaunch,
    open: (url) => { opened.push(url); },
    now: () => clock.now,
  });
  return { prompt, data, opened, at: (days) => { clock.now = START + days * DAY; } };
}

test('nothing is asked during the first week', () => {
  const { prompt, at, data } = setup();
  for (const day of [0, 1, 6, 6.99]) { at(day); assert.equal(prompt.show(), false, `day ${day}`); }
  assert.deepEqual(data, {});
});

test('the request comes a week after the first launch, for everyone, and once', () => {
  const { prompt, at } = setup();
  at(7);
  assert.equal(prompt.show(), true);
  assert.equal(prompt.show(), false, 'not twice in a row');
  at(8);
  assert.equal(prompt.show(), false, 'nor at the next start');
});

test('"Later", or no answer at all: one reminder thirty days later, then never again', () => {
  for (const answer of ['later', null]) {
    const { prompt, at } = setup();
    at(7);
    assert.equal(prompt.show(), true);
    if (answer) prompt.answer(answer);
    at(36.9);
    assert.equal(prompt.show(), false);
    at(37);
    assert.equal(prompt.show(), true, 'the reminder');
    if (answer) prompt.answer(answer);
    for (const day of [38, 67, 100, 400, 4000]) { at(day); assert.equal(prompt.show(), false, `day ${day}`); }
  }
});

test('"Write a review" opens the same Trustpilot page for all, with nothing about the user in it', () => {
  const { prompt, at, opened } = setup();
  at(7);
  prompt.show();
  assert.equal(prompt.answer('write'), true);
  assert.deepEqual(opened, [REVIEW_URL]);
  assert.equal(REVIEW_URL, 'https://www.trustpilot.com/evaluate/avaldownloader.com');
  assert.doesNotMatch(REVIEW_URL, /[?#&=]/);
  for (const day of [37, 400]) { at(day); assert.equal(prompt.show(), false); }
});

test('"Don\'t ask again" is final and opens nothing', () => {
  const { prompt, at, opened } = setup();
  at(7);
  prompt.show();
  prompt.answer('never');
  at(400);
  assert.equal(prompt.show(), false);
  assert.deepEqual(opened, []);
});

test('the link of the settings screen works before any request, and no request follows', () => {
  const { prompt, at, opened } = setup();
  at(2);
  prompt.answer('write');
  assert.deepEqual(opened, [REVIEW_URL]);
  at(30);
  assert.equal(prompt.show(), false);
});

test('an answer that is not one of the three changes nothing', () => {
  const { prompt, at, data, opened } = setup();
  at(7);
  for (const choice of ['', 'yes', null, undefined, 5, {}, 'https://example.org']) assert.equal(prompt.answer(choice), false);
  assert.deepEqual(data, {});
  assert.deepEqual(opened, []);
});

test('a clock set back, a first launch that is unknown or a damaged file never bring one more request', () => {
  const asked = setup({ saved: { asks: 1, lastAsk: START + 50 * DAY } });
  asked.at(60);
  assert.equal(asked.prompt.show(), false, 'asked "in the future": the clock went back');
  for (const firstLaunch of [0, NaN, null, -5, () => { throw new Error('unreadable'); }]) {
    const unknown = setup({ firstLaunch });
    unknown.at(400);
    assert.equal(unknown.prompt.show(), false);
  }
  for (const saved of ['never', 7, [], { asks: 99 }, { asks: 2, lastAsk: 'x' }, { answer: 'never' }]) {
    const damaged = setup({ saved });
    damaged.at(4000);
    const shown = damaged.prompt.show();
    assert.equal(shown, typeof saved !== 'object' || Array.isArray(saved), JSON.stringify(saved));
  }
});

test('the app itself never contacts Trustpilot: the address is only handed to the browser', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'electron', 'review-prompt.js'), 'utf8');
  assert.doesNotMatch(source, /fetch\(|require\('https?'\)|net\.request|XMLHttpRequest/);
  assert.equal(FIRST_AFTER_MS, 7 * DAY);
  assert.equal(AGAIN_AFTER_MS, 30 * DAY);
});
