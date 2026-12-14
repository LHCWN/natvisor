# Implementation

`src/frontend/xml.ts` parses XML namespaces and sends expressions to a Pratt parser. The XML parser rejects DTDs and bounds document depth. Expressions are parsed before generation. Integer literals retain their original text until the debugger's target ABI determines their type.

`src/index.ts` builds the document report. `src/semantics.ts` analyzes overlaps between primary and alternate type names, resolves the scope of `Priority`, and propagates exclusions to related rules. An overlap with an excluded rule or a possible dependency through `ExpandedItem` or a nested display substitution can exclude a rule in partial mode. An unformatted substitution such as `{child}` can invoke another rule when the debugger finds an aggregate.

`src/codegen/generate.ts` emits Python functions for summaries and children, with escaped Python string literals. Layout checks use debugger metadata for `Optional` and priority fallback. They check reachable displays and the types required by explicit format specifiers. Local `Intrinsic` definitions become Python functions after the frontend checks the call graph. View filters participate in overlap detection and nested rule selection. `CustomListItems` becomes a Python generator with ordinary branches and loops. The frontend bounds loop nesting and the generator checks delimiter nesting in emitted Python. Expansions within a visualization share a traversal budget.

`src/codegen/gdb/runtime.ts` and `src/codegen/lldb/runtime.ts` implement value operations and formatter registration. Shared helpers implement integer conversion and bounded traversal. The generated code uses the corresponding debugger API to obtain pointers, fields, and computed values. It does not submit the original C++ or XML to a debugger evaluator.

The private driver and test harness handle file I/O, C++ builds, and debugger processes. The isolated consumer installs the npm archive, type-checks the public import, and runs without Python or either debugger. Tests use the Node.js runner with V8 coverage.
