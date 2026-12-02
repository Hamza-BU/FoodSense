// Reading with a main model and backups, without waiting forever on a slow
// one. Pure orchestration (the model call is passed in), unit-tested in
// hedge.test.ts.
//
//   main:     call ──(fails "retryable")── pause ── call again
//   backups:  start after `hedgeAfterMs`, or as soon as main has failed,
//             then each backup in turn
//
// Whichever answers first wins; the other requests are aborted. Gemini can
// hang for 45 s and then answer 504, or be overloaded (503) for minutes, so
// racing a backup after a few seconds turns a 60 s wait into ~15 s.

export type HedgeOptions<T> = {
  /** Main model first, then backups. */
  models: readonly string[];
  call: (model: string, signal: AbortSignal) => Promise<T>;
  /** Start the backups if main hasn't answered by then. */
  hedgeAfterMs: number;
  /** Pause before the main model's second try. */
  quickRetryMs: number;
  /** Worth one more try of the main model (e.g. 503, timeout). */
  isRetryable: (error: unknown) => boolean;
  /** A backup that fails like this is skipped for the next (e.g. unknown model id). */
  isSkippable: (error: unknown) => boolean;
  onAttemptFailed?: (model: string, error: unknown) => void;
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });

/**
 * The first successful answer, with the model that gave it. If everything
 * fails, throws the main model's error.
 */
export async function readWithHedge<T>(options: HedgeOptions<T>): Promise<{ value: T; model: string }> {
  const { models, call, hedgeAfterMs, quickRetryMs, isRetryable, isSkippable, onAttemptFailed } =
    options;
  const [main, ...backups] = models;
  if (!main) throw new Error("No models to try.");

  const done = new AbortController();
  const attempt = async (model: string) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    done.signal.addEventListener("abort", abort);
    try {
      return { value: await call(model, controller.signal), model };
    } catch (error) {
      if (!done.signal.aborted) onAttemptFailed?.(model, error);
      throw error;
    } finally {
      done.signal.removeEventListener("abort", abort);
    }
  };

  let startBackups!: () => void;
  const backupsMayStart = new Promise<void>((resolve) => (startBackups = resolve));
  const hedgeTimer = setTimeout(() => startBackups(), hedgeAfterMs);

  const mainTask = (async () => {
    try {
      return await attempt(main);
    } catch (error) {
      if (!isRetryable(error) || done.signal.aborted) throw error;
      startBackups(); // main is struggling: don't wait for the timer
      await sleep(quickRetryMs, done.signal);
      if (done.signal.aborted) throw error;
      return await attempt(main);
    }
  })();
  // Main failed for good: let the backups go now.
  mainTask.catch(() => startBackups());

  const backupTask = (async () => {
    if (backups.length === 0) throw new Error("No backup models.");
    await backupsMayStart;
    let lastError: unknown = new Error("No backup answered.");
    for (const model of backups) {
      if (done.signal.aborted) break;
      try {
        return await attempt(model);
      } catch (error) {
        lastError = error;
        if (!isRetryable(error) && !isSkippable(error)) throw error;
      }
    }
    throw lastError;
  })();

  try {
    return await Promise.any([mainTask, backupTask]);
  } catch (error) {
    // Both failed: the main model's error is the most telling one.
    throw error instanceof AggregateError ? error.errors[0] : error;
  } finally {
    clearTimeout(hedgeTimer);
    done.abort();
    startBackups(); // lets a backup task that never started finish (it sees the abort)
  }
}
