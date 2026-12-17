# Compatibility roadmap

## GLM corpus

The initial run on GLM revision `6f14f4792a0cde5d0cf2c910506724d61cb95834` accepted 0 of 27 original rules on each backend. The table groups the rules by their original reasons for exclusion. Each rule is counted once, even when it reported multiple diagnostics.

| Original exclusions | Rules | Cause |
| ---: | --- | --- |
| 5 | Generic vectors and quaternions | Child `Item` expressions use `,g`. Natvisor supports that format in summaries. |
| 8 | Float and double vector and quaternion specializations | Length calculations use floating-point arithmetic and take the address of a formatter-local variable. Some also use `Synthetic` for color children. |
| 9 | Matrix rules | Rows and columns use `Synthetic` children. |
| 4 | Boolean vector specializations | Each specialization overlaps an excluded lower-priority fallback. The original dependency check treated the overlap as mutual. |
| 1 | Double quaternion | It can request nested summaries from excluded quaternion rules. |

### Current coverage

Partial generation follows the same precedence as emitted formatters. An excluded rule blocks a supported rule when the excluded rule can precede it for an overlapping spelling. This check considers each `AlternativeType` spelling and overlapping views. Either rule can depend on the other when precedence is tied or changes across aliases.

Formatted scalar `Item` values support the `d`, `e`, `f`, and `g` formats on plain integer and floating-point values while keeping the expression's scalar type. The child stores the formatted numeric value, so `,g` rounds floating-point children, and out-of-range formatted integers report an error. `Synthetic` children provide lazy conditional summaries and nested expansions, including matrix row and column ordering and vector color children. Floating-point literals, arithmetic, comparisons, numeric casts, and width-preserving local bit reinterpretations support the GLM fast-inverse-square length calculations while keeping formatter-local storage separate from debuggee memory. Nested dependency analysis now considers view filters, explicit view selections, and scalar cast dereferences; it still reports `NV_DEPENDENCY` when an excluded rule is visible in the relevant view or the nested target is unknown.

All 27 of 27 original GLM rules are accepted per backend, with no exclusions. The corpus fixture verifies translated formatters and runtime values in GDB and LLDB for formatted scalar and Boolean vectors, zero and nonzero `glm::vec<2, float, *>` length expansions, the `glm::vec<3, float, *>` color child, `glm::dvec2` length, `glm::quat`, and matrix row and column order. See the [corpus results](results.md#real-project-corpus) for measured values and commands.

### Remaining work

No GLM rule remains unsupported or excluded in the pinned corpus. Other real-source limitations are tracked in [troubleshooting](troubleshooting.md#translation-failures-in-real-sources), and native Windows MSVC PDB runtime verification remains blocked as recorded in the [results](results.md#native-windows-matrix).

## LLVM corpus

The pinned LLVM Natvis (`d9e90fd83ac2`) currently translates 7 of 34 rules per backend (20.6%). Current diagnostics are dominated by expression cast/alias grammar (`NV_EXPRESSION` 37), nested dependencies (`NV_DEPENDENCY` 10), format/item gaps (`NV_FORMAT` 9), and member calls (`NV_UNSUPPORTED_CALL` 4).

Plan:

1. **Type names and casts in expressions.** Accept qualified, `const`, class-relative, and typedef/template alias names in casts and `sizeof`, resolving them through debugger type metadata and reporting an explicit diagnostic when lookup is unavailable. Target rules: `llvm::SmallVectorImpl`, `llvm::SmallString`, `llvm::Expected`, `llvm::PunnedPointer`, `llvm::PointerIntPair`.
2. **Template parameters and qualified enum constants.** Support `$Tn` in expression type and enum positions, function-style casts such as `($T1)(expr)` / `($T4)(expr)`, non-type template constants, and nested enum/bitmask constants such as `$T6::PointerBitMask`, `$T5::IntShift`, and `$T2::InfoTy::IntMask`. Target rules: pointer-int/union members and packed endianness helpers.
3. **Item and length formats.** Cover length-qualified raw-byte and string Item/display forms used by `packed_endian_specific_integral` and `StringMapEntry` (`(unsigned char *)Value.buffer,1/2/4/8`, `this+1,s`, `,s8b`, `na`/named-view combinations) and preserve scalar format validation.
4. **Dependency and view cleanup.** Recheck `IntrusiveRefCntPtr`, `SmallPtrSet`, `DenseMap`, `StringMap`, and `Expected` after their prerequisites compile, keeping `NV_DEPENDENCY` only where an excluded rule is reachable.
5. **Runtime verification.** Extend [llvm_fixture.cpp](../tests/corpus/llvm_fixture.cpp) with `SmallVector`, `SmallString`, `Expected`, and pointer-int/union scenarios, covering both ordinary and named views in GDB and LLDB.

Exit criterion: the pinned LLVM Natvis compiles with no unreported skips for all rules whose layouts are representable in the fixture, and the fixture checks the planned scenarios in both debuggers.

## Clang corpus

The Clang Natvis at the same LLVM revision currently translates 5 of 96 rules per backend (5.2%). Current diagnostics are mostly `NV_EXPRESSION` (271), followed by `NV_DEPENDENCY` (25), `NV_FORMAT` (22), `NV_VIEW` (3), `NV_UNSUPPORTED_CALL` (3), and `NV_DISPLAY` (1).

Plan:

1. **Qualified type casts and base-expression casts.** Parse casts to `clang::*` and nested qualified types (for example `(clang::Type::TypeClass)TypeBits.TC`, `(clang::BuiltinType *)this`, `(TypedefNameDecl *)this`) and evaluate dereference/cast chains through debugger type metadata. This is the main blocker across `clang::Type`, declaration, and statement rules.
2. **Member/enum access and expression literals.** Fix qualified enum/bitfield member expressions such as `TypeBits.TC`, `StmtBits.sClass`, `DeclContextBits.DeclKind`, support string literals in expressions (for example `" ",sb`), and support `view(...)nd`/`nd` combinations required by Clang item/display expressions.
3. **Views and type dispatch.** Recheck `clang::Type` dispatch views (`cmn`, `poly`, `cpp`, `left`, `right`, `flags`, `Dependence`, `Cache`, `FromAST`) after casts and view propagation are available, preserving `NV_DEPENDENCY` when a nested subtype rule is genuinely excluded.
4. **Declaration and AST families.** After the core cast/member grammar works, cover the remaining `NV_FORMAT` and `NV_VIEW` cases in declaration, template, and storage rules, and resolve `NV_TYPE_CONFLICT` cases only where precedence is defined.
5. **Object fixture.** Add a Clang object fixture with `clang::Type`/decl instances (or representative layout fixtures) and verify the selected views in GDB and LLDB; until then the corpus report remains translation-only.

Exit criterion: the pinned Clang Natvis reaches a measured accepted-rule total with explicit diagnostics for every remaining exclusion, and the fixture verifies representative type/declaration views in both debuggers.

## Microsoft STL corpus

The installed Visual Studio 2022 MSVC 14.43 STL Natvis (`2c660e29...`) currently translates 81 of 242 rules per backend (33.5%). Current diagnostics are `NV_DEPENDENCY` (104), `NV_EXPRESSION` (41), `NV_ELEMENT` (29), `NV_ATTRIBUTE` (14), `NV_FORMAT` (10), `NV_UNSUPPORTED_CALL` (9), `NV_TYPE_CONFLICT` (6), `NV_VIEW` (1), and `NV_INTRINSIC_LIMIT` (1). The pinned `vs-2022-17.14` checkout remains blocked.

Plan:

1. **SmartPointer expansion.** Implement Natvis `SmartPointer` for `unique_ptr`, `shared_ptr`, `weak_ptr`, and iterator specializations with `Minimal` and `Indexable` usage, preserving target pointer types and named/string formats. This accounts for the largest `NV_ELEMENT` group.
2. **Class-relative casts and base-chain access.** Support casts such as `(_Mybase *)this`, nested `_Mybase::_Mybase` qualification in debugger type lookup, `*((_Mybase *)this)->...`, and `void` casts used by `std::tuple`; these drive many `NV_EXPRESSION` and `NV_UNSUPPORTED_CALL` cases.
3. **Intrinsic metadata and call scope.** Accept/validate Intrinsic metadata attributes (`Id`, `SourceId`, `LanguageId`, `ReturnType`) when they do not change semantics, report unsupported constructs explicitly, and address the expansion budget/recursion behavior for `std::chrono::time_point` intrinsics.
4. **Container and collection rules.** Cover `ValueNode@Name`, conditional/value-node views, `std::array` `$T2` non-type template values, `std::optional`/`std::expected`/`std::variant` dependencies, and string/item format gaps (`s`, length-qualified pointers, `na`, named views).
5. **Type selection and precedence.** Define deterministic precedence for the duplicate generic tuples and coroutine handle specializations or diagnose their ambiguity without blocking unrelated rules; preserve partial-mode dependency propagation.
6. **MSVC runtime profile.** Once the pinned checkout is available, build the planned `vector`, `array`, and `optional` fixtures with MSVC x64/PDB; until then report translation/registration separately from object-level verification.

Exit criterion: the installed STL input's accepted-rule count is tracked with per-reason diagnostics, the pinned release is checked in CI when available, and the planned MSVC fixture scenarios are verified under LLDB PDB and Visual Studio Watch where the environment permits.
