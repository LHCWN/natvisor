import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateGdb, generateLldb, parseNatvis } from "natvisor";
import { afterResume, expectations } from "./cases.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const windows = process.platform === "win32";
const live = windows || process.argv.includes("--live");
const view = process.env.NATVISOR_VIEW ?? "";
const stringView = process.argv.includes("--string-view");
const llvm = process.argv.includes("--llvm");
const profile = llvm ? (stringView ? "llvm-string-view" : "llvm") : live ? "live" : "elf";
const directory = resolve(process.env.NATVISOR_ARTIFACTS || join(root, "artifacts", "debuggers", profile));
const fixture = join(root, "tests", llvm ? "corpus" : "fixtures");
const llvmCheckout = process.env.NATVISOR_LLVM_CHECKOUT;
const llvmBuild = process.env.NATVISOR_LLVM_BUILD;
if (llvm && (!llvmCheckout || !llvmBuild || live)) {
  throw Error("--llvm requires NATVISOR_LLVM_CHECKOUT and NATVISOR_LLVM_BUILD and currently runs on ELF without launch");
}
const targets = process.env.NATVISOR_TARGETS?.split(",") ?? ["gdb", "lldb"];
const items = llvm ? [
  { variable: "empty", summary: "[]", children: [["[size]", "unsigned long", "0"]] },
  { variable: "single", summary: "[7]", children: [["[size]", "unsigned long", "1"], ["[0]", "int", "7"]] },
  { variable: "many", summary: "5 elements", children: [
    ["[size]", "unsigned long", "5"], ...[7, 8, 9, 10, 11].map((value, index) => [`[${index}]`, "int", String(value)]),
  ] },
  { variable: "empty_ref", summary: stringView ? null : '""', children: [["[size]", "unsigned long", "0"]] },
  { variable: "short_ref", summary: stringView ? "nat" : '"nat"', children: [
    ["[size]", "unsigned long", "3"], ["[0]", "char", "110"], ["[1]", "char", "97"], ["[2]", "char", "116"],
  ] },
  { variable: "binary_ref", summary: stringView ? "a\\0b" : '"a\\u0000b"', children: [
    ["[size]", "unsigned long", "3"], ["[0]", "char", "97"], ["[1]", "char", "0"], ["[2]", "char", "98"],
  ] },
] : expectations(windows, view);
const timeout = Number(process.env.NATVISOR_TIMEOUT_MS ?? 60_000);
mkdirSync(directory, { recursive: true });

async function run(log, file, args, allowedStderr = () => false) {
  const stdoutPath = join(directory, log + ".stdout");
  const stderrPath = join(directory, log + ".stderr");
  const stdoutFd = openSync(stdoutPath, "w");
  const stderrFd = openSync(stderrPath, "w");
  let result;
  try {
    result = await new Promise((resolveRun) => {
      const child = spawn(file, args, { cwd: directory, stdio: ["ignore", stdoutFd, stderrFd] });
      let launchError;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        if (windows && child.pid) {
          const killed = spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
            stdio: "ignore", timeout: 5000,
          });
          if (killed.status === 0) return;
        }
        child.kill("SIGKILL");
      }, timeout);
      child.on("error", (error) => { launchError = error; });
      child.on("close", (status, signal) => {
        clearTimeout(timer);
        resolveRun({ status, signal, error: timedOut ? Error(`timeout after ${timeout} ms`) : launchError });
      });
    });
  } finally {
    closeSync(stdoutFd);
    closeSync(stderrFd);
  }
  const stdout = readFileSync(stdoutPath, "utf8");
  const stderr = readFileSync(stderrPath, "utf8");
  writeFileSync(join(directory, log + ".log"), JSON.stringify([file, ...args]) + "\n" +
    stdout + stderr + (result.error ? String(result.error) : ""));
  if (result.error || result.status !== 0) {
    throw Error(`${log} failed (${result.error?.message ?? result.status ?? result.signal}). See ${directory}/${log}.log`);
  }
  for (const line of stderr.split(/\r?\n/u)) {
    if (line && !allowedStderr(line)) throw Error(`Unexpected stderr in ${log}. See ${directory}/${log}.log`);
  }
  return stdout;
}

const build = join(directory, "build");
const cmake = process.env.NATVISOR_CMAKE || "cmake";
const compiler = process.env.NATVISOR_CXX ? [`-DCMAKE_CXX_COMPILER=${process.env.NATVISOR_CXX}`] : [];
const fixtureFlags = llvm ? [`-DLLVM_CHECKOUT=${llvmCheckout}`, `-DLLVM_BUILD=${llvmBuild}`] : [];
await run("configure", cmake, ["-S", fixture, "-B", build, "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", ...compiler, ...fixtureFlags]);
await run("build", cmake, ["--build", build]);
const executable = join(build, `natvisor_fixture${windows ? ".exe" : ""}`);
const natvis = llvm ? "llvm/utils/LLVMVisualizers/llvm.natvis" : "fixture.natvis";
const source = readFileSync(join(llvm ? llvmCheckout : fixture, natvis), "utf8");
const parsed = parseNatvis([{ name: natvis, text: source }]);
const results = {};
async function testDebugger(target) {
  const generate = target === "gdb" ? generateGdb : generateLldb;
  const result = generate(parsed, {
    mode: llvm ? "partial" : "strict", view, stringView, maxChildren: 100_000, maxStringBytes: 8, maxTraversalSteps: 40, maxDepth: 8,
  });
  assert.equal(result.status, llvm ? "partial" : "success", JSON.stringify(result.diagnostics));
  const script = `natvisor_${target}.py`;
  const probe = `probe_${target}.py`;
  writeFileSync(join(directory, script), result.code);
  writeFileSync(join(directory, `coverage_${target}.json`), JSON.stringify(result.coverage, null, 2) + "\n");
  copyFileSync(join(root, "tests", "integration", probe), join(directory, probe));
  await run(`syntax_${target}`, process.env.NATVISOR_PYTHON || (windows ? "python" : "python3"), [
    "-c", "import ast, pathlib, sys; source = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'); ast.parse(source, feature_version=(3,9)); compile(source, sys.argv[1], 'exec')", script,
  ]);
  writeFileSync(join(directory, "cases.json"), JSON.stringify({
    items: items.map(({ variable, sample, raw, lookup }) => ({ variable, sample, raw, lookup: lookup?.[0] })), live,
  }));

  const gdb = target === "gdb";
  const command = gdb ? (process.env.NATVISOR_GDB || "gdb") : (process.env.NATVISOR_LLDB || "lldb");
  await run(`version_${target}`, command, ["--version"]);
  const argumentsFor = (commands) => gdb
    ? ["-nx", "-batch", "-iex", "set auto-load off", executable, ...commands.flatMap((item) => ["-ex", item])]
    : ["--no-lldbinit", "--batch", executable, ...commands.flatMap((item) => ["-o", item])];
  const launch = !live ? [] : gdb
    ? ["set disable-randomization off", "break natvisor_stop", "run"]
    : ["settings set target.disable-aslr false", "breakpoint set -n natvisor_stop", "run"];
  const imports = gdb ? [`source ${script}`, `source ${script}`] : [
    `command script import ${script}`, `command script import -r ${script}`, `command script import ${probe}`,
  ];
  const check = gdb ? `source ${probe}` : "natvisor_probe";
  const version = gdb ? "python import sys; print(sys.version)" : "script import sys; print(sys.version)";
  const print = llvm ? (gdb ? "print single" : "target variable single")
    : gdb ? "print basic" : live ? "frame variable --show-globals basic" : "target variable basic";
  const rawDisplay = llvm ? [] : [gdb ? "print unknown_layout" : "target variable unknown_layout"];
  const commands = [version, ...imports, ...launch, print, ...rawDisplay, check];
  if (live) {
    const resume = gdb
      ? "python import json; open('cases.json', 'w', encoding='utf-8').write(json.dumps({'live': True, 'items': [{'variable':'basic'}, {'variable':'vector'}]}))"
      : "script import json; open('cases.json', 'w', encoding='utf-8').write(json.dumps({'live': True, 'items': [{'variable':'basic'}, {'variable':'vector'}]}))";
    commands.push(resume, "continue", check);
  }
  const output = await run(target, command, argumentsFor(commands), (line) =>
    line.startsWith("[natvisor ") || (live && windows && line.startsWith("warning:")));
  assert.ok(output.includes(llvm ? "[7]" : "number=37"), `${target} did not show the generated summary in its CLI`);
  if (!llvm) assert.ok(output.includes("raw = 99"), `${target} did not show the raw fallback in its CLI`);
  const observations = output.split(/\r?\n/u).filter((line) => line.startsWith("NATVISOR_JSON "))
    .map((line) => JSON.parse(line.slice("NATVISOR_JSON ".length)));
  assert.equal(observations.length, live ? 2 : 1, `${target} reports`);
  const log = readFileSync(join(directory, target + ".log"), "utf8");
  function compare(actual, expected) {
    assert.equal(actual.length, expected.length, target);
    for (const [index, data] of expected.entries()) {
      const name = `${target} ${data.variable}`;
      const observed = actual[index];
      if (data.summaryRegex) assert.match(observed.summary, new RegExp(data.summary), name);
      else assert.equal(observed.summary, data.summary, name);
      assert.deepEqual(observed.children, data.children, name);
      if (data.count !== undefined && target === "lldb") assert.equal(observed.count, data.count, name);
      if (data.sample !== undefined) assert.equal(observed.indexed_reads, data.sample, name + " indexed reads");
      if (data.lookup) assert.deepEqual(observed.lookup, data.lookup, name + " lookup by synthetic name");
      if (data.error) assert.match(log, new RegExp(data.error), name);
    }
  }
  compare(observations[0], items);
  if (live) compare(observations[1], afterResume);
  const scenarios = items.length + (live ? afterResume.length : 0);
  console.log(`${target} PASS ${scenarios} scenarios (${live ? "live" : "ELF globals"})`);
  return { status: "PASS", scenarios };
}

for (const target of targets) {
  assert.ok(target === "gdb" || target === "lldb", `Unknown target ${target}`);
  try {
    results[target] = await testDebugger(target);
  } catch (error) {
    results[target] = { status: "FAIL", message: error.message };
    console.error(`${target} FAIL ${error.message}`);
    process.exitCode = 1;
  }
}
writeFileSync(join(directory, "result.json"), JSON.stringify({ mode: live ? "live" : "elf-globals", view, stringView, results }, null, 2));
