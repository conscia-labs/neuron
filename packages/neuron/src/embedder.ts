import type { Embedder } from "./entries";
import { check, checkPlug } from "./text";

/**
 * An embedder for any endpoint in the OpenAI embeddings format: it is sent `{ model, input }` and answers `{ data: [{ index,
 * embedding }] }`. neuron holds no key: give the headers, or a function that answers them when a token has to be fresh.
 * `batch` is how many texts go in one request; with 1 the input is sent as a single text, for an endpoint that takes no
 * list. `body` adds fields the endpoint wants, such as a different input type for a query than for a memory. `name` is
 * what the vectors are stored under, when that should differ from the model's ID at the endpoint.
 */
export function httpEmbedder({ url, model, name = model, headers = {}, batch = 64, body, fetch: send = fetch }: {
  url: string; model: string; name?: string;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  batch?: number; body?: (kind: "entry" | "query") => Record<string, unknown>; fetch?: typeof fetch;
}): Embedder {
  check(typeof url === "string" && url.length > 0 && typeof model === "string" && model.length > 0 && name.length > 0, "an embedder needs a URL and a model");
  check(Number.isInteger(batch) && batch >= 1 && batch <= 2048, "a batch is 1 to 2048 texts");
  return {
    model: name,
    async embed(texts, kind) {
      const vectors: number[][] = [];
      for (let at = 0; at < texts.length; at += batch) {
        const input = texts.slice(at, at + batch);
        const response = await send(url, { method: "POST", headers: { "content-type": "application/json", ...(typeof headers === "function" ? await headers() : headers) }, body: JSON.stringify({ model, input: batch === 1 ? input[0] : input, ...body?.(kind) }) });
        // The status only: an error body can repeat the texts that were sent.
        checkPlug(response.ok, `the embeddings endpoint answered ${response.status}`);
        const data: unknown = ((await response.json()) as { data?: unknown } | null)?.data;
        checkPlug(Array.isArray(data) && data.length === input.length && data.every(item => Array.isArray(item?.embedding) && item.embedding.length > 0 && item.embedding.every((value: unknown) => typeof value === "number")), "the embeddings endpoint answers one vector per text");
        // The format allows any order, with each vector's place in `index`.
        const ordered = (data as { index?: number; embedding: number[] }[]).map((item, place) => ({ place: Number.isInteger(item.index) ? item.index! : place, embedding: item.embedding })).sort((a, b) => a.place - b.place);
        vectors.push(...ordered.map(item => item.embedding));
      }
      return vectors;
    },
  };
}
