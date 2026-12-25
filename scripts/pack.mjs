// Packs every package into out/, ready for `npm publish`. Each gets the licence and the changelog of the repository, and
// the core gets its readme. pnpm writes the version of a workspace dependency into the packed manifest.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const packages = ["neuron", "neuron-postgres", "neuron-sqlite", "neuron-eval"];
const versions = new Set(packages.map(name => JSON.parse(readFileSync(`packages/${name}/package.json`, "utf8")).version));
if (versions.size !== 1) throw new Error(`the packages are released together and must have one version, not ${[...versions].join(", ")}`);
// A release tag must name the version it releases.
const tag = process.env.RELEASE_TAG;
if (tag && tag !== `v${[...versions][0]}`) throw new Error(`the tag ${tag} does not match the version ${[...versions][0]}`);

rmSync("out", { recursive: true, force: true }); mkdirSync("out");
for (const name of packages) {
  const copied = ["LICENSE", "CHANGELOG.md", ...(name === "neuron" ? ["README.md"] : [])];
  for (const file of copied) copyFileSync(file, `packages/${name}/${file}`);
  try { execFileSync("pnpm", ["pack", "--pack-destination", "../../out"], { cwd: `packages/${name}`, stdio: "inherit" }); }
  finally { for (const file of copied) rmSync(`packages/${name}/${file}`); }
}
