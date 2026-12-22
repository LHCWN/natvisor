import type { CustomList, CustomStatement, DisplayPart, Expression, FormattedExpression, Guard } from "../model.js";
import type { Element } from "./xml.js";

type Locals = ReadonlyMap<string, number>;
interface Frontend {
  check(at: Element, attrs: readonly string[], text: boolean): void;
  children(at: Element, permitted: readonly string[]): Element[];
  issue(at: Element, code: string, message: string, feature?: string): void;
  attempt<T>(at: Element, parse: () => T): T | undefined;
  expression(text: string, locals: Locals): Expression;
  item(text: string, locals: Locals): FormattedExpression;
  display(text: string, locals: Locals): DisplayPart[];
  guard(at: Element, locals: Locals): Guard;
}

const attributes = ["Condition", "Optional", "IncludeView", "ExcludeView"];
const commands = ["Exec", "Item", "Loop", "Break", "If", "Elseif", "Else"];
const identifier = /^[A-Za-z_]\w*$/u;
const assignment = /^([A-Za-z_]\w*)\s*(<<=|>>=|[+\-*/%&|^]=|=(?!=))\s*([\s\S]+)$/u;
const increment = /^(?:([A-Za-z_]\w*)\s*(\+\+|--)|(\+\+|--)\s*([A-Za-z_]\w*))$/u;

export function parseCustomList(root: Element, binding: string, frontend: Frontend): CustomList {
  const locals = new Map<string, number>();
  const variables: Expression[] = [];
  let size: Expression | undefined;
  let maxItems: number | undefined;
  const parse = (node: Element, text = node.text) => frontend.attempt(node, () => frontend.expression(text, locals));
  const invalid = (node: Element, message: string) => frontend.issue(node, "NV_CUSTOM_LIST", message);
  frontend.check(root, [...attributes, "MaxItemsPerView"], false);
  const cap = root.attributes.get("MaxItemsPerView");
  if (cap !== undefined) {
    const count = Number(cap);
    if (!/^\d+$/u.test(cap) || !Number.isSafeInteger(count) || count < 1) {
      invalid(root, "MaxItemsPerView must be a positive integer");
    } else {
      maxItems = count;
    }
  }
  const guard = frontend.guard(root, locals);

  function exec(node: Element): CustomStatement | undefined {
    frontend.check(node, attributes, true);
    const text = node.text.trim();
    const assign = assignment.exec(text);
    const incremented = increment.exec(text);
    const name = assign?.[1] ?? incremented?.[1] ?? incremented?.[4];
    const slot = name === undefined ? undefined : locals.get(name);
    if (slot === undefined) {
      invalid(node, "Exec may assign only to a declared visualizer variable");
      return undefined;
    }
    const value = assign?.[3] ? parse(node, assign[3]) : { kind: "integer", text: "1" } as const;
    if (!value) return undefined;
    const operator = assign?.[2]?.slice(0, -1) ??
      (incremented?.[2] === "++" || incremented?.[3] === "++" ? "+" : "-");
    return {
      kind: "exec", slot,
      value: operator ? { kind: "binary", operator, left: { kind: "local", slot }, right: value } : value,
      ...frontend.guard(node, locals),
    };
  }

  function contents(nodes: readonly Element[], depth: number, loopDepth: number): CustomStatement[] {
    const result: CustomStatement[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node) continue;
      if (depth >= 24) {
        invalid(node, "CustomListItems control flow exceeds 24 levels");
        return result;
      }
      if (node.tag === "Exec") {
        const parsed = exec(node);
        if (parsed) result.push(parsed);
      } else if (node.tag === "Item") {
        frontend.check(node, [...attributes, "Name"], true);
        const parsed = frontend.attempt(node, () => frontend.item(node.text, locals));
        const label = node.attributes.get("Name");
        if (label !== undefined && !label.trim()) invalid(node, "CustomListItems Item Name may not be empty");
        const name = label === undefined ? undefined : frontend.attempt(node, () => frontend.display(label, locals));
        if (parsed) result.push({
          kind: "yield", value: parsed.expression,
          ...(parsed.format ? { format: parsed.format } : {}),
          ...(parsed.length ? { length: parsed.length } : {}),
          ...(parsed.view ? { view: parsed.view } : {}),
          ...(parsed.noAddress ? { noAddress: true } : {}),
          ...(parsed.noDerived ? { noDerived: true } : {}),
          ...(parsed.heapArray ? { heapArray: true } : {}),
          ...(name ? { name } : {}), ...frontend.guard(node, locals),
        });
      } else if (node.tag === "Loop") {
        frontend.check(node, attributes, false);
        // CPython allows at most 20 statically nested loops in a function.
        if (loopDepth === 20) {
          invalid(node, "CustomListItems exceeds 20 nested loops");
          continue;
        }
        result.push({
          kind: "loop", statements: contents(frontend.children(node, commands), depth + 1, loopDepth + 1),
          ...frontend.guard(node, locals),
        });
      } else if (node.tag === "Break") {
        frontend.check(node, attributes, false);
        frontend.children(node, []);
        if (!loopDepth) invalid(node, "Break requires an enclosing Loop");
        else result.push({ kind: "break", ...frontend.guard(node, locals) });
      } else if (node.tag === "If") {
        const choices = [];
        let branch: Element | undefined = node;
        while (branch) {
          const isElse: boolean = branch.tag === "Else";
          const permitted = isElse ? attributes.filter((attr) => attr !== "Condition") : attributes;
          frontend.check(branch, permitted, false);
          if (!isElse && !branch.attributes.has("Condition")) invalid(branch, "If and Elseif require Condition");
          choices.push({
            statements: contents(frontend.children(branch, commands), depth + 1, loopDepth),
            ...frontend.guard(branch, locals),
          });
          const following = nodes[i + 1];
          branch = !isElse && (following?.tag === "Elseif" || following?.tag === "Else") ? following : undefined;
          if (branch) i++;
        }
        result.push({ kind: "branch", choices });
      } else if (node.tag === "Variable" || node.tag === "Size") {
        invalid(node, node.tag + " must precede executable statements");
      } else {
        invalid(node, node.tag + " requires a preceding If or Elseif");
      }
    }
    return result;
  }

  const nodes = frontend.children(root, ["Variable", "Size", ...commands]);
  let cursor = 0;
  let sawSize = false;
  for (const node of nodes) {
    if (node.tag === "Variable") {
      if (sawSize) invalid(node, "Variable must precede Size and executable statements");
      frontend.check(node, ["Name", "InitialValue"], false);
      frontend.children(node, []);
      const name = node.attributes.get("Name");
      const initial = node.attributes.get("InitialValue");
      if (!name || !identifier.test(name) || ["this", "true", "false", "nullptr", "sizeof"].includes(name) ||
          locals.has(name) || initial === undefined) {
        invalid(node, "Variable requires a unique identifier and InitialValue");
      } else {
        const value = parse(node, initial);
        if (value) {
          locals.set(name, variables.length);
          variables.push(value);
        }
      }
    } else if (node.tag === "Size") {
      frontend.check(node, [], true);
      if (sawSize) invalid(node, "CustomListItems accepts at most one Size");
      else size = parse(node);
      sawSize = true;
    } else {
      break;
    }
    cursor++;
  }
  const statements = contents(nodes.slice(cursor), 0, 0);
  return { kind: "custom", binding, variables, statements, ...(size ? { size } : {}),
    ...(maxItems !== undefined ? { maxItems } : {}), ...guard };
}
