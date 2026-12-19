# Finer-Grained Dependency Propagation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace rule-level nested-summary dependency checks with per-site facts that filter excluded rules by view, scalar/condition facts, and sound target-type facts.

**Architecture:** Keep all production changes in `src/semantics.ts`. Build reusable per-rule dependency facts once, infer only guaranteed target patterns from `this`/`*this` and declared-rule casts, and use them during the existing partial-mode fixpoint.

**Tech Stack:** TypeScript 5.9, Node test runner, existing AST/semantics modules.

**Spec:** `docs/superpowers/specs/2026-12-19-dependency-propagation-design.md`

## Global Constraints

- Preserve strict and partial-mode selection behavior.
- Unknown/unresolved/aliased cast types stay conservative.
- Keep diagnostic code `NV_DEPENDENCY` and existing unsupported feature names.
- Minimize changes: one production source file (`src/semantics.ts`), focused unit tests, and only result-count docs if they change.

## Review Focus

- A cast to an unqualified or undeclared alias must keep the dependency when the underlying type could match an excluded rule.
- A nested `this`/`*this` expression must filter against all patterns of the owning rule, including alternatives.
- View scope must account for owner, display, synthetic, and explicit nested views.
- A rule that becomes excluded during the fixpoint must cause dependent rules to be rechecked.
- Conditions must only prove scalar facts for expressions that are evaluated, without treating short-circuited branches as guaranteed.

---

### Task 1: Per-site dependency facts and scalar condition/pointer facts

**Files:**
- Modify: `src/semantics.ts`
- Test: `tests/unit/frontend.test.mjs`

**Interfaces:**
- Produces internal helpers in `src/semantics.ts`: `dependencyFacts(rule, declaredPatterns)`, `markCondition(expr, scalar)`, and target inference over `this`/`*this` and declared-rule casts.

- [ ] **Step 1: Write failing tests** in `tests/unit/frontend.test.mjs` for:
  - owner `this`/`*this` display views avoiding an unrelated excluded rule;
  - declared-rule cast target filtering;
  - undeclared alias cast remaining dependent;
  - `!(other && value)` proving `other` scalar while leaving `value` dependent;
  - pointer-required `ValuePointer` expression making an unformatted display scalar;
  - synthetic guard condition scalar propagation.
- [ ] **Step 2: Run `npm test` and confirm the new tests fail on the old rule-wide dependency behavior.**
- [ ] **Step 3: Implement fact collection and scalar/condition/pointer proofs in `src/semantics.ts`.**
- [ ] **Step 4: Run `npm test` and confirm all tests pass.**

### Task 2: Target-pattern/view reachability and fixpoint diagnostics

**Files:**
- Modify: `src/semantics.ts`
- Test: `tests/unit/frontend.test.mjs`

**Interfaces:**
- Produces `reachableExcluded(fact, excluded)` and fact-based `nestedDependency(facts, excluded)` returning the fact, matched excluded rules, and feature name.

- [ ] **Step 1: Write failing tests** for:
  - cast target overlap with an excluded rule;
  - view/alternative-pattern intersection;
  - fixpoint recheck when a cast target becomes excluded after an earlier rule is processed;
  - `NV_DEPENDENCY` message including the matched excluded rule ID and site expression.
- [ ] **Step 2: Run the focused tests and confirm they fail.**
- [ ] **Step 3: Implement fact-based reachability and use precomputed facts in `analyzeSelection`.**
- [ ] **Step 4: Run `npm test`.**

### Task 3: Verification and documentation sync

**Files:**
- Modify only if counts changed: `docs/roadmap.md`, `docs/results.md`, `docs/troubleshooting.md`
- Inspect: `tests/golden/minimal.json` (regenerate hashes only if generated output changes)

- [ ] **Step 1: Run `npm run build` and `npm test`.**
- [ ] **Step 2: Run `npm run test:consumer` and local GDB/LLDB suites.**
- [ ] **Step 3: Run pinned LLVM live ordinary/`StringView` scenarios and corpus translation reports.**
- [ ] **Step 4: Update only changed coverage counts/messages in docs.**

## Follow-up backlog (not part of this plan)

The completed tasks reached LLVM 17/34 and Clang 13/96. Further number improvements require a policy decision rather than another rule-level propagation tweak:

- **Runtime-guarded partial emission:** emit rules with unknown nested summaries and report when a runtime value matches an excluded rule; requires new generated runtime behavior, tests, and partial-mode contract update.
- **Per-element partial recovery:** retain a rule when only one DisplayString element is malformed and record a diagnostic; would likely unlock the Clang cascade from `clang::ParsedTemplateArgument`, but changes whole-rule exclusion semantics.
- **Tolerant malformed DisplayString recovery:** recover the missing `}` in `clang::ParsedTemplateArgument` while keeping existing malformed-input failures; needs careful parser tests.
- **LLVM member calls:** support `getName()`/`getOpcodeName(...)` only if a safe declarative model is defined; inferior calls remain forbidden.
- **Additional static facts:** namespace-qualified cast matching was prototyped with no count change; remaining untyped fields have no sound static evidence.
