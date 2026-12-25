# Changelog

Until 1.0 the store interfaces may change between minor versions. Each such change is
marked **Breaking** here.

## Unreleased

## 0.1.1 (2026-12-26)

- The readme on npm links to the documentation in the repository, at the tag of the
  version. Nothing in the library changed.

## 0.1.0 (2026-12-26)

The first release.

- Guides, two runnable examples, an API reference generated from the source and a
  threat model, under `docs` and `examples`.
- **Changed:** neuron is one package, `@conscia-labs/neuron`, for npm. The plugs for
  PostgreSQL and SQLite and the evaluation are imported from `@conscia-labs/neuron/postgres`,
  `@conscia-labs/neuron/sqlite` and `@conscia-labs/neuron/eval`; they were packages of
  their own before.
- The package has an `exports` map. Importing by name works from ES modules and from
  CommonJS. No other path inside the package resolves, except the migration files and
  the evaluation baselines.
- `consolidate` and the keeper `consolidator`: a pass that merges memories that say the
  same thing into one. What was merged stays in the history of the memory it went into.
  A keeper can now answer a `merge`, and a capture's result counts `merged`.
- Limits the project sets: `limits` and `count` on the ready-made shapes and keepers, so
  room is counted by the project's own token counter, and `shown` on a capture.
- A pass that could not show the model everything says so: `omitted` on the result of a
  summary made from memories.
- The `model` event carries the pass and the size of the call, and the tokens when the
  model call answers `usage`.
- **Changed:** a keeper's call may carry `omitted`; a capture then counts only the
  memories that were in the prompt as shown.
- `httpEmbedder`: a ready-made embedder for any endpoint in the OpenAI embeddings format.
- `postgresVectors` in `neuron/postgres`: search by meaning on pgvector. Needs
  `migrations/003_vectors.sql`, which is only for projects that use it.
- **Changed:** `reindex` makes only the vectors a scope lacks, so it can be called again
  after a failure and goes on where it stopped. `all` makes every vector again, and
  `onProgress` reports after each page.
- A reranker recipe with what it gains on the recall cases, in `docs/reranker.md`.
- `exportScope` answers everything stored for a scope: the written memory and each
  separate memory, with their earlier texts, origins and dates.
- `reviser`: a ready-made keeper for a request in words, so "forget that I worked on
  billing" changes every memory it concerns in one pass. A capture takes `by`, so such
  a change has the origin `person`.
- `recallAcross` recalls over several scopes at once, ranked together, and says which
  scope each memory is under.
- Recall takes `since`, and with `about` a subject now answers everything it has: what
  the search did not reach comes after what it found. On a tie the newer memory is first.
- `floors` in the plugs given to recall sets a lowest score per kind of search and for
  the reranker, so recall can answer nothing when nothing fits. There is no default.
- `remember` stores a text once: when the scope already holds a memory with the same
  text, whatever its case and spacing, it answers that one.
- `renameSubject` gives a subject another name in every memory that has it, and merges
  two subjects when the new name is already in use.
- **Breaking:** an entry has `origin`, `confirmed` and `confirmedAt`, and an earlier text
  has `origin`. `EntryStore.add` and `update` take an `origin`, and `apply` takes it on
  what it writes and has a new change, `confirm`. PostgreSQL needs
  `migrations/002_origin.sql`; a SQLite database must be made anew.
- `remember` and `update` take an `origin`. A capture takes a `ref` and gives what it
  writes the origin `capture`; the agent tools give `agent`.
- The ready-made keeper confirms a memory the turns show again, and a capture counts
  `confirmed`. A summary made from memories is told how often each was confirmed.
- Recall that merges words and meaning no longer lets weak word matches push out the
  best match by meaning: a word match under half of the best is dropped in a merge, and
  a memory one search did not list ranks right after that search's last. The in-memory
  word search weighs rare words above common ones. Found with a real embedder.
- The portrait prompt no longer notes a task the person asked for once. Found by the
  first evaluation run on real models; the report is in `packages/neuron/reports`.
- New package `neuron-eval`, now `neuron/eval`: capture, summary, safety and recall cases, a runner that
  takes the project's own model call, a report, and a comparison with a baseline.
- New packages `neuron/postgres` and `neuron/sqlite`: the summary store, the entry store
  and text search on each database.
- **Breaking:** `EntryStore` has `scan`, and `list` takes `offset`. `VectorIndex` has `ids`.
- `audit` reports entries without a vector and vectors without an entry. `reindex` repairs
  both and reads a scope a page at a time, so it has no upper size.
- `textSearchContract`, and contract cases with twelve writers at once.
- **Breaking:** `EntryStore` has `state` in place of `epoch`, and a new `apply` that writes
  a capture's changes as one step, once per capture ID.
- **Breaking:** `Memory` has `clearedAt`, the version of the last clear, and a store must
  keep it. A pass that began before a clear is now always "stale".
- **Breaking:** `applyCapture` takes the capture's ID and the scope's revision, and
  `shown` is a list of IDs. Spread what `prepareCapture` answered.
- A capture lands whole or not at all, and is refused with "conflict" when a memory of the
  scope changed since the keeper saw them. `capture` then runs once more.
- The model call may answer `{ text, truncated }`. A cut-off answer is never written; the
  outcome is "truncated".
- `relearn` empties a summary and its earlier texts before learning it again, for after a
  memory was forgotten.
- Errors are `NeuronError` with `kind` "input" or "plug". It extends `RangeError`.
- `onEvent` in `deps` reports each operation's outcome and time, never text.
- Memories say what they are about: `about` on entries, `subjects`, and `about` filters on
  `recall` and `listEntries`.

## 0.1.0

- The summary layer, the entries layer with recall, capture, the ready-made summaries,
  keeper and tools, in-memory plugs and contract suites.
