# Examples

Runnable programs and the code of the [guides](../docs/guides.md). `pnpm test` runs all of
them with a scripted model.

| File | What it shows |
| --- | --- |
| [`cli-chat/chat.mjs`](cli-chat/chat.mjs) | A command-line chat that remembers, on one SQLite file |
| [`api-postgres/server.mjs`](api-postgres/server.mjs) | Memory as a small HTTP API on PostgreSQL |
| [`guides/shape.mjs`](guides/shape.mjs) | A shape of your own |
| [`guides/keeper.mjs`](guides/keeper.mjs) | A keeper of your own |
| [`guides/store.mjs`](guides/store.mjs) | A store of your own, checked by the contract suite |
| [`guides/tools.mjs`](guides/tools.mjs) | neuron's tools in an agent |
| [`model.mjs`](model.mjs) | A model call for any service in the OpenAI chat format |

To run the two programs for real, set `MODEL_URL` (ending in `/chat/completions`),
`MODEL_NAME` and, when the service wants one, `MODEL_KEY`.

```bash
pnpm chat
```

The API also needs `DATABASE_URL`, and the migrations of `neuron-postgres` run in number
order.

```bash
pnpm api
```
