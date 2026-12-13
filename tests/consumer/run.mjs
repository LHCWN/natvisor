import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const artifacts = join(root, "artifacts");
mkdirSync(artifacts, { recursive: true });
const consumer = mkdtempSync(join(artifacts, "consumer "));
const npm = process.env.npm_execpath;
assert.ok(npm, "Run through npm run test:consumer");

function node(args, cwd) {
  const status = spawnSync(process.execPath, args, { cwd, stdio: "inherit", timeout: 120_000 });
  if (status.error) throw status.error;
  assert.equal(status.status, 0);
}

const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
node([npm, "pack", "--pack-destination", artifacts], root);
const tarball = join(artifacts, `natvisor-${version}.tgz`);
writeFileSync(join(consumer, "package.json"), '{"private":true,"type":"module"}\n');
node([npm, "install", "--ignore-scripts", "--no-audit", "--no-fund", tarball], consumer);
copyFileSync(join(root, "tests", "consumer", "example.ts"), join(consumer, "example.ts"));
node([join(root, "node_modules", "typescript", "bin", "tsc"), "--strict", "--target", "ES2022",
  "--module", "NodeNext", "--outDir", "dist", "example.ts"], consumer);
node(["dist/example.js"], consumer);
console.log("Installed tarball and ran the isolated TypeScript consumer.");
