// Guide: a store of your own.
//
// A store is where the written memories live. It is four functions. This one keeps them in a JSON file, which is enough
// for a tool one person runs. `storeContract` from neuron checks any store: run it against yours, as the test beside this
// file does, and you know it behaves as neuron expects.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** @returns {import("@conscia-labs/neuron").NeuronStore} */
export function fileStore(file) {
  const load = () => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  // Written beside the file and moved into place, so a crash never leaves half a file.
  const save = all => { writeFileSync(`${file}.tmp`, JSON.stringify(all)); renameSync(`${file}.tmp`, file); };
  const empty = () => ({ text: null, version: 0, updatedAt: null, clearedAt: 0, history: [] });
  const memory = ({ text, version, updatedAt, clearedAt }) => ({ text, version, updatedAt, clearedAt });
  // Each function reads, changes and writes without waiting in between, so two calls in one process cannot mix.
  return {
    async read(scope) { return memory(load()[scope] ?? empty()); },
    async write(scope, { text, expected, reason }) {
      const all = load(), now = all[scope] ?? empty();
      // The one rule that matters most: write only at the version the caller read.
      if (now.version !== expected) return "conflict";
      // The text that is replaced is kept, under the version it had and the reason it was written.
      if (now.text !== null) now.history.unshift({ version: now.version, text: now.text, reason: now.reason, at: now.updatedAt });
      all[scope] = { ...now, text, reason, version: now.version + 1, updatedAt: new Date().toISOString() };
      save(all);
      return memory(all[scope]);
    },
    async history(scope, limit) { return (load()[scope]?.history ?? []).slice(0, limit); },
    async clear(scope) {
      const all = load(), version = (all[scope]?.version ?? 0) + 1;
      // A clear deletes the earlier texts too, and remembers its version so a pass still running ends "stale".
      all[scope] = { ...empty(), version, clearedAt: version, updatedAt: new Date().toISOString() };
      save(all);
      return memory(all[scope]);
    },
  };
}
