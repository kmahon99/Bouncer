import { MAX_REPORT_AGE_MS } from './assemblySafety.mjs';

export function isFreshLocationReading(reading, nowMs = Date.now(), maxAgeMs = MAX_REPORT_AGE_MS) {
  const timestamp = reading?.timestamp;
  return Number.isFinite(timestamp) && Number.isFinite(nowMs) &&
    timestamp <= nowMs && nowMs - timestamp <= maxAgeMs;
}

/** Uses a fresh one-shot fix, or waits for a fresh foreground update if Android returns stale data. */
export async function getFreshLocation({
  getCurrentPositionAsync,
  watchPositionAsync,
  options,
  now = Date.now,
  maxAgeMs = MAX_REPORT_AGE_MS,
  timeoutMs = 30_000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
}) {
  const current = await getCurrentPositionAsync(options);
  if (isFreshLocationReading(current, now(), maxAgeMs)) return current;

  return new Promise((resolve, reject) => {
    let settled = false;
    let subscription = null;
    let timeout = null;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timeout !== null) clearTimeoutImpl(timeout);
      subscription?.remove();
      callback(value);
    };

    Promise.resolve(watchPositionAsync(
      options,
      (reading) => {
        if (isFreshLocationReading(reading, now(), maxAgeMs)) finish(resolve, reading);
      },
      (reason) => finish(reject, new Error(String(reason || 'Location updates failed.'))),
    )).then((value) => {
      subscription = value;
      if (settled) {
        subscription?.remove();
        return;
      }
      timeout = setTimeoutImpl(() => {
        finish(reject, Object.assign(new Error('No fresh location update arrived in time.'), { code: 'FRESH_LOCATION_TIMEOUT' }));
      }, timeoutMs);
    }).catch((error) => finish(reject, error));
  });
}
