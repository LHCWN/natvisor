#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
    cat <<'HELP'
Fetch pinned corpus checkouts into artifacts/corpus/cache.

Usage: scripts/fetch-corpus.sh [project ...]

Defaults to every project in tests/corpus/manifest.json. Set
NATVISOR_CORPUS_ROOT to choose a different cache directory.
HELP
    exit 0
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
destination=${NATVISOR_CORPUS_ROOT:-"$root/artifacts/corpus/cache"}
node --input-type=module - "$root" "$destination" "$@" <<'NODE'
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [root, destination, ...requested] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(join(root, "tests/corpus/manifest.json"), "utf8"));
const ids = requested.length ? requested : manifest.projects.map((entry) => entry.id);
for (const id of ids) {
  const entry = manifest.projects.find((item) => item.id === id);
  if (!entry) throw Error(`Unknown corpus project ${id}`);
  const directory = resolve(destination, entry.checkout ?? entry.id);
  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true });
    const commands = [
      ["init", directory],
      ["-C", directory, "fetch", "--depth=1", entry.repository, entry.revision],
      ["-C", directory, "checkout", "--detach", "FETCH_HEAD"],
    ];
    for (const args of commands) {
      const result = spawnSync("git", args, { stdio: "inherit" });
      if (result.status !== 0) throw Error(`git ${args.join(" ")} failed`);
    }
  }
  const revision = spawnSync("git", ["-C", directory, "rev-parse", "HEAD"], { encoding: "utf8" });
  if (revision.status !== 0 || revision.stdout.trim() !== entry.revision) {
    throw Error(`Unexpected revision in ${directory}; expected ${entry.revision}`);
  }
  if (!existsSync(join(directory, entry.natvis))) {
    throw Error(`Missing ${entry.natvis} in ${directory}`);
  }
}
NODE
