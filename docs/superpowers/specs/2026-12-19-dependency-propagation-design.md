# Finer-grained partial-mode dependency propagation

## Intent

Keep partial mode sound while avoiding cascading exclusions caused by unrelated rules. Today `analyzeSelection` reduces every possible nested-summary site to one boolean check against any excluded rule visible in the view. One malformed or unsupported rule can therefore exclude many rules that can never select it.

## Goals and non-goals

- Preserve the existing strict and partial-mode contract: excluded rules never silently affect emitted rules.
- Track per-site dependency facts instead of one flag per rule/display.
- Use only facts guaranteed by Natvis structure and documented type-rule behavior; when a fact is unknown, stay conservative.
- Do not add runtime guards, inferior calls, or new target metadata requirements.
- Do not broaden dependency analysis to new construct families in this change.

## Approaches considered

1. **More scalar proofs only** — cheap, low risk, modest gain.
2. **Per-site dependency facts** — chosen. Records expression, view scope, enclosing conditions, scalar proofs, and sound target-type facts; filters excluded rules by view and type-pattern compatibility.
3. **Runtime-guarded partial emission** — largest gain, but changes the partial-mode contract and requires runtime checks in generated code.

## Design

### Dependency facts

`src/semantics.ts` will collect a list of dependency facts per rule once:

- `kind`: `DisplayString` or `ExpandedItem`, preserving existing coverage feature names.
- `expression`: the nested-summary expression AST.
- `scope`: effective owner/display/synthetic view intersection.
- `view`: explicit nested view, when present.
- `conditions`: guard conditions that must hold for the site to be reached.
- `targetPatterns`: known target type patterns, when guaranteed; otherwise unknown.
- `noRuleSelection`: true when the expression's value/pointer shape guarantees no nested rule can be selected.

Facts are computed from the rule and the document's declared type patterns, then reused across fixpoint iterations.

### Nested-summary sites and scalar facts

Mirror the emitter’s actual nested-summary decisions:

- A formatted display part with a concrete format does not select a nested rule unless it is a view/`na`/`nd`/modifier form that calls `_nested_summary`.
- Unformatted display parts need a nested summary only when the expression is not statically scalar/pointer.
- `ExpandedItem` sites skip `raw`; otherwise they may select a rule.
- `Synthetic` sites inherit enclosing view filters and conditions.

Collect scalar proofs from:

- existing formats, scalar casts, conditions, and size contexts;
- definitely evaluated condition subexpressions (respecting short-circuit operators and ternaries);
- pointer-required expansion expressions (`ValuePointer`, `HeadPointer`, `NextPointer`, `RightPointer`) and index operands;
- custom-list scalar variables, assignments, and scalar-formatted yields;
- `nd`/`na`/modifier forms that lower through nested summary only when appropriate.

### Sound target-type facts

- `this` and `*this` are constrained by the current rule’s matched type pattern(s).
- Explicit casts contribute a target type only when the cast’s stripped base name matches a type pattern already declared by the rule set (for example `clang::BuiltinType`); unqualified aliases such as `storage_type`, template parameters, and undeclared names remain unknown.
- Dereference/address-of chains adjust pointer depth. Pointer depths greater than one predict that the runtime `_select`/`_expanded` path cannot select a rule and records `noRuleSelection`.
- Unknown expressions remain compatible with every excluded rule visible in scope.

### Reachability and diagnostics

For each fact at each fixpoint step, compute reachable excluded rules by:

1. intersecting rule/display/synthetic views and explicit nested view;
2. filtering by target-pattern overlap when `targetPatterns` is known;
3. treating `noRuleSelection` as no dependency.

Propagation keeps type-selection dependencies as today. A dependency diagnostic records the fact’s expression/site and reachable excluded rule IDs while keeping the `NV_DEPENDENCY` code and existing feature names.

## Verification

- Unit tests for owner/deref/cast facts, unknown aliases remaining conservative, view scoping, inherited synthetic conditions, short-circuit condition proofs, pointer contexts, and fixpoint rechecking when a target rule becomes excluded.
- Existing partial-mode selection/dependency tests continue to pass.
- Unit/golden tests, consumer install, local GDB/LLDB suites, live LLVM ordinary/`StringView` scenarios, and corpus translation reports confirm no regression and record the new accepted counts.

## Observed result and remaining blockers

- LLVM: 17 of 34 rules accepted per backend. Remaining diagnostics are 13 `NV_DEPENDENCY` plus 4 `NV_UNSUPPORTED_CALL`.
- Clang: 13 of 96 rules accepted per backend. Remaining diagnostics are 82 `NV_DEPENDENCY` plus one `NV_DISPLAY`.
- Counts are effectively gated by the first excluded rules. In LLVM, the four member-call rules (`llvm::Value`, `User`, `Instruction`, `GlobalValue`) account for all other dependency exclusions; accepting them would clear the remaining 13. In Clang, the single malformed `clang::ParsedTemplateArgument` DisplayString (missing `}`) causes every dependency exclusion; accepting or recovering that rule would clear the other 82.
- Extending cast target facts through enclosing namespaces was prototyped and produced no accepted-rule change. Remaining blockers are untyped fields (`ElementType`, `PointeeType`, `NumItems`, `second`, etc.) with no sound static type evidence.

## Follow-up options (not part of this change)

1. **Runtime-guarded partial emission** — emit rules with unknown nested summaries and check at runtime whether the value matches an excluded rule, reporting an explicit error/fallback only then. Largest LLVM/Clang gain; changes the partial-mode contract and needs runtime tests.
2. **Per-element recovery in partial mode** — drop only the malformed DisplayString element and keep the rest of a rule with a recorded diagnostic. Would largely clear Clang's cascade; requires an explicit contract change because partial mode currently excludes whole unsupported rules.
3. **Tolerant parsing or source correction for the malformed DisplayString** — could recover `clang::ParsedTemplateArgument` without changing partial semantics, but must preserve existing malformed-input diagnostics and must not silently accept arbitrary malformed Natvis.
4. **Member-call support for LLVM** — supporting `getName()`/`getOpcodeName(...)` depends on forbidden inferior calls or corpus-specific semantics; keep out of scope unless a safe declarative model is defined.
5. **Further static facts** — sound static propagation improvements have reached diminishing returns without type metadata; remaining work is limited to additional scalar/pointer contexts and cannot clear the dominant blockers.
