# @hive/jobs

Enqueue Jobs for a Stack on comb and read their results. See [hive-jobs](../../deployments/hive-jobs/) for the service and [bee](../../cmd/bee/) for the Stack side.

```ts
import { createJobs, defineJob } from "@hive/jobs";

export const scrape = defineJob<{ reelId: string }, { title: string }>("unreel", "scrape");

// In a Worker, with a service binding: "services": [{ "binding": "HIVE_JOBS", "service": "hive-jobs" }]
const jobs = createJobs(env.HIVE_JOBS);
// Anywhere else: createJobs({ url: "https://hive-jobs.<account>.workers.dev", token })

const { id } = await jobs.enqueue(scrape, { reelId });
const result = await jobs.wait(scrape, id); // or jobs.get(scrape, id)
```

Install: `pnpm add "github:nikbogman/hive#vX.Y.Z&path:packages/jobs"`. npm can't install from a subfolder; with npm, copy `index.ts`.
