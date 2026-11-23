import test from 'node:test';
import assert from 'node:assert/strict';
import { getFreshLocation } from './freshLocation.mjs';

const fresh = { timestamp: 99_000, coords: { latitude: 53.3, longitude: -6.2, accuracy: 8 } };
const stale = { timestamp: 70_000, coords: { latitude: 53.3, longitude: -6.2, accuracy: 8 } };

test('uses the requested current position when it is fresh', async () => {
  let watchStarted = false;
  const result = await getFreshLocation({
    getCurrentPositionAsync: async () => fresh,
    watchPositionAsync: async () => { watchStarted = true; return { remove() {} }; },
    now: () => 100_000,
  });

  assert.equal(result, fresh);
  assert.equal(watchStarted, false);
});

test('waits for a fresh foreground update instead of returning a stale cached reading', async () => {
  let removed = false;
  const result = await getFreshLocation({
    getCurrentPositionAsync: async () => stale,
    watchPositionAsync: async (_options, onLocation) => {
      onLocation(stale);
      onLocation(fresh);
      return { remove() { removed = true; } };
    },
    now: () => 100_000,
    setTimeoutImpl: () => 1,
    clearTimeoutImpl() {},
  });

  assert.equal(result, fresh);
  assert.equal(removed, true);
});

test('fails clearly when no fresh location arrives before the limit', async () => {
  await assert.rejects(getFreshLocation({
    getCurrentPositionAsync: async () => stale,
    watchPositionAsync: async () => ({ remove() {} }),
    now: () => 100_000,
    setTimeoutImpl: (callback) => { callback(); return 1; },
    clearTimeoutImpl() {},
  }), { code: 'FRESH_LOCATION_TIMEOUT' });
});
