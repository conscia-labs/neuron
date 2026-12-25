import { ENTRY_LIMITS, forget, recall, remember, type EntryDeps, type Origin } from "./entries";
import { check, checkScope } from "./text";

/** A tool in no framework's format: map it to the one your agent uses. */
export type Tool = { name: "remember" | "recall" | "forget"; description: string; inputSchema: Record<string, unknown>; handler(input: unknown): Promise<unknown> };

const DESCRIPTIONS = {
  remember: "Save one lasting fact about the user or their work, so that later conversations can use it. One fact per call, in a full sentence that makes sense on its own. Name what it is about (a project, a system, a team) when it concerns more than the user themself. Use it when the user states something about themself that will still be true later, or asks you to remember something. Do not save one-off task details, other people's personal details, or passwords and other secrets.",
  recall: "Look up what is remembered about the user or their work. Use it before answering when earlier conversations may hold something relevant: their preferences, their projects, decisions they made. Answers the memories that fit the query best, each with an ID and the subjects it is about. Pass \"about\" to get only what concerns one project, system or team.",
  forget: "Delete one memory for good, by the ID that recall answered. Use it when the user asks for something to be forgotten, or says a memory is wrong and gives nothing to replace it.",
} as const;

const object = (input: unknown): Record<string, unknown> => {
  check(typeof input === "object" && input !== null && !Array.isArray(input), "a tool's input is an object");
  return input as Record<string, unknown>;
};
const string = (value: unknown, name: string): string => {
  check(typeof value === "string", `"${name}" is a string`);
  return value;
};

/**
 * `remember`, `recall` and `forget` for an agent, as plain definitions. The scope is fixed here and is never an input the
 * model fills in: a model that could name the scope could read another person's memories. `describe` replaces a
 * description, for a project that wants its own words. `ref` is the project's reference to where the agent runs, such as a
 * thread's ID: what the agent remembers gets the origin "agent" with it.
 */
export function tools(deps: EntryDeps, { scope, describe = {}, ref }: { scope: string; describe?: Partial<Record<Tool["name"], string>>; ref?: string }): Tool[] {
  checkScope(scope);
  const origin: Origin = ref === undefined ? { by: "agent" } : { by: "agent", ref };
  const text = { type: "string", minLength: 1 };
  return [
    {
      name: "remember", description: describe.remember ?? DESCRIPTIONS.remember,
      inputSchema: { type: "object", properties: { text: { ...text, maxLength: ENTRY_LIMITS.text, description: "The fact to remember." }, about: { type: "array", maxItems: ENTRY_LIMITS.subjects, items: { ...text, maxLength: ENTRY_LIMITS.subject }, description: "What the fact concerns, by the names the user uses. Leave out when it is only about the user." } }, required: ["text"], additionalProperties: false },
      async handler(input) {
        const { text: fact, about } = object(input);
        check(about === undefined || (Array.isArray(about) && about.every(subject => typeof subject === "string")), '"about" is a list of strings');
        const { id } = await remember(deps, { scope, origin, text: string(fact, "text").trim(), ...(about === undefined ? {} : { about: about as string[] }) });
        return { id };
      },
    },
    {
      name: "recall", description: describe.recall ?? DESCRIPTIONS.recall,
      inputSchema: { type: "object", properties: { query: { ...text, maxLength: ENTRY_LIMITS.query, description: "What to look for." }, about: { ...text, maxLength: ENTRY_LIMITS.subject, description: "Only memories about this subject." }, limit: { type: "integer", minimum: 1, maximum: ENTRY_LIMITS.recallMax, description: `How many memories to answer at most. ${ENTRY_LIMITS.recall} when left out.` } }, required: ["query"], additionalProperties: false },
      async handler(input) {
        const { query, about, limit } = object(input);
        check(limit === undefined || typeof limit === "number", '"limit" is a number');
        const found = await recall(deps, { scope, query: string(query, "query"), ...(about === undefined ? {} : { about: string(about, "about") }), ...(limit === undefined ? {} : { limit }) });
        return { memories: found.map(({ id, text, about, updatedAt }) => ({ id, text, about, updatedAt })) };
      },
    },
    {
      name: "forget", description: describe.forget ?? DESCRIPTIONS.forget,
      inputSchema: { type: "object", properties: { id: { ...text, description: "The ID of the memory, as recall answered it." } }, required: ["id"], additionalProperties: false },
      async handler(input) {
        const id = string(object(input).id, "id");
        const found = await deps.entries.get(scope, id) !== null;
        if (found) await forget(deps, { scope, id });
        return { forgotten: found };
      },
    },
  ];
}
