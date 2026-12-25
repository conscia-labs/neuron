// Writes docs/api.md from the source: every name the package exports, with its declaration and its comment. With --check it
// writes nothing and fails when a name has no comment or the file is out of date, so the reference cannot fall behind.
import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

const paths = ["", "/postgres", "/sqlite", "/eval"];
const { options } = ts.convertCompilerOptionsFromJson(JSON.parse(readFileSync("tsconfig.base.json", "utf8")).compilerOptions, ".");
const entries = paths.map(path => `packages/neuron/src${path}/index.ts`);
const program = ts.createProgram(entries, { ...options, noEmit: true });
const checker = program.getTypeChecker(), printer = ts.createPrinter({ removeComments: true });

const undocumented = [];
const lines = ["# API reference", "", "Generated from the source by `pnpm api`. Every name the package exports is here, under the path it is imported from, with its declaration and what the source says about it. The [design](design.md) explains how they fit together.", ""];
for (const [at, path] of paths.entries()) {
  const file = program.getSourceFile(entries[at]);
  const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(file)).map(symbol => ({ name: symbol.name, symbol: symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol })).sort((a, b) => a.name.localeCompare(b.name));
  lines.push(`## @conscia-labs/neuron${path}`, "");
  for (const { name: exportName, symbol } of exported) {
    const declaration = symbol.declarations?.[0];
    if (!declaration || !declaration.getSourceFile().fileName.includes(`packages/neuron/src${path}/`) || (!path && /src\/(postgres|sqlite|eval)\//.test(declaration.getSourceFile().fileName))) continue; // declared under another path: documented there
    const about = ts.displayPartsToString(symbol.getDocumentationComment(checker)).replace(/\s*\n\s*/g, " ").trim();
    if (!about) undocumented.push(`neuron${path}: ${exportName}`);
    // A function or a constant by its type, a type by its declaration.
    const node = ts.isVariableDeclaration(declaration) ? declaration.parent.parent : declaration;
    const shown = ts.isFunctionDeclaration(node) ? `function ${exportName}${checker.signatureToString(checker.getSignatureFromDeclaration(node), node, ts.TypeFormatFlags.NoTruncation)}`
      : ts.isVariableStatement(node) ? `const ${exportName}: ${checker.typeToString(checker.getTypeOfSymbol(symbol), declaration, ts.TypeFormatFlags.NoTruncation)}`
      : printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()).replace(/^export /, "");
    lines.push(`### ${exportName}`, "", "```ts", shown, "```", "", about, "");
  }
}
const text = lines.join("\n");
if (process.argv.includes("--check")) {
  if (undocumented.length) throw new Error(`exported without a comment: ${undocumented.join(", ")}`);
  if (readFileSync("docs/api.md", "utf8") !== text) throw new Error("docs/api.md is out of date: run pnpm api");
} else {
  writeFileSync("docs/api.md", text);
  console.log(`docs/api.md: ${text.split("\n### ").length - 1} names${undocumented.length ? `, without a comment: ${undocumented.join(", ")}` : ""}`);
}
