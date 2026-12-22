import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateGdb, generateLldb, parseNatvis } from "natvisor";
import { corpusCases } from "../corpus/cases.mjs";
import { loadCorpus, projects } from "../corpus/projects.mjs";
import { afterResume, expectations } from "./cases.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const windows = process.platform === "win32";
const live = windows || process.argv.includes("--live");
const view = process.env.NATVISOR_VIEW ?? "";
const stringView = process.argv.includes("--string-view");
const corpusId = process.argv.find((arg) => arg.startsWith("--corpus="))?.slice("--corpus=".length) ??
  (process.argv.includes("--llvm") ? "llvm" : undefined);
const project = projects.find((entry) => entry.id === corpusId);
if (corpusId !== undefined && (!project || !["glm", "nlohmann-json", "llvm", "clang", "microsoft-stl"].includes(corpusId))) {
  throw Error(`No runtime fixture for ${JSON.stringify(corpusId)}`);
}
const llvm = corpusId === "llvm";
const profile = project ? project.id + (stringView ? "-string-view" : live ? "-live" : "") : live ? "live" : "elf";
const directory = resolve(process.env.NATVISOR_ARTIFACTS || join(root, "artifacts", "debuggers", profile));
const fixture = join(root, "tests", project ? "corpus" : "fixtures");
const llvmBuild = process.env.NATVISOR_LLVM_BUILD;
if (llvm && !llvmBuild) {
  throw Error("--llvm requires NATVISOR_LLVM_BUILD");
}
if (corpusId === "nlohmann-json" && !live) {
  throw Error("nlohmann/json requires --live to initialize its global objects");
}
if (corpusId === "clang" && !live) {
  throw Error("clang requires --live for debugger address-backed views");
}
if (corpusId === "microsoft-stl" && !live) {
  throw Error("microsoft-stl requires --live for MSVC PDB symbols");
}
const corpus = project && loadCorpus(project);
if (corpus && !corpus.source) throw Error(`Missing pinned corpus input ${corpus.path}. See docs/local-testing.md.`);
const verifyResume = live && !project;
const targets = process.env.NATVISOR_TARGETS?.split(",") ?? ["gdb", "lldb"];
let items = project ? corpusCases(project.id, stringView, live, view) : expectations(windows, view, stringView);
if (process.env.NATVISOR_PDB_SUBSET === "1") {
  const unsupported = new Set([
    "nested_box", "template_info", "alias_ptr", "casting",
    "enum_high", "enum_low", "enum_other", "declarative_instruction",
    "inherit_derived", "inherit_hidden_derived", "inherit_alias_derived",
  ]);
  items = items.filter((item) => !unsupported.has(item.variable));
}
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
      // A debugger helper can still be writing after the debugger exits.
      // Capture stderr through a pipe so "close" waits for its writers.
      const child = spawn(file, args, { cwd: directory, stdio: ["ignore", stdoutFd, "pipe"] });
      let launchError;
      child.stderr.on("data", (chunk) => writeSync(stderrFd, chunk));
      child.stderr.on("error", (error) => { launchError ??= error; });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.stderr.destroy();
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
  const logPath = join(directory, log + ".log");
  writeFileSync(logPath, JSON.stringify([file, ...args]) + "\n" +
    stdout + stderr + (result.error ? String(result.error) : ""));
  if (result.error || result.status !== 0) {
    // Keep the failing command and diagnostic visible in CI without dumping
    // whole machine-readable probe reports into the console.
    const tail = (output) => output.split(/\r?\n/u)
      .filter((line) => line.trim() && !line.startsWith("NATVISOR_JSON ")).slice(-12).join("\n");
    throw Error([
      `${log} failed (${result.error?.message ?? result.status ?? result.signal}). See ${logPath}`,
      tail(stdout), tail(stderr),
    ].filter(Boolean).join("\n"));
  }
  const lines = stderr.split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    if (line && !allowedStderr(line, index === lines.length - 1)) {
      throw Error(`Unexpected stderr in ${log}. See ${logPath}\n${line}`);
    }
  }
  return stdout;
}

const build = join(directory, "build");
const cmake = process.env.NATVISOR_CMAKE || "cmake";
const compiler = process.env.NATVISOR_CXX ? [`-DCMAKE_CXX_COMPILER=${process.env.NATVISOR_CXX}`] : [];
const fixtureFlags = project
  ? [`-DNATVISOR_CORPUS_PROJECT=${project.id}`, `-DNATVISOR_CORPUS_CHECKOUT=${corpus.directory}`]
  : [];
if (llvm) fixtureFlags.push(`-DLLVM_BUILD=${llvmBuild}`);
await run("configure", cmake, ["-S", fixture, "-B", build, "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", ...compiler, ...fixtureFlags]);
await run("build", cmake, ["--build", build]);
const executable = join(build, `natvisor_fixture${windows ? ".exe" : ""}`);
const abiExecutable = join(build, "natvisor_abi_i386");
const natvis = project?.natvis ?? "fixture.natvis";
const source = corpus?.source?.toString("utf8") ?? readFileSync(join(fixture, natvis), "utf8");
const parsed = parseNatvis([{ name: natvis, text: source }]);
const results = {};

function observationsFrom(output) {
  return output.split(/\r?\n/u).filter((line) => line.startsWith("NATVISOR_JSON "))
    .map((line) => JSON.parse(line.slice("NATVISOR_JSON ".length)));
}

function checkPython(log, script) {
  return run(log, process.env.NATVISOR_PYTHON || (windows ? "python" : "python3"), [
    "-c", "import ast, pathlib, sys; source = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'); ast.parse(source, feature_version=(3,9)); compile(source, sys.argv[1], 'exec')", script,
  ]);
}

async function testDebugger(target) {
  const generate = target === "gdb" ? generateGdb : generateLldb;
  const result = generate(parsed, {
    mode: project ? "partial" : "strict", view, stringView, maxChildren: 100_000, maxStringBytes: 8, maxTraversalSteps: 40, maxDepth: 8,
  });
  writeFileSync(join(directory, `coverage_${target}.json`), JSON.stringify(result.coverage, null, 2) + "\n");
  if (project) assert.ok(result.code !== null, JSON.stringify(result.diagnostics));
  else assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  const script = `natvisor_${target}.py`;
  const probe = `probe_${target}.py`;
  writeFileSync(join(directory, script), result.code);
  copyFileSync(join(root, "tests", "integration", probe), join(directory, probe));
  await checkPython(`syntax_${target}`, script);
  writeFileSync(join(directory, "cases.json"), JSON.stringify({
    items: items.map(({ variable, sample, raw, lookup, deref }) => ({
      variable, sample, raw, lookup: lookup?.[0], deref,
    })), live,
  }));

  const gdb = target === "gdb";
  const liveLldb = live && !gdb;
  const command = gdb ? (process.env.NATVISOR_GDB || "gdb") : (process.env.NATVISOR_LLDB || "lldb");
  await run(`version_${target}`, command, ["--version"]);
  const argumentsFor = (commands, program = executable) => gdb
    ? ["-nx", "-batch", "-iex", "set auto-load off", program, ...commands.flatMap((item) => ["-ex", item])]
    : ["--no-lldbinit", "--batch", program, ...commands.flatMap((item) => ["-o", item])];
  const launch = !live ? [] : gdb
    ? ["set disable-randomization off", "break natvisor_stop", "run"]
    : ["settings set target.disable-aslr false", "breakpoint set -n natvisor_stop -N natvisor_fixture_stop", "run"];
  const imports = gdb ? [`source ${script}`, `source ${script}`] : [
    `command script import ${script}`, `command script import -r ${script}`, `command script import ${probe}`,
  ];
  const check = gdb ? `source ${probe}` : "natvisor_probe";
  const version = gdb ? "python import sys; print(sys.version)" : "script import sys; print(sys.version)";
  const sample = llvm ? items[1] : project ? items.at(-1) : { variable: "basic", summary: "number=37" };
  const print = gdb ? `print ${sample.variable}`
    : live && !project ? "frame variable --show-globals basic" : `target variable ${sample.variable}`;
  const rawDisplay = project ? [] : [gdb ? "print unknown_layout" : "target variable unknown_layout"];
  const commands = [version, ...imports, ...launch, print, ...rawDisplay, check];
  if (verifyResume) {
    const resume = gdb
      ? "python import json; open('cases.json', 'w', encoding='utf-8').write(json.dumps({'live': True, 'items': [{'variable':'basic'}, {'variable':'vector'}]}))"
      : "script import json; open('cases.json', 'w', encoding='utf-8').write(json.dumps({'live': True, 'items': [{'variable':'basic'}, {'variable':'vector'}]}))";
    commands.push(resume, "continue", check);
  }
  if (liveLldb) {
    commands.push("continue", "script process = lldb.debugger.GetSelectedTarget().GetProcess(); " +
      "print('NATVISOR_EXIT', process.GetExitStatus() if process.GetState() == lldb.eStateExited else 'not exited')");
  }
  const serverExit = "lldb-server exiting...";
  const output = await run(target, command, argumentsFor(commands), (line, unterminated) =>
    line.startsWith("[natvisor ") || (live && windows && line.startsWith("warning:")) ||
    // On Windows, LLDB may terminate lldb-server while it writes this banner.
    (liveLldb && (line === serverExit || (windows && unterminated && serverExit.startsWith(line)))));
  if (liveLldb) assert.match(output, /^NATVISOR_EXIT 0\r?$/mu, "LLDB inferior must exit normally");
  if (sample.summaryRegex) assert.match(output, new RegExp(sample.summary), `${target} did not show the generated summary in its CLI`);
  else assert.ok(output.includes(sample.summary), `${target} did not show the generated summary in its CLI`);
  if (!project) assert.ok(output.includes("raw = 99"), `${target} did not show the raw fallback in its CLI`);
  const observations = observationsFrom(output);
  assert.equal(observations.length, verifyResume ? 2 : 1, `${target} reports`);
  const log = readFileSync(join(directory, target + ".log"), "utf8");
  const diagnostics = (log.match(/^\[natvisor [^\r\n]*/gmu) ?? []).join("\n");
  function matches(actual, expected, label) {
    if (expected instanceof RegExp) {
      assert.match(actual, expected, label);
      return;
    }
    if (Array.isArray(expected)) {
      assert.ok(Array.isArray(actual), label);
      assert.equal(actual.length, expected.length, label);
      for (const [index, entry] of expected.entries()) matches(actual[index], entry, `${label}[${index}]`);
      return;
    }
    assert.deepEqual(actual, expected, label);
  }
  function compare(actual, expected) {
    assert.equal(actual.length, expected.length, target);
    for (const [index, data] of expected.entries()) {
      const name = `${target} ${data.variable}`;
      const observed = actual[index];
      if (data.summaryRegex) assert.match(observed.summary, new RegExp(data.summary), name);
      else assert.equal(observed.summary, data.summary, name);
      if (!data.ignoreChildren) matches(observed.children, data.children, name + " children");
      if (data.count !== undefined && target === "lldb") assert.equal(observed.count, data.count, name);
      if (data.sample !== undefined) assert.equal(observed.indexed_reads, data.sample, name + " indexed reads");
      if (data.lookup) assert.deepEqual(observed.lookup, data.lookup, name + " lookup by synthetic name");
      if (data.error && !new RegExp(data.error).test(diagnostics)) {
        assert.fail(`${name} expected a diagnostic matching /${data.error}/\n${diagnostics || "No Natvisor diagnostics emitted."}`);
      }
    }
  }
  compare(observations[0], items);
  if (verifyResume) compare(observations[1], afterResume);
  let scenarios = items.length + (verifyResume ? afterResume.length : 0);

  if (!project) {
    const wrap = (body) => `<AutoVisualizer xmlns="http://schemas.microsoft.com/vstudio/debugger/natvis/2010">${body}</AutoVisualizer>`;
    const limited = generate(parseNatvis([{ name: "nesting.natvis", text: wrap(
      `<Type Name="Limits"><DisplayString>{${"!".repeat(197)}1}</DisplayString><Expand><CustomListItems>
        ${"<Loop>".repeat(20)}<Item>1</Item>${"</Loop>".repeat(20)}
      </CustomListItems></Expand></Type>`,
    ) }]));
    assert.equal(limited.status, "success", JSON.stringify(limited.diagnostics));
    const limitedScript = `nesting_${target}.py`;
    writeFileSync(join(directory, limitedScript), limited.code);
    await checkPython(`syntax_nesting_${target}`, limitedScript);

    if (existsSync(abiExecutable)) {
      const abiNatvis = "abi_i386.natvis";
      const abi = generate(parseNatvis([{ name: abiNatvis, text: readFileSync(join(fixture, abiNatvis), "utf8") }]));
      assert.equal(abi.status, "success", JSON.stringify(abi.diagnostics));
      const abiScript = `abi_i386_${target}.py`;
      writeFileSync(join(directory, abiScript), abi.code);
      const abiCases = [
        { variable: "abi_struct", summary: "i386 ABI", children: [
          ["sizeof", "unsigned int", "4"], ["compiled size", "unsigned int", "4"],
          ["difference", "int", "2"], ["compiled difference", "int", "2"],
        ] },
        { variable: "abi_union", summary: "union 17", children: [] },
      ];
      const abiCasesPath = "cases_abi_i386.json";
      writeFileSync(join(directory, abiCasesPath), JSON.stringify({ items: abiCases, live: false }));
      const abiCommands = gdb
        ? ["set language c", `source ${abiScript}`, `python natvisor_cases_path = "${abiCasesPath}"`, check]
        : [`command script import ${abiScript}`, `command script import ${probe}`, `${check} ${abiCasesPath}`];
      const abiOutput = await run(`abi_i386_${target}`, command, argumentsFor(abiCommands, abiExecutable));
      compare(observationsFrom(abiOutput)[0], abiCases);
      scenarios += abiCases.length;
    }

    if (!gdb) {
      const bundle = (folder, type, field) => {
        const data = generate(parseNatvis([{ name: folder + ".natvis", text: wrap(
          `<Type Name="${type}"><DisplayString>${folder} {${field}}</DisplayString>
          <Expand><Item Name="${folder} child">${field}</Item></Expand></Type>`,
        ) }]));
        assert.equal(data.status, "success", JSON.stringify(data.diagnostics));
        mkdirSync(join(directory, folder), { recursive: true });
        const path = join(folder, "formatters.py");
        writeFileSync(join(directory, path), data.code);
        return `command script import "${path}"`;
      };
      const first = { variable: "basic", summary: "first_bundle 37", children: [["first_bundle child", "int", "37"]] };
      const second = { variable: "legacy", summary: "second_bundle 21", children: [["second_bundle child", "int", "21"]] };
      const bundleCasesPath = "cases_shared_basename.json";
      writeFileSync(join(directory, bundleCasesPath), JSON.stringify({ items: [first, second], live: false }));
      const bundles = [bundle("first_bundle", "Basic", "n"), bundle("second_bundle", "LegacyLayout", "previous")];
      const bundleOutput = await run("shared_basename_lldb", command, argumentsFor([
        ...bundles, `command script import ${probe}`, `${check} ${bundleCasesPath}`,
      ]));
      compare(observationsFrom(bundleOutput)[0], [first, second]);
      scenarios += 2;
    }
  }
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
