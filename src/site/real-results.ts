import { type Result, resultSchema } from "../experiments/results.ts";

const files = import.meta.glob("../../data/results/*.json", { eager: true, import: "default" });

/** What k6 measured on real servers. */
export const realResults: readonly Result[] = Object.values(files).map((file) => resultSchema.parse(file));
