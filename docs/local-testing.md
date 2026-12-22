# Local testing with GDB and LLDB

## Linux and WSL

Install Node.js 22 or newer with npm, CMake 3.20 or newer, Ninja, C and C++17 compilers, Python 3, and GDB and LLDB builds with embedded Python. The test driver checks generated Python with a standalone interpreter and then loads it into each debugger.

```bash
npm ci
npm run test:local
```

The shell wrapper selects both debuggers. It checks summaries and children against identical expected data in GDB and LLDB. The default profile reads initialized globals directly from the ELF fixture. It also verifies Synthetic summaries and nested children, floating-point arithmetic and local bit reinterpretation, reload, LLDB providers from same-named files in different directories, child lookup, and bounded traversal. On x86 Linux, the C compiler and linker also build a freestanding i386 ELF to check GDB type matching in C and the types of `sizeof` and pointer subtraction in both debuggers. This fixture uses no 32-bit system libraries.

Select a debugger executable with `NATVISOR_GDB` or `NATVISOR_LLDB`. Override the compiler, CMake, and the Python syntax checker with `NATVISOR_CXX`, `NATVISOR_CMAKE`, and `NATVISOR_PYTHON`.

```bash
NATVISOR_GDB=/usr/bin/gdb NATVISOR_LLDB=/path/to/llvm-build/bin/lldb npm run test:local
NATVISOR_LLDB=/path/to/lldb NATVISOR_CXX=clang++ \
  NATVISOR_ARTIFACTS=artifacts/debuggers/clang npm run test:local
NATVISOR_LLDB=/path/to/lldb NATVISOR_VIEW=debug \
  NATVISOR_ARTIFACTS=artifacts/debuggers/debug-view npm run test:local
```

Use `--live` for the inferior lifecycle profile.

```bash
NATVISOR_LLDB=/path/to/lldb npm run test:local -- --live
```

The live profile verifies a breakpoint hit, reads the same fixture through the debugger, continues execution, and checks the refreshed values at a second stop. A failed debugger produces a failed test result while the runner still attempts the other debugger. If process creation is restricted, use the ELF profile and record the live profile as blocked. See [debugger troubleshooting](troubleshooting.md#debugger-and-environment-failures).

On native Windows, use [the PowerShell wrapper](windows.md). The ELF profile is Linux-specific.

## Run the original LLVM Natvis

Use LLVM revision `d9e90fd83ac2cb43cac950872493cdb2f723335c`, as pinned in [the corpus manifest](../tests/corpus/manifest.json). The fixture needs LLVM headers, generated configuration headers, and the `LLVMCore`, `LLVMSupport`, and `LLVMDemangle` archives from that build. For a configured LLVM Ninja build, these targets can be built on their own; `LLVMCore` pulls in its archive dependencies.

```bash
cmake -S /path/to/llvm-project/llvm -B /path/to/llvm-build -G Ninja
cmake --build /path/to/llvm-build --target LLVMCore LLVMSupport LLVMDemangle
```

```bash
NATVISOR_LLVM_CHECKOUT=/path/to/llvm-project \
NATVISOR_LLVM_BUILD=/path/to/llvm-build \
NATVISOR_LLDB=/path/to/lldb \
npm run test:local:corpus
```

This checks the pinned LLVM and Clang Natvis inputs for both backends. It then runs the live LLVM fixture in GDB and LLDB with ordinary summaries and repeats it with `StringView` enabled. The fixture checks `llvm::ArrayRef<int>`, `llvm::StringRef` (including an embedded NUL), `llvm::SmallVector`, `llvm::SmallString`, `llvm::PointerIntPair`, `llvm::Expected` success and error states, `llvm::PointerUnion`, and live `llvm::Function`, `llvm::Argument`, `add`, and `ret` objects for declarative `getName()` and `getOpcodeName(...)`. The `Expected` and `PointerUnion` cases assert the explicit `unknown member buffer` and `unknown member Value` diagnostics from the pinned Natvis layout mismatches. It then runs the representative-layout Clang fixture in the default, `cmn`, and `flags` views. The live launch is required because the containers and LLVM IR use dynamic initialization. The checkout's Natvis files are used directly.

For translation coverage only, install the desired pinned checkouts under `artifacts/corpus/cache` or set `NATVISOR_CORPUS_ROOT`. `scripts/fetch-corpus.sh [project ...]` fetches the pinned revisions for Linux/macOS; on Windows use `scripts/fetch-corpus.ps1 -Project glm,nlohmann-json` (its defaults cover those two projects) or pass `-Project microsoft-stl` (or `microsoft-stl-14.43`). For LLVM and Clang, you may also set `NATVISOR_LLVM_CHECKOUT`. Positional project names select the manifest entries; the runner verifies the pinned revision, the Natvis file's digest when declared, and the manifest's expected rule-count/minimum-accepted settings.

```bash
NATVISOR_LLVM_CHECKOUT=/path/to/llvm-project npm run test:corpus -- llvm clang
```

## Run the pinned Microsoft STL translation checks

The corpus manifest pins two unmodified Microsoft STL Natvis snapshots: `vs-2022-17.14` at commit `1f6e5b16ec02216665624c1e762f3732605cf2b4`, and the VS 2022 14.43 input matching `vs-2022-17.13` at commit `5e0ddadefd38b9ab50f2b8772ad4cb001133fd9d`. Fetch both checkouts and run the translation reports:

```bash
bash scripts/fetch-corpus.sh microsoft-stl microsoft-stl-14.43
npm run test:corpus -- microsoft-stl microsoft-stl-14.43
```

The manifest records the `vs-2022-17.14` input's SHA-256 `41c3c394d1b64ca33bc1edf7fa96584ea9c6addeebe37b2c3a293eafddf14575`, 238 rules, and minimum of 231 accepted rules per backend; it translates 231 of 238 rules in partial mode with 127 `NV_DEPENDENCY` warnings. The 14.43 input has SHA-256 `2c660e29c4ed0bfdf7f3c4155d768c8d7175a9e40a11e96582c405320f49520c`, 242 rules, and minimum of 235 accepted rules per backend; it translates 235 of 242 rules with 126 `NV_DEPENDENCY` warnings. In each input seven rules have direct unsupported constructs (`name()`, `what()`, `capacity()`, `CustomVisualizer`, the extension intrinsics in `std::coroutine_handle<*>`, and two long-double casts). Accepted generic rules overlapping excluded specializations and nested dependency sites carry `NV_DEPENDENCY` warnings, with runtime validation/raw fallback. The same checks run in the `stl-corpus` GitHub Actions job.

## Run the Clang Natvis fixture

The Clang fixture defines representative layouts for the selected pinned Clang Natvis rules rather than building a Clang AST. It exercises `clang::Type` dispatch for Builtin, Pointer, ConstantArray, and Record types, cached flags, `clang::DeclaratorDecl`, `clang::FieldDecl`, `clang::TagDecl` with its `DeclContext` member list, and the recovered `clang::ParsedTemplateArgument` DisplayString. The default view covers `cmn`, `poly`, `cpp`, `left`, `right`, and `flags` substitutions; `cmn` and `flags` can also be selected as root views.

```bash
NATVISOR_LLVM_CHECKOUT=/path/to/llvm-project npm run test:local -- --corpus=clang --live
NATVISOR_LLVM_CHECKOUT=/path/to/llvm-project NATVISOR_VIEW=cmn npm run test:local -- --corpus=clang --live
NATVISOR_LLVM_CHECKOUT=/path/to/llvm-project NATVISOR_VIEW=flags npm run test:local -- --corpus=clang --live
```

## Run the GLM and nlohmann/json Natvis

Place the pinned Git checkouts in `artifacts/corpus/cache/glm` and `artifacts/corpus/cache/nlohmann-json`. You can also set `NATVISOR_CORPUS_ROOT` to their parent directory. The runner verifies the checked-out revisions and reads the original Natvis files. The [corpus manifest](../tests/corpus/manifest.json) lists the revisions and source paths.

```bash
npm run test:corpus -- glm nlohmann-json
npm run test:local -- --corpus=glm
npm run test:local -- --corpus=nlohmann-json --live
```

The GLM checks cover formatted scalar and Boolean vectors, zero and nonzero float `vec2` length expansions, the float `vec3` color `Synthetic` child, double `vec2` length, `glm::quat`, and matrix row and column order in the debuggers. The corpus translation check requires all 27 original GLM rules accepted per backend. The nlohmann/json fixture checks null, Boolean, and signed integer values at a breakpoint after the constructors run. The runtime checks compare the summaries and children in GDB and LLDB.

## Find diagnostic output

The integration suites write `result.json`, generated Python, coverage, exact debugger commands, and per-debugger logs under `artifacts/debuggers` in a directory named after the selected profile. Set `NATVISOR_ARTIFACTS` to choose a location. For the LLVM and Clang corpus wrapper, the variable points to the parent of its debugger profiles. Translation-only corpus reports go to `artifacts/corpus/reports`.

An accepted corpus rule has reached code generation. A debugger import checks formatter registration. A fixture result checks actual summaries, child names, types, values, and ordering. See the [observed results](results.md) for the level reached by each project.
