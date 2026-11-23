export function isFreshLocationReading(
  reading: { timestamp?: number } | null | undefined,
  nowMs?: number,
  maxAgeMs?: number,
): boolean;

export function getFreshLocation<T, O extends object>(options: {
  getCurrentPositionAsync: (options: O) => Promise<T>;
  watchPositionAsync: (
    options: O,
    onLocation: (location: T) => void,
    onError?: (reason: string) => void,
  ) => Promise<{ remove: () => void }>;
  options: O;
  now?: () => number;
  maxAgeMs?: number;
  timeoutMs?: number;
  setTimeoutImpl?: typeof setTimeout;
  clearTimeoutImpl?: typeof clearTimeout;
}): Promise<T>;
