import type { Change, Entry, EntryStore, EntryVersion, Memory, Origin, NeuronStore, Reason, TextSearch, VectorIndex, Version } from "@conscia-labs/neuron";

/** What these stores need of a database client. A `Pool` of the `pg` package fits as it is. */
export interface Queryable { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> }
/** A client that can also hand out one connection, for the steps that must happen together. A `Pool` of the `pg` package fits as it is. */
export interface Pool extends Queryable { connect(): Promise<Queryable & { release(): void }> }

/** Runs `work` in one transaction on one connection. */
async function transaction<T>(pool: Pool, work: (db: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const iso = (time: Date | string) => new Date(time).toISOString();
const memory = (row: any): Memory => row ? { text: row.text, version: row.version, updatedAt: iso(row.updated_at), clearedAt: row.cleared_at } : { text: null, version: 0, updatedAt: null, clearedAt: 0 };

/** The written memory of each scope in `neuron_memories`. `keep` is how many earlier texts it holds per scope. */
export function postgresStore(pool: Pool, { keep = 20 }: { keep?: number } = {}): NeuronStore {
  return {
    async read(scope) {
      return memory((await pool.query("select * from neuron_memories where scope = $1", [scope])).rows[0]);
    },
    write(scope, { text, expected, reason }) {
      return transaction(pool, async (db): Promise<Memory | "conflict"> => {
        // The row lock makes of two writes at one version the second one wait, and then see the first.
        const [before] = (await db.query("select * from neuron_memories where scope = $1 for update", [scope])).rows;
        if ((before?.version ?? 0) !== expected) return "conflict";
        if (!before) {
          const [row] = (await db.query("insert into neuron_memories (scope, text, reason, version, updated_at) values ($1, $2, $3, 1, now()) on conflict do nothing returning *", [scope, text, reason])).rows;
          return row ? memory(row) : "conflict";
        }
        if (before.text !== null) {
          await db.query("insert into neuron_memory_versions (scope, version, text, reason, at) values ($1, $2, $3, $4, $5)", [scope, before.version, before.text, before.reason, before.updated_at]);
          await db.query("delete from neuron_memory_versions where scope = $1 and version <= $2", [scope, before.version - keep]);
        }
        return memory((await db.query("update neuron_memories set text = $2, reason = $3, version = version + 1, updated_at = now() where scope = $1 returning *", [scope, text, reason])).rows[0]);
      });
    },
    async history(scope, limit) {
      const { rows } = await pool.query("select * from neuron_memory_versions where scope = $1 order by version desc limit $2", [scope, limit]);
      return rows.map((row): Version => ({ version: row.version, text: row.text, reason: row.reason as Reason, at: iso(row.at) }));
    },
    clear(scope) {
      return transaction(pool, async db => {
        const [row] = (await db.query(`insert into neuron_memories (scope, text, version, cleared_at, updated_at) values ($1, null, 1, 1, now())
          on conflict (scope) do update set text = null, reason = null, version = neuron_memories.version + 1, cleared_at = neuron_memories.version + 1, updated_at = now() returning *`, [scope])).rows;
        await db.query("delete from neuron_memory_versions where scope = $1", [scope]);
        return memory(row);
      });
    },
  };
}

const entry = (row: any): Entry => ({ id: row.id, text: row.text, about: row.about, origin: row.origin ?? null, confirmed: row.confirmed, confirmedAt: row.confirmed_at ? iso(row.confirmed_at) : null, version: row.version, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) });
const stored = (origin: Origin | undefined) => origin ? JSON.stringify(origin) : null;
const lower = (about: string[]) => about.map(subject => subject.toLowerCase());

/**
 * Entries in `neuron_entries`, with their earlier texts. `keep` is how many of those it holds per entry. `language` is the
 * text search configuration entries are indexed with: "simple" matches whole words in any language, "english" and the
 * others also match a word's other forms. Give `postgresTextSearch` the same one.
 */
export function postgresEntries(pool: Pool, { keep = 20, language = "simple" }: { keep?: number; language?: string } = {}): EntryStore {
  /** Takes the scope's lock for the rest of the transaction and answers its state. Every change to a scope's entries starts here. */
  const lock = async (db: Queryable, scope: string) => {
    await db.query("insert into neuron_scopes (scope) values ($1) on conflict do nothing", [scope]);
    const [row] = (await db.query("select epoch, revision from neuron_scopes where scope = $1 for update", [scope])).rows;
    return { epoch: row.epoch as number, revision: Number(row.revision) };
  };
  const moved = (db: Queryable, scope: string) => db.query("update neuron_scopes set revision = revision + 1 where scope = $1", [scope]);
  const searchable = "to_tsvector($5::regconfig, array_to_string($3::text[], ' ') || ' ' || $2)";
  const add = async (db: Queryable, scope: string, { text, about, origin }: { text: string; about: string[]; origin?: Origin }) =>
    (await db.query(`insert into neuron_entries (scope, text, about, about_lower, search, origin) values ($1, $2, $3, $4, ${searchable}, $6::jsonb) returning *`, [scope, text, about, lower(about), language, stored(origin)])).rows[0];
  /** Changes the entry if it is there, and at `expected` when that is given. Keeps what it replaces. */
  const change = async (db: Queryable, scope: string, id: string, { text, about, origin, expected }: { text: string; about: string[]; origin?: Origin; expected?: number }) => {
    const [before] = (await db.query("select * from neuron_entries where scope = $1 and id = $2", [scope, id])).rows;
    if (!before || (expected !== undefined && before.version !== expected)) return undefined;
    await db.query("insert into neuron_entry_versions (scope, id, version, text, about, origin, at) values ($1, $2, $3, $4, $5, $6::jsonb, $7)", [scope, id, before.version, before.text, before.about, before.origin ? JSON.stringify(before.origin) : null, before.updated_at]);
    await db.query("delete from neuron_entry_versions where scope = $1 and id = $2 and version <= $3", [scope, id, before.version - keep]);
    return (await db.query(`update neuron_entries set text = $2, about = $3, about_lower = $4, search = ${searchable}, origin = $7::jsonb, version = version + 1, updated_at = now(), changed = nextval('neuron_entry_changes')
      where scope = $1 and id = $6 returning *`, [scope, text, about, lower(about), language, id, stored(origin)])).rows[0];
  };
  /** Counts one more confirmation. The text, its version and the entry's place in `list` stay. */
  const confirm = async (db: Queryable, scope: string, id: string) => (await db.query("update neuron_entries set confirmed = confirmed + 1, confirmed_at = now() where scope = $1 and id = $2 returning id", [scope, id])).rows.length > 0;
  const remove = async (db: Queryable, scope: string, id: string) => (await db.query("delete from neuron_entries where scope = $1 and id = $2 returning id", [scope, id])).rows.length > 0;

  return {
    add(scope, given) {
      return transaction(pool, async db => { await lock(db, scope); const row = await add(db, scope, given); await moved(db, scope); return entry(row); });
    },
    async get(scope, id) {
      const [row] = (await pool.query("select * from neuron_entries where scope = $1 and id = $2", [scope, id])).rows;
      return row ? entry(row) : null;
    },
    update(scope, id, given) {
      return transaction(pool, async (db): Promise<Entry | "conflict"> => {
        await lock(db, scope);
        const row = await change(db, scope, id, given);
        if (!row) return "conflict";
        await moved(db, scope);
        return entry(row);
      });
    },
    remove(scope, id) {
      return transaction(pool, async db => { await lock(db, scope); if (await remove(db, scope, id)) await moved(db, scope); });
    },
    async list(scope, { limit, offset = 0, about }) {
      const { rows } = await pool.query("select * from neuron_entries where scope = $1 and ($2::text is null or about_lower @> array[$2::text]) order by changed desc limit $3 offset $4", [scope, about?.trim().toLowerCase() ?? null, limit, offset]);
      return rows.map(entry);
    },
    async scan(scope, { after, limit }) {
      const { rows } = await pool.query(`select * from neuron_entries where scope = $1 and ($2::text is null or id > $2 collate "C") order by id collate "C" limit $3`, [scope, after ?? null, limit]);
      return rows.map(entry);
    },
    async history(scope, id, limit) {
      const { rows } = await pool.query("select * from neuron_entry_versions where scope = $1 and id = $2 order by version desc limit $3", [scope, id, limit]);
      return rows.map((row): EntryVersion => ({ version: row.version, text: row.text, about: row.about, origin: row.origin ?? null, at: iso(row.at) }));
    },
    clear(scope) {
      return transaction(pool, async db => {
        await lock(db, scope);
        await db.query("delete from neuron_entries where scope = $1", [scope]);
        await db.query("delete from neuron_captures where scope = $1", [scope]);
        await db.query("update neuron_scopes set epoch = epoch + 1, revision = revision + 1 where scope = $1", [scope]);
      });
    },
    async state(scope) {
      const [row] = (await pool.query("select epoch, revision from neuron_scopes where scope = $1", [scope])).rows;
      return row ? { epoch: row.epoch, revision: Number(row.revision) } : { epoch: 0, revision: 0 };
    },
    apply(scope, { capture, epoch, revision, changes }) {
      return transaction(pool, async (db): Promise<(string | null)[] | "stale" | "conflict"> => {
        const now = await lock(db, scope);
        // Looked up under the lock, so the same capture sent twice at once is applied by one and answered to both.
        const [before] = (await db.query("select result from neuron_captures where scope = $1 and capture = $2", [scope, capture])).rows;
        if (before) return before.result;
        if (now.epoch !== epoch) return "stale";
        if (now.revision !== revision) return "conflict";
        const done: (string | null)[] = [];
        for (const item of changes as Change[]) {
          if (item.op === "add") done.push((await add(db, scope, item)).id);
          else if (item.op === "update") done.push((await change(db, scope, item.id, item)) ? item.id : null);
          else if (item.op === "confirm") done.push((await confirm(db, scope, item.id)) ? item.id : null);
          else done.push((await remove(db, scope, item.id)) ? item.id : null);
        }
        await moved(db, scope);
        await db.query("insert into neuron_captures (scope, capture, result) values ($1, $2, $3)", [scope, capture, JSON.stringify(done)]);
        return done;
      });
    },
  };
}

/**
 * Search by words over `neuron_entries`, with PostgreSQL's full-text search. An entry is found when it holds any word of the
 * query, and scores by how well it matches. `language` must be the one the entries were stored with.
 */
export function postgresTextSearch(pool: Queryable, { language = "simple" }: { language?: string } = {}): TextSearch {
  return {
    async search(scope, query, limit) {
      // plainto_tsquery wants every word; a question should find what any of its words finds, so its "&" become "|".
      const { rows } = await pool.query(`with wanted as (select nullif(replace(plainto_tsquery($3::regconfig, $2)::text, '&', '|'), '') as words)
        select id, ts_rank(search, words::tsquery) as score from neuron_entries, wanted
        where scope = $1 and words is not null and search @@ words::tsquery order by score desc limit $4`, [scope, query, language, limit]);
      return rows.map(row => ({ id: row.id as string, score: Number(row.score) }));
    },
  };
}

/**
 * Search by meaning over `neuron_vectors`, with pgvector. It compares every vector of the scope that the model made, by
 * cosine distance: exact, and fast for the thousands of memories a scope holds. Needs `migrations/003_vectors.sql`.
 */
export function postgresVectors(pool: Pool): VectorIndex {
  const written = (vector: number[]) => `[${vector.join(",")}]`;
  return {
    async upsert(scope, id, vector, model) {
      await pool.query("insert into neuron_vectors (scope, id, model, embedding) values ($1, $2, $3, $4::vector) on conflict (scope, id) do update set model = excluded.model, embedding = excluded.embedding", [scope, id, model, written(vector)]);
    },
    async remove(scope, id) { await pool.query("delete from neuron_vectors where scope = $1 and id = $2", [scope, id]); },
    async clear(scope) { await pool.query("delete from neuron_vectors where scope = $1", [scope]); },
    async ids(scope, { after, limit }) {
      const { rows } = await pool.query(`select id, model from neuron_vectors where scope = $1 and ($2::text is null or id > $2 collate "C") order by id collate "C" limit $3`, [scope, after ?? null, limit]);
      return rows.map(row => ({ id: row.id as string, model: row.model as string }));
    },
    async search(scope, vector, model, limit) {
      // Only vectors of the same size can be compared, and a model's vectors may have been made at another size before.
      const { rows } = await pool.query(`select id, 1 - (embedding <=> $2::vector) as score from neuron_vectors
        where scope = $1 and model = $3 and vector_dims(embedding) = $4 order by embedding <=> $2::vector limit $5`, [scope, written(vector), model, vector.length, limit]);
      // A vector of zeros has no direction: it matches nothing.
      return rows.map(row => ({ id: row.id as string, score: Number(row.score) || 0 }));
    },
  };
}
