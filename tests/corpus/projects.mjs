import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const { projects } = JSON.parse(readFileSync(new URL("manifest.json", import.meta.url), "utf8"));
const defaultRoot = fileURLToPath(new URL("../../artifacts/corpus/cache", import.meta.url));

export function loadCorpus(project) {
  const checkout = project.checkout ?? project.id;
  const directory = resolve(checkout === "llvm" && process.env.NATVISOR_LLVM_CHECKOUT ||
    join(process.env.NATVISOR_CORPUS_ROOT || defaultRoot, checkout));
  const path = join(directory, project.natvis);
  if (!existsSync(path)) return { directory, path };

  const revision = spawnSync("git", ["-C", directory, "rev-parse", "HEAD"], { encoding: "utf8" });
  if (revision.status !== 0 || revision.stdout.trim() !== project.revision) {
    throw Error(`Checkout for ${project.id} must be at ${project.revision} (${directory})`);
  }
  const unchanged = spawnSync("git", ["-C", directory, "diff", "--quiet", "HEAD", "--", project.natvis]);
  if (unchanged.status !== 0) throw Error("The Natvis input differs from the pinned checkout: " + path);
  const source = readFileSync(path);
  if (project.sha256 !== undefined) {
    const digest = createHash("sha256").update(source).digest("hex");
    if (digest !== project.sha256) {
      throw Error(`The Natvis input digest ${digest} does not match ${project.sha256}: ${path}`);
    }
  }
  return { directory, path, source };
}
