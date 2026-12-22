# Native Windows tests

Use Windows x64, an LTS version of Node.js, PowerShell 7, and MSYS2. Install the following packages from the CLANG64 shell. They provide both debuggers and their matching Python runtime. [CLANG64 GDB](https://packages.msys2.org/packages/mingw-w64-clang-x86_64-gdb) · [CLANG64 LLDB](https://packages.msys2.org/packages/mingw-w64-clang-x86_64-lldb)

```bash
pacman -S --needed mingw-w64-clang-x86_64-clang mingw-w64-clang-x86_64-gdb \
  mingw-w64-clang-x86_64-lldb mingw-w64-clang-x86_64-python \
  mingw-w64-clang-x86_64-cmake mingw-w64-clang-x86_64-ninja
```

Use a separate UCRT64 shell for the GCC profile.

```bash
pacman -S --needed mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-gdb \
  mingw-w64-ucrt-x86_64-python mingw-w64-ucrt-x86_64-cmake mingw-w64-ucrt-x86_64-ninja
```

From native PowerShell in the repository root, run the matrix.

```powershell
npm ci
npm run test:coverage
npm run test:consumer
pwsh -NoProfile -File scripts/test-windows.ps1 -MsysRoot C:\msys64 -Profile CLANG64
pwsh -NoProfile -File scripts/test-windows.ps1 -MsysRoot C:\msys64 -Profile UCRT64
```

The CLANG64 profile runs GDB and LLDB against the same PE/DWARF 4 binary. The UCRT64 profile runs GDB against the GCC binary. GitHub Actions defines both profiles. The scripts save environment versions, generated Python, debugger commands, and logs under `artifacts/windows`. A failed subprocess prints its latest output in the job log. The `debugger-CLANG64` and `debugger-UCRT64` artifacts contain the full logs.

The LLDB probe identifies both live stops by the name assigned to the breakpoint. The function name displayed in the backtrace can differ across debug formats. CLANG64 PE/DWARF displayed `::natvisor_stop()` in LLDB 23.1.7.

After the second probe, the runner resumes the inferior and checks its exit status. The stderr capture waits for the debugger and any helper still writing to the pipe. The runner accepts the normal `lldb-server exiting...` banner and its unterminated prefix on Windows. Other server errors still fail the job.

GitHub Actions fetches the pinned checkouts and checks coverage for the original GLM Natvis on both generators. It runs the GLM vector, quaternion, and matrix fixture and the nlohmann/json scalar fixture with the original Natvis in GDB and LLDB under CLANG64 and in GDB under UCRT64. To reproduce CLANG64 locally, run these commands in native PowerShell.

```powershell
./scripts/fetch-corpus.ps1
./scripts/test-windows.ps1 -MsysRoot C:\msys64 -Profile CLANG64 -Corpus @('glm', 'nlohmann-json')
```

Each library writes coverage and native debugger logs under `artifacts/windows/CLANG64`.

## MSVC x64 PDB profile

Install the CLANG64 LLDB, Python, CMake, and Ninja packages listed above. Visual Studio 2022 with the x64 C++ build tools must also be installed. From a native PowerShell prompt, fetch the pinned Microsoft STL Natvis and run the dedicated profile:

```powershell
./scripts/fetch-corpus.ps1 -Project microsoft-stl
pwsh -NoProfile -File scripts/test-msvc-windows.ps1 -MsysRoot C:\msys64
```

The script locates Visual Studio with `vswhere.exe`, initializes the x64 `VsDevCmd.bat` environment, compiles `tests/corpus/msvc_fixture.cpp` with `cl.exe` using the pinned `stl/inc` headers (`/Od /Zi /DEBUG`, `/MTd`, `_ITERATOR_DEBUG_LEVEL=2`), runs the live LLDB PDB assertion suite for `std::vector`, `std::array`, `std::optional`, `std::pair`, `std::list`, `std::map`, `std::unique_ptr`, `std::shared_ptr`, `std::weak_ptr`, and vector/list iterators in the `simple` view, and verifies that `natvisor_fixture.pdb` was produced. Logs, generated Python, and PDB artifacts are written under `artifacts/windows/MSVC`. The `msvc-pdb` GitHub Actions job runs the same steps on `windows-2022`.

For a manual MSVC/PDB check, open an x64 Developer PowerShell and use a Windows build of LLDB with working embedded Python.

```powershell
$env:NATVISOR_CXX = (Get-Command cl.exe).Source
$env:NATVISOR_LLDB = 'C:\path\to\lldb.exe'
$env:NATVISOR_TARGETS = 'lldb'
$env:NATVISOR_VIEW = 'simple'
npm run test:debuggers -- --live --corpus=microsoft-stl
```

For the Visual Studio reference profile, add `tests/fixtures/fixture.natvis` to the project, launch the MSVC fixture, and stop in `natvisor_stop`. Use Watch to compare summaries and children with [cases.mjs](../tests/integration/cases.mjs). Record the two stops, the Visual Studio version, and the observed values. The [test report](results.md) records the current Windows and PDB status.

## clang-cl x64 PDB profile

The clang-cl profile uses the same Visual Studio environment, MSYS2 CLANG64 LLDB, and fixture as the native CLANG64 PE/DWARF profile, but emits PE/PDB CodeView debug information. Install the LLVM toolchain or Visual Studio Clang component alongside the x64 C++ tools, then run:

```powershell
pwsh -NoProfile -File scripts/test-clangcl-windows.ps1 -MsysRoot C:\msys64
```

The script locates `clang-cl.exe`, initializes `VsDevCmd.bat`, compiles `tests/fixtures/fixture.cpp` with `/Od /Zi /DEBUG` through CMake and Ninja, runs the live LLDB PDB assertion suite, and verifies that `natvisor_fixture.pdb` was produced. Logs and generated artifacts are written under `artifacts/windows/CLANGCL`. The `clangcl-pdb` GitHub Actions job runs the same steps on `windows-2022`. LLDB's PDB reader does not expose type enumeration or some scoped type metadata, so this profile runs 115 of the 126 fixture scenarios that do not depend on nested template type lookup, typedef aliases, enum scope discovery, or derived-type discovery; those scenarios remain covered by the PE/DWARF profiles.
