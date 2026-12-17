import { localReinterpretation, pointerToBuiltinScalar } from "./frontend/expressions.js";
import { exact, overlaps, patternSpecificity, subset } from "./frontend/types.js";
import type { Diagnostic, Display, DisplayPart, Expansion, Expression, Guard, Rule, Target, TypePattern, ViewFilter } from "./model.js";

export function patterns(rule: Rule): TypePattern[] {
  return [rule.pattern, ...rule.alternatives].filter((pattern) => pattern !== null);
}

interface RuleMatch {
  readonly rule: Rule;
  readonly pattern: TypePattern;
}

export function compareRulePrecedence(a: RuleMatch, b: RuleMatch): number {
  return Number(exact(b.pattern)) - Number(exact(a.pattern)) ||
    b.rule.priority - a.rule.priority || patternSpecificity(b.pattern) - patternSpecificity(a.pattern);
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
    default:
      return false;
  }
}

function conditionRequiresScalar(condition: Expression, expr: Expression): boolean {
  const same = (operand: Expression) => JSON.stringify(operand) === JSON.stringify(expr);
  if (same(condition)) return true;
  if (condition.kind === "unary") return condition.operator === "!" && same(condition.object);
  if (condition.kind !== "binary") return false;
  // Both operands of a non-short-circuit operator must be scalars. A true
  // conjunction also evaluates both operands, unlike a true disjunction.
  if (condition.operator === "&&") {
    return conditionRequiresScalar(condition.left, expr) || conditionRequiresScalar(condition.right, expr);
  }
  return condition.operator === "||" ? same(condition.left) : same(condition.left) || same(condition.right);
}

function partMayUseNestedSummary(display: Display, part: DisplayPart): boolean {
  return typeof part !== "string" && (
    part.view !== undefined || part.format === "na" ||
    (!part.format && !isScalar(part.expression) &&
      (!display.condition || !conditionRequiresScalar(display.condition, part.expression))));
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

function nestedCanReachExcluded(scope: ViewFilter, explicitView: string | undefined, excluded: readonly Rule[]): boolean {
  if (!hasAnyView(scope)) return false;
  if (explicitView !== undefined) return excluded.some((rule) => visibleInView(rule, explicitView));
  return excluded.some((rule) => intersectViews(scope, rule));
}

function displayDependsOnExcluded(display: Display, owner: ViewFilter, excluded: readonly Rule[]): boolean {
  const scope = intersectFilters(owner, display);
  return display.parts.some((part) =>
    typeof part !== "string" && partMayUseNestedSummary(display, part) &&
    nestedCanReachExcluded(scope, part.view, excluded));
}

function expansionDependsOnExcluded(
  items: readonly Expansion[] | undefined, owner: ViewFilter, excluded: readonly Rule[],
): "DisplayString" | "ExpandedItem" | undefined {
  for (const item of items ?? []) {
    if (item.kind === "expanded" && !item.raw) {
      if (nestedCanReachExcluded(intersectFilters(owner, item), item.view, excluded)) return "ExpandedItem";
    } else if (item.kind === "synthetic") {
      const scope = intersectFilters(owner, item);
      if (!hasAnyView(scope)) continue;
      for (const display of reachableDisplays(item.displays)) {
        if (displayDependsOnExcluded(display, scope, excluded)) return "DisplayString";
      }
      const nested = expansionDependsOnExcluded(item.expansion, scope, excluded);
      if (nested) return nested;
    }
  }
  return undefined;
}

function nestedDependency(rule: Rule, excluded: readonly Rule[]): "DisplayString" | "ExpandedItem" | undefined {
  for (const display of reachableDisplays(rule.displays)) {
    if (displayDependsOnExcluded(display, rule, excluded)) return "DisplayString";
  }
  return expansionDependsOnExcluded(rule.expansion, rule, excluded);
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
  const candidates = rules.map((rule) => ({ rule, patterns: patterns(rule) }));
  for (const [index, first] of candidates.entries()) {
    for (const second of candidates.slice(index + 1)) {
      const a = first.rule;
      const b = second.rule;
      if (!intersectViews(a, b)) continue;
      const differentPriority = a.sourceIndex === b.sourceIndex && a.priority !== b.priority;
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
          ambiguous ||= exact(pattern) === exact(other) && !differentPriority && !narrower;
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
    // The target type of a nested visualization may only be known at runtime.
    let changed = true;
    while (changed) {
      changed = false;
      for (const rule of rules) {
        if (unsupported.get(rule.id)?.size) continue;
        const dependency = nestedDependency(rule, excluded);
        if (dependency) {
          reject(rule, "NV_DEPENDENCY", "Nested visualization may require an excluded type rule", dependency);
          excluded.push(rule);
          changed = true;
        }
      }
      const current = rules.filter((rule) => unsupported.get(rule.id)?.size);
      for (const rule of current) {
        for (const dependent of dependents.get(rule.id) ?? []) {
          if (unsupported.get(dependent.id)?.size) continue;
          reject(dependent, "NV_DEPENDENCY", `Selection may require excluded rule ${rule.id}`, "Type selection");
          excluded.push(dependent);
          changed = true;
        }
      }
    }
  }
  return { diagnostics, unsupported, validations };
}
