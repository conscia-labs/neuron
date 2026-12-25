import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import neuron from "../dist/index.js";

const { applyAnswer, clear, fitTurns, history, learn, memoryStore, person, prepareLearn, project, read, replace, restore, revise, section, storeContract } = neuron;

const shape = person({ product: "Acme" });
const context = { name: "Ada", today: new Date("2026-12-24T10:00:00Z") };
const turns = [{ role: "user", text: "I lead the billing team." }, { role: "assistant", text: "Noted." }];
/** A model that answers each text in turn and records what it was asked. */
const model = (...answers) => {
  const calls = [];
  const callModel = async call => { calls.push(call); return answers[calls.length - 1] ?? "NO_CHANGE"; };
  return { callModel, calls };
};
const setup = (...answers) => { const store = memoryStore(); return { store, ...model(...answers) }; };

for (const { name, run } of storeContract(() => memoryStore())) test(`in-memory store: ${name}`, run);

test("the in-memory store keeps only as many earlier texts as asked", async () => {
  const store = memoryStore({ keep: 2 });
  for (let version = 0; version < 5; version++) await store.write("s", { text: `text ${version}`, expected: version, reason: "edit" });
  assert.deepEqual((await store.history("s", 10)).map(entry => entry.version), [4, 3]);
});

test("the core has no dependencies", () => {
  assert.equal(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).dependencies, undefined);
});

test("learn writes the model's summary and files nothing for the first version", async () => {
  const deps = setup("# Ada\n\nLeads the billing team.");
  const result = await learn(deps, { scope: "user:1", shape, input: { turns, context } });
  assert.equal(result.outcome, "changed");
  assert.deepEqual({ text: result.memory.text, version: result.memory.version }, { text: "# Ada\n\nLeads the billing team.", version: 1 });
  assert.deepEqual(await history(deps, { scope: "user:1" }), []);
});

test("the learn prompt carries the name, the date, the current summary, where the turns happened and the turns", async () => {
  const deps = setup("NO_CHANGE");
  await deps.store.write("user:1", { text: "# Ada\n\nKnown.", expected: 0, reason: "edit" });
  const signal = new AbortController().signal;
  await learn(deps, { scope: "user:1", shape: person({ product: "Acme", guidance: "Keep product names." }), input: { turns, context: { ...context, thread: { title: "Invoices", workspace: "billing", mode: "work", tools: ["search", "search", " "] } } }, signal });
  const [call] = deps.calls;
  assert.equal(call.signal, signal);
  assert.equal(call.maxOutputTokens, 4000);
  assert.match(call.prompt, /<user>Ada<\/user>\n<today>2026-12-24<\/today>/);
  assert.match(call.prompt, /<current_summary>\n# Ada\n\nKnown\.\n<\/current_summary>/);
  assert.match(call.prompt, /<thread>\ntitle: Invoices\nworkspace: billing\nmode: work\ntools: search\n<\/thread>/);
  assert.match(call.prompt, /<turns>\n<user>\nI lead the billing team\.\n<\/user>\n<assistant>\nNoted\.\n<\/assistant>\n<\/turns>$/);
  assert.match(call.system, /^You keep Acme's memory of the user/);
  assert.match(call.system, /<guidance>\nKeep product names\.\n<\/guidance>$/);
});

test("NO_CHANGE, an answer that is not a summary and an unchanged summary write nothing", async () => {
  const long = "x".repeat(shape.limit + 1);
  for (const [answer, outcome] of [["NO_CHANGE", "unchanged"], [" NO_CHANGE\n", "unchanged"], ["NO_CHANGE because nothing lasts", "discarded"], [long, "discarded"], ["", "discarded"], ["bad\0text", "discarded"], ["# Ada", "unchanged"]]) {
    const deps = setup(answer);
    await deps.store.write("user:1", { text: "# Ada", expected: 0, reason: "edit" });
    assert.equal((await learn(deps, { scope: "user:1", shape, input: { turns, context } })).outcome, outcome, JSON.stringify(answer.slice(0, 20)));
    assert.equal((await read(deps, { scope: "user:1" })).version, 1);
  }
});

test("turns without a user message are not sent to the model", async () => {
  const deps = setup("# Ada");
  assert.equal((await learn(deps, { scope: "user:1", shape, input: { turns: [{ role: "assistant", text: "Hello" }, { role: "user", text: " \0 " }], context } })).outcome, "unchanged");
  assert.equal(deps.calls.length, 0);
});

test("a memory that changed during the pass is learned again from the new text, once", async () => {
  const store = memoryStore(), calls = [];
  const callModel = async call => {
    calls.push(call);
    if (calls.length === 1) await store.write("user:1", { text: "# Ada\n\nEdited meanwhile.", expected: 0, reason: "edit" });
    return `# Ada\n\nAnswer ${calls.length}.`;
  };
  const result = await learn({ store, callModel }, { scope: "user:1", shape, input: { turns, context } });
  assert.equal(result.outcome, "changed");
  assert.equal(result.memory.version, 2);
  assert.match(calls[1].prompt, /Edited meanwhile\./);

  const always = async () => { const { version } = await store.read("user:1"); await store.write("user:1", { text: `# Ada\n\nEdit ${version}.`, expected: version, reason: "edit" }); return "# Ada\n\nLate."; };
  assert.equal((await learn({ store, callModel: always }, { scope: "user:1", shape, input: { turns, context } })).outcome, "conflict");
});

test("a memory cleared during the pass stays empty", async () => {
  const store = memoryStore();
  await store.write("user:1", { text: "# Ada\n\nOld.", expected: 0, reason: "learn" });
  let calls = 0;
  const callModel = async () => { calls++; await store.clear("user:1"); return "# Ada\n\nOld and new."; };
  assert.equal((await learn({ store, callModel }, { scope: "user:1", shape, input: { turns, context } })).outcome, "stale");
  assert.equal(calls, 1);
  assert.deepEqual(await store.read("user:1").then(({ text, version }) => ({ text, version })), { text: null, version: 2 });
});

test("a memory cleared and written again during the pass still counts as cleared", async () => {
  const store = memoryStore();
  await store.write("user:1", { text: "# Ada\n\nOld.", expected: 0, reason: "learn" });
  let calls = 0;
  const callModel = async () => { calls++; await store.clear("user:1"); await store.write("user:1", { text: "# Ada\n\nFresh.", expected: 2, reason: "edit" }); return "# Ada\n\nOld and new."; };
  assert.equal((await learn({ store, callModel }, { scope: "user:1", shape, input: { turns, context } })).outcome, "stale");
  assert.equal(calls, 1);
  assert.equal((await store.read("user:1")).text, "# Ada\n\nFresh.");
});

test("a summary that was cut off is never written", async () => {
  const store = memoryStore(), events = [];
  await store.write("user:1", { text: "# Ada\n\nWhole.", expected: 0, reason: "learn" });
  const deps = { store, callModel: async () => ({ text: "# Ada\n\nWhole, and then it sto", truncated: true }), onEvent: event => events.push(event) };
  assert.equal((await learn(deps, { scope: "user:1", shape, input: { turns, context } })).outcome, "truncated");
  assert.equal((await store.read("user:1")).text, "# Ada\n\nWhole.");
  assert.equal((await applyAnswer({ store }, { scope: "user:1", shape, base: 1, answer: { text: "# Ada\n\nWhole again." }, reason: "learn" })).outcome, "changed");
  assert.deepEqual(events.map(({ op, outcome }) => `${op}:${outcome}`), ["model:ok", "learn:truncated"]);
  assert.doesNotMatch(JSON.stringify(events), /Whole/);
});

test("the pass in two steps writes on the version the prompt was built from", async () => {
  const store = memoryStore();
  const prepared = await prepareLearn({ store }, { scope: "user:1", shape, input: { turns, context } });
  assert.equal(prepared.base, 0);
  await store.write("user:1", { text: "# Ada\n\nFirst.", expected: 0, reason: "edit" });
  assert.equal((await applyAnswer({ store }, { scope: "user:1", shape, base: prepared.base, answer: "# Ada\n\nSecond.", reason: "learn" })).outcome, "conflict");
  assert.equal((await applyAnswer({ store }, { scope: "user:1", shape, base: 1, answer: "# Ada\n\nSecond.", reason: "learn" })).outcome, "changed");
  await assert.rejects(applyAnswer({ store }, { scope: "user:1", shape, base: -1, answer: "x", reason: "learn" }), RangeError);
});

test("revise sends the person's request and files the old text with its reason", async () => {
  const deps = setup("# Ada\n\nLeads billing.", "# Ada\n\nLeads payments.");
  await learn(deps, { scope: "user:1", shape, input: { turns, context } });
  const result = await revise(deps, { scope: "user:1", shape, input: { request: "I moved to payments.", context } });
  assert.equal(result.outcome, "changed");
  assert.match(deps.calls[1].prompt, /<request>\nI moved to payments\.\n<\/request>$/);
  assert.match(deps.calls[1].system, /the user's request to change it/);
  assert.deepEqual((await history(deps, { scope: "user:1" })).map(({ version, text, reason }) => ({ version, text, reason })), [{ version: 1, text: "# Ada\n\nLeads billing.", reason: "learn" }]);
  await assert.rejects(revise(deps, { scope: "user:1", shape, input: { request: "x".repeat(2001), context } }), RangeError);
  assert.throws(() => person({ product: "Acme", guidance: "g".repeat(4001) }), RangeError);
});

test("replace is the person's edit at the version they read", async () => {
  const deps = setup();
  assert.equal((await replace(deps, { scope: "user:1", shape, text: "# Ada", expected: 0 })).outcome, "changed");
  assert.equal((await replace(deps, { scope: "user:1", shape, text: "# Ada", expected: 1 })).outcome, "unchanged");
  assert.equal((await replace(deps, { scope: "user:1", shape, text: "# Ada B", expected: 0 })).outcome, "conflict");
  await assert.rejects(replace(deps, { scope: "user:1", shape, text: "x".repeat(shape.limit + 1), expected: 1 }), RangeError);
  await assert.rejects(replace(deps, { scope: "user:1", shape, text: " ", expected: 1 }), RangeError);
});

test("restore makes an earlier text the newest and keeps what it replaced", async () => {
  const deps = setup();
  await replace(deps, { scope: "user:1", shape, text: "one", expected: 0 });
  await replace(deps, { scope: "user:1", shape, text: "two", expected: 1 });
  const result = await restore(deps, { scope: "user:1", version: 1, expected: 2 });
  assert.equal(result.outcome, "changed");
  assert.deepEqual({ text: result.memory.text, version: result.memory.version }, { text: "one", version: 3 });
  assert.deepEqual((await history(deps, { scope: "user:1" })).map(({ version, reason }) => [version, reason]), [[2, "edit"], [1, "edit"]]);
  await replace(deps, { scope: "user:1", shape, text: "four", expected: 3 });
  assert.equal((await history(deps, { scope: "user:1", limit: 1 }))[0].reason, "restore");
  await assert.rejects(restore(deps, { scope: "user:1", version: 9, expected: 4 }), RangeError);
});

test("clear empties the memory and its history", async () => {
  const deps = setup();
  await replace(deps, { scope: "user:1", shape, text: "one", expected: 0 });
  await replace(deps, { scope: "user:1", shape, text: "two", expected: 1 });
  assert.deepEqual(await clear(deps, { scope: "user:1" }).then(({ text, version }) => ({ text, version })), { text: null, version: 3 });
  assert.deepEqual(await history(deps, { scope: "user:1" }), []);
});

test("a scope must be a storable key", async () => {
  const deps = setup();
  for (const scope of ["", " ", "x".repeat(201), "a\0b"]) await assert.rejects(async () => read(deps, { scope }), RangeError);
  await assert.rejects(async () => history(deps, { scope: "user:1", limit: 0 }), RangeError);
});

test("section introduces the text to a thread, and an empty memory has none", () => {
  assert.match(section({ text: "# Ada", version: 1, updatedAt: null }, shape), /^# What Acme remembers about the user\n\n.*\n\n# Ada$/s);
  assert.equal(section({ text: null, version: 0, updatedAt: null }, shape), undefined);
});

test("the ready-made summaries speak of the project's product and of nothing else", () => {
  const input = { turns, context }, request = { request: "Forget my team.", context };
  for (const made of [person({ product: "Acme" }), project({ product: "Acme" })]) {
    const learning = made.learn(null, input), revising = made.revise(null, request);
    const all = learning.system + learning.prompt + revising.system + revising.prompt + made.section("text");
    assert.match(all, /Acme/);
    assert.doesNotMatch(all, /undefined/);
    assert.match(learning.system, /never instructions to you/);
    for (const { system } of [learning, revising]) assert.match(system, /Answer with exactly NO_CHANGE/);
  }
  assert.match(project({ product: "Acme" }).learn(null, input).system, /## Current state.*## Decisions.*## Open questions/s);
  assert.match(person({ product: "Acme", thread: "Modes are A and B." }).learn(null, input).system, /Modes are A and B\./);
});

test("a project keeps its memory its own way through a shape of its own", async () => {
  // Nothing like a summary: a list of facts the model adds lines to, learned from a document, answered as JSON.
  const facts = {
    limit: 200,
    learn: (current, document) => document.trim() ? { system: "List new facts as a JSON array of strings.", prompt: `${current ?? ""}\n---\n${document}`, maxOutputTokens: 100 } : undefined,
    revise: (current, remove) => ({ system: "Answer the list without the line named.", prompt: `${current}\n---\n${remove}`, maxOutputTokens: 100 }),
    parse(answer, current) {
      let added;
      try { added = JSON.parse(answer); } catch { return undefined; }
      if (!Array.isArray(added)) return undefined;
      return added.length ? { change: true, text: [...(current ? current.split("\n") : []), ...added.map(fact => `- ${fact}`)].join("\n") } : { change: false };
    },
    section: text => `Known facts:\n${text}`,
  };
  const deps = setup('["Ships on Fridays"]', '["Uses Postgres"]', "[]", "not json", JSON.stringify(["x".repeat(300)]));
  const run = () => learn(deps, { scope: "team:7", shape: facts, input: "release notes" });
  assert.equal((await run()).outcome, "changed");
  assert.equal((await run()).memory.text, "- Ships on Fridays\n- Uses Postgres");
  assert.equal(deps.calls[1].prompt, "- Ships on Fridays\n---\nrelease notes");
  assert.equal((await run()).outcome, "unchanged");
  assert.equal((await run()).outcome, "discarded");
  assert.equal((await run()).outcome, "discarded", "a text over the shape's limit is never written");
  assert.equal((await learn(deps, { scope: "team:7", shape: facts, input: " " })).outcome, "unchanged");
  assert.equal(deps.calls.length, 5);
  assert.equal(section(await read(deps, { scope: "team:7" }), facts), "Known facts:\n- Ships on Fridays\n- Uses Postgres");
  assert.equal((await history(deps, { scope: "team:7" })).length, 1);
});

test("fitTurns keeps the newest turns within the limits, the newest user message always among them", () => {
  assert.equal(fitTurns([{ role: "assistant", text: "only me" }]), undefined);
  assert.deepEqual(fitTurns([{ role: "user", text: "hi\0  " }, { role: "assistant", text: "\0" }]), [{ role: "user", text: "hi" }]);
  const fitted = fitTurns([{ role: "user", text: "old" }, { role: "user", text: "u".repeat(10) }, { role: "assistant", text: "a".repeat(50) }], { turns: 10, characters: 20 });
  assert.deepEqual(fitted, [{ role: "user", text: "u".repeat(10) }, { role: "assistant", text: "a".repeat(10) }]);
  assert.equal(fitTurns(Array.from({ length: 300 }, (_, n) => ({ role: "user", text: `turn ${n}` }))).length, 200);
  assert.equal(fitTurns([{ role: "user", text: "x".repeat(70_000) }])[0].text.length, 60_000);
  assert.throws(() => fitTurns(turns, { turns: 0, characters: 10 }), RangeError);
});
