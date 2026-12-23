import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/", "dist/", "reports/", ".cache/", "test-results/", "playwright-report/"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  { rules: { "@typescript-eslint/no-explicit-any": "error" } },
  { files: ["load/*.js"], languageOptions: { globals: { __ENV: "readonly" } } },
  {
    // The simulator only matches the real servers when time and chance come in as arguments.
    files: ["src/lib/**/*.ts", "src/shop/**/*.ts"],
    ignores: ["**/*.test.ts", "src/lib/clock.ts"],
    rules: {
      "no-restricted-globals": ["error", "setTimeout", "setInterval", "Date", "performance", "fetch"],
      "no-restricted-properties": ["error", { object: "Math", property: "random" }],
    },
  },
);
