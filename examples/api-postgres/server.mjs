// Memory as a small HTTP API on PostgreSQL. Run it with `pnpm api` after setting DATABASE_URL, MODEL_URL and MODEL_NAME,
// and after running the files in the neuron-postgres package's migrations folder, in number order.
//
//   POST   /users/:id/turns            { turns: [{ role, text }], thread? }   capture from a thread's latest turns
//   POST   /users/:id/changes          { request }                            change the memories in words
//   GET    /users/:id/memories?about=                                         list, newest first
//   GET    /users/:id/recall?q=&about=                                        find what fits a question
//   DELETE /users/:id/memories/:memory                                        forget one
//   DELETE /users/:id/memories                                                forget everything
//   GET    /users/:id/export                                                  everything stored for the person
//
// The user's ID is in the path only to keep the example short. In a real service it comes from the signed-in session and
// never from anything the caller can choose: the scope is the only thing that keeps one person's memories from another.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { NeuronError, capture, exportScope, forget, forgetAll, keeper, listEntries, recall, reviser } from "@conscia-labs/neuron";
import { postgresEntries, postgresTextSearch } from "@conscia-labs/neuron-postgres";
import { modelFromEnv } from "../model.mjs";

const product = "Example API";

/** The request handler: give it a `pg` pool and a model call. */
export function app({ pool, callModel }) {
  // Events hold outcomes, counts and timings, never a memory's text, so they can go to ordinary logs.
  const deps = { entries: postgresEntries(pool), text: postgresTextSearch(pool), callModel, onEvent: event => console.log(JSON.stringify(event)) };
  const body = async request => { let text = ""; for await (const chunk of request) text += chunk; return JSON.parse(text || "{}"); };

  const route = async (request, url) => {
    const [, users, id, what, memory] = url.pathname.split("/");
    if (users !== "users" || !id) return [404, { error: "not found" }];
    const scope = `user:${decodeURIComponent(id)}`, context = { name: null, today: new Date() }, about = url.searchParams.get("about") ?? undefined;
    const on = `${request.method} ${what}${memory ? "/:memory" : ""}`;
    if (on === "POST turns") {
      const { turns, thread } = await body(request);
      const query = turns?.findLast?.(turn => turn.role === "user")?.text?.slice(0, 1000);
      return [200, await capture(deps, { scope, keeper: keeper({ product }), input: { turns, context }, ...(query ? { query } : {}), ...(thread ? { ref: thread } : {}) })];
    }
    if (on === "POST changes") {
      const { request: asked } = await body(request);
      return [200, await capture(deps, { scope, keeper: reviser({ product }), input: { request: asked, context }, query: asked, by: "person" })];
    }
    if (on === "GET memories") return [200, await listEntries(deps, { scope, ...(about ? { about } : {}) })];
    if (on === "GET recall") return [200, await recall(deps, { scope, query: url.searchParams.get("q") ?? "", ...(about ? { about } : {}) })];
    if (on === "DELETE memories/:memory") { await forget(deps, { scope, id: memory }); return [200, { forgotten: true }]; }
    if (on === "DELETE memories") { await forgetAll(deps, { scope }); return [200, { forgotten: true }]; }
    if (on === "GET export") return [200, await exportScope(deps, { scope })];
    return [404, { error: "not found" }];
  };

  return async (request, response) => {
    let status, answer;
    try { [status, answer] = await route(request, new URL(request.url, "http://localhost")); }
    // What the caller passed wrongly is theirs to fix. Anything else stays out of the answer.
    catch (error) { [status, answer] = (error instanceof NeuronError && error.kind === "input") || error instanceof SyntaxError || error instanceof TypeError ? [400, { error: error.message }] : [500, { error: "failed" }]; if (status === 500) console.error(error); }
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  createServer(app({ pool, callModel: modelFromEnv() })).listen(Number(process.env.PORT ?? 3000), () => console.log(`listening on ${process.env.PORT ?? 3000}`));
}
