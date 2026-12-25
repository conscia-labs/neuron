import { ENTRY_LIMITS, pages, type Entry, type EntryStore, type EntryVersion } from "./entries";
import { check, checkScope, observed, type Observed } from "./text";
import type { Memory, NeuronStore, Version } from "./types";

/** Everything stored for a scope. `memory` is there when a summary store was given, `entries` when an entry store was. */
export type Exported = { scope: string; memory?: Memory & { history: Version[] }; entries?: (Entry & { history: EntryVersion[] })[] };

/**
 * Everything the stores hold for a scope, to hand a person their data: the written memory and each separate memory, with
 * their earlier texts, origins and dates. Give the stores the project uses. Vectors are left out: they are made from the
 * texts and say nothing more. Earlier texts come up to the most neuron ever asks a store for, 100 each.
 */
export async function exportScope(deps: { store?: NeuronStore; entries?: EntryStore } & Observed, { scope }: { scope: string }): Promise<Exported> {
  checkScope(scope);
  check(deps.store !== undefined || deps.entries !== undefined, "an export needs a store");
  const { store, entries } = deps;
  return observed(deps, "export", scope, async () => {
    const exported: Exported = { scope };
    if (store) exported.memory = { ...await store.read(scope), history: await store.history(scope, ENTRY_LIMITS.history) };
    if (entries) {
      exported.entries = [];
      for await (const batch of pages(options => entries.scan(scope, options), 500)) for (const entry of batch) exported.entries.push({ ...entry, history: await entries.history(scope, entry.id, ENTRY_LIMITS.history) });
    }
    return exported;
  }, exported => ({ entries: exported.entries?.length ?? 0 }));
}
