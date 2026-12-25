import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import pg from "pg";
import neuron from "neuron";
import plug from "../dist/index.js";

// Runs against the database in NEURON_TEST_POSTGRES, in a schema of its own that it drops when done.
const url = process.env.NEURON_TEST_POSTGRES;
if (!url && process.env.CI) throw new Error("NEURON_TEST_POSTGRES is not set: CI must run these against a real PostgreSQL");

if (!url) test("neuron-postgres", { skip: "set NEURON_TEST_POSTGRES to a PostgreSQL URL to run these" }, () => {});
else {
  const schema = `neuron_test_${process.pid}`;
  const pool = new pg.Pool({ connectionString: url, max: 12, options: `-c search_path=${schema}` });
  test.before(async () => {
    await pool.query(`create schema ${schema}`);
    for (const file of ["001_init.sql", "002_origin.sql"]) await pool.query(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  });
  test.after(async () => { await pool.query(`drop schema ${schema} cascade`); await pool.end(); });
  const empty = () => pool.query("truncate neuron_memories, neuron_memory_versions, neuron_scopes, neuron_entries, neuron_entry_versions, neuron_captures");

  for (const { name, run } of neuron.storeContract(async () => { await empty(); return plug.postgresStore(pool); })) test(`summary store: ${name}`, run);
  for (const { name, run } of neuron.entryStoreContract(async () => { await empty(); return plug.postgresEntries(pool); })) test(`entry store: ${name}`, run);
  for (const { name, run } of neuron.textSearchContract(async () => { await empty(); return { entries: plug.postgresEntries(pool), text: plug.postgresTextSearch(pool) }; })) test(`text search: ${name}`, run);

  test("the stores keep only as many earlier texts as asked", async () => {
    await empty();
    const store = plug.postgresStore(pool, { keep: 2 }), entries = plug.postgresEntries(pool, { keep: 2 });
    const { id } = await entries.add("s", { text: "text 0", about: [] });
    for (let version = 0; version < 5; version++) {
      await store.write("s", { text: `text ${version}`, expected: version, reason: "edit" });
      await entries.update("s", id, { text: `text ${version + 1}`, about: [], expected: version + 1 });
    }
    assert.deepEqual((await store.history("s", 10)).map(entry => entry.version), [4, 3]);
    assert.deepEqual((await entries.history("s", id, 10)).map(entry => entry.version), [5, 4]);
  });

  test("a capture that fails midway leaves nothing behind", async () => {
    await empty();
    const entries = plug.postgresEntries(pool);
    const kept = await entries.add("s", { text: "kept", about: [] });
    const state = await entries.state("s");
    // The third change cannot be stored, so the first two must not be either.
    await assert.rejects(entries.apply("s", { capture: "c1", ...state, changes: [{ op: "add", text: "new", about: [] }, { op: "remove", id: kept.id }, { op: "add", text: "bad\0text", about: [] }] }));
    assert.deepEqual((await entries.list("s", { limit: 10 })).map(entry => entry.text), ["kept"]);
    assert.deepEqual(await entries.state("s"), state);
    assert.deepEqual((await entries.apply("s", { capture: "c1", ...state, changes: [{ op: "add", text: "new", about: [] }] })).length, 1);
  });

  test("neuron's own passes work on these stores, with a word's other forms when a language is set", async () => {
    await empty();
    const entries = plug.postgresEntries(pool, { language: "english" });
    const deps = { store: plug.postgresStore(pool), entries, text: plug.postgresTextSearch(pool, { language: "english" }), callModel: async () => JSON.stringify([{ op: "add", text: "Ada leads the billing team.", about: ["Payments"] }]) };
    const own = { capture: () => ({ system: "s", prompt: "p", maxOutputTokens: 10 }), parse: answer => JSON.parse(answer) };
    assert.deepEqual(await neuron.capture(deps, { scope: "user:1", keeper: own, input: null }), { outcome: "changed", added: 1, updated: 0, forgotten: 0, confirmed: 0, skipped: 0 });
    assert.deepEqual((await neuron.recall(deps, { scope: "user:1", query: "who is leading teams?" })).map(entry => entry.text), ["Ada leads the billing team."]);
    assert.deepEqual(await neuron.recall(deps, { scope: "user:2", query: "billing" }), []);
    assert.deepEqual(await neuron.subjects(deps, { scope: "user:1" }), [{ subject: "Payments", count: 1 }]);
    const shape = neuron.person({ product: "Acme" });
    assert.equal((await neuron.replace(deps, { scope: "user:1", shape, text: "# Ada", expected: 0 })).outcome, "changed");
    assert.equal((await neuron.read(deps, { scope: "user:1" })).text, "# Ada");
  });
}
