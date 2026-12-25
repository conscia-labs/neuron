# neuron

A memory package for TypeScript projects. It helps developers build a memory subsystem
into their app: a written memory that is learned from what a person said, with history and
undo, and separate entries found again by recall, with or without embeddings.

A project plugs in its own storage and its own model call, or uses the ready-made plugs.

Status: the summary layer and the entries layer are built, with stores for PostgreSQL,
SQLite and in memory. The prompts have not been measured on a real model yet, and nothing
is published to a registry. Read the [design](docs/design.md) and the [plan](docs/plan.md).

| Package | What it is |
| --- | --- |
| [`neuron`](packages/neuron) | The library, with in-memory plugs and the contract suites |
| [`neuron-postgres`](packages/neuron-postgres) | Stores and text search on PostgreSQL |
| [`neuron-sqlite`](packages/neuron-sqlite) | Stores and text search on SQLite |
| [`neuron-eval`](packages/neuron-eval) | Evaluation sets for the ready-made prompts and for recall, run on your own model |

## Use

```ts
import { learn, memoryStore, person, read, section } from "neuron";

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
import { capture, keeper, listEntries, learn, memoryEntries, memoryTextSearch, personFromMemories, recall, tools } from "neuron";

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

## Licence

[MIT](LICENSE).
