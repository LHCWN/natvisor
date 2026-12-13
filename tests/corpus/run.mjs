import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transpile } from "natvisor";

const manifest = JSON.parse(readFileSync(new URL("manifest.json", import.meta.url), "utf8"));
const root = resolve(process.env.NATVISOR_CORPUS_ROOT || "artifacts/corpus/cache");
const reports = resolve(process.env.NATVISOR_CORPUS_REPORTS || "artifacts/corpus/reports");
const requested = process.argv.slice(2);
for (const id of requested) {
  if (!manifest.projects.some((project) => project.id === id)) throw Error("Unknown corpus project: " + id);
}
mkdirSync(reports, { recursive: true });
for (const project of manifest.projects) {
  if (requested.length && !requested.includes(project.id)) continue;
  const checkout = project.checkout ?? project.id;
  const path = (checkout === "llvm" && process.env.NATVISOR_LLVM_CHECKOUT) || join(root, checkout);
  const natvis = join(path, project.natvis);
  if (!existsSync(natvis)) {
    console.log(`BLOCKED ${project.id} missing ${natvis}`);
    if (requested.includes(project.id)) process.exitCode = 1;
    continue;
  }
  const revision = spawnSync("git", ["-C", path, "rev-parse", "HEAD"], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" });
  if (revision.status !== 0 || revision.stdout.trim() !== project.revision) {
    throw Error(`Checkout for ${project.id} is not at ${project.revision}`);
  }
  const unchanged = spawnSync("git", ["-C", path, "diff", "--quiet", "HEAD", "--", project.natvis], { stdio: "ignore" });
  if (unchanged.status !== 0) throw Error("The Natvis input differs from the pinned checkout: " + natvis);
  const source = readFileSync(natvis, "utf8");
  const sha256 = createHash("sha256").update(readFileSync(natvis)).digest("hex");
  for (const target of ["gdb", "lldb"]) {
    const result = transpile([{ name: project.natvis, text: source }], target, { mode: "partial" });
    const accepted = result.coverage.rules.filter(({ status }) => status === "accepted").length;
    console.log(`${project.id} ${target} ${accepted}/${result.coverage.rules.length} compiled (${result.status})`);
    const output = { status: result.status, revision: project.revision, sha256, ...result.coverage };
    writeFileSync(join(reports, `${project.id}-${target}.json`), JSON.stringify(output, null, 2) + "\n");
  }
}
