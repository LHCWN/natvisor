# Natvisor

Natvisor is a TypeScript library that translates Microsoft Natvis files into standalone Python formatters for GDB and LLDB. Parse a document once and reuse the result for both targets. Generation returns the script, source diagnostics, and a rule coverage report.

## Install

```bash
npm ci
npm run build
npm pack
```

Install the resulting archive in a consumer project with `npm install /path/to/natvisor-1.0.0.tgz`. The package provides an ESM entry point and TypeScript declarations for Node.js 22 and newer. Generated scripts require a debugger with embedded Python 3.9 or newer. See the [tested versions](docs/environment.md).

## Use the public API

```ts
import { generateGdb, generateLldb, parseNatvis } from "natvisor";

const parsed = parseNatvis([{
  name: "point.natvis",
  text: `<AutoVisualizer xmlns="http://schemas.microsoft.com/vstudio/debugger/natvis/2010">
    <Type Name="Point">
      <DisplayString>({x}, {y})</DisplayString>
      <Expand>
        <Item Name="x">x</Item>
        <Item Name="y">y</Item>
      </Expand>
    </Type>
  </AutoVisualizer>`,
}]);

for (const result of [generateGdb(parsed), generateLldb(parsed)]) {
  if (result.code === null) {
    console.error(result.diagnostics);
  } else {
    // Pass result.code to the consumer that writes the Python file.
    console.log(result.coverage.rules);
  }
}
```

The repository includes a private test driver that writes scripts and JSON reports.

```bash
npm run test:driver -- examples/point.natvis --target both --out-dir generated
```

```text
(gdb) source generated/natvisor_gdb.py
(lldb) command script import "generated/natvisor_lldb.py"
```

Keep the `.py` extension and use a valid Python module name for the LLDB file. The input and its generated scripts are in [examples](examples).

## API and options

- `parseNatvis(sources)` accepts ordered `{ name, text }` pairs. Diagnostics use each logical source name. Give independent formatter bundles different logical names so their debugger registrations remain independent.
- `generateGdb(parsed, options?)` and `generateLldb(parsed, options?)` return `{ status, code, diagnostics, coverage }`.
- `transpile(sources, target, options?)` combines parsing and generation for one target.

`mode: "strict"` is the default. A successful result has status `success`. A failed result has status `failure` and `code: null`. With `mode: "partial"`, the generator excludes unsupported rules and type conflicts, reports the reasons, and returns `partial` when it can still emit usable rules. Generic rules with excluded overlapping specializations or potential nested visualization dependencies remain emitted with `NV_DEPENDENCY` warnings; nested types without rules use bounded raw fallback, and overlapping generic rules retain layout validation. Malformed XML, invalid options, and unsafe type selection can block generation. An empty source list or an empty valid `AutoVisualizer` produces a script with no rules.

| Option | Default | Range or purpose |
| --- | --- | --- |
| `maxChildren` | 1,024 | 1–100,000 children |
| `maxTraversalSteps` | 4,096 | 1–1,000,000 traversal steps |
| `maxStringBytes` | 4,096 | 1–1,048,576 bytes |
| `maxDepth` | 32 | 1–128 levels |
| `view` | `""` | Root Natvis view name, such as `"compact"` |
| `stringView` | `false` | Use `StringView` as the root summary when available |

The test driver exposes `--view NAME` and `--string-view`. The coverage report includes `schemaVersion`, source locations, rule identifiers, and diagnostics. `accepted` means the rule can be emitted. Runtime validation still depends on the object's layout, debug information, and available memory.

## Test locally

```bash
npm run test
npm run test:local
npm run test:consumer
```

On Linux and WSL, `test:local` runs generated formatters in both real debuggers and checks values from the ELF fixture. Use `npm run test:local -- --live` to launch the fixture and verify refresh after a breakpoint. Set `NATVISOR_GDB` or `NATVISOR_LLDB` to use a specific debugger executable.

- [Local test commands, prerequisites, and logs](docs/local-testing.md)
- [Compatibility matrix](docs/compatibility.md) and [troubleshooting](docs/troubleshooting.md)
- [Real-project corpus and observed results](docs/results.md)
- [Native Windows profiles](docs/windows.md) and [implementation plan](NATVIS_TRANSPILER_LIBRARY_PLAN.md)
