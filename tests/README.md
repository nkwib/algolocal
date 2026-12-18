# Tests

One directory per area of the app. These have their own scripts:

| Suite | Command | What it covers |
| --- | --- | --- |
| `tests/engineering` | `npm run test:engineering` | Virtual clock, lab sandbox, module runtime, spec framework, metric gates, scoring, and every preset project stage in both languages |
| `tests/ai` | `npm run test:ai` | Provider selection and model capabilities, the SSE streaming protocol, JSON extraction from model replies |
| `tests/editor` | `npm run test:editor` | Per-problem, per-language draft persistence |
| `tests/api` | `npm run test:api` | Problem data integrity, every reference solution against its own tests, the problem library and the add-test endpoint |

## Engineering runtime

The interesting cases are the ones that catch a whole class of silent breakage:

The virtual clock has to tell serial and parallel apart. A test runs the same workload both ways and asserts the virtual elapsed time differs by the expected factor, which is the property the latency gates depend on.

Every preset stage is executed twice: once with its reference implementation, which must pass every spec and every gate, and once with the bare skeleton, which must fail. A stage whose skeleton also passes has specs with no discriminating power, and the suite rejects it. Eleven stages in two languages means 22 runs.

The rest are regressions, each tied to a bug that shipped: counters that read as NaN instead of zero, `deepEqual` treating any two Dates as equal, a throwing timer callback escaping as an uncaught global error, `afterAll` running after the first case instead of the last, an untouched workspace scoring 75 out of 100.

## Running them

```bash
npm test                           # fast tier, a few seconds
npm run test:full                  # all tiers, about 90 s
npm run test:full -- tests/llmlab  # one area across all tiers
```

Each file belongs to a tier by its suffix (see `jest.config.js`):

| Suffix | Tier | What lives there |
| --- | --- | --- |
| `.test.ts`, `.test.js` | fast | Everything else. `npm test` runs only this tier |
| `.slow.test.ts` | slow | Stage sweeps and the tests against the real kubectl/helm build |
| `.pyodide.test.ts` | pyodide | Suites that start Pyodide. They need `--experimental-vm-modules`, which breaks the opslab suites, so they get their own jest pass |
| `.serial.test.ts` | serial | Wall-clock throughput budgets. Under parallel load they measure half speed, so they run last, one file at a time |

`test:full` runs fast and slow together, then pyodide, then serial. Plain `npx jest <path>` runs the fast tier; set `TEST_TIER=fast,slow` to include slow files. The stage sweeps live in `stages.shared.ts` and run as `stages-<k>` part files so jest workers take them in parallel; adding a part file splits them further (see `tests/stageParts.ts`).

Jest runs in the Node environment with a 30 second timeout, on half the CPU cores. `jest.setup.js` extends the timeout further and quiets console output.

## Adding a test

Put it next to the code it covers: runtime behaviour in `tests/engineering`, anything touching a provider or the streaming protocol in `tests/ai`, editor state in `tests/editor`.

Write the failing case first and confirm it fails for the reason you think. A test that passes against the broken version is worse than no test, and this suite has had at least one of those: a spec asserting `clearTimeout` was called, which the sandbox cannot observe, so it passed either way. It was replaced with an honest assertion and the point moved into a pitfall.

Name the case after the behaviour rather than the function. `treats an empty draft as no draft` says what breaks if it fails; `test draft loading` does not.
