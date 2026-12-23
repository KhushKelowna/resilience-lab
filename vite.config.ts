import preact from "@preact/preset-vite";
import { defineConfig, type Plugin } from "vite";
import { compareAll } from "./src/sim/compare.ts";

/** Runs every experiment in the simulator while building, so the page always matches the code (REQ-SITE-004). */
function comparison(): Plugin {
  const id = "virtual:comparison";
  return {
    name: "comparison",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load: async (source) => (source === `\0${id}` ? `export default ${JSON.stringify(await compareAll())}` : undefined),
  };
}

export default defineConfig({
  base: "./",
  plugins: [preact(), comparison()],
});
