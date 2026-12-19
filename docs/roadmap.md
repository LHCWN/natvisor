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

The pinned LLVM Natvis (`d9e90fd83ac2`) translates 17 of 34 rules per backend (50.0%) in partial mode. Remaining diagnostics are `NV_DEPENDENCY` (13) and `NV_UNSUPPORTED_CALL` (4). Accepted rules include `SmallVectorImpl`, `ArrayRef`, `SmallString`, `StringView`, `StringRef`, `PunnedPointer`, both `PointerIntPair` specializations, `PointerUnionMembers`, `iplist`, `DenseMap`, the big-endian packed helper, `Type`, `SDNode`, `IntegerType`, `ilist_node`, and `Use`.

Implemented:

1. **Type names and casts.** Casts and `sizeof` resolve qualified, `const`, class-relative typedef, and template alias names through debugger metadata. Pointer/array decay and integer/pointer casts are supported.
2. **Template parameters and enum constants.** `$Tn` works as a type, enum scope, and non-type expression. Nested enum and class-scoped enumerator lookup searches nested enum types, and string literals substitute `$Tn` labels at runtime.
3. **Item and display formats.** Combined modifiers (`nand`, `nasb`), view+format combinations, bare numeric array lengths, and Item string, enum, array, view, `na`, and `nd` forms are parsed and lowered.
4. **Dependency cleanup.** Expressions proven scalar by explicit size contexts are no longer treated as possible nested summaries, which accepts `DenseMap`. Other unformatted substitutions remain conservatively excluded when they may reach an excluded rule.
5. **Runtime verification.** The live LLVM fixture exercises `SmallVector`, `SmallString`, `PointerIntPair`, `ArrayRef`, and `StringRef` in GDB and LLDB in ordinary and `StringView` modes. It also constructs `llvm::Expected`; runtime formatting for `Expected` and `PointerUnionMembers` remains blocked by layout mismatches in the pinned Natvis (`TStorage.buffer`/`ErrorStorage.buffer` and `Val.Value.Data` do not match the pinned headers).

Remaining work: the four rules that call member functions (`llvm::Value`, `User`, `Instruction`, and `GlobalValue`) stay unsupported because Natvis expression calls and inferior calls remain outside MVP generated code. Their exclusion causes `NV_DEPENDENCY` on rules with unformatted substitutions that could reach them (`APInt`, `IntrusiveRefCntPtr`, `SmallPtrSet`, `StringMap`, `StringMapEntry`, `Triple`, `Expected`, the little-endian packed helper, `ConstantSDNode`, `ConstantInt`, `LLVMContext`, `Module`, and `Pass`). Record the pinned layout mismatches separately rather than inferring or executing inferior calls.

## Clang corpus

The pinned Clang Natvis at the same revision translates 13 of 96 rules per backend (13.5%) in partial mode. Current diagnostics are `NV_DEPENDENCY` (82) and `NV_DISPLAY` (1). Qualified, `const`, class-relative, typedef, and template cast types, nested enum/bitfield/member expressions, string literals, combined format modifiers, view+format forms, and Item formats now parse. The remaining parse failure is the unterminated DisplayString expression in `clang::ParsedTemplateArgument` (line 618). That excluded rule causes conservative `NV_DEPENDENCY` reports on rules whose unformatted nested substitutions may reach it.

Plan:

1. **Malformed source rule.** Keep the explicit diagnostic for the unterminated DisplayString and record it as a source error rather than guessing a repair.
2. **Dependency reachability.** Refine or verify nested dependency analysis for `clang::Type` dispatch views and declaration families using explicit type and format facts, so unrelated rules are not all conservatively excluded by one malformed rule.
3. **Object fixture.** Add a Clang object fixture with `clang::Type` and declaration instances (or representative layout fixtures) and verify selected views in GDB and LLDB; until then the corpus report remains translation-only.

Exit criterion: the pinned Clang Natvis reaches a measured accepted-rule total with explicit diagnostics for every remaining exclusion, and the fixture verifies representative type and declaration views in both debuggers.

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
