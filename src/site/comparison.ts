import built from "virtual:comparison";
import type { Comparison } from "../sim/compare.ts";

/** What the simulator found for every experiment while the page was built. */
export const comparison = built as Comparison[];
