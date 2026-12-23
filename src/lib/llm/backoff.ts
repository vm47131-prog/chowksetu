import { RequestAbortedError } from "./errors";

const DEFAULT_JITTER_RATIO = 0.25;

export function computeBackoffDelay(
  failedAttempt: number,
  baseMs: number,
  maxMs: number,
  random: () => number = Math.random,
  jitterRatio = DEFAULT_JITTER_RATIO,
): number {
  const safeBase = Math.max(0, baseMs);
  const safeMax = Math.max(safeBase, maxMs);
  const exponent = Math.max(0, failedAttempt - 1);
  const exponential = Math.min(safeMax, safeBase * Math.pow(2, exponent));
  const jitterBound = Math.max(0, jitterRatio);
  const jitter = exponential * jitterBound * Math.min(1, Math.max(0, random()));
  return Math.max(0, Math.floor(Math.min(safeMax, exponential + jitter)));
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) return Promise.reject(new RequestAbortedError());
    return Promise.resolve();
  }
  if (signal?.aborted) return Promise.reject(new RequestAbortedError());

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new RequestAbortedError());
    };

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
