---
name: codegen after merges
description: Post-merge setup does not run codegen; it must be run manually after any task agent merge that changes openapi.yaml.
---

## Rule
After every task agent merge that touches `lib/api-spec/openapi.yaml`, run codegen before doing anything else:
```
pnpm --filter @workspace/api-spec run codegen
```
Then restart the wraith Vite workflow to clear stale pre-transform cache.

**Why:** The post-merge setup script only runs `pnpm install` and `drizzle-kit push`. It does NOT run orval codegen. Missing generated hooks cause TS2305 errors and Vite pre-transform failures.

**How to apply:** After a merge with spec changes, check the task description for "Ran codegen" — if the agent ran it in its isolated env, you still need to re-run it locally because generated files are gitignored.
