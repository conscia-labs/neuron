// Packs the package into out/, ready for `npm publish`, with the licence, the changelog and the readme of the repository.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const { version } = JSON.parse(readFileSync("packages/neuron/package.json", "utf8"));
// A release tag must name the version it releases.
const tag = process.env.RELEASE_TAG;
if (tag && tag !== `v${version}`) throw new Error(`the tag ${tag} does not match the version ${version}`);

rmSync("out", { recursive: true, force: true }); mkdirSync("out");
const copied = ["LICENSE", "CHANGELOG.md", "README.md"];
for (const file of copied) copyFileSync(file, `packages/neuron/${file}`);
try { execFileSync("pnpm", ["pack", "--pack-destination", "../../out"], { cwd: "packages/neuron", stdio: "inherit" }); }
finally { for (const file of copied) rmSync(`packages/neuron/${file}`); }
