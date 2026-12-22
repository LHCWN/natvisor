import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transpile } from "natvisor";
import { loadCorpus, projects } from "./projects.mjs";

function verifyGlmCoverage(coverage) {
  assert.equal(coverage.rules.length, 27, `${coverage.target} GLM rule inventory`);
  for (const rule of coverage.rules) {
    assert.equal(rule.status, "accepted",
      `${coverage.target} must accept GLM ${rule.type}${rule.diagnostics[0] ? ": " + rule.diagnostics[0].code : ""}`);
  }
}

const reports = resolve(process.env.NATVISOR_CORPUS_REPORTS || "artifacts/corpus/reports");
const requested = process.argv.slice(2);
for (const id of requested) {
  if (!projects.some((project) => project.id === id)) throw Error("Unknown corpus project: " + id);
}
mkdirSync(reports, { recursive: true });
for (const project of projects) {
  if (requested.length && !requested.includes(project.id)) continue;
  const { path, source } = loadCorpus(project);
  if (!source) {
    console.log(`BLOCKED ${project.id} missing ${path}`);
    if (requested.includes(project.id)) process.exitCode = 1;
    continue;
  }
  const sha256 = createHash("sha256").update(source).digest("hex");
  for (const target of ["gdb", "lldb"]) {
    const result = transpile([{ name: project.natvis, text: source.toString("utf8") }], target, { mode: "partial" });
    const accepted = result.coverage.rules.filter(({ status }) => status === "accepted").length;
    console.log(`${project.id} ${target} ${accepted}/${result.coverage.rules.length} compiled (${result.status})`);
    const output = { status: result.status, revision: project.revision, sha256, ...result.coverage };
    writeFileSync(join(reports, `${project.id}-${target}.json`), JSON.stringify(output, null, 2) + "\n");
    if (project.id === "glm") {
      verifyGlmCoverage(result.coverage);
      console.log(`glm ${target} PASS full coverage`);
    }
    if (project.expectedRuleCount !== undefined) {
      assert.equal(result.coverage.rules.length, project.expectedRuleCount, `${project.id} ${target} rule count`);
    }
    if (project.minimumAccepted !== undefined) {
      assert.ok(accepted >= project.minimumAccepted, `${project.id} ${target} accepted ${accepted} < ${project.minimumAccepted}`);
    }
  }
}
