# Natvisor 0.3.0 compatibility

| Construct | GDB and LLDB behavior |
| --- | --- |
| `AutoVisualizer` and `Type` | Natvis 2010 namespace, multiple decoded Unicode sources, and XML source lines in diagnostics. |
| Type names | Exact names, debugger-resolved aliases, nested templates, and template wildcards. A wildcard matches one argument, and a trailing wildcard can also match an argument suffix. |
| Rule selection | `AlternativeType` adds another matching name. Exact matches precede wildcards. `Priority` applies to overlapping rules in the same source, and a narrower specialization wins at equal priority. The next eligible rule is tried when debugger metadata shows an incompatible layout. |
| `DisplayString` and `Condition` | Ordered conditions, escaped braces, and numeric formats `x`, `X`, `xb`, `Xb`, `o`, `b`, `bb`, `d`, `e`, `f`, `g`, and `en`. String formats include `s`, `s8`, `su`, `s32`, and their unquoted forms. `[count]` supplies a string length or bounds scalar array display. |
| `Expand` and `Item` | Static child names, ordered children, and conditions. An empty `Expand` produces an empty list. Both backends consume `HideRawView` without adding a separate Natvis Raw View child. |
| `Optional` | Metadata checks on `Type`, `DisplayString`, `Item`, `ExpandedItem`, supported containers, and supported candidates. Memory errors on a compatible layout remain visible. |
| Local `Intrinsic` | Expression-defined, zero-argument member calls with `name()` and `this->name()`. Later definitions take precedence. Optional incompatible definitions can fall back. Recursion and excessive call expansion produce diagnostics. |
| `ArrayItems` and `IndexListItems` | One-dimensional, zero-based indexing, conditional candidates, and lazy reads. `$i` is available in index list value nodes and their conditions. |
| `LinkedListItems` and `TreeItems` | Linked traversal and in-order tree traversal, with null and sentinel handling. Bounds cover steps, repeated addresses, and nesting. |
| `ExpandedItem` | Flattens the nested formatter or raw fields. `nd` explicitly selects raw fields. |
| Views | `IncludeView` and `ExcludeView` on types and supported display and expansion nodes. `view(name)` selects a nested view in `DisplayString` and `ExpandedItem`. `GenerationOptions.view` selects the root view. `na` suppresses a pointer address in a display string. |
| `StringView` | `stringView: true` uses the text representation as the top-level debugger summary. Explicit lengths and supported string formats are honored. UTF-8 is the default encoding for this projection. |
| `CustomListItems` | Local integer, Boolean, and pointer variables, `Size`, `Exec`, `Loop`, `If`, `Elseif`, `Else`, `Break`, and `Item`. Children can use expression-based names or automatic indices. Local assignment, compound assignment, and increment/decrement are supported. |
| Expressions | Fields, pointer/member access, indexing, integer arithmetic and bitwise operations, short-circuit logic, ternaries, built-in integer and pointer casts, `sizeof(type)`, and qualified enum constants. Types include integer widths up to 64 bits, `bool`, `size_t`, and `ptrdiff_t`. `$Tn` resolves a type argument in the outer template. |

`s` and `sb` decode Latin-1, `s8` decodes UTF-8, `su` decodes UTF-16, and `s32` decodes UTF-32. The `b` suffix omits quotes. An implicit-length read stops at a NUL or the configured bound. Invalid sequences use the Unicode replacement character. Use `char16_t` for UTF-16 on Linux. In the unquoted representation, an embedded NUL from an explicit-length string appears as `\0`.

`Exec` changes only a formatter-local variable. `maxTraversalSteps` bounds loops even when they produce no children. When the budget expires, the formatter reports the error and retains children already emitted. `MaxItemsPerView` caps the number of emitted children. The standalone formatters have no Visual Studio pagination UI.

The ternary operator inspects both result types and evaluates only the selected branch. Identical result types and standard integer conversions are supported. Pointer arithmetic assumes pointers into the same array. Debug metadata supplies the element size, address width, and type. The allocation bounds may be unknown.

GDB registers on the current objfile when auto-loaded and globally when sourced manually. Reloading replaces the registration for the same logical source bundle. LLDB uses a `natvisor_<id>` category and needs embedded Python bindings with `SBData.SetDataWithOwnership`. LLDB caches synthetic children within a stop. Its exact child count can require a bounded traversal of a linked list or tree. Requesting a summary alone does not perform that traversal.

Runtime errors carry a rule identifier such as `[natvisor s1:t2: …]`. Child errors can stop or limit an expansion. The interpretation of fields and pointers follows the target binary's ABI and debug information.

See [troubleshooting](troubleshooting.md) for unsupported constructs and examples from real Natvis files. The relevant specifications are [Microsoft Natvis](https://learn.microsoft.com/en-us/visualstudio/debugger/create-custom-views-of-native-objects), [format specifiers](https://learn.microsoft.com/en-us/visualstudio/debugger/format-specifiers-in-cpp), [intrinsics](https://learn.microsoft.com/en-us/visualstudio/debugger/implementing-natvis-intrinsic-function), [GDB pretty-printer API](https://sourceware.org/gdb/current/onlinedocs/gdb.html/Pretty-Printing-API.html), and [LLDB variable formatting](https://lldb.llvm.org/use/variable.html).
