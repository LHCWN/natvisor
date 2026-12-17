import type { DisplayPart, Expression, Format, FormattedExpression } from "../model.js";
import { InputError } from "./types.js";

const tokens = /\s*(0[xX][0-9a-fA-F]+[uUlL]*|0[bB][01]+[uUlL]*|(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?[fFlL]?|\d+[eE][+-]?\d+[fFlL]?|\d+[uUlL]*|\$[A-Za-z_]\w*|[A-Za-z_]\w*|->|::|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[()[\].,+*/%<>!~&|^?:-])/uy;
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
export const viewName = /^[A-Za-z_][A-Za-z_0-9-]*$/u;
const basicType = /^(?:bool|(?:unsigned|signed)(?: char| short(?: int)?| int| long(?: long)?(?: int)?)?|short(?: int)?|int|long(?: long)?(?: int)?|char|wchar_t|char16_t|char32_t|float|double|void|size_t|ptrdiff_t|\$T[1-9]\d{0,2})(?: \*)*$/u;

export type ResolveIntrinsic = (name: string) => string | undefined;

export function parseExpression(
  text: string, allowIndex = false, resolveIntrinsic?: ResolveIntrinsic, locals?: ReadonlyMap<string, number>,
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
  function readType(start: number): { type: string; end: number } | undefined {
    const end = stream.indexOf(")", start);
    if (end === -1) return undefined;
    const type = stream.slice(start, end).join(" ");
    if (!basicType.test(type) || type === "void") return undefined;
    const clean = type === "signed char" || type.startsWith("signed char ") ? type
      : type.replace(/^signed(?=$| \*)/u, "int").replace(/^signed /u, "")
        .replace(/\b(short|long(?: long)?) int\b/u, "$1");
    return { type: clean, end };
  }
  function prefix(): Expression {
    const token = stream[cursor++];
    if (!token) return fail("Expected expression");
    if (token === "sizeof") {
      expect("(");
      const result = readType(cursor);
      if (!result) return fail("sizeof supports explicit built-in types and template type parameters");
      cursor = result.end + 1;
      return { kind: "sizeof", type: result.type };
    }
    if (["!", "~", "-", "+", "*", "&"].includes(token)) {
      const object = prefix();
      return { kind: "unary", operator: token, object };
    }
    let expression: Expression;
    if (token === "(") {
      const cast = readType(cursor);
      if (cast) {
        cursor = cast.end + 1;
        return { kind: "cast", type: cast.type, object: prefix() };
      }
      expression = parse(0);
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
    } else if (token === "true" || token === "false") {
      expression = { kind: "bool", value: token === "true" };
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
      expression = parts.length ? { kind: "enumerator", scope: parts.join("::"), name: member }
        : slot === undefined ? { kind: "identifier", name: member } : { kind: "local", slot };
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
        const name = expression.kind === "identifier" ? expression.name
          : expression.kind === "member" && expression.indirect && expression.object.kind === "identifier" &&
            expression.object.name === "this" ? expression.name : undefined;
        const binding = name === undefined ? undefined : resolveIntrinsic?.(name);
        if (!binding || !take(")")) {
          throw new InputError("NV_UNSUPPORTED_CALL", "Expected a declared zero-argument intrinsic in " + JSON.stringify(text));
        }
        expression = { kind: "intrinsic", binding };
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
  const expression = parse(0);
  if (take(",")) {
    let length: Expression | undefined;
    if (take("[")) {
      length = parse(0);
      expect("]");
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
    const format = next === undefined ? (length ? "array" : undefined) : formatAliases[next] ?? next;
    if (peek() !== undefined || (separatesFormat && !next) || (next !== undefined && !formats.has(format ?? "")) ||
        (!format && !view) || (length && (view || (format !== "array" && !stringFormats.includes(format ?? "")))) ||
        (view && format && format !== "na")) {
      throw new InputError("NV_FORMAT", "Unsupported format in " + JSON.stringify(text));
    }
    return { expression, ...(format ? { format: format as Format } : {}), ...(length ? { length } : {}), ...(view ? { view } : {}) };
  }
  if (peek() !== undefined) return fail(`Unexpected '${peek()}'`);
  return { expression };
}

export function parseDisplay(
  text: string, resolveIntrinsic?: ResolveIntrinsic, locals?: ReadonlyMap<string, number>,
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
      const end = text.indexOf("}", offset + 1);
      if (end < 0) throw new InputError("NV_DISPLAY", "Unterminated DisplayString expression");
      const part = parseExpression(text.slice(offset + 1, end), false, resolveIntrinsic, locals);
      if (part.format === "nd") throw new InputError("NV_FORMAT", "nd is supported only on ExpandedItem");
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
