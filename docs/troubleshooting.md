# Why a rule or test can fail

Start with the JSON report written by the test driver. It includes a diagnostic code, source file, XML line, rule ID, and the status of each rule. `strict` fails generation when a rule cannot be translated. `partial` emits independent rules and lists excluded rules and affected dependencies. Once a script is loaded, messages with a rule ID such as `[natvisor s1:t22: …]` identify a failure while inspecting a particular value.

`NV_DEPENDENCY` can apply to an unformatted substitution such as `{child}`. An aggregate can require a summary from another rule and Natvis source alone may leave the field type unknown. A numeric format such as `{count,d}` makes the scalar requirement explicit. `NV_EXPRESSION_LIMIT` and the nested-loop `NV_CUSTOM_LIST` diagnostic flag input that would exceed the generated Python's parser or compiler limits. `Item` values support numeric `d`, `e`, `f`, and `g` formats on plain integer and floating-point values while preserving scalar child types; boolean, enum, char, and pointer items, presentation-only formats such as `x` or `en`, string formats, length specifiers, and named views report `NV_FORMAT` or `NV_VIEW` or a runtime error. A formatted value that does not fit the target integer type also reports a runtime error instead of wrapping.

## Translation failures in real sources

These examples were observed with the original files. Line numbers refer to the inputs recorded in the [corpus report](results.md).

| Source and rule | Current cause and effect |
| --- | --- |
| LLVM `llvm::SmallVectorImpl<*>`, line 11 | The summary and array expansion cast through the class-relative alias `value_type*`. The current cast grammar handles built-in scalar types and supported template types. It reports `NV_EXPRESSION` for this alias and skips the rule. |
| LLVM `llvm::SmallString<*>`, line 42 | The original display and `StringView` use a `const char*` cast. The current grammar rejects that qualified cast. Sized UTF-8 and `StringView` themselves work for `llvm::StringRef`, which passes its data pointer directly. |
| LLVM `llvm::Expected<*>`, line 196 | The rule casts through layout-specific aliases `storage_type` and `error_type`. These require C++ type lookup in the object's class scope. |
| GLM vector rules | Formatted `g` child items are supported, so `glm::vec<1,*,*>` and the Boolean-vector specializations render. The float and double specializations still take the address of a formatter-local variable (`NV_LOCAL_ADDRESS`); the larger float rules use `Synthetic` for color children (`NV_ELEMENT`). Partial mode excludes generic `glm::vec<2,*,*>` through `glm::vec<4,*,*>` and generic quaternion rules that overlap those excluded specializations (`NV_DEPENDENCY`). See the [full breakdown and roadmap](roadmap.md#glm-corpus). |
| Installed Microsoft STL `std::error_category`, line 25 | `name()` is an inferior call and `Synthetic` requests an artificial child. Diagnostics are `NV_UNSUPPORTED_CALL` and `NV_ELEMENT`. The library executes neither an inferior call nor a proprietary visualizer callback. |
| Installed Microsoft STL `std::array<*,*>`, line 1145 | The size expression uses `$T2` as a non-type template value. The current implementation resolves `$Tn` in type contexts such as `sizeof($T1)` and supported casts. |
| Installed Microsoft STL `std::optional<*>`, line 126 | The display uses an unformatted substitution of the contained value. Its template argument can be an aggregate and require a rule excluded from partial generation, so the outer rule reports `NV_DEPENDENCY`. |
| Installed Microsoft STL `std::vector<*>`, line 1266 | The generic rule has a dependency on an excluded overlapping specialization. Returning the generic view for all instances could change rule selection, so partial mode reports `NV_DEPENDENCY` and excludes that rule too. |
| Installed Microsoft STL `std::unique_ptr<*>`, line 295 | The rule uses `SmartPointer`, which has dedicated debugger behavior outside the implemented subset. |
| Installed Microsoft STL `std::tuple<*>`, lines 84 and 103 | The file combines views with `Synthetic` and nested class aliases such as `_Mybase::_Mybase`. Views are supported, while those artificial children and class-relative casts prevent these rules from compiling. |

An imported formatter still requires the intended layout. The Microsoft STL file describes MSVC's standard library. A `std::vector<int>` built using libstdc++ or libc++ has a different layout even when its spelling is the same. The isolated MSVC test therefore verifies translation and formatter registration. Its object-level PDB profile remains pending.

The two debuggers offer different UI features. Natvisor projects `StringView` to a summary and selects views through a generation option. It also bounds custom loops and rejects assignments outside formatter-local variables. Global or parameterized intrinsics, graphical visualizers, and arbitrary C++ evaluation remain outside the supported subset. See the [compatibility matrix](compatibility.md).

## Debugger and environment failures

| Symptom | Cause and how to verify it |
| --- | --- |
| GDB reports `ptrace: Operation not permitted` during `run` | The process sandbox or host policy prevents GDB from tracing the inferior. ELF mode can still check registered formatters against file-backed globals. It cannot validate breakpoint refresh. |
| LLDB reports `failed to send the handshake ack` after `run` | The native launch or connection to `lldb-server` failed. The log captures whether target creation and breakpoint setup worked before launch. Repeat the live profile in an environment that permits the debug server and inferior to run. |
| The `lldb` launcher reports a socket error or the `script` command cannot import `lldb` | The launcher can fail independently of the real LLDB executable, or the binary may lack the matching Python bindings. Point `NATVISOR_LLDB` directly at a working LLDB build. Check the embedded Python with `lldb --no-lldbinit --batch -o 'script import lldb, sys; print(sys.version)'`. |
| A value is missing, optimized out, unreadable, or has the wrong type | Check the debugger's raw value and debug information. A condition can guard a null pointer, but a genuinely unreadable value must still be reported. Rebuild the fixture with debug information to distinguish a missing location from missing formatter support. |
| Native PowerShell, PE/PDB, or Visual Studio Watch is unavailable | Native Windows interop failed in the managed WSL session. Linux ELF results cover the declared Linux fixture profile. Use the [native Windows commands](windows.md) to exercise PE/PDB and the Visual Studio comparison. |

Test a generated script with the same executable, debugger build, compilation options, and runtime mode when comparing behavior. The wrappers save the commands, versions, and stdout/stderr for that comparison.
