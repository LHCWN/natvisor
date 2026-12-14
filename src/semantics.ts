import { exact, overlaps, patternSpecificity, subset } from "./frontend/types.js";
import type { Diagnostic, Display, Expression, Guard, Rule, Target, TypePattern, ViewFilter } from "./model.js";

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
    case "bool":
    case "enumerator":
    case "sizeof":
    case "binary":
      return true;
    case "cast":
      // The supported cast operations can only produce scalar values.
      return true;
    case "unary":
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

function mayUseNestedSummary(display: Display): boolean {
  return display.parts.some((part) => typeof part !== "string" && (
    part.view !== undefined || part.format === "na" ||
    (!part.format && !isScalar(part.expression) &&
      (!display.condition || !conditionRequiresScalar(display.condition, part.expression)))));
}

function intersectViews(a: ViewFilter, b: ViewFilter): boolean {
  const finite = a.includeViews ?? b.includeViews;
  if (!finite) return true;
  return finite.some((view) =>
    (!a.includeViews || a.includeViews.includes(view)) && (!b.includeViews || b.includeViews.includes(view)) &&
    !a.excludeViews?.includes(view) && !b.excludeViews?.includes(view));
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
    for (const rule of rules) {
      const nested = rule.expansion?.some((item) => item.kind === "expanded" && !item.raw);
      const display = reachableDisplays(rule.displays).some(mayUseNestedSummary);
      if (!unsupported.get(rule.id)?.size && (nested || display)) {
        reject(rule, "NV_DEPENDENCY", "Nested visualization may require an excluded type rule",
          nested ? "ExpandedItem" : "DisplayString");
        excluded.push(rule);
      }
    }
  }
  for (const rule of excluded) {
    for (const dependent of dependents.get(rule.id) ?? []) {
      if (unsupported.get(dependent.id)?.size) continue;
      reject(dependent, "NV_DEPENDENCY", `Selection may require excluded rule ${rule.id}`, "Type selection");
      excluded.push(dependent);
    }
  }
  return { diagnostics, unsupported, validations };
}
