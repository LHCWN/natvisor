# Compatibility roadmap

## Road to 1.0.0

Version 1.0.0 targets maximal Natvis coverage within the text summary and child-tree model of GDB and LLDB pretty printers. Debugger-UI features that cannot be represented there are listed under [explicit limitations](compatibility.md#explicit-limitations).

Priority work:

1. **Natvis language parity.** `Inheritable` and `AlternativeType@Inheritable` matching, parameterized and global expression-defined `Intrinsic` declarations with metadata (`Id`, `SourceId`, `LanguageId`, `ReturnType`), named cast operators, `(void)` comma conditions, deterministic `IncludeView` specialization precedence, and the `hv` heap-array pointer modifier are implemented. `hv` reports an explicit runtime diagnostic instead of guessing allocator bounds; nested partial-mode dependencies emit warnings and use runtime raw fallback while selection conflicts remain explicit exclusions.
2. **Microsoft STL corpus.** Both pinned STL snapshot inputs are tracked with explicit per-reason diagnostics. The `vs-2022-17.14` input translates 231 of 238 rules per backend in partial mode and the VS 2022 14.43 input (`2c660e29...`, matching `vs-2022-17.13`) translates 235 of 242 rules per backend; in each input the seven excluded rules report explicit unsupported diagnostics (`name()`, `what()`, `capacity()`, `CustomVisualizer`, the debugger-extension intrinsics in `std::coroutine_handle<*>`, and two long-double casts). The `stl-corpus` CI job validates both pinned inputs' digests, rule counts, and minimum accepted counts. The `msvc-pdb` job verifies `vector`, `array`, and `optional` fixtures under MSVC x64/PDB with live LLDB PDB assertions in hosted CI; Visual Studio Watch remains blocked where the environment does not permit native startup.
3. **Other corpus runtime verification.** The representative-layout Clang fixture verifies `clang::Type` dispatch views, cached flags, and declaration families in GDB and LLDB; the live LLVM fixture covers `Expected` success/error and `PointerUnion` with explicit pinned-Natvis layout diagnostics and exercises `Function`, `Argument`, `add`, and `ret` declarations; GLM and nlohmann/json checks remain green.
4. **Release readiness.** Keep strict and partial diagnostics explicit with no silent exclusions, keep unit, golden, consumer, GDB/LLDB, and native-Windows checks green, publish measured corpus totals, and stabilize the public API for 1.0.0.

1.0.0 exit criteria:

- every rule in the pinned corpora is accepted or excluded with an explicit diagnostic naming the unsupported construct or dependency;
- all in-scope Natvis features listed above are implemented and documented;
- the planned GDB/LLDB and MSVC/PDB fixture profiles pass where the environment permits;
- the explicit limitations are the only non-diagnosed gaps.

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

No GLM rule remains unsupported or excluded in the pinned corpus. Other real-source limitations are tracked in [troubleshooting](troubleshooting.md#translation-failures-in-real-sources), and the native Windows MSVC PDB runtime checks pass in CI while the clang-cl PDB profile has a local offline check and a hosted job awaiting a push; Visual Studio Watch remains blocked as recorded in the [results](results.md#native-windows-matrix).

## LLVM corpus

The pinned LLVM Natvis (`d9e90fd83ac2`) translates 34 of 34 rules per backend (100%) in partial mode with no translation diagnostics. `getName()` and `this->getName()` translate as declarative call nodes and read the LLVM `ValueName` map through debugger type and memory metadata; `getOpcodeName(...)` uses a bounded declarative opcode-name table. No inferior calls are emitted.

Implemented:

1. **Type names and casts.** Casts and `sizeof` resolve qualified, `const`, class-relative typedef, and template alias names through debugger metadata. Pointer/array decay and integer/pointer casts are supported.
2. **Template parameters and enum constants.** `$Tn` works as a type, enum scope, and non-type expression. Nested enum and class-scoped enumerator lookup searches nested enum types, and string literals substitute `$Tn` labels at runtime.
3. **Item and display formats.** Combined modifiers (`nand`, `nasb`), view+format combinations, bare numeric array lengths, and Item string, enum, array, view, `na`, and `nd` forms are parsed and lowered.
4. **Dependency cleanup.** Per-site dependency facts, condition-scoped scalar proofs, view filtering, and sound cast-target facts no longer exclude unrelated rules. Unknown and undeclared aliases remain conservative.
5. **Declarative calls.** `getName()` and `getOpcodeName(...)` parse as declarative calls without debuggee evaluation. `getOpcodeName` is resolved from a static opcode table; `getName()` reads the LLVM value-name map through debugger metadata without inferior calls. Both are exercised by the GDB and LLDB fixtures.
6. **Runtime verification.** The live LLVM fixture exercises `SmallVector`, `SmallString`, `PointerIntPair`, `ArrayRef`, and `StringRef` in GDB and LLDB in ordinary and `StringView` modes. It also covers live `llvm::Function`, `llvm::Argument`, `add`, and `ret` objects through declarative `getName()` and `getOpcodeName(...)`. `llvm::Expected<int>` success/error and `llvm::PointerUnion<int *, double *>` succeed at translation and report explicit `unknown member buffer` and `unknown member Value` diagnostics at runtime, recording the pinned Natvis field paths (`TStorage.buffer`/`ErrorStorage.buffer` and `Val.Value.Data`) that do not match the pinned headers.

Remaining 1.0.0 work: the pinned `Expected`/`PointerUnionMembers` mismatches are documented and asserted as explicit runtime diagnostics; formatting values for those two upstream-brittle rules would require correcting the upstream Natvis input, which the corpus runner keeps unmodified.

## Clang corpus

The pinned Clang Natvis at the same revision translates 96 of 96 rules per backend (100%) in partial mode. A trailing missing `}` in the `clang::ParsedTemplateArgument` DisplayString is recovered by closing the parsed expression at the end of the text and recording one `NV_DISPLAY` warning; strict mode still rejects malformed input and the parser only recovers when the expression itself parses. Qualified, `const`, class-relative, typedef, and template cast types, nested enum/bitfield/member expressions, string literals, combined format modifiers, view+format forms, and Item formats are supported.

Implemented:

1. **Object fixture.** [clang_fixture.cpp](../tests/corpus/clang_fixture.cpp) defines representative layouts for the selected pinned Clang Natvis rules. The live fixture passes in GDB and LLDB in the default view (8 scenarios), the `cmn` root view (5 scenarios), and the `flags` root view (2 scenarios).
2. **Runtime layout checks.** The fixture exercises `clang::Type` dispatch for Builtin, Pointer, ConstantArray, and Record types; cached flags; `clang::DeclaratorDecl`, `clang::FieldDecl`, `clang::TagDecl` and its `DeclContext` linked member list; and the recovered `clang::ParsedTemplateArgument` DisplayString. Default-view substitutions also exercise the `cmn`, `poly`, `cpp`, `left`, `right`, and `flags` views.

Remaining: the fixture models the selected layouts directly rather than building a Clang AST; a full Clang AST binary profile can be added if header ABI coverage is required later.

## Microsoft STL corpus

The installed Visual Studio 2022 MSVC 14.43 STL Natvis (`2c660e29...`, matching the pinned `vs-2022-17.13` snapshot in the corpus manifest) translates 235 of 242 rules per backend in partial mode, up from 81 and 105 in the earlier measurements. The seven excluded rules have explicit unsupported diagnostics (`NV_UNSUPPORTED_CALL` for `name()`, `what()`, and `capacity()`, `NV_ELEMENT` for `CustomVisualizer`, `NV_INTRINSIC` for the three extension-only intrinsics in `std::coroutine_handle<*>`, and `NV_EXPRESSION` for two long double casts); accepted rules retain 126 `NV_DEPENDENCY` warnings with runtime layout validation and raw fallback. MSVC/PDB object verification uses the pinned `vs-2022-17.14` headers below; the 14.43 input is tracked for translation coverage.

A pinned Microsoft STL Natvis snapshot from commit `1f6e5b16ec02216665624c1e762f3732605cf2b4` (SHA-256 `41c3c394d1b64ca33bc1edf7fa96584ea9c6addeebe37b2c3a293eafddf14575`) translates 231 of 238 rules per backend in partial mode. Seven rules have direct unsupported diagnostics (`NV_UNSUPPORTED_CALL` on `name()`, `what()`, and `capacity()`, `CustomVisualizer`, the extension-only intrinsics in `std::coroutine_handle<*>`, and two long-double casts). Accepted rules retain 127 `NV_DEPENDENCY` warnings; generic rules overlapping excluded specializations use runtime layout validation, and nested types without emitted rules use runtime raw fallback. The snapshot includes `SmartPointer` declaration validation, default summaries/StringViews/expansions, Minimal/Indexable operators, string formats and no-address/no-derived modifiers, plus length-qualified `na`/`nd` and `StringView` handling, formatted `ValueNode` expressions, `ValueNode@Name`/view support, and `hv` as an explicit runtime heap-bound diagnostic. The manifest locks each input's SHA-256, rule count, and minimum accepted count; `scripts/fetch-corpus.sh microsoft-stl microsoft-stl-14.43` and the `stl-corpus` CI job validate both pinned inputs.

Plan:

1. **SmartPointer expansion.** `SmartPointer` declarations (`Usage`, `DefaultExpansion`, guards, string formats, and no-address/no-derived modifiers), default display/StringView/expansion behavior, and `Minimal`/`Indexable` operators are implemented and exercised with representative smart-pointer patterns in GDB and LLDB. Partial mode propagates nested visualization dependencies from default behavior. Runtime verification of MSVC `unique_ptr`, `shared_ptr`, `weak_ptr`, and iterator instances remains part of the MSVC PDB profile in item 7.
2. **Class-relative casts and base-chain access.** Class-relative, base-chain, and pointer casts, plus `reinterpret_cast<T>`, `static_cast<T>`, `const_cast<T>`, `(void)` casts, and comma conditions used by `std::tuple`, are implemented and exercised in GDB and LLDB. The remaining long double-based `std::basic_format_args` rules report `NV_EXPRESSION` explicitly.
3. **Intrinsic metadata and call scope.** Intrinsic metadata attributes are validated; global and rule-scoped expression-defined Intrinsics support parameters, arity dispatch, optional fallback, and declared `ReturnType` conversion. Debugger-extension Intrinsics without an expression report `NV_INTRINSIC` explicitly, and the bounded call graph accepts `std::chrono::time_point`.
4. **Container and collection rules.** `ValueNode@Name`, node-scoped formatted values/views, length-qualified `na`/`nd`, `StringView` no-address modifiers, and the `hv` heap-array modifier (with an explicit runtime heap-bound diagnostic) are implemented. Nested `std::optional`/`std::expected`/`std::variant` dependencies no longer exclude parent rules; they warn and use runtime raw fallback. Conditional `IndexListItems` `ValueNode` alternatives, `TreeItems` `ValueNode` conditions with `Name`, `std::array` `$T2` non-type template values, and the remaining in-scope string/item formats are implemented and exercised in the GDB/LLDB and MSVC PDB fixtures.
5. **Type selection and precedence.** Deterministic `IncludeView` specialization precedence resolves the duplicate generic tuple and coroutine handle rules without blocking unrelated rules. Partial-mode generic rules overlapping excluded specializations remain emitted with `NV_DEPENDENCY` warnings and runtime layout validation. Other equal-view ties still report `NV_TYPE_CONFLICT` explicitly.
6. **Inheritance matching.** `Type@Inheritable` and `AlternativeType@Inheritable` matching is implemented with debugger metadata; `Inheritable="false"` restricts the pattern to the exact type, and GDB/LLDB fixture scenarios cover exact, inherited, and alternative matches.
7. **MSVC runtime profile.** The `msvc-pdb` GitHub Actions profile compiles a pinned-header MSVC fixture with `cl.exe` (`/Od /Zi /DEBUG`, `/MTd`, `_ITERATOR_DEBUG_LEVEL=2`) and runs live LLDB PDB assertions for `std::vector`, `std::array`, `std::optional`, `std::pair`, `std::list`, `std::map`, `std::unique_ptr`, `std::shared_ptr`, `std::weak_ptr`, and vector/list iterators; the hosted job passed on commit `693cf48` with the original vector/array/optional cases, including the `$T2` size of `std::array<int,3>`, and the `scripts/test-msvc-windows.ps1` wrapper reproduces it locally. Visual Studio Watch remains the separate reference profile and is blocked at native process startup in this environment.
8. **clang-cl runtime profile.** The `clangcl-pdb` GitHub Actions profile compiles `tests/fixtures/fixture.cpp` with `clang-cl` (`/Od /Zi /DEBUG`) and runs live LLDB PDB assertions for 115 of the 126 fixture scenarios that do not depend on LLDB's PDB type-enumeration and scoped-type lookup limitations; `scripts/test-clangcl-windows.ps1` reproduces it locally. The full fixture remains covered by the PE/DWARF profiles; the expanded MSVC PDB fixture covers the STL container scenarios.

Exit criterion: the installed STL input's accepted-rule count is tracked with per-reason diagnostics, both pinned releases are checked in CI with their digests and minimum accepted counts, and the planned MSVC and clang-cl fixture scenarios are verified under LLDB PDB in hosted CI and Visual Studio Watch where the environment permits.
