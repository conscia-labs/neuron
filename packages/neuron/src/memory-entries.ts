import type { Change, Entry, EntryStore, EntryVersion, Hit, Origin, TextSearch, VectorIndex } from "./entries";

/** An entry store that lives in the process: for tests and for small apps. `keep` is how many earlier texts it holds per entry. */
export function memoryEntries({ keep = 20, now = () => new Date() }: { keep?: number; now?: () => Date } = {}): EntryStore {
  type Row = { entry: Entry; earlier: EntryVersion[]; changed: number };
  type Held = { rows: Map<string, Row>; epoch: number; revision: number; captures: Map<string, (string | null)[]> };
  const scopes = new Map<string, Held>();
  const at = (scope: string) => scopes.get(scope) ?? scopes.set(scope, { rows: new Map(), epoch: 0, revision: 0, captures: new Map() }).get(scope)!;
  let changes = 0;
  const copy = (entry: Entry): Entry => ({ ...entry, about: [...entry.about], origin: entry.origin && { ...entry.origin } });
  // Nothing below awaits, so each of these, and a whole `apply`, is one step.
  const add = (held: Held, { text, about, origin }: { text: string; about: string[]; origin?: Origin }): Entry => {
    const time = now().toISOString();
    const entry: Entry = { id: crypto.randomUUID(), text, about: [...about], origin: origin ? { ...origin } : null, confirmed: 0, confirmedAt: null, version: 1, createdAt: time, updatedAt: time };
    held.rows.set(entry.id, { entry, earlier: [], changed: ++changes });
    held.revision++;
    return entry;
  };
  const change = (held: Held, row: Row, { text, about, origin }: { text: string; about: string[]; origin?: Origin }): Entry => {
    const { entry } = row;
    row.earlier = [{ version: entry.version, text: entry.text, about: entry.about, origin: entry.origin, at: entry.updatedAt }, ...row.earlier].slice(0, keep);
    row.entry = { ...entry, text, about: [...about], origin: origin ? { ...origin } : null, version: entry.version + 1, updatedAt: now().toISOString() };
    row.changed = ++changes;
    held.revision++;
    return row.entry;
  };
  const remove = (held: Held, id: string) => { if (held.rows.delete(id)) held.revision++; };
  return {
    async add(scope, entry) { return copy(add(at(scope), entry)); },
    async get(scope, id) {
      const row = at(scope).rows.get(id);
      return row ? copy(row.entry) : null;
    },
    async update(scope, id, { expected, ...given }) {
      const held = at(scope), row = held.rows.get(id);
      if (!row || row.entry.version !== expected) return "conflict";
      return copy(change(held, row, given));
    },
    async remove(scope, id) { remove(at(scope), id); },
    async list(scope, { limit, offset = 0, about }) {
      const subject = about?.trim().toLowerCase();
      return [...at(scope).rows.values()].filter(row => subject === undefined || row.entry.about.some(name => name.toLowerCase() === subject))
        .sort((a, b) => b.changed - a.changed).slice(offset, offset + limit).map(row => copy(row.entry));
    },
    async scan(scope, { after, limit }) {
      return [...at(scope).rows.keys()].filter(id => after === undefined || id > after).sort().slice(0, limit).map(id => copy(at(scope).rows.get(id)!.entry));
    },
    async history(scope, id, limit) { return (at(scope).rows.get(id)?.earlier ?? []).slice(0, limit).map(version => ({ ...version, about: [...version.about], origin: version.origin && { ...version.origin } })); },
    async clear(scope) { scopes.set(scope, { rows: new Map(), epoch: at(scope).epoch + 1, revision: at(scope).revision + 1, captures: new Map() }); },
    async state(scope) { return { epoch: at(scope).epoch, revision: at(scope).revision }; },
    async apply(scope, { capture, epoch, revision, changes: batch }) {
      const held = at(scope), before = held.captures.get(capture);
      if (before) return [...before];
      if (held.epoch !== epoch) return "stale";
      if (held.revision !== revision) return "conflict";
      const done = batch.map((item: Change) => {
        if (item.op === "add") return add(held, item).id;
        const row = held.rows.get(item.id);
        if (!row) return null;
        if (item.op === "update") change(held, row, item);
        else if (item.op === "confirm") { row.entry = { ...row.entry, confirmed: row.entry.confirmed + 1, confirmedAt: now().toISOString() }; held.revision++; }
        else remove(held, item.id);
        return item.id;
      });
      // shortcut: every capture since the last clear is remembered. A database store can drop them after a day.
      held.captures.set(capture, done);
      return [...done];
    },
  };
}

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/**
 * Word search over an entry store, in the process: an entry scores by the query's words that its text and subjects hold,
 * and a word counts for more the fewer entries of the scope hold it, so "espresso" outweighs "the".
 */
export function memoryTextSearch(entries: EntryStore): TextSearch {
  return {
    async search(scope, query, limit) {
      const all = (await entries.list(scope, { limit: 1_000 })).map(entry => ({ id: entry.id, held: words(`${entry.about.join(" ")} ${entry.text}`) }));
      const weights = [...words(query)].map(word => { const holding = all.filter(entry => entry.held.has(word)).length; return { word, weight: holding ? Math.log(1 + all.length / holding) : 0 }; });
      const hits: Hit[] = all.map(({ id, held }) => ({ id, score: weights.reduce((sum, { word, weight }) => sum + (held.has(word) ? weight : 0), 0) }));
      return hits.filter(hit => hit.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
    },
  };
}

/** A vector index that lives in the process and compares every vector: fine for a few thousand entries. */
export function memoryVectors(): VectorIndex {
  const scopes = new Map<string, Map<string, { vector: number[]; model: string }>>();
  const at = (scope: string) => scopes.get(scope) ?? scopes.set(scope, new Map()).get(scope)!;
  const cosine = (a: number[], b: number[]) => {
    let dot = 0, left = 0, right = 0;
    for (let n = 0; n < Math.min(a.length, b.length); n++) { dot += a[n]! * b[n]!; left += a[n]! ** 2; right += b[n]! ** 2; }
    return left && right ? dot / Math.sqrt(left * right) : 0;
  };
  return {
    async upsert(scope, id, vector, model) { at(scope).set(id, { vector: [...vector], model }); },
    async remove(scope, id) { at(scope).delete(id); },
    async clear(scope) { scopes.delete(scope); },
    async ids(scope, { after, limit }) {
      return [...at(scope)].filter(([id]) => after === undefined || id > after).sort(([a], [b]) => a < b ? -1 : 1).slice(0, limit).map(([id, { model }]) => ({ id, model }));
    },
    async search(scope, vector, model, limit) {
      return [...at(scope)].filter(([, held]) => held.model === model && held.vector.length === vector.length)
        .map(([id, held]) => ({ id, score: cosine(vector, held.vector) })).sort((a, b) => b.score - a.score).slice(0, limit);
    },
  };
}
