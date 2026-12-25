// A command-line chat that remembers, on one SQLite file. Run it with `pnpm chat` after setting MODEL_URL and MODEL_NAME.
//
// Each message: recall what fits it, answer with the summary and those memories in the prompt, then capture what the
// exchange showed. When memories changed, the summary is rebuilt from them.
//   /memories            lists what is remembered
//   /change <request>    changes the memories in words, such as "/change forget that I work on billing"
//   /quit
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { capture, keeper, learn, listEntries, personFromMemories, read, recall, relearn, reviser, section } from "@conscia-labs/neuron";
import { schema, sqliteEntries, sqliteStore, sqliteTextSearch } from "@conscia-labs/neuron-sqlite";
import { modelFromEnv } from "../model.mjs";

const product = "Example chat";

/** The chat itself: give it a database file, a model call, the lines typed and where to print. */
export async function chat({ file, callModel, lines, print, name = null }) {
  const db = new DatabaseSync(file);
  db.exec(schema);
  const deps = { store: sqliteStore(db), entries: sqliteEntries(db), text: sqliteTextSearch(db), callModel };
  // One person uses this program, so one scope. An app with accounts builds the scope from the signed-in user's ID.
  const scope = "user:local", thread = crypto.randomUUID(), turns = [];
  const shape = personFromMemories({ product }), context = () => ({ name, today: new Date() });
  // The summary follows the memories. After something was forgotten it is cleared first, so no earlier text still says it.
  const summarize = async forgot => (forgot ? relearn : learn)(deps, { scope, shape, input: { memories: await listEntries(deps, { scope }), context: context() } });

  for await (const line of lines) {
    const text = line.trim();
    if (!text) continue;
    if (text === "/quit") break;
    if (text === "/memories") { for (const entry of await listEntries(deps, { scope })) print(`- ${entry.text}`); continue; }
    if (text.startsWith("/change ")) {
      const request = text.slice(8);
      const done = await capture(deps, { scope, keeper: reviser({ product }), input: { request, context: context() }, query: request, by: "person" });
      if (done.outcome === "changed") await summarize(done.forgotten > 0);
      print(`(added ${done.added}, updated ${done.updated}, forgot ${done.forgotten})`);
      continue;
    }

    const found = await recall(deps, { scope, query: text.slice(0, 1000) });
    const summary = section(await read(deps, { scope }), shape);
    const system = ["You are a helpful assistant. Answer briefly.", summary, found.length ? `Memories that may fit this message:\n${found.map(entry => `- ${entry.text}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
    const answer = await callModel({ system, prompt: [...turns, { role: "user", text }].map(turn => `${turn.role}: ${turn.text}`).join("\n\n"), maxOutputTokens: 1000 });
    const reply = typeof answer === "string" ? answer : answer.text;
    turns.push({ role: "user", text }, { role: "assistant", text: reply });
    print(reply);

    // The keeper reads the last turns and the memories there are, and answers what to add, correct, confirm or forget.
    const done = await capture(deps, { scope, keeper: keeper({ product }), input: { turns: turns.slice(-6), context: context() }, query: text.slice(0, 1000), ref: thread });
    if (done.outcome === "changed") await summarize(done.forgotten > 0);
  }
  db.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lines = createInterface({ input: process.stdin, prompt: "> " });
  lines.prompt(); lines.on("line", () => setImmediate(() => lines.prompt()));
  await chat({ file: process.env.MEMORY_FILE ?? "memory.db", callModel: modelFromEnv(), lines, print: text => console.log(text), name: process.env.USER_NAME ?? null });
}
