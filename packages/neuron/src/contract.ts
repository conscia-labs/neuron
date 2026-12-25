import type { EntryStore, TextSearch, VectorIndex } from "./entries";
import type { NeuronStore } from "./types";

const expect = (ok: boolean, message: string) => { if (!ok) throw new Error(`store contract: ${message}`); };

/**
 * What every store must do, as cases a project runs against its own store with its own test runner:
 *
 *     for (const { name, run } of storeContract(() => myStore())) test(name, run);
 *
 * `make` answers a store with nothing in it. The cases use scopes that start with "contract:".
 */
export function storeContract(make: () => NeuronStore | Promise<NeuronStore>): { name: string; run: () => Promise<void> }[] {
  const a = "contract:a", b = "contract:b";
  const written = async (store: NeuronStore, scope: string, text: string, expected: number) => {
    const memory = await store.write(scope, { text, expected, reason: "learn" });
    if (memory === "conflict") throw new Error(`store contract: a write at version ${expected} was refused`);
    return memory;
  };
  return [
    { name: "a scope nothing was written to reads empty at version 0", async run() {
      const store = await make();
      const memory = await store.read(a);
      expect(memory.text === null && memory.version === 0 && memory.updatedAt === null && memory.clearedAt === 0, "expected { text: null, version: 0, updatedAt: null, clearedAt: 0 }");
      expect((await store.history(a, 10)).length === 0, "expected no history");
    } },
    { name: "a write at the stored version lands and the version goes up by one", async run() {
      const store = await make();
      const first = await written(store, a, "one", 0);
      expect(first.text === "one" && first.version === 1 && typeof first.updatedAt === "string", "the first write answers the text at version 1");
      const second = await written(store, a, "two", 1);
      expect(second.version === 2, "the second write is version 2");
      const read = await store.read(a);
      expect(read.text === "two" && read.version === 2, "read answers what was written last");
    } },
    { name: "a write at another version is refused and changes nothing", async run() {
      const store = await make();
      await written(store, a, "one", 0);
      expect((await store.write(a, { text: "late", expected: 0, reason: "learn" })) === "conflict", "a write at an old version answers \"conflict\"");
      expect((await store.write(a, { text: "early", expected: 5, reason: "learn" })) === "conflict", "a write at a version not yet reached answers \"conflict\"");
      const read = await store.read(a);
      expect(read.text === "one" && read.version === 1, "the memory is as it was");
    } },
    { name: "of two writes at one version only one lands", async run() {
      const store = await make();
      await written(store, a, "one", 0);
      const both = await Promise.all(["left", "right"].map(text => store.write(a, { text, expected: 1, reason: "edit" })));
      expect(both.filter(result => result === "conflict").length === 1, "exactly one of the two answers \"conflict\"");
      expect((await store.read(a)).version === 2, "the version went up once");
    } },
    { name: "of many writes at one version, sent at once, exactly one lands", async run() {
      const store = await make();
      await written(store, a, "one", 0);
      const all = await Promise.all(Array.from({ length: 12 }, (_, n) => store.write(a, { text: `writer ${n}`, expected: 1, reason: "learn" })));
      const landed = all.filter(result => result !== "conflict");
      expect(landed.length === 1, `exactly one of twelve lands, not ${landed.length}`);
      const read = await store.read(a);
      expect(read.version === 2 && read.text === (landed[0] as { text: string }).text, "the memory holds the one that landed");
      expect((await store.history(a, 10)).length === 1, "one earlier text was kept, once");
      const first = await Promise.all(Array.from({ length: 12 }, (_, n) => store.write(b, { text: `writer ${n}`, expected: 0, reason: "learn" })));
      expect(first.filter(result => result !== "conflict").length === 1, "the same holds for the first write of a scope");
    } },
    { name: "history holds the earlier texts, newest first, with how each came about", async run() {
      const store = await make();
      await store.write(a, { text: "one", expected: 0, reason: "learn" });
      await store.write(a, { text: "two", expected: 1, reason: "revise" });
      await store.write(a, { text: "three", expected: 2, reason: "edit" });
      const earlier = await store.history(a, 10);
      expect(earlier.length === 2, "two earlier texts, never the current one");
      expect(earlier[0]?.version === 2 && earlier[0].text === "two" && earlier[0].reason === "revise", "the newest earlier text is version 2, written by revise");
      expect(earlier[1]?.version === 1 && earlier[1].text === "one" && earlier[1].reason === "learn", "then version 1, written by learn");
      expect(earlier.every(entry => !Number.isNaN(Date.parse(entry.at))), "each has the time it was written");
      expect((await store.history(a, 1)).length === 1, "the limit is kept");
    } },
    { name: "clear empties the memory at the next version and deletes every earlier text", async run() {
      const store = await make();
      await written(store, a, "one", 0);
      await written(store, a, "two", 1);
      const cleared = await store.clear(a);
      expect(cleared.text === null && cleared.version === 3 && cleared.clearedAt === 3, "cleared is empty at version 3, which is its clearedAt");
      expect((await store.history(a, 10)).length === 0, "no earlier text is left");
      expect((await store.write(a, { text: "late", expected: 2, reason: "learn" })) === "conflict", "a write from before the clear is refused");
      const again = await written(store, a, "fresh", 3);
      expect(again.version === 4 && again.clearedAt === 3 && (await store.read(a)).clearedAt === 3, "a write after the clear goes on from its version and keeps clearedAt");
      expect((await store.history(a, 10)).length === 0, "the empty memory is not an earlier text");
    } },
    { name: "scopes do not see each other", async run() {
      const store = await make();
      await written(store, a, "for a", 0);
      expect((await store.read(b)).version === 0, "another scope is still empty");
      await written(store, b, "for b", 0);
      await store.clear(a);
      expect((await store.read(b)).text === "for b", "clearing one scope leaves the other");
    } },
  ];
}

/** What every entry store must do, as cases to run like `storeContract`. `make` answers a store with nothing in it. */
export function entryStoreContract(make: () => EntryStore | Promise<EntryStore>): { name: string; run: () => Promise<void> }[] {
  const a = "contract:a", b = "contract:b";
  return [
    { name: "an added entry is read back at version 1 under its scope only", async run() {
      const store = await make();
      const entry = await store.add(a, { text: "one", about: [] });
      expect(entry.text === "one" && entry.version === 1 && entry.id.length > 0, "add answers the entry at version 1 with an ID");
      expect(!Number.isNaN(Date.parse(entry.createdAt)) && entry.createdAt === entry.updatedAt, "a new entry was created and changed at one time");
      expect((await store.get(a, entry.id))?.text === "one", "get answers it");
      expect((await store.get(b, entry.id)) === null, "another scope does not have it");
      expect((await store.get(a, "contract:no-such-id")) === null, "an unknown ID answers null");
      expect((await store.add(a, { text: "one", about: [] })).id !== entry.id, "every entry has its own ID");
    } },
    { name: "an update at the stored version lands, any other is refused", async run() {
      const store = await make();
      const { id } = await store.add(a, { text: "one", about: [] });
      const second = await store.update(a, id, { text: "two", about: [], expected: 1 });
      expect(second !== "conflict" && second.text === "two" && second.version === 2, "the update answers version 2");
      expect((await store.update(a, id, { text: "late", about: [], expected: 1 })) === "conflict", "an update at an old version answers \"conflict\"");
      expect((await store.update(b, id, { text: "other", about: [], expected: 2 })) === "conflict", "an update under another scope answers \"conflict\"");
      expect((await store.update(a, "contract:no-such-id", { text: "x", about: [], expected: 1 })) === "conflict", "an update of an unknown entry answers \"conflict\"");
      expect((await store.get(a, id))?.text === "two", "the entry is as the one update left it");
      const both = await Promise.all(["left", "right"].map(text => store.update(a, id, { text, about: [], expected: 2 })));
      expect(both.filter(result => result === "conflict").length === 1, "of two updates at one version only one lands");
    } },
    { name: "an entry keeps where its text came from, and a confirm counts without changing it", async run() {
      const store = await make();
      const plain = await store.add(a, { text: "one", about: [] });
      expect(plain.origin === null && plain.confirmed === 0 && plain.confirmedAt === null, "a new entry has no origin unless one is given, and was never confirmed");
      const entry = await store.add(a, { text: "two", about: [], origin: { by: "capture", ref: "thread:1" } });
      expect(entry.origin?.by === "capture" && entry.origin.ref === "thread:1", "add keeps the origin");
      const changed = await store.update(a, entry.id, { text: "three", about: [], origin: { by: "person" }, expected: 1 });
      expect(changed !== "conflict" && changed.origin?.by === "person" && changed.origin.ref === undefined, "an update's origin replaces the one before");
      expect((await store.history(a, entry.id, 10))[0]?.origin?.ref === "thread:1", "the earlier text keeps its own origin");
      const bare = await store.update(a, entry.id, { text: "four", about: [], expected: 2 });
      expect(bare !== "conflict" && bare.origin === null, "an update without an origin leaves none");
      const before = await store.state(a);
      const applied = await store.apply(a, { capture: "contract:confirm", ...before, changes: [
        { op: "confirm", id: plain.id }, { op: "confirm", id: plain.id }, { op: "confirm", id: "contract:no-such-id" }, { op: "add", text: "five", about: [], origin: { by: "capture" } },
      ] });
      expect(Array.isArray(applied) && applied[0] === plain.id && applied[2] === null, "a confirm answers the entry's ID, or null when it is not there");
      const confirmed = await store.get(a, plain.id);
      expect(confirmed?.confirmed === 2 && !Number.isNaN(Date.parse(confirmed.confirmedAt ?? "")), "each confirm counts, and the time of the last is kept");
      expect(confirmed?.version === 1 && confirmed.updatedAt === plain.updatedAt && confirmed.text === "one", "a confirm changes neither the text, its version nor its date");
      expect((await store.state(a)).revision > before.revision, "a confirm moves the revision");
      expect((await store.get(a, (applied as string[])[3]!))?.origin?.by === "capture", "an entry added through apply keeps its origin");
      expect((await store.scan(a, { limit: 10 })).find(found => found.id === plain.id)?.confirmed === 2 && (await store.list(a, { limit: 10 })).find(found => found.id === plain.id)?.confirmed === 2, "list and scan answer the same record");
    } },
    { name: "history holds an entry's earlier texts, newest first", async run() {
      const store = await make();
      const { id } = await store.add(a, { text: "one", about: [] });
      await store.update(a, id, { text: "two", about: [], expected: 1 });
      await store.update(a, id, { text: "three", about: [], expected: 2 });
      const earlier = await store.history(a, id, 10);
      expect(earlier.length === 2 && earlier[0]?.version === 2 && earlier[0].text === "two" && earlier[1]?.version === 1 && earlier[1].text === "one", "versions 2 and 1, never the current one");
      expect((await store.history(a, id, 1)).length === 1, "the limit is kept");
      expect((await store.history(b, id, 10)).length === 0, "another scope sees no history");
    } },
    { name: "list answers the scope's entries, the most recently changed first", async run() {
      const store = await make();
      const first = await store.add(a, { text: "first", about: [] }), second = await store.add(a, { text: "second", about: [] });
      await store.add(b, { text: "elsewhere", about: [] });
      expect((await store.list(a, { limit: 10 })).map(entry => entry.id).join() === [second.id, first.id].join(), "the newest entry comes first");
      await store.update(a, first.id, { text: "first, changed", about: [], expected: 1 });
      expect((await store.list(a, { limit: 10 }))[0]?.id === first.id, "a changed entry moves to the front");
      expect((await store.list(a, { limit: 1 })).length === 1, "the limit is kept");
    } },
    { name: "list pages by offset, and scan walks a scope in the order of the IDs", async run() {
      const store = await make();
      const added = [];
      for (let n = 0; n < 7; n++) added.push((await store.add(a, { text: `entry ${n}`, about: [] })).id);
      await store.add(b, { text: "elsewhere", about: [] });
      expect((await store.list(a, { limit: 3, offset: 3 })).map(entry => entry.id).join() === [...added].reverse().slice(3, 6).join(), "offset skips the newest three");
      expect((await store.list(a, { limit: 3, offset: 7 })).length === 0, "an offset past the end answers nothing");
      const walked: string[] = [];
      for (let after: string | undefined; ;) {
        const page = await store.scan(a, after === undefined ? { limit: 3 } : { after, limit: 3 });
        walked.push(...page.map(entry => entry.id));
        if (page.length < 3) break;
        after = page.at(-1)!.id;
      }
      expect(walked.join() === [...added].sort().join(), "scan answers every entry of the scope once, in the order of the IDs");
      expect((await store.scan(a, { limit: 100 }))[0]?.text.startsWith("entry") === true, "scan answers whole entries");
    } },
    { name: "an entry keeps what it is about, and list finds it by a subject whatever its case", async run() {
      const store = await make();
      const billing = await store.add(a, { text: "one", about: ["Billing", "Invoice service"] });
      await store.add(a, { text: "two", about: [] });
      await store.add(b, { text: "elsewhere", about: ["Billing"] });
      expect((await store.get(a, billing.id))?.about.join() === "Billing,Invoice service", "the subjects are read back as given");
      expect((await store.list(a, { limit: 10, about: "billing" })).map(entry => entry.id).join() === billing.id, "only the scope's entries about the subject");
      expect((await store.list(a, { limit: 10, about: "Bill" })).length === 0, "a subject is matched whole");
      const moved = await store.update(a, billing.id, { text: "one", about: ["Payments"], expected: 1 });
      expect(moved !== "conflict" && moved.about.join() === "Payments", "an update replaces the subjects");
      expect((await store.list(a, { limit: 10, about: "billing" })).length === 0 && (await store.list(a, { limit: 10, about: "PAYMENTS" })).length === 1, "list follows the change");
      expect((await store.history(a, billing.id, 10))[0]?.about.join() === "Billing,Invoice service", "history keeps what the entry was about before");
    } },
    { name: "remove deletes one entry and its history", async run() {
      const store = await make();
      const gone = await store.add(a, { text: "gone", about: [] }), kept = await store.add(a, { text: "kept", about: [] });
      await store.update(a, gone.id, { text: "gone, changed", about: [], expected: 1 });
      await store.remove(b, gone.id);
      expect((await store.get(a, gone.id)) !== null, "removing under another scope removes nothing");
      await store.remove(a, gone.id);
      expect((await store.get(a, gone.id)) === null && (await store.history(a, gone.id, 10)).length === 0, "the entry and its earlier texts are gone");
      expect((await store.list(a, { limit: 10 })).map(entry => entry.id).join() === kept.id, "the other entry stays");
      await store.remove(a, gone.id);
    } },
    { name: "clear deletes the scope's entries and moves its epoch on", async run() {
      const store = await make();
      expect((await store.state(a)).epoch === 0, "a scope starts at epoch 0");
      await store.add(a, { text: "one", about: [] });
      const other = await store.add(b, { text: "for b", about: [] });
      await store.clear(a);
      expect((await store.list(a, { limit: 10 })).length === 0, "no entry is left");
      expect((await store.state(a)).epoch === 1 && (await store.state(b)).epoch === 0, "only the cleared scope's epoch moved");
      expect((await store.get(b, other.id)) !== null, "the other scope keeps its entries");
      await store.clear(a);
      expect((await store.state(a)).epoch === 2, "every clear moves the epoch, also of an empty scope");
    } },
    { name: "every change to a scope's entries moves its revision, and only its own", async run() {
      const store = await make();
      const seen = new Set<number>();
      const moved = async (what: string) => { const { revision } = await store.state(a); expect(!seen.has(revision), `${what} moves the revision`); seen.add(revision); };
      await moved("a new scope");
      const { id } = await store.add(a, { text: "one", about: [] });
      await moved("add");
      await store.update(a, id, { text: "two", about: [], expected: 1 });
      await moved("update");
      await store.remove(a, id);
      await moved("remove");
      await store.clear(a);
      await moved("clear");
      const other = (await store.state(b)).revision;
      await store.add(a, { text: "three", about: [] });
      expect((await store.state(b)).revision === other, "another scope's revision stays");
      const still = (await store.state(a)).revision;
      await store.get(a, id); await store.list(a, { limit: 10 }); await store.history(a, id, 10);
      expect((await store.state(a)).revision === still, "reading moves nothing");
    } },
    { name: "apply writes a capture's changes in one step and answers an ID per change", async run() {
      const store = await make();
      const kept = await store.add(a, { text: "kept", about: ["Old"] }), gone = await store.add(a, { text: "gone", about: [] });
      const applied = await store.apply(a, { capture: "contract:1", ...(await store.state(a)), changes: [
        { op: "add", text: "new", about: ["Billing"] }, { op: "update", id: kept.id, text: "kept, changed", about: ["New"] },
        { op: "remove", id: gone.id }, { op: "update", id: "contract:no-such-id", text: "x", about: [] }, { op: "remove", id: "contract:no-such-id" },
      ] });
      expect(Array.isArray(applied) && applied.length === 5, "one answer per change");
      const [added, updated, removed, ...missing] = applied as (string | null)[];
      expect(typeof added === "string" && (await store.get(a, added))?.text === "new" && (await store.get(a, added))?.about.join() === "Billing", "the added entry is there under the answered ID");
      const changed = await store.get(a, kept.id);
      expect(updated === kept.id && changed?.text === "kept, changed" && changed.version === 2 && changed.about.join() === "New", "the update landed at the next version");
      expect((await store.history(a, kept.id, 10))[0]?.text === "kept", "an update through apply keeps the earlier text");
      expect(removed === gone.id && (await store.get(a, gone.id)) === null, "the removed entry is gone");
      expect(missing.every(id => id === null), "a change to an entry that is not there answers null");
      expect((await store.list(a, { limit: 10 })).length === 2, "nothing else was written");
    } },
    { name: "several updates of one entry in one apply each leave an earlier text", async run() {
      const store = await make();
      const kept = await store.add(a, { text: "first", about: [] });
      const applied = await store.apply(a, { capture: "contract:merge", ...(await store.state(a)), changes: [
        { op: "update", id: kept.id, text: "second", about: ["B"], origin: { by: "person" } }, { op: "update", id: kept.id, text: "both", about: [] },
      ] });
      expect(Array.isArray(applied) && applied.join() === `${kept.id},${kept.id}`, "both updates landed");
      const now = await store.get(a, kept.id), earlier = await store.history(a, kept.id, 10);
      expect(now?.text === "both" && now.version === 3, "the last text is the entry's, two versions on");
      expect(earlier.map(version => version.text).join() === "second,first" && earlier[0]?.origin?.by === "person" && earlier[0].about.join() === "B", "each text in between is kept with its subjects and origin");
    } },
    { name: "apply writes nothing when the scope was cleared or changed since the capture began", async run() {
      const store = await make();
      const { id } = await store.add(a, { text: "one", about: [] });
      const began = await store.state(a);
      const changes = [{ op: "add" as const, text: "late", about: [] }, { op: "remove" as const, id }];
      await store.add(a, { text: "meanwhile", about: [] });
      expect((await store.apply(a, { capture: "contract:1", ...began, changes })) === "conflict", "a scope that changed answers \"conflict\"");
      expect((await store.list(a, { limit: 10 })).length === 2 && (await store.get(a, id)) !== null, "nothing of it was written");
      const later = await store.state(a);
      await store.clear(a);
      expect((await store.apply(a, { capture: "contract:2", ...later, changes })) === "stale", "a scope that was cleared answers \"stale\"");
      expect((await store.list(a, { limit: 10 })).length === 0, "nothing was written after the clear");
      const both = await Promise.all(["contract:3", "contract:4"].map(async capture => store.apply(a, { capture, ...(await store.state(a)), changes: [{ op: "add", text: capture, about: [] }] })));
      expect(both.filter(result => result === "conflict").length <= 1 && (await store.list(a, { limit: 10 })).length === both.filter(Array.isArray).length, "what two captures at once report is what was written");
    } },
    { name: "of many captures begun from one state and applied at once, exactly one lands", async run() {
      const store = await make();
      await store.add(a, { text: "there", about: [] });
      const began = await store.state(a);
      const all = await Promise.all(Array.from({ length: 12 }, (_, n) => store.apply(a, { capture: `contract:${n}`, ...began, changes: [{ op: "add", text: `capture ${n}`, about: [] }, { op: "add", text: `capture ${n}, second`, about: [] }] })));
      expect(all.filter(Array.isArray).length === 1 && all.filter(result => result === "conflict").length === 11, "one lands and eleven answer \"conflict\"");
      expect((await store.list(a, { limit: 100 })).length === 3, "only the one capture's two entries were added");
      const same = await store.state(a);
      const twins = await Promise.all(Array.from({ length: 12 }, () => store.apply(a, { capture: "contract:twin", ...same, changes: [{ op: "add", text: "twin", about: [] }] })));
      expect(twins.every(result => Array.isArray(result) && result[0] === (twins[0] as string[])[0]), "one capture sent twelve times at once answers the same ID each time");
      expect((await store.list(a, { limit: 100 })).length === 4, "and adds its entry once");
    } },
    { name: "a capture applied twice lands once and answers the same", async run() {
      const store = await make();
      const batch = { capture: "contract:1", ...(await store.state(a)), changes: [{ op: "add" as const, text: "once", about: [] }] };
      const first = await store.apply(a, batch), second = await store.apply(a, batch);
      expect(Array.isArray(first) && Array.isArray(second) && first[0] === second[0], "the second time answers the first answer");
      expect((await store.list(a, { limit: 10 })).length === 1, "the entry was added once");
      expect((await store.apply(b, { ...batch, ...(await store.state(b)) })) !== "conflict" && (await store.list(b, { limit: 10 })).length === 1, "another scope has its own captures");
      await store.clear(a);
      expect((await store.apply(a, batch)) === "stale" && (await store.list(a, { limit: 10 })).length === 0, "after a clear the same capture is stale");
    } },
  ];
}

/** What every vector index must do. `make` answers an index with nothing in it. */
export function vectorIndexContract(make: () => VectorIndex | Promise<VectorIndex>): { name: string; run: () => Promise<void> }[] {
  const a = "contract:a", b = "contract:b";
  return [
    { name: "search answers the closest vectors of the scope and the model, best first", async run() {
      const index = await make();
      await index.upsert(a, "east", [1, 0], "m1");
      await index.upsert(a, "north", [0, 1], "m1");
      await index.upsert(a, "old", [1, 0], "m0");
      await index.upsert(b, "elsewhere", [1, 0], "m1");
      const hits = await index.search(a, [0.9, 0.1], "m1", 10);
      expect(hits.map(hit => hit.id).join() === "east,north", "only the scope's vectors of that model, closest first");
      expect(hits[0]!.score > hits[1]!.score, "a closer vector scores higher");
      expect((await index.search(a, [1, 0], "m1", 1)).length === 1, "the limit is kept");
    } },
    { name: "ids walks a scope's vectors in the order of the IDs, with the model of each", async run() {
      const index = await make();
      for (const id of ["c", "a", "d", "b"]) await index.upsert(a, id, [1, 0], id === "d" ? "m0" : "m1");
      await index.upsert(b, "elsewhere", [1, 0], "m1");
      const first = await index.ids(a, { limit: 3 });
      expect(first.map(({ id }) => id).join() === "a,b,c" && first.every(({ model }) => model === "m1"), "the first page, in order");
      const rest = await index.ids(a, { after: "c", limit: 3 });
      expect(rest.length === 1 && rest[0]?.id === "d" && rest[0].model === "m0", "the rest, with the model that made it");
    } },
    { name: "upsert replaces, remove and clear delete", async run() {
      const index = await make();
      await index.upsert(a, "one", [1, 0], "m1");
      await index.upsert(a, "one", [0, 1], "m1");
      await index.upsert(a, "two", [1, 0], "m1");
      await index.upsert(b, "three", [1, 0], "m1");
      expect((await index.search(a, [0, 1], "m1", 10))[0]?.id === "one" && (await index.search(a, [0, 1], "m1", 10)).length === 2, "an ID holds one vector, the last one");
      await index.remove(a, "two");
      expect((await index.search(a, [1, 0], "m1", 10)).map(hit => hit.id).join() === "one", "a removed vector is not found");
      await index.clear(a);
      expect((await index.search(a, [1, 0], "m1", 10)).length === 0, "a cleared scope has no vectors");
      expect((await index.search(b, [1, 0], "m1", 10)).length === 1, "another scope keeps its own");
    } },
  ];
}

/**
 * What every text search must do. `make` answers a search and the entry store it searches, both with nothing in them. How
 * well a search ranks is for the recall evaluation; these cases only fix what it may and may not answer.
 */
export function textSearchContract(make: () => { entries: EntryStore; text: TextSearch } | Promise<{ entries: EntryStore; text: TextSearch }>): { name: string; run: () => Promise<void> }[] {
  const a = "contract:a", b = "contract:b";
  const ids = (hits: { id: string }[]) => hits.map(hit => hit.id).sort().join();
  return [
    { name: "search finds the scope's entries by a word of their text or their subjects", async run() {
      const { entries, text } = await make();
      const billing = await entries.add(a, { text: "Ada leads the billing team.", about: ["Payments"] });
      const python = await entries.add(a, { text: "Ada writes Python.", about: [] });
      await entries.add(b, { text: "Bo leads billing elsewhere.", about: ["Payments"] });
      expect(ids(await text.search(a, "billing", 10)) === billing.id, "by a word of the text, in this scope only");
      expect(ids(await text.search(a, "payments", 10)) === billing.id, "by a subject, whatever its case");
      expect(ids(await text.search(a, "what about python or billing?", 10)) === [billing.id, python.id].sort().join(), "a question finds what any of its words finds");
      expect((await text.search(a, "espresso", 10)).length === 0, "a word no entry has finds nothing");
      expect((await text.search(a, "?!", 10)).length === 0, "a query without a word finds nothing");
      const hits = await text.search(a, "Ada", 1);
      expect(hits.length === 1 && Number.isFinite(hits[0]!.score), "the limit is kept and a hit has a score");
    } },
    { name: "search follows every change to the entries", async run() {
      const { entries, text } = await make();
      const moved = await entries.add(a, { text: "Ada leads the billing team.", about: [] }), gone = await entries.add(a, { text: "Ada reviews billing dashboards.", about: [] });
      await entries.update(a, moved.id, { text: "Ada leads the platform team.", about: ["Infrastructure"], expected: 1 });
      await entries.remove(a, gone.id);
      expect((await text.search(a, "billing", 10)).length === 0, "neither the old text nor the removed entry is found");
      expect(ids(await text.search(a, "platform", 10)) === moved.id && ids(await text.search(a, "infrastructure", 10)) === moved.id, "the new text and subjects are");
      const applied = await entries.apply(a, { capture: "contract:1", ...(await entries.state(a)), changes: [{ op: "add", text: "Ada likes espresso.", about: [] }, { op: "update", id: moved.id, text: "Ada leads the data team.", about: [] }] });
      expect(Array.isArray(applied) && ids(await text.search(a, "espresso", 10)) === applied[0] && ids(await text.search(a, "data", 10)) === moved.id, "what a capture wrote is found");
      expect((await text.search(a, "platform", 10)).length === 0, "what a capture replaced is not");
      await entries.clear(a);
      expect((await text.search(a, "Ada", 10)).length === 0, "a cleared scope finds nothing");
    } },
  ];
}
