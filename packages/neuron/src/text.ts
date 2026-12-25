/** The core's one fixed limit, in characters. */
export const LIMITS = { scope: 200 } as const;

/** Text a database can hold: no NUL and no lone surrogate, within `max` characters and not blank. */
export const storable = (text: string, max: number) => text.length <= max && !text.includes("\0") && text.isWellFormed() && text.trim() !== "";

/**
 * What neuron throws. `kind` says whose fault it is: "input" for something the caller passed, "plug" for a store, embedder or
 * reranker that answered what its interface does not allow. A change that lost to another is never thrown: it is an outcome.
 */
export class NeuronError extends RangeError {
  constructor(readonly kind: "input" | "plug", message: string) { super(`neuron: ${message}`); this.name = "NeuronError"; }
}

/** Refuses what the caller must not pass on. */
export function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new NeuronError("input", message);
}

/** Refuses what a plug must not answer. */
export function checkPlug(ok: boolean, message: string): asserts ok {
  if (!ok) throw new NeuronError("plug", message);
}

/**
 * What neuron tells the project's `onEvent`: which operation ran, under which scope, how long it took and how it ended.
 * Never a memory's text, a prompt or an answer. "model" is the project's own model call, timed.
 */
export type NeuronEvent = { op: string; scope: string; ms: number; outcome: string } & Record<string, string | number>;
export type Observed = { onEvent?: (event: NeuronEvent) => void };

/** Runs one operation and reports it. A hook that throws never breaks the operation. */
export async function observed<T>(deps: Observed, op: string, scope: string, run: () => Promise<T>, detail: (result: T) => Record<string, string | number> = () => ({})): Promise<T> {
  if (!deps.onEvent) return run();
  const start = performance.now();
  const tell = (rest: Record<string, string | number>) => { try { deps.onEvent!({ op, scope, ms: Math.round(performance.now() - start), outcome: "ok", ...rest }); } catch { /* the project's hook, not neuron's to fail on */ } };
  try {
    const result = await run();
    tell(detail(result));
    return result;
  } catch (error) {
    tell({ outcome: "error" });
    throw error;
  }
}

export const checkScope = (scope: string) => check(storable(scope, LIMITS.scope), `a scope is 1 to ${LIMITS.scope} characters`);
