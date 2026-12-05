import { describe, expect, it } from "vitest";

import { readWithHedge, type HedgeOptions } from "./hedge";

class Busy extends Error {}
class Unknown404 extends Error {}
class BadKey extends Error {}

type Script = Record<string, Array<{ ms: number; result?: string; error?: Error }>>;

/** A fake model call: each model answers (or fails) after `ms`, per call in order. */
function fake(script: Script) {
  const calls: string[] = [];
  const aborted: string[] = [];
  const call = (model: string, signal: AbortSignal) =>
    new Promise<string>((resolve, reject) => {
      calls.push(model);
      const step = script[model]?.shift() ?? { ms: 1, error: new Busy("no script") };
      const timer = setTimeout(() => (step.error ? reject(step.error) : resolve(step.result!)), step.ms);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        aborted.push(model);
        reject(new Error("aborted"));
      });
    });
  return { call, calls, aborted };
}

function options(call: HedgeOptions<string>["call"], models = ["main", "backup"]): HedgeOptions<string> {
  return {
    models,
    call,
    hedgeAfterMs: 50,
    quickRetryMs: 5,
    isRetryable: (e) => e instanceof Busy,
    isSkippable: (e) => e instanceof Unknown404,
  };
}

describe("readWithHedge", () => {
  it("uses the main model when it answers quickly, without starting a backup", async () => {
    const f = fake({ main: [{ ms: 5, result: "A" }] });
    await expect(readWithHedge(options(f.call))).resolves.toEqual({ value: "A", model: "main" });
    expect(f.calls).toEqual(["main"]);
  });

  it("races a backup when main is slow, takes the first answer and cancels the other", async () => {
    const f = fake({ main: [{ ms: 400, result: "slow" }], backup: [{ ms: 20, result: "B" }] });
    const started = Date.now();
    await expect(readWithHedge(options(f.call))).resolves.toEqual({ value: "B", model: "backup" });
    expect(Date.now() - started).toBeLessThan(300);
    expect(f.aborted).toEqual(["main"]);
  });

  it("retries main once after a busy error, starting the backup at the same time", async () => {
    const f = fake({
      main: [{ ms: 5, error: new Busy() }, { ms: 5, result: "A2" }],
      backup: [{ ms: 200, result: "B" }],
    });
    await expect(readWithHedge(options(f.call))).resolves.toEqual({ value: "A2", model: "main" });
    expect(f.calls).toEqual(["main", "backup", "main"]);
  });

  it("skips a backup that doesn't exist and tries the next", async () => {
    const f = fake({
      main: [{ ms: 5, error: new Busy() }, { ms: 5, error: new Busy() }],
      b1: [{ ms: 5, error: new Unknown404() }],
      b2: [{ ms: 5, result: "C" }],
    });
    await expect(readWithHedge(options(f.call, ["main", "b1", "b2"]))).resolves.toEqual({
      value: "C",
      model: "b2",
    });
  });

  it("throws the main model's error when everything fails", async () => {
    const f = fake({
      main: [{ ms: 5, error: new BadKey("bad key") }],
      backup: [{ ms: 5, error: new BadKey("bad key too") }],
    });
    await expect(readWithHedge(options(f.call))).rejects.toThrow("bad key");
  });

  it("works with no backups", async () => {
    const f = fake({ main: [{ ms: 5, error: new Busy() }, { ms: 5, result: "A2" }] });
    await expect(readWithHedge(options(f.call, ["main"]))).resolves.toEqual({ value: "A2", model: "main" });
    const g = fake({ main: [{ ms: 5, error: new Busy("down") }, { ms: 5, error: new Busy("down") }] });
    await expect(readWithHedge(options(g.call, ["main"]))).rejects.toThrow("down");
  });
});
