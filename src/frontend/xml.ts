import { SaxesParser } from "saxes";
import type {
  Candidate, Diagnostic, Display, DisplayPart, DocumentData, Expansion, Expression, Format, FormattedExpression, Guard, Intrinsic, NatvisSource, Rule, SmartPointer, ViewFilter,
} from "../model.js";
import { localReinterpretation, parseDisplay, parseExpression, viewName, type ResolveIntrinsic } from "./expressions.js";
import { parseCustomList } from "./custom-list.js";
import { InputError, parseTypePattern } from "./types.js";

const namespace = "http://schemas.microsoft.com/vstudio/debugger/natvis/2010";

export interface Element {
  readonly tag: string;
  readonly uri: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly line: number;
  readonly children: Element[];
  text: string;
}

function readXml(source: NatvisSource, errors: Diagnostic[]): Element | undefined {
  const xml = source.text.replace(/\r\n?/gu, "\n");
  const parser = new SaxesParser({ xmlns: true });
  const stack: Element[] = [];
  let root: Element | undefined;
  let tagLine = 1;
  let previousTag = 0;
  const report = (code: string, message: string, line = parser.line) => {
    errors.push({ code, severity: "error", message, source: source.name, line: Math.max(line, 1) });
  };
  parser.on("opentagstart", () => {
    const start = xml.lastIndexOf("<", parser.position - 1);
    if (start >= previousTag) {
      for (let pos = previousTag; pos < start; pos++) if (xml[pos] === "\n") tagLine++;
      previousTag = start;
    }
  });
  parser.on("opentag", (tag) => {
    if (stack.length >= 128) throw new InputError("NV_XML_LIMIT", "XML exceeds 128 levels of nesting");
    const attributes = new Map<string, string>();
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri === "http://www.w3.org/2000/xmlns/") continue;
      attributes.set(attr.uri ? attr.name : attr.local, attr.value);
    }
    const node = { tag: tag.local, uri: tag.uri, attributes, line: tagLine, children: [], text: "" };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else root = node;
    stack.push(node);
  });
  const append = (text: string) => {
    const node = stack.at(-1);
    if (node) node.text += text;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => { stack.pop(); });
  parser.on("doctype", () => { throw new InputError("NV_DOCTYPE", "DOCTYPE declarations are forbidden"); });
  parser.on("error", (error) => { throw new InputError("NV_XML", error.message); });
  try {
    parser.write(xml).close();
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    report(error.code, error.message);
    return undefined;
  }
  if (!root || root.tag !== "AutoVisualizer" || root.uri !== namespace) {
    report("NV_ROOT", `Expected AutoVisualizer in namespace ${namespace}`, root?.line);
    return undefined;
  }
  for (const name of root.attributes.keys()) report("NV_ATTRIBUTE", `Unsupported AutoVisualizer attribute ${name}`, root.line);
  if (root.text.trim()) report("NV_STRUCTURE", "Unexpected text in AutoVisualizer", root.line);
  return root;
}

const viewAttributes = ["IncludeView", "ExcludeView"];
const priorities = ["Low", "MediumLow", "Medium", "MediumHigh", "High"];
const itemFormats: ReadonlySet<Format> = new Set([
  "d", "g", "e", "f", "en", "s", "s8", "su", "s32", "sb", "s8b", "sub", "s32b",
  "na", "nd", "array",
]);
const smartPointerFormats: ReadonlySet<Format> = new Set([
  "s", "s8", "su", "s32", "sb", "s8b", "sub", "s32b",
]);

function validateLocalAddresses(expr: Expression): void {
  if (localReinterpretation(expr)) return;
  switch (expr.kind) {
    case "unary":
      if (expr.operator === "&" && expr.object.kind === "local") {
        throw new InputError("NV_LOCAL_ADDRESS", "A visualizer variable has no address in the debuggee");
      }
      validateLocalAddresses(expr.object);
      break;
    case "member":
      validateLocalAddresses(expr.object);
      break;
    case "index":
      validateLocalAddresses(expr.object);
      validateLocalAddresses(expr.index);
      break;
    case "binary":
      validateLocalAddresses(expr.left);
      validateLocalAddresses(expr.right);
      break;
    case "conditional":
      validateLocalAddresses(expr.condition);
      validateLocalAddresses(expr.yes);
      validateLocalAddresses(expr.no);
      break;
    case "cast":
      validateLocalAddresses(expr.object);
      break;
    case "call":
      if (expr.receiver) validateLocalAddresses(expr.receiver);
      for (const argument of expr.arguments) validateLocalAddresses(argument);
      break;
    default:
      break;
  }
}

function parseRule(source: string, sourceIndex: number, id: string, node: Element): Rule {
  const diagnostics: Diagnostic[] = [];
  const constructs = new Set<string>();
  const unsupported = new Set<string>();
  const recoverable = new Set<string>();
  const intrinsicNames = new Map<string, string>();
  const resolveIntrinsic: ResolveIntrinsic = (name) => intrinsicNames.get(name);
  function issue(at: Element, code: string, message: string, feature = at.tag): void {
    diagnostics.push({ code, severity: "error", message, source, line: at.line, ruleId: id });
    unsupported.add(feature);
  }
  function attempt<T>(at: Element, parse: () => T): T | undefined {
    try { return parse(); }
    catch (error) {
      if (!(error instanceof InputError)) throw error;
      issue(at, error.code, error.message);
      return undefined;
    }
  }
  function check(at: Element, attrs: readonly string[], text: boolean): void {
    constructs.add(at.tag);
    for (const name of at.attributes.keys()) {
      const feature = `${at.tag}@${name}`;
      constructs.add(feature);
      if (!attrs.includes(name)) issue(at, "NV_ATTRIBUTE", `Unsupported ${at.tag} attribute ${name}`, feature);
    }
    if (!text && at.text.trim()) issue(at, "NV_STRUCTURE", `Unexpected text in ${at.tag}`);
    if (text && at.children.length) issue(at, "NV_STRUCTURE", `${at.tag} requires text content`);
  }
  function children(at: Element, permitted: readonly string[]): Element[] {
    return at.children.filter((child) => {
      if (child.uri === namespace && permitted.includes(child.tag)) return true;
      constructs.add(child.tag);
      issue(child, "NV_ELEMENT", `Unsupported ${child.tag} in ${at.tag}`);
      return false;
    });
  }
  function one(at: Element, nodes: Element[], tag: string, required = true): Element | undefined {
    const matches = nodes.filter((child) => child.tag === tag);
    if (matches.length > 1) issue(matches[1] ?? at, "NV_STRUCTURE", `Expected at most one ${tag} in ${at.tag}`);
    if (!matches.length && required) issue(at, "NV_STRUCTURE", `Missing ${tag} in ${at.tag}`);
    return matches[0];
  }
  function expression(
    text: string, allowIndex = false, resolver: ResolveIntrinsic | null = resolveIntrinsic, locals?: ReadonlyMap<string, number>,
  ): Expression {
    const result = parseExpression(text, allowIndex, resolver ?? undefined, locals);
    if (result.view) throw new InputError("NV_VIEW", "A named view requires DisplayString or ExpandedItem");
    if (result.format) throw new InputError("NV_FORMAT", `Format ${result.format} is unsupported in this expression`);
    validateLocalAddresses(result.expression);
    return result.expression;
  }
  function itemExpression(
    text: string, locals?: ReadonlyMap<string, number>, allowIndex = false, nodeScope = false,
  ): FormattedExpression {
    const result = parseExpression(text, allowIndex, nodeScope ? undefined : resolveIntrinsic, locals);
    if (result.format && !itemFormats.has(result.format)) {
      throw new InputError("NV_FORMAT", `Format ${result.format} is unsupported for Item values`);
    }
    if (result.format === "array" && !result.length) {
      throw new InputError("NV_FORMAT", "Item array format requires a length");
    }
    validateLocalAddresses(result.expression);
    if (result.length) validateLocalAddresses(result.length);
    return result;
  }
  function boolean(at: Element, name: string): boolean {
    const value = at.attributes.get(name);
    if (value === undefined || value === "false" || value === "0") return false;
    if (value === "true" || value === "1") return true;
    issue(at, "NV_ATTRIBUTE_VALUE", name + " requires true, false, 1 or 0", at.tag + "@" + name);
    return false;
  }
  function views(at: Element): ViewFilter {
    function list(name: string): readonly string[] | undefined {
      const value = at.attributes.get(name);
      if (value === undefined) return undefined;
      const entries = value.split(";").map((entry) => entry.trim());
      if (entries.some((entry) => !viewName.test(entry))) {
        issue(at, "NV_VIEW", name + " requires a semicolon-separated list of view names", at.tag + "@" + name);
        return undefined;
      }
      return [...new Set(entries)];
    }
    const includeViews = list("IncludeView");
    const excludeViews = list("ExcludeView");
    return { ...(includeViews ? { includeViews } : {}), ...(excludeViews ? { excludeViews } : {}) };
  }
  function guard(at: Element, allowIndex = false, nodeScope = false): Guard {
    const text = at.attributes.get("Condition");
    const condition = text === undefined ? undefined :
      attempt(at, () => expression(text, allowIndex, nodeScope ? null : resolveIntrinsic));
    return { ...views(at), ...(condition ? { condition } : {}), ...(boolean(at, "Optional") ? { optional: true } : {}) };
  }
  function value(at: Element | undefined, nodeScope = false): Expression | undefined {
    if (!at) return undefined;
    check(at, [], true);
    return attempt(at, () => expression(at.text.trim(), false, nodeScope ? null : resolveIntrinsic));
  }
  function candidates(at: Element, nodes: Element[], tag: string, allowIndex: boolean): Candidate<Expression>[] {
    const matches = nodes.filter((child) => child.tag === tag);
    if (!matches.length) issue(at, "NV_STRUCTURE", `Missing ${tag} in ${at.tag}`);
    const result: Candidate<Expression>[] = [];
    let unconditional = false;
    for (const match of matches) {
      check(match, ["Condition", "Optional", ...viewAttributes], true);
      if (unconditional) issue(match, "NV_STRUCTURE", `Unreachable ${tag} after an unconditional alternative`);
      const condition = guard(match, allowIndex);
      unconditional ||= !condition.condition && !condition.optional && !condition.includeViews && !condition.excludeViews;
      const parsed = attempt(match, () => expression(match.text, allowIndex));
      if (parsed) result.push({ value: parsed, ...condition });
    }
    return result;
  }
  function formattedCandidates(
    at: Element, nodes: Element[], tag: string, allowIndex: boolean, nodeScope = false,
  ): Candidate<FormattedExpression>[] {
    const matches = nodes.filter((child) => child.tag === tag);
    if (!matches.length) issue(at, "NV_STRUCTURE", `Missing ${tag} in ${at.tag}`);
    const result: Candidate<FormattedExpression>[] = [];
    let unconditional = false;
    for (const match of matches) {
      check(match, ["Condition", "Optional", ...viewAttributes], true);
      if (unconditional) issue(match, "NV_STRUCTURE", `Unreachable ${tag} after an unconditional alternative`);
      const condition = guard(match, allowIndex, nodeScope);
      unconditional ||= !condition.condition && !condition.optional && !condition.includeViews && !condition.excludeViews;
      const parsed = attempt(match, () => itemExpression(match.text, undefined, allowIndex, nodeScope));
      if (parsed) result.push({ value: parsed, ...condition });
    }
    return result;
  }
  function displaysOf(nodes: readonly Element[]): Display[] {
    const result: Display[] = [];
    for (const display of nodes) {
      if (display.tag !== "DisplayString") continue;
      check(display, ["Condition", "Optional", ...viewAttributes], true);
      const parsed = attempt(display, () => {
        let recovered: { code: string; message: string } | undefined;
        const parts = parseDisplay(display.text, resolveIntrinsic, undefined, (code, message) => {
          recovered ??= { code, message };
        });
        if (recovered) {
          diagnostics.push({
            code: recovered.code, severity: "warning", message: recovered.message,
            source, line: display.line, ruleId: id,
          });
          recoverable.add(display.tag);
        }
        return parts;
      });
      if (parsed) result.push({ parts: parsed, ...guard(display) });
    }
    return result;
  }
  let customOrdinal = 0;
  function expandChildren(expand: Element): Expansion[] {
    check(expand, ["HideRawView"], false);
    boolean(expand, "HideRawView");
    const result: Expansion[] = [];
    for (const child of children(expand, [
      "Item", "ExpandedItem", "ArrayItems", "IndexListItems", "LinkedListItems", "TreeItems", "CustomListItems", "Synthetic",
    ])) {
      const parsed = expansion(child);
      if (parsed) result.push(parsed);
    }
    return result;
  }
  function expansion(at: Element): Expansion | undefined {
    if (at.tag === "Synthetic") {
      check(at, ["Name", "Condition", "Optional", ...viewAttributes], false);
      const name = at.attributes.get("Name");
      if (!name?.trim() || name.includes("{") || name.includes("}")) {
        issue(at, "NV_ITEM_NAME", "Synthetic requires a non-empty static Name");
      }
      const condition = guard(at);
      const nodes = children(at, ["DisplayString", "Expand"]);
      const displays = displaysOf(nodes);
      const nested = one(at, nodes, "Expand", false);
      const nestedExpansion = nested ? expandChildren(nested) : undefined;
      return name?.trim() ? {
        kind: "synthetic", name, displays,
        ...(nestedExpansion ? { expansion: nestedExpansion } : {}), ...condition,
      } : undefined;
    }
    if (at.tag === "Item") {
      check(at, ["Name", "Condition", "Optional", ...viewAttributes], true);
      const name = at.attributes.get("Name");
      if (!name?.trim() || name.includes("{") || name.includes("}")) {
        issue(at, "NV_ITEM_NAME", "Item requires a non-empty static Name");
      }
      const parsed = attempt(at, () => itemExpression(at.text));
      return name && parsed ? {
        kind: "item", name, value: parsed.expression,
        ...(parsed.format ? { format: parsed.format } : {}),
        ...(parsed.length ? { length: parsed.length } : {}),
        ...(parsed.view ? { view: parsed.view } : {}),
        ...(parsed.noAddress ? { noAddress: true } : {}), ...(parsed.noDerived ? { noDerived: true } : {}),
        ...guard(at),
      } : undefined;
    }
    if (at.tag === "ExpandedItem") {
      check(at, ["Condition", "Optional", ...viewAttributes], true);
      const parsed = attempt(at, () => {
        const result = parseExpression(at.text, false, resolveIntrinsic);
        if (result.format && result.format !== "nd") throw new InputError("NV_FORMAT", "ExpandedItem supports only nd or a named view");
        return result;
      });
      return parsed ? {
        kind: "expanded", value: parsed.expression, raw: parsed.format === "nd",
        ...(parsed.view ? { view: parsed.view } : {}), ...guard(at),
      } : undefined;
    }
    if (at.tag === "CustomListItems") {
      // MaxItemsPerView is consumed by the custom-list parser.
      return parseCustomList(at, "_custom_" + id.replace(":", "_") + "_" + customOrdinal++, {
        check, children, issue, attempt,
        expression: (text, locals) => expression(text, false, resolveIntrinsic, locals),
        item: (text, locals) => itemExpression(text, locals),
        display: (text, locals) => {
          const parts = parseDisplay(text, resolveIntrinsic, locals);
          for (const part of parts) if (typeof part !== "string") validateLocalAddresses(part.expression);
          return parts;
        },
        guard: (element, locals) => {
          const raw = element.attributes.get("Condition");
          const parsed = raw === undefined ? undefined : attempt(element, () => expression(raw, false, resolveIntrinsic, locals));
          return { ...views(element), ...(parsed ? { condition: parsed } : {}),
            ...(boolean(element, "Optional") ? { optional: true } : {}) };
        },
      });
    }
    check(at, ["Condition", "Optional", ...viewAttributes], false);
    const condition = guard(at);
    if (at.tag === "ArrayItems" || at.tag === "IndexListItems") {
      const array = at.tag === "ArrayItems";
      const tag = array ? "ValuePointer" : "ValueNode";
      const nodes = children(at, ["Size", tag]);
      return {
        kind: array ? "array" : "index",
        sizes: candidates(at, nodes, "Size", false),
        values: array
          ? candidates(at, nodes, tag, false).map((entry) => ({ ...entry, value: { expression: entry.value } }))
          : formattedCandidates(at, nodes, tag, true),
        ...condition,
      };
    }
    const tree = at.tag === "TreeItems";
    const nextTag = tree ? "LeftPointer" : "NextPointer";
    const nodes = children(at, ["Size", "HeadPointer", nextTag, "ValueNode", ...(tree ? ["RightPointer"] : [])]);
    const size = value(one(at, nodes, "Size", false));
    const head = value(one(at, nodes, "HeadPointer"));
    const next = value(one(at, nodes, nextTag), true);
    const right = tree ? value(one(at, nodes, "RightPointer"), true) : undefined;
    const node = one(at, nodes, "ValueNode");
    let nodeValue: FormattedExpression | undefined;
    let nodeCondition: Expression | undefined;
    let nodeName: readonly DisplayPart[] | undefined;
    if (node) {
      check(node, tree ? ["Condition", "Name"] : ["Name"], true);
      const text = node.text.trim() === "this" ? "*this" : node.text.trim() || "*this";
      nodeValue = attempt(node, () => itemExpression(text, undefined, false, true));
      if (tree) nodeCondition = guard(node, false, true).condition;
      const rawName = node.attributes.get("Name");
      if (rawName !== undefined) {
        if (!rawName.trim()) issue(node, "NV_ITEM_NAME", "ValueNode Name must not be empty");
        else {
          nodeName = attempt(node, () => {
            const parts = parseDisplay(rawName, undefined);
            for (const part of parts) {
              if (typeof part === "string") continue;
              validateLocalAddresses(part.expression);
              if (part.length) validateLocalAddresses(part.length);
            }
            return parts;
          });
        }
      }
    }
    if (!head || !next || !nodeValue || (tree && !right)) return undefined;
    return {
      kind: tree ? "tree" : "list", head, next, value: nodeValue,
      ...(size ? { size } : {}), ...(right ? { right } : {}), ...(nodeCondition ? { nodeCondition } : {}),
      ...(nodeName ? { name: nodeName } : {}), ...condition,
    };
  }

  function parseIntrinsics(elements: readonly Element[]): Intrinsic[] {
    const declarations = new Map<string, Element[]>();
    for (const element of elements) {
      check(element, ["Name", "Expression", "Optional"], false);
      children(element, []);
      const name = element.attributes.get("Name");
      if (!name || !/^[A-Za-z_]\w*$/u.test(name)) {
        issue(element, "NV_INTRINSIC", "Intrinsic requires an identifier as its Name");
        continue;
      }
      let binding = intrinsicNames.get(name);
      if (!binding) {
        binding = "_intrinsic_" + id.replace(":", "_") + "_" + intrinsicNames.size;
        intrinsicNames.set(name, binding);
        declarations.set(binding, []);
      }
      declarations.get(binding)?.push(element);
    }

    const result: Intrinsic[] = [];
    const dependencies = new Map<string, string[]>();
    for (const [binding, definitions] of declarations) {
      const calls: string[] = [];
      const compiled: Intrinsic["definitions"][number][] = [];
      for (const element of definitions) {
        const body = attempt(element, () => expression(element.attributes.get("Expression") ?? "", false, (name) => {
          const callee = resolveIntrinsic(name);
          if (callee) calls.push(callee);
          return callee;
        }));
        const optional = boolean(element, "Optional");
        if (body) compiled.unshift({ body, optional });
      }
      result.push({ binding, definitions: compiled });
      dependencies.set(binding, calls);
    }

    // Resolve the call graph before generation and bound expanded call counts.
    const active = new Set<string>();
    const checked = new Map<string, { cost: number; depth: number }>();
    function measure(binding: string): { cost: number; depth: number } {
      const previous = checked.get(binding);
      if (previous) return previous;
      if (active.has(binding)) throw new InputError("NV_INTRINSIC_RECURSION", "Recursive intrinsic calls are unsupported");
      if (active.size >= 24) throw new InputError("NV_INTRINSIC_LIMIT", "Intrinsic chain exceeds 24 calls");
      active.add(binding);
      let cost = 1;
      let depth = 1;
      try {
        for (const callee of dependencies.get(binding) ?? []) {
          const metrics = measure(callee);
          cost += metrics.cost;
          depth = Math.max(depth, metrics.depth + 1);
          if (cost > 256 || depth > 24) {
            throw new InputError("NV_INTRINSIC_LIMIT", "Intrinsic expansion exceeds the call budget");
          }
        }
      } finally {
        active.delete(binding);
      }
      const metrics = { cost, depth };
      checked.set(binding, metrics);
      return metrics;
    }
    for (const [binding, elements] of declarations) {
      const declaration = elements[0];
      if (declaration) attempt(declaration, () => measure(binding));
    }
    return result;
  }

  check(node, ["Name", "Inheritable", "Priority", "Optional", ...viewAttributes], false);
  const type = node.attributes.get("Name") ?? "";
  const pattern = attempt(node, () => parseTypePattern(type)) ?? null;
  const inheritable = node.attributes.get("Inheritable");
  if (inheritable !== undefined && boolean(node, "Inheritable")) {
    issue(node, "NV_INHERITANCE", "Explicit inherited matching is unsupported", "Type@Inheritable");
  }
  const optional = boolean(node, "Optional");
  const priority = priorities.indexOf(node.attributes.get("Priority") ?? "Medium");
  if (priority === -1) issue(node, "NV_PRIORITY", "Priority must be Low, MediumLow, Medium, MediumHigh, or High", "Type@Priority");
  const elements = children(node, ["AlternativeType", "Intrinsic", "SmartPointer", "DisplayString", "StringView", "Expand"]);
  const alternatives = elements.filter((element) => element.tag === "AlternativeType").map((element) => {
    check(element, ["Name", "Inheritable"], false);
    children(element, []);
    if (boolean(element, "Inheritable")) {
      issue(element, "NV_INHERITANCE", "Inherited alias matching is unsupported", "AlternativeType@Inheritable");
    }
    return attempt(element, () => parseTypePattern(element.attributes.get("Name") ?? "")) ?? null;
  });
  const intrinsics = parseIntrinsics(elements.filter((element) => element.tag === "Intrinsic"));
  const smartPointers = elements.filter((element) => element.tag === "SmartPointer").map((element): SmartPointer | undefined => {
    check(element, ["Usage", "DefaultExpansion", "Condition", "Optional", ...viewAttributes], true);
    return attempt(element, () => {
      const usage = element.attributes.get("Usage") ?? "Minimal";
      if (usage !== "Minimal" && usage !== "Indexable") {
        throw new InputError("NV_ATTRIBUTE_VALUE", "SmartPointer Usage must be Minimal or Indexable");
      }
      const defaultExpansion = element.attributes.has("DefaultExpansion") ? boolean(element, "DefaultExpansion") : true;
      const parsed = parseExpression(element.text, false, resolveIntrinsic);
      const format = parsed.format && parsed.format !== "na" && parsed.format !== "nd" ? parsed.format : undefined;
      if (format && !smartPointerFormats.has(format)) {
        throw new InputError("NV_FORMAT", `Format ${parsed.format} is unsupported in this expression`);
      }
      validateLocalAddresses(parsed.expression);
      if (parsed.length) validateLocalAddresses(parsed.length);
      return {
        usage, defaultExpansion, expression: parsed.expression,
        ...(format ? { format } : {}), ...(parsed.length ? { length: parsed.length } : {}),
        ...(parsed.view ? { view: parsed.view } : {}),
        noAddress: parsed.format === "na" || Boolean(parsed.noAddress),
        noDerived: parsed.format === "nd" || Boolean(parsed.noDerived),
        ...guard(element),
      } satisfies SmartPointer;
    });
  }).filter((pointer): pointer is SmartPointer => pointer !== undefined);
  const displays = displaysOf(elements);
  const stringViews: Display[] = [];
  const stringFormats: ReadonlyMap<Format, Format> = new Map([
    ["array", "s8b"], ["s", "sb"], ["sb", "sb"], ["s8", "s8b"], ["s8b", "s8b"],
    ["su", "sub"], ["sub", "sub"], ["s32", "s32b"], ["s32b", "s32b"],
  ]);
  for (const view of elements.filter((child) => child.tag === "StringView")) {
    check(view, ["Condition", "Optional", ...viewAttributes], true);
    const parsed = attempt(view, () => {
      const part = parseExpression(view.text, false, resolveIntrinsic);
      const format = part.format === undefined || part.format === "na" || part.format === "nd"
        ? "s8b" : stringFormats.get(part.format);
      if (!format || part.view) throw new InputError("NV_FORMAT", "StringView requires a supported character string format");
      return { ...part, format };
    });
    if (parsed) stringViews.push({ parts: [parsed], ...guard(view) });
  }
  const expand = one(node, elements, "Expand", false);
  const expansions: Expansion[] = expand ? expandChildren(expand) : [];
  if (displays.length === 0 && !stringViews.length && !smartPointers.length && !expand && diagnostics.length === 0) {
    issue(node, "NV_STRUCTURE", "Type requires DisplayString, StringView, SmartPointer, or Expand");
  }
  return {
    source, sourceIndex, line: node.line, id, type, priority, optional, pattern, alternatives, intrinsics, smartPointers, diagnostics, displays, stringViews,
    ...views(node),
    ...(expand ? { expansion: expansions } : {}), constructs: [...constructs], unsupported: [...unsupported],
    recoverable: [...recoverable],
  };
}

export function parseSources(sources: readonly NatvisSource[]): { readonly data: DocumentData; readonly diagnostics: readonly Diagnostic[] } {
  const errors: Diagnostic[] = [];
  const rules: Rule[] = [];
  for (const [index, source] of sources.entries()) {
    const root = readXml(source, errors);
    if (!root) continue;
    let ordinal = 0;
    for (const child of root.children) {
      if (child.uri === namespace && child.tag === "Type") {
        rules.push(parseRule(source.name, index, `s${index + 1}:t${++ordinal}`, child));
      } else {
        errors.push({
          code: "NV_ELEMENT", severity: "error", message: `Unsupported top-level element ${child.tag}`,
          source: source.name, line: child.line,
        });
      }
    }
  }
  return {
    data: { sources: sources.map((source) => source.name), rules, fatal: errors.length !== 0 },
    diagnostics: [...errors, ...rules.flatMap((rule) => rule.diagnostics)],
  };
}
