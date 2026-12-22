import type { Candidate, CustomList, CustomStatement, Display, DisplayPart, Expansion, Expression, Format, FormattedExpression, Guard, Intrinsic, Rule, GenerationOptions, SmartPointer, Synthetic, Target, ViewFilter } from "../model.js";
import { localReinterpretation } from "../frontend/expressions.js";
import { typeRegex } from "../frontend/types.js";
import { canSkip, compareRulePrecedence, patterns, reachableDisplays } from "../semantics.js";
import { Python, literal } from "./python.js";
import { collections } from "./collections.js";
import { declarativeCalls, scalars } from "./scalars.js";
import { gdbImports, gdbRegistration, gdbValues } from "./gdb/runtime.js";
import { lldbImports, lldbRegistration, lldbValues } from "./lldb/runtime.js";

function lower(expr: Expression, value: string, owner: string): string {
  switch (expr.kind) {
    case "intrinsic": {
      const args = expr.arguments.map((argument) => lower(argument, value, owner));
      return expr.binding + "(" + [value, ...args].join(", ") + ")";
    }
    case "local": return "_locals[" + expr.slot + "]";
    case "parameter": return "_args[" + expr.index + "]";
    case "enumerator":
      return "_enumerator(" + [owner, literal(expr.scope), literal(expr.name)].join(", ") + ")";
    case "identifier":
      if (expr.name === "this") return `_address_of(${value})`;
      if (expr.name === "$i") return `_make_int(${owner}, i, _named_type(${owner}, "int"))`;
      if (expr.name === "nullptr") return `_make(${owner}, _named_type(${owner}, "void *"), 0)`;
      return `_member(${value}, ${literal(expr.name)})`;
    case "integer": return `_constant(${owner}, ${literal(expr.text)})`;
    case "float": return `_constant_float(${owner}, ${literal(expr.text)})`;
    case "string": return `_string_literal(${owner}, ${literal(expr.text)})`;
    case "template": return `_template_constant(${owner}, ${expr.index})`;
    case "bool": return `_boolean(${owner}, ${expr.value ? "True" : "False"})`;
    case "member": {
      const base = lower(expr.object, value, owner);
      return `_member(${expr.indirect ? `_deref(${base})` : base}, ${literal(expr.name)})`;
    }
    case "index": return `_index(${lower(expr.object, value, owner)}, _integer(${lower(expr.index, value, owner)}))`;
    case "cast": return `_cast(${owner}, ${literal(expr.type)}, ${lower(expr.object, value, owner)})`;
    case "sizeof": return `_sizeof(${owner}, ${literal(expr.type)})`;
    case "call": {
      const receiver = expr.receiver
        ? expr.receiver.kind === "identifier" && expr.receiver.name === "this"
          ? value
          : lower(expr.receiver, value, owner)
        : "None";
      const args = expr.arguments.map((argument) => lower(argument, value, owner));
      return `_declarative_call(${[value, literal(expr.name), receiver, ...args].join(", ")})`;
    }
    case "unary": {
      const reinterpreted = localReinterpretation(expr);
      if (reinterpreted) {
        return `_reinterpret_local(${owner}, _locals[${reinterpreted.slot}], ${literal(reinterpreted.type)})`;
      }
      if (expr.operator === "*" && expr.object.kind === "identifier" && expr.object.name === "this") return value;
      return `_unary(${owner}, ${literal(expr.operator)}, ${lower(expr.object, value, owner)})`;
    }
    case "binary": {
      const left = lower(expr.left, value, owner);
      const right = lower(expr.right, value, owner);
      if (expr.operator === ",") return `_sequence(${left}, ${right})`;
      if (expr.operator === "&&" || expr.operator === "||") {
        return `_boolean(${owner}, _truth(${left}) ${expr.operator === "&&" ? "and" : "or"} _truth(${right}))`;
      }
      return `_binary(${owner}, ${literal(expr.operator)}, ${left}, ${right})`;
    }
    case "conditional":
      return `_ternary(${owner}, _truth(${lower(expr.condition, value, owner)}), ` +
        `lambda: ${lower(expr.yes, value, owner)}, lambda: ${lower(expr.no, value, owner)}, ` +
        `${expressionType(expr.yes, "_layout_type(" + value + ")", owner)}, ${expressionType(expr.no, "_layout_type(" + value + ")", owner)})`;
    default: {
      const impossible: never = expr;
      throw new Error(`Unexpected expression ${String(impossible)}`);
    }
  }
}

// Type queries preserve lazy value reads in a conditional expression and
// validate a candidate against debug metadata before selecting it.
function expressionType(expr: Expression, layout: string, owner: string): string {
  const nested = (expression: Expression) => expressionType(expression, layout, owner);
  switch (expr.kind) {
    case "intrinsic": {
      const args = expr.arguments.map((argument) => nested(argument));
      return expr.binding + "_type(" + [owner, ...args].join(", ") + ")";
    }
    case "local": return "_local_layout(_locals[" + expr.slot + "])";
    case "parameter": return "_named_type(" + owner + ", " + literal(expr.type) + ")";
    case "enumerator":
      return "_enum_constant(" + [owner, literal(expr.scope), literal(expr.name)].join(", ") + ")[0]";
    case "identifier":
      if (expr.name === "this") return "_pointer_type(" + layout + ")";
      if (expr.name === "$i") return "_named_type(" + owner + ', "int")';
      if (expr.name === "nullptr") return "_named_type(" + owner + ', "void *")';
      return "_member_type(" + layout + ", " + literal(expr.name) + ")";
    case "integer": return "_constant_type(" + owner + ", " + literal(expr.text) + ")[0]";
    case "float": return "_constant_float_type(" + owner + ", " + literal(expr.text) + ")[0]";
    case "string": return "_string_literal_type(" + owner + ")";
    case "template": return "_template_constant_type(" + owner + ", " + expr.index + ")";
    case "bool": return "_named_type(" + owner + ', "bool")';
    case "member": {
      const base = nested(expr.object);
      return "_member_type(" + (expr.indirect ? "_deref_type(" + base + ")" : base) + ", " + literal(expr.name) + ")";
    }
    case "index": return "_indexed_type(" + nested(expr.object) + ", " + nested(expr.index) + ")";
    case "cast": return "_cast_type(" + owner + ", " + literal(expr.type) + ", " + nested(expr.object) + ")";
    case "sizeof": return "_sizeof_type(" + owner + ", " + literal(expr.type) + ")";
    case "call": return "_string_literal_type(" + owner + ")";
    case "unary": {
      const reinterpreted = localReinterpretation(expr);
      if (reinterpreted) {
        return `_reinterpret_local_type(${owner}, _local_layout(_locals[${reinterpreted.slot}]), ${literal(reinterpreted.type)})`;
      }
      const type = nested(expr.object);
      if (expr.operator === "*") return "_deref_type(" + type + ")";
      if (expr.operator === "&") return "_pointer_type(" + type + ")";
      if (expr.operator === "!") return "_logical_type(" + owner + ", " + type + ")";
      return "_promote(" + owner + ", " + type + ")";
    }
    case "binary":
      if (expr.operator === ",") return "_sequence_type(" + nested(expr.left) + ", " + nested(expr.right) + ")";
      return "_binary_type(" + [owner, literal(expr.operator), nested(expr.left), nested(expr.right)].join(", ") + ")";
    case "conditional":
      return "_conditional_type(" + [owner, nested(expr.condition), nested(expr.yes), nested(expr.no)].join(", ") + ")";
    default: {
      const impossible: never = expr;
      throw new Error("Unexpected expression " + String(impossible));
    }
  }
}

const rootLayout = "_layout_type(value)";
function typeQuery(expr: Expression, layout = rootLayout): string {
  return expressionType(expr, layout, "value");
}

function conditionCheck(expr: Expression, layout = rootLayout): string {
  return "_logical_type(value, " + typeQuery(expr, layout) + ")";
}

function displayChecks(parts: readonly DisplayPart[], layout = rootLayout): string[] {
  return parts.flatMap((part) => {
    if (typeof part === "string") return [];
    const type = typeQuery(part.expression, layout);
    const check = part.heapArray ? `_pointer_layout(${type})`
      : part.format && part.format !== "na" ? `_display_type(${type}, ${literal(part.format)})` : type;
    return [check, ...(part.length ? ["_int_type(" + typeQuery(part.length, layout) + ")"] : [])];
  });
}

function renderParts(parts: readonly DisplayPart[], valueExpr = "value"): string {
  const render = (expr: Expression) => valueExpr === "value" ? expression(expr) : lower(expr, valueExpr, "value");
  const rendered = parts.map((part) => {
    if (typeof part === "string") return literal(part);
    const value = render(part.expression);
    const view = part.view ? literal(part.view) : "view";
    const noAddress = part.format === "na" || Boolean(part.noAddress);
    if (part.heapArray) {
      return "_format(" + ["value", value, '"hv"', "None", view, "depth"].join(", ") + ")";
    }
    if (part.view || part.format === "na" || part.format === "nd" || part.noAddress || part.noDerived) {
      if (part.format && part.format !== "na" && part.format !== "nd") {
        const length = part.length ? "_integer(" + render(part.length) + ")" : "None";
        return "_format(" + ["value", value, literal(part.format), length, view, "depth"].join(", ") + ")";
      }
      return "_nested_summary(" + [value, view, "depth", noAddress ? "False" : "True"].join(", ") + ")";
    }
    const length = part.length ? "_integer(" + render(part.length) + ")" : "None";
    return "_format(" + ["value", value, literal(part.format ?? ""), length, view, "depth"].join(", ") + ")";
  });
  return rendered.length > 1 ? '"".join((' + rendered.join(", ") + "))" : rendered[0] ?? '""';
}

function candidateExpression(value: Expression | FormattedExpression): Expression {
  return "expression" in value ? value.expression : value;
}

function candidateChecks(candidate: Candidate<Expression | FormattedExpression>, kind?: "size" | "pointer"): string[] {
  const type = typeQuery(candidateExpression(candidate.value));
  return [kind === "size" ? "_int_type(" + type + ")" : kind === "pointer" ? "_index_type(" + type + ")" : type];
}

function viewCondition(filter: ViewFilter): string | undefined {
  const tuple = (values: readonly string[]) => "(" + values.map((item) => literal(item) + ",").join(" ") + ")";
  const tests: string[] = [];
  if (filter.includeViews) tests.push("view in " + tuple(filter.includeViews));
  if (filter.excludeViews) tests.push("view not in " + tuple(filter.excludeViews));
  return tests.length ? tests.join(" and ") : undefined;
}

function requiredChecks(item: Guard, valueChecks: readonly string[]): string[] {
  if (item.optional) return [];
  const checks = [...(item.condition ? [conditionCheck(item.condition)] : []), ...valueChecks];
  const visible = viewCondition(item);
  return visible ? checks.map((check) => "(" + check + " if " + visible + " else None)") : checks;
}

function valueChecks(expr: Expression, format?: Format, layout = rootLayout, heapArray = false): string[] {
  const type = typeQuery(expr, layout);
  if (heapArray) return [`_pointer_layout(${type})`];
  return [format ? `_item_format_type(${type}, ${literal(format)})` : type];
}

function formattedItemValue(
  raw: string, format: Format | undefined, length: Expression | undefined, view: string | undefined,
  noAddress: boolean | undefined, noDerived: boolean | undefined, heapArray: boolean | undefined,
  name: string, ruleId: string, valueExpr = "value",
): string {
  const scalarFormat = format !== undefined && ["d", "g", "e", "f", "en"].includes(format) &&
    !length && !view && !noAddress && !noDerived && !heapArray;
  if (scalarFormat) return `_format_child(value, ${raw}, ${literal(format)})`;
  if (format || length || view || noAddress || noDerived || heapArray) {
    const lengthCode = length
      ? "_integer(" + (valueExpr === "value" ? expression(length) : lower(length, valueExpr, "value")) + ")"
      : "None";
    const selected = view ? literal(view) : "None";
    const modifier = heapArray ? "hv" : noAddress && noDerived ? "nand" : noAddress ? "na" : noDerived ? "nd" : "";
    const specification = format ?? modifier;
    return "_formatted_item(" + [
      "value", raw, literal(specification), lengthCode, selected,
      "depth", name, literal(ruleId), "budget",
    ].join(", ") + ")";
  }
  return raw;
}

function smartPointerChecks(item: SmartPointer): string[] {
  const type = typeQuery(item.expression);
  const checks = ["_pointer_layout(" + type + ")"];
  if (item.format) checks.push("_display_type(" + type + ", " + literal(item.format) + ")");
  if (item.length) checks.push("_int_type(" + typeQuery(item.length) + ")");
  return checks;
}

function hasDefaultSmartPointerExpansion(rule: Rule): boolean {
  return rule.expansion === undefined && rule.smartPointers.some((item) => item.defaultExpansion);
}

function emitSmartPointer(out: Python, rule: Rule, index: number): void {
  if (!rule.smartPointers.length) return;
  out.line("@_view_aware(1)");
  out.block(`def _smart_pointer_${index}(value, view=_DEFAULT_VIEW)`, () => {
    for (const pointer of rule.smartPointers) {
      const emitCandidate = () => {
        const format = pointer.format ? literal(pointer.format) : "None";
        const length = pointer.length ? "_integer(" + expression(pointer.length) + ")" : "None";
        const selectedView = pointer.view ? literal(pointer.view) : "None";
        const tuple = "(" + [
          expression(pointer.expression), literal(pointer.usage),
          pointer.defaultExpansion ? "True" : "False",
          pointer.noAddress ? "True" : "False",
          pointer.noDerived ? "True" : "False",
          format, length, selectedView,
        ].join(", ") + ")";
        if (pointer.optional) {
          const condition = pointer.condition ? " if _truth(" + expression(pointer.condition) + ") else None" : "";
          out.line("candidate = _try_layout(lambda: " + tuple + condition + ")");
          out.block("if candidate is not None", () => out.line("return candidate"));
        } else if (pointer.condition) {
          out.block("if _truth(" + expression(pointer.condition) + ")", () => out.line("return " + tuple));
        } else {
          out.line("return " + tuple);
        }
      };
      const visible = viewCondition(pointer);
      if (visible) out.block("if " + visible, emitCandidate);
      else emitCandidate();
    }
    out.line("return None");
  });
  out.line();
}

function syntheticChecks(item: Synthetic): string[] {
  return [
    ...reachableDisplays(item.displays).flatMap((entry) => requiredChecks(entry, displayChecks(entry.parts))),
    ...(item.expansion?.flatMap((entry) => requiredChecks(entry, expansionChecks(entry))) ?? []),
  ];
}

function expansionChecks(item: Expansion): string[] {
  switch (item.kind) {
    case "custom":
      return [item.binding + "_layout(value, view)"];
    case "synthetic":
      return syntheticChecks(item);
    case "item":
      return [
        ...valueChecks(item.value, item.format, rootLayout, item.heapArray),
        ...(item.length ? ["_int_type(" + typeQuery(item.length) + ")"] : []),
      ];
    case "expanded":
      return [item.heapArray ? `_pointer_layout(${typeQuery(item.value)})` : typeQuery(item.value)];
    case "array":
    case "index":
      return [
        ...item.sizes.flatMap((entry) => requiredChecks(entry, candidateChecks(entry, "size"))),
        ...item.values.flatMap((entry) => item.kind === "array"
          ? requiredChecks(entry, candidateChecks(entry, "pointer"))
          : requiredChecks(entry, [
            ...valueChecks(entry.value.expression, entry.value.format, rootLayout, entry.value.heapArray),
            ...(entry.value.length ? ["_int_type(" + typeQuery(entry.value.length) + ")"] : []),
          ])),
      ];
    case "list":
    case "tree": {
      const layout = "_pointer_layout(" + typeQuery(item.head) + ")";
      return [
        ...(item.size ? ["_int_type(" + typeQuery(item.size) + ")"] : []),
        "_pointer_layout(" + typeQuery(item.next, layout) + ")",
        ...valueChecks(item.value.expression, item.value.format, layout, item.value.heapArray),
        ...(item.value.length ? ["_int_type(" + typeQuery(item.value.length, layout) + ")"] : []),
        ...(item.name ? displayChecks(item.name, layout) : []),
        ...(item.right ? ["_pointer_layout(" + typeQuery(item.right, layout) + ")"] : []),
        ...(item.nodeCondition ? [conditionCheck(item.nodeCondition, layout)] : []),
      ];
    }
  }
}

function expression(expr: Expression): string {
  return lower(expr, "value", "value");
}

function guardConditions(item: Guard, checks: () => readonly string[]): string[] {
  const conditions: string[] = [];
  const visible = viewCondition(item);
  if (visible) conditions.push(visible);
  if (item.optional) {
    const metadata = [...(item.condition ? [conditionCheck(item.condition)] : []), ...checks()];
    if (metadata.length) conditions.push("_has_layout(lambda: (" + metadata.join(", ") + ",))");
  }
  if (item.condition) conditions.push("_truth(" + expression(item.condition) + ")");
  return conditions;
}

function guarded(out: Python, item: Guard, checks: () => readonly string[], body: () => void): void {
  const conditions = guardConditions(item, checks);
  if (conditions.length) out.block("if " + conditions.join(" and "), body);
  else body();
}

function candidates(
  out: Python, name: string, list: readonly Candidate<Expression | FormattedExpression>[], kind: "size" | "pointer",
): void {
  out.block("def " + name + "()", () => {
    for (const entry of list) {
      guarded(out, entry, () => candidateChecks(entry, kind), () => {
        out.line("return " + expression(candidateExpression(entry.value)));
      });
    }
    if (list.every(canSkip)) out.line("return None");
  });
}

function indexCandidates(out: Python, name: string, list: readonly Candidate<FormattedExpression>[], ruleId: string): void {
  out.block("def " + name + "(i)", () => {
    for (const entry of list) {
      const parsed = entry.value;
      guarded(out, entry, () => [
        ...valueChecks(parsed.expression, parsed.format, rootLayout, parsed.heapArray),
        ...(parsed.length ? ["_int_type(" + typeQuery(parsed.length) + ")"] : []),
      ], () => {
        const raw = expression(parsed.expression);
        const child = formattedItemValue(
          raw, parsed.format, parsed.length, parsed.view, parsed.noAddress, parsed.noDerived,
          parsed.heapArray, '"[" + str(i) + "]"', ruleId,
        );
        out.line("return " + child);
      });
    }
    if (list.every(canSkip)) out.line("return None");
  });
}

function statementChecks(statement: CustomStatement): string[] {
  switch (statement.kind) {
    case "exec":
      return ["_assignment_type(_local_layout(_locals[" + statement.slot + "]), " + typeQuery(statement.value) + ")"];
    case "yield":
      return [
        ...valueChecks(statement.value, statement.format, rootLayout, statement.heapArray),
        ...(statement.length ? ["_int_type(" + typeQuery(statement.length) + ")"] : []),
        ...displayChecks(statement.name ?? []),
      ];
    case "loop":
      return customChecks(statement.statements);
    case "branch":
      return statement.choices.flatMap((choice) => requiredChecks(choice, customChecks(choice.statements)));
    case "break":
      return [];
  }
}

function customChecks(statements: readonly CustomStatement[]): string[] {
  return statements.flatMap((statement) => statement.kind === "branch"
    ? statementChecks(statement) : requiredChecks(statement, statementChecks(statement)));
}

function spendCustomStep(out: Python): void {
  out.line("_custom_step(budget)");
}

function emitStatements(out: Python, statements: readonly CustomStatement[], ruleId: string): void {
  if (!statements.length) out.line("pass");
  for (const statement of statements) {
    spendCustomStep(out);
    switch (statement.kind) {
      case "branch":
        for (const [index, branch] of statement.choices.entries()) {
          const condition = guardConditions(branch, () => customChecks(branch.statements));
          out.block((index ? "elif " : "if ") + (condition.join(" and ") || "True"), () => {
            emitStatements(out, branch.statements, ruleId);
          });
        }
        break;
      case "loop": {
        const condition = guardConditions(statement, () => statementChecks(statement));
        out.block("while " + (condition.join(" and ") || "True"), () => {
          // A loop with no emitted children still consumes the step budget.
          spendCustomStep(out);
          emitStatements(out, statement.statements, ruleId);
        });
        break;
      }
      case "exec":
        guarded(out, statement, () => statementChecks(statement), () => {
          const slot = "_locals[" + statement.slot + "]";
          out.line(slot + " = _assign_local(value, " + slot + ", " + expression(statement.value) + ")");
        });
        break;
      case "yield":
        guarded(out, statement, () => statementChecks(statement), () => {
          const label = statement.name ? renderParts(statement.name) : '"[" + str(emitted) + "]"';
          const child = formattedItemValue(
            expression(statement.value), statement.format, statement.length, statement.view,
            statement.noAddress, statement.noDerived, statement.heapArray, label, ruleId,
          );
          out.line("yield " + label + ", " + child);
          out.line("emitted += 1");
          out.block("if emitted >= count", () => out.line("return"));
        });
        break;
      case "break":
        guarded(out, statement, () => [], () => out.line("break"));
        break;
    }
  }
}

function emitCustomList(out: Python, list: CustomList, ruleId: string): void {
  out.line("@_view_aware(1)");
  out.block("def " + list.binding + "_layout(value, view)", () => {
    out.line("_locals = []");
    for (const variable of list.variables) {
      out.line("_locals.append(_local_type(" + typeQuery(variable) + "))");
    }
    if (list.size) out.line("_int_type(" + typeQuery(list.size) + ")");
    for (const check of customChecks(list.statements)) out.line(check);
  });

  out.line("@_view_aware(1)");
  out.block("def " + list.binding + "(value, view, depth, budget)", () => {
    out.line("_locals = []");
    for (const variable of list.variables) {
      out.line("_locals.append(_local_initial(" + expression(variable) + "))");
    }
    const limits = [list.size ? "_count(" + expression(list.size) + ")" : "_MAX_CHILDREN"];
    if (list.maxItems !== undefined) limits.push(String(Math.min(list.maxItems, 100_000)));
    out.line("count = " + (limits.length === 1 ? limits[0] : "min(" + limits.join(", ") + ")"));
    out.block("def items()", () => {
      // Keep the function a generator even when the script only contains Exec.
      out.line("yield from ()");
      out.line("emitted = 0");
      emitStatements(out, list.statements, ruleId);
    });
    out.line("nodes = _Nodes(_view_generator(items(), view))");
    out.line("return count, nodes, lambda i: nodes.get(i)[0]");
  });
  out.line();
}

interface SyntheticContext {
  readonly ruleIndex: number;
  readonly ruleId: string;
  readonly ids: ReadonlyMap<Synthetic, number>;
}

function expansion(out: Python, item: Expansion, index: number, ctx: SyntheticContext): void {
  guarded(out, item, () => expansionChecks(item), () => {
    switch (item.kind) {
      case "custom":
        out.line("yield " + item.binding + "(value, view, depth, budget)");
        break;
      case "synthetic": {
        const id = ctx.ids.get(item);
        if (id === undefined) throw new Error("Missing synthetic node identifier");
        const summary = item.displays.length ? `_synthetic_${ctx.ruleIndex}_${id}_summary` : "None";
        const children = item.expansion ? `_synthetic_${ctx.ruleIndex}_${id}_children` : "None";
        out.line(`yield (1, lambda i: (${literal(item.name)}, ` +
          `_make_synthetic(value, depth, view, ${literal(item.name)}, ${literal(ctx.ruleId)}, ${summary}, ${children}, budget)), ` +
          `lambda i: ${literal(item.name)})`);
        break;
      }
      case "item": {
        const raw = expression(item.value);
        const child = formattedItemValue(
          raw, item.format, item.length, item.view, item.noAddress, item.noDerived,
          item.heapArray, literal(item.name), ctx.ruleId,
        );
        out.line(`yield (1, lambda i: (${literal(item.name)}, ${child}), lambda i: ${literal(item.name)})`);
        break;
      }
      case "expanded":
        if (item.heapArray) {
          out.line(`yield from _heap_array_expand(${expression(item.value)})`);
        } else {
          out.line(`yield from _expanded(${expression(item.value)}, depth, budget, ${item.raw ? "True" : "False"}, ${item.view ? literal(item.view) : "view"})`);
        }
        break;
      case "array":
      case "index": {
        const size = `size_${index}`;
        const read = `value_${index}`;
        const indexed = item.kind === "index";
        candidates(out, size, item.sizes, "size");
        if (indexed) indexCandidates(out, read, item.values, ctx.ruleId);
        else candidates(out, read, item.values, "pointer");
        out.line(`size = ${size}()`);
        out.block("if size is not None", () => {
          out.line("count = _count(size)");
          out.block("if count", () => {
            if (indexed) {
              out.block(`def read_${index}(i)`, () => {
                out.line(`child = ${read}(i)`);
                out.block("if child is None", () => out.line('raise _RenderError("no matching ValueNode")'));
                out.line("return child");
              });
              out.line(`yield _indexed(count, read_${index})`);
            } else {
              out.line(`pointer = ${read}()`);
              out.block("if pointer is not None", () => {
                out.line("_index_type(_type(pointer))");
                out.line("yield _indexed(count, lambda i, p=pointer: _index(p, i))");
              });
            }
          });
        });
        break;
      }
      case "list":
      case "tree": {
        const next = `lambda node: ${lower(item.next, "node", "value")}`;
        const raw = lower(item.value.expression, "node", "value");
        const read = `lambda node, label: ${formattedItemValue(
          raw, item.value.format, item.value.length, item.value.view, item.value.noAddress, item.value.noDerived,
          item.value.heapArray, "label", ctx.ruleId, "node",
        )}`;
        const label = item.name ? `lambda node: ${renderParts(item.name, "node")}` : undefined;
        out.line(`count = ${item.size ? `_count(${expression(item.size)})` : "_MAX_CHILDREN"}`);
        out.block("if count", () => {
          out.line(`head = ${expression(item.head)}`);
          if (item.kind === "tree" && item.right) {
            const right = `lambda node: ${lower(item.right, "node", "value")}`;
            const keep = item.nodeCondition ? `lambda node: _truth(${lower(item.nodeCondition, "node", "value")})` : "None";
            const extra = label ? `, ${label}` : "";
            out.line(`nodes = _Nodes(_tree_nodes(head, ${next}, ${right}, ${read}, ${keep}, count, budget${extra}))`);
          } else {
            const extra = label ? `, ${label}` : "";
            out.line(`nodes = _Nodes(_list_nodes(head, ${next}, ${read}, count, budget${extra}))`);
          }
          out.line("yield (count, nodes, lambda i: nodes.get(i)[0])");
        });
        break;
      }
      default: {
        const impossible: never = item;
        throw new Error(`Unexpected expansion ${String(impossible)}`);
      }
    }
  });
}

function emitDisplays(out: Python, displays: readonly Display[]): void {
  for (const display of reachableDisplays(displays)) {
    guarded(out, display, () => displayChecks(display.parts), () => {
      out.line("return " + renderParts(display.parts));
    });
  }
}

function allExpansions(items: readonly Expansion[] | undefined): Expansion[] {
  const result: Expansion[] = [];
  function visit(list: readonly Expansion[] | undefined): void {
    for (const item of list ?? []) {
      result.push(item);
      if (item.kind === "synthetic" && item.expansion) visit(item.expansion);
    }
  }
  visit(items);
  return result;
}

function emitIntrinsics(out: Python, intrinsics: readonly Intrinsic[]): void {
  for (const intrinsic of intrinsics) {
    const hasParameters = intrinsic.definitions.some((definition) => definition.parameters.length > 0);
    const signature = hasParameters ? "(value, *_args)" : "(value)";
    for (const typeOnly of [false, true]) {
      const name = intrinsic.binding + (typeOnly ? "_type" : "");
      out.block("def " + name + signature, () => {
        if (!intrinsic.definitions.length) {
          out.line('raise _RenderError("unsupported intrinsic")');
          return;
        }
        const groups = new Map<number, Intrinsic["definitions"][number][]>();
        for (const definition of intrinsic.definitions) {
          const arity = definition.parameters.length;
          const group = groups.get(arity);
          if (group) group.push(definition);
          else groups.set(arity, [definition]);
        }
        const emitDefinitions = (definitions: readonly Intrinsic["definitions"][number][]): boolean => {
          for (const definition of definitions) {
            const wrapped: Expression = definition.returnType
              ? { kind: "cast", type: definition.returnType, object: definition.body }
              : definition.body;
            const body = typeOnly ? typeQuery(wrapped) : expression(wrapped);
            if (!definition.optional) {
              out.line("return " + body);
              return true;
            }
            out.line("candidate = _try_layout(lambda: " + typeQuery(wrapped) + ")");
            out.block("if candidate is not None", () => out.line("return " + (typeOnly ? "candidate" : body)));
          }
          return false;
        };
        if (!hasParameters || (groups.size === 1 && groups.has(0))) {
          if (emitDefinitions(intrinsic.definitions)) return;
        } else {
          for (const [arity, definitions] of groups) {
            out.block("if len(_args) == " + arity, () => emitDefinitions(definitions));
          }
        }
        out.line('raise _RenderError("no compatible intrinsic definition")');
      });
      out.line();
    }
  }
}

function emitRule(out: Python, rule: Rule, index: number, validate: boolean): void {
  const expansions = allExpansions(rule.expansion);
  const syntheticNodes = expansions.filter((item): item is Synthetic => item.kind === "synthetic");
  const ctx: SyntheticContext = {
    ruleIndex: index, ruleId: rule.id,
    ids: new Map(syntheticNodes.map((node, id) => [node, id] as const)),
  };
  for (const item of expansions) if (item.kind === "custom") emitCustomList(out, item, rule.id);
  emitIntrinsics(out, rule.intrinsics);
  emitSmartPointer(out, rule, index);
  for (const [id, node] of syntheticNodes.entries()) {
    if (node.displays.length) {
      out.line("@_view_aware(1)");
      out.block(`def _synthetic_${index}_${id}_summary(value, view=_DEFAULT_VIEW, depth=0)`, () => {
        emitDisplays(out, node.displays);
        if (node.displays.every(canSkip)) out.line("return None");
      });
      out.line();
    }
    if (node.expansion) {
      out.line("@_view_aware_generator(3)");
      out.block(`def _synthetic_${index}_${id}_children(value, depth, budget, view=_DEFAULT_VIEW)`, () => {
        if (!node.expansion?.length) out.line("yield from ()");
        else node.expansion.forEach((item, ordinal) => expansion(out, item, ordinal, ctx));
      });
      out.line();
    }
  }
  if (validate) {
    out.line("@_view_aware(1)");
    out.block("def _validate_" + index + "(value, view, text)", () => {
      const checks = reachableDisplays(rule.displays).flatMap((entry) => requiredChecks(entry, displayChecks(entry.parts)));
      const stringChecks = reachableDisplays(rule.stringViews).flatMap((entry) => requiredChecks(entry, displayChecks(entry.parts)));
      const childChecks = rule.expansion?.flatMap((item) => requiredChecks(item, expansionChecks(item))) ?? [];
      const smartChecks = rule.smartPointers.flatMap((item) => requiredChecks(item, smartPointerChecks(item)));
      if (stringChecks.length) out.block("if text", () => {
        for (const check of stringChecks) out.line(check);
      });
      if (checks.length && !rule.stringViews.every(canSkip)) {
        out.block("if not text", () => {
          for (const check of checks) out.line(check);
        });
      } else {
        for (const check of checks) out.line(check);
      }
      for (const check of [...childChecks, ...smartChecks]) out.line(check);
      if (!checks.length && !stringChecks.length && !childChecks.length && !smartChecks.length) out.line("pass");
    });
    out.line();
  }
  if (rule.displays.length || rule.stringViews.length || rule.smartPointers.length) {
    out.line("@_view_aware(1)");
    out.block("def _summary_" + index + "(value, view=_DEFAULT_VIEW, depth=0, text=False)", () => {
      if (rule.stringViews.length) out.block("if text", () => emitDisplays(out, rule.stringViews));
      if (rule.smartPointers.length && rule.stringViews.every(canSkip)) {
        out.block("if text", () => {
          out.line("_entry = _smart_pointer_" + index + "(value, view)");
          out.block("if _entry is not None", () => {
            out.line("_rendered = _smart_pointer_string_view(value, _entry, view, depth)");
            out.block("if _rendered is not None", () => out.line("return _rendered"));
          });
        });
      }
      emitDisplays(out, rule.displays);
      if (rule.displays.every(canSkip)) {
        if (rule.smartPointers.length) {
          out.line("_entry = _smart_pointer_" + index + "(value, view)");
          out.block("if _entry is not None", () => out.line("return _smart_pointer_display(value, _entry, view, depth)"));
        }
        out.line("return None");
      }
    });
    out.line();
  }
  if (rule.expansion !== undefined) {
    out.line("@_view_aware_generator(3)");
    out.block(`def _children_${index}(value, depth, budget, view=_DEFAULT_VIEW)`, () => {
      if (!rule.expansion?.length) out.line("yield from ()");
      else rule.expansion.forEach((item, ordinal) => expansion(out, item, ordinal, ctx));
    });
    out.line();
  } else if (hasDefaultSmartPointerExpansion(rule)) {
    out.line("@_view_aware_generator(3)");
    out.block(`def _children_${index}(value, depth, budget, view=_DEFAULT_VIEW)`, () => {
      out.line("_entry = _smart_pointer_" + index + "(value, view)");
      out.block("if _entry is not None and _entry[2]", () => {
        out.line("yield from _smart_pointer_expand(value, _entry, depth, budget, view)");
      });
      out.block("else", () => out.line("yield _raw_expand(value)"));
    });
    out.line();
  }
}

export function fitsPython(rule: Rule, validate: boolean): boolean {
  const out = new Python();
  emitRule(out, rule, 0, validate);
  let depth = 0;
  // Count the delimiters the Python parser sees, including helper calls and
  // composed type queries. Generated string literals can contain delimiters.
  for (const [token] of out.toString().matchAll(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[()[\]{}]/gu)) {
    if (token === "(" || token === "[" || token === "{") {
      if (++depth > 200) return false;
    } else if (token === ")" || token === "]" || token === "}") {
      depth--;
    }
  }
  return true;
}

function hash(text: string): string {
  let result = 0xcbf29ce484222325n;
  for (const character of text) {
    result = BigInt.asUintN(64, (result ^ BigInt(character.codePointAt(0) ?? 0)) * 0x100000001b3n);
  }
  return result.toString(16).padStart(16, "0");
}

function hasCallExpression(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(hasCallExpression);
  const record = value as Record<string, unknown>;
  if (record.kind === "call") return true;
  return Object.values(record).some(hasCallExpression);
}

export function emit(
  target: Target, rules: readonly Rule[], sources: readonly string[],
  options: Required<GenerationOptions>, validations: ReadonlySet<string>,
  intrinsics: readonly Intrinsic[] = [],
): string {
  const header = new Python();
  header.line("# Generated by natvisor. Python 3.9+.");
  header.line();
  function generate(out: Python): void {
    const gdb = target === "gdb";
    out.source(gdb ? gdbImports : lldbImports);
    out.line(`_REGISTRATION = "natvisor_${hash(JSON.stringify(sources))}"`);
    out.line(`_MAX_CHILDREN = ${options.maxChildren}`);
    out.line(`_MAX_STEPS = ${options.maxTraversalSteps}`);
    out.line(`_MAX_STRING_BYTES = ${options.maxStringBytes}`);
    out.line(`_MAX_DEPTH = ${options.maxDepth}`);
    out.line();
    out.line("_DEFAULT_VIEW = " + literal(options.view));
    out.line("_STRING_VIEW = " + (options.stringView ? "True" : "False"));
    out.line();
    out.source(scalars);
    if (rules.some(hasCallExpression) || intrinsics.some(hasCallExpression)) out.source(declarativeCalls);
    out.source(gdb ? gdbValues : lldbValues);
    out.source(collections);
    emitIntrinsics(out, intrinsics);
    rules.forEach((rule, index) => {
      const validate = validations.has(rule.id);
      emitRule(out, rule, index, validate);
      const summary = rule.displays.length || (options.stringView && rule.stringViews.length) || rule.smartPointers.length
        ? "_summary_" + index : "None";
      const children = rule.expansion !== undefined || hasDefaultSmartPointerExpansion(rule) ? "_children_" + index : "None";
      const validation = validate ? "_validate_" + index : "None";
      const visible = viewCondition(rule);
      const filter = visible ? "lambda view: " + visible : "None";
      const hasSyntheticSummary = allExpansions(rule.expansion).some((item) => item.kind === "synthetic" && item.displays.length > 0);
      const smartPointer = rule.smartPointers.length ? "_smart_pointer_" + index : "None";
      out.line("_rule_" + index + " = (" + [
        literal(rule.id), summary, children, validation, filter, hasSyntheticSummary ? "True" : "False", smartPointer,
      ].join(", ") + ")");
      out.line();
    });
    const entries = rules.flatMap((rule, index) => [
      ...(rule.pattern ? [{ rule, index, pattern: rule.pattern, inheritable: rule.inheritable }] : []),
      ...rule.alternatives.flatMap((pattern, alternative) => pattern
        ? [{ rule, index, pattern, inheritable: rule.alternativeInheritable[alternative] ?? true }]
        : []),
    ]);
    entries.sort(compareRulePrecedence);
    out.line("_RULES = (");
    for (const { pattern, index, inheritable } of entries) {
      const regex = literal("^" + typeRegex(pattern, options.maxDepth) + "$");
      out.line("    (re.compile(" + regex + "), _rule_" + index + ", " + (inheritable ? "True" : "False") + "),");
    }
    out.line(")");
    out.line();
    out.source(String.raw`
def _visible_rule(rule, view):
    return rule[4] is None or rule[4](view)


def _select(value, view=_DEFAULT_VIEW, text=False):
    excluded = set()
    for name, direct in _type_names(value):
        for pattern, rule, inheritable in _RULES:
            if (not direct and not inheritable) or rule[0] in excluded or not _visible_rule(rule, view) or not pattern.fullmatch(name):
                continue
            if rule[3] is None or _has_layout(lambda: rule[3](value, view, text)):
                return rule
            excluded.add(rule[0])
    return None


def _message(rule, error):
    return "[natvisor " + rule + ": " + str(error) + "]"
`);
    out.source(gdb ? gdbRegistration : lldbRegistration);
  }
  // A debugger can source several bundles into the same Python namespace.
  // Keep each registration's functions and limits in its own scope.
  const body = new Python();
  generate(body);
  header.block("def _natvisor_install()", () => {
    for (const line of body.toString().trimEnd().split("\n")) header.line(line);
    if (target === "lldb") header.line("return _register");
  });
  header.line();
  if (target === "gdb") {
    header.line("_natvisor_install()");
  } else {
    header.line("__lldb_init_module = _natvisor_install()");
  }
  header.line("del _natvisor_install");
  return header.toString();
}
