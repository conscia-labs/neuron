import type { Memory, NeuronStore, Version } from "./types";

/**
 * A store that lives in the process: for tests and for small apps that need no database. `keep` is how many earlier texts it
 * holds per scope; `now` is its clock.
 */
export function memoryStore({ keep = 20, now = () => new Date() }: { keep?: number; now?: () => Date } = {}): NeuronStore {
  const scopes = new Map<string, { memory: Memory; reason?: Version["reason"]; earlier: Version[] }>();
  const at = (scope: string) => scopes.get(scope) ?? { memory: { text: null, version: 0, updatedAt: null, clearedAt: 0 }, earlier: [] };
  return {
    async read(scope) { return { ...at(scope).memory }; },
    async write(scope, { text, expected, reason }) {
      const { memory, reason: was, earlier } = at(scope);
      if (memory.version !== expected) return "conflict";
      const filed: Version[] = memory.text !== null && was ? [{ version: memory.version, text: memory.text, reason: was, at: memory.updatedAt! }, ...earlier].slice(0, keep) : earlier;
      const next: Memory = { text, version: expected + 1, updatedAt: now().toISOString(), clearedAt: memory.clearedAt };
      scopes.set(scope, { memory: next, reason, earlier: filed });
      return { ...next };
    },
    async history(scope, limit) { return at(scope).earlier.slice(0, limit).map(entry => ({ ...entry })); },
    async clear(scope) {
      const version = at(scope).memory.version + 1;
      const next: Memory = { text: null, version, updatedAt: now().toISOString(), clearedAt: version };
      scopes.set(scope, { memory: next, earlier: [] });
      return { ...next };
    },
  };
}
