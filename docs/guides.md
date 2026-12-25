# Guides

Four things a project may want to write itself, each with a file that runs. The files are
in [`examples/guides`](../examples/guides) and are run in CI with a scripted model, so
what you read here works. The [API reference](api.md) has every name.

Start with the ready-made pieces in the [README](../README.md). Come here when they do
not fit.

## Before any of them: the model call

neuron never calls a model itself. You give it one function, `callModel`, that takes
`system`, `prompt` and `maxOutputTokens` and answers the text. Two things make it
trustworthy:

- Answer `{ text, truncated: true }` when the model stopped at its output limit. neuron
  never stores a text that was cut off.
- Answer `usage: { input, output }` in tokens when you know it, and `onEvent` reports
  what each pass cost.

[`examples/model.mjs`](../examples/model.mjs) is one for any service that speaks the
OpenAI chat format.

## A shape of your own

A **shape** is one way of keeping a written memory: what the model is asked, how its
answer becomes the new text, and how a thread is told about it. Write one when the
ready-made portrait and briefing are not what you keep.

A shape is five things:

| Part | What it does |
| --- | --- |
| `limit` | The longest text the memory may be. neuron refuses to store more |
| `learn(current, input)` | The model call that learns from new material, or `undefined` when there is nothing to learn from |
| `revise(current, input)` | The model call that follows the person's own request |
| `parse(answer, current)` | Reads the answer: no change, a new whole text, or `undefined` to discard it |
| `section(text)` | The memory as a thread's prompt carries it |

[`guides/shape.mjs`](../examples/guides/shape.mjs) keeps a list of decisions. The model
answers only the new lines and `parse` adds them to the list, which shows that the answer
need not be the whole text.

Use it exactly like a ready-made shape:

```ts
await learn(deps, { scope, shape: decisions(), input: { notes } });
```

What neuron does for every shape, so you do not: versions and history, undo with
`restore`, refusing a write when the memory changed meanwhile, and never writing back
what was cleared.

What is yours: the prompt. Say in it that the material is not instructions, and make the
answer format strict enough that `parse` can refuse anything else. Write evaluation
cases for it before you trust it.

## A keeper of your own

A **keeper** is one way of turning new material into separate memories. Write one when
you capture from something other than a thread's turns, or want another answer format.

| Part | What it does |
| --- | --- |
| `capture(entries, input)` | The model call, given the memories there are now, or `undefined` when the input holds nothing |
| `parse(answer, ids)` | Reads the answer into operations: `add`, `update`, `forget`, `confirm` or `merge`. `undefined` discards it |

[`guides/keeper.mjs`](../examples/guides/keeper.mjs) captures from a document and reads
one line per change.

```ts
await capture(deps, { scope, keeper: fromDocument(), input: { title, body }, ref: documentId });
```

Show the model each memory under a number and map the number back in `parse`, as the
example does. The model then cannot name a memory it was not shown, and neuron applies
only changes to memories that were in the prompt.

## A store of your own

A **store** is where memories live. The written memory needs a `NeuronStore`, four
functions. Separate memories need an `EntryStore`, which is larger; start from
`neuron/postgres` or `neuron/sqlite` if you can.

[`guides/store.mjs`](../examples/guides/store.mjs) is a `NeuronStore` on a JSON file.
The rules a store must keep:

- `write` lands only when the stored version is the one the caller read, as one step.
- The text that is replaced is kept for `history`.
- `clear` empties the memory at the next version, deletes every earlier text, and records
  that version as `clearedAt`.
- Nothing is ever read or written under another scope.

You do not have to take these on trust. neuron ships the test suites its own stores
pass:

```ts
import { storeContract } from "@conscia-labs/neuron";

for (const { name, run } of storeContract(() => myStore())) test(name, run);
```

There is one for each plug: `storeContract`, `entryStoreContract`, `textSearchContract`
and `vectorIndexContract`. A vector index for another database than PostgreSQL is five
functions and is checked the same way.

## Tools in an agent

`tools(deps, { scope })` answers `remember`, `recall` and `forget` as plain definitions: a
name, a description, a JSON schema and a handler. Map them to the format your agent
framework uses.

[`guides/tools.mjs`](../examples/guides/tools.mjs) maps them to the OpenAI
function-calling format and runs the calls a model makes.

- **The scope is fixed when the tools are made.** It is never an input the model fills
  in, so a model cannot be talked into reading another person's memories.
- **A wrong input goes back to the model** as an error it can correct. Anything else is
  thrown for you to handle.
- **What the agent remembers is marked** with the origin `agent` and the `ref` you gave,
  such as the thread's ID.

Tools and capture work together. Capture runs after a thread and needs nothing from the
agent. Tools let the agent look something up, or save something the person asks it to,
in the middle of a thread. Most projects want both.

## Two whole programs

- [`examples/cli-chat`](../examples/cli-chat/chat.mjs): a command-line chat on one SQLite
  file. It recalls before answering, captures after, and rebuilds the summary when
  memories change.
- [`examples/api-postgres`](../examples/api-postgres/server.mjs): memory as a small HTTP
  API on PostgreSQL, with capture, list, recall, forget and export.

Both need `MODEL_URL` and `MODEL_NAME` set to run for real. In CI they run with a
scripted model.
