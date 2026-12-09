// Run: node --test prompts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { materialKey, isoMinutes, pickVideo } = require('./finish-plan.js');

test('materialKey treats the same material as equal', () => {
  assert.equal(materialKey('https://www.youtube.com/watch?v=abcdefghijk&t=30'), 'yt:abcdefghijk');
  assert.equal(materialKey('https://youtu.be/abcdefghijk?si=x'), 'yt:abcdefghijk');
  assert.equal(materialKey('https://m.youtube.com/shorts/abcdefghijk'), 'yt:abcdefghijk');
  assert.equal(materialKey('https://Docs.Docker.com/get-started/?utm_source=x#top'), 'docs.docker.com/get-started');
  assert.equal(materialKey('https://docs.docker.com/get-started'), 'docs.docker.com/get-started');
});

test('isoMinutes', () => {
  assert.equal(isoMinutes('PT12M30S'), 13);
  assert.equal(isoMinutes('PT1H5M'), 65);
  assert.equal(isoMinutes('P0D'), 0);
  assert.equal(isoMinutes('bad'), null);
});

const v = (id, duration, views, publishedAt, live = 'none') =>
  ({ id, contentDetails: { duration }, statistics: { viewCount: String(views) }, snippet: { publishedAt, liveBroadcastContent: live } });
const now = Date.parse('2026-12-06T00:00:00Z');

test('pickVideo keeps 5–60 min, skips live and learned, prefers popular + recent', () => {
  const list = [
    v('short000001', 'PT3M', 1e6, '2026-01-01T00:00:00Z'),
    v('long0000001', 'PT2H', 1e6, '2026-01-01T00:00:00Z'),
    v('live0000001', 'PT20M', 1e6, '2026-01-01T00:00:00Z', 'live'),
    v('learned0001', 'PT20M', 1e7, '2026-01-01T00:00:00Z'),
    v('old00000001', 'PT20M', 50000, '2018-01-01T00:00:00Z'),
    v('fresh000001', 'PT25M', 40000, '2026-06-01T00:00:00Z'),
  ];
  assert.equal(pickVideo(list, new Set(['yt:learned0001']), now).id, 'fresh000001');
  assert.equal(pickVideo(list.slice(0, 3), new Set(), now), null);
  assert.equal(pickVideo(list, new Set(['yt:learned0001']), now).minutes, 25);
});
