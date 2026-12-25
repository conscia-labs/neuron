import { check, checkPlug, checkScope, observed, storable, type Observed } from "./text";

/**
 * One separate memory under a scope. `about` names what it concerns: a project, a system, a team, a person. `version` starts
 * at 1 and goes up with every change.
 */
export type Entry = { id: string; text: string; about: string[]; version: number; createdAt: string; updatedAt: string };

/** What an entry held before. */
export type EntryVersion = { version: number; text: string; about: string[]; at: string };

/** What a search plug answers: an entry's ID and how well it matched, higher is better. */
export type Hit = { id: string; score: number };

/** One change a capture makes, as the store applies it. */
export type Change = { op: "add"; text: string; about: string[] } | { op: "update"; id: string; text: string; about: string[] } | { op: "remove"; id: string };

/** Where the project keeps its entries. The only plug the entries layer needs. */
export interface EntryStore {
  add(scope: string, entry: { text: string; about: string[] }): Promise<Entry>;
  get(scope: string, id: string): Promise<Entry | null>;
  /** Writes only when the entry is at `expected`, as one step, and keeps what it replaces. "conflict" also for an entry that is gone. */
  update(scope: string, id: string, change: { text: string; about: string[]; expected: number }): Promise<Entry | "conflict">;
  /** Deletes the entry and its earlier texts. */
  remove(scope: string, id: string): Promise<void>;
  /** The scope's entries, the most recently changed first. With `about`, only those that name that subject, whatever its case. */
  list(scope: string, options: { limit: number; about?: string }): Promise<Entry[]>;
  /** An entry's earlier texts, newest first. */
  history(scope: string, id: string, limit: number): Promise<EntryVersion[]>;
  /** Deletes every entry of the scope and moves its epoch on. */
  clear(scope: string): Promise<void>;
  /** `epoch` counts the scope's clears. `revision` moves with every change to the scope's entries, a clear included. */
  state(scope: string): Promise<{ epoch: number; revision: number }>;
  /**
   * A capture's changes, written as one step: all of them or none. "stale" when the scope was cleared since `epoch`,
   * "conflict" when anything in it changed since `revision`. Otherwise one answer per change, in order: the entry's ID, or
   * null for an entry that is not there. A `capture` ID the store has applied since the scope's last clear writes nothing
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
  /** Only vectors made by `model`. */
  search(scope: string, vector: number[], model: string, limit: number): Promise<Hit[]>;
}

/** Scores texts against a query, one score per text, higher is better. */
export interface Reranker { rerank(query: string, texts: string[]): Promise<number[]> }

/** Only `entries` is needed. An embedder and a vector index go together. */
export type EntryDeps = { entries: EntryStore; text?: TextSearch; embedder?: Embedder; vectors?: VectorIndex; reranker?: Reranker } & Observed;

/** The entries layer's limits, in characters unless said otherwise. */
export const ENTRY_LIMITS = { text: 2_000, subjects: 8, subject: 100, query: 1_000, recall: 8, recallMax: 50, list: 1_000, history: 100 } as const;

const checkText = (text: string) => check(storable(text, ENTRY_LIMITS.text), `an entry is 1 to ${ENTRY_LIMITS.text} characters`);
export const checkId = (id: string) => check(storable(id, 200), "an entry ID is 1 to 200 characters");
const checkSubject = (subject: string) => check(storable(subject, ENTRY_LIMITS.subject), `a subject is 1 to ${ENTRY_LIMITS.subject} characters`);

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

/** Stores one memory. Its vector is made before anything is stored, so a failing embedder leaves nothing half done. */
export async function remember(deps: EntryDeps, { scope, text, about = [] }: { scope: string; text: string; about?: string[] }): Promise<Entry> {
  checkScope(scope); checkText(text);
  const subjects = checkAbout(about);
  const by = meaning(deps);
  return observed(deps, "remember", scope, async () => {
    const vector = by && (await embed(by.embedder, [embedded(text, subjects)], "entry"))[0]!;
    const entry = await deps.entries.add(scope, { text, about: subjects });
    if (by && vector) await by.vectors.upsert(scope, entry.id, vector, by.embedder.model);
    return entry;
  });
}

/** Changes an entry at the version the caller read. Without `about` it stays about what it was. */
export async function update(deps: EntryDeps, { scope, id, text, about, expected }: { scope: string; id: string; text: string; about?: string[]; expected: number }): Promise<Entry | "conflict"> {
  checkScope(scope); checkId(id); checkText(text);
  const given = about && checkAbout(about);
  const by = meaning(deps);
  return observed(deps, "update", scope, async () => {
    const subjects = given ?? (await deps.entries.get(scope, id))?.about;
    if (!subjects) return "conflict";
    const vector = by && (await embed(by.embedder, [embedded(text, subjects)], "entry"))[0]!;
    const entry = await deps.entries.update(scope, id, { text, about: subjects, expected });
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

/** The scope's memories, the most recently changed first. With `about`, everything that names that subject. */
export async function listEntries(deps: EntryDeps, { scope, about, limit = 100 }: { scope: string; about?: string; limit?: number }): Promise<Entry[]> {
  checkScope(scope);
  if (about !== undefined) checkSubject(about);
  check(Number.isInteger(limit) && limit >= 1 && limit <= ENTRY_LIMITS.list, `a list limit is 1 to ${ENTRY_LIMITS.list}`);
  return deps.entries.list(scope, about === undefined ? { limit } : { limit, about });
}

/** The subjects the scope's memories are about, the most used first, each in the spelling used most recently. */
export async function subjects(deps: EntryDeps, { scope }: { scope: string }): Promise<{ subject: string; count: number }[]> {
  checkScope(scope);
  // shortcut: counted over one list of at most 1,000 entries. Give the store a count of its own when a scope outgrows that.
  const counted = new Map<string, { subject: string; count: number }>();
  for (const entry of await deps.entries.list(scope, { limit: ENTRY_LIMITS.list })) {
    for (const subject of entry.about) {
      const held = counted.get(subject.toLowerCase()) ?? { subject, count: 0 };
      counted.set(subject.toLowerCase(), { ...held, count: held.count + 1 });
    }
  }
  return [...counted.values()].sort((a, b) => b.count - a.count || a.subject.localeCompare(b.subject));
}

/** An entry's earlier texts, newest first. */
export async function entryHistory(deps: EntryDeps, { scope, id, limit = 20 }: { scope: string; id: string; limit?: number }): Promise<EntryVersion[]> {
  checkScope(scope); checkId(id);
  check(Number.isInteger(limit) && limit >= 1 && limit <= ENTRY_LIMITS.history, `a history limit is 1 to ${ENTRY_LIMITS.history}`);
  return deps.entries.history(scope, id, limit);
}

/**
 * Finds the memories that fit a query, with whatever is plugged in: words, meaning, both merged by rank, and a reranker on top.
 * With no search plugged in it answers the most recently changed. `about` keeps only memories that name that subject. Every hit is read back through the entry store under the
 * scope, so a search plug cannot hand over another scope's memory or one that was forgotten.
 */
export async function recall(deps: EntryDeps, { scope, query, about, limit = ENTRY_LIMITS.recall }: { scope: string; query: string; about?: string; limit?: number }): Promise<Entry[]> {
  checkScope(scope);
  if (about !== undefined) checkSubject(about);
  const subject = about?.trim().toLowerCase();
  check(storable(query, ENTRY_LIMITS.query), `a query is 1 to ${ENTRY_LIMITS.query} characters`);
  check(Number.isInteger(limit) && limit >= 1 && limit <= ENTRY_LIMITS.recallMax, `a recall limit is 1 to ${ENTRY_LIMITS.recallMax}`);
  const by = meaning(deps);
  return observed(deps, "recall", scope, () => search(deps, by, { scope, query, about, subject, limit }), found => ({ found: found.length }));
}

async function search(deps: EntryDeps, by: ReturnType<typeof meaning>, { scope, query, about, subject, limit }: { scope: string; query: string; about: string | undefined; subject: string | undefined; limit: number }): Promise<Entry[]> {
  if (!deps.text && !by) return deps.entries.list(scope, about === undefined ? { limit } : { limit, about });
  // More than asked for, so merging and reranking have something to choose from.
  const pool = Math.min(limit * 4, 100);
  const lists: Hit[][] = [];
  if (deps.text) lists.push(await deps.text.search(scope, query, pool));
  if (by) lists.push(await by.vectors.search(scope, (await embed(by.embedder, [query], "query"))[0]!, by.embedder.model, pool));
  // Reciprocal rank fusion: the two searches score on different scales, so only the order of each counts.
  const merged = new Map<string, number>();
  for (const list of lists) [...list].sort((a, b) => b.score - a.score).slice(0, pool).forEach((hit, rank) => merged.set(hit.id, (merged.get(hit.id) ?? 0) + 1 / (60 + rank)));
  const ids = [...merged].sort((a, b) => b[1] - a[1]).slice(0, pool).map(([id]) => id);
  // shortcut: a subject is filtered after the search, so a narrow subject can answer fewer than `limit`. Push it into the search plugs if that shows.
  let found = (await Promise.all(ids.map(id => deps.entries.get(scope, id)))).filter(entry => entry !== null)
    .filter(entry => subject === undefined || entry.about.some(name => name.toLowerCase() === subject));
  if (deps.reranker && found.length > 1) {
    const scores = await deps.reranker.rerank(query, found.map(entry => entry.text));
    checkPlug(scores.length === found.length, "the reranker answers one score per text");
    found = found.map((entry, at) => ({ entry, score: scores[at]! })).sort((a, b) => b.score - a.score).map(({ entry }) => entry);
  }
  return found.slice(0, limit);
}

/** Makes every entry's vector again, after the embedding model changed or an embedder was added. Answers how many it made. */
export async function reindex(deps: EntryDeps, { scope }: { scope: string }): Promise<number> {
  checkScope(scope);
  const by = meaning(deps);
  check(by !== undefined, "reindex needs an embedder and a vector index");
  // shortcut: one list of at most 1,000 entries, embedded 50 at a time. Page through the store when a scope outgrows that.
  const entries = await deps.entries.list(scope, { limit: ENTRY_LIMITS.list });
  for (let at = 0; at < entries.length; at += 50) {
    const batch = entries.slice(at, at + 50);
    const vectors = await embed(by.embedder, batch.map(entry => embedded(entry.text, entry.about)), "entry");
    await Promise.all(batch.map((entry, n) => by.vectors.upsert(scope, entry.id, vectors[n]!, by.embedder.model)));
  }
  return entries.length;
}
