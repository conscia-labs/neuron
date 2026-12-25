import type { Change, Entry, EntryStore, EntryVersion, Memory, Origin, NeuronStore, Reason, TextSearch, Version } from "@conscia-labs/neuron";

/** What these stores need of a database. `DatabaseSync` of `node:sqlite` fits as it is, and so does a `better-sqlite3` database. */
export interface Database {
  exec(sql: string): unknown;
  prepare(sql: string): { run(...values: any[]): unknown; get(...values: any[]): any; all(...values: any[]): any[] };
}

/** The tables these stores use. Run it when the app starts: `db.exec(schema)`. It creates only what is not there yet. */
export const schema = `
create table if not exists neuron_memories (scope text primary key, text text, reason text, version integer not null, cleared_at integer not null default 0, updated_at text not null);
create table if not exists neuron_memory_versions (scope text not null, version integer not null, text text not null, reason text not null, at text not null, primary key (scope, version));
create table if not exists neuron_scopes (scope text primary key, epoch integer not null default 0, revision integer not null default 0);
create table if not exists neuron_entries (row integer primary key, scope text not null, id text not null, text text not null, about text not null, about_lower text not null,
  origin text, confirmed integer not null default 0, confirmed_at text,
  version integer not null default 1, created_at text not null, updated_at text not null, changed integer not null, unique (scope, id));
create index if not exists neuron_entries_recent on neuron_entries (scope, changed desc);
create table if not exists neuron_entry_versions (scope text not null, id text not null, version integer not null, text text not null, about text not null, origin text, at text not null, primary key (scope, id, version));
create table if not exists neuron_captures (scope text not null, capture text not null, result text not null, at text not null, primary key (scope, capture));
create virtual table if not exists neuron_entries_fts using fts5(body, tokenize = 'unicode61');
`;

/** Runs `work` as one transaction. "immediate" takes the write lock at once, so another process waits instead of failing midway. */
function transaction<T>(db: Database, work: () => T): T {
  db.exec("begin immediate");
  try {
    const result = work();
    db.exec("commit");
    return result;
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}

const memory = (row: any): Memory => row ? { text: row.text, version: row.version, updatedAt: row.updated_at, clearedAt: row.cleared_at } : { text: null, version: 0, updatedAt: null, clearedAt: 0 };

/** The written memory of each scope. `keep` is how many earlier texts it holds per scope; `now` is its clock. */
export function sqliteStore(db: Database, { keep = 20, now = () => new Date() }: { keep?: number; now?: () => Date } = {}): NeuronStore {
  const read = (scope: string) => db.prepare("select * from neuron_memories where scope = ?").get(scope);
  return {
    async read(scope) { return memory(read(scope)); },
    async write(scope, { text, expected, reason }) {
      return transaction(db, (): Memory | "conflict" => {
        const before = read(scope);
        if ((before?.version ?? 0) !== expected) return "conflict";
        if (before && before.text !== null) {
          db.prepare("insert into neuron_memory_versions (scope, version, text, reason, at) values (?, ?, ?, ?, ?)").run(scope, before.version, before.text, before.reason, before.updated_at);
          db.prepare("delete from neuron_memory_versions where scope = ? and version <= ?").run(scope, before.version - keep);
        }
        db.prepare(`insert into neuron_memories (scope, text, reason, version, updated_at) values (?, ?, ?, 1, ?)
          on conflict (scope) do update set text = excluded.text, reason = excluded.reason, version = version + 1, updated_at = excluded.updated_at`).run(scope, text, reason, now().toISOString());
        return memory(read(scope));
      });
    },
    async history(scope, limit) {
      return db.prepare("select * from neuron_memory_versions where scope = ? order by version desc limit ?").all(scope, limit)
        .map((row): Version => ({ version: row.version, text: row.text, reason: row.reason as Reason, at: row.at }));
    },
    async clear(scope) {
      return transaction(db, () => {
        db.prepare(`insert into neuron_memories (scope, text, version, cleared_at, updated_at) values (?, null, 1, 1, ?)
          on conflict (scope) do update set text = null, reason = null, version = version + 1, cleared_at = version + 1, updated_at = excluded.updated_at`).run(scope, now().toISOString());
        db.prepare("delete from neuron_memory_versions where scope = ?").run(scope);
        return memory(read(scope));
      });
    },
  };
}

const entry = (row: any): Entry => ({ id: row.id, text: row.text, about: JSON.parse(row.about), origin: JSON.parse(row.origin ?? "null"), confirmed: row.confirmed, confirmedAt: row.confirmed_at, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at });
const stored = (origin: Origin | undefined) => origin ? JSON.stringify(origin) : null;
const lower = (about: string[]) => JSON.stringify(about.map(subject => subject.toLowerCase()));
/** What the search holds for an entry: its subjects and its text. */
const body = (text: string, about: string[]) => `${about.join(" ")} ${text}`;

/** Entries with their earlier texts, and the index `sqliteTextSearch` reads. `keep` is how many earlier texts it holds per entry. */
export function sqliteEntries(db: Database, { keep = 20, now = () => new Date() }: { keep?: number; now?: () => Date } = {}): EntryStore {
  const find = (scope: string, id: string) => db.prepare("select * from neuron_entries where scope = ? and id = ?").get(scope, id);
  const state = (scope: string) => db.prepare("select epoch, revision from neuron_scopes where scope = ?").get(scope) ?? { epoch: 0, revision: 0 };
  /** Moves the scope's revision on and answers it. An entry's place in `list` is the revision that last changed it. */
  const moved = (scope: string): number => {
    db.prepare("insert into neuron_scopes (scope, revision) values (?, 1) on conflict (scope) do update set revision = revision + 1").run(scope);
    return state(scope).revision;
  };
  const add = (scope: string, { text, about, origin }: { text: string; about: string[]; origin?: Origin }) => {
    const id = crypto.randomUUID(), time = now().toISOString();
    db.prepare("insert into neuron_entries (scope, id, text, about, about_lower, origin, created_at, updated_at, changed) values (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(scope, id, text, JSON.stringify(about), lower(about), stored(origin), time, time, moved(scope));
    const row = find(scope, id);
    db.prepare("insert into neuron_entries_fts (rowid, body) values (?, ?)").run(row.row, body(text, about));
    return row;
  };
  /** Changes the entry if it is there, and at `expected` when that is given. Keeps what it replaces. */
  const change = (scope: string, id: string, { text, about, origin, expected }: { text: string; about: string[]; origin?: Origin; expected?: number }) => {
    const before = find(scope, id);
    if (!before || (expected !== undefined && before.version !== expected)) return undefined;
    db.prepare("insert into neuron_entry_versions (scope, id, version, text, about, origin, at) values (?, ?, ?, ?, ?, ?, ?)").run(scope, id, before.version, before.text, before.about, before.origin, before.updated_at);
    db.prepare("delete from neuron_entry_versions where scope = ? and id = ? and version <= ?").run(scope, id, before.version - keep);
    db.prepare("update neuron_entries set text = ?, about = ?, about_lower = ?, origin = ?, version = version + 1, updated_at = ?, changed = ? where row = ?").run(text, JSON.stringify(about), lower(about), stored(origin), now().toISOString(), moved(scope), before.row);
    db.prepare("update neuron_entries_fts set body = ? where rowid = ?").run(body(text, about), before.row);
    return find(scope, id);
  };
  /** Counts one more confirmation. The text, its version and the entry's place in `list` stay. */
  const confirm = (scope: string, id: string): boolean => {
    if (!db.prepare("update neuron_entries set confirmed = confirmed + 1, confirmed_at = ? where scope = ? and id = ? returning row").get(now().toISOString(), scope, id)) return false;
    moved(scope);
    return true;
  };
  const remove = (scope: string, id: string): boolean => {
    const before = find(scope, id);
    if (!before) return false;
    db.prepare("delete from neuron_entries_fts where rowid = ?").run(before.row);
    db.prepare("delete from neuron_entry_versions where scope = ? and id = ?").run(scope, id);
    db.prepare("delete from neuron_entries where row = ?").run(before.row);
    moved(scope);
    return true;
  };

  return {
    async add(scope, given) { return transaction(db, () => entry(add(scope, given))); },
    async get(scope, id) { const row = find(scope, id); return row ? entry(row) : null; },
    async update(scope, id, given) { return transaction(db, (): Entry | "conflict" => { const row = change(scope, id, given); return row ? entry(row) : "conflict"; }); },
    async remove(scope, id) { transaction(db, () => remove(scope, id)); },
    async list(scope, { limit, offset = 0, about }) {
      const subject = about?.trim().toLowerCase() ?? null;
      return db.prepare(`select * from neuron_entries where scope = ? and (? is null or exists (select 1 from json_each(about_lower) where value = ?))
        order by changed desc limit ? offset ?`).all(scope, subject, subject, limit, offset).map(entry);
    },
    async scan(scope, { after, limit }) {
      return db.prepare("select * from neuron_entries where scope = ? and (? is null or id > ?) order by id limit ?").all(scope, after ?? null, after ?? null, limit).map(entry);
    },
    async history(scope, id, limit) {
      return db.prepare("select * from neuron_entry_versions where scope = ? and id = ? order by version desc limit ?").all(scope, id, limit)
        .map((row): EntryVersion => ({ version: row.version, text: row.text, about: JSON.parse(row.about), origin: JSON.parse(row.origin ?? "null"), at: row.at }));
    },
    async clear(scope) {
      transaction(db, () => {
        db.prepare("delete from neuron_entries_fts where rowid in (select row from neuron_entries where scope = ?)").run(scope);
        for (const table of ["neuron_entries", "neuron_entry_versions", "neuron_captures"]) db.prepare(`delete from ${table} where scope = ?`).run(scope);
        db.prepare("insert into neuron_scopes (scope, epoch, revision) values (?, 1, 1) on conflict (scope) do update set epoch = epoch + 1, revision = revision + 1").run(scope);
      });
    },
    async state(scope) { const { epoch, revision } = state(scope); return { epoch, revision }; },
    async apply(scope, { capture, epoch, revision, changes }) {
      return transaction(db, (): (string | null)[] | "stale" | "conflict" => {
        const before = db.prepare("select result from neuron_captures where scope = ? and capture = ?").get(scope, capture);
        if (before) return JSON.parse(before.result);
        const current = state(scope);
        if (current.epoch !== epoch) return "stale";
        if (current.revision !== revision) return "conflict";
        const done = (changes as Change[]).map(item => {
          if (item.op === "add") return add(scope, item).id as string;
          return (item.op === "update" ? change(scope, item.id, item) : item.op === "confirm" ? confirm(scope, item.id) : remove(scope, item.id)) ? item.id : null;
        });
        db.prepare("insert into neuron_captures (scope, capture, result, at) values (?, ?, ?, ?)").run(scope, capture, JSON.stringify(done), now().toISOString());
        return done;
      });
    },
  };
}

/** Search by words over the entries, with SQLite's FTS5. An entry is found when it holds any word of the query, best match first. */
export function sqliteTextSearch(db: Database): TextSearch {
  return {
    async search(scope, query, limit) {
      const words = query.match(/[\p{L}\p{N}]+/gu);
      if (!words) return [];
      // shortcut: the match runs over every scope and is narrowed to this one after. Give each scope its own index if one database holds very many.
      return db.prepare(`select e.id as id, -bm25(neuron_entries_fts) as score from neuron_entries_fts join neuron_entries e on e.row = neuron_entries_fts.rowid
        where neuron_entries_fts match ? and e.scope = ? order by score desc limit ?`).all(words.map(word => `"${word}"`).join(" OR "), scope, limit)
        .map(row => ({ id: row.id as string, score: row.score as number }));
    },
  };
}
