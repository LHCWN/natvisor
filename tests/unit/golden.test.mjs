import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseNatvis, generateGdb, generateLldb } from "natvisor";

const input = new URL("../golden/minimal.natvis", import.meta.url);
const snapshot = JSON.parse(readFileSync(new URL("../golden/minimal.json", import.meta.url), "utf8"));
const parsed = parseNatvis([{ name: "minimal.natvis", text: readFileSync(input, "utf8") }]);

for (const [target, generate] of [["gdb", generateGdb], ["lldb", generateLldb]]) {
  test(`golden ${target} script and coverage`, () => {
    const result = generate(parsed);
    assert.equal(result.status, "success");
    assert.deepEqual(result.coverage, snapshot[target].coverage);
    assert.equal(createHash("sha256").update(result.code).digest("hex"), snapshot[target].sha256);
  });
}
