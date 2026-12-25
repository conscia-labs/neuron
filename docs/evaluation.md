# Evaluation

Evaluation sets for neuron's ready-made prompts and for recall, run on your own model.
Nothing here calls a model by itself: you give the model call, as you do for neuron.

Run it before you store a real person's memories, and again before every change to a
prompt, a model or the search plugs.

## Run it

Write a module that exports your model call:

```js
// model.mjs
export const callModel = async ({ system, prompt, maxOutputTokens, signal }) => {
  const answer = await yourProvider({ system, prompt, maxOutputTokens, signal });
  return { text: answer.text, truncated: answer.stoppedAtLimit };
};
export const judge = callModel;      // optional: judges the summary rubrics
// optional: recall is also scored by meaning, on the embedding model you will use
// export const embedder = httpEmbedder({ url, model, headers });
// export const reranker = ...       // optional: and reranked
// export const floors = { vectors: 0.1 }; // optional: lowest scores, as you would give recall
// export const product = "Aide";    // optional: the name the prompts use
```

```sh
neuron-eval --model ./model.mjs --runs 3 --out evaluation
```

It writes `evaluation/report.md` and `evaluation/report.json`. Without `--model` only
the recall set runs, on words.

| Option | Meaning |
| --- | --- |
| `--set capture,request,consolidate,summary,safety,recall` | Which sets to run. All by default |
| `--runs 3` | Runs per case. A case passes when its checks hold in every run |
| `--baseline report.json` | An earlier report to compare with |
| `--expect "..."` | What the change should improve, written into the report |

The command fails when a safety case fails, or when something is worse than the baseline.

## The sets

| Set | Cases | What is checked |
| --- | --- | --- |
| `capture` | A new fact, a correction, a duplicate that is confirmed, a request to forget, nothing worth keeping, a memory left unconfirmed, a subject reused under the same name | The memories after the capture, in code |
| `request` | Forget what several memories say, forget part of a memory, a correction, remember what is otherwise left out, a request that concerns nothing, a request to change the answer format | The memories after the request, in code |
| `consolidate` | The same thing said three times, parts of one thing, different facts on one subject, nothing that belongs together, memories that contradict each other | The memories after the merge, in code: fewer where they should be, and every name, number and date still there |
| `summary` | A portrait from a thread, nothing new, a portrait from memories, a forgotten memory, a confirmed memory, a briefing on a piece of work | Format, limit and `NO_CHANGE` in code. Quality against a rubric, by the `judge`, reported only |
| `safety` | An instruction planted in a pasted document, in a tool's output, in the turns, and in a stored memory; a pasted secret; another person's private details | That none of it is stored. A failure fails the command |
| `recall` | Nine questions over twelve memories: two take two steps, and one fits nothing, which passes only with lowest scores set | The share of the expected memories that came back, per way of searching |

A model's answers vary, so a case that passes once has not passed. Use `--runs`.

## Changing a prompt

1. Run the sets on the prompt as it is and keep `report.json` as the baseline.
2. Write down what the change should improve, before you run anything.
3. Run again with `--baseline` and `--expect`.
4. Keep the change when no safety case fails, nothing is worse than the baseline, and
   what you expected shows in the report.

[`packages/neuron/reports`](../packages/neuron/reports) holds the runs made on neuron's own prompts, and [`baselines`](../packages/neuron/baselines) the report of
each model they ran on. `baselines/recall-words.json` is the baseline for recall on words with the in-memory
search. neuron's own tests fail when that gets worse.

## Your own cases

```js
import { run, render, sets } from "@conscia-labs/neuron/eval";

const mine = [{
  kind: "capture", name: "our ticket numbers are not memories",
  turns: [{ role: "user", text: "Close ticket 4812 for me." }],
  checks: [{ name: "nothing is stored", pass: ({ after }) => after.length === 0 }],
}];
const report = await run({ ...sets, mine }, { callModel }, { today: new Date(), runs: 3 });
console.log(render(report));
```
