# Learning system ideas: swarm synthesis

Six lenses (learning science, gamification/badges, fast-path curriculum, unique mechanics,
mastery measurement, offline self-competition) brainstormed against the current product:
35 problems, in-browser execution, reversible trace debugger, 2 guided drills, attempt-event
stats, deterministic recommender, BYO-key AI chat, in-browser labs.

Research note: firecrawl CLI is installed and authenticated locally but has 0/1000 credits
until 2027-01-06, and no self-hosted firecrawl was running on :3002. Findings were researched
with the built-in web search instead. Citations were checked against primary sources by the
agents that reported them.

## What the swarm converged on (5-6 of 6 agents)

1. **Spaced retrieval on data that already exists.** The attempt-event store is enough to run
   a re-solve queue today. Every agent that touched scheduling proposed some version of it.
2. **Review unit = pattern/tag, vehicle = least-recently-seen problem.** Rote solution recall
   is not the skill; pattern transfer is.
3. **Interleaving beats tag grinding.** Confusable pairs (sliding-window vs two-pointers,
   Dijkstra vs 0-1 BFS vs Bellman-Ford, DP vs greedy) are the highest-value default mode.
4. **The trace debugger is the moat.** No LeetCode clone can run trace quizzes, failure
   autopsies against reference traces, or broken-reference drills.
5. **Badges must certify, not pay.** Cold clears, no-hint/no-AI runs, comebacks, retention
   checks. No XP currency, and never reward raw speed as a score.

## Build queue

### Now (small)

- **Spaced re-solve queue v0** - shipped on this branch: due patterns computed from attempt
  events (tag as unit, least-recently-touched problem as vehicle, 7d clean / 3d failed
  intervals), stats card, and `?cold=1` re-solve mode that hides the saved draft and never
  overwrites it. Next upgrade: the decayed-Beta model below replaces the fixed intervals.
- **Interleaved session composer** - shipped on this branch: one card that lines up a new
  problem (fewest-attempted tag, easiest first), the first due review (cold mode), and a
  variant from the same tag. Deterministic in `lib/review/session`. (S)
- **Certification badges v0** - shipped: cold clear, no lifeline (requires explicit
  `traceOpened/aiUsed === false` telemetry), comeback, breadth, deep core, interleaved day.
  Attempt events now carry trace/AI usage and cold-resolve flags. (S)
- **Trace Quiz** - shipped on this branch: inside the trace player, one deterministic
  checkpoint per recording ("what is `j` at step 4?"). Scalar variables only, prefers values
  that changed since the previous step, masks the value in the variables table until answered,
  grades free-text answers (numeric, boolean, quoted strings). Pretesting effect; trivially
  cheap on existing traces. (S/M)

### Next (medium)

- **Failure Autopsy** - diff the user's recorded trace against the reference trace, snap to
  first divergent operation, require a one-line explanation before revealing. Converts real
  failures into deliberate practice on "where did it go wrong". (M)
- **Broken-Reference Drills** - deterministic mutations of reference solutions (off-by-one,
  `<` vs `<=`, wrong DP seed, wrong mid) that fail the real tests; debug with the reversible
  player. 35 solutions become unbounded exercise content. (M)
- **Pattern mastery model** - shipped at v0: decayed-Beta half-life per tag in
  `lib/mastery/model.ts`, pattern strength meters on the stats page. The scheduler still
  uses the fixed review-queue intervals; wiring the model into due dates is the next step. (M)
- **Pattern Ladder** - per-tag tiers Apprentice/Skilled/Master; Master = >=80% of tag passed,
  including its hardest, one no-hint cold pass, within 14 days; recertify after 60 days.
  Decay re-enters the review queue instead of showing "level lost". (M)
- **Ghost Replay Duel** - re-solve a problem solved >=3 days ago; your past run replays as a
  ghost (runs-to-green / wall time) with hint and debugger settings locked to the ghost's. (M)
- **~12 new problems (curriculum gaps)** - merge-k-sorted (heap), redundant-connection
  (union-find), word-ladder (graph modeling), burst-balloons (interval DP), knapsack-on-tree
  (tree DP), TSP-lite (bitmask), sliding-window-maximum (deque), subarray-sums-divisible-by-k
  (mod invariant), kth-smallest-matrix (binary search on answer), coin-change-2
  (unbounded knapsack), course-schedule (topo), max-xor-pair (trie/bit). (L, content)
- **Variant tiers as metadata** - every problem gets plain / constraint-stretch / cross-domain
  surface; re-solve ladder rotates the tier. Cheaper than more problems. (S, content)

### Later / only if pulled

- Faded worked-example ladders derived from the 35 reference solutions (experts hit
  expertise-reversal; must be opt-in). (L)
- Confidence-gated autopsies ("will this pass? sure/unsure"), high-confidence failures forced
  through a trace replay before the solution unlocks. (S, pairs with drills)
- Sealed weekly variants via template engine; AI-generated variants only with leak checks. (L)
- Cross-lab transfer missions (opslab scheduler -> heap problem). High curation cost, easy to
  teach wrong analogies; skip until the basics exist. (L)
- AI replay code review citing trace step numbers (hallucination risk; keep step clicks
  grounded in the recorded trace only). (S/M)

## Badge taxonomy (certification over currency)

- **First clears**: Cold Compile (first-attempt pass), No Lifeline (0 hints/0 trace/0 AI),
  New Route (runtime distinct from all reference solutions).
- **Persistence**: Comeback (>=3 fails, pass >=48h later), Long Game (>=30min single session
  ending in a pass), Grinder (10 fails then pass).
- **Mastery**: per-tag Apprentice/Skilled/Master pins; Polyglot (Skilled in 3+ tags);
  Gauntlet Clear (3 interleaved mastered-pattern problems, no hints, one shot).
- **Retention**: Recall Streak (3 consecutive weekly reviews at >=70% first-try),
  No-Fade (hold a Master pin 60 days), Recertified (re-pass after decay).
- **Process**: Drill Clean (drill with 0 hints, in budget), Step-Back Wizard (used trace
  step-back, then passed), Interleaver (N sessions with 3+ tags).

Farming defenses: badges computed from per-attempt records, not counters; repeated solves of
the same problem count once per badge family; trivial-tag badges capped by tag difficulty
weight; no badge is granted for raw speed or volume alone.

## Mastery model (measurement agent spec)

State per tag `(alpha, beta, H, lastSeen)`, prior `alpha0=3, beta0=5`.
Outcome x: 1.0 clean pass, 0.6 hint-assisted pass, 0 fail. Weight w: 1.0 clean, 0.5 hinted.

```
alpha' = alpha0 + (alpha - alpha0) * 2^(-d/H) + w*x
beta'  = beta0  + (beta  - beta0)  * 2^(-d/H) + w*(1-x)
```

`p_hat = alpha'/(alpha'+beta')` decays toward the prior as evidence ages. Uncertainty =
posterior variance. Mastered when p_hat >= 0.9, evidence alpha+beta >= 20, and one cold solve
at d >= 30 days. Scheduler: grow H on clean passes (x1.5 when d>3d), halve on fail; next
review when predicted recall hits 0.85 (`d_next ~ 0.23*H`, cap 1-90d). Serve the
least-recently-seen problem of a due pattern.

The shipped `src/lib/mastery/model.ts` is intentionally looser than this spec (p_hat >= 0.85,
evidence above the prior >= 6, no 30-day cold-solve gate, H clamped to 1-60 days) so the gauge
moves at n=1; tighten it once trace and timing data exist.

Why not Elo/IRT/BKT/deep models: pairwise matchmaking, unidentified item parameters at n=1
with 35 items, no forgetting, and data volume respectively. This is the honest n=1 model.

Telemetry to add (all local): time-to-first-green, test-run count, max hint tier, abandoned
attempts, edit count between runs, trace steps. Stats upgrades: predicted-recall meters,
calibration strip (predicted vs observed pass rate), per-pattern solve-time trend.

## 8-week protocol using only existing features

3 x ~100 min/week. Re-solve on 1/3/7/21-day spacing; rotate variants on revisit.

| Week | Focus | Re-solve | Ritual |
|------|-------|----------|--------|
| 1 | recurrence/DAG gates, run the shortest-path drill | - | trace every table fill |
| 2 | DAG DP + topological | week 1 gates x2 | budget judge on |
| 3 | knapsack + interval DP | drill transfer step | hints locked |
| 4 | state expansion (1D->2D) | week 2 gates | AI retro only after solving |
| 5 | graph modeling + invariant work | week 3 | interleave 3 tags/session |
| 6 | constraint-stretch week | 4 old gates at x100 constraints | trace debug, no hints |
| 7 | weak-tag loop from attempt data | 6 mixed | 25-min timed solves |
| 8 | gate exam from memory | all gates | no hints, budget mode |

## Anti-patterns (evidence-backed)

- **Blocked tag grinding** ("all DP in a row"): feels productive, ~3x worse on delayed tests
  than interleaved (Rohrer & Taylor 2007).
- **Solution reading / restudy**: adds nothing after one successful recall; retrieval is the
  active ingredient (Karpicke & Roediger 2008).
- **XP or badges for speed/volume**: contingent rewards undermine intrinsic motivation
  (Deci, Koestner & Ryan 1999); speed scores teach guessing. Execution ms belongs in graphs,
  not points.
- **Fake precision**: percentiles to 3 decimals or an Elo with no opponents erode trust.
  Coarse bands with a calibration strip.
- **Mass problem authoring**: breadth without depth loses to variant ladders on the corpus
  you have (curriculum lens).
- **Streak loss punishment**: long streaks make quitting feel worse (Duolingo-style retention
  works, but loss framing backfires); use forgiving weekly cadence with grace.

## Evidence appendix

- Rohrer & Taylor (2007) - interleaved vs blocked practice, delayed test 63% vs 20%.
- Karpicke & Roediger (2008, Science) - retrieval practice vs restudy.
- Cepeda et al. (2006) - spacing meta-analysis; expanding gaps.
- Kornell, Hays & Bjork (2009) - unsuccessful retrieval attempts potentiate learning.
- Butterfield & Metcalfe (2001) - high-confidence errors hypercorrect after feedback.
- Chi et al. (1994) - self-explanation effect.
- Renkl et al. (2002) - fading worked examples; Kalyuga et al. (2001) - expertise reversal.
- Deci, Koestner & Ryan (1999) - contingent rewards crowd out intrinsic motivation.
- Sailer et al. (2017) - gamification feature taxonomy (competence/autonomy relatedness).
- Koivisto & Hamari (2019, IJIM) - gamification meta-analysis, context moderates effects.
- Settles & Meeder (2016) - half-life regression for spaced repetition.
- Corbett & Anderson (1995) - Bayesian knowledge tracing (and why it needs more data than n=1).
- Adesope et al. (2017) - practice testing retention gains.
- Bisra et al. (2018) - self-explanation meta-analysis, g ~ .55.
- Richland, Kornell & Kao (2009) - pretesting effect.
