import type { TypePattern } from "../model.js";

export class InputError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export function parseTypePattern(text: string): TypePattern {
  let position = 0;
  function consume(token: string): boolean {
    while (/\s/u.test(text[position] ?? "")) position++;
    if (!text.startsWith(token, position)) return false;
    position += token.length;
    return true;
  }
  function parse(depth: number): TypePattern {
    if (depth > 24) throw new InputError("NV_TYPE_PATTERN", "Type pattern nesting exceeds 24 levels");
    const start = position;
    const names: string[] = [];
    const args: (TypePattern | "*")[] = [];
    for (;;) {
      const token = /^(?:(?:[A-Za-z_]\w*|[+-]?\d+)(?:\s+[A-Za-z_]\w*)*)(?:\s*[*&]+)*(?:\s*\[\s*\d*\s*\])*/u.exec(text.slice(position).trimStart());
      if (!token) throw new InputError("NV_TYPE_PATTERN", `Invalid type pattern near ${JSON.stringify(text.slice(start))}`);
      const rest = text.slice(position);
      position += rest.length - rest.trimStart().length + token[0].length;
      names.push(token[0].trim().replace(/\s*([*\[])\s*|\s*(\])/gu, "$1$2").replace(/\s+/gu, " "));
      if (consume("<")) {
        if (!consume(">")) {
          do {
            args.push(consume("*") ? "*" : parse(depth + 1));
          } while (consume(","));
          if (!consume(">")) throw new InputError("NV_TYPE_PATTERN", "Missing '>' in type pattern");
        }
        if (consume("::")) return { names, template: true, arguments: args, following: parse(depth + 1) };
        return { names, template: true, arguments: args };
      }
      if (!consume("::")) break;
    }
    return { names, template: false, arguments: args };
  }
  const pattern = parse(0);
  if (text.slice(position).trim()) {
    throw new InputError("NV_TYPE_PATTERN", `Unsupported type pattern suffix ${JSON.stringify(text.slice(position))}`);
  }
  return pattern;
}

export function exact(pattern: TypePattern): boolean {
  return (!pattern.following || exact(pattern.following)) &&
    pattern.arguments.every((arg) => arg !== "*" && exact(arg));
}

export function overlaps(a: TypePattern, b: TypePattern): boolean {
  if (a.template !== b.template || a.names.join("::") !== b.names.join("::")) return false;
  if (a.following && b.following) {
    if (!overlaps(a.following, b.following)) return false;
  } else if (a.following || b.following) {
    return false;
  }
  const aPack = a.arguments.at(-1) === "*";
  const bPack = b.arguments.at(-1) === "*";
  if ((a.arguments.length < b.arguments.length && !aPack) ||
      (b.arguments.length < a.arguments.length && !bPack)) return false;
  return a.arguments.slice(0, b.arguments.length).every((part, index) => {
    const other = b.arguments[index];
    return other !== undefined && (part === "*" || other === "*" || overlaps(part, other));
  });
}

// Every concrete instance admitted by specific must also be admitted by general.
export function subset(specific: TypePattern, general: TypePattern): boolean {
  if (specific.template !== general.template || specific.names.join("::") !== general.names.join("::")) return false;
  if (specific.following && general.following) {
    if (!subset(specific.following, general.following)) return false;
  } else if (specific.following || general.following) {
    return false;
  }
  if (specific.arguments.length < general.arguments.length) return false;
  if (general.arguments.at(-1) !== "*" &&
      (specific.arguments.at(-1) === "*" || specific.arguments.length !== general.arguments.length)) return false;
  return general.arguments.every((item, index) => {
    if (item === "*") return true;
    const narrower = specific.arguments[index];
    return narrower !== undefined && narrower !== "*" && subset(narrower, item);
  });
}

export function patternSpecificity(pattern: TypePattern): number {
  return (pattern.following ? patternSpecificity(pattern.following) : 0) +
    (pattern.arguments.at(-1) === "*" ? 0 : 1) +
    pattern.arguments.reduce((score, arg) => score + 1 + (arg === "*" ? 0 : patternSpecificity(arg)), 0);
}

const space = "[ \t]*";
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

// LLDB accepts POSIX ERE. Build a bounded balanced matcher using syntax both
// POSIX ERE and Python re support. A wildcard consumes exactly one argument.
function argument(depth: number): string {
  let nest = "[^<>]*";
  for (let level = 0; level < depth; level++) nest = `([^<>]|<${nest}>)*`;
  return `([^<>,]|<${nest}>)+`;
}

export function typeRegex(pattern: TypePattern, depth: number): string {
  const head = pattern.names.map((name) => escape(name)
    .replace(/ /gu, "[ \t]+").replace(/\\\*/gu, `${space}\\*`).replace(/\\\[/gu, space + "\\[").replace(/&/gu, `${space}&`))
    .join(`${space}::${space}`);
  if (!pattern.template) return head;
  const argumentPattern = argument(Math.min(depth, 24));
  const separator = `${space},${space}`;
  const args = pattern.arguments.map((part) => part === "*" ? argumentPattern : typeRegex(part, depth));
  const pack = pattern.arguments.at(-1) === "*" ? `(${separator}${argumentPattern})*` : "";
  const following = pattern.following ? `${space}::${space}${typeRegex(pattern.following, depth)}` : "";
  return `${head}${space}<${space}${args.join(separator)}${pack}${space}>${following}`;
}
