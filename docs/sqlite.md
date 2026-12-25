# neuron on SQLite

neuron's stores and text search on SQLite, for desktop apps and command-line tools. No
server is needed.

```ts
import { DatabaseSync } from "node:sqlite";
import { schema, sqliteEntries, sqliteStore, sqliteTextSearch } from "@conscia-labs/neuron/sqlite";

const db = new DatabaseSync("memory.db");
db.exec(schema); // creates only the tables that are not there yet

const deps = {
  store: sqliteStore(db),         // the written memory, with its history
  entries: sqliteEntries(db),     // separate memories
  text: sqliteTextSearch(db),     // recall by words, on FTS5
  callModel,
};
```

- **Database.** A `DatabaseSync` of `node:sqlite` (Node 22.13 or later) or a
  `better-sqlite3` database. This package has no dependency on either. SQLite must have
  FTS5, which both of those include.
- **Tables.** All start with `neuron_`. `schema` creates tables that are missing and
  does not change one that is there. Until 1.0 a database made with an earlier version
  must be made anew when the changelog marks a change to the tables.
- **More than one process.** Each change runs in a transaction that takes the write lock
  at once. Set a busy timeout on the database if several processes write to one file.
