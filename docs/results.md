# Natvisor 0.3.0 verification

The release was tested in x86-64 WSL 2. The debuggers loaded generated Python with user initialization disabled. Each compiler's fixture was shared between GDB and LLDB so both were checked against identical expected summaries, child names, ordering, types, and values. See [environment details](environment.md) and [local test commands](local-testing.md).

| Check | Observed result |
| --- | --- |
| Clean npm install, TypeScript build, and declarations | PASS |
| Isolated TypeScript consumer installed from `natvisor-0.3.0.tgz` | PASS |
| Unit and golden tests | 262 PASS. V8 measured 98.28% of core lines and 90.24% of branches. Embedded Python is counted as TypeScript string data in this measurement. |
| ELF/DWARF 4 with GCC 13.3.0 | 121 PASS in GDB and 123 PASS in LLDB, including Synthetic children, floating-point expressions and local bit reinterpretation, formatting errors, type/template/enum expression probes, declarative member calls, SmartPointer defaults/StringViews/operators, `Inheritable` matching, parameterized/global Intrinsics, named casts, void comma conditions, `IncludeView` precedence, and the freestanding i386 C fixture |
| ELF/DWARF 4 with Clang 18.1.3 | 121 PASS in GDB and 123 PASS in LLDB |
| Named `debug` view with GCC and `StringView` enabled | 121 PASS in GDB and 123 PASS in LLDB, including nested view selection, summary priority, and SmartPointer string formats |
| An array of 100,000 elements | Summary plus the first ten children required exactly ten indexed reads per backend. LLDB reported the full count and the probe requested the tenth child first. |
| Formatter registration and reload | PASS in both debuggers. GDB matched C structs and unions and retained one registration on reload. LLDB exposed summaries and children from both bundles after importing two files with the same basename. |
| Live inferior under WSL | 123 PASS in GDB and 125 PASS in LLDB after process tracing was enabled. Both verified refreshed values at the second stop. LLDB 21 and 24 also passed the live profile. The earlier managed session blocked inferior launch. |

## Real-project corpus

Translation totals count source rules accepted in `partial` mode per backend. An excluded rule can block an overlapping rule it could precede. Rules that may need an excluded aggregate summary also report `NV_DEPENDENCY`. See [translation troubleshooting](troubleshooting.md#translation-failures-in-real-sources) and the [compatibility roadmap](roadmap.md).

| Input | Translation and import | Objects exercised |
| --- | --- | --- |
| LLVM at `d9e90fd83ac2` | 34 of 34 original rules accepted per backend. No translation diagnostics. `getName()` reads the LLVM value-name layout through debugger metadata with a bounded memory-scan fallback and `getOpcodeName(...)` uses a bounded declarative opcode table; no inferior calls are emitted. | The original LLVM Natvis was loaded in GDB and LLDB. The live fixture verified 16 scenarios per debugger in ordinary and `StringView` modes: `llvm::ArrayRef<int>`, `llvm::StringRef` with an embedded NUL, `llvm::SmallVector`, `llvm::SmallString`, `llvm::PointerIntPair`, live `llvm::Function`, `llvm::Argument`, `add`, and `ret` objects through declarative `getName()` and `getOpcodeName(...)`, plus `llvm::Expected<int>` success and error and `llvm::PointerUnion<int *, double *>`. The `Expected` and `PointerUnion` cases report the explicit pinned Natvis layout diagnostics `unknown member buffer` and `unknown member Value`. |
| Clang at the same LLVM revision | 96 of 96 original rules accepted per backend. Diagnostics: one `NV_DISPLAY` recovery warning for the malformed `clang::ParsedTemplateArgument` DisplayString; strict mode still rejects it. | The original Clang Natvis was loaded with a live representative-layout fixture in GDB and LLDB. The default view (8 scenarios), `cmn` view (5 scenarios), and `flags` view (2 scenarios) passed on both debuggers. The fixture checks `clang::Type` dispatch for Builtin, Pointer, ConstantArray, and Record types, cached flags, `clang::DeclaratorDecl`, `clang::FieldDecl`, `clang::TagDecl` and its `DeclContext` member list, and the recovered `clang::ParsedTemplateArgument` DisplayString. The fixture models the selected layouts directly rather than building a Clang AST. |
| Microsoft STL from the installed Visual Studio 2022 environment, MSVC toolset 14.43 | 105 of 242 rules accepted per backend in partial mode (up from 81 in the earlier measurement). Diagnostics: `NV_DEPENDENCY` (129), `NV_UNSUPPORTED_CALL` (3), `NV_INTRINSIC` (3), `NV_EXPRESSION` (2), `NV_ELEMENT` (1), and `NV_FORMAT` (1). SmartPointer declarations, default summaries/StringViews/expansions, Minimal/Indexable operators, `Inheritable` matching, parameterized/global Intrinsics, named casts, void comma conditions, and `IncludeView` precedence are supported; the earlier attribute, type-conflict, and intrinsic-limit diagnostics are resolved. | MSVC objects and PDB were not run. This installed file is a separate input from the pinned Microsoft STL release. |
| Pinned Microsoft STL Natvis snapshot, commit `1f6e5b16ec02216665624c1e762f3732605cf2b4` | 100 of 238 rules accepted per backend in partial mode. Diagnostics: `NV_DEPENDENCY` (130), `NV_UNSUPPORTED_CALL` (3), `NV_INTRINSIC` (3), `NV_EXPRESSION` (2), `NV_ELEMENT` (1), and `NV_FORMAT` (1). | Translation only. The snapshot has SHA-256 `41c3c394d1b64ca33bc1edf7fa96584ea9c6addeebe37b2c3a293eafddf14575`; MSVC objects and PDB were not exercised. |
| Pinned Microsoft STL release `vs-2022-17.14` | BLOCKED. The checkout was unavailable in this session. | Vector, array, and optional scenarios are planned. |
| GLM at `6f14f4792a0c` | 27 of 27 original rules accepted per backend. | Formatted scalar and Boolean vectors, zero and nonzero float `vec2` length expansions, float `vec3` color `Synthetic` child, double `vec2` length, `glm::quat`, and matrix row and column order passed in GDB and LLDB. The corpus check requires all 27 rules accepted per backend. |
| nlohmann/json v3.12.0 | 18 of 18 original rules accepted and loaded per backend. | Three live scenarios passed per debugger under WSL with GCC and Clang and in native Windows CLANG64. The fixture checks null, Boolean, and signed integer values. The published Natvis also contains STL-dependent object and array expansions. |

The LLVM fixture lives at [llvm_fixture.cpp](../tests/corpus/llvm_fixture.cpp). It builds against the LLVM headers and `LLVMCore`/`LLVMSupport`/`LLVMDemangle` archives from the pinned checkout and uses the unmodified upstream Natvis. The runner launches it live in both debuggers because the containers and LLVM IR use dynamic initialization. The Clang representative-layout fixture lives at [clang_fixture.cpp](../tests/corpus/clang_fixture.cpp) and also requires a live launch for LLDB address-backed views. The [corpus manifest](../tests/corpus/manifest.json) records exact revisions, source files, licenses, build profiles, and scenarios. The installed Microsoft STL input has SHA-256 `2c660e29c4ed0bfdf7f3c4155d768c8d7175a9e40a11e96582c405320f49520c`.

See [troubleshooting by rule](troubleshooting.md#translation-failures-in-real-sources). The upstream examples can be inspected in [GLM's Natvis](https://chromium.googlesource.com/external/github.com/g-truc/glm/%2B/refs/heads/master/util/glm.natvis) and [nlohmann/json v3.12.0](https://raw.githubusercontent.com/nlohmann/json/v3.12.0/nlohmann_json.natvis).

## Native Windows matrix

| Profile | Status |
| --- | --- |
| A and B — CLANG64 PE/DWARF in GDB and LLDB | PASS in GitHub Actions after the runner update, as confirmed by the maintainer. A local native CLANG64 run passed 76 fixture scenarios in GDB 18.1 and 78 in LLDB 23.1.7. Both also passed the new corpus checks. |
| C — UCRT64 PE/DWARF in GDB | PASS in GitHub Actions, as confirmed by the maintainer. Local native runs remain blocked by WSL interop. |
| D — MSVC PE/PDB in LLDB | BLOCKED at native process startup. PDB support remains unverified. |
| E — MSVC PDB in Visual Studio Watch | BLOCKED at native process startup. The Visual Studio oracle comparison is pending. |
| F — clang-cl PE/PDB | NOT RUN. Extended profile. |

Reproduce the Linux and corpus runs using [local-testing.md](local-testing.md). Use [windows.md](windows.md) for native tests. The local runner writes new logs to `artifacts/debuggers` and translation reports to `artifacts/corpus/reports`. The current live launch logs are in `artifacts/debuggers/live`. Installed Microsoft STL reports and Windows interop probes are saved under `artifacts/probes`. These output directories are ignored by Git.
