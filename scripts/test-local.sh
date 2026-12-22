#!/usr/bin/env bash
set -euo pipefail

usage() {
    cat <<'HELP'
Run the Natvisor integration suite on Linux or WSL with real GDB and LLDB.

Usage: scripts/test-local.sh [--live] [--llvm [--string-view] | --corpus=glm | --corpus=nlohmann-json | --corpus=clang]

The default profile reads ELF/DWARF values without launching the fixture.
Use --live to launch the fixture and verify formatter refresh after a breakpoint.
Set NATVISOR_GDB and NATVISOR_LLDB to select debugger executables.
Set NATVISOR_CXX, NATVISOR_CMAKE, or NATVISOR_PYTHON to select other tools.
See docs/local-testing.md for prerequisites and corpus profiles. The clang corpus requires --live; nlohmann-json also requires --live.
HELP
}

for arg in "$@"; do
    case "$arg" in
        -h|--help) usage; exit 0 ;;
        --live|--llvm|--string-view|--corpus=glm|--corpus=nlohmann-json|--corpus=clang) ;;
        *) printf 'Unknown option: %s\n' "$arg" >&2; usage >&2; exit 2 ;;
    esac
done

if [[ $(uname -s) != Linux ]]; then
    printf 'This script runs on Linux and WSL. For native Windows, use scripts/test-windows.ps1.\n' >&2
    exit 2
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd -- "$root"

export NATVISOR_GDB=${NATVISOR_GDB:-gdb}
export NATVISOR_LLDB=${NATVISOR_LLDB:-lldb}
export NATVISOR_TARGETS=gdb,lldb

for executable in npm ninja "${NATVISOR_CMAKE:-cmake}" "${NATVISOR_CXX:-${CXX:-c++}}" \
    "${NATVISOR_PYTHON:-python3}" "$NATVISOR_GDB" "$NATVISOR_LLDB"; do
    if ! command -v -- "$executable" >/dev/null; then
        printf 'Required executable unavailable: %s. See docs/local-testing.md.\n' "$executable" >&2
        exit 2
    fi
done

printf 'GDB  %s\nLLDB %s\n' "$(command -v -- "$NATVISOR_GDB")" "$(command -v -- "$NATVISOR_LLDB")"
exec npm run test:debuggers -- "$@"
