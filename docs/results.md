# Natvisor 0.3.0 verification

The release was tested in x86-64 WSL 2. The debuggers loaded generated Python with user initialization disabled. Each compiler's fixture was shared between GDB and LLDB so both were checked against identical expected summaries, child names, ordering, types, and values. See [environment details](environment.md) and [local test commands](local-testing.md).

| Check | Observed result |
| --- | --- |
| Clean npm install, TypeScript build, and declarations | PASS |
| Isolated TypeScript consumer installed from `natvisor-0.3.0.tgz` | PASS |
| Unit and golden tests | 215 PASS. V8 measured 98.70% of core lines and 92.88% of branches. Embedded Python is counted as TypeScript string data in this measurement. |
| ELF/DWARF 4 with GCC 13.3.0 | 80 PASS in GDB and 82 PASS in LLDB, including formatted child values, formatting errors, and the freestanding i386 C fixture |
| ELF/DWARF 4 with Clang 18.1.3 | 80 PASS in GDB and 82 PASS in LLDB |
| Named `debug` view with GCC and `StringView` enabled | 80 PASS in GDB and 82 PASS in LLDB, including nested view selection and summary priority |
| An array of 100,000 elements | Summary plus the first ten children required exactly ten indexed reads per backend. LLDB reported the full count and the probe requested the tenth child first. |
| Formatter registration and reload | PASS in both debuggers. GDB matched C structs and unions and retained one registration on reload. LLDB exposed summaries and children from both bundles after importing two files with the same basename. |
| Live inferior under WSL | 82 PASS in GDB and 84 PASS in LLDB after process tracing was enabled. Both verified refreshed values at the second stop. The earlier managed session blocked inferior launch. |

## Real-project corpus

Translation totals count source rules accepted in `partial` mode per backend. An excluded rule can block an overlapping rule it could precede. Rules that may need an excluded aggregate summary also report `NV_DEPENDENCY`. See [translation troubleshooting](troubleshooting.md#translation-failures-in-real-sources) and the [compatibility roadmap](roadmap.md).

| Input | Translation and import | Objects exercised |
| --- | --- | --- |
| LLVM at `d9e90fd83ac2` | 7 of 34 original rules accepted per backend | The original LLVM Natvis was loaded in GDB and LLDB. Each verified three `llvm::ArrayRef<int>` states and three `llvm::StringRef` states, including an embedded NUL. All six passed in both ordinary and `StringView` modes. |
| Clang at the same LLVM revision | 5 of 96 original rules accepted per backend | Translation only. A Clang object fixture has not been run. |
| Microsoft STL from the installed Visual Studio 2022 environment, MSVC toolset 14.43 | 81 of 242 rules accepted per backend. Both generated scripts loaded and registered. | MSVC objects and PDB were not run. This installed file is a separate input from the pinned Microsoft STL release. |
| Pinned Microsoft STL release `vs-2022-17.14` | BLOCKED. The checkout was unavailable in this session. | Vector, array, and optional scenarios are planned. |
| GLM at `6f14f4792a0c` | 5 of 27 original rules accepted per backend. `glm::vec<1,*,*>` now handles formatted `,g` child items, and all four Boolean-vector rules remain eligible ahead of their excluded fallbacks. | Float, double, and int `glm::vec<1, ...>` objects verified rounded `,g` summaries and child values with preserved types in GDB and LLDB. Boolean vectors with one through four components also passed. The corpus check verifies the remaining diagnostic exclusions. |
| nlohmann/json v3.12.0 | 18 of 18 original rules accepted and loaded per backend. | Three live scenarios passed per debugger under WSL with GCC and Clang and in native Windows CLANG64. The fixture checks null, Boolean, and signed integer values. The published Natvis also contains STL-dependent object and array expansions. |

The LLVM fixture lives at [llvm_fixture.cpp](../tests/corpus/llvm_fixture.cpp). It builds against the LLVM headers and libraries from the pinned checkout and uses the unmodified upstream Natvis. The [corpus manifest](../tests/corpus/manifest.json) records exact revisions, source files, licenses, build profiles, and planned scenarios. The installed Microsoft STL input has SHA-256 `2c660e29c4ed0bfdf7f3c4155d768c8d7175a9e40a11e96582c405320f49520c`.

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
