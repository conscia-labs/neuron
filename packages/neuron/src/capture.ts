import { ENTRY_LIMITS, checkId, checkSubject, embed, embedded, fitAbout, fitOrigin, meaning, recall, subjects, type Change, type Entry, type EntryDeps, type Origin } from "./entries";
import { check } from "./text";
import { checkPlug, checkScope, observed, storable } from "./text";
import { cost, whole, type Answer, type Call, type CallModel } from "./types";

/**
 * One change a capture makes to the memories. `id` is an entry the keeper was shown. An update without `about` leaves the
 * subjects as they were. A "confirm" says the material showed again what the memory already says. A "merge" makes one
 * memory of several: one of them gets the text, the others go, and their texts stay in its history.
 */
export type Operation = { op: "add"; text: string; about?: string[] } | { op: "update"; id: string; text: string; about?: string[] } | { op: "forget"; id: string } | { op: "confirm"; id: string }
  | { op: "merge"; ids: string[]; text: string; about?: string[] };

/**
 * One way of turning new material into memories. Like a `Shape`, it holds everything the core does not: what the model is
 * asked and how its answer is read. `Input` is whatever the keeper learns from: turns, a document, a note.
 */
export type Keeper<Input = unknown> = {
  /**
   * The call that captures from `input`, given the memories there are now. Undefined when the input holds nothing to capture.
   * A keeper that shows the model only the first of the entries says in the call's `omitted` how many it left out.
   */
  capture(entries: Entry[], input: Input): Call | undefined;
  /** Reads the model's answer. `ids` are the entries the call was built from, in the same order. Undefined for an answer to discard. */
  parse(answer: string, ids: string[]): Operation[] | undefined;
};

/**
 * A capture ready for the model call, with what `applyCapture` needs afterwards: its own ID, the state of the scope the call
 * was built from, and the entries the keeper was shown.
 */
export type PreparedCapture = Call & { capture: string; epoch: number; revision: number; shown: string[] };

/**
 * What became of a capture:
 * - "changed" or "unchanged": applied, all of it or nothing to apply.
 * - "discarded": the keeper could not read the answer. "truncated": the answer was cut off.
 * - "stale": the memories were cleared meanwhile, so nothing captured before the clear is written.
 * - "conflict": a memory of the scope changed meanwhile, so the keeper decided on memories that are no longer so. Capture again.
 * `skipped` counts operations that were left out: a text or subjects that do not fit, an entry the keeper was not shown, or
 * one past the limit. `merged` counts the memories that went into another.
 */
export type Captured = { outcome: "changed" | "unchanged" | "discarded" | "truncated" | "stale" | "conflict"; added: number; updated: number; forgotten: number; confirmed: number; merged: number; skipped: number };

/** How many memories a keeper is shown unless the capture says, the most it can say, and how many operations one capture may make. */
export const CAPTURE_LIMITS = { shown: 200, shownMax: 1_000, operations: 20 } as const;

/**
 * `ref` is the project's reference to what is captured from, such as a thread's ID. With `by` it becomes the origin of what
 * the capture writes: "capture" unless said otherwise, "person" for a request the person made in words. `shown` is how many
 * memories the keeper is given at most, for a model with a smaller or larger window. `about` gives it only the memories on
 * one subject.
 */
type Capture<Input> = { scope: string; keeper: Keeper<Input>; input: Input; query?: string; ref?: string; by?: Origin["by"]; shown?: number; about?: string };
const nothing = { added: 0, updated: 0, forgotten: 0, confirmed: 0, merged: 0, skipped: 0 };

/**
 * First half of a capture: the keeper's call from the memories as they are now. The keeper sees all of them while they are
 * few. Past that it sees the ones `query` recalls, or the most recently changed when there is no query.
 */
export async function prepareCapture<Input>(deps: EntryDeps, { scope, keeper, input, query, shown: most = CAPTURE_LIMITS.shown, about }: Capture<Input>): Promise<PreparedCapture | undefined> {
  checkScope(scope);
  check(Number.isInteger(most) && most >= 1 && most <= CAPTURE_LIMITS.shownMax, `a keeper is shown 1 to ${CAPTURE_LIMITS.shownMax} memories`);
  if (about !== undefined) checkSubject(about);
  // The state is read before the memories, so a change between the two reads is caught when the capture is applied.
  const state = await deps.entries.state(scope);
  const all = await deps.entries.list(scope, about === undefined ? { limit: most + 1 } : { limit: most + 1, about });
  const entries = all.length > most && query ? await recall(deps, { scope, query, limit: Math.min(most, ENTRY_LIMITS.recallMax), ...(about === undefined ? {} : { about }) }) : all.slice(0, most);
  const made = keeper.capture(entries, input);
  if (!made) return undefined;
  // Only what the keeper put in the prompt counts as shown: the model cannot change a memory it never saw.
  const { omitted = 0, ...call } = made;
  return { ...call, capture: crypto.randomUUID(), ...state, shown: entries.slice(0, entries.length - omitted).map(({ id }) => id) };
}

/**
 * Second half: applies what the keeper makes of the model's answer, as one step in the store. Only entries the keeper was
 * shown are touched, and nothing is written when the scope changed since the call was built. Applying the same capture
 * twice changes nothing the second time and answers the same.
 */
export async function applyCapture<Input>(deps: EntryDeps, { scope, keeper, capture, epoch, revision, shown, answer, ref, by: writer = "capture" }: { scope: string; keeper: Keeper<Input>; capture: string; epoch: number; revision: number; shown: string[]; answer: Answer; ref?: string; by?: Origin["by"] }): Promise<Captured> {
  checkScope(scope); checkId(capture);
  const origin = fitOrigin(ref === undefined ? { by: writer } : { by: writer, ref });
  check(origin !== undefined, `a capture is by "capture", "person" or "agent", with a reference of 1 to ${ENTRY_LIMITS.ref} characters`);
  const by = meaning(deps);
  return observed(deps, "capture", scope, async (): Promise<Captured> => {
    if ((await deps.entries.state(scope)).epoch !== epoch) return { ...nothing, outcome: "stale" };
    const { text, truncated } = whole(answer);
    if (truncated) return { ...nothing, outcome: "truncated" };
    const operations = keeper.parse(text, shown);
    if (!operations) return { ...nothing, outcome: "discarded" };

    // `quiet` changes only put a merged memory's text into the history of the one that stays; `gone` are the merged ones.
    const open = new Set(shown), changes: Change[] = [], quiet = new Set<Change>(), gone = new Set<Change>();
    let skipped = 0;
    for (const [at, operation] of operations.entries()) {
      const ids = operation.op === "add" ? [] : operation.op === "merge" ? operation.ids : [operation.id];
      if (at >= CAPTURE_LIMITS.operations || !ids.every(id => open.has(id))) { skipped++; continue; }
      if (operation.op === "forget") { changes.push({ op: "remove", id: operation.id }); open.delete(operation.id); continue; }
      if (operation.op === "confirm") { changes.push(operation); continue; }
      if (!storable(operation.text, ENTRY_LIMITS.text)) { skipped++; continue; }
      if (operation.op === "merge") {
        // The one confirmed most often stays, so the count that tells a standing fact from a remark is not lost.
        const parts = (await Promise.all([...new Set(ids)].map(id => deps.entries.get(scope, id)))).flatMap(entry => entry ?? []);
        const about = operation.about ? fitAbout(operation.about) : fitAbout(parts.flatMap(entry => entry.about).slice(0, ENTRY_LIMITS.subjects));
        // A memory an earlier change of this capture touched is left alone: its text is no longer the one that was read.
        if (parts.length < 2 || parts.length !== new Set(ids).size || !about || changes.some(change => change.op !== "add" && ids.includes(change.id))) { skipped++; continue; }
        const stays = parts.reduce((most, entry) => entry.confirmed > most.confirmed ? entry : most);
        for (const entry of parts) if (entry !== stays) {
          const kept: Change = { op: "update", id: stays.id, text: entry.text, about: entry.about, ...(entry.origin ? { origin: entry.origin } : {}) };
          changes.push(kept); quiet.add(kept);
        }
        changes.push({ op: "update", id: stays.id, text: operation.text, about, origin });
        for (const entry of parts) if (entry !== stays) { const removed: Change = { op: "remove", id: entry.id }; changes.push(removed); gone.add(removed); open.delete(entry.id); }
        continue;
      }
      // An update that names no subjects keeps them: those an earlier change of this capture gave the entry, else those it has.
      const earlier = operation.op === "update" ? changes.filter(change => change.op === "update" && change.id === operation.id).at(-1) : undefined;
      const about = operation.about ? fitAbout(operation.about) : operation.op === "add" ? [] : earlier?.op === "update" ? earlier.about : (await deps.entries.get(scope, operation.id))?.about;
      if (about) changes.push({ ...operation, about, origin }); else skipped++;
    }
    if (!changes.length) return { ...nothing, skipped, outcome: "unchanged" };

    // Every vector is made before anything is stored, so a failing embedder leaves nothing half done.
    const written = changes.filter((change): change is Extract<Change, { op: "add" | "update" }> => (change.op === "add" || change.op === "update") && !quiet.has(change));
    const vectors = by && written.length ? await embed(by.embedder, written.map(change => embedded(change.text, change.about)), "entry") : [];
    const applied = await deps.entries.apply(scope, { capture, epoch, revision, changes });
    if (applied === "stale" || applied === "conflict") return { ...nothing, outcome: applied };
    checkPlug(applied.length === changes.length, "the entry store answers one ID per change");

    const result = { ...nothing, skipped };
    for (const [at, change] of changes.entries()) {
      const id = applied[at];
      if (quiet.has(change)) continue;
      if (!id) { result.skipped++; continue; }
      if (change.op === "remove") { if (gone.has(change)) result.merged++; else result.forgotten++; await by?.vectors.remove(scope, id); continue; }
      if (change.op === "confirm") { result.confirmed++; continue; }
      if (change.op === "add") result.added++; else result.updated++;
      await by?.vectors.upsert(scope, id, vectors[written.indexOf(change)]!, by.embedder.model);
    }
    return { ...result, outcome: result.added + result.updated + result.forgotten + result.confirmed ? "changed" : "unchanged" };
  }, ({ outcome, added, updated, forgotten, confirmed, merged, skipped }) => ({ outcome, added, updated, forgotten, confirmed, merged, skipped }));
}

/** Both halves around the model call, once more when a memory changed meanwhile. */
export async function capture<Input>(deps: EntryDeps & { callModel: CallModel }, input: Capture<Input> & { signal?: AbortSignal }): Promise<Captured> {
  for (let attempt = 1; ; attempt++) {
    const prepared = await prepareCapture(deps, input);
    if (!prepared) return { ...nothing, outcome: "unchanged" };
    const { capture: id, epoch, revision, shown, ...call } = prepared;
    const answer = await observed(deps, "model", input.scope, () => deps.callModel(input.signal ? { ...call, signal: input.signal } : call), cost("capture", call));
    const result = await applyCapture(deps, { scope: input.scope, keeper: input.keeper, capture: id, epoch, revision, shown, answer, ...(input.ref === undefined ? {} : { ref: input.ref }), ...(input.by === undefined ? {} : { by: input.by }) });
    if (result.outcome !== "conflict" || attempt === 2) return result;
  }
}

/**
 * Makes fewer memories of a scope that has grown: one capture with a keeper that merges, such as `consolidator`, over
 * the whole scope while the keeper can be shown all of it, else one over each subject with more than one memory. What is
 * merged stays in the history of the memory it went into. In a scope too large to show whole, memories without a subject
 * are left as they are. Answers the sum of what the captures did, and how many there were.
 */
export async function consolidate<Input>(deps: EntryDeps & { callModel: CallModel }, input: Omit<Capture<Input>, "query" | "about"> & { signal?: AbortSignal }): Promise<Omit<Captured, "outcome"> & { captures: number }> {
  const most = input.shown ?? CAPTURE_LIMITS.shown;
  checkScope(input.scope);
  check(Number.isInteger(most) && most >= 1 && most <= CAPTURE_LIMITS.shownMax, `a keeper is shown 1 to ${CAPTURE_LIMITS.shownMax} memories`);
  const whole = (await deps.entries.list(input.scope, { limit: most + 1 })).length <= most;
  const rounds = whole ? [{}] : (await subjects(deps, input)).filter(({ count }) => count > 1).map(({ subject }) => ({ about: subject }));
  const total = { ...nothing, captures: 0 };
  for (const round of rounds) {
    const { outcome: _, ...counts } = await capture(deps, { ...input, ...round });
    for (const [name, count] of Object.entries(counts)) total[name as keyof typeof counts] += count;
    total.captures++;
  }
  return total;
}
