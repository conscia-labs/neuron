# neuron on PostgreSQL

neuron's stores, text search and search by meaning on PostgreSQL 13 or later.

```ts
import { Pool } from "pg";
import { postgresEntries, postgresStore, postgresTextSearch, postgresVectors } from "@conscia-labs/neuron/postgres";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const deps = {
  store: postgresStore(pool),         // the written memory, with its history
  entries: postgresEntries(pool),     // separate memories
  text: postgresTextSearch(pool),     // recall by words
  vectors: postgresVectors(pool),     // recall by meaning, with an embedder; optional
  callModel,
};
```

- **Tables.** Run the files in [`migrations`](migrations) in the order of their numbers,
  each once, with the migration tool your project already has. All tables start with `neuron_`. To keep them
  in a schema of their own, set `search_path` on the pool.
- **Search by meaning.** `postgresVectors` needs the pgvector extension and
  `migrations/003_vectors.sql`; leave that file out when you do not use it. It compares
  every vector of one scope, which is exact, and fast for the thousands of memories a
  scope holds. The column has no fixed size, so there is no approximate index: add one
  of your own, on a fixed size, if single scopes grow to hundreds of thousands.
- **Client.** Any object with `query` and `connect`, as a `pg` pool has. This package has
  no dependency on `pg`.
- **Language.** Entries are indexed with the `simple` text search configuration, which
  matches whole words in any language. Pass `{ language: "english" }` (or another
  configuration) to both `postgresEntries` and `postgresTextSearch` to also match a word's
  other forms. Entries stored under one language are not reindexed when you change it.
- **Concurrency.** Every change to a scope's entries locks that scope's row, so changes to
  one scope happen one at a time and scopes do not wait for each other.
- **Housekeeping.** `neuron_captures` remembers what each capture answered. Rows older
  than a day can be deleted.

## Tests

```bash
NEURON_TEST_POSTGRES=postgres://user:password@localhost:5432/postgres pnpm test
```

The tests create a schema of their own and drop it when done. Without the variable they
are skipped, except in CI, where that is an error.
