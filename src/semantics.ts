import { localReinterpretation, pointerToBuiltinScalar } from "./frontend/expressions.js";
import { exact, overlaps, parseTypePattern, patternSpecificity, subset } from "./frontend/types.js";
import type { CustomStatement, Diagnostic, Display, DisplayPart, Expansion, Expression, Format, Guard, Rule, Target, TypePattern, ViewFilter } from "./model.js";

export function patterns(rule: Rule): TypePattern[] {
  return [rule.pattern, ...rule.alternatives].filter((pattern) => pattern !== null);
}

interface RuleMatch {
  readonly rule: Rule;
  readonly pattern: TypePattern;
}

function viewSpecificity(rule: Rule): number {
  return rule.includeViews?.length ? 1 : 0;
}

export function compareRulePrecedence(a: RuleMatch, b: RuleMatch): number {
  return Number(exact(b.pattern)) - Number(exact(a.pattern)) ||
    b.rule.priority - a.rule.priority || patternSpecificity(b.pattern) - patternSpecificity(a.pattern) ||
    viewSpecificity(b.rule) - viewSpecificity(a.rule);
}

export function canSkip(item: Guard): boolean {
  return Boolean(item.condition || item.optional || item.includeViews || item.excludeViews);
}

export function reachableDisplays(displays: readonly Display[]): readonly Display[] {
  const last = displays.findIndex((display) => !canSkip(display));
  return last < 0 ? displays : displays.slice(0, last + 1);
}

function isScalar(expr: Expression): boolean {
  switch (expr.kind) {
    case "integer":
    case "float":
    case "string":
    case "template":
    case "bool":
    case "enumerator":
    case "sizeof":
    case "binary":
      return true;
    case "cast":
      // The supported cast operations can only produce scalar values.
      return true;
    case "unary":
      if (localReinterpretation(expr)) return true;
      if (expr.operator === "*" && expr.object.kind === "cast" && expr.object.type.split("*").length === 2) {
        return pointerToBuiltinScalar(expr.object.type);
      }
      return expr.operator !== "*";
    case "conditional":
      return isScalar(expr.yes) && isScalar(expr.no);
    case "identifier":
      return ["this", "$i", "nullptr"].includes(expr.name);
    case "call":
      return true;
    case "local":
      return true;
    case "parameter":
      return expr.type.trim().endsWith("*") || knownBuiltinType(expr.type);
    default:
      return false;
  }
}

function partMayUseNestedSummary(part: DisplayPart, scalar: ReadonlySet<string>): boolean {
  if (typeof part === "string") return false;
  if (part.heapArray) return false;
  if (part.format && part.format !== "na" && part.format !== "nd") return false;
  const nested = part.view !== undefined || part.format === "na" || part.format === "nd" ||
    Boolean(part.noAddress) || Boolean(part.noDerived);
  if (nested) return true;
  return !part.format && !isScalar(part.expression) && !scalar.has(JSON.stringify(part.expression));
}

function markScalar(expr: Expression, scalar: Set<string>): void {
  scalar.add(JSON.stringify(expr));
  switch (expr.kind) {
    case "binary":
      markScalar(expr.left, scalar);
      markScalar(expr.right, scalar);
      break;
    case "unary":
      if (expr.operator !== "&") markScalar(expr.object, scalar);
      break;
    case "conditional":
      markScalar(expr.condition, scalar);
      markScalar(expr.yes, scalar);
      markScalar(expr.no, scalar);
      break;
    case "cast":
      markScalar(expr.object, scalar);
      break;
    case "index":
      markScalar(expr.index, scalar);
      break;
    default:
      break;
  }
}

function markCondition(expr: Expression, scalar: Set<string>): void {
  scalar.add(JSON.stringify(expr));
  switch (expr.kind) {
    case "unary":
      if (expr.operator === "*") markScalar(expr.object, scalar);
      else if (expr.operator !== "&") markCondition(expr.object, scalar);
      break;
    case "binary":
      markCondition(expr.left, scalar);
      if (expr.operator !== "&&" && expr.operator !== "||") markCondition(expr.right, scalar);
      break;
    case "conditional":
      markCondition(expr.condition, scalar);
      break;
    case "index":
      markCondition(expr.index, scalar);
      break;
    default:
      break;
  }
}

function scalarExpressions(rule: Rule): Set<string> {
  const scalar = new Set<string>();
  const statements = (entries: readonly CustomStatement[]) => {
    for (const statement of entries) {
      if (statement.kind === "branch") {
        for (const choice of statement.choices) statements(choice.statements);
      } else if (statement.kind === "exec") {
        markScalar(statement.value, scalar);
      } else if (statement.kind === "yield") {
        if (statement.format && ["d", "g", "e", "f", "en"].includes(statement.format)) {
          markScalar(statement.value, scalar);
        }
      } else if (statement.kind === "loop") {
        statements(statement.statements);
      }
    }
  };
  const list = (items: readonly Expansion[] | undefined) => {
    for (const item of items ?? []) {
      switch (item.kind) {
        case "custom":
          if (item.size) markScalar(item.size, scalar);
          for (const variable of item.variables) markScalar(variable, scalar);
          statements(item.statements);
          break;
        case "synthetic":
          list(item.expansion);
          break;
        case "array":
        case "index":
          for (const entry of item.sizes) markScalar(entry.value, scalar);
          for (const entry of item.values) {
            if (entry.value.length) markScalar(entry.value.length, scalar);
            if (item.kind === "array") markScalar(entry.value.expression, scalar);
            else if (entry.value.format && ["d", "g", "e", "f", "en"].includes(entry.value.format)) {
              markScalar(entry.value.expression, scalar);
            }
          }
          break;
        case "list":
        case "tree":
          if (item.size) markScalar(item.size, scalar);
          markScalar(item.head, scalar);
          markScalar(item.next, scalar);
          if (item.right) markScalar(item.right, scalar);
          if (item.value.length) markScalar(item.value.length, scalar);
          if (item.value.format && ["d", "g", "e", "f", "en"].includes(item.value.format)) {
            markScalar(item.value.expression, scalar);
          }
          if (item.nodeCondition) markCondition(item.nodeCondition, scalar);
          break;
        case "item":
          if (item.length) markScalar(item.length, scalar);
          if (item.format && ["d", "g", "e", "f", "en"].includes(item.format)) {
            markScalar(item.value, scalar);
          }
          break;
        case "expanded":
          break;
      }
    }
  };
  list(rule.expansion);
  return scalar;
}

function finiteViews(filter: ViewFilter): readonly string[] | undefined {
  if (!filter.includeViews) return undefined;
  return filter.includeViews.filter((view) => !filter.excludeViews?.includes(view));
}

function visibleInView(filter: ViewFilter, view: string): boolean {
  return (!filter.includeViews || filter.includeViews.includes(view)) && !filter.excludeViews?.includes(view);
}

function intersectFilters(a: ViewFilter, b: ViewFilter): ViewFilter {
  const includeViews = (a.includeViews ?? b.includeViews)?.filter((view) => visibleInView(a, view) && visibleInView(b, view));
  if (includeViews) {
    return includeViews.length ? { includeViews } : { includeViews: [] };
  }
  const excludeViews = [...new Set([...(a.excludeViews ?? []), ...(b.excludeViews ?? [])])];
  return excludeViews.length ? { excludeViews } : {};
}

function hasAnyView(filter: ViewFilter): boolean {
  const finite = finiteViews(filter);
  return !finite || finite.length > 0;
}

function intersectViews(a: ViewFilter, b: ViewFilter): boolean {
  const aFinite = finiteViews(a);
  const bFinite = finiteViews(b);
  if (aFinite) return aFinite.some((view) => visibleInView(b, view));
  if (bFinite) return bFinite.some((view) => visibleInView(a, view));
  return true;
}

interface ValueTypeFact {
  readonly patterns: readonly TypePattern[];
  readonly stars: number;
}

interface SummaryTargetFact {
  readonly patterns?: readonly TypePattern[];
  readonly noRule: boolean;
}

interface DependencyFact {
  readonly feature: "DisplayString" | "ExpandedItem" | "Item" | "SmartPointer";
  readonly expression: Expression;
  readonly scope: ViewFilter;
  readonly view?: string;
  readonly conditions: readonly Expression[];
  readonly target?: readonly TypePattern[];
}

function topLevelTypeParts(type: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const character of type) {
    if (character === "<") depth++;
    else if (character === ">") depth = Math.max(0, depth - 1);
    if (/\s/u.test(character) && depth === 0) {
      if (current) {
        parts.push(current);
        current = "";
      }
    } else {
      current += character;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function knownBuiltinType(name: string): boolean {
  const normalized = name.replace(/\b(?:const|volatile)\b/gu, "").replace(/\s+/gu, " ").trim();
  return /^(?:void|bool|char|signed char|unsigned char|short|short int|unsigned short|unsigned short int|int|signed|signed int|unsigned|unsigned int|long|long int|unsigned long|unsigned long int|long long|long long int|unsigned long long|unsigned long long int|float|double|wchar_t|char16_t|char32_t|size_t|ptrdiff_t)$/u
    .test(normalized);
}

function patternTypeName(pattern: TypePattern): string {
  return pattern.names.map((segment) => segment
    .replace(/\[\s*\d*\s*\]/gu, "")
    .replace(/[*&]+\s*$/u, "")
    .trim()).filter(Boolean).join("::");
}

function collectPatternNames(pattern: TypePattern, names: Set<string>): void {
  const name = patternTypeName(pattern);
  if (name) names.add(name);
  for (const argument of pattern.arguments) if (argument !== "*") collectPatternNames(argument, names);
  if (pattern.following) collectPatternNames(pattern.following, names);
}

function patternNamesDeclared(pattern: TypePattern, declaredNames: ReadonlySet<string>): boolean {
  const name = patternTypeName(pattern);
  if (!name || name.includes("$")) return false;
  const numeric = /^(?:[+-]?\d+|true|false)$/u.test(name);
  if (!numeric && !knownBuiltinType(name) && !declaredNames.has(name)) return false;
  for (const argument of pattern.arguments) {
    if (argument !== "*" && !patternNamesDeclared(argument, declaredNames)) return false;
  }
  return !pattern.following || patternNamesDeclared(pattern.following, declaredNames);
}

function declaredCastType(type: string, declared: readonly TypePattern[]): { pattern: TypePattern; stars: number } | undefined {
  let stars = 0;
  const words: string[] = [];
  for (const part of topLevelTypeParts(type)) {
    if (part === "*") stars++;
    else if (part === "const" || part === "volatile") continue;
    else words.push(part);
  }
  const base = words.join(" ");
  if (!base || base.includes("$")) return undefined;
  let pattern: TypePattern;
  try {
    pattern = parseTypePattern(base);
  } catch {
    return undefined;
  }
  if (!declared.some((entry) => subset(pattern, entry))) return undefined;
  const declaredNames = new Set<string>();
  for (const entry of declared) collectPatternNames(entry, declaredNames);
  if (!patternNamesDeclared(pattern, declaredNames)) return undefined;
  return { pattern, stars };
}

function expressionValueType(
  expr: Expression, rule: Rule, declared: readonly TypePattern[],
): ValueTypeFact | undefined {
  switch (expr.kind) {
    case "cast": {
      const parsed = declaredCastType(expr.type, declared);
      return parsed ? { patterns: [parsed.pattern], stars: parsed.stars } : undefined;
    }
    case "identifier":
      return expr.name === "this" ? { patterns: patterns(rule), stars: 1 } : undefined;
    case "unary": {
      const inner = expressionValueType(expr.object, rule, declared);
      if (!inner) return undefined;
      if (expr.operator === "*" && inner.stars >= 1) {
        return { patterns: inner.patterns, stars: inner.stars - 1 };
      }
      if (expr.operator === "&") {
        return { patterns: inner.patterns, stars: inner.stars + 1 };
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

function summaryTarget(
  expr: Expression, rule: Rule, declared: readonly TypePattern[],
): SummaryTargetFact | undefined {
  const value = expressionValueType(expr, rule, declared);
  if (!value) return undefined;
  if (value.stars >= 2) return { noRule: true };
  return { patterns: value.patterns, noRule: false };
}

function dependencyFacts(rule: Rule, declared: readonly TypePattern[]): DependencyFact[] {
  const baseScalar = scalarExpressions(rule);
  const facts: DependencyFact[] = [];
  const withCondition = (conditions: readonly Expression[], guard: Guard): readonly Expression[] =>
    guard.condition ? [...conditions, guard.condition] : conditions;
  const scalarFor = (conditions: readonly Expression[]): ReadonlySet<string> => {
    if (!conditions.length) return baseScalar;
    const scalar = new Set(baseScalar);
    for (const condition of conditions) markCondition(condition, scalar);
    return scalar;
  };
  const addDisplay = (display: Display, owner: ViewFilter, inherited: readonly Expression[]): void => {
    const conditions = withCondition(inherited, display);
    const scalar = scalarFor(conditions);
    const scope = intersectFilters(owner, display);
    for (const part of display.parts) {
      if (typeof part === "string" || !partMayUseNestedSummary(part, scalar)) continue;
      const target = summaryTarget(part.expression, rule, declared);
      if (target?.noRule) continue;
      facts.push({
        feature: "DisplayString", expression: part.expression, scope, conditions,
        ...(part.view !== undefined ? { view: part.view } : {}),
        ...(target?.patterns !== undefined ? { target: target.patterns } : {}),
      });
    }
  };
  const addItem = (
    value: Expression, format: Format | undefined, view: string | undefined,
    noAddress: boolean | undefined, noDerived: boolean | undefined,
    heapArray: boolean | undefined, scope: ViewFilter,
    conditions: readonly Expression[],
  ): void => {
    if (heapArray) return;
    const nested = view !== undefined || format === "na" || format === "nd" ||
      Boolean(noAddress) || Boolean(noDerived);
    if (!nested || (format !== undefined && format !== "na" && format !== "nd")) return;
    const target = summaryTarget(value, rule, declared);
    if (target?.noRule) return;
    facts.push({
      feature: "Item", expression: value, scope, conditions,
      ...(view !== undefined ? { view } : {}),
      ...(target?.patterns !== undefined ? { target: target.patterns } : {}),
    });
  };
  const visitStatements = (
    statements: readonly CustomStatement[], owner: ViewFilter, inherited: readonly Expression[],
  ): void => {
    for (const statement of statements) {
      if (statement.kind === "branch") {
        for (const choice of statement.choices) {
          visitStatements(choice.statements, intersectFilters(owner, choice), withCondition(inherited, choice));
        }
        continue;
      }
      const scope = intersectFilters(owner, statement);
      const conditions = withCondition(inherited, statement);
      if (statement.kind === "yield") {
        if (statement.name) addDisplay({ parts: statement.name }, scope, conditions);
        addItem(statement.value, statement.format, statement.view, statement.noAddress, statement.noDerived,
          statement.heapArray, scope, conditions);
      } else if (statement.kind === "loop") {
        visitStatements(statement.statements, scope, conditions);
      }
    }
  };
  const visit = (items: readonly Expansion[] | undefined, owner: ViewFilter, inherited: readonly Expression[]): void => {
    for (const item of items ?? []) {
      const conditions = withCondition(inherited, item);
      if (item.kind === "expanded" && !item.raw && !item.heapArray) {
        const target = summaryTarget(item.value, rule, declared);
        if (target?.noRule) continue;
        facts.push({
          feature: "ExpandedItem", expression: item.value, scope: intersectFilters(owner, item),
          conditions,
          ...(item.view !== undefined ? { view: item.view } : {}),
          ...(target?.patterns !== undefined ? { target: target.patterns } : {}),
        });
      } else if (item.kind === "synthetic") {
        const scope = intersectFilters(owner, item);
        if (!hasAnyView(scope)) continue;
        for (const display of reachableDisplays(item.displays)) addDisplay(display, scope, conditions);
        visit(item.expansion, scope, conditions);
      } else if (item.kind === "item") {
        addItem(item.value, item.format, item.view, item.noAddress, item.noDerived,
          item.heapArray, intersectFilters(owner, item), conditions);
      } else if (item.kind === "array" || item.kind === "index") {
        const scope = intersectFilters(owner, item);
        for (const entry of item.values) {
          addItem(entry.value.expression, entry.value.format, entry.value.view,
            entry.value.noAddress, entry.value.noDerived, entry.value.heapArray,
            intersectFilters(scope, entry), withCondition(conditions, entry));
        }
      } else if (item.kind === "list" || item.kind === "tree") {
        const scope = intersectFilters(owner, item);
        addItem(item.value.expression, item.value.format, item.value.view,
          item.value.noAddress, item.value.noDerived, item.value.heapArray, scope, conditions);
        if (item.name) addDisplay({ parts: item.name }, scope, conditions);
      } else if (item.kind === "custom") {
        visitStatements(item.statements, intersectFilters(owner, item), conditions);
      }
    }
  };
  const addSmartPointer = (pointer: (typeof rule.smartPointers)[number]): void => {
    const target = summaryTarget(pointer.expression, rule, declared);
    if (target?.noRule) return;
    facts.push({
      feature: "SmartPointer", expression: pointer.expression,
      scope: intersectFilters(rule, pointer), conditions: withCondition([], pointer),
      ...(pointer.view !== undefined ? { view: pointer.view } : {}),
      ...(target?.patterns !== undefined ? { target: target.patterns } : {}),
    });
  };
  if (rule.displays.every(canSkip)) {
    for (const pointer of rule.smartPointers) {
      if (!pointer.format && pointer.noAddress) addSmartPointer(pointer);
    }
  }
  if (rule.expansion === undefined) {
    for (const pointer of rule.smartPointers) {
      if (pointer.defaultExpansion && !pointer.noDerived) addSmartPointer(pointer);
    }
  }
  for (const display of reachableDisplays(rule.displays)) addDisplay(display, rule, []);
  visit(rule.expansion, rule, []);
  return facts;
}

function reachableExcluded(fact: DependencyFact, excluded: readonly Rule[]): readonly Rule[] {
  if (!hasAnyView(fact.scope)) return [];
  const target = fact.target;
  return excluded.filter((rule) => {
    if (fact.view !== undefined) {
      if (!visibleInView(rule, fact.view)) return false;
    } else if (!intersectViews(fact.scope, rule)) {
      return false;
    }
    if (target !== undefined) {
      const rulePatterns = patterns(rule);
      if (rulePatterns.length && !rulePatterns.some((pattern) => target.some((entry) => overlaps(entry, pattern)))) {
        return false;
      }
    }
    return true;
  });
}

function nestedDependency(
  facts: readonly DependencyFact[], excluded: readonly Rule[],
): { fact: DependencyFact; rules: readonly Rule[] } | undefined {
  for (const fact of facts) {
    const matched = reachableExcluded(fact, excluded);
    if (matched.length) return { fact, rules: matched };
  }
  return undefined;
}

export function analyzeSelection(
  rules: readonly Rule[], target: Target, fitsPython: (rule: Rule, validate: boolean) => boolean,
) {
  const diagnostics: Diagnostic[] = [];
  const unsupported = new Map(rules.map((rule) => [rule.id, new Set(rule.unsupported)]));
  const dependents = new Map(rules.map((rule) => [rule.id, new Set<Rule>()]));
  const validations = new Set(rules.filter((rule) => rule.optional).map((rule) => rule.id));

  function reject(rule: Rule, code: string, message: string, feature: string): void {
    unsupported.get(rule.id)?.add(feature);
    diagnostics.push({
      code, severity: "error", target, source: rule.source, line: rule.line, ruleId: rule.id, message,
    });
  }
  function warn(rule: Rule, code: string, message: string): void {
    diagnostics.push({
      code, severity: "warning", target, source: rule.source, line: rule.line, ruleId: rule.id, message,
    });
  }
  const candidates = rules.map((rule) => ({ rule, patterns: patterns(rule) }));
  for (const [index, first] of candidates.entries()) {
    for (const second of candidates.slice(index + 1)) {
      const a = first.rule;
      const b = second.rule;
      if (!intersectViews(a, b)) continue;
      const differentPriority = a.sourceIndex === b.sourceIndex && a.priority !== b.priority;
      const viewTie = viewSpecificity(a) === viewSpecificity(b);
      let aMayPrecede = false;
      let bMayPrecede = false;
      let ambiguous = false;
      for (const pattern of first.patterns) {
        for (const other of second.patterns) {
          if (!overlaps(pattern, other)) continue;
          const order = compareRulePrecedence({ rule: a, pattern }, { rule: b, pattern: other });
          // Each alias participates with its own precedence. Keep both
          // dependencies when the patterns tie.
          aMayPrecede ||= order <= 0;
          bMayPrecede ||= order >= 0;
          const narrower = a.priority === b.priority && subset(pattern, other) !== subset(other, pattern);
          ambiguous ||= exact(pattern) === exact(other) && !differentPriority && !narrower && viewTie;
        }
      }
      if (!aMayPrecede && !bMayPrecede) continue;
      if (aMayPrecede) dependents.get(a.id)?.add(b);
      if (bMayPrecede) dependents.get(b.id)?.add(a);
      validations.add(a.id);
      validations.add(b.id);
      if (ambiguous) {
        reject(a, "NV_TYPE_CONFLICT", `Type ${a.type} overlaps ${b.type} (${b.id}) with no precedence`, "Type selection");
        reject(b, "NV_TYPE_CONFLICT", `Type ${b.type} overlaps ${a.type} (${a.id}) with no precedence`, "Type selection");
      }
    }
  }

  for (const rule of rules) {
    if (!unsupported.get(rule.id)?.size && !fitsPython(rule, validations.has(rule.id))) {
      reject(rule, "NV_EXPRESSION_LIMIT", "Generated expression exceeds Python's 200-level nesting limit", "Python expression nesting");
    }
  }
  const excluded = rules.filter((rule) => unsupported.get(rule.id)?.size);
  if (excluded.length) {
    // Emitted generic rules keep layout validation, so excluded
    // specializations fall through instead of blocking usable rules.
    const selectionWarnings = new Map<Rule, Set<string>>();
    for (const rule of excluded) {
      for (const dependent of dependents.get(rule.id) ?? []) {
        if (unsupported.get(dependent.id)?.size) continue;
        let ids = selectionWarnings.get(dependent);
        if (!ids) {
          ids = new Set();
          selectionWarnings.set(dependent, ids);
          validations.add(dependent.id);
        }
        ids.add(rule.id);
      }
    }
    for (const [rule, ids] of selectionWarnings) {
      warn(rule, "NV_DEPENDENCY", `Selection may require excluded rules: ${[...ids].join(", ")}`);
    }
    // Nested visualizations fall back to raw fields when their type has no
    // emitted rule. Keep those rules, but retain an explicit warning.
    const declared = rules.flatMap(patterns);
    const facts = new Map(rules.map((rule) => [rule, dependencyFacts(rule, declared)] as const));
    for (const rule of rules) {
      if (unsupported.get(rule.id)?.size) continue;
      const dependency = nestedDependency(facts.get(rule) ?? [], excluded);
      if (!dependency) continue;
      const ids = dependency.rules.map((entry) => entry.id).join(", ");
      const detail = dependency.fact.feature + " " + JSON.stringify(dependency.fact.expression);
      warn(rule, "NV_DEPENDENCY",
        `Nested visualization may fall back to raw display for an excluded type rule: ${ids} (${detail})`);
    }
  }
  return { diagnostics, unsupported, validations };
}
