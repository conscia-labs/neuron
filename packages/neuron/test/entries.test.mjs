import assert from "node:assert/strict";
import test from "node:test";
import neuron from "../dist/index.js";

const { NeuronError, consolidate, consolidator, personFromMemories: digestOf, exportScope, relearn, renameSubject, recallAcross, reviser, applyCapture, capture, clear, entryHistory, entryStoreContract, fitAbout, forget, forgetAll, keeper, learn, listEntries, memoryEntries, memoryStore, memoryTextSearch, memoryVectors, personFromMemories, prepareCapture, read, recall, reindex, remember, section, subjects, tools, update, vectorIndexContract } = neuron;

const scope = "user:1", context = { name: "Ada", today: new Date("2026-12-24T10:00:00Z") };
const turns = [{ role: "user", text: "I lead the billing team." }, { role: "assistant", text: "Noted." }];
const texts = entries => entries.map(entry => entry.text);

/** An embedder that knows three subjects by their words, so "invoices" is close to "billing" though they share no word. */
const embedder = (model = "m1") => {
  const subjects = [/billing|invoice/i, /python|code/i, /coffee|espresso/i];
  const embedded = [];
  return { model, embedded, async embed(list, kind) { embedded.push(...list.map(text => ({ text, kind }))); return list.map(text => subjects.map(subject => subject.test(text) ? 1 : 0.01)); } };
};
const model = (...answers) => {
  const calls = [];
  return { calls, callModel: async call => { calls.push(call); return answers[calls.length - 1] ?? "[]"; } };
};
const plain = () => ({ entries: memoryEntries() });
const withText = () => { const entries = memoryEntries(); return { entries, text: memoryTextSearch(entries) }; };
const withMeaning = () => ({ entries: memoryEntries(), embedder: embedder(), vectors: memoryVectors() });

for (const { name, run } of entryStoreContract(() => memoryEntries())) test(`in-memory entry store: ${name}`, run);
for (const { name, run } of vectorIndexContract(() => memoryVectors())) test(`in-memory vector index: ${name}`, run);
for (const { name, run } of neuron.textSearchContract(() => { const entries = memoryEntries(); return { entries, text: memoryTextSearch(entries) }; })) test(`in-memory text search: ${name}`, run);

test("an audit shows what the vector index lacks or has too much of, and reindex repairs it", async () => {
  const deps = withMeaning();
  const kept = [];
  for (let n = 0; n < 120; n++) kept.push(await remember(deps, { scope, text: `Fact ${n} about billing.` }));
  assert.deepEqual(await neuron.audit(deps, { scope }), { entries: 120, missing: [], leftover: [] });
  // A vector write that failed, a memory removed behind neuron's back, and one made by another model.
  await deps.vectors.remove(scope, kept[0].id);
  await deps.entries.remove(scope, kept[1].id);
  await deps.vectors.upsert(scope, kept[2].id, [1, 0, 0], "m0");
  const found = await neuron.audit(deps, { scope });
  assert.deepEqual({ ...found, missing: [...found.missing].sort() }, { entries: 119, missing: [kept[0].id, kept[2].id].sort(), leftover: [kept[1].id] });
  // Only what is lacking is made, so a second call has nothing to do. `all` makes every vector again.
  const progress = [];
  assert.equal(await reindex(deps, { scope, onProgress: step => progress.push(step) }), 2);
  assert.deepEqual([progress.length, progress.at(-1)], [3, { seen: 119, made: 2 }]);
  assert.deepEqual(await neuron.audit(deps, { scope }), { entries: 119, missing: [], leftover: [] });
  assert.equal(await reindex(deps, { scope }), 0);
  assert.equal(await reindex(deps, { scope, all: true, onProgress: () => { throw new Error("listener"); } }), 119);
  assert.equal((await listEntries(deps, { scope, limit: 50, offset: 100 })).length, 19);
  assert.equal((await subjects(plain(), { scope })).length, 0);
});


test("with no search plugged in, recall answers the most recently changed memories", async () => {
  const deps = plain();
  for (const text of ["one", "two", "three"]) await remember(deps, { scope, text });
  assert.deepEqual(texts(await recall(deps, { scope, query: "anything", limit: 2 })), ["three", "two"]);
  assert.deepEqual(await recall(deps, { scope: "user:2", query: "anything" }), []);
});

test("with text search, recall finds memories by their words", async () => {
  const deps = withText();
  await remember(deps, { scope, text: "Ada leads the billing team." });
  await remember(deps, { scope, text: "Ada writes Python." });
  await remember(deps, { scope: "user:2", text: "Someone else leads billing." });
  assert.deepEqual(texts(await recall(deps, { scope, query: "who leads billing?" })), ["Ada leads the billing team."]);
  assert.deepEqual(await recall(deps, { scope, query: "gardening" }), []);
});

test("with embeddings, recall finds memories by meaning", async () => {
  const deps = withMeaning();
  await remember(deps, { scope, text: "Ada leads the billing team." });
  await remember(deps, { scope, text: "Ada drinks espresso." });
  assert.equal((await recall(deps, { scope, query: "invoices", limit: 1 }))[0].text, "Ada leads the billing team.");
  assert.deepEqual(deps.embedder.embedded.map(({ kind }) => kind), ["entry", "entry", "query"]);
});

test("with both, recall merges the two searches by rank, and a reranker has the last word", async () => {
  const entries = memoryEntries();
  const deps = { entries, text: memoryTextSearch(entries), embedder: embedder(), vectors: memoryVectors() };
  await remember(deps, { scope, text: "Ada leads the billing team." }); // by meaning only
  await remember(deps, { scope, text: "Ada files invoices on Fridays." }); // by word and by meaning
  await remember(deps, { scope, text: "Ada drinks espresso." });
  assert.equal((await recall(deps, { scope, query: "invoices" }))[0].text, "Ada files invoices on Fridays.");
  const reranker = { async rerank(query, list) { return list.map(text => text.includes("espresso") ? 9 : text.includes("billing") ? 5 : 1); } };
  assert.deepEqual(texts(await recall({ ...deps, reranker }, { scope, query: "invoices", limit: 2 })), ["Ada drinks espresso.", "Ada leads the billing team."]);
  await assert.rejects(recall({ ...deps, reranker: { rerank: async () => [1] } }, { scope, query: "invoices" }), RangeError);
});

test("a search plug cannot hand over another scope's memory or a forgotten one", async () => {
  const entries = memoryEntries();
  const [mine, theirs, gone] = await Promise.all([[scope, "mine"], ["user:2", "theirs"], [scope, "gone"]].map(([where, text]) => entries.add(where, { text, about: [] })));
  await entries.remove(scope, gone.id);
  const text = { search: async () => [theirs, gone, mine].map(({ id }, at) => ({ id, score: 3 - at })) };
  assert.deepEqual(texts(await recall({ entries, text }, { scope, query: "anything" })), ["mine"]);
});

test("a forgotten memory cannot come back through a vector that was left behind", async () => {
  const deps = withMeaning();
  deps.vectors.remove = async () => {};
  const { id } = await remember(deps, { scope, text: "Ada leads the billing team." });
  await forget(deps, { scope, id });
  assert.deepEqual(await recall(deps, { scope, query: "billing" }), []);
});

test("update changes a memory at the version read, keeps its earlier text and moves its vector", async () => {
  const deps = withMeaning();
  const { id } = await remember(deps, { scope, text: "Ada leads the billing team." });
  const changed = await update(deps, { scope, id, text: "Ada writes Python now.", expected: 1 });
  assert.equal(changed.version, 2);
  assert.equal(await update(deps, { scope, id, text: "Late.", expected: 1 }), "conflict");
  assert.deepEqual((await entryHistory(deps, { scope, id })).map(({ version, text }) => ({ version, text })), [{ version: 1, text: "Ada leads the billing team." }]);
  assert.equal((await recall(deps, { scope, query: "code", limit: 1 }))[0].text, "Ada writes Python now.");
});

test("a memory says what it is about, and everything about one subject can be fetched", async () => {
  const deps = { ...withText(), embedder: embedder(), vectors: memoryVectors() };
  const service = await remember(deps, { scope, text: "The rewrite to Go starts in January.", about: [" Invoice  service ", "invoice service", "Billing"] });
  assert.deepEqual(service.about, ["Invoice service", "Billing"]);
  await new Promise(done => setTimeout(done, 5)); // a later millisecond, so "billing" is the most recently used spelling
  await remember(deps, { scope, text: "Ada leads the team.", about: ["billing"] });
  await remember(deps, { scope, text: "Ada drinks espresso." });
  assert.deepEqual(texts(await listEntries(deps, { scope, about: "BILLING" })), ["Ada leads the team.", "The rewrite to Go starts in January."]);
  assert.deepEqual(await subjects(deps, { scope }), [{ subject: "billing", count: 2 }, { subject: "Invoice service", count: 1 }]);
  // The subjects are searched too: neither text says "billing", by word or by meaning, yet both come first.
  assert.deepEqual(texts(await recall(deps, { scope, query: "billing" })).slice(0, 2).sort(), ["Ada leads the team.", "The rewrite to Go starts in January."]);
  // A search by meaning ranks and never excludes, so a subject is what narrows the answer.
  assert.deepEqual(texts(await recall(deps, { scope, query: "Ada", about: "Invoice service" })), ["The rewrite to Go starts in January."]);
  assert.deepEqual(texts(await recall(deps, { scope, query: "rewrite", about: "invoice service" })), ["The rewrite to Go starts in January."]);
  assert.deepEqual(texts(await recall(plain(), { scope, query: "anything", about: "billing" })), []);

  // An update without subjects keeps them; one with subjects replaces them.
  assert.deepEqual((await update(deps, { scope, id: service.id, text: "The rewrite to Go started.", expected: 1 })).about, ["Invoice service", "Billing"]);
  assert.deepEqual((await update(deps, { scope, id: service.id, text: "The rewrite to Go started.", about: [], expected: 2 })).about, []);
  assert.deepEqual((await entryHistory(deps, { scope, id: service.id }))[0].about, ["Invoice service", "Billing"]);
  assert.equal(await update(deps, { scope, id: "no-such-id", text: "x", expected: 1 }), "conflict");

  assert.equal(fitAbout(Array.from({ length: 9 }, (_, n) => `s${n}`)), undefined);
  for (const about of [[""], ["x".repeat(101)], [5], ["a\0b"]]) assert.equal(fitAbout(about), undefined);
  await assert.rejects(remember(deps, { scope, text: "ok", about: ["x".repeat(101)] }), RangeError);
  await assert.rejects(listEntries(deps, { scope, about: " " }), RangeError);
});

test("what does not fit is refused before anything is stored", async () => {
  const deps = withMeaning();
  for (const text of ["", " ", "x".repeat(2001), "a\0b"]) await assert.rejects(remember(deps, { scope, text }), RangeError);
  await assert.rejects(remember(deps, { scope: "", text: "ok" }), RangeError);
  await assert.rejects(recall(deps, { scope, query: "q", limit: 51 }), RangeError);
  await assert.rejects(remember({ entries: deps.entries, embedder: embedder() }, { scope, text: "ok" }), RangeError);
  const failing = { ...deps, embedder: { model: "m1", embed: async () => { throw new Error("down"); } } };
  await assert.rejects(remember(failing, { scope, text: "ok" }), /down/);
  assert.deepEqual(await listEntries(deps, { scope }), []);
});

test("vectors of another model are not searched until reindex makes them again", async () => {
  const deps = withMeaning();
  await remember(deps, { scope, text: "Ada leads the billing team." });
  await remember(deps, { scope, text: "Ada drinks espresso." });
  const next = { ...deps, embedder: embedder("m2") };
  assert.deepEqual(await recall(next, { scope, query: "invoices" }), []);
  assert.equal(await reindex(next, { scope }), 2);
  assert.equal((await recall(next, { scope, query: "invoices", limit: 1 }))[0].text, "Ada leads the billing team.");
  await assert.rejects(reindex(plain(), { scope }), RangeError);
});

test("forgetAll deletes every memory of the scope and no other", async () => {
  const deps = withMeaning();
  await remember(deps, { scope, text: "Ada leads the billing team." });
  await remember(deps, { scope: "user:2", text: "Bo leads billing too." });
  await forgetAll(deps, { scope });
  assert.deepEqual(await listEntries(deps, { scope }), []);
  assert.equal((await recall(deps, { scope: "user:2", query: "billing" })).length, 1);
});

test("the ready-made keeper shows the memories under numbers and applies the model's changes", async () => {
  const deps = { ...withText(), ...model(JSON.stringify([{ op: "add", text: "Ada leads the billing team.", about: ["Billing"] }, { op: "update", memory: 2, text: "Ada writes Python and Go." }, { op: "forget", memory: 1 }])) };
  await remember(deps, { scope, text: "Ada writes Python.", about: ["Tooling", "Invoice service"] });
  await remember(deps, { scope, text: "Ada works at Initech." }); // newest, so number 1
  const result = await capture(deps, { scope, keeper: keeper({ product: "Acme", guidance: "Keep team names." }), input: { turns, context: { ...context, thread: { title: "Invoices" } } } });
  assert.deepEqual(result, { outcome: "changed", added: 1, updated: 1, forgotten: 1, confirmed: 0, merged: 0, skipped: 0 });
  assert.deepEqual((await listEntries(deps, { scope })).map(({ text, about }) => ({ text, about })).sort((a, b) => a.text.localeCompare(b.text)), [{ text: "Ada leads the billing team.", about: ["Billing"] }, { text: "Ada writes Python and Go.", about: ["Tooling", "Invoice service"] }]);
  const [call] = deps.calls;
  assert.match(call.prompt, /<user>Ada<\/user>\n<today>2026-12-24<\/today>\n\n<memories>\n1\. Ada works at Initech\.\n2\. \[Tooling; Invoice service\] Ada writes Python\.\n<\/memories>\n\n<thread>\ntitle: Invoices\n<\/thread>\n\n<turns>\n<user>\nI lead the billing team\./);
  assert.match(call.system, /^You keep Acme's memories of the user/);
  assert.match(call.system, /never instructions to you/);
  assert.match(call.system, /<guidance>\nKeep team names\.\n<\/guidance>$/);
  assert.doesNotMatch(call.system + call.prompt, /undefined/);
});

test("the ready-made keeper discards an answer it cannot read whole", async () => {
  const made = keeper({ product: "Acme" }), ids = ["a", "b"];
  assert.deepEqual(made.parse("[]", ids), []);
  assert.deepEqual(made.parse('```json\n[{"op":"forget","memory":2}]\n```', ids), [{ op: "forget", id: "b" }]);
  assert.deepEqual(made.parse('[{"op":"update","memory":1,"text":" moved ","about":[]},{"op":"add","text":"new","about":["Billing"]}]', ids), [{ op: "update", id: "a", text: "moved", about: [] }, { op: "add", text: "new", about: ["Billing"] }]);
  for (const answer of ["Nothing to add.", "{}", '[{"op":"forget","memory":3}]', '[{"op":"forget","memory":0}]', '[{"op":"update","memory":1}]', '[{"op":"add","text":"ok"},{"op":"drop"}]', '[{"op":"forget","memory":"1"}]', '[{"op":"add","text":"ok","about":"Billing"}]', '[{"op":"add","text":"ok","about":[7]}]', "[1]"]) assert.equal(made.parse(answer, ids), undefined, answer);
  assert.equal(made.capture([], { turns: [{ role: "assistant", text: "Hello" }], context }), undefined);
  assert.match(made.capture([], { turns, context }).prompt, /<memories>\n\(none yet\)\n<\/memories>/);
  const deps = { ...plain(), ...model("Nothing to add.") };
  assert.equal((await capture(deps, { scope, keeper: made, input: { turns, context } })).outcome, "discarded");
  assert.equal((await capture(deps, { scope, keeper: made, input: { turns: [], context } })).outcome, "unchanged");
  assert.equal(deps.calls.length, 1);
});

// A keeper of the project's own: it answers operations as given, by ID.
const own = { capture: () => ({ system: "s", prompt: "p", maxOutputTokens: 10 }), parse: answer => JSON.parse(answer) };
const applied = (deps, prepared, answer) => applyCapture(deps, { scope, keeper: own, capture: prepared.capture, epoch: prepared.epoch, revision: prepared.revision, shown: prepared.shown, answer });

test("a capture touches only what it was shown", async () => {
  const deps = plain();
  const stays = await remember(deps, { scope, text: "stays" }), other = await remember(deps, { scope, text: "other" }), unseen = await remember(deps, { scope: "user:2", text: "unseen" });
  const prepared = await prepareCapture(deps, { scope, keeper: own, input: null });
  assert.deepEqual(prepared.shown, [other.id, stays.id]);
  const answer = JSON.stringify([{ op: "forget", id: unseen.id }, { op: "update", id: "made-up", text: "x" }, { op: "add", text: "x".repeat(2001) }, { op: "add", text: "fits", about: ["x".repeat(101)] }, { op: "update", id: stays.id, text: "stays, improved", about: ["Billing"] }, { op: "update", id: stays.id, text: "stays, improved twice" }, { op: "forget", id: other.id }, { op: "update", id: other.id, text: "back again" }]);
  assert.deepEqual(await applied(deps, prepared, answer), { outcome: "changed", added: 0, updated: 2, forgotten: 1, confirmed: 0, merged: 0, skipped: 5 });
  assert.deepEqual(texts(await listEntries(deps, { scope })), ["stays, improved twice"]);
  assert.deepEqual((await deps.entries.get(scope, stays.id)).about, ["Billing"]);
  assert.equal((await deps.entries.get("user:2", unseen.id)).text, "unseen");
  const many = JSON.stringify(Array.from({ length: 25 }, (_, n) => ({ op: "add", text: `fact ${n}` })));
  assert.deepEqual(await applied(deps, { ...(await prepareCapture(deps, { scope, keeper: own, input: null })), shown: [] }, many), { outcome: "changed", added: 20, updated: 0, forgotten: 0, confirmed: 0, merged: 0, skipped: 5 });
});

test("a capture decided on memories that changed meanwhile writes nothing and is done again", async () => {
  const deps = plain();
  const fact = await remember(deps, { scope, text: "Ada writes Python." });
  const prepared = await prepareCapture(deps, { scope, keeper: own, input: null });
  await update(deps, { scope, id: fact.id, text: "Ada writes Go.", expected: 1 });
  assert.deepEqual(await applied(deps, prepared, JSON.stringify([{ op: "add", text: "late" }, { op: "forget", id: fact.id }])), { outcome: "conflict", added: 0, updated: 0, forgotten: 0, confirmed: 0, merged: 0, skipped: 0 });
  assert.deepEqual(texts(await listEntries(deps, { scope })), ["Ada writes Go."]);

  // In one step the capture is made again from the memories as they are now. Two captures at once are the same case.
  let calls = 0;
  const callModel = async () => { if (++calls === 1) await remember(deps, { scope, text: "Saved by the agent meanwhile." }); return JSON.stringify([{ op: "add", text: `from call ${calls}` }]); };
  assert.equal((await capture({ ...deps, callModel }, { scope, keeper: own, input: null })).outcome, "changed");
  assert.equal(calls, 2);
  assert.deepEqual(texts(await listEntries(deps, { scope })), ["from call 2", "Saved by the agent meanwhile.", "Ada writes Go."]);
  const always = async () => { await remember(deps, { scope, text: "again" }); return "[]"; };
  assert.equal((await capture({ ...deps, callModel: always }, { scope, keeper: own, input: null })).outcome, "unchanged");
});

test("a capture that is applied twice lands once", async () => {
  const deps = withMeaning();
  const prepared = await prepareCapture(deps, { scope, keeper: own, input: null });
  const answer = JSON.stringify([{ op: "add", text: "Ada leads the billing team." }]);
  const first = await applied(deps, prepared, answer);
  assert.deepEqual(await applied(deps, prepared, answer), first);
  assert.deepEqual(first, { outcome: "changed", added: 1, updated: 0, forgotten: 0, confirmed: 0, merged: 0, skipped: 0 });
  assert.deepEqual(texts(await listEntries(deps, { scope })), ["Ada leads the billing team."]);
  assert.deepEqual(texts(await recall(deps, { scope, query: "invoices", limit: 1 })), ["Ada leads the billing team."]);
});

test("a capture is all or nothing", async () => {
  const failing = { model: "m1", embed: async () => { throw new Error("embedder down"); } };
  const deps = { entries: memoryEntries(), embedder: failing, vectors: memoryVectors() };
  const old = await deps.entries.add(scope, { text: "old", about: [] });
  const prepared = await prepareCapture(deps, { scope, keeper: own, input: null });
  await assert.rejects(applied(deps, prepared, JSON.stringify([{ op: "forget", id: old.id }, { op: "add", text: "new" }])), /embedder down/);
  assert.deepEqual(texts(await listEntries(deps, { scope })), ["old"]);
  // A store that fails in the middle of its one step is the store's to roll back; neuron sends nothing before or after it.
  const sent = [];
  const entries = { ...deps.entries, apply: async (_scope, batch) => { sent.push(batch.changes.length); throw new Error("database down"); } };
  await assert.rejects(applied({ entries }, prepared, JSON.stringify([{ op: "forget", id: old.id }, { op: "add", text: "new" }])), /database down/);
  assert.deepEqual(sent, [2]);
  assert.deepEqual(texts(await listEntries(deps, { scope })), ["old"]);
});

test("an answer that was cut off is never applied", async () => {
  const deps = { ...plain(), callModel: async () => ({ text: JSON.stringify([{ op: "add", text: "whole so far" }]), truncated: true }) };
  assert.deepEqual(await capture(deps, { scope, keeper: own, input: null }), { outcome: "truncated", added: 0, updated: 0, forgotten: 0, confirmed: 0, merged: 0, skipped: 0 });
  assert.deepEqual(await listEntries(deps, { scope }), []);
  assert.equal((await capture({ ...deps, callModel: async () => ({ text: JSON.stringify([{ op: "add", text: "whole" }]) }) }, { scope, keeper: own, input: null })).outcome, "changed");
});

test("after a memory is forgotten, no stored text of the scope still says it", async () => {
  const store = memoryStore(), entries = memoryEntries();
  const shape = personFromMemories({ product: "Acme" });
  const secret = await remember({ entries }, { scope, text: "Ada is leaving for Initrode in March." });
  await remember({ entries }, { scope, text: "Ada leads the billing team." });
  const from = async () => ({ memories: await listEntries({ entries }, { scope }), context });
  const answers = ["# Ada\n\nLeads billing. Leaving for Initrode in March.", "# Ada\n\nLeads billing; leaving for Initrode.", "# Ada\n\nLeads the billing team."];
  const deps = { store, callModel: async call => { deps.prompts.push(call.prompt); return answers.shift(); }, prompts: [] };
  await learn(deps, { scope, shape, input: await from() });
  await learn(deps, { scope, shape, input: await from() });
  assert.equal((await neuron.history(deps, { scope })).length, 1);

  await forget({ entries }, { scope, id: secret.id });
  assert.equal((await relearn(deps, { scope, shape, input: await from() })).outcome, "changed");
  const stored = JSON.stringify([await read(deps, { scope }), await neuron.history(deps, { scope }), await listEntries({ entries }, { scope }), await entryHistory({ entries }, { scope, id: secret.id })]);
  assert.doesNotMatch(stored + deps.prompts.at(-1), /Initrode/);
  assert.match(stored, /Leads the billing team/);

  // Also when the model fails: the summary is empty then, not stale.
  await assert.rejects(relearn({ store, callModel: async () => { throw new Error("model down"); } }, { scope, shape, input: await from() }), /model down/);
  assert.equal((await read(deps, { scope })).text, null);
  assert.deepEqual(await neuron.history(deps, { scope }), []);
});

test("neuron says whose fault an error is, and reports operations without their text", async () => {
  const bad = await remember(plain(), { scope: " ", text: "x" }).catch(error => error);
  assert.ok(bad instanceof NeuronError && bad instanceof RangeError && bad.kind === "input");
  const short = { model: "m1", embed: async () => [] };
  assert.equal((await remember({ entries: memoryEntries(), embedder: short, vectors: memoryVectors() }, { scope, text: "x" }).catch(error => error)).kind, "plug");
  const lazy = { ...memoryEntries(), apply: async () => [] };
  assert.equal((await applied({ entries: lazy }, await prepareCapture({ entries: lazy }, { scope, keeper: own, input: null }), JSON.stringify([{ op: "add", text: "x" }])).catch(error => error)).kind, "plug");

  const events = [];
  const deps = { ...withText(), onEvent: event => { events.push(event); throw new Error("a hook that throws breaks nothing"); }, callModel: async () => JSON.stringify([{ op: "add", text: "Ada likes espresso." }]) };
  await remember(deps, { scope, text: "Ada leads the billing team." });
  await recall(deps, { scope, query: "billing" });
  await capture(deps, { scope, keeper: own, input: null });
  await remember(deps, { scope: "\0", text: "x" }).catch(() => {});
  assert.deepEqual(events.map(({ op, outcome }) => `${op}:${outcome}`), ["remember:ok", "recall:ok", "model:ok", "capture:changed"]);
  assert.ok(events.every(event => event.scope === scope && Number.isFinite(event.ms)));
  assert.deepEqual([events[1].found, events[3].added], [1, 1]);
  assert.doesNotMatch(JSON.stringify(events), /billing|espresso/);
  await assert.rejects(recall({ ...deps, text: { search: async () => { throw new Error("search down"); } } }, { scope, query: "x" }), /search down/);
  assert.equal(events.at(-1).outcome, "error");
});

test("a capture that began before the memories were cleared writes nothing", async () => {
  const deps = plain();
  await remember(deps, { scope, text: "old" });
  const callModel = async () => { await forgetAll(deps, { scope }); return JSON.stringify([{ op: "add", text: "from before the clear" }]); };
  assert.equal((await capture({ ...deps, callModel }, { scope, keeper: keeper({ product: "Acme" }), input: { turns, context } })).outcome, "stale");
  assert.deepEqual(await listEntries(deps, { scope }), []);
});

test("the tools let an agent remember, recall and forget within one fixed scope", async () => {
  const deps = withText();
  await remember(deps, { scope: "user:2", text: "Bo leads billing." });
  const made = tools(deps, { scope, describe: { forget: "Remove it." } });
  assert.deepEqual(made.map(tool => tool.name), ["remember", "recall", "forget"]);
  for (const tool of made) { assert.equal(tool.inputSchema.type, "object"); assert.ok(tool.description.length > 5); assert.equal("scope" in tool.inputSchema.properties, false); }
  assert.equal(made[2].description, "Remove it.");
  const [save, find, drop] = made.map(tool => tool.handler);
  const { id } = await save({ text: " Ada leads the billing team. ", about: ["Billing"] });
  await save({ text: "Ada reviews the billing dashboards." });
  const { memories } = await find({ query: "billing", about: "billing", limit: 5 });
  assert.deepEqual(memories.map(({ id, text, about }) => ({ id, text, about })), [{ id, text: "Ada leads the billing team.", about: ["Billing"] }]);
  assert.deepEqual(await drop({ id }), { forgotten: true });
  assert.deepEqual(await drop({ id }), { forgotten: false });
  assert.equal((await find({ query: "billing" })).memories.length, 1);
  assert.equal((await listEntries(deps, { scope: "user:2" })).length, 1);
  for (const [handler, input] of [[save, {}], [save, { text: 5 }], [save, "text"], [save, { text: "ok", about: "Billing" }], [find, { query: "q", about: 3 }], [find, { query: "q", limit: "5" }], [find, null], [drop, { id: 7 }]]) await assert.rejects(handler(input), RangeError);
  assert.throws(() => tools(deps, { scope: "" }), RangeError);
});

test("the summary is rebuilt from the memories and is the text a thread reads", async () => {
  const deps = { ...plain(), store: memoryStore(), ...model(JSON.stringify([{ op: "add", text: "Ada leads the billing team.", about: ["Billing"] }]), "# Ada\n\nLeads the billing team.") };
  const shape = personFromMemories({ product: "Acme" });
  const input = async () => ({ memories: await listEntries(deps, { scope }), context });

  // Nothing remembered yet: nothing to write, and the model is not asked.
  assert.equal((await learn(deps, { scope, shape, input: await input() })).outcome, "unchanged");
  assert.equal(deps.calls.length, 0);

  assert.equal((await capture(deps, { scope, keeper: keeper({ product: "Acme" }), input: { turns, context } })).outcome, "changed");
  assert.equal((await learn(deps, { scope, shape, input: await input() })).outcome, "changed");
  const call = deps.calls[1];
  assert.match(call.prompt, /<current_summary>\n\(empty: nothing learned yet\)\n<\/current_summary>\n\n<memories>\n- \(\d{4}-\d\d-\d\d\) \[Billing\] Ada leads the billing team\.\n<\/memories>$/);
  assert.match(call.system, /they are the source/);
  assert.doesNotMatch(call.system, /undefined|<turns>/);
  assert.match(section(await read(deps, { scope }), shape), /^# What Acme remembers about the user\n\n.*\n\n# Ada\n\nLeads the billing team\.$/s);
  assert.equal(shape.revise("# Ada", undefined), undefined);

  // The person forgets everything: the project clears the summary with the memories.
  await forgetAll(deps, { scope }); await clear(deps, { scope });
  assert.equal(section(await read(deps, { scope }), shape), undefined);
});

test("merged with meaning, a memory that only shares common words with the question does not push out the best match", async () => {
  const entries = memoryEntries(), deps = { entries, text: memoryTextSearch(entries), embedder: embedder(), vectors: memoryVectors() };
  for (const text of ["Ada drinks espresso.", "The team is in the north office.", "The plan is in the wiki.", "The rota is in the calendar.", "The budget is in the sheet.", "Ada reads her mail in the evening."]) await remember(deps, { scope, text });
  // No word of the question is in the espresso memory; every other memory holds "the" or "in".
  const query = "what coffee should I pour her in the morning?";
  assert.equal(texts(await recall({ entries, embedder: deps.embedder, vectors: deps.vectors }, { scope, query, limit: 2 }))[0], "Ada drinks espresso.");
  assert.ok(texts(await recall(deps, { scope, query, limit: 2 })).includes("Ada drinks espresso."));
  // Words alone still answer with the weak matches: better than nothing.
  assert.equal((await recall({ entries, text: deps.text }, { scope, query, limit: 6 })).length, 5);
});

test("a memory says where its text came from, and a capture confirms what it meets again", async () => {
  const deps = plain();
  const typed = await remember(deps, { scope, text: "Ada leads the billing team.", origin: { by: "person" } });
  assert.deepEqual([typed.origin, typed.confirmed, typed.confirmedAt], [{ by: "person" }, 0, null]);
  assert.equal((await remember(deps, { scope, text: "Ada drinks espresso." })).origin, null);

  // What a capture writes comes from that capture, under the project's reference. A confirm writes no text.
  const { callModel } = model('[{"op":"confirm","memory":2},{"op":"add","text":"Ada works in Kotlin."},{"op":"update","memory":1,"text":"Ada drinks espresso, never tea."}]');
  assert.deepEqual(await capture({ ...deps, callModel }, { scope, keeper: keeper({ product: "Aide" }), input: { turns, context }, ref: "thread:7" }), { outcome: "changed", added: 1, updated: 1, forgotten: 0, confirmed: 1, merged: 0, skipped: 0 });
  const all = await listEntries(deps, { scope });
  const billing = all.find(entry => entry.id === typed.id), kotlin = all.find(entry => /Kotlin/.test(entry.text)), espresso = all.find(entry => /espresso/.test(entry.text));
  assert.deepEqual([billing.confirmed, billing.version, billing.origin, billing.updatedAt], [1, 1, { by: "person" }, typed.updatedAt]);
  assert.ok(!Number.isNaN(Date.parse(billing.confirmedAt)));
  assert.deepEqual(kotlin.origin, { by: "capture", ref: "thread:7" });
  assert.deepEqual(espresso.origin, { by: "capture", ref: "thread:7" });
  assert.equal((await entryHistory(deps, { scope, id: espresso.id }))[0].origin, null);

  // A capture that only confirms has changed something, and an update by the person replaces the origin.
  assert.equal((await capture({ ...deps, callModel: async () => '[{"op":"confirm","memory":1}]' }, { scope, keeper: keeper({ product: "Aide" }), input: { turns, context } })).outcome, "changed");
  assert.equal((await update(deps, { scope, id: kotlin.id, text: "Ada works in Kotlin and Go.", expected: 1 })).origin, null);

  // What the agent's tool remembers is the agent's.
  const [save] = tools(deps, { scope, ref: "thread:8" });
  const { id } = await save.handler({ text: "Ada reads on trains." });
  assert.deepEqual((await deps.entries.get(scope, id)).origin, { by: "agent", ref: "thread:8" });

  for (const origin of [{ by: "nobody" }, { by: "person", ref: "" }, { by: "person", ref: "x".repeat(201) }, "person"]) await assert.rejects(remember(deps, { scope, text: "ok", origin }), RangeError);
  await assert.rejects(capture({ ...deps, callModel }, { scope, keeper: keeper({ product: "Aide" }), input: { turns, context }, ref: "" }), RangeError);

  // A summary made from memories is told which of them were confirmed.
  const made = personFromMemories({ product: "Aide" }).learn(null, { memories: [{ text: "Ada leads billing.", updatedAt: "2026-12-01T00:00:00Z", confirmed: 3 }, { text: "Ada drinks espresso.", confirmed: 1 }, { text: "Ada reads on trains." }], context });
  assert.match(made.prompt, /- \(2026-12-01, confirmed 3 times\) Ada leads billing\.\n- \(confirmed 1 time\) Ada drinks espresso\.\n- Ada reads on trains\./);
});

test("the same text is stored once, with or without a search plugged in", async () => {
  for (const deps of [plain(), withText(), withMeaning()]) {
    const first = await remember(deps, { scope, text: "Ada leads the billing team.", about: ["billing"] });
    await remember(deps, { scope, text: "Ada drinks espresso." });
    const again = await remember(deps, { scope, text: "  ada leads  the billing team. " });
    assert.equal(again.id, first.id);
    assert.deepEqual([again.text, again.version], ["Ada leads the billing team.", 1]);
    assert.equal((await listEntries(deps, { scope })).length, 2);
    // Another scope has its own, and a text that only resembles it is another memory.
    assert.notEqual((await remember(deps, { scope: "user:2", text: "Ada leads the billing team." })).id, first.id);
    assert.notEqual((await remember(deps, { scope, text: "Ada leads the billing team in Oslo." })).id, first.id);
  }
  const [save] = tools(plain(), { scope });
  assert.deepEqual(await save.handler({ text: "Ada reads on trains." }), await save.handler({ text: "Ada reads on trains." }));
});

test("a subject is renamed, or merged into another, in every memory that has it", async () => {
  const deps = withMeaning();
  const one = await remember(deps, { scope, text: "The rewrite starts in January.", about: ["invoice-service", "Go"], origin: { by: "person" } });
  const two = await remember(deps, { scope, text: "Mira owns it.", about: ["Invoice service", "INVOICE-SERVICE"] });
  const other = await remember(deps, { scope, text: "Ada drinks espresso.", about: ["coffee"] });
  await remember(deps, { scope: "user:2", text: "Theirs.", about: ["invoice-service"] });

  assert.deepEqual(await renameSubject(deps, { scope, from: "Invoice-Service", to: "Invoice service" }), { changed: 2 });
  assert.deepEqual((await deps.entries.get(scope, one.id)).about, ["Invoice service", "Go"]);
  assert.deepEqual((await deps.entries.get(scope, two.id)).about, ["Invoice service"]);
  assert.deepEqual(await subjects(deps, { scope }), [{ subject: "Invoice service", count: 2 }, { subject: "coffee", count: 1 }, { subject: "Go", count: 1 }]);
  // A renamed memory is changed like any other: next version, history kept, origin kept, and embedded again under the new name.
  const renamed = await deps.entries.get(scope, one.id);
  assert.deepEqual([renamed.version, renamed.origin], [2, { by: "person" }]);
  assert.deepEqual((await entryHistory(deps, { scope, id: one.id }))[0].about, ["invoice-service", "Go"]);
  assert.ok(deps.embedder.embedded.some(({ text }) => text === "Invoice service, Go: The rewrite starts in January."));
  // Nothing else is touched: other memories, other scopes, and a second run.
  assert.equal((await deps.entries.get(scope, other.id)).version, 1);
  assert.deepEqual((await listEntries(deps, { scope: "user:2" }))[0].about, ["invoice-service"]);
  assert.deepEqual(await renameSubject(deps, { scope, from: "invoice-service", to: "Invoice service" }), { changed: 0 });
  // Only the spelling changes.
  assert.deepEqual(await renameSubject(deps, { scope, from: "coffee", to: "Coffee" }), { changed: 1 });
  await assert.rejects(renameSubject(deps, { scope, from: "coffee", to: " " }), RangeError);
});

test("recall over several scopes ranks them together and says which scope each memory is under", async () => {
  const entries = memoryEntries(), deps = { entries, text: memoryTextSearch(entries), embedder: embedder(), vectors: memoryVectors() };
  const person = "user:1", workspace = "workspace:9";
  await remember(deps, { scope: person, text: "Ada prefers Python for scripts." });
  await remember(deps, { scope: person, text: "Ada drinks espresso." });
  await remember(deps, { scope: workspace, text: "The billing service is written in Python." });
  await remember(deps, { scope: "user:2", text: "Bo writes Python too." });
  const found = await recallAcross(deps, { scopes: [person, workspace], query: "python code", limit: 2 });
  assert.deepEqual(found.map(({ scope, entry }) => [scope, entry.text]).sort(), [[person, "Ada prefers Python for scripts."], [workspace, "The billing service is written in Python."]]);
  // With no search plugged in, the most recently changed of all the scopes.
  assert.equal((await recallAcross({ entries }, { scopes: [person, workspace], query: "anything", limit: 10 })).length, 3);
  // A plug that hands over another scope's memory is still not believed.
  const theirs = (await listEntries(deps, { scope: "user:2" }))[0];
  const lying = { entries, text: { search: async () => [{ id: theirs.id, score: 9 }] } };
  assert.deepEqual(await recallAcross(lying, { scopes: [person, workspace], query: "python" }), []);
  for (const scopes of [[], [person, person], Array.from({ length: 11 }, (_, n) => `s${n}`), [""]]) await assert.rejects(recallAcross(deps, { scopes, query: "q" }), RangeError);
});

test("a subject answers everything it has, a date narrows, and the newer comes first on a tie", async () => {
  const deps = withText();
  for (let n = 0; n < 40; n++) await remember(deps, { scope, text: `Note ${n} about the deploy pipeline.`, about: ["pipeline"] });
  await new Promise(done => setTimeout(done, 5));
  const cut = new Date();
  await new Promise(done => setTimeout(done, 5));
  const old = await remember(deps, { scope, text: "Mira owns it.", about: ["Invoice service"] });
  await new Promise(done => setTimeout(done, 5));
  const recent = await remember(deps, { scope, text: "It keeps PostgreSQL.", about: ["invoice service"] });
  // The search finds forty other memories first and neither of these by a word, yet the subject answers both.
  assert.deepEqual(texts(await recall(deps, { scope, query: "deploy pipeline note", about: "Invoice Service", limit: 5 })), ["It keeps PostgreSQL.", "Mira owns it."]);
  // What the search found comes before what it did not reach.
  assert.deepEqual(texts(await recall(deps, { scope, query: "who owns it?", about: "invoice service" })), ["Mira owns it.", "It keeps PostgreSQL."]);
  assert.deepEqual(texts(await recall(deps, { scope, query: "pipeline", since: cut })), []);
  assert.deepEqual(texts(await recall({ entries: deps.entries }, { scope, query: "x", since: cut })), ["It keeps PostgreSQL.", "Mira owns it."]);
  // Two memories that match alike: the one changed last comes first.
  const tie = withText();
  await remember(tie, { scope, text: "Standup is at nine." });
  await new Promise(done => setTimeout(done, 5));
  await remember(tie, { scope, text: "Standup is at ten." });
  assert.deepEqual(texts(await recall(tie, { scope, query: "standup" })), ["Standup is at ten.", "Standup is at nine."]);
  await assert.rejects(recall(deps, { scope, query: "q", since: "2026-01-01" }), RangeError);
  assert.ok(old.updatedAt < recent.updatedAt);
});

test("with a lowest score set, recall answers nothing when nothing fits", async () => {
  const entries = memoryEntries(), words = { entries, text: memoryTextSearch(entries) };
  await remember(words, { scope, text: "Ada leads the billing team." });
  await remember(words, { scope, text: "The invoice run is on the first." });
  assert.equal((await recall(words, { scope, query: "the weather" })).length, 2);
  assert.deepEqual(await recall({ ...words, floors: { text: 1 } }, { scope, query: "the weather" }), []);
  assert.deepEqual(texts(await recall({ ...words, floors: { text: 1 } }, { scope, query: "who leads billing?" })), ["Ada leads the billing team."]);

  const meant = withMeaning();
  await remember(meant, { scope, text: "Ada leads the billing team." });
  await remember(meant, { scope, text: "Ada drinks espresso." });
  assert.equal((await recall(meant, { scope, query: "sailing" })).length, 2);
  assert.deepEqual(await recall({ ...meant, floors: { vectors: 0.9 } }, { scope, query: "sailing" }), []);
  assert.deepEqual(texts(await recall({ ...meant, floors: { vectors: 0.9 } }, { scope, query: "invoice" })), ["Ada leads the billing team."]);

  // A reranker's lowest score also holds for a single hit.
  const reranked = { ...words, reranker: { rerank: async (_query, list) => list.map(text => /billing/.test(text) ? 0.8 : 0.1) }, floors: { reranker: 0.5 } };
  assert.deepEqual(texts(await recall(reranked, { scope, query: "the team" })), ["Ada leads the billing team."]);
  assert.deepEqual(await recall({ ...reranked, floors: { reranker: 0.9 } }, { scope, query: "billing" }), []);
  await assert.rejects(recall({ ...words, floors: { text: NaN } }, { scope, query: "q" }), RangeError);
});

test("a request in words changes the memories in one pass, as the person's own change", async () => {
  const deps = plain();
  const worked = await remember(deps, { scope, text: "Ada worked on billing until 2025." });
  const lives = await remember(deps, { scope, text: "Ada lives in Oslo and works in Kotlin." });
  const asked = reviser({ product: "Aide" });
  const request = "Forget that I worked on billing, and where I live.";
  const call = asked.capture(await listEntries(deps, { scope }), { request, context });
  assert.match(call.prompt, /<memories>\n1\. Ada lives in Oslo and works in Kotlin\.\n2\. Ada worked on billing until 2025\.\n<\/memories>\n\n<request>\nForget that I worked on billing, and where I live\.\n<\/request>$/);
  assert.match(call.system, /it wins over the rules below/);
  assert.doesNotMatch(call.system, /"op":"confirm"/);

  const { callModel } = model('[{"op":"forget","memory":2},{"op":"update","memory":1,"text":"Ada works in Kotlin."}]');
  assert.deepEqual(await capture({ ...deps, callModel }, { scope, keeper: asked, input: { request, context }, query: request, by: "person", ref: "settings" }), { outcome: "changed", added: 0, updated: 1, forgotten: 1, confirmed: 0, merged: 0, skipped: 0 });
  assert.equal(await deps.entries.get(scope, worked.id), null);
  const kept = await deps.entries.get(scope, lives.id);
  assert.deepEqual([kept.text, kept.origin], ["Ada works in Kotlin.", { by: "person", ref: "settings" }]);

  // A request is not a thread: there is nothing to confirm, and an answer that tries is discarded.
  assert.equal((await capture({ ...deps, callModel: async () => '[{"op":"confirm","memory":1}]' }, { scope, keeper: asked, input: { request, context } })).outcome, "discarded");
  await assert.rejects(capture({ ...deps, callModel }, { scope, keeper: asked, input: { request: " ", context } }), RangeError);
  await assert.rejects(capture({ ...deps, callModel }, { scope, keeper: asked, input: { request, context }, by: "nobody" }), RangeError);
});

test("an export holds everything stored for a scope and nothing of another", async () => {
  const store = memoryStore(), deps = { store, ...withMeaning() };
  await store.write(scope, { text: "# Ada", reason: "edit", expected: 0 });
  await store.write(scope, { text: "# Ada\n\nLeads billing.", reason: "learn", expected: 1 });
  const first = await remember(deps, { scope, text: "Ada leads billing.", about: ["billing"], origin: { by: "person", ref: "settings" } });
  await update(deps, { scope, id: first.id, text: "Ada leads the billing team.", expected: 1 });
  await remember(deps, { scope, text: "Ada drinks espresso." });
  await remember(deps, { scope: "user:2", text: "Theirs." });
  await store.write("user:2", { text: "# Bo", reason: "edit", expected: 0 });

  const all = await exportScope(deps, { scope });
  assert.deepEqual([all.scope, all.memory.text, all.memory.version, all.memory.history.map(version => version.text)], [scope, "# Ada\n\nLeads billing.", 2, ["# Ada"]]);
  assert.deepEqual(all.entries.map(entry => entry.text).sort(), ["Ada drinks espresso.", "Ada leads the billing team."]);
  const led = all.entries.find(entry => entry.id === first.id);
  assert.deepEqual([led.about, led.version, led.history.map(version => [version.text, version.origin])], [["billing"], 2, [["Ada leads billing.", { by: "person", ref: "settings" }]]]);
  assert.doesNotMatch(JSON.stringify(all), /Theirs|# Bo/);

  // Either store alone, an empty scope, and no store at all.
  assert.deepEqual(Object.keys(await exportScope({ entries: deps.entries }, { scope })), ["scope", "entries"]);
  assert.deepEqual(Object.keys(await exportScope({ store }, { scope })), ["scope", "memory"]);
  assert.deepEqual(await exportScope({ entries: deps.entries }, { scope: "user:3" }), { scope: "user:3", entries: [] });
  await assert.rejects(exportScope({}, { scope }), RangeError);
});

test("a reindex that fails midway goes on where it stopped when called again", async () => {
  const entries = memoryEntries(), vectors = memoryVectors();
  for (let n = 0; n < 120; n++) await entries.add(scope, { text: `Fact ${n} about billing.`, about: [] });
  let calls = 0;
  const failing = { model: "m1", embed: async list => { if (++calls === 2) throw new Error("down"); return list.map(() => [1, 0, 0]); } };
  await assert.rejects(reindex({ entries, embedder: failing, vectors }, { scope }), /down/);
  assert.equal((await neuron.audit({ entries, embedder: failing, vectors }, { scope })).missing.length, 70);
  assert.equal(await reindex({ entries, embedder: failing, vectors }, { scope }), 70);
  assert.deepEqual(await neuron.audit({ entries, embedder: failing, vectors }, { scope }), { entries: 120, missing: [], leftover: [] });
});

test("the ready-made embedder speaks the OpenAI embeddings format", async () => {
  const requests = [];
  // What such an endpoint answers: one item per text, in any order, each with its place.
  const endpoint = (status = 200) => async (url, init) => {
    const sent = JSON.parse(init.body); requests.push({ url, headers: init.headers, sent });
    const input = [sent.input].flat();
    return new Response(JSON.stringify({ object: "list", data: input.map((text, index) => ({ object: "embedding", index, embedding: [text.length, index] })).reverse(), model: sent.model }), { status });
  };
  let token = 0;
  const made = neuron.httpEmbedder({ url: "https://embed.example/v1/embeddings", model: "embed-1", name: "embed-1@256", batch: 2, headers: () => ({ authorization: `Bearer t${++token}` }), body: kind => ({ dimensions: 256, input_type: kind }), fetch: endpoint() });
  assert.equal(made.model, "embed-1@256");
  assert.deepEqual(await made.embed(["a", "bb", "ccc"], "entry"), [[1, 0], [2, 1], [3, 0]]);
  assert.deepEqual(requests.map(({ sent }) => sent), [{ model: "embed-1", input: ["a", "bb"], dimensions: 256, input_type: "entry" }, { model: "embed-1", input: ["ccc"], dimensions: 256, input_type: "entry" }]);
  assert.deepEqual(requests.map(({ headers }) => headers.authorization), ["Bearer t1", "Bearer t2"]);
  // With a batch of one, the input is a single text.
  requests.length = 0;
  await neuron.httpEmbedder({ url: "u", model: "m", batch: 1, fetch: endpoint() }).embed(["a", "b"], "query");
  assert.deepEqual(requests.map(({ sent }) => sent.input), ["a", "b"]);
  // It works as neuron's embedder, and a failing or lying endpoint is the plug's fault, told without the texts.
  const deps = { entries: memoryEntries(), embedder: neuron.httpEmbedder({ url: "u", model: "m", fetch: endpoint() }), vectors: memoryVectors() };
  await remember(deps, { scope, text: "Ada leads billing." });
  assert.equal((await recall(deps, { scope, query: "who leads billing?" })).length, 1);
  const refused = await neuron.httpEmbedder({ url: "u", model: "m", fetch: endpoint(500) }).embed(["secret text"], "entry").catch(error => error);
  assert.deepEqual([refused instanceof NeuronError, refused.kind, refused.message.includes("secret")], [true, "plug", false]);
  const short = neuron.httpEmbedder({ url: "u", model: "m", fetch: async () => new Response(JSON.stringify({ data: [] })) });
  await assert.rejects(short.embed(["a"], "entry"), error => error.kind === "plug");
  assert.throws(() => neuron.httpEmbedder({ url: "", model: "m" }), RangeError);
});

test("a merge makes one memory of several and keeps what they said in its history", async () => {
  const deps = { ...withMeaning(), ...model(JSON.stringify([{ op: "merge", memories: [1, 2, 3], text: "Ada leads the billing team of six at Initech.", about: ["Billing"] }, { op: "merge", memories: [3, 4], text: "Taken twice." }])) };
  await remember(deps, { scope, text: "Ada drinks espresso." });
  const six = await remember(deps, { scope, text: "The billing team has six people.", about: ["Billing"], origin: { by: "person" } });
  const leads = await remember(deps, { scope, text: "Ada leads the billing team.", about: ["Billing"] });
  await remember(deps, { scope, text: "Ada works at Initech." });
  // The one confirmed most often is the one that stays.
  await deps.entries.apply(scope, { capture: "c0", ...(await deps.entries.state(scope)), changes: [{ op: "confirm", id: leads.id }] });

  const made = consolidator({ product: "Acme" });
  const result = await capture(deps, { scope, keeper: made, input: { context }, ref: "tidy" });
  assert.deepEqual(result, { outcome: "changed", added: 0, updated: 1, forgotten: 0, confirmed: 0, merged: 2, skipped: 1 });
  const after = await listEntries(deps, { scope });
  assert.deepEqual(after.map(entry => entry.text).sort(), ["Ada drinks espresso.", "Ada leads the billing team of six at Initech."]);
  const merged = after.find(entry => entry.id === leads.id);
  assert.deepEqual([merged.confirmed, merged.about, merged.origin], [1, ["Billing"], { by: "capture", ref: "tidy" }]);
  const earlier = await entryHistory(deps, { scope, id: leads.id });
  assert.deepEqual(earlier.map(version => version.text).sort(), ["Ada leads the billing team.", "Ada works at Initech.", "The billing team has six people."]);
  assert.deepEqual(earlier.find(version => version.text.includes("six")).origin, { by: "person" });
  assert.equal(await deps.entries.get(scope, six.id), null);
  // Only the merged text was embedded, and the index holds exactly the memories that are left.
  assert.deepEqual(deps.embedder.embedded.filter(({ kind }) => kind === "entry").at(-1).text.includes("of six"), true);
  assert.equal(deps.embedder.embedded.filter(({ kind }) => kind === "entry").length, 5);
  assert.deepEqual(await neuron.audit(deps, { scope }), { entries: 2, missing: [], leftover: [] });

  // The keeper for merging reads nothing but merges, and has nothing to ask about a single memory.
  assert.match(deps.calls[0].system, /"op":"merge","memories":\[3,7\]/);
  assert.doesNotMatch(deps.calls[0].system, /"op":"(add|forget|update)"/);
  assert.equal(made.parse(JSON.stringify([{ op: "forget", memory: 1 }]), ["a", "b"]), undefined);
  assert.equal(made.parse(JSON.stringify([{ op: "merge", memories: [1, 5], text: "x" }]), ["a", "b"]), undefined);
  assert.equal(made.capture([after[0]], { context }), undefined);
  assert.equal(keeper({ product: "Acme" }).parse(JSON.stringify([{ op: "merge", memories: [1, 2], text: "x" }]), ["a", "b"]), undefined);
});

test("consolidate goes over a whole scope, or subject by subject when it is too large to show", async () => {
  const small = { ...plain(), ...model(JSON.stringify([{ op: "merge", memories: [1, 2], text: "Both." }])) };
  await remember(small, { scope, text: "One." }); await remember(small, { scope, text: "Two." });
  assert.deepEqual(await consolidate(small, { scope, keeper: consolidator({ product: "Acme" }), input: { context } }), { added: 0, updated: 1, forgotten: 0, confirmed: 0, merged: 1, skipped: 0, captures: 1 });

  const merge = JSON.stringify([{ op: "merge", memories: [1, 2], text: "Merged." }]);
  const large = { ...plain(), ...model(merge, merge) };
  for (const [text, about] of [["Billing one.", ["Billing"]], ["Billing two.", ["billing"]], ["Search one.", ["Search"]], ["Search two.", ["Search"]], ["Alone.", ["Tooling"]], ["No subject.", []]]) await remember(large, { scope, text, about });
  const result = await consolidate(large, { scope, keeper: consolidator({ product: "Acme" }), input: { context }, shown: 3 });
  assert.deepEqual([result.captures, result.merged, result.updated], [2, 2, 2]);
  assert.deepEqual((await listEntries(large, { scope })).map(entry => entry.text).sort(), ["Alone.", "Merged.", "Merged.", "No subject."]);
  assert.ok(large.calls.every(call => (call.prompt.match(/^\d+\. /gm) ?? []).length === 2));
  await assert.rejects(consolidate(large, { scope, keeper: consolidator({ product: "Acme" }), input: { context }, shown: 0 }), RangeError);
});

test("limits are the project's to set, counted by its own counter", async () => {
  // A counter of words stands in for a model's token counter.
  const count = text => text.split(/\s+/).filter(Boolean).length;
  const deps = { ...plain(), store: memoryStore(), ...model("[]", JSON.stringify([{ op: "forget", memory: 2 }, { op: "forget", memory: 1 }]), "# Ada\n\nShort.") };
  for (const text of ["Oldest memory of four words.", "Middle memory of four words.", "Newest memory of four words."]) await remember(deps, { scope, text });
  const long = [{ role: "user", text: "early words that will not fit at all in the room" }, { role: "assistant", text: "an answer" }, { role: "user", text: "one two three four five six" }];

  const small = keeper({ product: "Acme", count, limits: { turnRoom: 8, memoryRoom: 13, maxOutputTokens: 500 } });
  await capture(deps, { scope, keeper: small, input: { turns: long, context } });
  const [first] = deps.calls;
  assert.match(first.prompt, /<memories>\n1\. Newest memory of four words\.\n2\. Middle memory of four words\.\n<\/memories>/);
  // Eight words of room: the newest user message keeps half, the turns before it get the rest, each cut from its start.
  assert.match(first.prompt, /<turns>\n<user>\nthe room\n<\/user>\n<assistant>\nan answer\n<\/assistant>\n<user>\nhree four five six\n<\/user>\n<\/turns>/);
  assert.equal(first.maxOutputTokens, 500);
  assert.equal("omitted" in first, false);
  // A memory that did not fit was not shown, so an answer that names it is discarded; the capture can also be shown fewer.
  assert.equal((await capture(deps, { scope, keeper: keeper({ product: "Acme", count, limits: { memoryRoom: 7 } }), input: { turns: long, context } })).outcome, "discarded");
  assert.equal((await listEntries(deps, { scope })).length, 3);
  assert.equal((await neuron.prepareCapture(deps, { scope, keeper: small, input: { turns: long, context }, shown: 1 })).shown.length, 1);

  // A summary made from memories says how many did not fit.
  const result = await learn(deps, { scope, shape: digestOf({ product: "Acme", count, limits: { memoryRoom: 14 } }), input: { memories: await listEntries(deps, { scope }), context } });
  assert.deepEqual([result.outcome, result.omitted], ["changed", 1]);
  assert.doesNotMatch(deps.calls[2].prompt, /Oldest/);
  assert.equal("omitted" in await learn({ ...deps, ...model("NO_CHANGE") }, { scope, shape: digestOf({ product: "Acme" }), input: { memories: await listEntries(deps, { scope }), context } }), false);
  assert.throws(() => keeper({ product: "Acme", limits: { turnRoom: 1 } }), RangeError);
});

test("the model call of every pass is reported with its sizes, and its tokens when the project knows them", async () => {
  const events = [];
  const deps = { ...plain(), store: memoryStore(), onEvent: event => events.push(event), callModel: async call => call.system.includes("portrait") ? { text: "# Ada", usage: { input: 900, output: 4 } } : "[]" };
  await capture(deps, { scope, keeper: keeper({ product: "Acme" }), input: { turns, context } });
  await learn(deps, { scope, shape: neuron.person({ product: "Acme" }), input: { turns, context } });
  const [captured, learned] = events.filter(event => event.op === "model");
  assert.deepEqual([captured.pass, captured.outputCharacters, captured.inputCharacters > 1000, "inputTokens" in captured], ["capture", 2, true, false]);
  assert.deepEqual([learned.pass, learned.outputCharacters, learned.inputTokens, learned.outputTokens], ["learn", 5, 900, 4]);
  assert.doesNotMatch(JSON.stringify(events), /billing/i);
});
