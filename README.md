# neuron

A memory package for TypeScript projects. It helps developers build a memory subsystem
into their app: a written memory that is learned from what a person said, with history and
undo, and separate entries found again by recall, with or without embeddings.

A project plugs in its own storage and its own model call, or uses the ready-made plugs.

Status: before 1.0. The summary layer and the entries layer are built, with stores for
PostgreSQL, SQLite and in memory, and the prompts are measured on real models by the
evaluation sets. Until 1.0 an interface may change between minor versions; the
[changelog](CHANGELOG.md) says so each time.

| Read | For |
| --- | --- |
| [Guides](docs/guides.md) | Writing your own shape, keeper or store, and wiring tools into an agent |
| [Examples](examples) | A command-line chat on SQLite and an API on PostgreSQL, both runnable |
| [API reference](docs/api.md) | Every exported name, generated from the source |
| [Threat model](docs/threat-model.md) | What neuron defends against and what your project must do itself |
| [Design](docs/design.md) and [plan](docs/plan.md) | How it is built and what is left |

It is one package with no dependencies. The plugs for a database are imported from a
path of their own, so a project loads only what it uses.

| Import | What it is |
| --- | --- |
| `@conscia-labs/neuron` | The library, with in-memory plugs and the contract suites |
| [`@conscia-labs/neuron/postgres`](docs/postgres.md) | Stores, text search and search by meaning on PostgreSQL |
| [`@conscia-labs/neuron/sqlite`](docs/sqlite.md) | Stores and text search on SQLite |
| [`@conscia-labs/neuron/eval`](docs/evaluation.md) | Evaluation sets for the ready-made prompts and for recall, run on your own model |

## Install

```bash
npm install @conscia-labs/neuron
```

It needs Node 22 or later and works from ES modules and from CommonJS. The database
plugs take the client your project already has, a `pg` pool or a SQLite database, so
installing neuron installs nothing else.

## Use

```ts
import { learn, memoryStore, person, read, section } from "@conscia-labs/neuron";

const shape = person({ product: "Acme" });
const deps = {
  store: memoryStore(), // or your own NeuronStore on your database
  // Answer the text, and say when the model stopped at its output limit: a cut-off text is never stored.
  callModel: async ({ system, prompt, maxOutputTokens }) => {
    const { text, stoppedAtLimit } = await yourModel(system, prompt, maxOutputTokens);
    return { text, truncated: stoppedAtLimit };
  },
  onEvent: event => metrics.count(event.op, event.outcome), // optional; never holds a memory's text
};

// After a turn: learn from it.
await learn(deps, { scope: "user:42", shape, input: { turns, context: { name: "Ada", today: new Date() } } });

// Before a turn: add what is remembered to the prompt.
const remembered = section(await read(deps, { scope: "user:42" }), shape);
```

`person` is one ready-made way of keeping a memory: a written summary the model rewrites
whole. neuron's core does not depend on it. To keep a memory another way, write your own
`Shape`: what the model is asked, what a pass takes as input, how the answer becomes the
new text and how a thread is told about it.

## Separate memories

```ts
import { capture, keeper, listEntries, learn, memoryEntries, memoryTextSearch, personFromMemories, recall, tools } from "@conscia-labs/neuron";

const entries = memoryEntries(); // or your own EntryStore
const all = { ...deps, entries, text: memoryTextSearch(entries) }; // add embedder, vectors and reranker when you have them

// After a turn: let the model add, update and forget memories.
const context = { name: "Ada", today: new Date() };
const captured = await capture(all, { scope: "user:42", keeper: keeper({ product: "Acme" }), input: { turns, context } });

// When they changed: rebuild the summary from them.
if (captured.outcome === "changed")
  await learn(all, { scope: "user:42", shape: personFromMemories({ product: "Acme" }), input: { memories: await listEntries(all, { scope: "user:42" }), context } });

// When a scope has grown: merge what says the same thing. Nothing a memory said is lost.
await consolidate(all, { scope: "user:42", keeper: consolidator({ product: "Acme" }), input: { context } });

// Look something up, from your own code or as tools for your agent.
const found = await recall(all, { scope: "user:42", query: "which team does she lead?" });
const billing = await listEntries(all, { scope: "user:42", about: "Billing" }); // everything about one subject
const agentTools = tools(all, { scope: "user:42" }); // name, description, inputSchema, handler
```

A store of your own is four functions (`NeuronStore`). Run `storeContract` against it
with your test runner to check that it behaves as neuron expects.

## Develop

```bash
pnpm install
```

```bash
pnpm test
```

## Release

Set the version in `packages/neuron/package.json`, move the changelog's Unreleased
entries under it, and push a tag `vX.Y.Z` on `main`. The Publish workflow tests, packs
and stages it on npm. A maintainer then approves the staged version on npmjs.com, with
their two-factor code, and it goes live. The workflow uses npm's trusted publishing, so
the package names this repository and `publish.yml` as its publisher on npm and no token
is stored here.

## Licence

[MIT](LICENSE).
