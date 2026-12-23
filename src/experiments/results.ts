import { z } from "zod";
import type { Summary } from "./score.ts";

const count = z.number().int().nonnegative();
const summary: z.ZodType<Summary> = z.object({
  visits: count,
  duringFault: z.object({ good: count, slow: count, refused: count, failed: count, left: count, total: count }),
  medianMs: count,
  p95Ms: count,
  chargedTwice: count,
  chargedWithoutTicket: count,
  recoverySeconds: count.nullable(),
  checks: z.array(
    z.object({
      id: z.enum(["browsing", "orders", "served", "refusals", "charged-once", "no-ticket-unpaid", "charged-with-ticket", "recovery"]),
      passed: z.boolean(),
      value: z.number().nullable(),
      measured: z.string(),
    }),
  ),
  goodPerSecond: z.array(z.number().min(0).max(1).nullable()),
});

/** One experiment on real servers, saved in `data/results/` and shown on the page (REQ-EXP-005). */
export const resultSchema = z.object({
  experiment: z.enum(["slow-suggestions", "lost-payment-replies", "payments-hang", "seats-crash", "rush"]),
  measuredAt: z.iso.datetime(),
  /** Where it ran, for example "GitHub Actions". */
  environment: z.string().min(1),
  k6: z.string().min(1),
  without: summary,
  with: summary,
});
export type Result = z.infer<typeof resultSchema>;
