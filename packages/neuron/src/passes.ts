import { check, checkScope, observed, storable, type Observed } from "./text";
import { cost, whole, type Answer, type CallModel, type Memory, type NeuronStore, type Prepared, type Reason, type Result, type Shape, type Version } from "./types";

type Store = { store: NeuronStore } & Observed;
type Deps = Store & { callModel: CallModel };
type Pass<Input, L, R> = { scope: string; shape: Shape<L, R>; input: Input; signal?: AbortSignal };

/** The most earlier versions neuron asks a store for. */
const HISTORY_MAX = 100;

async function prepare(store: NeuronStore, scope: string, call: (current: string | null) => ReturnType<Shape["learn"]>): Promise<Prepared | undefined> {
  checkScope(scope);
  const memory = await store.read(scope);
  const made = call(memory.text);
  return made && { ...made, base: memory.version };
}

/** First half of the learning pass: the shape's call from the memory as it is now. Undefined when there is nothing to learn. */
export const prepareLearn = <L, R>({ store }: Store, { scope, shape, input }: Omit<Pass<L, L, R>, "signal">) => prepare(store, scope, current => shape.learn(current, input));

/** First half of the pass that follows the person's own request. */
export const prepareRevise = <L, R>({ store }: Store, { scope, shape, input }: Omit<Pass<R, L, R>, "signal">) => prepare(store, scope, current => shape.revise(current, input));

/** What a memory that moved on from `base` means: cleared since then, or only changed. */
const refused = (now: Memory, base: number): Result => ({ outcome: now.clearedAt > base ? "stale" : "conflict" });

/** Writes `text` at `expected`. A text the memory already has is no change and adds no version. */
async function put(store: NeuronStore, scope: string, text: string, expected: number, reason: Reason): Promise<Result> {
  const before = await store.read(scope);
  if (before.version === expected && before.text === text) return { outcome: "unchanged" };
  const memory = await store.write(scope, { text, expected, reason });
  return memory === "conflict" ? refused(await store.read(scope), expected) : { outcome: "changed", memory };
}

/**
 * Second half of both passes: writes what the shape makes of the model's answer, if the memory is still at `base`. Pass the
 * answer with `truncated` when the model stopped at its output limit: a text that was cut off is never written.
 */
export async function applyAnswer<L, R>(deps: Store, { scope, shape, base, answer, reason }: { scope: string; shape: Shape<L, R>; base: number; answer: Answer; reason: "learn" | "revise" }): Promise<Result> {
  checkScope(scope);
  check(Number.isSafeInteger(base) && base >= 0, "base is a version");
  const { store } = deps;
  return observed(deps, reason, scope, async (): Promise<Result> => {
    // The shape reads the answer against the text its call was built from, so a memory that moved is settled first.
    const before = await store.read(scope);
    if (before.version !== base) return refused(before, base);
    const { text, truncated } = whole(answer);
    if (truncated) return { outcome: "truncated" };
    const parsed = shape.parse(text, before.text);
    if (!parsed) return { outcome: "discarded" };
    if (!parsed.change) return { outcome: "unchanged" };
    if (!storable(parsed.text, shape.limit)) return { outcome: "discarded" };
    return put(store, scope, parsed.text, base, reason);
  }, ({ outcome }) => ({ outcome }));
}

/** Both halves around the model call, once more when the memory changed meanwhile. */
async function pass<L, R>(deps: Deps, { scope, shape, signal }: Pass<unknown, L, R>, reason: "learn" | "revise", prepared: () => Promise<Prepared | undefined>): Promise<Result> {
  for (let attempt = 1; ; attempt++) {
    const made = await prepared();
    if (!made) return { outcome: "unchanged" };
    const { base, omitted, ...call } = made;
    const answer = await observed(deps, "model", scope, () => deps.callModel(signal ? { ...call, signal } : call), cost(reason, call));
    const result = await applyAnswer(deps, { scope, shape, base, answer, reason });
    if (result.outcome !== "conflict" || attempt === 2) return omitted ? { ...result, omitted } : result;
  }
}

/** Learns from new material, whatever the shape takes as such. */
export const learn = <L, R>(deps: Deps, input: Pass<L, L, R>) => pass(deps, input, "learn", () => prepareLearn(deps, input));

/** Changes the memory as the person asks. */
export const revise = <L, R>(deps: Deps, input: Pass<R, L, R>) => pass(deps, input, "revise", () => prepareRevise(deps, input));

/** The person's own edit of the text, at the version they read. */
export async function replace<L, R>({ store }: Store, { scope, shape, text, expected }: { scope: string; shape: Shape<L, R>; text: string; expected: number }): Promise<Result> {
  checkScope(scope);
  check(storable(text, shape.limit), `a text is 1 to ${shape.limit} characters`);
  return put(store, scope, text, expected, "edit");
}

/** Undo: an earlier text becomes the newest. Refuses a version the store no longer has. */
export async function restore({ store }: Store, { scope, version, expected }: { scope: string; version: number; expected: number }): Promise<Result> {
  checkScope(scope);
  const earlier = (await store.history(scope, HISTORY_MAX)).find(entry => entry.version === version);
  check(earlier !== undefined, `there is no version ${version} to restore`);
  return put(store, scope, earlier.text, expected, "restore");
}

/** The written memory of a scope as it is now, with its version. */
export async function read({ store }: Store, { scope }: { scope: string }): Promise<Memory> {
  checkScope(scope);
  return store.read(scope);
}

/** Earlier texts, newest first. */
export async function history({ store }: Store, { scope, limit = 20 }: { scope: string; limit?: number }): Promise<Version[]> {
  checkScope(scope);
  check(Number.isInteger(limit) && limit >= 1 && limit <= HISTORY_MAX, `a history limit is 1 to ${HISTORY_MAX}`);
  return store.history(scope, limit);
}

/**
 * For after memories were forgotten, when the summary is made from them: empties the summary and every earlier text first, then
 * learns it again from `input`, which holds what is left. Whatever happens after the first step, no stored text of the scope
 * still says what was forgotten. Splitting it over two processes is `clear`, then `prepareLearn` and `applyAnswer`.
 */
export async function relearn<L, R>(deps: Deps, input: Pass<L, L, R>): Promise<Result> {
  await clear(deps, input);
  return learn(deps, input);
}

/** Empties the memory and deletes every earlier text. A pass that is still running ends "stale". */
export async function clear({ store }: Store, { scope }: { scope: string }): Promise<Memory> {
  checkScope(scope);
  return store.clear(scope);
}

/** The memory as a thread's prompt carries it. Undefined for an empty memory. */
export const section = <L, R>(memory: Memory, shape: Shape<L, R>): string | undefined => memory.text ? shape.section(memory.text) : undefined;
