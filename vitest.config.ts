import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["checker/test/**/*.test.ts", "api/test/**/*.test.ts", "site/test/**/*.test.ts", "scripts/test/**/*.test.ts", "infra/lambdas/test/**/*.test.ts", "infra/tests/**/*.test.ts"],
    env: { REVIEW_CI_WORKFLOW_ID: "100002" }, // fixture workflow ID, never a deployment default
    testTimeout: 120_000,
  },
});
