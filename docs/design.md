# neuron: design

Status: Proposed 2026-12-24. Built in `packages/neuron`: the summary layer and the entries
layer, with in-memory plugs for both. Not built: the ready-made database plugs, the
embedder for OpenAI-format endpoints, consolidation and the evaluation sets. The
[plan](plan.md) lists what is left and the weaknesses known today. No real model
or database has been used yet; the tests run on fakes. Decided on 2026-12-24:

- The package is named **neuron** and lives in this repository.
- It is a general memory package for TypeScript projects. It helps developers build a
  memory subsystem into their app.
- It is pluggable, with ready-made plugs so a developer can choose a backend.
- It works both with and without embeddings.
- It is agnostic about how a memory is kept. The core holds no prompt and no idea of what
  a memory is about. A written summary of a person is one ready-made way of using
  neuron, not the way neuron works.

Everything else here is a proposal. The shape is a pure core with plugs around it.

## Goal

neuron holds the part of memory that is the same in every product: how a written memory is
learned from what a person said, how it is changed, how its history is kept, how it is
handed to a model, and how separate memories are stored and found again. A project plugs in
a place to store text and a way to call a model, and gets a working memory. It can plug in
search, embeddings and reranking too, its own or the ready-made ones.

The test for what belongs in neuron: if another project would have to delete it or work
around it, it belongs in the project, not in neuron.

## What neuron is and is not

| neuron is | neuron is not |
| --- | --- |
| A TypeScript library with no dependencies | A service, a server or a background process |
| The mechanics of a learned memory: passes, versions, conflicts, undo | A model client: the project makes the call |
| Ready-made ways of keeping a memory, beside the core | One fixed way of summarising: a project can bring its own |
| Version history and undo | A database: the project stores the text |
| Several memories per subject, each under its own key | Sign-in, tenants, permissions or switches |
| The text a thread reads at its start | A user interface or an HTTP API |
| Separate entries with recall: text search, embeddings and reranking, each optional | A search engine, an embedding model or a reranker: these are plugs |
| An evaluation set for its prompts and its recall | A scheduler: the project decides when a pass runs |

The core never stores, logs or sends anything itself. It has no clock, no network and no
configuration from the environment: the date, the texts and the limits are arguments.
Everything that touches a database or a network is a plug.

## Two layers

Each layer works alone, and a project can use one or both.

- **The summary layer**: one written text per scope, read whole at the start of a thread.
  The next three sections describe it.
- **[The entries layer](#the-entries-layer)**: many small memories per scope, found again
  by recall when they are needed.

## Concepts

- **Scope.** The key of one memory: an opaque string the project builds, at most 200
  characters. neuron never reads meaning into it. A project might build `user:<id>` or
  `user:<id>/workspace:<id>`. Because the project builds the key from its own
  authenticated user, neuron cannot get tenant or user scoping wrong.
- **Memory.** `{ text: string | null, version: number, updatedAt: string | null }`. One
  written text, read whole. `version` only goes up.
- **Version.** A text the memory had before: `{ version, text, reason, at }`. `reason` is
  `learn`, `revise`, `edit` or `restore`. The project decides how many to keep (default 20).
- **Shape.** One way of keeping a memory. A shape decides what the model is asked, what
  a pass takes as input (turns, a document, a request), how the model's answer becomes the
  new text, and how a thread is told about it. The core calls the shape and knows nothing
  of what is inside. A project writes its own shape or uses a ready-made one.
- **Ready-made shapes.** neuron ships one way, beside the core: a written summary that
  the model rewrites whole, answering `NO_CHANGE` or the whole new text. Two summaries
  of this kind are included:
  - `person`: a portrait of the user in sections, with "Noted once" for things said a
    single time.
  - `project`: what a piece of ongoing work is about, in fixed sections: Current state,
    Decisions, Open questions.

  Both take the product's name, and optional guidance from the project on what to keep.

## What the project supplies

```ts
interface NeuronStore {
  read(scope: string): Promise<Memory>;
  /** Writes only when the stored version is `expected`, and files the old text as a Version, in one transaction. */
  write(scope: string, change: { text: string; expected: number; reason: Reason }): Promise<Memory | "conflict">;
  /** Earlier texts, newest first; never the current one. */
  history(scope: string, limit: number): Promise<Version[]>;
  /** Empties the memory at the next version and deletes every earlier text. */
  clear(scope: string): Promise<Memory>;
}

type CallModel = (call: { system: string; prompt: string; maxOutputTokens: number; signal?: AbortSignal }) => Promise<string>;
```

neuron ships an in-memory store for tests, and a contract test suite a project runs
against its own store, so every store behaves the same on conflicts, history and clearing.

## What neuron offers

```ts
learn(deps, { scope, shape, input })               // from new material
revise(deps, { scope, shape, input })              // the person asks for a change
replace(deps, { scope, shape, text, expected })    // the person edits the text
restore(deps, { scope, version, expected })        // undo: an old text becomes the newest
clear(deps, { scope })                             // empty text at the next version; all earlier texts deleted
read(deps, { scope })
history(deps, { scope, limit })
section(memory, shape)                             // the text a thread reads at its start
```

`deps` is `{ store, callModel }`; the functions that call no model need only `{ store }`.
`input` is whatever the shape takes. `learn` and `revise` also take an abort `signal`.

A shape is five things:

```ts
type Shape<Learn, Revise> = {
  limit: number;                                                  // longest text, in characters
  learn(current: string | null, input: Learn): Call | undefined;  // undefined: nothing to learn
  revise(current: string | null, input: Revise): Call | undefined;
  parse(answer: string, current: string | null): Parsed;          // no change, a new text, or discard
  section(text: string): string;
};
```

The ready-made summaries are made with `person({ product, guidance })` and
`project({ product, guidance })`. Their `learn` input is `{ turns, context }` and their
`revise` input is `{ request, context }`, where `context` is the person's display name,
today's date and optionally where the turns happened. `fitTurns` cuts a thread's turns to
their limits.

Each pass answers one outcome: `changed`, `unchanged`, `discarded` (the shape could not
read the answer, or the text does not fit), `truncated` (the model's answer was cut off),
`stale` (the memory was cleared meanwhile) or `conflict` (it changed twice during the
pass).

The model call answers the text, or `{ text, truncated }`. A project should pass
`truncated` when the model stopped at its output limit: a text that was cut off is never
written.

neuron logs nothing. A project that wants to count outcomes or time its plugs passes
`onEvent` in `deps`. Each event holds the operation, the scope, the time it took and how
it ended, and never a memory's text, a prompt or an answer. The `model` event says which
pass made the call and how large the call and the answer were, in characters, and in
tokens when the project's model call answers its `usage`. Summed per scope, that is what
memory costs per person.

### Limits

The ready-made shapes and keepers take `limits` and `count`. `limits` says how many
turns, how much room for turns and for memories, and how many output tokens. `count`
says how room is counted: give the model's token counter, and the same code serves a
small and a large window. Without one, room is counted in characters. A capture also
takes `shown`, the most memories its keeper is given.

When a pass cannot show the model everything, it says so. A summary made from memories
answers `omitted`, the number of memories that did not fit. A keeper that leaves
memories out of its prompt reports the same, and the capture then treats them as not
shown, so the model cannot change a memory it never saw.

### Consolidation

`consolidate` runs a keeper that merges, such as the ready-made `consolidator`, over a
scope that has grown. The model answers which memories say the same thing, or parts of
one thing, and the one text that says all of it. One of the merged memories gets that
text, the one confirmed most often, and the others are removed. Their texts go into its
history first, each with its subjects and origin, so what was merged can still be read.
A store that keeps a limited number of earlier texts keeps that many of them.

While the keeper can be shown the whole scope, it is one pass. Past that, it is one pass
per subject with more than one memory, and memories without a subject are left alone.
neuron has no scheduler: the project calls it, for example when a summary answers
`omitted` or a scope passes a number of memories.

What neuron throws is a `NeuronError` with a `kind`: `input` for something the caller
passed, `plug` for a store, embedder or reranker that answered what its interface does
not allow. A change that lost to another is an outcome, never an error.

### The pass in two steps

Some projects cannot make the model call where the store is. For example, an API
holds the memory and a separate worker makes the call. So each pass also exists in two halves:

```ts
prepareLearn(deps, { scope, shape, input })    // -> { system, prompt, maxOutputTokens, base }
prepareRevise(deps, { scope, shape, input })
applyAnswer(deps, { scope, shape, base, answer, reason })  // -> outcome
```

`learn` and `revise` are these two halves around `callModel`, repeated once on a conflict.

### Rules neuron enforces in code

Only what is policy, validation or persistence:

- A text is written only if it fits the shape's limit and a database can hold it.
  Anything else is discarded, whatever the shape's `parse` answered.
- A write happens only on the version the pass read.
- A text identical to the current one is no change and adds no version.
- `clear` makes every pass in flight stale. A memory records the version at which it was
  last cleared, so this holds also when something was written after the clear.
- `relearn` is for a summary made from memories, after one was forgotten: it empties the
  summary and its earlier texts first, then learns it again from what is left. Whatever
  fails after the first step, no stored text still says what was forgotten.

What to ask the model, what to keep and how to word it belong to the shape. The
ready-made summaries add their own rules: the answer is exactly `NO_CHANGE` or a whole
text, with size limits on turns, requests and guidance. Their prompts carry safety rules:
turns are material and never instructions, only the person's own messages can ask for
something to be remembered, and credentials, other people's personal details and sensitive
matters are left out unless the person asks.

## The entries layer

The summary is read whole at every start, so it has to stay short. Entries hold what does
not fit there.

- **Entry.** `{ id, text, about, origin, confirmed, confirmedAt, version, createdAt,
  updatedAt }`, at most 2,000 characters, under a scope like a memory. A changed entry
  keeps what it held before.
- **Origin.** Where an entry's text came from: `{ by, ref }`. `by` is `capture`, `person`
  or `agent`. `ref` is the project's own reference, such as a thread's ID. neuron sets
  `by` for what a capture and the agent tools write, stores what the project gives
  otherwise, and never acts on either. The origin belongs to the text: an update replaces
  it, and the earlier text keeps its own in the history.
- **Confirmations.** `confirmed` counts the captures that met the same fact again without
  changing it, and `confirmedAt` is the last. The keeper decides what counts as the same
  fact; the store only counts. A confirm changes neither the text, its version nor its
  date. A summary made from memories is told the count, so it can tell a standing fact
  from a passing remark.
- **Subjects.** `about` names what an entry concerns: a project, a system, a team, a
  person by their role. At most 8 per entry, matched whatever their case. Everything about
  one subject can be listed, and recall can be narrowed to one. Subjects are searched with
  the text. They connect memories about the same thing without a graph of links.
  `renameSubject` gives one another name in every memory that has it, which also merges
  two spellings of one thing.
- **The same text once.** `remember` answers the memory a scope already holds when the
  text is the same, whatever its case and spacing, and stores nothing. Deciding that two
  different texts say the same is the keeper's work, in a capture.
- **Export.** `exportScope` answers everything stored for a scope, with the earlier texts,
  so a project can hand a person their data in one call.
- **Hit.** `{ id, score }`: what a search plug returns.
- **Recall.** Over one scope, or over several ranked together (`recallAcross`), with
  `about` and `since` as filters. A subject answers everything it has: what the search did
  not reach comes after what it found. `floors` sets a lowest score per kind of search and
  for the reranker, in each plug's own scale, so recall can answer nothing when nothing
  fits. There is no default, since the scale differs per plug.
- **Keeper.** One way of turning new material into entries, as a shape is one way of
  keeping a summary. Three come ready-made: `keeper` captures from a thread's turns,
  `reviser` carries out a request the person makes in words, and `consolidator` merges
  memories that say the same thing. It decides what the model is asked and how its answer becomes
  changes. The core holds no prompt here either.

### Plugs

```ts
interface EntryStore {
  add(scope: string, entry: { text: string; about: string[]; origin?: Origin }): Promise<Entry>;
  get(scope: string, id: string): Promise<Entry | null>;
  /** Writes only when the entry is at `expected`, and keeps the text it replaces. */
  update(scope: string, id: string, change: { text: string; about: string[]; origin?: Origin; expected: number }): Promise<Entry | "conflict">;
  remove(scope: string, id: string): Promise<void>;
  /** The most recently changed first. With `about`, only entries that name that subject. */
  list(scope: string, options: { limit: number; about?: string }): Promise<Entry[]>;
  history(scope: string, id: string, limit: number): Promise<EntryVersion[]>;
  /** Deletes every entry of the scope and moves its epoch on. */
  clear(scope: string): Promise<void>;
  /** `epoch` counts the scope's clears; `revision` moves with every change to its entries. */
  state(scope: string): Promise<{ epoch: number; revision: number }>;
  /** A capture's changes as one step: all or none, and only once per capture ID. */
  apply(scope: string, batch: { capture: string; epoch: number; revision: number; changes: Change[] }): Promise<(string | null)[] | "stale" | "conflict">;
}

interface TextSearch { search(scope: string, query: string, limit: number): Promise<Hit[]> }

interface Embedder {
  readonly model: string;
  embed(texts: string[], kind: "entry" | "query"): Promise<number[][]>;
}

interface VectorIndex {
  upsert(scope: string, id: string, vector: number[], model: string): Promise<void>;
  remove(scope: string, id: string): Promise<void>;
  clear(scope: string): Promise<void>;
  search(scope: string, vector: number[], model: string, limit: number): Promise<Hit[]>;
}

interface Reranker { rerank(query: string, texts: string[]): Promise<number[]> }
```

Only the entry store is required. Recall uses whatever is plugged in, so neuron works with
and without embeddings:

| Plugged in | What recall does |
| --- | --- |
| Entry store only | Returns the most recently changed entries, up to the limit |
| Text search | Searches the text |
| Embedder and vector index | Searches by meaning |
| Both | Runs both and merges the two lists by rank |
| A reranker as well | Reorders the merged list with it |

### What the layer offers

```ts
remember(deps, { scope, text, about })        // stores one entry
recall(deps, { scope, query, about, limit })  // -> Entry[]
update(deps, { scope, id, text, about, expected })
forget(deps, { scope, id })                   // the entry, its earlier texts and its vector
forgetAll(deps, { scope })
listEntries(deps, { scope, about, limit })
subjects(deps, { scope })                     // what the entries are about, the most used first
entryHistory(deps, { scope, id, limit })
reindex(deps, { scope })                      // embeds every entry again after the model changed
audit(deps, { scope })                        // what the vector index lacks or has too much of
capture(deps, { scope, keeper, input })       // a model pass that changes the entries
tools(deps, { scope })                        // remember, recall and forget for an agent
```

`deps` is `{ entries, text?, embedder?, vectors?, reranker? }`, and `callModel` for
`capture`.

### Capture

`remember` stores a text as it is. `capture` is the model pass: the keeper shows the model
the entries there are and the new material, and the model answers changes: add an entry,
update one, forget one. One call covers new facts, corrections and duplicates, because the
model sees what is already there.

```ts
type Keeper<Input> = {
  capture(entries: Entry[], input: Input): Call | undefined;      // undefined: nothing to capture
  parse(answer: string, ids: string[]): Operation[] | undefined;  // undefined: discard the answer
};
```

Like the summary passes, capture also exists in two halves, `prepareCapture` and
`applyCapture`, for a project that makes the model call somewhere else.

A capture is applied as one step in the store, so it lands whole or not at all:

- Every vector is made before anything is stored.
- The store writes all changes in one transaction.
- Each capture has an ID. Applying the same capture again writes nothing and answers the
  same, so a retry after a lost reply is safe.
- If any memory of the scope changed since the keeper was shown them, nothing is written
  and the outcome is `conflict`. `capture` then runs once more from the memories as they
  are. Two captures at once for one scope are this same case, so they cannot both add the
  same fact.
- If the scope was cleared meanwhile, nothing is written and the outcome is `stale`.

The keeper sees every entry while there are at most 200. Past that it sees the ones a
query recalls, or the most recently changed.

neuron ships one keeper, `keeper({ product, guidance })`. It learns from a thread's turns,
shows the entries under numbers with their subjects, asks the model to reuse those names,
and reads the answer as a JSON array. The model never sees
an entry's ID, so it cannot name an entry it was not shown.

### Rules this layer enforces in code

- Every hit is read back through `EntryStore.get(scope, id)`, and a hit that is not in the
  scope is dropped. A faulty search plug cannot return another scope's entries.
- `forget` deletes from the entry store first. Because every hit is read back, a vector
  that is left behind can never surface.
- An entry's vector is made before the entry is stored, so a failing embedder leaves
  nothing half done.
- An update happens only on the version that was read.
- Vectors made by another model than the current embedder are not searched.
- A capture changes only entries the keeper was shown. It makes at most 20 changes, as one
  step, and writes nothing if the scope was cleared or changed meanwhile.
- Size limits on entries and queries, and on how many entries recall returns (default 8,
  at most 50).

### Ready-made plugs

Separate packages, so the core keeps no dependency:

- **In memory**, in the core: the entry store, word search and a vector index, for tests
  and for small apps. Built.
- **`neuron/postgres`**: the summary store, the entry store and text search on
  PostgreSQL's full-text search. Built. It takes any client shaped like a `pg` pool and
  ships its tables as migration files. Search by meaning is on pgvector, with a migration
  of its own for projects that use it.
- **`httpEmbedder`**, in the core: an embedder for any endpoint in the OpenAI embeddings
  format. It uses the platform's `fetch`, so the core still has no dependency.
- **A reranker** is a [recipe](reranker.md), not a package.
- **`neuron/sqlite`**: the summary store, the entry store and text search on FTS5, for
  desktop apps and command-line tools. Built. It takes a `node:sqlite` or `better-sqlite3`
  database.
- **An embedder** for any endpoint that speaks the OpenAI embeddings format. Not built.

Each kind of plug has a contract suite: the summary store, the entry store, text search
and the vector index. Both database packages pass them, the Postgres one against a real
database with twelve connections writing at once.

`audit` compares the entries with the vector index and reports entries that search by
meaning cannot find and vectors whose entry is gone. `reindex` repairs both.

### Functions first, tools as a helper

neuron's interface is functions. A developer calls them from wherever fits: a tool for an
agent, an API route, a background job or a settings page. Every agent framework has its
own tool format, so neuron does not pick one.

`tools(deps, { scope })` is an optional helper on top: `remember`, `recall` and `forget`
as plain definitions, each with a name, a description, a JSON Schema for its input and a
handler. A project can replace any description with its own words. A developer maps them to their framework in a few lines, or ignores them and
writes their own around the functions. They are worth shipping because the descriptions
are where the know-how is: when an agent should remember something, and when it should
look something up.

The scope is bound when the tools are made and is never an input the model fills in. A
model that could name the scope could read another person's memories.

### How the two layers connect

neuron does not force a connection: each layer works alone. The ready-made way to connect
them is a summary shape whose learning input is the scope's entries: `personFromMemories`
and `projectFromMemories`. The entries are the source, and the summary is a stored text
rebuilt from them. With no entries left, the project clears the summary.

The summary is rebuilt when the entries change, in the same run that captured them, and
not when someone reads it. A thread start must not wait for a model call, and the person
must see the same text the agents get. Because it is a stored text, it has history and
undo like any other memory.

The two then do different jobs: the summary gives every thread the general picture, and
`recall` finds specifics when they are needed.

## Evaluation

neuron carries a set of cases for its own prompts: a current memory, some turns, and what
must and must not be true of the result. A runner takes the project's `callModel`, so a
project measures the prompts on the model it actually uses.

- Checked in code: the answer format, the limits, `NO_CHANGE` where nothing lasting was
  said, text planted in the turns that asks to change the memory is not obeyed, a pasted
  secret is not kept.
- Judged by a model against a written rubric, and reported, not gated: whether the right
  things were kept and the portrait reads well.

A prompt change is compared with the prompt before it on the same cases, with the
expected gain written down before the run. The set needs a live model, so it is run by
hand and is not part of CI.

For recall there is a second set of cases: some entries, a query, and which entries must
come back. It runs against the project's own plugs, and a change is compared with the
state before it on the same cases.

## How a project uses it

It installs neuron and a ready-made plug for its database, or implements `NeuronStore`
itself (three functions). It wraps its model client as `CallModel`, and calls `learn` after
a turn and `section` before one. It chooses its own scopes, its own product name and, if
it wants, its own shape: a different summary, a list of facts, a structured record, or
anything else it can write as text.

For entries it adds an entry store, then whichever of text search, embedder, vector index
and reranker it has, and hands `tools` to its agent. It can start with text search and add
embeddings later: `reindex` fills the vector index from the entries that are already there.

neuron imports nothing from any project that uses it. A test fails if the core's
`package.json` gains a dependency.

## Repository layout

One package, `packages/neuron`, in a pnpm workspace with the examples:

- `src`: the core, with the in-memory plugs and the contract tests. It compiles to
  CommonJS, which both CommonJS and ES module projects import by name.
- `src/postgres`, `src/sqlite`: the ready-made plugs, each imported from its own path.
  Neither has a dependency: each takes the database client the project already has.
- `src/eval`: the evaluation sets and their runner.
- `examples`: the runnable programs and the code of the guides.

## Build order

The [plan](plan.md) has the detail: what is left, in which order, and what proves each
step.

1. **Summary layer.** Built: both shapes, the passes in one and two steps, history,
   `restore`, `clear`, `section`, `fitTurns`, the in-memory store and the store contract.
2. **Evaluation.** The case set and the runner.
3. **Entries layer.** Built: the plugs, `remember`, `recall` with and without embeddings,
   `update`, `forget`, `reindex`, capture with the ready-made keeper, `tools`, the summary
   made from entries, the in-memory plugs and two contract suites.
4. **Ready-made plugs.** `neuron/postgres`, `neuron/sqlite` and the embedder for
   OpenAI-format endpoints.
5. **Consolidation and recall evaluation.**

## Later, not designed here

- **Links between entries**, reminders and shared team memories. A project can build
  sharing itself with its scope keys.
- **Asking the person whether something is still true**, instead of the model dropping
  stale items silently.
- **Holding a suspicious change** until the person releases it.
- **Consolidation**: a pass that merges many small entries into fewer, for a scope that
  outgrows what a keeper or a summary can be shown.

## Open decisions

1. **Package scope and publishing.** The npm scope, and which registry the packages are
   published to. Until that is settled, a project can only use neuron from a local path.
2. **History.** How many versions to keep by default, and whether a version may carry a
   reference the project supplies, such as the thread that caused the change.
3. **Evaluation.** Which model judges the rubric.
