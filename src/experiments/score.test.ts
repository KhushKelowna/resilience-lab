import { describe, expect, it } from "vitest";
import { experimentById, timeline } from "./experiments.ts";
import { loadProblem, plannedVisits, visitsFromK6 } from "./k6.ts";
import { auditBooks, type Books, goodPerSecond, percentile, recoverySeconds, score, verdict, type Visit } from "./score.ts";

const noBooks: Books = { payments: { charges: [] }, seats: { tickets: [], left: 0 } };
const charge = (order: string, key = order) => ({ order, key });
/** Ten visitors a second for the whole experiment, answered as `reply` says. */
const crowd = (reply: (second: number, index: number) => Partial<Visit>): Visit[] =>
  Array.from({ length: timeline.end * 10 }, (_, index) => ({
    kind: "view" as const,
    at: index / 10,
    status: 200,
    ms: 80,
    ...reply(Math.floor(index / 10), index),
  }));
const inFault = (second: number) => second >= timeline.faultStart && second < timeline.faultEnd;
const check = (summary: ReturnType<typeof score>, id: string) => summary.checks.find((entry) => entry.id === id);

describe("scoring", () => {
  it("REQ-SCORE-002: counts an answer after 1 second as not good", () => {
    const at = (ms: number) => check(score(experimentById("payments-hang"), crowd((s) => (inFault(s) ? { ms } : {})), noBooks), "browsing");
    expect(at(1000)).toMatchObject({ passed: true, measured: "100%" });
    expect(at(1001)).toMatchObject({ passed: false, measured: "0%" });
  });

  it("REQ-SCORE-002: passes page views at 95% and fails just below", () => {
    const failing = (share: number) =>
      check(score(experimentById("payments-hang"), crowd((s, i) => (inFault(s) && i % 100 < share ? { status: 502 } : {})), noBooks), "browsing")?.passed;
    // 150 visitors: indexes 50 to 199, so 5 and 10 of them fail.
    expect(failing(5)).toBe(true);
    expect(failing(10)).toBe(false);
  });

  it("REQ-SCORE-002: wants a quick no for everyone the rush leaves out", () => {
    const rush = (reply: Partial<Visit>) => score(experimentById("rush"), crowd((s, i) => (inFault(s) && i % 2 === 0 ? reply : {})), noBooks);
    expect(check(rush({ status: 503, ms: 5 }), "refusals")?.passed).toBe(true);
    expect(check(rush({ status: 503, ms: 3000 }), "refusals")?.passed).toBe(false);
    expect(check(rush({ status: 0, ms: 8000 }), "refusals")?.passed).toBe(false);
    expect(check(rush({ status: 503, ms: 5 }), "served")).toMatchObject({ passed: true, measured: "50%" });
  });

  it("REQ-SCORE-003: finds double charges, charges without a ticket and tickets without a charge", () => {
    const books: Books = {
      payments: { charges: [charge("a", "a1"), charge("a", "a2"), charge("b"), charge("c")] },
      seats: { tickets: ["a", "b", "d"], left: 0 },
    };
    expect(auditBooks(books)).toEqual({ chargedTwice: 1, chargedWithoutTicket: 1, unpaidTickets: 1 });
  });

  it("REQ-SCORE-004: needs three healthy seconds in a row", () => {
    expect(recoverySeconds([1, 0, 1, 1, 0.5, 1, 0.95, 1], 1)).toBe(4);
    expect(recoverySeconds([1, 0, 1, 1, 0, 1, 1], 1)).toBeNull();
    expect(recoverySeconds([1, 1, 1], 0)).toBe(0);
    expect(recoverySeconds([null, 1, 1, 1], 0)).toBe(1);
  });

  it("REQ-SCORE-005: rejects an experiment the fragile shop survives", () => {
    const fine = score(experimentById("payments-hang"), crowd(() => ({})), noBooks);
    const broken = score(experimentById("payments-hang"), crowd((s) => (inFault(s) ? { status: 0, ms: 8000 } : {})), noBooks);
    expect(verdict(experimentById("payments-hang"), broken, fine)).toEqual([]);
    expect(verdict(experimentById("payments-hang"), fine, fine)[0]).toContain("proves nothing");
    expect(verdict(experimentById("payments-hang"), broken, broken)[0]).toContain("The protected shop failed");
  });

  it("puts visitors in the second they arrived, and leaves empty seconds empty", () => {
    const visits: Visit[] = [
      { kind: "view", at: 0.99, status: 200, ms: 10 },
      { kind: "view", at: 0.5, status: 502, ms: 10 },
      { kind: "view", at: 2, status: 200, ms: 10 },
    ];
    expect(goodPerSecond(visits, 3)).toEqual([0.5, null, 1]);
    expect(percentile([4, 1, 3, 2], 0.5)).toBe(2);
    expect(percentile([], 0.5)).toBe(0);
  });
});

describe("k6 output", () => {
  const line = (time: string, value: number, status: string, kind: string) =>
    JSON.stringify({ metric: "http_req_duration", type: "Point", data: { time, value, tags: { status, kind } } });

  it("REQ-SCORE-001: turns lines into visits, timed from the first arrival", () => {
    const visits = visitsFromK6([
      '{"type":"Metric","data":{"name":"http_req_duration"},"metric":"http_req_duration"}',
      line("2026-12-23T10:00:08.500-05:00", 8000, "0", "order"),
      line("2026-12-23T10:00:00.100-05:00", 100, "200", "view"),
      '{"metric":"vus","type":"Point","data":{"time":"2026-12-23T10:00:00Z","value":1,"tags":null}}',
    ]);
    expect(visits).toEqual([
      { kind: "view", at: 0, status: 200, ms: 100 },
      { kind: "order", at: 0.5, status: 0, ms: 8000 },
    ]);
  });

  it("REQ-EXP-004: does not trust a run with missing visitors", () => {
    const experiment = experimentById("rush");
    const planned = plannedVisits(experiment);
    expect(planned).toBe(7260);
    expect(loadProblem(experiment, planned - 100)).toBeNull();
    expect(loadProblem(experiment, planned - 200)).toContain("says nothing about the shop");
  });
});
