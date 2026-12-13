import { exact, overlaps, subset } from "./frontend/types.js";
import type { Diagnostic, Rule, Target, TypePattern, ViewFilter } from "./model.js";

export function patterns(rule: Rule): TypePattern[] {
  return [rule.pattern, ...rule.alternatives].filter((pattern) => pattern !== null);
}

function intersectViews(a: ViewFilter, b: ViewFilter): boolean {
  const finite = a.includeViews ?? b.includeViews;
  if (!finite) return true;
  return finite.some((view) =>
    (!a.includeViews || a.includeViews.includes(view)) && (!b.includeViews || b.includeViews.includes(view)) &&
    !a.excludeViews?.includes(view) && !b.excludeViews?.includes(view));
}

export function analyzeSelection(rules: readonly Rule[], target: Target) {
  const diagnostics: Diagnostic[] = [];
  const unsupported = new Map(rules.map((rule) => [rule.id, new Set(rule.unsupported)]));
  const neighbors = new Map(rules.map((rule) => [rule.id, new Set<Rule>()]));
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
      let match = false;
      let ambiguous = false;
      for (const pattern of first.patterns) {
        for (const other of second.patterns) {
          if (!overlaps(pattern, other)) continue;
          match = true;
          const narrower = a.priority === b.priority && subset(pattern, other) !== subset(other, pattern);
          ambiguous ||= exact(pattern) === exact(other) && !differentPriority && !narrower;
        }
      }
      if (!match) continue;
      neighbors.get(a.id)?.add(b);
      neighbors.get(b.id)?.add(a);
      validations.add(a.id);
      validations.add(b.id);
      if (ambiguous) {
        reject(a, "NV_TYPE_CONFLICT", `Type ${a.type} overlaps ${b.type} (${b.id}) with no precedence`, "Type selection");
        reject(b, "NV_TYPE_CONFLICT", `Type ${b.type} overlaps ${a.type} (${a.id}) with no precedence`, "Type selection");
      }
    }
  }

  const excluded = rules.filter((rule) => unsupported.get(rule.id)?.size);
  if (excluded.length) {
    // The target type of a visualized ExpandedItem may only be known at runtime.
    for (const rule of rules) {
      const nested = rule.expansion?.some((item) => item.kind === "expanded" && !item.raw);
      const namedSummary = rule.displays.some((entry) => entry.parts.some((part) =>
        typeof part !== "string" && (part.view !== undefined || part.format === "na")));
      if (!unsupported.get(rule.id)?.size && (nested || namedSummary)) {
        reject(rule, "NV_DEPENDENCY", "Nested visualization may require an excluded type rule", nested ? "ExpandedItem" : "DisplayString");
        excluded.push(rule);
      }
    }
  }
  for (const rule of excluded) {
    for (const neighbor of neighbors.get(rule.id) ?? []) {
      if (unsupported.get(neighbor.id)?.size) continue;
      reject(neighbor, "NV_DEPENDENCY", `Selection may require excluded rule ${rule.id}`, "Type selection");
      excluded.push(neighbor);
    }
  }
  return { diagnostics, unsupported, validations };
}
