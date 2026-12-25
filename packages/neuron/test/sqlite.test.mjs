import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import neuron from "../dist/index.js";
import plug from "../dist/sqlite/index.js";

const fresh = () => { const db = new DatabaseSync(":memory:"); db.exec(plug.schema); return db; };

for (const { name, run } of neuron.storeContract(() => plug.sqliteStore(fresh()))) test(`summary store: ${name}`, run);
for (const { name, run } of neuron.entryStoreContract(() => plug.sqliteEntries(fresh()))) test(`entry store: ${name}`, run);
for (const { name, run } of neuron.textSearchContract(() => { const db = fresh(); return { entries: plug.sqliteEntries(db), text: plug.sqliteTextSearch(db) }; })) test(`text search: ${name}`, run);

test("the stores keep only as many earlier texts as asked, and the schema can be run again", async () => {
  const db = fresh();
  db.exec(plug.schema);
  const store = plug.sqliteStore(db, { keep: 2 }), entries = plug.sqliteEntries(db, { keep: 2 });
  const { id } = await entries.add("s", { text: "text 0", about: [] });
  for (let version = 0; version < 5; version++) {
    await store.write("s", { text: `text ${version}`, expected: version, reason: "edit" });
    await entries.update("s", id, { text: `text ${version + 1}`, about: [], expected: version + 1 });
  }
  assert.deepEqual((await store.history("s", 10)).map(entry => entry.version), [4, 3]);
  assert.deepEqual((await entries.history("s", id, 10)).map(entry => entry.version), [5, 4]);
});

test("a capture that fails midway leaves nothing behind", async () => {
  const db = fresh(), entries = plug.sqliteEntries(db), text = plug.sqliteTextSearch(db);
  const kept = await entries.add("s", { text: "kept", about: [] });
  const state = await entries.state("s");
  // The third change cannot be stored, so the first two must not be either.
  await assert.rejects(entries.apply("s", { capture: "c1", ...state, changes: [{ op: "add", text: "new", about: [] }, { op: "remove", id: kept.id }, { op: "add", text: null, about: [] }] }));
  assert.deepEqual((await entries.list("s", { limit: 10 })).map(entry => entry.text), ["kept"]);
  assert.deepEqual(await entries.state("s"), state);
  assert.equal((await text.search("s", "new kept", 10)).length, 1);
  assert.equal((await entries.apply("s", { capture: "c1", ...state, changes: [{ op: "add", text: "new", about: [] }] })).length, 1);
});

test("memories are still there, and found, after the file is opened again", async () => {
  const folder = mkdtempSync(join(tmpdir(), "neuron-sqlite-"));
  try {
    const open = () => { const db = new DatabaseSync(join(folder, "memory.db")); db.exec(plug.schema); return db; };
    let db = open();
    const own = { capture: () => ({ system: "s", prompt: "p", maxOutputTokens: 10 }), parse: answer => JSON.parse(answer) };
    const deps = () => ({ store: plug.sqliteStore(db), entries: plug.sqliteEntries(db), text: plug.sqliteTextSearch(db), callModel: async () => JSON.stringify([{ op: "add", text: "Ada leads the billing team.", about: ["Payments"] }]) });
    assert.deepEqual(await neuron.capture(deps(), { scope: "user:1", keeper: own, input: null }), { outcome: "changed", added: 1, updated: 0, forgotten: 0, confirmed: 0, merged: 0, skipped: 0 });
    assert.equal((await neuron.replace(deps(), { scope: "user:1", shape: neuron.person({ product: "Acme" }), text: "# Ada", expected: 0 })).outcome, "changed");
    db.close();
    db = open();
    assert.deepEqual((await neuron.recall(deps(), { scope: "user:1", query: "who leads billing?" })).map(entry => entry.text), ["Ada leads the billing team."]);
    assert.deepEqual(await neuron.recall(deps(), { scope: "user:2", query: "billing" }), []);
    assert.deepEqual(await neuron.subjects(deps(), { scope: "user:1" }), [{ subject: "Payments", count: 1 }]);
    assert.equal((await neuron.read(deps(), { scope: "user:1" })).text, "# Ada");
    db.close();
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
