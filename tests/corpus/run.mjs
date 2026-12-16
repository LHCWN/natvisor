import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transpile } from "natvisor";
import { loadCorpus, projects } from "./projects.mjs";

function verifyGlmDiagnostics(coverage) {
  const expectations = [
    ["glm::vec<2,float,*>", "NV_LOCAL_ADDRESS"],
    ["glm::vec<3,float,*>", "NV_LOCAL_ADDRESS"],
    ["glm::vec<3,float,*>", "NV_ELEMENT"],
    ["glm::vec<4,float,*>", "NV_LOCAL_ADDRESS"],
    ["glm::vec<4,float,*>", "NV_ELEMENT"],
    ["glm::vec<2,*,*>", "NV_DEPENDENCY"],
    ["glm::vec<3,*,*>", "NV_DEPENDENCY"],
    ["glm::vec<4,*,*>", "NV_DEPENDENCY"],
    ["glm::qua<*,*>", "NV_DEPENDENCY"],
    ["glm::tdualquat<*>", "NV_DEPENDENCY"],
  ];
  for (const [type, code] of expectations) {
    const rule = coverage.rules.find((entry) => entry.type === type);
    const expected = `${coverage.target} GLM ${type} must report ${code} with an XML line`;
    assert.ok(rule && rule.status !== "accepted" &&
      rule.diagnostics.some((diagnostic) => diagnostic.code === code && diagnostic.line > 0), expected);
  }
  for (const type of ["glm::vec<1,*,*>", ...[1, 2, 3, 4].map((dimension) => `glm::vec<${dimension},bool,*>`)]) {
    const rule = coverage.rules.find((entry) => entry.type === type);
    assert.equal(rule?.status, "accepted", `${coverage.target} must accept GLM ${type}`);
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
      verifyGlmDiagnostics(result.coverage);
      console.log(`glm ${target} PASS expected diagnostics`);
    }
  }
}
