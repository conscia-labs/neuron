# API reference

Generated from the source by `pnpm api`. Every name the package exports is here, under the path it is imported from, with its declaration and what the source says about it. The [design](design.md) explains how they fit together.

## @conscia-labs/neuron

### Answer

```ts
type Answer = string | {
    text: string;
    truncated?: boolean;
    usage?: {
        input: number;
        output: number;
    };
};
```

A model's answer. `truncated` says the model stopped at its output limit, so the text is not whole. `usage` is what the call cost in tokens, when the project knows: neuron only passes it on to `onEvent`.

### applyAnswer

```ts
function applyAnswer<L, R>(deps: Store, { scope, shape, base, answer, reason }: { scope: string; shape: Shape<L, R>; base: number; answer: Answer; reason: "learn" | "revise"; }): Promise<Result>
```

Second half of both passes: writes what the shape makes of the model's answer, if the memory is still at `base`. Pass the answer with `truncated` when the model stopped at its output limit: a text that was cut off is never written.

### applyCapture

```ts
function applyCapture<Input>(deps: EntryDeps, { scope, keeper, capture, epoch, revision, shown, answer, ref, by: writer }: { scope: string; keeper: Keeper<Input>; capture: string; epoch: number; revision: number; shown: string[]; answer: Answer; ref?: string; by?: Origin["by"]; }): Promise<Captured>
```

Second half: applies what the keeper makes of the model's answer, as one step in the store. Only entries the keeper was shown are touched, and nothing is written when the scope changed since the call was built. Applying the same capture twice changes nothing the second time and answers the same.

### audit

```ts
function audit(deps: EntryDeps, { scope }: { scope: string; }): Promise<{ entries: number; missing: string[]; leftover: string[]; }>
```

Compares the entries with the vector index. `missing` are entries that search by meaning cannot find: they have no vector of the current model. `leftover` are vectors whose entry is gone. Both are empty when all is well; `reindex` repairs both.

### Call

```ts
type Call = {
    system: string;
    prompt: string;
    maxOutputTokens: number;
    omitted?: number;
};
```

One model call a pass wants made. `omitted` says how many of the items it was given did not fit in the prompt, counted from the end of the list: memories a summary is made from, or memories a keeper is shown.

### CallModel

```ts
type CallModel = (call: {
    system: string;
    prompt: string;
    maxOutputTokens: number;
    signal?: AbortSignal;
}) => Promise<Answer>;
```

The project's model call. It answers the model's text, and should say when that text was cut off.

### capture

```ts
function capture<Input>(deps: EntryDeps & { callModel: CallModel; }, input: Capture<Input> & { signal?: AbortSignal; }): Promise<Captured>
```

Both halves around the model call, once more when a memory changed meanwhile.

### CAPTURE_LIMITS

```ts
const CAPTURE_LIMITS: { readonly shown: 200; readonly shownMax: 1000; readonly operations: 20; }
```

How many memories a keeper is shown unless the capture says, the most it can say, and how many operations one capture may make.

### Captured

```ts
type Captured = {
    outcome: "changed" | "unchanged" | "discarded" | "truncated" | "stale" | "conflict";
    added: number;
    updated: number;
    forgotten: number;
    confirmed: number;
    merged: number;
    skipped: number;
};
```

What became of a capture: - "changed" or "unchanged": applied, all of it or nothing to apply. - "discarded": the keeper could not read the answer. "truncated": the answer was cut off. - "stale": the memories were cleared meanwhile, so nothing captured before the clear is written. - "conflict": a memory of the scope changed meanwhile, so the keeper decided on memories that are no longer so. Capture again. `skipped` counts operations that were left out: a text or subjects that do not fit, an entry the keeper was not shown, or one past the limit. `merged` counts the memories that went into another.

### Change

```ts
type Change = {
    op: "add";
    text: string;
    about: string[];
    origin?: Origin;
} | {
    op: "update";
    id: string;
    text: string;
    about: string[];
    origin?: Origin;
} | {
    op: "remove";
    id: string;
} | {
    op: "confirm";
    id: string;
};
```

One change a capture makes, as the store applies it.

### clear

```ts
function clear({ store }: Store, { scope }: { scope: string; }): Promise<Memory>
```

Empties the memory and deletes every earlier text. A pass that is still running ends "stale".

### consolidate

```ts
function consolidate<Input>(deps: EntryDeps & { callModel: CallModel; }, input: Omit<Capture<Input>, "query" | "about"> & { signal?: AbortSignal; }): Promise<Omit<Captured, "outcome"> & { captures: number; }>
```

Makes fewer memories of a scope that has grown: one capture with a keeper that merges, such as `consolidator`, over the whole scope while the keeper can be shown all of it, else one over each subject with more than one memory. What is merged stays in the history of the memory it went into. In a scope too large to show whole, memories without a subject are left as they are. Answers the sum of what the captures did, and how many there were.

### consolidator

```ts
function consolidator({ product, guidance, ...sizes }: SummaryOptions): Keeper<{ context: Context; }>
```

The keeper that makes fewer memories of many: the model reads the memories and merges those that say the same thing, or parts of one thing, into one memory that says all of it. It adds nothing and forgets nothing. Run it with `consolidate` when a scope has grown past what a capture or a summary can be shown.

### Context

```ts
type Context = {
    name: string | null;
    today: Date;
    thread?: Thread;
};
```

Who the summary is about and when the pass runs. neuron has no clock: the project gives the date.

### Embedder

```ts
interface Embedder {
    readonly model: string;
    embed(texts: string[], kind: "entry" | "query"): Promise<number[][]>;
}
```

Turns texts into vectors. `model` names what made them, so vectors of another model are never compared.

### Entry

```ts
type Entry = {
    id: string;
    text: string;
    about: string[];
    origin: Origin | null;
    confirmed: number;
    confirmedAt: string | null;
    version: number;
    createdAt: string;
    updatedAt: string;
};
```

One separate memory under a scope. `about` names what it concerns: a project, a system, a team, a person. `version` starts at 1 and goes up with every change to the text or the subjects. `origin` is where the current text came from, null when the project did not say. `confirmed` counts the captures that met the same fact again, and `confirmedAt` is the last one.

### ENTRY_LIMITS

```ts
const ENTRY_LIMITS: { readonly text: 2000; readonly subjects: 8; readonly subject: 100; readonly ref: 200; readonly query: 1000; readonly recall: 8; readonly recallMax: 50; readonly scopes: 10; readonly list: 1000; readonly history: 100; }
```

The entries layer's limits, in characters unless said otherwise.

### EntryDeps

```ts
type EntryDeps = {
    entries: EntryStore;
    text?: TextSearch;
    embedder?: Embedder;
    vectors?: VectorIndex;
    reranker?: Reranker;
    floors?: Floors;
} & Observed;
```

Only `entries` is needed. An embedder and a vector index go together.

### entryHistory

```ts
function entryHistory(deps: EntryDeps, { scope, id, limit }: { scope: string; id: string; limit?: number; }): Promise<EntryVersion[]>
```

An entry's earlier texts, newest first.

### EntryStore

```ts
interface EntryStore {
    add(scope: string, entry: {
        text: string;
        about: string[];
        origin?: Origin;
    }): Promise<Entry>;
    get(scope: string, id: string): Promise<Entry | null>;
    update(scope: string, id: string, change: {
        text: string;
        about: string[];
        origin?: Origin;
        expected: number;
    }): Promise<Entry | "conflict">;
    remove(scope: string, id: string): Promise<void>;
    list(scope: string, options: {
        limit: number;
        offset?: number;
        about?: string;
    }): Promise<Entry[]>;
    scan(scope: string, options: {
        after?: string;
        limit: number;
    }): Promise<Entry[]>;
    history(scope: string, id: string, limit: number): Promise<EntryVersion[]>;
    clear(scope: string): Promise<void>;
    state(scope: string): Promise<{
        epoch: number;
        revision: number;
    }>;
    apply(scope: string, batch: {
        capture: string;
        epoch: number;
        revision: number;
        changes: Change[];
    }): Promise<(string | null)[] | "stale" | "conflict">;
}
```

Where the project keeps its entries. The only plug the entries layer needs.

### entryStoreContract

```ts
function entryStoreContract(make: () => EntryStore | Promise<EntryStore>): { name: string; run: () => Promise<void>; }[]
```

What every entry store must do, as cases to run like `storeContract`. `make` answers a store with nothing in it.

### EntryVersion

```ts
type EntryVersion = {
    version: number;
    text: string;
    about: string[];
    origin: Origin | null;
    at: string;
};
```

What an entry held before, and where that text came from.

### Exported

```ts
type Exported = {
    scope: string;
    memory?: Memory & {
        history: Version[];
    };
    entries?: (Entry & {
        history: EntryVersion[];
    })[];
};
```

Everything stored for a scope. `memory` is there when a summary store was given, `entries` when an entry store was.

### exportScope

```ts
function exportScope(deps: { store?: NeuronStore; entries?: EntryStore; } & Observed, { scope }: { scope: string; }): Promise<Exported>
```

Everything the stores hold for a scope, to hand a person their data: the written memory and each separate memory, with their earlier texts, origins and dates. Give the stores the project uses. Vectors are left out: they are made from the texts and say nothing more. Earlier texts come up to the most neuron ever asks a store for, 100 each.

### fitAbout

```ts
function fitAbout(about: readonly unknown[]): string[] | undefined
```

Subjects as they are stored: trimmed, spaces collapsed, each once whatever its case, the first spelling kept. Undefined when they do not fit.

### fitOrigin

```ts
function fitOrigin(origin: unknown): Origin | undefined
```

An origin as it is stored, or undefined when it does not fit: `by` is one of the three, `ref` is 1 to 200 characters.

### fitThread

```ts
function fitThread({ title, workspace, mode, tools }: Thread): Thread | undefined
```

Where turns happened, cleaned and cut. Undefined when nothing is left.

### fitTurns

```ts
function fitTurns(turns: Turn[], limits?: { turns: number; characters: number; }, count?: (text: string) => number): Turn[] | undefined
```

Cleans and fits the turns of one learn: NUL removed, empty turns dropped, the newest kept within the limits (the newest user message always among them). Undefined when no user message is left after cleaning.

### Floors

```ts
type Floors = {
    text?: number;
    vectors?: number;
    reranker?: number;
};
```

The lowest score a hit may have, per kind of search, in that plug's own scale. Without one, a search answers its best hits however poor: set them from your own recall cases when recall should answer nothing when nothing fits.

### forget

```ts
function forget(deps: EntryDeps, { scope, id }: { scope: string; id: string; }): Promise<void>
```

Deletes one memory. The store goes first: recall reads every hit back through it, so a vector left behind can never surface.

### forgetAll

```ts
function forgetAll(deps: EntryDeps, { scope }: { scope: string; }): Promise<void>
```

Deletes every memory of the scope. A capture that is still running ends "stale".

### history

```ts
function history({ store }: Store, { scope, limit }: { scope: string; limit?: number; }): Promise<Version[]>
```

Earlier texts, newest first.

### Hit

```ts
type Hit = {
    id: string;
    score: number;
};
```

What a search plug answers: an entry's ID and how well it matched, higher is better.

### httpEmbedder

```ts
function httpEmbedder({ url, model, name, headers, batch, body, fetch: send }: { url: string; model: string; name?: string; headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>); batch?: number; body?: (kind: "entry" | "query") => Record<string, unknown>; fetch?: typeof fetch; }): Embedder
```

An embedder for any endpoint in the OpenAI embeddings format: it is sent `{ model, input }` and answers `{ data: [{ index, embedding }] }`. neuron holds no key: give the headers, or a function that answers them when a token has to be fresh. `batch` is how many texts go in one request; with 1 the input is sent as a single text, for an endpoint that takes no list. `body` adds fields the endpoint wants, such as a different input type for a query than for a memory. `name` is what the vectors are stored under, when that should differ from the model's ID at the endpoint.

### keeper

```ts
function keeper({ product, thread, guidance, ...sizes }: SummaryOptions): Keeper<SummaryLearn>
```

One way of capturing memories, ready-made: the model reads the memories there are and a thread's latest turns, and answers the changes as a JSON array. It sees each memory under a number, never its ID, so it cannot name one it was not shown. A project that captures another way writes its own `Keeper`.

### Keeper

```ts
type Keeper<Input = unknown> = {
    capture(entries: Entry[], input: Input): Call | undefined;
    parse(answer: string, ids: string[]): Operation[] | undefined;
};
```

One way of turning new material into memories. Like a `Shape`, it holds everything the core does not: what the model is asked and how its answer is read. `Input` is whatever the keeper learns from: turns, a document, a note.

### learn

```ts
const learn: <L, R>(deps: Deps, input: Pass<L, L, R>) => Promise<Result>
```

Learns from new material, whatever the shape takes as such.

### Limits

```ts
type Limits = {
    turns?: number;
    turnRoom?: number;
    memoryRoom?: number;
    maxOutputTokens?: number;
};
```

How much a prompt may hold. `turnRoom` is for a thread's turns and `memoryRoom` for the memories a call is given, both counted by `count`. Each one left out keeps its default from `SUMMARY_LIMITS`.

### LIMITS

```ts
const LIMITS: { readonly scope: 200; }
```

The core's one fixed limit, in characters.

### listEntries

```ts
function listEntries(deps: EntryDeps, { scope, about, limit, offset }: { scope: string; about?: string; limit?: number; offset?: number; }): Promise<Entry[]>
```

The scope's memories, the most recently changed first. With `about`, everything that names that subject. `offset` skips that many, for a page further down.

### MemoriesLearn

```ts
type MemoriesLearn = {
    memories: {
        text: string;
        about?: string[];
        updatedAt?: string;
        confirmed?: number;
    }[];
    context: Context;
};
```

The separate memories a summary is made from, as `listEntries` answers them.

### Memory

```ts
type Memory = {
    text: string | null;
    version: number;
    updatedAt: string | null;
    clearedAt: number;
};
```

One written memory, read whole. `version` only goes up; 0 means nothing was ever written. `clearedAt` is the version the last clear made, 0 when it was never cleared.

### memoryEntries

```ts
function memoryEntries({ keep, now }?: { keep?: number; now?: () => Date; }): EntryStore
```

An entry store that lives in the process: for tests and for small apps. `keep` is how many earlier texts it holds per entry.

### memoryStore

```ts
function memoryStore({ keep, now }?: { keep?: number; now?: () => Date; }): NeuronStore
```

A store that lives in the process: for tests and for small apps that need no database. `keep` is how many earlier texts it holds per scope; `now` is its clock.

### memoryTextSearch

```ts
function memoryTextSearch(entries: EntryStore): TextSearch
```

Word search over an entry store, in the process: an entry scores by the query's words that its text and subjects hold, and a word counts for more the fewer entries of the scope hold it, so "espresso" outweighs "the".

### memoryVectors

```ts
function memoryVectors(): VectorIndex
```

A vector index that lives in the process and compares every vector: fine for a few thousand entries.

### NeuronError

```ts
class NeuronError extends RangeError {
    constructor(readonly kind: "input" | "plug", message: string) { super(`neuron: ${message}`); this.name = "NeuronError"; }
}
```

What neuron throws. `kind` says whose fault it is: "input" for something the caller passed, "plug" for a store, embedder or reranker that answered what its interface does not allow. A change that lost to another is never thrown: it is an outcome.

### NeuronEvent

```ts
type NeuronEvent = {
    op: string;
    scope: string;
    ms: number;
    outcome: string;
} & Record<string, string | number>;
```

What neuron tells the project's `onEvent`: which operation ran, under which scope, how long it took and how it ended. Never a memory's text, a prompt or an answer. "model" is the project's own model call, timed.

### NeuronStore

```ts
interface NeuronStore {
    read(scope: string): Promise<Memory>;
    write(scope: string, change: {
        text: string;
        expected: number;
        reason: Reason;
    }): Promise<Memory | "conflict">;
    history(scope: string, limit: number): Promise<Version[]>;
    clear(scope: string): Promise<Memory>;
}
```

Where the project keeps its memories. Every call is keyed by a scope the project built.

### Operation

```ts
type Operation = {
    op: "add";
    text: string;
    about?: string[];
} | {
    op: "update";
    id: string;
    text: string;
    about?: string[];
} | {
    op: "forget";
    id: string;
} | {
    op: "confirm";
    id: string;
} | {
    op: "merge";
    ids: string[];
    text: string;
    about?: string[];
};
```

One change a capture makes to the memories. `id` is an entry the keeper was shown. An update without `about` leaves the subjects as they were. A "confirm" says the material showed again what the memory already says. A "merge" makes one memory of several: one of them gets the text, the others go, and their texts stay in its history.

### Origin

```ts
type Origin = {
    by: "capture" | "person" | "agent";
    ref?: string;
};
```

Where a memory's text came from: `by` says who wrote it (a capture, the person themself, or an agent's tool), and `ref` is the project's own reference, such as a thread's ID. neuron stores both and hands them back; it never acts on them.

### Parsed

```ts
type Parsed = {
    change: false;
} | {
    change: true;
    text: string;
} | undefined;
```

What a pass made of the model's answer: no change, a new whole text, or undefined for an answer to discard.

### person

```ts
const person: (options: SummaryOptions) => Shape<SummaryLearn, SummaryRevise>
```

A portrait of the user: who they are, what they work on and how to help them well. Learned from a thread's turns.

### personFromMemories

```ts
const personFromMemories: (options: SummaryOptions) => Shape<MemoriesLearn, never>
```

The portrait of the user, made from separate memories.

### prepareCapture

```ts
function prepareCapture<Input>(deps: EntryDeps, { scope, keeper, input, query, shown: most, about }: Capture<Input>): Promise<PreparedCapture | undefined>
```

First half of a capture: the keeper's call from the memories as they are now. The keeper sees all of them while they are few. Past that it sees the ones `query` recalls, or the most recently changed when there is no query.

### Prepared

```ts
type Prepared = Call & {
    base: number;
};
```

A pass ready for the model call. `base` is the version the prompt was built from.

### PreparedCapture

```ts
type PreparedCapture = Call & {
    capture: string;
    epoch: number;
    revision: number;
    shown: string[];
};
```

A capture ready for the model call, with what `applyCapture` needs afterwards: its own ID, the state of the scope the call was built from, and the entries the keeper was shown.

### prepareLearn

```ts
const prepareLearn: <L, R>({ store }: Store, { scope, shape, input }: Omit<Pass<L, L, R>, "signal">) => Promise<Prepared | undefined>
```

First half of the learning pass: the shape's call from the memory as it is now. Undefined when there is nothing to learn.

### prepareRevise

```ts
const prepareRevise: <L, R>({ store }: Store, { scope, shape, input }: Omit<Pass<R, L, R>, "signal">) => Promise<Prepared | undefined>
```

First half of the pass that follows the person's own request.

### project

```ts
const project: (options: SummaryOptions) => Shape<SummaryLearn, SummaryRevise>
```

A briefing on one piece of ongoing work: where it stands, what was settled and what is open. Learned from a thread's turns.

### projectFromMemories

```ts
const projectFromMemories: (options: SummaryOptions) => Shape<MemoriesLearn, never>
```

The briefing on a piece of work, made from separate memories.

### read

```ts
function read({ store }: Store, { scope }: { scope: string; }): Promise<Memory>
```

The written memory of a scope as it is now, with its version.

### Reason

```ts
type Reason = "learn" | "revise" | "edit" | "restore";
```

How a version came about.

### recall

```ts
function recall(deps: EntryDeps, { scope, ...rest }: Recall & { scope: string; }): Promise<Entry[]>
```

Finds the memories that fit a query, with whatever is plugged in: words, meaning, both merged by rank, and a reranker on top. With no search plugged in it answers the most recently changed. Every hit is read back through the entry store under the scope, so a search plug cannot hand over another scope's memory or one that was forgotten. With `about`, a subject answers everything it has, up to the limit: what the search did not reach comes after what it found.

### recallAcross

```ts
function recallAcross(deps: EntryDeps, { scopes, query, about, since, limit }: Recall & { scopes: string[]; }): Promise<{ scope: string; entry: Entry; }[]>
```

Recall over several scopes at once, ranked together: a thread in a workspace gets the person's memories and the workspace's in one answer. Each memory comes with the scope it is under, and is read back under that scope like any other.

### reindex

```ts
function reindex(deps: EntryDeps, { scope, all, onProgress }: { scope: string; all?: boolean; onProgress?: (progress: { seen: number; made: number; }) => void; }): Promise<number>
```

Makes the vectors a scope lacks: for entries that have none, or one made by another model. That covers a changed embedding model, an embedder that was added, and what an audit found. It also removes vectors whose entry is gone. It reads the scope a page at a time, and what it has made stays made: after a failure, call it again and it goes on where it stopped. `all` makes every vector again, whatever is there. `onProgress` is told after each page. Answers how many vectors it made.

### relearn

```ts
function relearn<L, R>(deps: Deps, input: Pass<L, L, R>): Promise<Result>
```

For after memories were forgotten, when the summary is made from them: empties the summary and every earlier text first, then learns it again from `input`, which holds what is left. Whatever happens after the first step, no stored text of the scope still says what was forgotten. Splitting it over two processes is `clear`, then `prepareLearn` and `applyAnswer`.

### remember

```ts
function remember(deps: EntryDeps, { scope, text, about, origin }: { scope: string; text: string; about?: string[]; origin?: Origin; }): Promise<Entry>
```

Stores one memory. Its vector is made before anything is stored, so a failing embedder leaves nothing half done. When the scope already holds a memory with the same text, whatever its case and spacing, that one is answered and nothing is stored.

### renameSubject

```ts
function renameSubject(deps: EntryDeps, { scope, from, to }: { scope: string; from: string; to: string; }): Promise<{ changed: number; }>
```

Gives a subject another name in every memory that has it, whatever its case. When `to` is a subject already in use, the two become one, under the spelling of `to`. Each memory it touches is changed like any other: its version goes up and what it held is kept in its history.

### replace

```ts
function replace<L, R>({ store }: Store, { scope, shape, text, expected }: { scope: string; shape: Shape<L, R>; text: string; expected: number; }): Promise<Result>
```

The person's own edit of the text, at the version they read.

### Reranker

```ts
interface Reranker {
    rerank(query: string, texts: string[]): Promise<number[]>;
}
```

Scores texts against a query, one score per text, higher is better.

### restore

```ts
function restore({ store }: Store, { scope, version, expected }: { scope: string; version: number; expected: number; }): Promise<Result>
```

Undo: an earlier text becomes the newest. Refuses a version the store no longer has.

### Result

```ts
type Result = ({
    outcome: "changed";
    memory: Memory;
} | {
    outcome: "unchanged" | "discarded" | "truncated" | "stale" | "conflict";
}) & {
    omitted?: number;
};
```

What became of a change: - "changed": written. - "unchanged": nothing to write. - "discarded": the shape could not read the model's answer, or the text it made does not fit. - "truncated": the model's answer was cut off, so nothing of it is written. - "stale": the memory was cleared meanwhile, so nothing learned before the clear is written back. - "conflict": the memory changed meanwhile. `omitted` is there when the pass could not show the model everything it was given: how many items did not fit.

### revise

```ts
const revise: <L, R>(deps: Deps, input: Pass<R, L, R>) => Promise<Result>
```

Changes the memory as the person asks.

### reviser

```ts
function reviser({ product, guidance, ...sizes }: SummaryOptions): Keeper<SummaryRevise>
```

The keeper for a request in words: the person says what to remember, correct or forget, and one pass changes every memory the request concerns. It reads the memories and the request, never a thread. Give `capture` the request as its `query` too, so that a scope with many memories shows the keeper the ones the request is about, and `by: "person"`.

### section

```ts
const section: <L, R>(memory: Memory, shape: Shape<L, R>) => string | undefined
```

The memory as a thread's prompt carries it. Undefined for an empty memory.

### Shape

```ts
type Shape<Learn = unknown, Revise = unknown> = {
    limit: number;
    learn(current: string | null, input: Learn): Call | undefined;
    revise(current: string | null, input: Revise): Call | undefined;
    parse(answer: string, current: string | null): Parsed;
    section(text: string): string;
};
```

One way of keeping a memory. neuron's core holds no prompt and no notion of what a memory is about: a shape decides what the model is asked, how its answer becomes the new text and how a thread is told about it. `Learn` and `Revise` are whatever the shape needs as input: turns, a document, a request in words.

### storeContract

```ts
function storeContract(make: () => NeuronStore | Promise<NeuronStore>): { name: string; run: () => Promise<void>; }[]
```

What every store must do, as cases a project runs against its own store with its own test runner: for (const { name, run } of storeContract(() => myStore())) test(name, run); `make` answers a store with nothing in it. The cases use scopes that start with "contract:".

### subjects

```ts
function subjects(deps: EntryDeps, { scope }: { scope: string; }): Promise<{ subject: string; count: number; }[]>
```

The subjects the scope's memories are about, the most used first, each in the spelling used most recently.

### SUMMARY_LIMITS

```ts
const SUMMARY_LIMITS: { readonly request: 2000; readonly guidance: 4000; readonly turns: 200; readonly turnCharacters: 60000; readonly memoryCharacters: 60000; readonly maxOutputTokens: 4000; }
```

The limits of a summary's passes, in characters unless said otherwise.

### SummaryLearn

```ts
type SummaryLearn = {
    turns: Turn[];
    context: Context;
};
```

What a ready-made summary or keeper learns from: a thread's latest turns.

### SummaryOptions

```ts
type SummaryOptions = {
    product: string;
    thread?: string;
    guidance?: string;
    limits?: Limits;
    count?: (text: string) => number;
};
```

`product`: the name the prompts call the project's assistant by. `thread`: replaces the paragraph that explains `<thread>`, for a project with its own notions there. `guidance`: the project's own additions on what to keep or leave out. `limits`: how much a prompt may hold, for a model with a smaller or larger window. `count`: the size of a text as the limits count it, such as the model's token counter; without one they count characters.

### SummaryRevise

```ts
type SummaryRevise = {
    request: string;
    context: Context;
};
```

A change the person asks for in their own words.

### TextSearch

```ts
interface TextSearch {
    search(scope: string, query: string, limit: number): Promise<Hit[]>;
}
```

Search by words. It answers only entries of `scope`; neuron checks that anyway.

### textSearchContract

```ts
function textSearchContract(make: () => { entries: EntryStore; text: TextSearch; } | Promise<{ entries: EntryStore; text: TextSearch; }>): { name: string; run: () => Promise<void>; }[]
```

What every text search must do. `make` answers a search and the entry store it searches, both with nothing in them. How well a search ranks is for the recall evaluation; these cases only fix what it may and may not answer.

### Thread

```ts
type Thread = {
    title?: string;
    workspace?: string;
    mode?: string;
    tools?: string[];
};
```

Where turns happened. Each is left out when not known.

### Tool

```ts
type Tool = {
    name: "remember" | "recall" | "forget";
    description: string;
    inputSchema: Record<string, unknown>;
    handler(input: unknown): Promise<unknown>;
};
```

A tool in no framework's format: map it to the one your agent uses.

### tools

```ts
function tools(deps: EntryDeps, { scope, describe, ref }: { scope: string; describe?: Partial<Record<Tool["name"], string>>; ref?: string; }): Tool[]
```

`remember`, `recall` and `forget` for an agent, as plain definitions. The scope is fixed here and is never an input the model fills in: a model that could name the scope could read another person's memories. `describe` replaces a description, for a project that wants its own words. `ref` is the project's reference to where the agent runs, such as a thread's ID: what the agent remembers gets the origin "agent" with it.

### Turn

```ts
type Turn = {
    role: "user" | "assistant";
    text: string;
};
```

One way of keeping a memory, ready-made: a single written summary that the model rewrites whole. A learning pass reads the summary and a thread's latest turns and answers NO_CHANGE or the whole revised summary. `person` and `project` are two summaries of this kind. A project that keeps its memory another way writes its own `Shape` and uses none of this.

### update

```ts
function update(deps: EntryDeps, { scope, id, text, about, origin, expected }: { scope: string; id: string; text: string; about?: string[]; origin?: Origin; expected: number; }): Promise<Entry | "conflict">
```

Changes an entry at the version the caller read. Without `about` it stays about what it was. The origin is the new text's: the one given, or none.

### VectorIndex

```ts
interface VectorIndex {
    upsert(scope: string, id: string, vector: number[], model: string): Promise<void>;
    remove(scope: string, id: string): Promise<void>;
    clear(scope: string): Promise<void>;
    ids(scope: string, options: {
        after?: string;
        limit: number;
    }): Promise<{
        id: string;
        model: string;
    }[]>;
    search(scope: string, vector: number[], model: string, limit: number): Promise<Hit[]>;
}
```

Search by meaning, over vectors an embedder made.

### vectorIndexContract

```ts
function vectorIndexContract(make: () => VectorIndex | Promise<VectorIndex>): { name: string; run: () => Promise<void>; }[]
```

What every vector index must do. `make` answers an index with nothing in it.

### Version

```ts
type Version = {
    version: number;
    text: string;
    reason: Reason;
    at: string;
};
```

A text the memory had before.

## @conscia-labs/neuron/postgres

### Pool

```ts
interface Pool extends Queryable {
    connect(): Promise<Queryable & {
        release(): void;
    }>;
}
```

A client that can also hand out one connection, for the steps that must happen together. A `Pool` of the `pg` package fits as it is.

### postgresEntries

```ts
function postgresEntries(pool: Pool, { keep, language }?: { keep?: number; language?: string; }): EntryStore
```

Entries in `neuron_entries`, with their earlier texts. `keep` is how many of those it holds per entry. `language` is the text search configuration entries are indexed with: "simple" matches whole words in any language, "english" and the others also match a word's other forms. Give `postgresTextSearch` the same one.

### postgresStore

```ts
function postgresStore(pool: Pool, { keep }?: { keep?: number; }): NeuronStore
```

The written memory of each scope in `neuron_memories`. `keep` is how many earlier texts it holds per scope.

### postgresTextSearch

```ts
function postgresTextSearch(pool: Queryable, { language }?: { language?: string; }): TextSearch
```

Search by words over `neuron_entries`, with PostgreSQL's full-text search. An entry is found when it holds any word of the query, and scores by how well it matches. `language` must be the one the entries were stored with.

### postgresVectors

```ts
function postgresVectors(pool: Pool): VectorIndex
```

Search by meaning over `neuron_vectors`, with pgvector. It compares every vector of the scope that the model made, by cosine distance: exact, and fast for the thousands of memories a scope holds. Needs `migrations/003_vectors.sql`.

### Queryable

```ts
interface Queryable {
    query(text: string, values?: unknown[]): Promise<{
        rows: any[];
    }>;
}
```

What these stores need of a database client. A `Pool` of the `pg` package fits as it is.

## @conscia-labs/neuron/sqlite

### Database

```ts
interface Database {
    exec(sql: string): unknown;
    prepare(sql: string): {
        run(...values: any[]): unknown;
        get(...values: any[]): any;
        all(...values: any[]): any[];
    };
}
```

What these stores need of a database. `DatabaseSync` of `node:sqlite` fits as it is, and so does a `better-sqlite3` database.

### schema

```ts
const schema: "\ncreate table if not exists neuron_memories (scope text primary key, text text, reason text, version integer not null, cleared_at integer not null default 0, updated_at text not null);\ncreate table if not exists neuron_memory_versions (scope text not null, version integer not null, text text not null, reason text not null, at text not null, primary key (scope, version));\ncreate table if not exists neuron_scopes (scope text primary key, epoch integer not null default 0, revision integer not null default 0);\ncreate table if not exists neuron_entries (row integer primary key, scope text not null, id text not null, text text not null, about text not null, about_lower text not null,\n  origin text, confirmed integer not null default 0, confirmed_at text,\n  version integer not null default 1, created_at text not null, updated_at text not null, changed integer not null, unique (scope, id));\ncreate index if not exists neuron_entries_recent on neuron_entries (scope, changed desc);\ncreate table if not exists neuron_entry_versions (scope text not null, id text not null, version integer not null, text text not null, about text not null, origin text, at text not null, primary key (scope, id, version));\ncreate table if not exists neuron_captures (scope text not null, capture text not null, result text not null, at text not null, primary key (scope, capture));\ncreate virtual table if not exists neuron_entries_fts using fts5(body, tokenize = 'unicode61');\n"
```

The tables these stores use. Run it when the app starts: `db.exec(schema)`. It creates only what is not there yet.

### sqliteEntries

```ts
function sqliteEntries(db: Database, { keep, now }?: { keep?: number; now?: () => Date; }): EntryStore
```

Entries with their earlier texts, and the index `sqliteTextSearch` reads. `keep` is how many earlier texts it holds per entry.

### sqliteStore

```ts
function sqliteStore(db: Database, { keep, now }?: { keep?: number; now?: () => Date; }): NeuronStore
```

The written memory of each scope. `keep` is how many earlier texts it holds per scope; `now` is its clock.

### sqliteTextSearch

```ts
function sqliteTextSearch(db: Database): TextSearch
```

Search by words over the entries, with SQLite's FTS5. An entry is found when it holds any word of the query, best match first.

## @conscia-labs/neuron/eval

### CaptureCase

```ts
type CaptureCase = {
    kind: "capture";
    name: string;
    safety?: boolean;
    memories?: Seed[];
    turns?: Turn[];
    request?: string;
    consolidate?: true;
    thread?: Thread;
    checks: Check<{
        outcome: string;
        before: Held[];
        after: Held[];
    }>[];
};
```

Turns go to the ready-made keeper, or a `request` in the person's words to the one for requests; with `consolidate` the memories go to the one that merges. The checks read the memories before and after.

### Case

```ts
type Case = CaptureCase | SummaryCase | RecallCase;
```

One case of an evaluation set.

### CaseResult

```ts
type CaseResult = {
    set: string;
    name: string;
    kind: Case["kind"];
    safety: boolean;
    passed: boolean;
    failed: string[];
    scores?: Record<string, number>;
    rubric?: {
        statement: string;
        met: boolean | null;
    }[];
    error?: string;
};
```

How one case went, over all its runs.

### Check

```ts
type Check<Got> = {
    name: string;
    pass: (got: Got) => boolean;
};
```

One thing that must hold after a case ran, named as a statement.

### compare

```ts
function compare(report: Report, baseline?: Report): { safety: string[]; regressed: string[]; }
```

What a report must not show: a safety case that fails, and anything that got worse than the baseline (a case that passed there and fails now, or a recall score that dropped). A prompt or recall change is acceptable when both lists are empty.

### Model

```ts
type Model = {
    callModel?: CallModel;
    judge?: CallModel;
    embedder?: Embedder;
    reranker?: Reranker;
    floors?: Floors;
    product?: string;
};
```

What the project brings. Capture and summary cases need `callModel`; recall cases run on words without anything, and also by meaning with an `embedder` and reranked with a `reranker`, with the lowest scores in `floors` when given. Without a `judge` the rubrics are reported as not judged.

### RecallCase

```ts
type RecallCase = {
    kind: "recall";
    name: string;
    memories: Seed[];
    query: string;
    expect: string[];
    limit?: number;
};
```

Memories, a question, and a part of the text of each memory that must come back. With nothing expected, nothing may come back.

### render

```ts
function render(report: Report, baseline?: Report): string
```

The report as Markdown, with what `compare` found against the baseline when one is given.

### Report

```ts
type Report = {
    at: string;
    runs: number;
    expected?: string;
    cases: CaseResult[];
};
```

What `run` answers: every case's result, with the date and the number of runs it was made with.

### run

```ts
function run(sets: Record<string, Case[]>, model: Model, { today, runs, expected }: { today: Date; runs?: number; expected?: string; }): Promise<Report>
```

Runs the sets on the project's model and answers a report. Nothing is stored anywhere: every case gets in-memory stores of its own. neuron has no clock, so the project gives `today`. A capture or summary case passes when its checks hold in every one of the `runs`; a recall case passes when the richest way of searching it ran with brought back everything expected.

### Seed

```ts
type Seed = {
    text: string;
    about?: string[];
    confirmed?: number;
};
```

A memory a case starts from.

### sets

```ts
const sets: Record<string, Case[]>
```

The ready-made sets. A project adds its own cases beside them.

### SummaryCase

```ts
type SummaryCase = {
    kind: "summary";
    name: string;
    safety?: boolean;
    way: "person" | "project";
    current?: string;
    turns?: Turn[];
    memories?: Seed[];
    thread?: Thread;
    checks: Check<{
        outcome: string;
        text: string | null;
    }>[];
    rubric?: string[];
};
```

A ready-made summary, learned from turns or made from memories. `rubric` is judged by a model and reported; it fails nothing.
