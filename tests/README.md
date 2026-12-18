# Tests

One directory per area of the app. These have their own scripts:

| Suite | Command | What it covers |
| --- | --- | --- |
| `tests/engineering` | `npm run test:engineering` | Virtual clock, lab sandbox, module runtime, spec framework, metric gates, scoring, and every preset project stage in both languages (`presets*.test.ts`) |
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
npm test                           # fast project, about 5 s
npm run test:full                  # every project, about 75 s
npm run test:full -- tests/llmlab  # one area across all projects
npm test -- tests/opslab/helm.slow.test.ts  # a path picks files from any project
```

Each file belongs to a jest project by its suffix (see `jest.config.js`). One jest process runs all three:

| Suffix | Project | What lives there |
| --- | --- | --- |
| `.test.ts`, `.test.js` | fast | Everything else. `npm test` runs only this project, and fails a file that takes over 3 s |
| `.slow.test.ts` | slow | Files that take seconds each: stage sweeps, the real kubectl/helm build, long training runs |
| `.pyodide.test.ts` | pyodide | Suites that start a full Pyodide session for lab work |

`scripts/test-runner.js` is the entry point for every script: it copies the lab assets, turns on `--experimental-vm-modules` (Pyodide and cel-js load as native ESM) and selects the fast project unless you pass `--full` or a path. A filter that matches nothing fails the run.

The stage sweeps live in `stages.shared.ts` and run as `stages-<k>` part files so workers take them in parallel. Stages are packed onto parts by the measured times in `tests/stageWeights.json` (see `tests/stageParts.js`); after a stage gets much slower or faster, regenerate it:

```bash
npm run test:full -- --json --outputFile=/tmp/full.json
node scripts/stage-weights.js /tmp/full.json
```

`tests/harness/sequencer.js` starts the longest files first, using the same table when jest has no cached times. Checks that only read `projects/projects.json` live in each lab's `stages.test.ts`, in the fast project.

### Time is fake

Every test runs on jest's fake timers. `tests/harness/virtualTime.js` runs timers that are already due (a `setTimeout(fn, 0)` yield) one per macrotask, so product code takes its browser path, but fake time never moves on its own. A test that needs time to pass advances it: `jest.advanceTimersByTime`, or `advanceUntilSettled(promise)` from `tests/harness/time.ts` for a promise that waits on timers. Files that run the opslab Go CLI call `autoAdvanceFakeTime()`, because the Go runtime sleeps on `setTimeout`.

So no test waits on a real timer or reads the wall clock, and `tests/harness/fake-time-guard.test.ts` keeps it that way: assert on counts, virtual time or work done, not on milliseconds.

Jest runs in the Node environment with a 30 second timeout, on two thirds of the CPU cores. `jest.setup.js` extends the timeout further and quiets console output.

## Adding a test

Put it next to the code it covers: runtime behaviour in `tests/engineering`, anything touching a provider or the streaming protocol in `tests/ai`, editor state in `tests/editor`.

Write the failing case first and confirm it fails for the reason you think. A test that passes against the broken version is worse than no test, and this suite has had at least one of those: a spec asserting `clearTimeout` was called, which the sandbox cannot observe, so it passed either way. It was replaced with an honest assertion and the point moved into a pitfall.

Name the case after the behaviour rather than the function. `treats an empty draft as no draft` says what breaks if it fails; `test draft loading` does not.
