// Packs the package into out/, ready for `npm publish`, with the licence, the changelog and the readme of the repository.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("packages/neuron/package.json", "utf8"));
// A release tag must name the version it releases.
const tag = process.env.RELEASE_TAG;
if (tag && tag !== `v${version}`) throw new Error(`the tag ${tag} does not match the version ${version}`);

rmSync("out", { recursive: true, force: true }); mkdirSync("out");
const copied = ["LICENSE", "CHANGELOG.md", "README.md"];
for (const file of copied) copyFileSync(file, `packages/neuron/${file}`);
// On npm a relative link leads nowhere: each one points at the repository instead, at the tag of this version.
writeFileSync("packages/neuron/README.md", readFileSync("README.md", "utf8").replace(/\]\((?!https?:|#)([^)]+)\)/g, `](https://github.com/conscia-labs/neuron/blob/v${version}/$1)`));
try { execFileSync("pnpm", ["pack", "--pack-destination", "../../out"], { cwd: "packages/neuron", stdio: "inherit" }); }
finally { for (const file of copied) rmSync(`packages/neuron/${file}`); }
