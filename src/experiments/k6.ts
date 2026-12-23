import { z } from "zod";
import { type Experiment, normalRate, timeline } from "./experiments.ts";
import type { Visit } from "./score.ts";

const point = z.object({
  type: z.literal("Point"),
  metric: z.literal("http_req_duration"),
  data: z.object({
    time: z.iso.datetime({ offset: true }),
    value: z.number(),
    tags: z.object({ status: z.coerce.number().int(), kind: z.enum(["view", "order"]) }),
  }),
});

/** Reads the visits from the lines k6 writes with `--out json` (REQ-SCORE-001). */
export function visitsFromK6(lines: Iterable<string>): Visit[] {
  const visits: Visit[] = [];
  for (const line of lines) {
    // Every other metric is skipped before parsing, because a run writes hundreds of thousands of lines.
    if (!line.includes('"metric":"http_req_duration"') || !line.includes('"type":"Point"') || !line.includes('"kind":"')) continue;
    const { data } = point.parse(JSON.parse(line));
    // k6 stamps a request when it ends.
    visits.push({ kind: data.tags.kind, at: Date.parse(data.time) - data.value, status: data.tags.status, ms: data.value });
  }
  const start = visits.reduce((first, visit) => Math.min(first, visit.at), Number.POSITIVE_INFINITY);
  return visits.map((visit) => ({ ...visit, at: (visit.at - start) / 1000 })).sort((a, b) => a.at - b.at);
}

/** How many visitors the plan calls for. */
export function plannedVisits(experiment: Experiment): number {
  const fault = timeline.faultEnd - timeline.faultStart;
  return Math.round(normalRate * (timeline.end - fault) + experiment.rate * fault);
}

/** Says why a run cannot be trusted, or null. A load generator that falls behind hides the problem (REQ-EXP-004). */
export function loadProblem(experiment: Experiment, visits: number): string | null {
  const planned = plannedVisits(experiment);
  return Math.abs(visits - planned) > planned * 0.02
    ? `k6 sent ${visits} requests instead of ${planned}, so this run says nothing about the shop.`
    : null;
}
