import { check, checkPlug, checkScope, observed, storable, type Observed } from "./text";

/**
 * Where a memory's text came from: `by` says who wrote it (a capture, the person themself, or an agent's tool), and `ref` is
 * the project's own reference, such as a thread's ID. neuron stores both and hands them back; it never acts on them.
 */
export type Origin = { by: "capture" | "person" | "agent"; ref?: string };

/**
 * One separate memory under a scope. `about` names what it concerns: a project, a system, a team, a person. `version` starts
 * at 1 and goes up with every change to the text or the subjects. `origin` is where the current text came from, null when
 * the project did not say. `confirmed` counts the captures that met the same fact again, and `confirmedAt` is the last one.
 */
export type Entry = { id: string; text: string; about: string[]; origin: Origin | null; confirmed: number; confirmedAt: string | null; version: number; createdAt: string; updatedAt: string };

/** What an entry held before, and where that text came from. */
export type EntryVersion = { version: number; text: string; about: string[]; origin: Origin | null; at: string };

/** What a search plug answers: an entry's ID and how well it matched, higher is better. */
export type Hit = { id: string; score: number };

/** One change a capture makes, as the store applies it. */
export type Change = { op: "add"; text: string; about: string[]; origin?: Origin } | { op: "update"; id: string; text: string; about: string[]; origin?: Origin } | { op: "remove"; id: string } | { op: "confirm"; id: string };

/** Where the project keeps its entries. The only plug the entries layer needs. */
export interface EntryStore {
  /** A new entry, never confirmed. Without an `origin` it has none. */
  add(scope: string, entry: { text: string; about: string[]; origin?: Origin }): Promise<Entry>;
  get(scope: string, id: string): Promise<Entry | null>;
  /**
   * Writes only when the entry is at `expected`, as one step, and keeps what it replaces. The origin becomes the one given,
   * or none: it belongs to the text. "conflict" also for an entry that is gone.
   */
  update(scope: string, id: string, change: { text: string; about: string[]; origin?: Origin; expected: number }): Promise<Entry | "conflict">;
  /** Deletes the entry and its earlier texts. */
  remove(scope: string, id: string): Promise<void>;
  /** The scope's entries, the most recently changed first. With `about`, only those that name that subject, whatever its case. */
  list(scope: string, options: { limit: number; offset?: number; about?: string }): Promise<Entry[]>;
  /** One page of the scope's entries in the order of their IDs, after the ID given. For walking all of a scope, whatever changes meanwhile. */
  scan(scope: string, options: { after?: string; limit: number }): Promise<Entry[]>;
  /** An entry's earlier texts, newest first. */
  history(scope: string, id: string, limit: number): Promise<EntryVersion[]>;
  /** Deletes every entry of the scope and moves its epoch on. */
  clear(scope: string): Promise<void>;
  /** `epoch` counts the scope's clears. `revision` moves with every change to the scope's entries, a clear included. */
  state(scope: string): Promise<{ epoch: number; revision: number }>;
  /**
   * A capture's changes, written as one step: all of them or none. "stale" when the scope was cleared since `epoch`,
   * "conflict" when anything in it changed since `revision`. Otherwise one answer per change, in order: the entry's ID, or
   * null for an entry that is not there. A "confirm" adds one to the entry's `confirmed` and sets `confirmedAt`; its version,
   * its text's date and its place in `list` stay. A `capture` ID the store has applied since the scope's last clear writes nothing
   * and answers what it answered the first time, so a capture that is sent twice lands once.
   */
  apply(scope: string, batch: { capture: string; epoch: number; revision: number; changes: Change[] }): Promise<(string | null)[] | "stale" | "conflict">;
}

/** Search by words. It answers only entries of `scope`; neuron checks that anyway. */
export interface TextSearch { search(scope: string, query: string, limit: number): Promise<Hit[]> }

/** Turns texts into vectors. `model` names what made them, so vectors of another model are never compared. */
export interface Embedder {
  readonly model: string;
  embed(texts: string[], kind: "entry" | "query"): Promise<number[][]>;
}

/** Search by meaning, over vectors an embedder made. */
export interface VectorIndex {
  upsert(scope: string, id: string, vector: number[], model: string): Promise<void>;
  remove(scope: string, id: string): Promise<void>;
  clear(scope: string): Promise<void>;
  /** One page of the scope's vectors in the order of their IDs, after the ID given, each with the model that made it. */
  ids(scope: string, options: { after?: string; limit: number }): Promise<{ id: string; model: string }[]>;
  /** Only vectors made by `model`. */
  search(scope: string, vector: number[], model: string, limit: number): Promise<Hit[]>;
}

/** Scores texts against a query, one score per text, higher is better. */
export interface Reranker { rerank(query: string, texts: string[]): Promise<number[]> }

/**
 * The lowest score a hit may have, per kind of search, in that plug's own scale. Without one, a search answers its best hits
 * however poor: set them from your own recall cases when recall should answer nothing when nothing fits.
 */
export type Floors = { text?: number; vectors?: number; reranker?: number };

/** Only `entries` is needed. An embedder and a vector index go together. */
export type EntryDeps = { entries: EntryStore; text?: TextSearch; embedder?: Embedder; vectors?: VectorIndex; reranker?: Reranker; floors?: Floors } & Observed;

/** The entries layer's limits, in characters unless said otherwise. */
export const ENTRY_LIMITS = { text: 2_000, subjects: 8, subject: 100, ref: 200, query: 1_000, recall: 8, recallMax: 50, scopes: 10, list: 1_000, history: 100 } as const;

/** In a merge with meaning, a word match scoring under this share of the best word match is dropped. */
const WEAK_WORDS = 0.5;

/** An origin as it is stored, or undefined when it does not fit: `by` is one of the three, `ref` is 1 to 200 characters. */
export function fitOrigin(origin: unknown): Origin | undefined {
  if (typeof origin !== "object" || origin === null) return undefined;
  const { by, ref } = origin as Record<string, unknown>;
  if (by !== "capture" && by !== "person" && by !== "agent") return undefined;
  if (ref === undefined) return { by };
  return typeof ref === "string" && storable(ref, ENTRY_LIMITS.ref) ? { by, ref } : undefined;
}

function checkOrigin(origin: Origin | undefined): { origin?: Origin } {
  if (origin === undefined) return {};
  const fitted = fitOrigin(origin);
  check(fitted !== undefined, `an origin is by "capture", "person" or "agent", with a reference of 1 to ${ENTRY_LIMITS.ref} characters`);
  return { origin: fitted };
}

const checkText = (text: string) => check(storable(text, ENTRY_LIMITS.text), `an entry is 1 to ${ENTRY_LIMITS.text} characters`);
export const checkId = (id: string) => check(storable(id, 200), "an entry ID is 1 to 200 characters");
export const checkSubject = (subject: string) => check(storable(subject, ENTRY_LIMITS.subject), `a subject is 1 to ${ENTRY_LIMITS.subject} characters`);

/** Subjects as they are stored: trimmed, spaces collapsed, each once whatever its case, the first spelling kept. Undefined when they do not fit. */
export function fitAbout(about: readonly unknown[]): string[] | undefined {
  const kept = new Map<string, string>();
  for (const subject of about) {
    if (typeof subject !== "string") return undefined;
    const name = subject.trim().replace(/\s+/g, " ");
    if (!storable(name, ENTRY_LIMITS.subject)) return undefined;
    if (!kept.has(name.toLowerCase())) kept.set(name.toLowerCase(), name);
  }
  return kept.size <= ENTRY_LIMITS.subjects ? [...kept.values()] : undefined;
}

function checkAbout(about: readonly string[]): string[] {
  const fitted = fitAbout(about);
  check(fitted !== undefined, `a memory is about at most ${ENTRY_LIMITS.subjects} subjects of 1 to ${ENTRY_LIMITS.subject} characters`);
  return fitted;
}

/** What is embedded for an entry: its subjects with its text, so a search by meaning finds it by either. */
export const embedded = (text: string, about: string[]) => about.length ? `${about.join(", ")}: ${text}` : text;

/** The embedder and its index, or undefined when the project plugged in neither. */
export function meaning(deps: EntryDeps) {
  check(!deps.embedder === !deps.vectors, "an embedder and a vector index go together");
  return deps.embedder && deps.vectors ? { embedder: deps.embedder, vectors: deps.vectors } : undefined;
}

export async function embed(embedder: Embedder, texts: string[], kind: "entry" | "query"): Promise<number[][]> {
  const vectors = await embedder.embed(texts, kind);
  checkPlug(vectors.length === texts.length && vectors.every(vector => vector.length > 0), "the embedder answers one vector per text");
  return vectors;
}

const folded = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** An entry of the scope that already says `text`, whatever its case and spacing. Looked for with whatever search is plugged in. */
async function same(deps: EntryDeps, by: ReturnType<typeof meaning>, scope: string, text: string, vector: number[] | undefined): Promise<Entry | undefined> {
  if (!deps.text && !by) {
    // shortcut: with no search plugged in, the whole scope is read. Plug in a text search when scopes get large.
    for await (const batch of pages(options => deps.entries.scan(scope, options), 500)) for (const entry of batch) if (folded(entry.text) === folded(text)) return entry;
    return undefined;
  }
  const ids = new Set<string>();
  if (deps.text) for (const hit of await deps.text.search(scope, text.slice(0, ENTRY_LIMITS.query).toWellFormed(), 10)) ids.add(hit.id);
  if (by && vector) for (const hit of await by.vectors.search(scope, vector, by.embedder.model, 10)) ids.add(hit.id);
  for (const id of ids) { const entry = await deps.entries.get(scope, id); if (entry && folded(entry.text) === folded(text)) return entry; }
  return undefined;
}

/**
 * Stores one memory. Its vector is made before anything is stored, so a failing embedder leaves nothing half done. When the
 * scope already holds a memory with the same text, whatever its case and spacing, that one is answered and nothing is stored.
 */
export async function remember(deps: EntryDeps, { scope, text, about = [], origin }: { scope: string; text: string; about?: string[]; origin?: Origin }): Promise<Entry> {
  checkScope(scope); checkText(text);
  const subjects = checkAbout(about), from = checkOrigin(origin);
  const by = meaning(deps);
  return observed(deps, "remember", scope, async () => {
    const vector = by && (await embed(by.embedder, [embedded(text, subjects)], "entry"))[0]!;
    // shortcut: two calls with one text at the very same time can both store it. The next capture merges them.
    const held = await same(deps, by, scope, text, vector);
    if (held) return held;
    const entry = await deps.entries.add(scope, { text, about: subjects, ...from });
    if (by && vector) await by.vectors.upsert(scope, entry.id, vector, by.embedder.model);
    return entry;
  });
}

/** Changes an entry at the version the caller read. Without `about` it stays about what it was. The origin is the new text's: the one given, or none. */
export async function update(deps: EntryDeps, { scope, id, text, about, origin, expected }: { scope: string; id: string; text: string; about?: string[]; origin?: Origin; expected: number }): Promise<Entry | "conflict"> {
  checkScope(scope); checkId(id); checkText(text);
  const given = about && checkAbout(about), from = checkOrigin(origin);
  const by = meaning(deps);
  return observed(deps, "update", scope, async () => {
    const subjects = given ?? (await deps.entries.get(scope, id))?.about;
    if (!subjects) return "conflict";
    const vector = by && (await embed(by.embedder, [embedded(text, subjects)], "entry"))[0]!;
    const entry = await deps.entries.update(scope, id, { text, about: subjects, ...from, expected });
    if (entry !== "conflict" && by && vector) await by.vectors.upsert(scope, id, vector, by.embedder.model);
    return entry;
  }, entry => ({ outcome: entry === "conflict" ? "conflict" : "ok" }));
}

/** Deletes one memory. The store goes first: recall reads every hit back through it, so a vector left behind can never surface. */
export async function forget(deps: EntryDeps, { scope, id }: { scope: string; id: string }): Promise<void> {
  checkScope(scope); checkId(id);
  const by = meaning(deps);
  return observed(deps, "forget", scope, async () => {
    await deps.entries.remove(scope, id);
    await by?.vectors.remove(scope, id);
  });
}

/** Deletes every memory of the scope. A capture that is still running ends "stale". */
export async function forgetAll(deps: EntryDeps, { scope }: { scope: string }): Promise<void> {
  checkScope(scope);
  const by = meaning(deps);
  return observed(deps, "forgetAll", scope, async () => {
    await deps.entries.clear(scope);
    await by?.vectors.clear(scope);
  });
}

/** The scope's memories, the most recently changed first. With `about`, everything that names that subject. `offset` skips that many, for a page further down. */
export async function listEntries(deps: EntryDeps, { scope, about, limit = 100, offset = 0 }: { scope: string; about?: string; limit?: number; offset?: number }): Promise<Entry[]> {
  checkScope(scope);
  if (about !== undefined) checkSubject(about);
  check(Number.isInteger(limit) && limit >= 1 && limit <= ENTRY_LIMITS.list, `a list limit is 1 to ${ENTRY_LIMITS.list}`);
  check(Number.isSafeInteger(offset) && offset >= 0, "an offset is 0 or more");
  return deps.entries.list(scope, about === undefined ? { limit, offset } : { limit, offset, about });
}

/** Every page of a scan, one after the other. */
export async function* pages<T extends { id: string }>(page: (options: { after?: string; limit: number }) => Promise<T[]>, limit: number): AsyncGenerator<T[]> {
  for (let after: string | undefined; ;) {
    const batch = await page(after === undefined ? { limit } : { after, limit });
    checkPlug(batch.length <= limit && batch.every(item => after === undefined || item.id > after), "a scan answers at most `limit` items after the ID given");
    if (batch.length) yield batch;
    if (batch.length < limit) return;
    after = batch.at(-1)!.id;
  }
}

/** The subjects the scope's memories are about, the most used first, each in the spelling used most recently. */
export async function subjects(deps: EntryDeps, { scope }: { scope: string }): Promise<{ subject: string; count: number }[]> {
  checkScope(scope);
  // shortcut: counted by reading every entry of the scope. Give the store a count of its own when that gets slow.
  const counted = new Map<string, { subject: string; count: number; at: string }>();
  for await (const batch of pages(options => deps.entries.scan(scope, options), 500)) {
    for (const entry of batch) for (const subject of entry.about) {
      const held = counted.get(subject.toLowerCase());
      // Two spellings used in the same millisecond: the one that sorts first, so the answer does not depend on the order entries are read in.
      const keep = held && (held.at > entry.updatedAt || (held.at === entry.updatedAt && held.subject <= subject));
      counted.set(subject.toLowerCase(), { subject: keep ? held.subject : subject, count: (held?.count ?? 0) + 1, at: keep ? held.at : entry.updatedAt });
    }
  }
  return [...counted.values()].map(({ subject, count }) => ({ subject, count })).sort((a, b) => b.count - a.count || a.subject.localeCompare(b.subject));
}

/**
 * Gives a subject another name in every memory that has it, whatever its case. When `to` is a subject already in use, the
 * two become one, under the spelling of `to`. Each memory it touches is changed like any other: its version goes up and
 * what it held is kept in its history.
 */
export async function renameSubject(deps: EntryDeps, { scope, from, to }: { scope: string; from: string; to: string }): Promise<{ changed: number }> {
  checkScope(scope); checkSubject(from);
  const [name] = checkAbout([to]), old = folded(from);
  return observed(deps, "renameSubject", scope, async () => {
    let changed = 0;
    for await (const batch of pages(options => deps.entries.scan(scope, options), 500)) for (const found of batch) {
      // Once more from a fresh read when the memory changed meanwhile.
      for (let entry: Entry | null = found, attempt = 1; entry && attempt <= 2; attempt++) {
        if (!entry.about.some(subject => subject.toLowerCase() === old)) break;
        const about = [...new Set(entry.about.map(subject => subject.toLowerCase() === old || subject.toLowerCase() === name!.toLowerCase() ? name! : subject))];
        if (about.join("\0") === entry.about.join("\0")) break;
        if (await update(deps, { scope, id: entry.id, text: entry.text, about, ...(entry.origin ? { origin: entry.origin } : {}), expected: entry.version }) !== "conflict") { changed++; break; }
        entry = await deps.entries.get(scope, entry.id);
      }
    }
    return { changed };
  }, ({ changed }) => ({ changed }));
}

/** An entry's earlier texts, newest first. */
export async function entryHistory(deps: EntryDeps, { scope, id, limit = 20 }: { scope: string; id: string; limit?: number }): Promise<EntryVersion[]> {
  checkScope(scope); checkId(id);
  check(Number.isInteger(limit) && limit >= 1 && limit <= ENTRY_LIMITS.history, `a history limit is 1 to ${ENTRY_LIMITS.history}`);
  return deps.entries.history(scope, id, limit);
}

/** What a recall takes besides the scope: `about` keeps only memories that name that subject, `since` only those changed at or after that time. */
type Recall = { query: string; about?: string; since?: Date; limit?: number };

/**
 * Finds the memories that fit a query, with whatever is plugged in: words, meaning, both merged by rank, and a reranker on top.
 * With no search plugged in it answers the most recently changed. Every hit is read back through the entry store under the
 * scope, so a search plug cannot hand over another scope's memory or one that was forgotten. With `about`, a subject answers
 * everything it has, up to the limit: what the search did not reach comes after what it found.
 */
export async function recall(deps: EntryDeps, { scope, ...rest }: Recall & { scope: string }): Promise<Entry[]> {
  return (await recallAcross(deps, { scopes: [scope], ...rest })).map(({ entry }) => entry);
}

/**
 * Recall over several scopes at once, ranked together: a thread in a workspace gets the person's memories and the
 * workspace's in one answer. Each memory comes with the scope it is under, and is read back under that scope like any other.
 */
export async function recallAcross(deps: EntryDeps, { scopes, query, about, since, limit = ENTRY_LIMITS.recall }: Recall & { scopes: string[] }): Promise<{ scope: string; entry: Entry }[]> {
  check(Array.isArray(scopes) && scopes.length >= 1 && scopes.length <= ENTRY_LIMITS.scopes && new Set(scopes).size === scopes.length, `a recall is over 1 to ${ENTRY_LIMITS.scopes} different scopes`);
  scopes.forEach(checkScope);
  if (about !== undefined) checkSubject(about);
  check(since === undefined || (since instanceof Date && !Number.isNaN(since.getTime())), "`since` is a date");
  check(storable(query, ENTRY_LIMITS.query), `a query is 1 to ${ENTRY_LIMITS.query} characters`);
  check(Number.isInteger(limit) && limit >= 1 && limit <= ENTRY_LIMITS.recallMax, `a recall limit is 1 to ${ENTRY_LIMITS.recallMax}`);
  for (const floor of Object.values(deps.floors ?? {})) check(floor === undefined || Number.isFinite(floor), "a lowest score is a number");
  const by = meaning(deps);
  return observed(deps, "recall", scopes[0]!, () => search(deps, by, { scopes, query, about, subject: about?.trim().toLowerCase(), since: since?.toISOString(), limit }), found => ({ found: found.length, scopes: scopes.length }));
}

type Found = { scope: string; entry: Entry };

async function search(deps: EntryDeps, by: ReturnType<typeof meaning>, { scopes, query, about, subject, since, limit }: { scopes: string[]; query: string; about: string | undefined; subject: string | undefined; since: string | undefined; limit: number }): Promise<Found[]> {
  const fits = (entry: Entry) => (subject === undefined || entry.about.some(name => name.toLowerCase() === subject)) && (since === undefined || entry.updatedAt >= since);
  const newer = (a: Found, b: Found) => a.entry.updatedAt < b.entry.updatedAt ? 1 : a.entry.updatedAt > b.entry.updatedAt ? -1 : 0;
  /** The most recently changed memories of the scopes that pass the filters. */
  const listed = async (): Promise<Found[]> => (await Promise.all(scopes.map(async scope => (await deps.entries.list(scope, about === undefined ? { limit } : { limit, about })).map(entry => ({ scope, entry })))))
    .flat().filter(found => fits(found.entry)).sort(newer).slice(0, limit);
  if (!deps.text && !by) return listed();
  // More than asked for, so merging and reranking have something to choose from.
  const pool = Math.min(limit * 4, 100);
  type Tagged = Hit & { scope: string };
  const key = (hit: { scope: string; id: string }) => JSON.stringify([hit.scope, hit.id]);
  // One list per kind of search, over all the scopes: a kind scores every scope on one scale. A hit under the kind's lowest score is left out.
  const ranked = async (floor: number | undefined, hits: (scope: string) => Promise<Hit[]>): Promise<Tagged[]> =>
    (await Promise.all(scopes.map(async scope => (await hits(scope)).map(hit => ({ scope, id: hit.id, score: hit.score }))))).flat()
      .filter(hit => floor === undefined || hit.score >= floor).sort((a, b) => b.score - a.score).slice(0, pool);
  const lists: Tagged[][] = [];
  if (deps.text) lists.push(await ranked(deps.floors?.text, scope => deps.text!.search(scope, query, pool)));
  if (by) {
    const vector = (await embed(by.embedder, [query], "query"))[0]!;
    lists.push(await ranked(deps.floors?.vectors, scope => by.vectors.search(scope, vector, by.embedder.model, pool)));
  }
  // When words are merged with meaning, a word match far weaker than the best one is noise: a memory that only shares "the"
  // with the question. Alone, such a match is still better than no answer, so it is only dropped here.
  if (deps.text && by && lists[0]![0] && lists[0]![0].score > 0) lists[0] = lists[0]!.filter(hit => hit.score >= lists[0]![0]!.score * WEAK_WORDS);
  // Reciprocal rank fusion: the two searches score on different scales, so only the order of each counts. A memory that one
  // search did not list counts as coming right after that search's last, so being in both lists is not worth more than being first in one.
  const merged = new Map<string, Tagged>();
  for (const hit of lists.flat()) if (!merged.has(key(hit))) merged.set(key(hit), { ...hit, score: lists.reduce((sum, list) => { const rank = list.findIndex(other => key(other) === key(hit)); return sum + 1 / (60 + (rank < 0 ? list.length : rank)); }, 0) });
  const order = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, pool);
  let found = (await Promise.all(order.map(async ({ scope, id, score }) => { const entry = await deps.entries.get(scope, id); return entry && fits(entry) ? { scope, entry, score } : null; })))
    .filter(hit => hit !== null).sort((a, b) => b.score - a.score || newer(a, b));
  if (deps.reranker && found.length) {
    const scores = await deps.reranker.rerank(query, found.map(({ entry }) => entry.text));
    checkPlug(scores.length === found.length, "the reranker answers one score per text");
    const floor = deps.floors?.reranker;
    found = found.map((hit, at) => ({ ...hit, score: scores[at]! })).filter(hit => floor === undefined || hit.score >= floor).sort((a, b) => b.score - a.score || newer(a, b));
  }
  const answer: Found[] = found.map(({ scope, entry }) => ({ scope, entry }));
  // The filters run after the search, which may not have reached all of a narrow subject. What it missed comes after what it found.
  if (subject !== undefined && answer.length < limit) {
    const have = new Set(answer.map(({ scope, entry }) => key({ scope, id: entry.id })));
    for (const more of await listed()) if (!have.has(key({ scope: more.scope, id: more.entry.id }))) answer.push(more);
  }
  return answer.slice(0, limit);
}

/**
 * Compares the entries with the vector index. `missing` are entries that search by meaning cannot find: they have no vector
 * of the current model. `leftover` are vectors whose entry is gone. Both are empty when all is well; `reindex` repairs both.
 */
export async function audit(deps: EntryDeps, { scope }: { scope: string }): Promise<{ entries: number; missing: string[]; leftover: string[] }> {
  checkScope(scope);
  const by = meaning(deps);
  check(by !== undefined, "audit needs an embedder and a vector index");
  return observed(deps, "audit", scope, async () => {
    const entries = new Set<string>(), indexed = new Set<string>(), leftover: string[] = [];
    for await (const batch of pages(options => deps.entries.scan(scope, options), 500)) for (const { id } of batch) entries.add(id);
    for await (const batch of pages(options => by.vectors.ids(scope, options), 500)) for (const { id, model } of batch) {
      if (!entries.has(id)) leftover.push(id); else if (model === by.embedder.model) indexed.add(id);
    }
    return { entries: entries.size, missing: [...entries].filter(id => !indexed.has(id)), leftover };
  }, ({ entries, missing, leftover }) => ({ entries, missing: missing.length, leftover: leftover.length }));
}

/**
 * Makes the vectors a scope lacks: for entries that have none, or one made by another model. That covers a changed embedding
 * model, an embedder that was added, and what an audit found. It also removes vectors whose entry is gone. It reads the
 * scope a page at a time, and what it has made stays made: after a failure, call it again and it goes on where it stopped.
 * `all` makes every vector again, whatever is there. `onProgress` is told after each page. Answers how many vectors it made.
 */
export async function reindex(deps: EntryDeps, { scope, all = false, onProgress }: { scope: string; all?: boolean; onProgress?: (progress: { seen: number; made: number }) => void }): Promise<number> {
  checkScope(scope);
  const by = meaning(deps);
  check(by !== undefined, "reindex needs an embedder and a vector index");
  return observed(deps, "reindex", scope, async () => {
    // The vectors first: those without an entry go, and those of the current model need no making again.
    const current = new Set<string>();
    for await (const batch of pages(options => by.vectors.ids(scope, options), 500)) {
      for (const { id, model } of batch) {
        if (!(await deps.entries.get(scope, id))) await by.vectors.remove(scope, id);
        else if (model === by.embedder.model && !all) current.add(id);
      }
    }
    let seen = 0, made = 0;
    for await (const batch of pages(options => deps.entries.scan(scope, options), 50)) {
      const lacking = batch.filter(entry => !current.has(entry.id));
      if (lacking.length) {
        const vectors = await embed(by.embedder, lacking.map(entry => embedded(entry.text, entry.about)), "entry");
        // An entry forgotten since the page was read gets no vector back.
        await Promise.all(lacking.map(async (entry, n) => { if (await deps.entries.get(scope, entry.id)) await by.vectors.upsert(scope, entry.id, vectors[n]!, by.embedder.model); }));
      }
      seen += batch.length; made += lacking.length;
      try { onProgress?.({ seen, made }); } catch { /* a failing listener stops nothing */ }
    }
    return made;
  }, made => ({ made }));
}
