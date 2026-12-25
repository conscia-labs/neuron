// Runs every example and guide with a scripted model, so what the documentation shows keeps working.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
// The packages from an ES module, by name.
import { applyAnswer, capture, learn, listEntries, memoryEntries, memoryStore, prepareLearn, read, remember, revise, section, storeContract } from "@conscia-labs/neuron";
import { postgresEntries } from "@conscia-labs/neuron-postgres";
import { sqliteEntries } from "@conscia-labs/neuron-sqlite";
import { app } from "../api-postgres/server.mjs";
import { chat } from "../cli-chat/chat.mjs";
import { fromDocument } from "../guides/keeper.mjs";
import { decisions } from "../guides/shape.mjs";
import { fileStore } from "../guides/store.mjs";
import { memoryTools } from "../guides/tools.mjs";

const folder = mkdtempSync(join(tmpdir(), "neuron-examples-"));
const scope = "user:1";
/** A model that answers what the test scripted, by what the call asks for. */
const scripted = answers => async call => { for (const [part, answer] of answers) if (call.system.includes(part)) return answer; return "I see."; };

test("the packages import by name from an ES module and from CommonJS", () => {
  const cjs = createRequire(import.meta.url)("./imports.cjs");
  assert.equal(cjs.remember, remember); // one copy of the library, whichever way it is imported
  assert.equal(cjs.memoryEntries, memoryEntries);
  assert.deepEqual([typeof cjs.sqliteEntries, typeof cjs.postgresEntries, cjs.sqliteEntries === sqliteEntries, cjs.postgresEntries === postgresEntries], ["function", "function", true, true]);
  assert.match(readFileSync(cjs.migrations, "utf8"), /create table/i);
});

test("guide: a shape of your own keeps a list the model only adds to", async () => {
  const shape = decisions();
  const deps = { store: memoryStore(), callModel: scripted([["new meeting notes", "- Ship on Friday, because the freeze starts Monday."], ["a request to change it", "- Ship on Thursday, because the freeze starts Monday."]]) };
  assert.equal((await learn(deps, { scope, shape, input: { notes: "We agreed to ship on Friday." } })).outcome, "changed");
  deps.callModel = scripted([["new meeting notes", "- Use PostgreSQL."]]);
  await learn(deps, { scope, shape, input: { notes: "PostgreSQL it is." } });
  assert.equal((await read(deps, { scope })).text, "- Ship on Friday, because the freeze starts Monday.\n- Use PostgreSQL.");
  // The same pass in two steps, for a model call made elsewhere; an answer in another form is discarded.
  const { base, ...call } = await prepareLearn(deps, { scope, shape, input: { notes: "More." } });
  assert.match(call.prompt, /- Use PostgreSQL\./);
  assert.equal((await applyAnswer(deps, { scope, shape, base, answer: "Sure! Here are the decisions.", reason: "learn" })).outcome, "discarded");
  assert.equal((await learn({ ...deps, callModel: async () => "NONE" }, { scope, shape, input: { notes: "Small talk." } })).outcome, "unchanged");
  assert.equal((await learn(deps, { scope, shape, input: { notes: " " } })).outcome, "unchanged");
  // A request rewrites the list.
  deps.callModel = scripted([["a request to change it", "- Ship on Thursday, because the freeze starts Monday.\n- Use PostgreSQL."]]);
  await revise(deps, { scope, shape, input: { request: "We ship on Thursday now." } });
  const memory = await read(deps, { scope });
  assert.deepEqual([memory.text, memory.version], ["- Ship on Thursday, because the freeze starts Monday.\n- Use PostgreSQL.", 3]);
  assert.match(section(memory, shape), /^# Decisions so far/);
});

test("guide: a keeper of your own captures from a document", async () => {
  const deps = { entries: memoryEntries(), callModel: scripted([["lasting facts of a document", "ADD: The service runs in two regions.\nFORGET: 1"]]) };
  await remember(deps, { scope, text: "The service runs in one region." });
  const done = await capture(deps, { scope, keeper: fromDocument(), input: { title: "Runbook", body: "We now run in two regions." }, ref: "runbook" });
  assert.deepEqual([done.outcome, done.added, done.forgotten], ["changed", 1, 1]);
  const [entry] = await listEntries(deps, { scope });
  assert.deepEqual([entry.text, entry.origin], ["The service runs in two regions.", { by: "capture", ref: "runbook" }]);
  assert.equal((await capture({ ...deps, callModel: async () => "FORGET: 9" }, { scope, keeper: fromDocument(), input: { title: "x", body: "y" } })).outcome, "discarded");
});

for (const { name, run } of storeContract(() => fileStore(join(folder, `${crypto.randomUUID()}.json`)))) test(`guide: a store of your own passes the contract: ${name}`, run);

test("guide: the tools run the calls a model makes, under a scope the model cannot choose", async () => {
  const deps = { entries: memoryEntries() };
  const { definitions, run } = memoryTools(deps, { scope, thread: "t1" });
  assert.deepEqual(definitions.map(tool => [tool.type, tool.function.name, tool.function.parameters.type]), [["function", "remember", "object"], ["function", "recall", "object"], ["function", "forget", "object"]]);
  assert.ok(definitions.every(tool => !JSON.stringify(tool.function.parameters).includes("scope")));
  const { id } = JSON.parse(await run({ name: "remember", arguments: JSON.stringify({ text: "Ada leads the billing team.", about: ["Billing"] }) }));
  assert.deepEqual((await listEntries(deps, { scope })).map(entry => entry.origin), [{ by: "agent", ref: "t1" }]);
  assert.deepEqual(JSON.parse(await run({ name: "recall", arguments: JSON.stringify({ query: "billing" }) })).memories.map(memory => memory.id), [id]);
  assert.match(await run({ name: "remember", arguments: "{}" }), /"error"/);
  assert.match(await run({ name: "remember", arguments: "not json" }), /"error"/);
  assert.match(await run({ name: "drop_everything", arguments: "{}" }), /there is no tool/);
  assert.deepEqual(JSON.parse(await run({ name: "forget", arguments: JSON.stringify({ id }) })), { forgotten: true });
});

test("example: the command-line chat remembers across runs, and forgets on request", async () => {
  const file = join(folder, "chat.db"), printed = [];
  const model = scripted([
    ["You keep Example chat's memories of the user: separate short notes, each one lasting fact about the user or their work, which Example chat looks up in later threads and which the user can read and remove. You get the user's name, today's date, the memories Example chat has now, each under a number, and the latest turns", JSON.stringify([{ op: "add", text: "Ada leads the billing team.", about: ["Billing"] }])],
    ["the user's request to change them", JSON.stringify([{ op: "forget", memory: 1 }])],
    ["one written summary of who they are", "# Ada\n\nAda leads the billing team."],
  ]);
  await chat({ file, callModel: model, lines: ["I lead the billing team.", "/quit"], print: text => printed.push(text), name: "Ada" });
  // A second run on the same file: the summary and the memory that fits are in the prompt.
  const prompts = [];
  await chat({ file, callModel: async call => { prompts.push(call.system); return call.system.includes("JSON array") ? "[]" : "Billing."; }, lines: ["Which team is billing?", "/memories"], print: text => printed.push(text), name: "Ada" });
  assert.match(prompts[0], /You are a helpful assistant[\s\S]*# What Example chat remembers about the user[\s\S]*# Ada[\s\S]*Memories that may fit this message:\n- Ada leads the billing team\./);
  assert.deepEqual(printed, ["I see.", "Billing.", "- Ada leads the billing team."]);
  // Forgetting clears the summary too: with no memories left there is nothing to rebuild it from.
  printed.length = 0;
  await chat({ file, callModel: model, lines: ["/change forget where I work", "/memories"], print: text => printed.push(text), name: "Ada" });
  assert.deepEqual(printed, ["(added 0, updated 0, forgot 1)"]);
  const { DatabaseSync } = await import("node:sqlite");
  assert.doesNotMatch(JSON.stringify(new DatabaseSync(file).prepare("select * from neuron_memories").all()), /billing/i);
});

const url = process.env.NEURON_TEST_POSTGRES;
test("example: the API on PostgreSQL captures, lists, recalls, exports and forgets", { skip: url ? false : "set NEURON_TEST_POSTGRES to a PostgreSQL URL to run this" }, async () => {
  const schema = `neuron_example_${process.pid}`;
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
  await pool.query(`create schema ${schema}`);
  const migrations = new URL("../node_modules/@conscia-labs/neuron-postgres/migrations/", import.meta.url);
  for (const file of ["001_init.sql", "002_origin.sql"]) await pool.query(readFileSync(new URL(file, migrations), "utf8"));
  const log = console.log; console.log = () => {};
  const server = createServer(app({ pool, callModel: scripted([["latest turns", JSON.stringify([{ op: "add", text: "Ada leads the billing team.", about: ["Billing"] }])], ["request to change them", JSON.stringify([{ op: "update", memory: 1, text: "Ada leads the search team.", about: ["Search"] }])]]) })).listen(0);
  const call = async (method, path, body) => { const response = await fetch(`http://localhost:${server.address().port}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }); return [response.status, await response.json()]; };
  try {
    assert.deepEqual((await call("POST", "/users/1/turns", { turns: [{ role: "user", text: "I lead the billing team." }], thread: "t1" }))[1].added, 1);
    const [, [memory]] = await call("GET", "/users/1/memories?about=billing");
    assert.deepEqual([memory.text, memory.origin], ["Ada leads the billing team.", { by: "capture", ref: "t1" }]);
    assert.deepEqual((await call("GET", "/users/1/recall?q=billing"))[1].map(entry => entry.id), [memory.id]);
    assert.deepEqual((await call("GET", "/users/2/memories"))[1], []); // another person sees nothing
    assert.equal((await call("POST", "/users/1/changes", { request: "I moved to the search team." }))[1].updated, 1);
    const [, exported] = await call("GET", "/users/1/export");
    assert.deepEqual([exported.entries[0].text, exported.entries[0].origin.by, exported.entries[0].history[0].text], ["Ada leads the search team.", "person", "Ada leads the billing team."]);
    assert.equal((await call("GET", "/users/1/recall"))[0], 400); // an empty query is the caller's mistake
    assert.equal((await call("POST", "/users/1/turns", { turns: "no" }))[0], 400);
    assert.equal((await call("GET", "/nothing"))[0], 404);
    assert.deepEqual(await call("DELETE", `/users/1/memories/${memory.id}`), [200, { forgotten: true }]);
    assert.deepEqual((await call("GET", "/users/1/memories"))[1], []);
  } finally {
    console.log = log; server.close();
    await pool.query(`drop schema ${schema} cascade`); await pool.end();
  }
});
