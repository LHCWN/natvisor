import type { DisplayPart, Expression, Format, FormattedExpression } from "../model.js";
import { InputError } from "./types.js";

const tokens = /\s*(0[xX][0-9a-fA-F]+[uUlL]*|0[bB][01]+[uUlL]*|(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?[fFlL]?|\d+[eE][+-]?\d+[fFlL]?|\d+[uUlL]*|"(?:\\.|[^"\\])*"|\$[A-Za-z_]\w*|[A-Za-z_]\w*|->|::|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[()[\].,+*/%<>!~&|^?:-])/uy;
const floatLiteral = /^(?:(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+)([fFlL]?)$/u;
const functionCastTypes: Readonly<Record<string, string>> = {
  bool: "bool", char: "char", signed: "int", unsigned: "unsigned int", short: "short", int: "int",
  long: "long", float: "float", double: "double", wchar_t: "wchar_t", char16_t: "char16_t",
  char32_t: "char32_t", size_t: "size_t", ptrdiff_t: "ptrdiff_t",
};
const reinterpretScalarTypes = /^(?:char|signed char|unsigned char|short(?: int)?|unsigned short(?: int)?|int|signed(?: int)?|unsigned(?: int)?|long(?: int)?|unsigned long(?: int)?|long long(?: int)?|unsigned long long(?: int)?|float|double|wchar_t|char16_t|char32_t|size_t|ptrdiff_t|\$T[1-9]\d{0,2})$/u;
const builtinScalarTypes = new Set([
  "bool", "char", "signed char", "unsigned char", "short", "short int", "unsigned short",
  "unsigned short int", "int", "signed", "signed int", "unsigned", "unsigned int",
  "long", "long int", "unsigned long", "unsigned long int", "long long", "long long int",
  "unsigned long long", "unsigned long long int", "float", "double", "wchar_t",
  "char16_t", "char32_t", "size_t", "ptrdiff_t",
]);

export function localReinterpretation(expr: Expression): { slot: number; type: string } | undefined {
  if (expr.kind !== "unary" || expr.operator !== "*") return undefined;
  const cast = expr.object;
  if (cast.kind !== "cast" || cast.type.split("*").length !== 2) return undefined;
  const type = cast.type.slice(0, -1).trim();
  if (!reinterpretScalarTypes.test(type)) return undefined;
  const address = cast.object;
  if (address.kind !== "unary" || address.operator !== "&" || address.object.kind !== "local") return undefined;
  return { slot: address.object.slot, type };
}

export function pointerToBuiltinScalar(type: string): boolean {
  const parts = type.split("*");
  if (parts.length !== 2) return false;
  return builtinScalarTypes.has(parts[0]?.trim() ?? "");
}
const precedence = [
  ["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", "<=", ">", ">="],
  ["<<", ">>"], ["+", "-"], ["*", "/", "%"],
] as const;
const binary = new Map<string, number>(precedence.flatMap((ops, index) => ops.map((op) => [op, index + 1])));
const stringFormats = ["s", "s8", "su", "s32", "sb", "s8b", "sub", "s32b"];
const numericFormats = ["x", "X", "xb", "Xb", "o", "b", "bb", "d", "g", "e", "f", "en"];
const formats = new Set<string>([...numericFormats, ...stringFormats, "na", "nd"]);
const formatAliases: Readonly<Record<string, string>> = { h: "x", H: "X", hb: "xb", Hb: "Xb" };

interface FormatToken {
  readonly format?: Format;
  readonly noAddress: boolean;
  readonly noDerived: boolean;
  readonly heapArray: boolean;
}

function decodeFormatToken(token: string): FormatToken | undefined {
  const direct = formatAliases[token] ?? token;
  if (formats.has(direct)) {
    return { format: direct as Format, noAddress: false, noDerived: false, heapArray: false };
  }
  let rest = token;
  let noAddress = false;
  let noDerived = false;
  let heapArray = false;
  while (rest) {
    if (rest.startsWith("na")) {
      noAddress = true;
      rest = rest.slice(2);
    } else if (rest.startsWith("nd")) {
      noDerived = true;
      rest = rest.slice(2);
    } else if (rest.startsWith("hv")) {
      heapArray = true;
      rest = rest.slice(2);
    } else {
      break;
    }
  }
  if (!rest) return { noAddress, noDerived, heapArray };
  const base = formatAliases[rest] ?? rest;
  if (heapArray || !formats.has(base) || base === "na" || base === "nd") return undefined;
  return { format: base as Format, noAddress, noDerived, heapArray };
}
export const viewName = /^[A-Za-z_][A-Za-z_0-9-]*$/u;
const typeIdentifier = /^(?:[A-Za-z_]\w*|\$T[1-9]\d*)$/u;
const builtinKeywords = new Set([
  "signed", "unsigned", "short", "long", "int", "char", "bool", "void", "float",
  "double", "wchar_t", "char16_t", "char32_t", "size_t", "ptrdiff_t",
]);
const literalInteger = /^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[0-7]*|[1-9]\d*)(?:[uU](?:ll|LL|[lL])?|(?:ll|LL|[lL])[uU]?)?$/u;

function normalizeBuiltin(words: readonly string[]): string | undefined {
  const joined = words.join(" ");
  const clean = joined === "signed char" || joined.startsWith("signed char ") ? joined
    : joined.replace(/^signed(?=$| \*)/u, "int").replace(/^signed /u, "")
      .replace(/\b(short|long(?: long)?) int\b/u, "$1");
  return clean === "void" || builtinScalarTypes.has(clean) ? clean : undefined;
}

interface ParsedType {
  readonly type: string;
  readonly next: number;
  readonly definite: boolean;
}

function parseTemplateConstant(tokens: readonly string[], start: number): { text: string; next: number } | undefined {
  const allowed = /^(?:[A-Za-z_]\w*|\$T[1-9]\d*|\d+|0[xX][0-9a-fA-F]+|::|\*|&|\+|-|\.|~|!)$/u;
  let depth = 0;
  let index = start;
  const parts: string[] = [];
  for (; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === undefined) break;
    if (token === "<") {
      depth++;
      parts.push(token);
      continue;
    }
    if (token === ">") {
      if (depth === 0) break;
      depth--;
      parts.push(token);
      continue;
    }
    if (token === "," && depth === 0) break;
    if (!allowed.test(token) && !token.startsWith('"')) return undefined;
    parts.push(token);
  }
  if (!parts.length || index === start) return undefined;
  const text = parts.join(" ").replace(/\s*::\s*/gu, "::")
    .replace(/\s*<\s*/gu, "<").replace(/\s*>\s*/gu, ">")
    .replace(/\s*,\s*/gu, ", ");
  return { text, next: index };
}

function parseTemplateArguments(tokens: readonly string[], start: number): { text: string; next: number } | undefined {
  if (tokens[start] !== "<") return undefined;
  let index = start + 1;
  if (tokens[index] === ">") return { text: "<>", next: index + 1 };
  const args: string[] = [];
  for (;;) {
    if (index >= tokens.length) return undefined;
    const parsed = parseTypeAt(tokens, index);
    if (parsed && (tokens[parsed.next] === "," || tokens[parsed.next] === ">")) {
      args.push(parsed.type);
      index = parsed.next;
    } else {
      const constant = parseTemplateConstant(tokens, index);
      if (!constant) return undefined;
      args.push(constant.text);
      index = constant.next;
    }
    if (tokens[index] === ",") {
      index++;
      continue;
    }
    if (tokens[index] === ">") {
      index++;
      return { text: "<" + args.join(", ") + ">", next: index };
    }
    return undefined;
  }
}

function parseTypeAt(tokens: readonly string[], start: number): ParsedType | undefined {
  let index = start;
  const qualifiers: string[] = [];
  while (tokens[index] === "const" || tokens[index] === "volatile") {
    qualifiers.push(tokens[index] ?? "");
    index++;
  }
  const first = tokens[index];
  if (first === undefined) return undefined;
  let base: string;
  let definite = qualifiers.length > 0;
  if (builtinKeywords.has(first)) {
    const words: string[] = [];
    while (index < tokens.length) {
      const token = tokens[index];
      if (token === undefined || !builtinKeywords.has(token)) break;
      words.push(token);
      index++;
    }
    const normalized = normalizeBuiltin(words);
    if (!normalized) {
      if (/\blong double\b/u.test(words.join(" "))) {
        throw new InputError("NV_EXPRESSION", "Long double types are unsupported");
      }
      return undefined;
    }
    base = normalized;
    definite = true;
  } else {
    const prefix = tokens[index] === "::" ? "::" : "";
    if (prefix) {
      index++;
      definite = true;
    }
    const segments: string[] = [];
    for (;;) {
      const token = tokens[index];
      if (token === undefined || !typeIdentifier.test(token)) return undefined;
      index++;
      let segment = token;
      if (tokens[index] === "<") {
        const args = parseTemplateArguments(tokens, index);
        if (!args) return undefined;
        segment += args.text;
        index = args.next;
        definite = true;
      }
      segments.push(segment);
      if (tokens[index] === "::") {
        index++;
        definite = true;
        continue;
      }
      break;
    }
    if (!segments.length) return undefined;
    if (segments.length > 1) definite = true;
    base = prefix + segments.join("::");
  }
  const stars: string[] = [];
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === "*" || token === "&" || token === "&&") {
      stars.push(token);
      index++;
      definite = true;
    } else if (token === "const" || token === "volatile") {
      index++;
      definite = true;
    } else if (token === "[" || token === "]") {
      return undefined;
    } else {
      break;
    }
  }
  if (index !== tokens.length) return undefined;
  let type = qualifiers.length ? qualifiers.join(" ") + " " + base : base;
  for (const star of stars) type += " " + star;
  return { type, next: index, definite };
}

function decodeStringLiteral(token: string): string {
  let text = "";
  for (let index = 1; index < token.length - 1; index++) {
    const character = token[index];
    if (character !== "\\") {
      text += character;
      continue;
    }
    const escaped = token[++index];
    if (escaped === undefined) throw new InputError("NV_EXPRESSION", "Unterminated string literal");
    const escapes: Readonly<Record<string, string>> = {
      "\\": "\\", '"': '"', "'": "'", n: "\n", r: "\r", t: "\t", "0": "\0",
    };
    if (!Object.hasOwn(escapes, escaped)) {
      throw new InputError("NV_EXPRESSION", "Unsupported string escape in " + JSON.stringify(token));
    }
    text += escapes[escaped] ?? "";
  }
  return text;
}

function startsOperand(token: string | undefined): boolean {
  if (token === undefined) return false;
  return /^[A-Za-z_$]/u.test(token) || /^[\d."]/u.test(token) ||
    ["(", "!", "~", "::"].includes(token);
}

export interface IntrinsicTarget {
  readonly binding: string;
  readonly accepts: (argumentCount: number) => boolean;
}

export type ResolveIntrinsic = (name: string) => IntrinsicTarget | undefined;

export function parseExpression(
  text: string, allowIndex = false, resolveIntrinsic?: ResolveIntrinsic, locals?: ReadonlyMap<string, number>,
  parameters?: ReadonlyMap<string, { index: number; type: string }>, allowCommaOperator = false,
): FormattedExpression {
  const stream: string[] = [];
  const pattern = new RegExp(tokens);
  let offset = 0;
  const input = text.trim();
  while (offset < input.length) {
    pattern.lastIndex = offset;
    const token = pattern.exec(input)?.[1];
    if (!token) throw new InputError("NV_EXPRESSION", `Invalid token near ${JSON.stringify(input.slice(offset))}`);
    stream.push(token);
    offset = pattern.lastIndex;
    if (stream.length > 256) throw new InputError("NV_EXPRESSION_LIMIT", "Expression exceeds 256 tokens");
  }

  let cursor = 0;
  const peek = () => stream[cursor];
  function take(token: string): boolean {
    if (peek() !== token) return false;
    cursor++;
    return true;
  }
  function expect(token: string): void {
    if (!take(token)) fail(`Expected '${token}'`);
  }
  function fail(message: string): never {
    throw new InputError("NV_EXPRESSION", `${message} in ${JSON.stringify(text)}`);
  }
  function readType(start: number): { type: string; end: number; definite: boolean } | undefined {
    let end = start;
    while (end < stream.length && stream[end] !== ")") end++;
    if (end >= stream.length) return undefined;
    const expanded: string[] = [];
    for (const token of stream.slice(start, end)) {
      if (token === ">>") expanded.push(">", ">");
      else if (token === "<<") expanded.push("<", "<");
      else if (token !== undefined) expanded.push(token);
    }
    const parsed = parseTypeAt(expanded, 0);
    if (!parsed) return undefined;
    return { type: parsed.type, end, definite: parsed.definite };
  }
  function readNamedCastType(): string {
    let depth = 1;
    const tokens: string[] = [];
    while (cursor < stream.length && depth > 0) {
      const token = stream[cursor++];
      if (token === "<") {
        depth++;
        tokens.push(token);
      } else if (token === ">") {
        depth--;
        if (depth > 0) tokens.push(token);
      } else if (token === ">>") {
        depth--;
        if (depth > 0) tokens.push(">");
        depth--;
        if (depth > 0) tokens.push(">");
      } else if (token !== undefined) {
        tokens.push(token);
      }
    }
    if (depth !== 0) fail("Missing '>' in cast type");
    const parsed = parseTypeAt(tokens, 0);
    if (!parsed || parsed.next !== tokens.length) fail("Invalid cast type");
    return parsed.type;
  }
  function prefix(): Expression {
    const token = stream[cursor++];
    if (!token) return fail("Expected expression");
    if (token === "sizeof") {
      expect("(");
      const result = readType(cursor);
      if (!result) return fail("sizeof requires a type name");
      cursor = result.end + 1;
      return { kind: "sizeof", type: result.type };
    }
    if (["!", "~", "-", "+", "*", "&"].includes(token)) {
      const object = prefix();
      return { kind: "unary", operator: token, object };
    }
    let expression: Expression;
    if (["reinterpret_cast", "static_cast", "const_cast"].includes(token) && peek() === "<") {
      cursor++;
      const type = readNamedCastType();
      expect("(");
      const object = parse(0);
      expect(")");
      expression = { kind: "cast", type, object };
    } else if (token === "(") {
      const cast = readType(cursor);
      if (cast && (cast.definite || startsOperand(stream[cast.end + 1]))) {
        cursor = cast.end + 1;
        return { kind: "cast", type: cast.type, object: prefix() };
      }
      expression = parseComma();
      expect(")");
    } else if (floatLiteral.test(token)) {
      const suffix = floatLiteral.exec(token)?.[1] ?? "";
      if (suffix === "l" || suffix === "L") {
        throw new InputError("NV_EXPRESSION", "Long double literals are unsupported");
      }
      expression = { kind: "float", text: token };
    } else if (/^\d/u.test(token)) {
      if (!/^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[0-7]*|[1-9]\d*)(?:[uU](?:ll|LL|[lL])?|(?:ll|LL|[lL])[uU]?)?$/u.test(token)) {
        return fail("Invalid integer literal");
      }
      expression = { kind: "integer", text: token };
    } else if (token.startsWith('"')) {
      expression = { kind: "string", text: decodeStringLiteral(token) };
    } else if (token === "true" || token === "false") {
      expression = { kind: "bool", value: token === "true" };
    } else if (/^\$T[1-9]\d*$/u.test(token)) {
      if (peek() === "::") {
        const parts = [token];
        while (take("::")) {
          const next = stream[cursor++];
          if (!next || !/^[A-Za-z_]\w*$/u.test(next)) return fail("Expected qualified identifier");
          parts.push(next);
        }
        const member = parts.pop();
        if (member === undefined) return fail("Expected identifier");
        expression = { kind: "enumerator", scope: parts.join("::"), name: member };
      } else {
        expression = { kind: "template", index: Number(token.slice(2)) };
      }
    } else if (Object.hasOwn(functionCastTypes, token) && peek() === "(") {
      const type = functionCastTypes[token] ?? "";
      cursor++;
      const object = parse(0);
      expect(")");
      expression = { kind: "cast", type, object };
    } else if (/^[A-Za-z_]\w*$/u.test(token) || (token === "$i" && allowIndex) || token === "::") {
      const qualified = token === "::";
      const name = qualified ? stream[cursor++] : token;
      if (!name || (name !== "$i" && !/^[A-Za-z_]\w*$/u.test(name))) return fail("Expected identifier");
      const parts = [name];
      while (name !== "$i" && take("::")) {
        const next = stream[cursor++];
        if (!next || !/^[A-Za-z_]\w*$/u.test(next)) return fail("Expected qualified identifier");
        parts.push(next);
      }
      const member = parts.pop();
      if (member === undefined) return fail("Expected identifier");
      if (qualified && !parts.length) return fail("Expected an enum type and enumerator after '::'");
      const slot = locals?.get(member);
      const parameter = parameters?.get(member);
      expression = parts.length ? { kind: "enumerator", scope: parts.join("::"), name: member }
        : slot !== undefined ? { kind: "local", slot }
          : parameter !== undefined ? { kind: "parameter", ...parameter }
            : { kind: "identifier", name: member };
    } else {
      return fail(`Unexpected '${token}'`);
    }
    for (;;) {
      const indirect = take("->");
      if (indirect || take(".")) {
        const name = stream[cursor++];
        if (!name || !/^[A-Za-z_]\w*$/u.test(name)) return fail("Expected member name");
        expression = { kind: "member", object: expression, name, indirect };
      } else if (take("[")) {
        const index = parse(0);
        expect("]");
        expression = { kind: "index", object: expression, index };
      } else if (take("(")) {
        const member = expression.kind === "member" && expression.indirect ? expression : undefined;
        const name = expression.kind === "identifier" ? expression.name
          : member?.object.kind === "identifier" && member.object.name === "this" ? member.name : undefined;
        const target = name === undefined ? undefined : resolveIntrinsic?.(name);
        const callName = expression.kind === "identifier" ? expression.name : member?.name;
        if (target) {
          const args: Expression[] = [];
          if (!take(")")) {
            do {
              args.push(parse(0));
            } while (take(","));
            expect(")");
          }
          if (!target.accepts(args.length)) {
            throw new InputError("NV_UNSUPPORTED_CALL",
              `Intrinsic ${name} does not accept ${args.length} argument(s) in ${JSON.stringify(text)}`);
          }
          expression = { kind: "intrinsic", binding: target.binding, arguments: args };
        } else if (callName === "getName" || callName === "getOpcodeName") {
          const receiver = member ? member.object : null;
          const args: Expression[] = [];
          if (!take(")")) {
            do {
              args.push(parse(0));
            } while (take(","));
            expect(")");
          }
          if ((callName === "getName" && args.length !== 0) ||
              (callName === "getOpcodeName" && args.length !== 1)) {
            throw new InputError("NV_UNSUPPORTED_CALL", `Unsupported declarative call in ${JSON.stringify(text)}`);
          }
          expression = { kind: "call", name: callName, receiver, arguments: args };
        } else if (expression.kind === "identifier" && /^[A-Z][A-Za-z_0-9]*$/u.test(expression.name)) {
          const object = parse(0);
          expect(")");
          expression = { kind: "cast", type: expression.name, object };
        } else {
          throw new InputError("NV_UNSUPPORTED_CALL", "Expected a declared zero-argument intrinsic in " + JSON.stringify(text));
        }
      } else {
        return expression;
      }
    }
  }
  function parse(min: number): Expression {
    let left = prefix();
    for (;;) {
      const operator = peek();
      const power = operator === undefined ? undefined : binary.get(operator);
      if (power === undefined || power < min || operator === undefined) break;
      cursor++;
      left = { kind: "binary", operator, left, right: parse(power + 1) };
    }
    if (min === 0 && take("?")) {
      const yes = parse(0);
      expect(":");
      return { kind: "conditional", condition: left, yes, no: parse(0) };
    }
    return left;
  }
  function parseComma(): Expression {
    let left = parse(0);
    if (allowCommaOperator) {
      while (take(",")) left = { kind: "binary", operator: ",", left, right: parse(0) };
    }
    return left;
  }
  const expression = parseComma();
  if (take(",")) {
    let length: Expression | undefined;
    if (take("[")) {
      length = parse(0);
      expect("]");
    } else {
      const bare = peek();
      if (bare !== undefined && /^\d/u.test(bare)) {
        if (!literalInteger.test(bare)) {
          throw new InputError("NV_EXPRESSION", "Invalid integer literal in " + JSON.stringify(text));
        }
        const token = stream[cursor++];
        if (token !== undefined) length = { kind: "integer", text: token };
      }
    }
    let view: string | undefined;
    let separatesFormat = false;
    if (take("view")) {
      expect("(");
      const names: string[] = [];
      while (peek() !== ")" && peek() !== undefined) {
        const part = stream[cursor++];
        if (part !== undefined) names.push(part);
      }
      const name = names.join("");
      if (!viewName.test(name) || !/^[A-Za-z_]\w*(?: - [A-Za-z_0-9]+)*$/u.test(names.join(" ")) || !take(")")) {
        throw new InputError("NV_VIEW", "Expected a named view in " + JSON.stringify(text));
      }
      view = name;
      separatesFormat = take(",");
    }
    const next = stream[cursor++];
    const decoded = next === undefined ? undefined : decodeFormatToken(next);
    const explicit = decoded?.format;
    const modifierOnly = explicit === "na" || explicit === "nd";
    const format = next === undefined
      ? (length ? "array" : undefined)
      : modifierOnly
        ? (length ? "array" : explicit)
        : explicit ?? (length ? "array" : undefined);
    const noAddress = Boolean(decoded?.noAddress) || (Boolean(length) && explicit === "na");
    const noDerived = Boolean(decoded?.noDerived) || (Boolean(length) && explicit === "nd");
    const heapArray = Boolean(decoded?.heapArray);
    if (peek() !== undefined || (separatesFormat && !next) || (next !== undefined && !decoded) ||
        (!format && !view && !noAddress && !noDerived && !heapArray) ||
        (heapArray && (format || length || view || noAddress || noDerived)) ||
        (length && (view || (format !== "array" && !stringFormats.includes(format ?? ""))))) {
      throw new InputError("NV_FORMAT", "Unsupported format in " + JSON.stringify(text));
    }
    return {
      expression, ...(format ? { format } : {}), ...(length ? { length } : {}),
      ...(view ? { view } : {}), ...(noAddress ? { noAddress: true } : {}),
      ...(noDerived ? { noDerived: true } : {}), ...(heapArray ? { heapArray: true } : {}),
    };
  }
  if (peek() !== undefined) return fail(`Unexpected '${peek()}'`);
  return { expression };
}

export function parseDisplay(
  text: string, resolveIntrinsic?: ResolveIntrinsic, locals?: ReadonlyMap<string, number>,
  recover?: (code: string, message: string) => void,
): DisplayPart[] {
  const parts: DisplayPart[] = [];
  let literal = "";
  for (let offset = 0; offset < text.length; offset++) {
    const ch = text[offset];
    if ((ch === "{" || ch === "}") && text[offset + 1] === ch) {
      literal += ch;
      offset++;
    } else if (ch === "{") {
      if (literal) parts.push(literal);
      literal = "";
      let end = offset + 1;
      let quoted = false;
      for (; end < text.length; end++) {
        const current = text[end];
        if (quoted) {
          if (current === "\\") end++;
          else if (current === '"') quoted = false;
        } else if (current === '"') {
          quoted = true;
        } else if (current === "}") {
          break;
        }
      }
      if (end >= text.length) {
        if (!recover) throw new InputError("NV_DISPLAY", "Unterminated DisplayString expression");
        let part: FormattedExpression;
        try {
          part = parseExpression(text.slice(offset + 1), false, resolveIntrinsic, locals);
        } catch {
          throw new InputError("NV_DISPLAY", "Unterminated DisplayString expression");
        }
        recover("NV_DISPLAY", "Recovered missing closing brace in DisplayString expression");
        parts.push(part);
        break;
      }
      const part = parseExpression(text.slice(offset + 1, end), false, resolveIntrinsic, locals);
      parts.push(part);
      offset = end;
    } else if (ch === "}") {
      throw new InputError("NV_DISPLAY", "Unescaped '}' in DisplayString");
    } else {
      literal += ch;
    }
  }
  if (literal) parts.push(literal);
  return parts;
}
