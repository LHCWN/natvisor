# Validated environment

The 1.0.0 release and the local runner were exercised on x86-64 Ubuntu 24.04 under WSL 2, kernel `6.6.87.2-microsoft-standard-WSL2`. The current verification used Node.js 24.12.0, npm 11.6.2, TypeScript 5.9.3, saxes 6.0.0, Python 3.12.3, GCC 13.3.0, Clang 18.1.3, CMake 3.28.3, and Ninja 1.11.1.

GDB 15.0.50.20240403-git and the local LLDB 24.0.0git both loaded Python 3.12.3. The tests used a direct executable from a local LLVM build. The Swiftly launcher for `lldb` on `PATH` reported socket failures in this session. The fixture used x86-64 ELF/DWARF 4 with `-O0 -g -gdwarf-4 -fno-pie -no-pie`.

The managed session denied `ptrace` when GDB attempted to launch the fixture. LLDB reached its launch command and reported `failed to send the handshake ack`. Windows PowerShell was visible on the mounted Windows drive, but invoking it through WSL produced `UtilBindVsockAnyPort: socket failed 1`. The [test results](results.md) distinguish these launch failures from the successful ELF fixture checks.

npm dependencies were installed from the local cache. Shell DNS failures for the npm registry and GitHub raw content prevented fresh downloads. See the [local test guide](local-testing.md) for tool overrides and [Windows profiles](windows.md) for PE and PDB testing.
