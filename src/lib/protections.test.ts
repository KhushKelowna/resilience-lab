import { describe, expect, it } from "vitest";
import { createSettle, VirtualClock } from "../sim/virtual-clock.ts";
import { CircuitBreaker } from "./breaker.ts";
import { sleep } from "./clock.ts";
import { CircuitOpen, Declined, Disconnected, LineFull, TimeLimitReached } from "./errors.ts";
import { withRetry } from "./retry.ts";
import { withTimeLimit } from "./time-limit.ts";
import { WorkerPool } from "./worker-pool.ts";

const newClock = () => new VirtualClock(createSettle());
/** Collects how a promise ended, so that a test can look at it between steps. */
const watch = <T>(promise: Promise<T>) => {
  const seen: { value?: T; error?: unknown } = {};
  promise.then(
    (value) => (seen.value = value),
    (error: unknown) => (seen.error = error),
  );
  return seen;
};

describe("time limit", () => {
  it("REQ-PROT-001: gives up at the limit and tells the call to stop", async () => {
    const clock = newClock();
    let stopped = false;
    const seen = watch(
      withTimeLimit(clock, 100, (signal) => {
        signal.addEventListener("abort", () => (stopped = true));
        return new Promise(() => undefined);
      }),
    );
    await clock.advanceTo(99);
    expect(seen.error).toBeUndefined();
    await clock.advanceTo(100);
    expect(seen.error).toBeInstanceOf(TimeLimitReached);
    expect(stopped).toBe(true);
  });

  it("REQ-PROT-001: returns an answer that comes in time, and passes errors on", async () => {
    const clock = newClock();
    const answer = watch(withTimeLimit(clock, 100, (signal) => sleep(clock, 50, signal).then(() => "ok")));
    const failure = watch(withTimeLimit(clock, 100, () => Promise.reject(new Disconnected())));
    await clock.advanceTo(200);
    expect(answer.value).toBe("ok");
    expect(failure.error).toBeInstanceOf(Disconnected);
  });
});

describe("circuit breaker", () => {
  const options = { window: 4, failures: 3, pauseMs: 1000 };
  const fail = () => Promise.reject(new Disconnected());
  const work = () => Promise.resolve("ok");

  it("REQ-PROT-003: opens after enough failures and sends nothing while open", async () => {
    const breaker = new CircuitBreaker(newClock(), options);
    await breaker.run(work);
    for (let call = 0; call < 3; call += 1) {
      expect(breaker.state).toBe("closed");
      await expect(breaker.run(fail)).rejects.toBeInstanceOf(Disconnected);
    }
    expect(breaker.state).toBe("open");
    let sent = false;
    await expect(breaker.run(async () => (sent = true))).rejects.toBeInstanceOf(CircuitOpen);
    expect(sent).toBe(false);
  });

  it("REQ-PROT-003: forgets failures that are older than the window", async () => {
    const breaker = new CircuitBreaker(newClock(), options);
    for (const call of [fail, fail, work, work, fail, work, fail]) await breaker.run(call).catch(() => undefined);
    expect(breaker.state).toBe("closed");
  });

  it("REQ-PROT-003: lets one trial through after the pause, and closes when it works", async () => {
    const clock = newClock();
    const breaker = new CircuitBreaker(clock, options);
    for (let call = 0; call < 3; call += 1) await breaker.run(fail).catch(() => undefined);
    await clock.advanceTo(1000);
    expect(breaker.state).toBe("trial");
    const trial = watch(breaker.run(() => sleep(clock, 10)));
    await expect(breaker.run(work)).rejects.toBeInstanceOf(CircuitOpen);
    await clock.advanceTo(1010);
    expect(trial.error).toBeUndefined();
    expect(breaker.state).toBe("closed");
  });

  it("REQ-PROT-003: opens again when the trial fails", async () => {
    const clock = newClock();
    const breaker = new CircuitBreaker(clock, options);
    for (let call = 0; call < 3; call += 1) await breaker.run(fail).catch(() => undefined);
    await clock.advanceTo(1000);
    await breaker.run(fail).catch(() => undefined);
    expect(breaker.state).toBe("open");
    await clock.advanceTo(1999);
    expect(breaker.state).toBe("open");
  });

  it("REQ-PROT-003: does not count a clear no as a failure", async () => {
    const breaker = new CircuitBreaker(newClock(), options);
    for (let call = 0; call < 6; call += 1) await breaker.run(() => Promise.reject(new Declined("sold out"))).catch(() => undefined);
    expect(breaker.state).toBe("closed");
  });
});

describe("retry", () => {
  it("REQ-PROT-002: waits longer each time and stops at the last attempt", async () => {
    const clock = newClock();
    const at: number[] = [];
    const seen = watch(
      withRetry(clock, () => 1, { attempts: 4, waitMs: 100, shouldRetry: () => true }, () => {
        at.push(clock.now());
        return Promise.reject(new Disconnected());
      }),
    );
    await clock.advanceTo(5000);
    expect(at).toEqual([0, 100, 300, 700]);
    expect(seen.error).toBeInstanceOf(Disconnected);
  });

  it("REQ-PROT-002: does not retry an error that will not change", async () => {
    let calls = 0;
    const run = withRetry(newClock(), () => 0, { attempts: 5, waitMs: 0, shouldRetry: (error) => !(error instanceof Declined) }, () => {
      calls += 1;
      return Promise.reject(new Declined("sold out"));
    });
    await expect(run).rejects.toBeInstanceOf(Declined);
    expect(calls).toBe(1);
  });
});

describe("worker pool", () => {
  it("REQ-PROT-005: refuses at once when the line is full, and serves the line in order", async () => {
    const clock = newClock();
    const pool = new WorkerPool(1, 2);
    const done: string[] = [];
    const visit = (name: string) => pool.run(() => sleep(clock, 10)).then(() => done.push(name));
    const first = [visit("a"), visit("b"), visit("c")];
    await expect(visit("d")).rejects.toBeInstanceOf(LineFull);
    expect([pool.active, pool.waiting]).toEqual([1, 2]);
    await clock.advanceTo(30);
    await Promise.all(first);
    expect(done).toEqual(["a", "b", "c"]);
    expect([pool.active, pool.waiting]).toEqual([0, 0]);
  });

  it("REQ-SHOP-001: frees the worker when the work fails", async () => {
    const pool = new WorkerPool(1);
    await expect(pool.run(() => Promise.reject(new Disconnected()))).rejects.toBeInstanceOf(Disconnected);
    expect(await pool.run(() => Promise.resolve("next"))).toBe("next");
  });
});
