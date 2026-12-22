// Unit tests for the warning before GitHub switches the nightly update off (no network). Run with `npm test`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatWarning, switchOffStatus, WARN_ON_DAYS } from './lib/switch-off.mjs';

const at = (s) => new Date(s);

test('says nothing while the repo is active', () => {
  assert.equal(switchOffStatus('2026-12-22T17:46:00Z', at('2026-12-22T18:00:00Z')).warn, false);
  assert.equal(switchOffStatus('2026-12-22T17:46:00Z', at('2027-02-04T03:17:00Z')).warn, false);
});

test('warns on day 45 and gives the date GitHub switches it off', () => {
  const s = switchOffStatus('2026-12-22T17:46:00Z', at('2027-02-05T03:17:00Z'));
  assert.deepEqual([s.idleDays, s.warn, s.switchOff.toISOString().slice(0, 10)], [45, true, '2027-02-20']);
  assert.match(formatWarning(s, 'https://github.com/x/y'), /around 20 February/);
});

test('one nightly run a day gives one warning per warning day, however late GitHub starts it', () => {
  const seen = [];
  for (let d = 1; d < 60; d += 1) {
    const start = Date.UTC(2026, 11, 22 + d, 3, 17) + (d % 4) * 6 * 3_600_000; // up to 18 hours late
    const s = switchOffStatus('2026-12-22T05:00:00Z', new Date(start));
    if (s.warn) seen.push(s.idleDays);
  }
  assert.deepEqual(seen, WARN_ON_DAYS);
});

test('a change in another time zone counts from the same UTC day', () => {
  assert.equal(switchOffStatus('2026-12-23T00:30:00+02:00', at('2026-12-23T03:17:00Z')).idleDays, 1);
});

test('refuses a missing date rather than staying quiet', () => {
  assert.throws(() => switchOffStatus('', at('2026-12-22T00:00:00Z')));
});
