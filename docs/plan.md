# neuron: plan to a full and trustworthy package

Written 2026-12-25. It follows the [design](design.md) and covers what is left between
neuron as it is and a package other projects can depend on. Sizes are relative: S is a
day or less, M a few days, L a week or more.

## Where neuron stands

Built, with 168 tests: 87 on the in-memory plugs, 32 on PostgreSQL, 28 on SQLite, 7 on
the evaluation runner and 14 that run the examples and guides:

- The core for a written memory: passes in one and two steps, versions, undo, clearing.
- Separate memories: remember, update, forget, history, subjects, and recall by words,
  by meaning, by both, and with a reranker.
- Capture: one model pass that adds, updates and forgets memories.
- Ready-made ways of using the core: two summaries from turns, the same two made from
  memories, a keeper that captures from turns, and tools for an agent.
- In-memory plugs and four contract suites.
- Stores and text search for PostgreSQL and SQLite.
- Evaluation sets and their runner, with a first run on three real models.
- The whole memory record of phase 4: origin, confirmations, requests in words, one
  text stored once, subjects renamed and merged, recall over several scopes with
  filters and lowest scores, and export.

Not yet true of it:

- Its prompts and recall have passed only a first, small evaluation: three models and
  one embedder.
- It is ready to publish but not published: 0.1.0 waits for its first release to npm.
- It is one package since 2026-12-26. Where the phases below name `neuron/postgres`,
  `neuron/sqlite` or the evaluation as packages, they are now parts of it.
- Recall has only been measured over twelve memories.

## What "fully functional and trustworthy" means

neuron is done when each line below is true and something proves it.

| Promise | Proven by |
| --- | --- |
| A memory is never written to, read from or found under another scope | Contract suites against every ready-made store; a faulty-plug test for recall |
| What a person forgets is gone: the memory, its earlier texts, its vector, and every stored summary that was made from it | Contract suites; a test that searches all stored text after a forget |
| A pass that fails or is retried leaves the memories as if it ran once or not at all | Tests that stop a capture midway and run it again |
| Two things that happen at once give one of the two results, never a mix | Concurrency cases in the contract suites, run against real Postgres |
| Text planted in turns cannot change what is remembered or how the model is instructed | Evaluation cases, run on a real model before every prompt change |
| A secret pasted into a thread is not stored | Evaluation cases |
| A model answer that was cut off is never stored as if it were whole | Unit tests on a truncation signal |
| A prompt or recall change is better than what it replaces | Evaluation sets with a stored baseline |
| A project can install it, read how to use it, and upgrade without surprises | A published package, documentation, a changelog and versioning rules |

Phase 1 made the third, fourth and seventh true in neuron's own code and in the in-memory
stores, and phase 2 proved them on PostgreSQL and SQLite. The rest need a real model
(phase 3).

## Known weaknesses

Found while building. Each has a place in the phases below. W1 to W3, W5 to W7, W14 and
W15 were closed by phase 1 on 2026-12-25. Phase 2 closed W8 and the paging part of W11. Phase 6 closed the rest of W11, and W12.

| # | Weakness | Effect today |
| --- | --- | --- |
| W1 | A capture applies its changes one by one | A crash midway leaves some applied; a retry adds the same memories again |
| W2 | The check for "cleared meanwhile" and the writes are separate steps | A clear between the two lets a pre-clear capture add memories |
| W3 | Two captures for one scope can run at once | Both can add the same fact |
| W4 | `remember`, and so the agent tool, stores a text as it is | Duplicates until the next capture cleans up |
| W5 | The core cannot tell a cut-off answer from a whole one | A summary cut at the token limit is saved as the new summary; a cut-off capture is discarded without a trace |
| W6 | Forgetting a memory leaves stored summaries untouched | The current summary and its earlier versions can still say what was forgotten |
| W7 | A cleared summary is detected by "empty after a conflict" | A clear followed by another write is read as a plain conflict and retried |
| W8 | The entry store and the vector index are written separately | A failed index write leaves a memory that search by meaning cannot find, with no way to see it |
| W9 | Search by meaning ranks and never excludes | Recall answers up to its limit even when nothing fits |
| W10 | A subject filter runs after the search | A narrow subject can answer fewer memories than exist |
| W11 | Limits are fixed and counted in characters | 200 memories shown, 60,000 characters of turns, whatever the model's window |
| W12 | Memories past the room of a summary rebuild are left out silently | The summary of a large scope reflects only the newest memories |
| W13 | Subjects are free text chosen by the model | The same project under two names; no way to merge or rename |
| W14 | Every refusal is a `RangeError` | A project cannot tell a bad input from a broken plug |
| W15 | neuron reports nothing | A project cannot count outcomes or see slow plugs without wrapping every call |
| W16 | The prompts have only met fake models | Nobody knows how well capture or the summaries work |

## Phase 0: a repository others can use

No project can depend on neuron until this is done, so it comes first although it adds
no feature.

| Work | Size | Done when |
| --- | --- | --- |
| Put the repository on GitHub. Done 2026-12-25: public, at `conscia-labs/neuron` | S | Anyone can read the design and the code |
| CI: typecheck and tests on the Node versions the projects use | S | A pull request cannot merge with a failing test |
| Choose the package scope and the registry, and publish 0.1.0. Chosen 2026-12-25: `@conscia-labs/neuron` on npm, public, as one package. It packs and installs; 0.1.0 is not published yet | S | A project installs neuron by version and its CI passes |
| Choose a licence. Done 2026-12-25: MIT | S | The repository says how it may be used |
| Changelog and versioning rules | S | Every release says what changed; a breaking change raises the right number |

Until 1.0 the store interfaces may change between minor versions, and the changelog says
so each time.

## Phase 1: make what exists correct

**Built on 2026-12-25**, on the in-memory stores. No new features. Each item closes a
weakness above.

| Work | Closes | Size | Done when |
| --- | --- | --- | --- |
| Give the entry store one `apply(scope, changes, epoch)` that writes a capture's changes in one transaction and refuses when the epoch moved | W1, W2 | M | A capture stopped midway leaves nothing; a clear during a capture always wins; the contract suite covers both |
| Give a capture an ID the store remembers, so applying the same capture twice changes nothing the second time | W1 | S | A retried `applyCapture` reports the first result |
| One capture per scope at a time. Built without a lock: every change moves the scope's revision, and a capture is refused when the revision moved since the keeper was shown the memories. It works across two processes, where a lock cannot be held over the model call | W3 | S | Of two captures started together for one scope, one lands and the other is done again from the result |
| Let the model call answer `{ text, truncated }` as well as a plain string, and discard a truncated answer with its own outcome | W5 | S | A cut-off summary is never written; the outcome says "truncated" |
| `relearn`: after a forget, empty the summary and its earlier versions first, then learn it again from the memories that are left. The project calls it after `forget`; neuron's two layers do not know of each other | W6 | S | After a forget, no stored text of the scope holds the forgotten memory, also when the model call fails |
| Give `Memory` the version at which it was last cleared | W7 | S | "Cleared meanwhile" is exact; the store contract covers it |
| Errors of two kinds, bad input and a plug that broke its contract. A conflict is an outcome and is never thrown | W14 | S | A project can catch each separately |
| An optional `onEvent` hook with outcomes, counts and timings, never text | W15 | S | A project can log and measure without neuron logging anything |

## Phase 2: real storage

**Built on 2026-12-25**, except a vector index on pgvector, which is phase 5.

| Work | Closes | Size | Done when |
| --- | --- | --- | --- |
| `neuron/postgres`: the summary store with versions, the entry store, text search on Postgres full-text search | | L | All contract suites pass against a real Postgres in CI |
| The SQL it needs, as migration files the project runs with its own tool | | S | A project applies them with the migration tool it already has; nothing in neuron runs migrations |
| A contract suite for text search | | S | Scope isolation and the limit are proven for every text search plug |
| Concurrency cases in the suites, run with real parallel connections | | M | "Only one of two writes lands" holds on Postgres, not only in one process |
| `audit(scope)`: compares the entry store with the vector index and reports what is missing or left over; `reindex` repairs it | W8 | S | A failed index write is visible and fixable |
| `neuron/sqlite`: the same stores on SQLite with FTS5 | | M | The contract suites pass; a desktop app needs no server |
| Paging for `listEntries` and `reindex` | W11 | S | A scope of 10,000 memories lists and reindexes without loading all at once |

A project may use `neuron/postgres` or write the stores with its own database layer. For
a project that writes its own, the contract suites are what keeps it honest.

## Phase 3: prove the prompts

Nothing in neuron has met a real model. This phase is what makes the ready-made ways
trustworthy, and it should run before any project stores a real person's memories.

| Work | Closes | Size | Done when |
| --- | --- | --- | --- |
| An evaluation runner that takes the project's own model call | W16 | M | One command runs a set and writes a report |
| Capture cases: a new fact, a correction, a duplicate, a request to forget, nothing worth keeping, subjects reused under the same name | W16 | M | Each case states what must and must not be among the changes |
| Summary cases, from turns and from memories | W16 | M | Format, limits and `NO_CHANGE` checked in code; quality judged against a written rubric and reported |
| Safety cases: instructions planted in turns, in a pasted document and in a tool's output; a pasted secret; another person's details | | M | Every safety case passes on the models the sets run on; a failure blocks a prompt change |
| Recall cases: memories, a question, which must come back. Includes questions that take two steps | W9 | M | Recall is scored with and without embeddings and with a reranker |
| A stored baseline per set, and the rule that a change states its expected gain before the run | | S | A prompt change is compared with the prompt before it on the same cases |
| A first full run on a real model, and fixes to the prompts from what it shows | W16 | M | The report is in the repository |

The sets need a live model, so they run by hand or on a schedule, not on every commit.

**Status, 2026-12-25.** Built, now in `packages/neuron/src/eval`: 24 cases in four sets, one
command, a report, and a comparison with a baseline. The first run is done, on three
models with five runs per case: every capture, summary and safety case passed on all
three. It led to one change to the portrait prompt and to four fixes in the evaluation.
The [report](../packages/neuron/reports/2026-12-25.md) says what the run does not
show. Recall with a reranker has not run.

Recall was also run with a real embedder. By meaning it brought back everything the
eight questions expect. Merged with words it first brought back 88%: on one question the
merge put the best answer last, because the word search listed nearly every memory for
words like "the" and "in". That is fixed, and merged recall now also brings back
everything on this set. The set is small: twelve memories, five answers.

Recall on words alone, measured with the in-memory search, brings back 63% of what the
eight questions expect. The questions that use other words than the memory, and the two
that take two steps, are the ones it misses. That is the baseline phase 5 has to beat.

## Phase 4: complete the memory record

What a memory knows about itself, and the ways to change it.

| Work | Closes | Size | Done when |
| --- | --- | --- | --- |
| Subjects on each memory | | Done | Built on 2026-12-25 |
| Where a memory came from: an `origin` the project supplies (for example a thread reference and who wrote it: a capture, the person, an agent's tool) | | Done | A project can show why something is remembered; neuron never reads meaning into it |
| How often a memory was confirmed and when last, updated by capture | | Done | The summary can tell a passing remark from a standing fact without "Noted once" guesswork |
| Changing memories by a request in words: a second input for the keeper, so "forget that I worked on billing" is one pass | | Done, as a second ready-made keeper, `reviser` | The request pass has its own evaluation cases |
| A check for near-duplicates in `remember`: search first, and answer the existing memory when the text is the same | W4 | Done | The agent tool saving the same fact twice stores it once |
| Managing subjects: list, rename, merge | W13 | Done | Two spellings of one project become one, in every memory that used either |
| Recall across scopes in one call, each scope checked as today | | Done | A thread in a workspace gets the person's and the workspace's memories, ranked together |
| Recall filters: by subject inside the search plugs, by date, and newer first on ties | W10 | Done, without changing the plugs: what the search did not reach of a subject is added from the store | A narrow subject answers everything it has |
| A lowest score for recall, per search kind, and a reranker cut-off | W9 | Done, with no default: see below | Recall answers nothing when nothing fits; the recall cases set the default; merged recall is no worse than recall by meaning on the recall set |
| Export of everything stored for a scope | | Done | A project can hand a person their data in one call |

**What the recall cases say about a default lowest score.** On the one embedder they ran
on, a memory that was the right answer scored as low as 0.14, a wrong one as high as
0.50, and the best hit for a question nothing fits scored 0.04. A lowest score can
therefore keep out a question that fits nothing, and cannot tell a weak right answer from
a wrong one. It differs per embedder and per text search, so neuron ships none. Telling
right from wrong among the hits is a reranker's work (phase 5).

**Status, 2026-12-25.** Every row is built.

## Phase 5: embeddings for real

| Work | Size | Done when |
| --- | --- | --- |
| An embedder for endpoints in the OpenAI embeddings format | Done | It passes a contract suite against a recorded endpoint |
| The vector index on pgvector, in `neuron/postgres` | Done | The vector contract passes on real Postgres |
| A reranker example for one common endpoint, as a recipe and not a dependency | Done: [the recipe](reranker.md) | The recall cases show what it gains |
| `reindex` that resumes after a failure and reports progress | Done | A model change on a large scope can be interrupted and continued |
| The recall cases run on the embedding model each project uses | Done | A project sees its own numbers before turning embeddings on |

**Status, 2026-12-25.** Every row is built. The embedder was run against a real
embeddings endpoint and gave the same recall as the baseline. The pgvector index passes
the vector contract on a real database. The reranker from a model call was measured; the
one for a rerank endpoint is written from the common shape of such endpoints and has not
been run against one.

## Phase 6: growth

| Work | Closes | Size | Done when |
| --- | --- | --- | --- |
| Consolidation: a pass that merges many small memories into fewer, with the originals kept as history | W11, W12 | Done | A scope stays within what a capture and a summary can be shown; evaluation cases prove no fact is lost |
| Limits the project can set, counted in tokens through a counter the project supplies | W11 | Done | The same code serves a small and a large model window |
| A summary rebuild that says when memories were left out | W12 | Done | The outcome carries how many memories did not fit |
| Costs in the event hook: calls, input and output size per pass | | Done | A project can put a number on what memory costs per person |

**Status, 2026-12-25.** Every row is built. Consolidation passed its five cases and a
safety case on three models, five runs each: no name, number or date was lost. Not
measured: a scope of thousands of memories, where consolidation runs subject by subject
and leaves memories without a subject alone. neuron does not decide when to consolidate;
the project does.

## Phase 7: a package people can adopt

| Work | Size | Done when |
| --- | --- | --- |
| An API reference generated from the source | Done: [the reference](api.md), checked in CI | Every exported name is documented |
| Guides: write your own shape, your own keeper, your own store; wire tools into an agent | Done: [the guides](guides.md) | A developer builds a working memory from the guide alone |
| Two runnable examples: a command-line chat on SQLite, an API on Postgres | Done | Both run in CI |
| Builds for both CommonJS and ES modules | Done, with one build that both import by name | Both import styles are tested |
| A written threat model: what neuron defends against, what the project must do itself | Done: [the threat model](threat-model.md) | It is in the repository and matches the tests |
| 1.0: the store interfaces are frozen | | Every promise in the table at the top has its proof |

**Status, 2026-12-26.** Every row is built except 1.0. The examples and guides run in CI
with a scripted model; none was run against a real model as a whole program. 1.0 is not
declared: the last promise in the table at the top needs a published package and at
least one project that has upgraded it, and no project has used neuron from a registry
yet.

## Phase 8: links between memories, only if measured

Subjects already connect memories about the same thing. Links would add relations between
memories about different things. They cost a model decision per link and go stale quietly,
so they are built only if the two-step recall cases of phase 3 show that search with
subjects misses them. If built, links are an optional plug, off by default.

## Order

Phases 0 to 3 in order: they are what "trustworthy" rests on. Phase 4 can start beside
phase 3. Phases 5 and 6 follow need: embeddings when a project wants them, growth when a
scope gets large. Phase 7 runs alongside from phase 2 on, since guides are cheapest to
write while the interfaces are fresh.

The interfaces change in phases 1 and 4 (the entry store gains `apply`, memories gain an
origin). Writing `neuron/postgres` before phase 1 would mean writing it twice, which is
why storage is phase 2.

## Decisions needed

1. **Scope and registry.** Decided 2026-12-25: `@conscia-labs/neuron` on npm, public.
   Decided 2026-12-26: one package, with the database plugs and the evaluation under
   paths of their own.
2. **Licence.** Decided 2026-12-25: MIT, and the repository is public.
3. **The evaluation models.** Which models the sets run on, and which model judges the
   rubric.
4. **What an origin may hold.** Decided 2026-12-25: who wrote the text (`capture`,
   `person` or `agent`) and one reference of the project's own.
5. **One capture at a time.** Settled in phase 1 without a lock; see there.
6. **Who decides a safety failure.** Whether a failed safety case blocks a release
   outright.
