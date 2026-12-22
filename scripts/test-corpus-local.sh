#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
    cat <<'HELP'
Check the pinned LLVM and Clang Natvis files and run the LLVM fixture in GDB
and LLDB with ordinary summaries and StringView enabled. Run the Clang fixture
in the default, cmn, and flags views.

Usage: NATVISOR_LLVM_CHECKOUT=/path/to/llvm-project \
       NATVISOR_LLVM_BUILD=/path/to/llvm-project/build \
       scripts/test-corpus-local.sh

Both debugger executables can be selected through NATVISOR_GDB and NATVISOR_LLDB.
See docs/local-testing.md for the pinned revision and build targets.
HELP
    exit 0
fi
if (($#)); then
    printf 'This script takes no arguments. Use --help for configuration.\n' >&2
    exit 2
fi

: "${NATVISOR_LLVM_CHECKOUT:?Set NATVISOR_LLVM_CHECKOUT to the pinned LLVM checkout}"
: "${NATVISOR_LLVM_BUILD:?Set NATVISOR_LLVM_BUILD to the LLVM build directory}"

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd -- "$root"
for name in include/llvm/Config/llvm-config.h lib/libLLVMCore.a lib/libLLVMRemarks.a \
    lib/libLLVMBitstreamReader.a lib/libLLVMOption.a lib/libLLVMBinaryFormat.a \
    lib/libLLVMTargetParser.a lib/libLLVMSupport.a lib/libLLVMDemangle.a; do
    if [[ ! -f $NATVISOR_LLVM_BUILD/$name ]]; then
        printf 'Missing %s/%s. Build LLVMCore, LLVMSupport, and LLVMDemangle first.\n' "$NATVISOR_LLVM_BUILD" "$name" >&2
        exit 2
    fi
done

output=${NATVISOR_ARTIFACTS:-"$root/artifacts/debuggers"}
npm run test:corpus -- llvm clang
NATVISOR_ARTIFACTS="$output/llvm" bash scripts/test-local.sh --llvm --live
NATVISOR_ARTIFACTS="$output/llvm-string-view" bash scripts/test-local.sh --llvm --string-view --live
for view in "" cmn flags; do
    profile=clang${view:+-$view}
    NATVISOR_VIEW="$view" NATVISOR_ARTIFACTS="$output/$profile" \
        bash scripts/test-local.sh --corpus=clang --live
done
