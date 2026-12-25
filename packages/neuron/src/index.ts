// The core: a versioned written memory per scope, whatever it holds and however it is kept.
export type { Answer, Call, CallModel, Memory, NeuronStore, Parsed, Prepared, Reason, Result, Shape, Version } from "./types";
export { applyAnswer, clear, history, learn, prepareLearn, prepareRevise, read, relearn, replace, restore, revise, section } from "./passes";
export { LIMITS, NeuronError, type NeuronEvent } from "./text";
export { memoryStore } from "./memory-store";
export { entryStoreContract, storeContract, textSearchContract, vectorIndexContract } from "./contract";

// Separate memories under a scope, found again by recall. Only an entry store is needed; search, embeddings and reranking are plugs.
export { ENTRY_LIMITS, audit, entryHistory, fitAbout, fitOrigin, forget, forgetAll, listEntries, recall, recallAcross, reindex, remember, renameSubject, subjects, update, type Change, type Embedder, type Entry, type EntryDeps, type EntryStore, type EntryVersion, type Floors, type Hit, type Origin, type Reranker, type TextSearch, type VectorIndex } from "./entries";
export { CAPTURE_LIMITS, applyCapture, capture, consolidate, prepareCapture, type Captured, type Keeper, type Operation, type PreparedCapture } from "./capture";
export { memoryEntries, memoryTextSearch, memoryVectors } from "./memory-entries";
export { exportScope, type Exported } from "./export";
export { httpEmbedder } from "./embedder";

// One ready-made way of keeping a memory: a written summary the model rewrites whole.
export { SUMMARY_LIMITS, fitThread, fitTurns, person, personFromMemories, project, projectFromMemories, type Context, type Limits, type MemoriesLearn, type SummaryLearn, type SummaryOptions, type SummaryRevise, type Thread, type Turn } from "./summary";

// Ready-made ways of working with separate memories: a keeper that captures them from turns, and tools for an agent.
export { consolidator, keeper, reviser } from "./keeper";
export { tools, type Tool } from "./tools";
