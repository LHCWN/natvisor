import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { generateGdb, generateLldb, parseNatvis } from "natvisor";

function argumentsFor(args) {
  const options = { target: "both", directory: "generated", mode: "strict", view: "", stringView: false, inputs: [] };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--partial") options.mode = "partial";
    else if (argument === "--string-view") options.stringView = true;
    else if (argument === "--view") options.view = args[++index];
    else if (argument === "--target") options.target = args[++index];
    else if (argument === "--out-dir") options.directory = args[++index];
    else if (argument.startsWith("-")) throw Error(`Unknown argument ${argument}`);
    else options.inputs.push(argument);
  }
  if (!options.inputs.length || !options.directory || options.view === undefined || !["both", "gdb", "lldb"].includes(options.target)) {
    throw Error("Usage: test:driver -- INPUT... [--target both|gdb|lldb] [--out-dir DIR] [--view NAME] [--string-view] [--partial]");
  }
  return options;
}

function writeAtomic(path, content) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

try {
  const options = argumentsFor(process.argv.slice(2));
  mkdirSync(options.directory, { recursive: true });
  const targets = options.target === "both" ? ["gdb", "lldb"] : [options.target];
  const paths = new Map(targets.map((target) => [target, resolve(options.directory, `natvisor_${target}`)]));
  for (const name of paths.values()) {
    rmSync(`${name}.py`, { force: true });
    rmSync(`${name}.json`, { force: true });
  }
  const input = parseNatvis(options.inputs.map((path) => ({
    name: basename(path), text: readFileSync(path, "utf8"),
  })));
  for (const [target, name] of paths) {
    const generate = target === "gdb" ? generateGdb : generateLldb;
    const result = generate(input, { mode: options.mode, view: options.view, stringView: options.stringView });
    writeAtomic(`${name}.json`, JSON.stringify({ status: result.status, ...result.coverage }, null, 2) + "\n");
    if (result.code !== null) writeAtomic(`${name}.py`, result.code);
    console.log(`${target} ${result.status} ${name}.json`);
    if (result.status === "failure") process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
