/**
 * One written memory, read whole. `version` only goes up; 0 means nothing was ever written. `clearedAt` is the version the
 * last clear made, 0 when it was never cleared.
 */
export type Memory = { text: string | null; version: number; updatedAt: string | null; clearedAt: number };

/** How a version came about. */
export type Reason = "learn" | "revise" | "edit" | "restore";

/** A text the memory had before. */
export type Version = { version: number; text: string; reason: Reason; at: string };

/** Where the project keeps its memories. Every call is keyed by a scope the project built. */
export interface NeuronStore {
  read(scope: string): Promise<Memory>;
  /** Writes only when the stored version is `expected`, as one step, and keeps the text it replaces for `history`. */
  write(scope: string, change: { text: string; expected: number; reason: Reason }): Promise<Memory | "conflict">;
  /** Earlier texts, newest first; never the current one. */
  history(scope: string, limit: number): Promise<Version[]>;
  /** Empties the memory at the next version, which becomes its `clearedAt`, and deletes every earlier text. */
  clear(scope: string): Promise<Memory>;
}

/** A model's answer. `truncated` says the model stopped at its output limit, so the text is not whole. */
export type Answer = string | { text: string; truncated?: boolean };

/** The project's model call. It answers the model's text, and should say when that text was cut off. */
export type CallModel = (call: { system: string; prompt: string; maxOutputTokens: number; signal?: AbortSignal }) => Promise<Answer>;

/** One model call a pass wants made. */
export type Call = { system: string; prompt: string; maxOutputTokens: number };

/** What a pass made of the model's answer: no change, a new whole text, or undefined for an answer to discard. */
export type Parsed = { change: false } | { change: true; text: string } | undefined;

/**
 * One way of keeping a memory. neuron's core holds no prompt and no notion of what a memory is about: a shape decides what
 * the model is asked, how its answer becomes the new text and how a thread is told about it. `Learn` and `Revise` are
 * whatever the shape needs as input: turns, a document, a request in words.
 */
export type Shape<Learn = unknown, Revise = unknown> = {
  /** The longest text a memory of this shape may be, in characters. */
  limit: number;
  /** The call that learns from new material. Undefined when the material holds nothing to learn from. */
  learn(current: string | null, input: Learn): Call | undefined;
  /** The call that follows the person's own request. Undefined when there is nothing to do. */
  revise(current: string | null, input: Revise): Call | undefined;
  /** Reads the model's answer against the text the call was built from. */
  parse(answer: string, current: string | null): Parsed;
  /** The memory as a thread's prompt carries it. */
  section(text: string): string;
};

/** A pass ready for the model call. `base` is the version the prompt was built from. */
export type Prepared = Call & { base: number };

/**
 * What became of a change:
 * - "changed": written.
 * - "unchanged": nothing to write.
 * - "discarded": the shape could not read the model's answer, or the text it made does not fit.
 * - "truncated": the model's answer was cut off, so nothing of it is written.
 * - "stale": the memory was cleared meanwhile, so nothing learned before the clear is written back.
 * - "conflict": the memory changed meanwhile.
 */
export type Result = { outcome: "changed"; memory: Memory } | { outcome: "unchanged" | "discarded" | "truncated" | "stale" | "conflict" };

/** An answer's text, and whether it was cut off. */
export const whole = (answer: Answer): { text: string; truncated: boolean } => typeof answer === "string" ? { text: answer, truncated: false } : { text: answer.text, truncated: answer.truncated === true };
