#!/usr/bin/env node
// Runs neuron's evaluation sets on a project's own model and writes a report.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import evaluation from "../dist/eval/index.js";

const { values } = parseArgs({ options: { model: { type: "string" }, set: { type: "string" }, runs: { type: "string", default: "1" }, out: { type: "string", default: "evaluation" }, baseline: { type: "string" }, expect: { type: "string" }, help: { type: "boolean" } } });
if (values.help) {
  console.log(`neuron-eval [--model file] [--set capture,request,consolidate,summary,safety,recall] [--runs 1] [--out evaluation] [--baseline report.json] [--expect "what the change should improve"]

--model     a module that exports callModel, and optionally judge, embedder, reranker and product.
            Without it only the recall set runs, on words.
--baseline  an earlier report.json. The command fails when a case that passed there fails now.
A failing safety case always fails the command.`);
  process.exit(0);
}

const model = values.model ? await import(pathToFileURL(resolve(values.model)).href) : {};
const wanted = values.set?.split(",") ?? (values.model ? Object.keys(evaluation.sets) : ["recall"]);
const sets = Object.fromEntries(wanted.map(name => { if (!evaluation.sets[name]) throw new Error(`no set named ${name}`); return [name, evaluation.sets[name]]; }));
const baseline = values.baseline ? JSON.parse(readFileSync(values.baseline, "utf8")) : undefined;

const report = await evaluation.run(sets, model.default ?? model, { today: new Date(), runs: Number(values.runs), ...(values.expect ? { expected: values.expect } : {}) });
mkdirSync(values.out, { recursive: true });
writeFileSync(resolve(values.out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(resolve(values.out, "report.md"), evaluation.render(report, baseline));

const { safety, regressed } = evaluation.compare(report, baseline), passed = report.cases.filter(result => result.passed).length;
console.log(`${passed} of ${report.cases.length} cases passed. Report: ${resolve(values.out, "report.md")}`);
for (const name of safety) console.error(`safety failure: ${name}`);
for (const name of regressed) console.error(`worse than the baseline: ${name}`);
process.exit(safety.length || regressed.length ? 1 : 0);
