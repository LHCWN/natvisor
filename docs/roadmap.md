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

### Rule selection

Partial generation now follows the same precedence as emitted formatters. An excluded rule blocks a supported rule when the excluded rule can precede it for an overlapping spelling. This check considers each `AlternativeType` spelling and overlapping views. Either rule can depend on the other when precedence is tied or changes across aliases.

This restores all four Boolean vectors, for 4 of 27 accepted GLM rules in GDB and LLDB. Layout validation still runs before a supported specialization is used. A lower-priority fallback stays unavailable when its own rule was excluded. Unknown aggregate dependencies remain conservative. See the [corpus results](results.md#real-project-corpus).

### Remaining work

1. Support formatted `Item` values while preserving child types. Begin with GLM's `,g` and verify numbers, rounding, and child types in both debuggers.
2. Support `Synthetic` summaries and nested children. Check matrix row and column order and color children against the original GLM rules.
3. Extend floating-point expression support. For GLM's length calculation, keep formatter-local storage separate from debuggee memory and define which width-preserving bit reinterpretations are supported. Test zero, nonzero, and bounded custom expansions.
4. Improve nested dependency analysis where type or view information proves which rules are reachable. Recheck dual quaternions after quaternion rules can render and keep diagnostics when the nested target is unknown.

Measure progress against the same 27 original rules. Report translation coverage separately from values verified in GDB and LLDB.
