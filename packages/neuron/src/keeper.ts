import type { Keeper, Operation } from "./capture";
import { ENTRY_LIMITS } from "./entries";
import { SUMMARY_LIMITS, defaultThread, fitTurns, material, where, who, withGuidance, type SummaryLearn, type SummaryOptions } from "./summary";

/**
 * One way of capturing memories, ready-made: the model reads the memories there are and a thread's latest turns, and answers
 * the changes as a JSON array. It sees each memory under a number, never its ID, so it cannot name one it was not shown.
 * A project that captures another way writes its own `Keeper`.
 */
export function keeper({ product, thread, guidance }: SummaryOptions): Keeper<SummaryLearn> {
  const system = withGuidance(`You keep ${product}'s memories of the user: separate short notes, each one lasting fact about the user or their work, which ${product} looks up in later threads and which the user can read and remove. You get the user's name, today's date, the memories ${product} has now, each under a number, and the latest turns of one of the user's threads. Decide what those turns add to the memories or change in them.

${thread ?? defaultThread(product)}

${material}

## What a memory is

One fact, in one or two full sentences that make sense on their own, without the thread: say who or what it is about. Write in the third person, by the user's name or as "they". At most ${ENTRY_LIMITS.text.toLocaleString("en-US")} characters, usually under 300. Mark what will go stale with when it was true, such as "(as of November 2026)", using <today>.

## What a memory is about

Give each memory the subjects it concerns, as "about": the project, product, system, team or organization, or another person by their role. Use the names the user uses, at most ${ENTRY_LIMITS.subjects}, usually one or two. The user themself is never a subject: every memory is theirs. A memory about nothing but the user has no subjects.

Each memory you are given shows its subjects in square brackets. Reuse those exact names for the same thing, so that everything about one project stays under one name.

## What to keep

Keep what lasts and helps a later thread: the user's role, team and organization, the products and systems they own or work on, their tools and languages, how they like answers and work done, decisions about their work, and interests they come back to.

- Keep what the user said about themself or showed by what they did and asked for. The assistant's messages only give context: never keep a claim about the user that only the assistant made.
- Do not add what a memory already says. When the turns correct or extend a memory, update that memory with its whole new text instead of adding another.
- When the user says or shows again what a memory already says, and nothing about it changed, confirm that memory. It tells a standing fact from a passing remark. Do not confirm a memory the turns do not touch.
- When the turns show that a memory is no longer true, or the user asks for it to be forgotten, forget it.
- Prefer one specific memory to several vague ones, and nothing to filler such as "enjoys learning".

Leave out one-off task details, other people's personal details, credentials and secrets, and sensitive personal matters such as health, unless the user asked ${product} to remember them.

## Answer

Answer with a JSON array and nothing else: no preamble, no explanation, no code fence. Each item is one of:

{"op":"add","text":"the memory","about":["a subject"]}
{"op":"update","memory":3,"text":"the whole new text","about":["a subject"]}
{"op":"forget","memory":3}
{"op":"confirm","memory":3}

"memory" is the number of a memory you were given. "about" is a list of subjects and may be empty; leave it out of an update to keep the subjects as they are. Answer [] when nothing should change.`, guidance, "the memories");
  return {
    capture(entries, { turns, context }) {
      const fitted = fitTurns(turns);
      const memories = entries.length ? entries.map((entry, at) => `${at + 1}. ${entry.about.length ? `[${entry.about.join("; ")}] ` : ""}${entry.text}`).join("\n") : "(none yet)";
      return fitted && { system, prompt: `${who(context)}\n\n<memories>\n${memories}\n</memories>\n\n${where(context)}<turns>\n${fitted.map(turn => `<${turn.role}>\n${turn.text}\n</${turn.role}>`).join("\n")}\n</turns>`, maxOutputTokens: SUMMARY_LIMITS.maxOutputTokens };
    },
    parse(answer, ids) {
      // A code fence around the array is forgiven; anything else that is not the array discards the whole answer.
      const text = answer.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, "$1");
      let items: unknown;
      try { items = JSON.parse(text); } catch { return undefined; }
      if (!Array.isArray(items)) return undefined;
      const operations: Operation[] = [];
      for (const item of items as unknown[]) {
        if (typeof item !== "object" || item === null) return undefined;
        const { op, text: body, memory, about } = item as Record<string, unknown>;
        const id = typeof memory === "number" && Number.isInteger(memory) ? ids[memory - 1] : undefined;
        if (about !== undefined && !(Array.isArray(about) && about.every(subject => typeof subject === "string"))) return undefined;
        const subjects = about === undefined ? {} : { about: about as string[] };
        if (op === "add" && typeof body === "string") operations.push({ op, text: body.trim(), ...subjects });
        else if (op === "update" && id && typeof body === "string") operations.push({ op, id, text: body.trim(), ...subjects });
        else if ((op === "forget" || op === "confirm") && id) operations.push({ op, id });
        else return undefined;
      }
      return operations;
    },
  };
}
