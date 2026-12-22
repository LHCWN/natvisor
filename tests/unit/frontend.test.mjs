import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { generateGdb, generateLldb, parseNatvis, transpile } from "natvisor";
import { parseDisplay, parseExpression } from "../../dist/frontend/expressions.js";
import { exact, overlaps, parseTypePattern, subset, typeRegex } from "../../dist/frontend/types.js";

const uri = "http://schemas.microsoft.com/vstudio/debugger/natvis/2010";
const document = (body = "") => `<AutoVisualizer xmlns="${uri}">\n${body}\n</AutoVisualizer>`;
const type = (body, name = "Probe", attributes = "") => `<Type Name="${name}" ${attributes}>${body}</Type>`;
const display = (text, attributes = "") => `<DisplayString ${attributes}>${text}</DisplayString>`;
const item = (text, attrs = 'Name="value"') => `<Item ${attrs}>${text}</Item>`;
const expand = (text) => `<Expand>${text}</Expand>`;
const source = (text, name = "fixture.natvis") => [{ name, text }];
const generate = (body, options, target = "gdb") => transpile(source(document(body)), target, options);

const validExpressions = [
  ["0", "integer"], ["7", "integer"], ["010", "integer"], ["0xFFFFuL", "integer"], ["0b1001", "integer"],
  ["18446744073709551615ULL", "integer"], ["true", "bool"], ["false", "bool"], ["field", "identifier"],
  ["this", "identifier"], ["nullptr", "identifier"], ["other.member", "member"], ["other->member", "member"],
  ["array[3]", "index"], ["a[1][0].n", "member"], ["(field)", "identifier"], ["-field", "unary"], ["+field", "unary"],
  ["~bits", "unary"], ["!enabled", "unary"], ["*pointer", "unary"], ["&field", "unary"], ["a+b*c", "binary"],
  ["a/b%2", "binary"], ["a<<2", "binary"], ["a>>1", "binary"], ["a<=b", "binary"], ["a>=b", "binary"],
  ["a==b", "binary"], ["a!=b", "binary"], ["a&b^c|d", "binary"], ["a&&b||c", "binary"], ["a?b:c?d:e", "conditional"],
  ["(unsigned long long)bits", "cast"], ["(void *)data", "cast"], ["(int*)data", "cast"], ["($T2 *)value", "cast"], ["sizeof(int)", "sizeof"],
  ["sizeof($T1)", "sizeof"], ["text,s8", "identifier"], ["size,x", "identifier"], ["data,[size]", "identifier"],
  ["data,[size]sub", "identifier"], ["1.5f", "float"], ["0.0", "float"], ["1e-3", "float"], ["unsigned(x)", "cast"],
  ["(double)x", "cast"],
];
for (const [text, kind] of validExpressions) {
  test(`expression accepts ${text}`, () => assert.equal(parseExpression(text).expression.kind, kind));
}

test("qualified enums, named views and additional scalar formats", () => {
  assert.deepEqual(parseExpression("::demo::Mode::Idle,en"), {
    expression: { kind: "enumerator", scope: "demo::Mode", name: "Idle" }, format: "en",
  });
  assert.deepEqual(parseExpression("result,view(child-detail)na"), {
    expression: { kind: "identifier", name: "result" }, view: "child-detail", format: "na",
  });
  assert.deepEqual(parseExpression("text,[n]s32b"), {
    expression: { kind: "identifier", name: "text" }, length: { kind: "identifier", name: "n" }, format: "s32b",
  });
  assert.equal(parseExpression("x,Hb").format, "Xb");
});

test("signed casts preserve the pointer suffix and distinguish signed char", () => {
  for (const [spelling, canonical] of [["signed *", "int *"], ["signed **", "int * *"],
    ["signed", "int"], ["signed char *", "signed char *"], ["signed long int *", "long *"]]) {
    assert.equal(parseExpression(`(${spelling})value`).expression.type, canonical);
  }
});

const invalidExpressions = [
  "", "a=", "a += 1", "x; import os", "a.b()", "a()", "f(x, y)", "a[", "a[]", "a]", "a.", "a->",
  "a++b", "a--b", "++a", "--a", "09", "1LLUu", "0x", "1.2l", "a::", "sizeof()",
  "sizeof(int", "sizeof int", "(struct Type*)p", "a ? b", "a ? b :", "x,,x", "x,view()", "x,view(two words)", "x,view(sample),",
  "x,[0]x", "a,[3", "$i", "$foo", "a,b,c", "z@", "(a", "a +", "x ** 2 +",
  "constructor(x)",
  "a" + "+a".repeat(130),
];
for (const text of invalidExpressions) {
  test(`expression rejects ${text.slice(0, 45)}`, () => assert.throws(() => parseExpression(text)));
}

test("operator binding, lazy ternary association and index scope", () => {
  const { expression } = parseExpression("a+b*c==d||e");
  assert.equal(expression.operator, "||");
  assert.equal(expression.left.operator, "==");
  assert.equal(expression.left.left.operator, "+");
  assert.equal(expression.left.left.right.operator, "*");
  assert.equal(parseExpression("a?b:c?d:e").expression.no.kind, "conditional");
  assert.equal(parseExpression("values[$i]", true).expression.index.name, "$i");
});

test("hv is accepted as a heap-array pointer format", () => {
  assert.deepEqual(parseExpression("data,hv"), {
    expression: { kind: "identifier", name: "data" }, heapArray: true,
  });
  const xml = type(display("{data,hv}") +
    expand('<Item Name="item">data,hv</Item><ExpandedItem>data,hv</ExpandedItem>'), "Heap");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  }
});

test("hv sites do not report nested dependency warnings", () => {
  const xml = type(display("{bad()}"), "Excluded") +
    type(display("{ptr,hv}") + expand('<Item Name="item">ptr,hv</Item><ExpandedItem>ptr,hv</ExpandedItem>'), "Heap");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status), ["skipped", "accepted"]);
  assert.deepEqual(result.coverage.rules[1].diagnostics, []);
});

test("display templates skip braces inside string literals", () => {
  assert.deepEqual(parseDisplay('{"a}b",sb}'), [
    { expression: { kind: "string", text: "a}b" }, format: "sb" },
  ]);
  assert.deepEqual(parseDisplay('prefix{"a\\"}b",s8b}suffix'), [
    "prefix",
    { expression: { kind: "string", text: 'a"}b' }, format: "s8b" },
    "suffix",
  ]);
});

for (const [text, parts] of [["", []], ["plain", ["plain"]], ["{{value}}", ["{value}"]],
  ["{n}tail", [{ expression: { kind: "identifier", name: "n" } }, "tail"]],
  ["{{{n,x}}}", ["{", { expression: { kind: "identifier", name: "n" }, format: "x" }, "}"]]]) {
  test(`display template ${JSON.stringify(text)}`, () => assert.deepEqual(parseDisplay(text), parts));
}
for (const text of ["{", "}", "prefix{x", "bad}tail", "{x,}"]) {
  test(`invalid display template ${JSON.stringify(text)}`, () => assert.throws(() => parseDisplay(text)));
}

test("partial mode recovers a trailing missing DisplayString brace", () => {
  const xml = type(display("prefix{x"), "Recovered");
  const strict = generate(xml);
  assert.equal(strict.status, "failure");
  assert.ok(strict.diagnostics.some(({ code }) => code === "NV_DISPLAY"));
  for (const target of ["gdb", "lldb"]) {
    const partial = generate(xml, { mode: "partial" }, target);
    assert.equal(partial.status, "success", JSON.stringify(partial.diagnostics));
    assert.equal(partial.coverage.rules[0].status, "accepted");
    assert.ok(partial.diagnostics.some(({ code }) => code === "NV_DISPLAY"));
    assert.match(partial.code, /"prefix"/);
  }
  const malformed = generate(type(display("{call()")), { mode: "partial" });
  assert.equal(malformed.status, "failure");
  assert.ok(malformed.diagnostics.some(({ code }) => code === "NV_DISPLAY"));
  const mixed = generate(
    type(display("prefix{x") + display("{bad()}"), "Mixed") + type(display("ok"), "Keep"),
    { mode: "partial" });
  assert.equal(mixed.status, "partial");
  assert.deepEqual(mixed.coverage.rules.map((rule) => rule.status), ["skipped", "accepted"]);
  assert.ok(mixed.diagnostics.some(({ code }) => code === "NV_UNSUPPORTED_CALL"));
});

test("LLVM-style declarative member calls translate without inferior calls", () => {
  const getName = parseExpression("this->getName()").expression;
  assert.equal(getName.kind, "call");
  assert.equal(getName.name, "getName");
  const memberGetName = parseExpression("ptr->getName()").expression;
  assert.equal(memberGetName.kind, "call");
  assert.equal(memberGetName.name, "getName");
  const opcode = parseExpression("getOpcodeName(SubclassID - InstructionVal)").expression;
  assert.equal(opcode.kind, "call");
  assert.equal(opcode.name, "getOpcodeName");
  const xml = type(display("{this->getName()} {getOpcodeName(SubclassID - InstructionVal)}"), "CallProbe");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /_declarative_call\(/);
    assert.match(result.code, /30: "or"/);
    assert.doesNotMatch(result.code, /\b(?:eval|exec|parse_and_eval|EvaluateExpression|call_function)\(/u);
  }
  const listCall = generate(type(display("ok") +
    expand("<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer><ValueNode>getName()</ValueNode></LinkedListItems>"),
  "ListCall"));
  assert.equal(listCall.status, "success", JSON.stringify(listCall.diagnostics));
  assert.match(listCall.code, /_declarative_call\(node, "getName", None\)/);
});

const cases = [
  [`<AutoVisualizer/>`, "NV_ROOT"],
  [`<AutoVisualizer xmlns="wrong"/>`, "NV_ROOT"],
  [`<wrong xmlns="${uri}"/>`, "NV_ROOT"],
  [`<AutoVisualizer xmlns="${uri}" Foo="1"/>`, "NV_ATTRIBUTE"],
  [document("random text"), "NV_STRUCTURE"],
  [document("<Unknown/>"), "NV_ELEMENT"],
  [document(`<Type xmlns="wrong" Name="Probe"/>`), "NV_ELEMENT"],
  [document(`<Type Name="Probe"><Other/></Type>`), "NV_ELEMENT"],
  [document(type(display("ok", 'Optional="maybe"'))), "NV_ATTRIBUTE_VALUE"],
  [document(type(display("ok"), "Probe", 'Priority="Urgent"')), "NV_PRIORITY"],
  [document(type(display("&unknown;"))), "NV_XML"],
  [document(type(display("<NotText/>"))), "NV_STRUCTURE"],
  [document(type(display("unmatched }"))), "NV_DISPLAY"],
  [document(type(display("{call()}"))), "NV_UNSUPPORTED_CALL"],
  [document(type(display("{x,view()}"))), "NV_VIEW"],
  [document(type(expand(item("x", 'Name="{dynamic}"')))), "NV_ITEM_NAME"],
  [document(type(expand(item("n", "")))), "NV_ITEM_NAME"],
  [document(type(expand(item("n,x")))), "NV_FORMAT"],
  [document(type("<StringView>text,d</StringView>")), "NV_FORMAT"],
  [document(type(expand("<Unknown/>"))), "NV_ELEMENT"],
  [document(type(expand("<ArrayItems/>"))), "NV_STRUCTURE"],
  [document(type(expand("<ArrayItems><Size>1</Size><ValuePointer>p</ValuePointer><ValuePointer>q</ValuePointer></ArrayItems>"))), "NV_STRUCTURE"],
  [document(type(expand("<LinkedListItems><Size>1</Size></LinkedListItems>"))), "NV_STRUCTURE"],
  [document(type(expand("<TreeItems><HeadPointer>p</HeadPointer><LeftPointer>l</LeftPointer><ValueNode>n</ValueNode></TreeItems>"))), "NV_STRUCTURE"],
  [document(type(expand("<ExpandedItem>p,x</ExpandedItem>"))), "NV_FORMAT"],
  [document(type(expand("") + expand(""))), "NV_STRUCTURE"],
  [document(type("")), "NV_STRUCTURE"],
  [document(type(display("value"), "")), "NV_TYPE_PATTERN"],
  [document(type(display("value"), "A&lt;*&gt;()")), "NV_TYPE_PATTERN"],
  [document(type(display("value"), "A&lt;")), "NV_TYPE_PATTERN"],
  [document(type(display("value"), "A&lt;,&gt;")), "NV_TYPE_PATTERN"],
  ["<!DOCTYPE AutoVisualizer>" + document(), "NV_DOCTYPE"],
  [`<!DOCTYPE AutoVisualizer [<!ENTITY payload SYSTEM "file:///tmp/secret">]>` + document("&payload;"), "NV_DOCTYPE"],
  [document("<".repeat(2)), "NV_XML"],
  [document("<a>".repeat(129) + "</a>".repeat(129)), "NV_XML_LIMIT"],
];
for (const [index, [xml, expected]] of cases.entries()) {
  test(`XML diagnostic ${index + 1} ${expected}`, () => {
    const result = transpile(source(xml), "gdb");
    assert.equal(result.status, "failure");
    assert.equal(result.code, null);
    assert.ok(result.diagnostics.some((entry) => entry.code === expected && entry.line >= 1 && entry.source === "fixture.natvis"));
  });
}

test("data stays in source order with line positions, BOM, CRLF, prefixes and XML entities", () => {
  const first = '\ufeff' + `<nv:AutoVisualizer xmlns:nv="${uri}">\r\n  <nv:Type\r\n Name="A"><nv:DisplayString><![CDATA[{a > 2}]]></nv:DisplayString></nv:Type>\r\n</nv:AutoVisualizer>`;
  const second = document(type(display("{x &amp; 2}"), "B"));
  const result = generateLldb(parseNatvis([...source(first, "A.natvis"), ...source(second, "B.natvis")]));
  assert.equal(result.status, "success");
  assert.deepEqual(result.coverage.rules.map(({ id, line }) => [id, line]), [["s1:t1", 2], ["s2:t1", 2]]);
});

test("strict failure and partial exclusion retain rule diagnostics for each backend", () => {
  const xml = type(display("okay"), "One") + type(display("{forbidden()}"), "Two");
  for (const target of ["gdb", "lldb"]) {
    const strict = generate(xml, {}, target);
    const partial = generate(xml, { mode: "partial" }, target);
    assert.equal(strict.status, "failure");
    assert.equal(partial.status, "partial");
    assert.deepEqual(partial.coverage.rules.map((rule) => rule.status), ["accepted", "skipped"]);
    assert.deepEqual(JSON.parse(JSON.stringify(partial.coverage)), partial.coverage);
    assert.ok(!partial.code.includes("forbidden"));
  }
});

test("partial mode emits generic rules despite excluded overlapping specializations", () => {
  const xml = type(display("wildcard"), "Shape&lt;*&gt;") +
    type(display("{bad()}"), "Shape&lt;int&gt;");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status), ["accepted", "skipped"]);
  assert.ok(result.coverage.rules[0].diagnostics.some(({ code, severity }) =>
    code === "NV_DEPENDENCY" && severity === "warning"));
  assert.match(result.code, /def _validate_0\(/);
});

test("generic overlap and nested expansion dependencies emit warnings with runtime fallback", () => {
  const xml = [
    type(display("wildcard"), "Shape&lt;*&gt;"),
    type(display("{bad()}") + expand(""), "Shape&lt;int&gt;"),
    type(expand("<ExpandedItem>child</ExpandedItem>"), "Wrapper"),
    type(expand("<ExpandedItem>child,nd</ExpandedItem>"), "RawWrapper"),
    type(display("independent"), "Unrelated"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["accepted", "skipped", "accepted", "accepted", "accepted"]);
  for (const index of [0, 2]) {
    const warning = result.coverage.rules[index].diagnostics.find((diagnostic) => diagnostic.code === "NV_DEPENDENCY");
    assert.equal(warning?.severity, "warning");
  }
});

test("partial mode keeps rules whose implicit nested summaries fall back to raw fields", () => {
  const xml = [
    type(display("{unsupported()}"), "Child"),
    type(display("{child}"), "Parent"),
    type(display("{count}") + display("{child}"), "UncertainFirst"),
    type(display("first") + display("{child}"), "UnreachableNestedSummary"),
    type(display("{count}", 'Condition="count &gt; 0"'), "ScalarCondition"),
    type(display("{count}", 'Condition="!(other &amp;&amp; count)"'), "ShortCircuit"),
    type(display("{count,d} {(int)count} {count + 1}"), "ExplicitScalar"),
  ].join("\n");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, { mode: "partial" }, target);
    assert.equal(result.status, "partial");
    assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
      ["skipped", "accepted", "accepted", "accepted", "accepted", "accepted", "accepted"]);
    assert.equal(result.coverage.rules[1].diagnostics[0].code, "NV_DEPENDENCY");
    assert.equal(result.coverage.rules[1].diagnostics[0].severity, "warning");
  }
});

test("generation rejects Python expression nesting after lowering", () => {
  const unary = type(display(`{${"!".repeat(210)}1}`), "DeepUnary");
  const members = type(display(`{head${"-&gt;next".repeat(101)}}`), "DeepMembers");
  const reachable = type(display(`{${"!".repeat(197)}1}`), "WithinLimit");
  for (const target of ["gdb", "lldb"]) {
    const strict = generate(unary, undefined, target);
    assert.equal(strict.status, "failure");
    assert.equal(strict.diagnostics[0].code, "NV_EXPRESSION_LIMIT");
    const partial = generate(unary + members + reachable, { mode: "partial" }, target);
    assert.equal(partial.status, "partial");
    assert.deepEqual(partial.coverage.rules.map((rule) => rule.status), ["skipped", "skipped", "accepted"]);
  }
});

test("malformed documents cannot succeed in partial mode", () => {
  assert.equal(transpile([...source(document(type(display("ok")))), ...source("<a", "bad")], "gdb", { mode: "partial" }).status, "failure");
  assert.equal(generate(type(display("x"), "A&lt;") + type(display("okay")), { mode: "partial" }).status, "failure");
  assert.equal(generate(type(display("{bad()}")), { mode: "partial" }).status, "failure");
  assert.equal(generate("", { mode: "partial" }).status, "success");
  assert.equal(transpile([], "gdb").status, "success");
});

for (const [name, value] of [["mode", "unknown"], ["maxChildren", 0],
  ["maxChildren", 100_001], ["maxTraversalSteps", Infinity], ["maxTraversalSteps", 0.5],
  ["maxStringBytes", NaN], ["maxDepth", -1], ["maxDepth", "1"]]) {
  test(`validates ${name}=${value}`, () => {
    const result = generate(type(display("ok")), { [name]: value });
    assert.equal(result.status, "failure");
    assert.ok(result.diagnostics.some((entry) => entry.code === "NV_OPTIONS"));
  });
}

test("Inheritable type and alternative patterns emit explicit matching flags", () => {
  for (const target of ["gdb", "lldb"]) {
    const inheritable = generate(type(display("base {value}"), "Base", 'Inheritable="true"'), undefined, target);
    assert.equal(inheritable.status, "success", JSON.stringify(inheritable.diagnostics));
    assert.match(inheritable.code, /re\.compile\("\^Base\$"\), _rule_0, True\)/);
    const exact = generate(type(display("exact {value}"), "Base", 'Inheritable="false"'), undefined, target);
    assert.equal(exact.status, "success", JSON.stringify(exact.diagnostics));
    assert.match(exact.code, /re\.compile\("\^Base\$"\), _rule_0, False\)/);
    const alternatives = generate(type(
      '<AlternativeType Name="Alias" Inheritable="true"/><AlternativeType Name="ExactAlias" Inheritable="false"/>' +
      display("alias {value}"), "Base"), undefined, target);
    assert.equal(alternatives.status, "success", JSON.stringify(alternatives.diagnostics));
    assert.match(alternatives.code, /re\.compile\("\^Alias\$"\), _rule_0, True\)/);
    assert.match(alternatives.code, /re\.compile\("\^ExactAlias\$"\), _rule_0, False\)/);
  }
  const invalid = generate(type(display("bad"), "Base", 'Inheritable="maybe"'));
  assert.equal(invalid.status, "failure");
  assert.ok(invalid.diagnostics.some(({ code }) => code === "NV_ATTRIBUTE_VALUE"));
  const invalidAlternative = generate(type(
    '<AlternativeType Name="Alias" Inheritable="maybe"/>' + display("bad"), "Base"));
  assert.equal(invalidAlternative.status, "failure");
  assert.ok(invalidAlternative.diagnostics.some(({ code }) => code === "NV_ATTRIBUTE_VALUE"));
});

test("an IncludeView specialization precedes a generic duplicate rule", () => {
  const generic = type(display("generic {value}"), "Duplicate");
  const special = type(display("special {value}"), "Duplicate", 'IncludeView="detail"');
  for (const target of ["gdb", "lldb"]) {
    const result = generate(generic + special, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /re\.compile\("\^Duplicate\$"\), _rule_1, True\),\n\s+\(re\.compile\("\^Duplicate\$"\), _rule_0, True\)/);
  }
  const partial = generate(type(display("{bad()}"), "Duplicate", 'IncludeView="detail"') + generic +
    type(display("ok"), "Other"), { mode: "partial" });
  assert.equal(partial.status, "partial", JSON.stringify(partial.diagnostics));
  assert.deepEqual(partial.coverage.rules.map((rule) => rule.status), ["skipped", "accepted", "accepted"]);
  assert.ok(partial.coverage.rules[1].diagnostics.some(({ code, severity }) =>
    code === "NV_DEPENDENCY" && severity === "warning"));
});

test("overlapping exact rules fail and disjoint nested patterns stay independent", () => {
  const duplicate = generate(type(display("one")) + type(display("two")), { mode: "partial" });
  assert.equal(duplicate.status, "failure");
  assert.equal(duplicate.diagnostics.filter((item) => item.code === "NV_TYPE_CONFLICT").length, 2);
  const a = parseTypePattern("demo :: Outer< std :: Inner< * > , 0 >");
  const b = parseTypePattern("demo::Outer<std::Inner<demo::A<int,float>>,0>");
  assert.equal(exact(a), false);
  assert.equal(exact(b), true);
  assert.equal(overlaps(a, b), true);
  assert.equal(overlaps(a, parseTypePattern("demo::Outer<std::Inner<int>,1>")), false);
  const regex = new RegExp(`^${typeRegex(a, 6)}$`);
  assert.match("demo::Outer<std::Inner<demo::A<int, float> >,0>", regex);
  assert.doesNotMatch("demo::Outer<std::Inner<demo::A<int>,0>,1>", regex);
});

for (const [pattern, value, expected] of [
  ["A<int>", "A<int >", true], ["A<*>", "A<a,b>", true],
  ["A<*,int>", "A<other::Box<int,float>, int>", true], ["A<*, int>", "A<a, b, int>", false],
  ["A<*, int>", "A<a, float>", false], ["B<-2>", "B<2>", false], ["B<-2>", "B< -2 >", true],
  ["Outer<*>::Inner", "Outer<int>::Inner", true], ["Outer<*>::Inner", "Outer<int>::Other", false],
  ["A<>", "A<>", true], ["A<>", "A<int>", false], ["A<int [0],*>", "A<int[0],float>", true],
  ["A<int*>", "A<int * >", true], ["A<unsigned int>", "A<unsigned    int>", true],
  ["A<X<Y<*>>,Z>", "A<X<Y<a>>,Z>", true], ["A<X<Y<*>>,Z>", "A<X<Y<a>,Z>", false],
]) {
  test(`type pattern ${pattern} on ${value}`, () => {
    assert.equal(new RegExp(`^${typeRegex(parseTypePattern(pattern), 6)}$`).test(value), expected);
  });
}

test("reused frontend results and backend calls are deterministic", () => {
  const parsed = parseNatvis(source(document(type(display('café 😀 {{x}} &quot; \\ {x &lt; 3}') + expand(item("x"))))));
  const before = JSON.stringify(parsed);
  const gdb = generateGdb(parsed);
  const lldb = generateLldb(parsed);
  assert.equal(gdb.status, "success");
  assert.equal(lldb.status, "success");
  assert.match(gdb.code, /import gdb/);
  assert.match(lldb.code, /import lldb/);
  assert.doesNotMatch(gdb.code + lldb.code, /\b(?:eval|exec|parse_and_eval|EvaluateExpression)\(/u);
  assert.doesNotMatch(gdb.code + lldb.code, /fixture\.natvis/u);
  assert.match(gdb.code, /\\U0001f600/u);
  assert.deepEqual(lldb, generateLldb(parsed));
  assert.deepEqual(gdb, generateGdb(parsed));
  assert.equal(before, JSON.stringify(parsed));
});

test("compiles the full fixture using only the public API", () => {
  const fixture = readFileSync(new URL("../fixtures/fixture.natvis", import.meta.url), "utf8");
  for (const target of ["gdb", "lldb"]) {
    const result = transpile(source(fixture), target, { maxChildren: 100_000 });
    assert.equal(result.status, "success");
    assert.match(result.code, /_tree_nodes\(head/);
    assert.match(result.code, /_ternary\(value/);
  }
});

test("generates typed lazy expressions, sized displays and guarded value alternatives", () => {
  const body = display("{p,[n]s8}; {q,[n]}; {(f ? &amp;c : &amp;d)[0]}") +
    expand("<ArrayItems Condition='ok'><Size Condition='first'>n</Size><ValuePointer Condition='first'>p</ValuePointer></ArrayItems>" +
      "<IndexListItems><Size>n</Size><ValueNode Condition='$i &lt; n'>a[$i]</ValueNode></IndexListItems>" +
      "<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer><ValueNode>this</ValueNode></LinkedListItems>" +
      item("f ? (p[0] ? (long)c : (long)d) : sizeof(long)"));
  const result = generate(type(body));
  assert.equal(result.status, "success");
  assert.match(result.code, /_conditional_type\(value/);
  assert.match(result.code, /_index_type|_pointer_type/);
});

test("invalid JavaScript options receive diagnostics", () => {
  for (const options of [null, [], "partial", { maxChild: 5 }]) {
    const result = generate(type(display("ok")), options);
    assert.equal(result.status, "failure");
    assert.equal(result.diagnostics[0].code, "NV_OPTIONS");
  }
});

test("partial mode excludes overlaps with an invalid AlternativeType construct", () => {
  const options = { mode: "partial" };
  const result = generate(type('<AlternativeType Name="Alias" Version="new"/>' + display("value"), "Original") +
    type(display("alias"), "Alias") + type(display("other"), "Other"), options);
  assert.equal(result.status, "partial");
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status), ["skipped", "skipped", "accepted"]);
});

test("Priority is scoped by source ordinal even when logical names agree", () => {
  const first = document(type(display("first"), "Probe", 'Priority="High"'));
  const second = document(type(display("second"), "Probe", 'Priority="Low"'));
  const result = transpile([...source(first), ...source(second)], "gdb");
  assert.equal(result.status, "failure");
  assert.ok(result.diagnostics.some(({ code }) => code === "NV_TYPE_CONFLICT"));
});

test("an excluded rule warns on overlapping lower-priority rules in partial mode", () => {
  const result = generate(type(display("first"), "Probe", 'Priority="High"') +
    type(display("{bad()}"), "Probe", 'Priority="Medium"') +
    type(display("third"), "Probe", 'Priority="Low"') +
    type(display("okay"), "Other"), { mode: "partial" });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status), ["accepted", "skipped", "accepted", "accepted"]);
  assert.match(result.code, /def _validate_0\(/);
  assert.ok(result.coverage.rules[2].diagnostics.some(({ code, severity }) =>
    code === "NV_DEPENDENCY" && severity === "warning"));
});

test("partial mode checks precedence for each matching alternative type", () => {
  const xml = type('<AlternativeType Name="Vector&lt;*&gt;"/>' + display("supported"),
    "Alias", 'Priority="High"') +
    type(display("{bad()}"), "Vector&lt;bool&gt;", 'Priority="Low"') +
    type(display("independent"), "Other");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, { mode: "partial" }, target);
    assert.equal(result.status, "partial");
    assert.deepEqual(result.coverage.rules.map((rule) => rule.status), ["accepted", "skipped", "accepted"]);
    assert.ok(result.coverage.rules[0].diagnostics.some(({ code, severity }) =>
      code === "NV_DEPENDENCY" && severity === "warning"));
  }
});

test("partial mode keeps narrower rules ahead of an excluded fallback at equal priority", () => {
  const xml = type(display("{bad()}"), "Vector&lt;*,*&gt;") +
    type(display("supported {x,d}"), "Vector&lt;bool,*&gt;");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, { mode: "partial" }, target);
    assert.equal(result.status, "partial");
    assert.deepEqual(result.coverage.rules.map((rule) => rule.status), ["skipped", "accepted"]);
    assert.match(result.code, /def _validate_0\(/);
  }
});

test("optional expression syntax still requires a supported grammar", () => {
  const result = generate(type(display("{do_call()}", 'Optional="true"')));
  assert.equal(result.status, "failure");
  assert.ok(result.diagnostics.some(({code}) => code === "NV_UNSUPPORTED_CALL"));
});

test("local intrinsic definitions are generated as Python functions and resolved at compile time", () => {
  const intrinsic = '<Intrinsic Name="get" Expression="value"/>' +
    '<Intrinsic Name="get" Expression="future" Optional="true"/>' +
    '<Intrinsic Name="twice" Expression="this-&gt;get() * 2"/>';
  for (const target of ["gdb", "lldb"]) {
    const result = generate(type(intrinsic + display("{twice()}")), undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /def _intrinsic_s1_t1_0\(value\):/);
    assert.match(result.code, /_format\(value, _intrinsic_s1_t1_1\(value\)/);
    assert.doesNotMatch(result.code, /\b(?:eval|exec|parse_and_eval|EvaluateExpression)\(/u);
  }
});

test("Intrinsic metadata attributes are accepted and validated", () => {
  const metadata = 'Id="3" SourceId="FA88A41F-A641-47C8-8373-4889B7564FCF" ' +
    'LanguageId="3A12D0B7-C26C-11D0-B442-00A0244A1DD2" ReturnType="int"';
  const xml = type(`<Intrinsic Name="get" Expression="value" ${metadata}/>` + display("{get()}"));
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.ok(result.coverage.rules[0].supported.includes("Intrinsic@Id"));
    assert.ok(result.coverage.rules[0].supported.includes("Intrinsic@SourceId"));
    assert.ok(result.coverage.rules[0].supported.includes("Intrinsic@LanguageId"));
    assert.ok(result.coverage.rules[0].supported.includes("Intrinsic@ReturnType"));
    assert.doesNotMatch(result.code, /\b(?:eval|exec|parse_and_eval|EvaluateExpression)\(/u);
  }
  for (const invalid of ['Id="abc"', 'Id="4294967296"', 'SourceId="not-a-guid"',
    'LanguageId="not-a-guid"', 'ReturnType=""']) {
    const result = generate(type(`<Intrinsic Name="get" Expression="value" ${invalid}/>` + display("{get()}")));
    assert.equal(result.status, "failure", invalid);
    assert.ok(result.diagnostics.some(({ code }) => code === "NV_ATTRIBUTE_VALUE"), invalid);
  }
});

test("top-level Intrinsic declarations validate attributes and children", () => {
  const result = transpile(source(document(
    '<Intrinsic Name="global_bad" Expression="1" Extra="yes"><Unsupported/></Intrinsic>'
  )), "gdb");
  assert.equal(result.status, "failure");
  assert.ok(result.diagnostics.some(({ code, message }) =>
    code === "NV_ATTRIBUTE" && message.includes("Extra")), JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some(({ code, message }) =>
    code === "NV_ELEMENT" && message.includes("Unsupported")), JSON.stringify(result.diagnostics));
  const extension = transpile(source(document('<Intrinsic Name="native" SourceId="FA88A41F-A641-47C8-8373-4889B7564FCF"/>')), "lldb");
  assert.equal(extension.status, "failure");
  assert.ok(extension.diagnostics.some(({ code }) => code === "NV_INTRINSIC"));
});

test("debugger-extension Intrinsics report an explicit unsupported evaluator diagnostic", () => {
  const declarations = '<Intrinsic Name="native" SourceId="FA88A41F-A641-47C8-8373-4889B7564FCF" ' +
    'LanguageId="3A12D0B7-C26C-11D0-B442-00A0244A1DD2" Id="1" ReturnType="int">' +
    '<Parameter Type="void*"/></Intrinsic>';
  const result = generate(type(declarations + display("ok")));
  assert.equal(result.status, "failure");
  assert.equal(result.diagnostics.some(({ code }) => code === "NV_ATTRIBUTE"), false);
  assert.equal(result.diagnostics.some(({ code }) => code === "NV_ELEMENT"), false);
  assert.ok(result.diagnostics.some(({ code, message }) => code === "NV_INTRINSIC" && /Expression|evaluator/.test(message)));
  assert.equal(result.coverage.rules[0].status, "error");
});

test("parameterized expression-defined Intrinsics resolve parameters and arguments", () => {
  const declarations = '<Intrinsic Name="add" Expression="left + right">' +
    '<Parameter Type="int" Name="left"/><Parameter Type="int" Name="right"/></Intrinsic>';
  for (const target of ["gdb", "lldb"]) {
    const result = generate(type(declarations + display("{add(value, 2)}") +
      expand(item("add(value, 3)"))), undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /def _intrinsic_s1_t1_0\(value, \*_args\):/);
    assert.match(result.code, /_intrinsic_s1_t1_0\(value, _member\(value, "value"\), _constant\(value, "2"\)\)/);
    assert.match(result.code, /_args\[0\]/);
    assert.match(result.code, /_args\[1\]/);
  }
  for (const call of ["add(value)", "add(value, 1, 2)"]) {
    const result = generate(type(declarations + display(`{${call}}`)));
    assert.equal(result.status, "failure", call);
    assert.ok(result.diagnostics.some(({ code }) => code === "NV_UNSUPPORTED_CALL"), call);
  }
  for (const parameter of ['<Parameter Type="int"/>', '<Parameter Name="value"/>',
    '<Parameter Type="int" Name="value"/><Parameter Type="int" Name="value"/>']) {
    const result = generate(type(`<Intrinsic Name="get" Expression="value">${parameter}</Intrinsic>` + display("{get()}")));
    assert.equal(result.status, "failure", parameter);
    assert.ok(result.diagnostics.some(({ code }) => code === "NV_INTRINSIC"), parameter);
  }
});

test("global expression-defined Intrinsics are emitted once and local definitions shadow them", () => {
  const globalIntrinsic = '<Intrinsic Name="double_it" Expression="arg * 2"><Parameter Type="int" Name="arg"/></Intrinsic>';
  const xml = globalIntrinsic +
    type(display("{double_it(value)}"), "GlobalUser") +
    type('<Intrinsic Name="double_it" Expression="value + 100"/>' + display("{double_it()}"), "LocalUser");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /def _intrinsic_g0\(value, \*_args\):/);
    assert.match(result.code, /_intrinsic_g0\(value, _member\(value, "value"\)\)/);
    assert.match(result.code, /def _intrinsic_s1_t2_0\(value\):/);
    assert.match(result.code, /_intrinsic_s1_t2_0\(value\)/);
    assert.equal((result.code.match(/def _intrinsic_g0\(/gu) ?? []).length, 1);
  }
});

test("time_point intrinsic expansion graph stays within the static budget", () => {
  const declarations = [
    '<Intrinsic Name="z" Expression="(_MyDur._MyRep / (24 * 60 * 60 * 10000000ull)) + 719468"/>',
    '<Intrinsic Name="era" Expression="(z() &gt;= 0 ? z() : z() - 146096) / 146097"/>',
    '<Intrinsic Name="doe" Expression="(unsigned)(z() - era() * 146097)"/>',
    '<Intrinsic Name="yoe" Expression="(doe() - doe()/1460 + doe()/36524 - doe()/146096) / 365"/>',
    '<Intrinsic Name="doy" Expression="doe() - (365*yoe() + yoe()/4 - yoe()/100)"/>',
    '<Intrinsic Name="mp" Expression="(5*doy() + 2)/153"/>',
    '<Intrinsic Name="day" Expression="doy() - (153*mp()+2)/5 + 1"/>',
    '<Intrinsic Name="month" Expression="mp() &lt; 10 ? mp()+3 : mp()-9"/>',
    '<Intrinsic Name="year" Expression="((long long)yoe()) + era() * 400 + (month() &lt; 2)"/>',
  ].join("");
  const xml = type(declarations + display("{year(),d}-{month()/10,d}{month()%10,d}-{day()/10,d}{day()%10,d}"), "TimePoint");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.equal(result.diagnostics.some(({ code }) => code === "NV_INTRINSIC_LIMIT"), false);
  }
});

for (const [declarations, body, expected] of [
  ['<Intrinsic Name="self" Expression="self()"/>', "{self()}", "NV_INTRINSIC_RECURSION"],
  ['<Intrinsic Name="one" Expression="two()"/><Intrinsic Name="two" Expression="one()"/>', "{one()}", "NV_INTRINSIC_RECURSION"],
  ['<Intrinsic Name="get" Expression="value"/>', "{get(1)}", "NV_UNSUPPORTED_CALL"],
  ['<Intrinsic Name="get" Expression="value"/>', "{ptr-&gt;get()}", "NV_UNSUPPORTED_CALL"],
  ['<Intrinsic Name="bad" Expression="inferior()"/>', "{bad()}", "NV_UNSUPPORTED_CALL"],
  ['<Intrinsic Name="get" Expression="arg"><Parameter Type="int" Name="arg"/></Intrinsic>', "{get()}", "NV_UNSUPPORTED_CALL"],
  ['<Intrinsic Name="invalid-name" Expression="1"/>', "test", "NV_INTRINSIC"],
  ['<Intrinsic Name="get" Id="10"/>', "test", "NV_INTRINSIC"],
]) {
  test("rejects unsafe or unsupported intrinsic " + declarations, () => {
    const result = generate(type(declarations + display(body)));
    assert.equal(result.status, "failure");
    assert.ok(result.diagnostics.some(({ code }) => code === expected));
  });
}

test("intrinsic graph expansion has a static work limit", () => {
  const declarations = '<Intrinsic Name="f0" Expression="1"/>' + Array.from({ length: 10 }, (_, n) =>
    '<Intrinsic Name="f' + (n + 1) + '" Expression="f' + n + '() + f' + n + '()"/>').join("");
  const result = generate(type(declarations + display("{f10()}")));
  assert.equal(result.status, "failure");
  assert.ok(result.diagnostics.some(({ code }) => code === "NV_INTRINSIC_LIMIT"));
  const chain = '<Intrinsic Name="c0" Expression="1"/>' + Array.from({ length: 24 }, (_, n) =>
    '<Intrinsic Name="c' + (n + 1) + '" Expression="c' + n + '()"/>').join("");
  const deep = generate(type(chain + display("{c24()}")));
  assert.equal(deep.status, "failure");
  assert.ok(deep.diagnostics.some(({ code }) => code === "NV_INTRINSIC_LIMIT"));
});

test("rules with disjoint named views share a type without masking each other", () => {
  const xml = type(display("default"), "Wrapper", 'ExcludeView="debug;print"') +
    type(display("debug"), "Wrapper", 'IncludeView="debug"');
  const result = generate(xml, { view: "debug" });
  assert.equal(result.status, "success");
  assert.equal(result.coverage.limits.view, "debug");
  assert.match(result.code, /_DEFAULT_VIEW = "debug"/);
  assert.match(result.code, /lambda view: view in \("debug",\)/);
});
test("overlapping named view filters are still conflicts and malformed filters fail", () => {
  const a = type(display("a"), "Same", 'IncludeView="a;b"');
  const b = type(display("b"), "Same", 'IncludeView="b;c"');
  assert.ok(generate(a + b).diagnostics.some(({ code }) => code === "NV_TYPE_CONFLICT"));
  assert.ok(generate(type(display("a"), "Same", 'IncludeView="x;"')).diagnostics.some(({ code }) => code === "NV_VIEW"));
  assert.ok(generate(a, { view: "two words" }).diagnostics.some(({ code }) => code === "NV_OPTIONS"));
});
test("named views are supported on summary, flattened expansions and Item values", () => {
  const xml = type(display("{child,view(compact)}") +
    expand("<ExpandedItem>child,view(compact)</ExpandedItem>" + item("child,view(compact)")));
  const result = generate(xml);
  assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  assert.match(result.code, /_nested_summary\(.*"compact"/);
  assert.match(result.code, /yield from _expanded\(.*"compact"/);
  assert.match(result.code, /_formatted_item\(value, _member\(value, "child"\), "", None, "compact"/);
  const wrongView = generate(type(expand(item("child,view(bad view)"))));
  assert.ok(wrongView.diagnostics.some(({ code }) => code === "NV_VIEW"));
});
test("template partial specializations have precedence over an enclosing wildcard", () => {
  const specific = type(display("specific"), "Outer&lt;short,*&gt;");
  const general = type(display("general"), "Outer&lt;*&gt;");
  assert.equal(generate(general + specific).status, "success");
  const incomparable = type(display("another"), "Outer&lt;*,short&gt;");
  assert.equal(generate(specific + incomparable).status, "failure");
});
const custom = (text, attrs = "") => type(expand('<CustomListItems ' + attrs + '>' + text + '</CustomListItems>'));
test("custom loops respect Python's static block limit through conditional branches", () => {
  const loops = (count) => custom("<Loop>".repeat(count - 1) +
    '<If Condition="true"><Loop><Item>1</Item></Loop></If>' + "</Loop>".repeat(count - 1));
  for (const target of ["gdb", "lldb"]) {
    assert.equal(generate(loops(20), undefined, target).status, "success");
    const result = generate(loops(21), undefined, target);
    assert.equal(result.status, "failure");
    assert.ok(result.diagnostics.some(({ code, message }) => code === "NV_CUSTOM_LIST" && message.includes("20 nested loops")));
  }
});
for (const [text, attrs, diagnostic] of [
  ['<Exec>i = 10</Exec>', '', "NV_CUSTOM_LIST"],
  ['<Variable Name="i" InitialValue="0"/><Exec>object.field = i</Exec>', '', "NV_CUSTOM_LIST"],
  ['<Variable Name="i" InitialValue="0"/><Exec>i = field = 5</Exec>', '', "NV_EXPRESSION"],
  ['<Variable Name="i" InitialValue="0"/><Variable Name="p" InitialValue="&amp;i"/>', '', "NV_LOCAL_ADDRESS"],
  ['<Break/>', '', "NV_CUSTOM_LIST"],
  ['<Else><Item>1</Item></Else>', '', "NV_CUSTOM_LIST"],
  ['<If><Item>1</Item></If>', '', "NV_CUSTOM_LIST"],
  ['<Variable Name="v" InitialValue="0"/><Variable Name="v" InitialValue="1"/>', '', "NV_CUSTOM_LIST"],
  ['<Size>1</Size><Variable Name="v" InitialValue="2"/>', '', "NV_CUSTOM_LIST"],
  ['<Size>1</Size><Size>2</Size>', '', "NV_CUSTOM_LIST"],
  ['<Loop><Item>1</Item></Loop>', 'MaxItemsPerView="0"', "NV_CUSTOM_LIST"],
  ['<Loop><Continue/></Loop>', '', "NV_ELEMENT"],
]) {
  test("custom expansion rejects " + text.slice(0, 50), () => {
    const result = generate(custom(text, attrs));
    assert.equal(result.status, "failure");
    assert.ok(result.diagnostics.some(({ code }) => code === diagnostic), JSON.stringify(result.diagnostics));
  });
}
test("custom expansion emits structured flow and only local assignment", () => {
  const result = generate(custom('<Variable Name="i" InitialValue="0"/><Loop Condition="i &lt; 5">' +
    '<If Condition="i == 1"><Break/></If><Elseif Condition="i == 2"><Exec>i += 1</Exec></Elseif>' +
    '<Else><Item Name="i-{i}">i</Item><Exec>i++</Exec></Else></Loop>'));
  assert.equal(result.status, "success");
  assert.match(result.code, /while _truth/);
  assert.match(result.code, /_locals\[0\] = _assign_local/);
  assert.match(result.code, /yield ""\.join\(\("i-", _format/);
  assert.doesNotMatch(result.code, /\b(?:exec|eval|set_value|SetValueFromCString)\(/u);
});

test("formatted Item values preserve numeric expression types", () => {
  for (const format of ["g", "d", "e", "f"]) {
    const result = generate(type(expand(item(`value,${format}`)), "Probe", 'Optional="true"'));
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, new RegExp(`_format_child\\(value, _member\\(value, "value"\\), "${format}"\\)`));
    assert.match(result.code, new RegExp(`_item_format_type\\(_member_type\\(_layout_type\\(value\\), "value"\\), "${format}"\\)`));
  }
});
test("LLDB formatted floating-point children are built from target data", () => {
  const result = generate(type(expand(item("value,g"))), undefined, "lldb");
  assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  assert.match(result.code, /def _make_float\(/);
  assert.doesNotMatch(result.code, /SetValueFromCString/);
});
test("formatted Item values reject unsupported numeric formats and missing array lengths", () => {
  for (const text of ["value,x", "value,X", "value,o", "value,b", "value,bb", "value,array"]) {
    const result = generate(type(expand(item(text))));
    assert.equal(result.status, "failure", text);
    assert.ok(result.diagnostics.some(({ code }) => code === "NV_FORMAT"), text);
  }
});
test("formatted Item values accept enum, string and length-qualified array formats", () => {
  for (const text of ["value,en", "value,s8", "value,[3]s8", 'value,s', "(unsigned char *)pointer,4", "value,na", "(Value*)this,nd", "value,view(flags)"]) {
    const result = generate(type(expand(item(text))));
    assert.equal(result.status, "success", text + " " + JSON.stringify(result.diagnostics));
  }
});
test("formatted CustomListItems items are emitted with preserved types", () => {
  const result = generate(custom('<Item Name="value">field,g</Item>'));
  assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  assert.match(result.code, /yield "value", _format_child\(value, _member\(value, "field"\), "g"\)/);
});

test("LinkedListItems and TreeItems ValueNode support display names and views", () => {
  for (const target of ["gdb", "lldb"]) {
    const list = generate(type(expand(
      '<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer>' +
      '<ValueNode Name="[{value.id}]">value,view(compact)</ValueNode></LinkedListItems>'), "NamedList"), undefined, target);
    assert.equal(list.status, "success", JSON.stringify(list.diagnostics));
    assert.match(list.code, /_formatted_item\(value, _member\(node, "value"\), "", None, "compact", depth, label,/);
    assert.match(list.code, /lambda node: .*_member\(node, "value"\), "id"/);
    assert.match(list.code, /nodes = _Nodes\(_list_nodes\(/);
    assert.match(list.code, /lambda i: nodes.get\(i\)\[0\]/);

    const tree = generate(type(expand(
      '<TreeItems><HeadPointer>root</HeadPointer><LeftPointer>left</LeftPointer><RightPointer>right</RightPointer>' +
      '<ValueNode Name="[{key}]">_Myval,nd</ValueNode></TreeItems>'), "NamedTree"), undefined, target);
    assert.equal(tree.status, "success", JSON.stringify(tree.diagnostics));
    assert.match(tree.code, /_formatted_item\(value, _member\(node, "_Myval"\), "nd", None, None, depth, label,/);
    assert.match(tree.code, /lambda node: .*_member\(node, "key"\)/);
    assert.match(tree.code, /nodes = _Nodes\(_tree_nodes\(/);
    assert.match(tree.code, /lambda i: nodes.get\(i\)\[0\]/);
  }

  const length = generate(type(expand(
    '<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer>' +
    '<ValueNode>name,[len]s8</ValueNode></LinkedListItems>'), "NamedLength"));
  assert.equal(length.status, "success", JSON.stringify(length.diagnostics));
  assert.match(length.code, /_formatted_item\(value, _member\(node, "name"\), "s8", _integer\(_member\(node, "len"\)\)/);
});

test("ValueNode@Name participates in Optional layout validation", () => {
  const result = generate(type(expand(
    '<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer>' +
    '<ValueNode Name="{missing}">value</ValueNode></LinkedListItems>'), "NamedOptional", 'Optional="true"'));
  assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  const validation = /def _validate_0\(value, view, text\):\n([\s\S]*?)\n\n/.exec(result.code)?.[1] ?? "";
  assert.match(validation, /"missing"/);
});

test("LinkedListItems ValueNode rejects Condition", () => {
  const result = generate(type(expand(
    '<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer>' +
    '<ValueNode Condition="ok">value</ValueNode></LinkedListItems>'), "LinkedCondition"));
  assert.equal(result.status, "failure");
  assert.ok(result.diagnostics.some(({ code }) => code === "NV_ATTRIBUTE"), JSON.stringify(result.diagnostics));
});

test("IndexListItems ValueNode accepts item formats, lengths and views", () => {
  const formatted = generate(type(expand(
    "<IndexListItems><Size>n</Size><ValueNode>bits[$i],d</ValueNode></IndexListItems>"), "Bits", 'Optional="true"'));
  assert.equal(formatted.status, "success", JSON.stringify(formatted.diagnostics));
  assert.match(formatted.code, /_item_format_type\([^\n]+, "d"\)/);
  assert.match(formatted.code, /_format_child\(value, _index\(_member\(value, "bits"\), _integer\(_make_int\(value, i, /);
  assert.match(formatted.code, /"d"\)/);

  const viewed = generate(type(expand(
    "<IndexListItems><Size>n</Size><ValueNode>items[$i],view(compact)</ValueNode></IndexListItems>"), "Viewed"));
  assert.equal(viewed.status, "success", JSON.stringify(viewed.diagnostics));
  assert.match(viewed.code, /_formatted_item\(value, _index\(/);
  assert.match(viewed.code, /"compact", depth, "\[" \+ str\(i\) \+ "\]"/);
});

test("CustomListItems Item values preserve string, array and view formatting", () => {
  const result = generate(custom(
    '<Item Name="lit">&quot;hi&quot;,s8</Item>' +
    '<Item Name="bytes">(unsigned char *)data,2</Item>' +
    '<Item Name="viewed">child,view(compact)</Item>'));
  assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  assert.match(result.code, /_formatted_item\(value, _string_literal\(value, "hi"\), "s8"/);
  assert.match(result.code, /_formatted_item\(value, _cast\(value, "unsigned char \*", _member\(value, "data"\)\), "array", _integer\(_constant\(value, "2"\)\)/);
  assert.match(result.code, /_formatted_item\(value, _member\(value, "child"\), "", None, "compact"/);
});
test("floating-point expressions emit target arithmetic and numeric casts", () => {
  for (const target of ["gdb", "lldb"]) {
    const result = generate(type(display("{real * 2.0f + half / 2}") +
      expand(item("real &gt; 0 ? real : 0.0f,g")), "FloatProbe"), undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /_constant_float\(value, "2\.0f"\)/);
    assert.match(result.code, /_constant_float_type\(value, "0\.0f"\)/);
    assert.match(result.code, /_make_float\(/);
  }
  const unsignedCast = generate(type(expand(item("unsigned((real &lt; 0 ? 0 : real) * 255.5f)"))));
  assert.equal(unsignedCast.status, "success", JSON.stringify(unsignedCast.diagnostics));
  assert.match(unsignedCast.code, /_cast\(value, "unsigned int", /);
  for (const text of ["1.5l", "1.5L"]) {
    const result = generate(type(display(`{${text}}`)));
    assert.equal(result.status, "failure", text);
    assert.ok(result.diagnostics.some(({ code }) => code === "NV_EXCEPTION" || code === "NV_EXPRESSION"));
  }
});
test("long double casts report an explicit diagnostic", () => {
  for (const expression of ["*(long double*)ptr", "sizeof(long double)", "reinterpret_cast&lt;long double*&gt;(ptr)"]) {
    const result = generate(type(display(`{${expression}}`)));
    assert.equal(result.status, "failure", expression);
    assert.ok(result.diagnostics.some(({ code, message }) =>
      code === "NV_EXPRESSION" && /long double.*unsupported/i.test(message)), expression + " " +
      JSON.stringify(result.diagnostics));
  }
});
test("local bit reinterpretation supports only width-preserving scalar dereferences", () => {
  const xml = custom('<Variable Name="i" InitialValue="1"/>' +
    '<Variable Name="f" InitialValue="*(float *)&amp;i"/><Item Name="f">f,g</Item>');
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /_reinterpret_local\(value, _locals\[0\], "float"\)/);
    assert.match(result.code, /_reinterpret_local_type\(value, _local_layout\(_locals\[0\]\), "float"\)/);
  }
  for (const [text, expected] of [
    ['<Variable Name="i" InitialValue="1"/><Variable Name="p" InitialValue="&amp;i"/>', "NV_LOCAL_ADDRESS"],
    ['<Variable Name="i" InitialValue="1"/><Variable Name="p" InitialValue="(int *)&amp;i"/>', "NV_LOCAL_ADDRESS"],
    ['<Variable Name="i" InitialValue="1"/><Variable Name="f" InitialValue="*(int **)&amp;i"/>', "NV_LOCAL_ADDRESS"],
    ['<Variable Name="i" InitialValue="1"/><Variable Name="f" InitialValue="((float *)&amp;i)[0]"/>', "NV_LOCAL_ADDRESS"],
    ['<Variable Name="i" InitialValue="1"/><Variable Name="f" InitialValue="*(void *)&amp;i"/>', "NV_LOCAL_ADDRESS"],
    ['<Variable Name="i" InitialValue="1"/><Item Name="addr={&amp;i}">i</Item>', "NV_LOCAL_ADDRESS"],
  ]) {
    const result = generate(custom(text));
    assert.equal(result.status, "failure", text);
    assert.ok(result.diagnostics.some(({ code }) => code === expected), JSON.stringify(result.diagnostics));
  }
});

const synthetic = (body, attrs = 'Name="row 1"') => `<Synthetic ${attrs}>${body}</Synthetic>`;
test("Synthetic children expose summaries and nested expansions", () => {
  const xml = type(display("parent") + expand(
    synthetic(display("row [{x}]"), 'Name="row 1"') +
    synthetic("<Expand>" + item("x") + item("y") +
      synthetic(display("inner {x}"), 'Name="inner"') + "</Expand>", 'Name="nested"') +
    synthetic(display("hidden"), 'Name="guarded" Condition="x &gt; 0"') +
    synthetic(display("debug"), 'Name="viewer" IncludeView="debug"'),
  ), "SyntheticProbe", 'Optional="true"');
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /_make_synthetic\(value, depth, view, "row 1", "s1:t1", _synthetic_0_0_summary, None, budget\)/);
    assert.match(result.code, /def _synthetic_0_0_summary\(value, view=_DEFAULT_VIEW, depth=0\):/);
    assert.match(result.code, /def _synthetic_0_1_children\(value, depth, budget, view=_DEFAULT_VIEW\):/);
    assert.match(result.code, /def _synthetic_0_2_summary\(value, view=_DEFAULT_VIEW, depth=0\):/);
    assert.match(result.code, /_member_type\(_layout_type\(value\), "x"\)/);
  }
});
test("Synthetic names and children validate at the frontend", () => {
  for (const [wrapper, expected] of [
    [synthetic(display("row"), ""), "NV_ITEM_NAME"],
    [synthetic(display("row"), 'Name=""'), "NV_ITEM_NAME"],
    [synthetic(display("row"), 'Name="{x}"'), "NV_ITEM_NAME"],
    [synthetic("<Other/>"), "NV_ELEMENT"],
    [synthetic(display("row"), 'Name="row" Version="2"'), "NV_ATTRIBUTE"],
    [synthetic(synthetic(display("inner")), 'Name="outer"'), "NV_ELEMENT"],
    [synthetic(expand(synthetic(display("inner"), ""))), "NV_ITEM_NAME"],
  ]) {
    const result = generate(type(display("parent") + expand(wrapper)));
    assert.equal(result.status, "failure", expected);
    assert.ok(result.diagnostics.some(({ code }) => code === expected), JSON.stringify(result.diagnostics));
  }
});
test("SmartPointer declarations parse and validate declarative pointer metadata", () => {
  const xml = type('<SmartPointer Usage="Indexable" DefaultExpansion="false">ptr,na</SmartPointer>' +
    display("{*ptr}"), "Smart");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.ok(result.coverage.rules[0].supported.includes("SmartPointer"));
  }
  const invalidUsage = generate(type('<SmartPointer Usage="Full">ptr</SmartPointer>' + display("ok"), "BadUsage"));
  assert.equal(invalidUsage.status, "failure");
  assert.ok(invalidUsage.diagnostics.some(({ code }) => code === "NV_ATTRIBUTE_VALUE"));
  const invalidFormat = generate(type('<SmartPointer Usage="Minimal">ptr,x</SmartPointer>' + display("ok"), "BadFormat"));
  assert.equal(invalidFormat.status, "failure");
  assert.ok(invalidFormat.diagnostics.some(({ code }) => code === "NV_FORMAT"));
  const metadataOnly = generate(type('<SmartPointer Usage="Minimal">ptr</SmartPointer>', "Iterator"));
  assert.equal(metadataOnly.status, "success", JSON.stringify(metadataOnly.diagnostics));
});

test("SmartPointer emits default summary, string view, and expansion behavior", () => {
  const xml = [
    type('<SmartPointer Usage="Minimal">ptr,na</SmartPointer>', "Pointer"),
    type('<SmartPointer Usage="Indexable">text,su</SmartPointer>', "TextPointer"),
    type('<SmartPointer Usage="Minimal" DefaultExpansion="false">ptr</SmartPointer>', "NoExpand"),
  ].join("\n");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /def _smart_pointer_0\(value, view=_DEFAULT_VIEW\):/);
    assert.match(result.code, /return \(_member\(value, "ptr"\), "Minimal", True, True, False, None, None, None\)/);
    assert.match(result.code, /return \(_member\(value, "text"\), "Indexable", True, False, False, "su", None, None\)/);
    assert.match(result.code, /_rule_0 = \("s1:t1", _summary_0, _children_0,/);
    assert.match(result.code, /_rule_2 = \("s1:t3", _summary_2, None,/);
    assert.match(result.code, /def _summary_0\(value, view=_DEFAULT_VIEW, depth=0, text=False\):/);
    assert.match(result.code, /_smart_pointer_string_view\(value, _entry, view, depth\)/);
    assert.match(result.code, /_smart_pointer_display\(value, _entry, view, depth\)/);
    assert.match(result.code, /def _children_0\(value, depth, budget, view=_DEFAULT_VIEW\):/);
    assert.match(result.code, /yield from _smart_pointer_expand\(value, _entry, depth, budget, view\)/);
    assert.match(result.code, /yield _raw_expand\(value\)/);
    assert.match(result.code, /_smart_pointer_operand/);
  }
});

test("SmartPointer accepts string formats and optional guards", () => {
  for (const text of ["ptr,s", "ptr,s8b", "ptr,su", "ptr,s32b", "ptr,[n]su", "ptr,view(detail)"]) {
    const result = generate(type(`<SmartPointer Usage="Minimal">${text}</SmartPointer>` + display("ok"), "Smart"));
    assert.equal(result.status, "success", text + " " + JSON.stringify(result.diagnostics));
  }
  const guarded = generate(type('<SmartPointer Optional="true">missing</SmartPointer>' +
    '<SmartPointer Usage="Indexable" Condition="ready">ptr</SmartPointer>' + display("{*ptr}"), "Guarded"));
  assert.equal(guarded.status, "success", JSON.stringify(guarded.diagnostics));
  assert.match(guarded.code, /_try_layout\(lambda: \(_member\(value, "missing"\), "Minimal"/);
  assert.match(guarded.code, /if _truth\(_member\(value, "ready"\)\):/);
});

test("partial mode tracks SmartPointer default visualization dependencies", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type('<SmartPointer Usage="Minimal">ptr,na</SmartPointer>', "PointerDefaultNa"),
    type('<SmartPointer Usage="Minimal">ptr</SmartPointer>' + display("ok"), "PointerDisplayExpansion"),
    type('<SmartPointer Usage="Indexable">ptr</SmartPointer>' + expand(""), "AddressOnly"),
    type('<SmartPointer Usage="Minimal" DefaultExpansion="false">ptr</SmartPointer>', "NoExpand"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted", "accepted"]);
  assert.ok(result.coverage.rules[1].diagnostics.some(({ code, severity }) =>
    code === "NV_DEPENDENCY" && severity === "warning"));
});

test("partial dependency analysis uses view visibility and known scalar casts", () => {
  const xml = [
    type(display("{unsupported()}"), "Child", 'IncludeView="debug"'),
    type(display("{child}"), "ParentOther", 'IncludeView="brief"'),
    type(display("{child,view(debug)}"), "ParentExplicit", 'IncludeView="parentview"'),
    type(expand("<ExpandedItem>child</ExpandedItem>"), "ExpandedOther", 'IncludeView="brief"'),
    type(expand("<ExpandedItem>child,view(debug)</ExpandedItem>"), "ExpandedExplicit", 'IncludeView="expandedview"'),
    type(expand(synthetic(display("{child}"), 'Name="row"')), "SyntheticOther", 'IncludeView="syntheticother"'),
    type(expand(synthetic(display("{child,view(debug)}"), 'Name="row"')), "SyntheticExplicit", 'IncludeView="syntheticview"'),
    type(display("{*(int *)ptr}"), "KnownScalar"),
  ].join("\n");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, { mode: "partial" }, target);
    assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
    assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
      ["skipped", "accepted", "accepted", "accepted", "accepted", "accepted", "accepted", "accepted"]);
  }
});

test("partial dependency facts filter owner and declared-rule cast targets", () => {
  const xml = [
    type(display("{bad()}"), "Excluded"),
    type(display("ok") + expand(""), "Unrelated"),
    type(display("{this,view(detail)na}"), "Owner", 'IncludeView="detail"'),
    type(display("{*this,view(detail)na}"), "OwnerDeref", 'IncludeView="detail"'),
    type(display("{*(Unrelated*)this}"), "CastDeclared"),
    type(display("{*(Excluded*)this}"), "CastToExcluded"),
    type(display("{*(Alias*)this}"), "AliasCast"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted", "accepted", "accepted", "accepted"]);
  assert.ok(result.coverage.rules[5].diagnostics.some(({ code, severity }) =>
    code === "NV_DEPENDENCY" && severity === "warning"));
});

test("partial dependency facts use definitely evaluated conditions and pointer contexts", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type(display("{other}", 'Condition="!(other &amp;&amp; value)"'), "ConditionLeft"),
    type(display("{value}", 'Condition="!(other &amp;&amp; value)"'), "ConditionRight"),
    type(display("{ptr}") + expand("<ArrayItems><Size>0</Size><ValuePointer>ptr</ValuePointer></ArrayItems>"), "PointerProof"),
    type(expand(synthetic(display("{flag}"), 'Name="s" Condition="flag != 0"')), "SyntheticProof"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted", "accepted"]);
});

test("condition scalar proofs stay scoped to guarded sites and inherit through guards", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type(display("{flag}") + expand(synthetic(display("row"), 'Name="s" Condition="flag != 0"')), "SyntheticLeak"),
    type(expand(synthetic(display("{flag}"), 'Name="s" Condition="flag != 0"')), "SyntheticInherited"),
    type(display("{x}", 'Condition="x" IncludeView="debug"') + display("{x}"), "ScopedCondition"),
  ].join("\n");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, { mode: "partial" }, target);
    assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
    assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
      ["skipped", "accepted", "accepted", "accepted"]);
  }
});

test("undeclared template argument aliases keep cast target dependencies", () => {
  const xml = [
    type(display("{bad()}"), "Wrapper&lt;Special&gt;", 'IncludeView="main"'),
    type(display("ok"), "Wrapper&lt;*&gt;", 'IncludeView="helper"'),
    type(display("{*(Wrapper&lt;Alias&gt;*)this}"), "AliasArgCast"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted"]);
  assert.ok(result.coverage.rules[2].diagnostics.some(({ code, severity }) =>
    code === "NV_DEPENDENCY" && severity === "warning"));
});

test("fact-based dependency warnings recheck targets and report why", () => {
  const xml = [
    type(display("{bad()}"), "Leaf"),
    type(display("{*(Target*)this}"), "Wrapper"),
    type(display("{child}"), "Target"),
    type(display("{*(Leaf*)this}"), "Direct"),
    type(display("ok") + expand(""), "Keep"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted", "accepted"]);
  const direct = result.coverage.rules.find((rule) => rule.type === "Direct");
  assert.match(direct.diagnostics[0].message, /Leaf/);
  assert.match(direct.diagnostics[0].message, /Nested visualization may fall back to raw display for an excluded type rule/);
  assert.match(direct.diagnostics[0].message, /"kind":"unary"/);
  assert.equal(direct.diagnostics[0].severity, "warning");
});

test("partial dependency facts cover formatted IndexList and list/tree ValueNodes", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type(expand("<IndexListItems><Size>n</Size><ValueNode>child,view(compact)</ValueNode></IndexListItems>"), "IndexView"),
    type(expand('<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer>' +
      '<ValueNode Name="[{child}]">value</ValueNode></LinkedListItems>'), "ListName"),
    type(expand('<TreeItems><HeadPointer>root</HeadPointer><LeftPointer>left</LeftPointer><RightPointer>right</RightPointer>' +
      '<ValueNode>child,na</ValueNode></TreeItems>'), "TreeNoAddress"),
    type(display("ok") + expand(""), "Keep"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted", "accepted"]);
});

test("partial dependency facts mark formatted ValueNode lengths scalar", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type(display("{n}") + expand("<IndexListItems><Size>count</Size><ValueNode>bits[$i],[n]s8</ValueNode></IndexListItems>"), "IndexLength"),
    type(display("{n}") + expand('<LinkedListItems><HeadPointer>head</HeadPointer><NextPointer>next</NextPointer>' +
      '<ValueNode>name,[n]s8</ValueNode></LinkedListItems>'), "ListLength"),
    type(display("ok") + expand(""), "Keep"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted"]);
});

test("partial dependency facts cover Item views, na, nd and CustomList yield names", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type(expand(item("child,view(compact)")), "ItemView"),
    type(expand(item("child,na")), "ItemNoAddress"),
    type(expand('<CustomListItems><Item Name="n-{child}">1</Item></CustomListItems>'), "YieldName"),
    type(expand('<CustomListItems><Variable Name="i" InitialValue="0"/><Item Name="{i}">1</Item></CustomListItems>'), "YieldLocal"),
    type(display("ok") + expand(""), "Keep"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted", "accepted", "accepted"]);
});

test("partial dependency facts do not treat address-of operands or yield names as scalar", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type(display("{other}") + expand("<ArrayItems><Size>1</Size><ValuePointer>&amp;other</ValuePointer></ArrayItems>"), "AddressPointer"),
    type(display("ok") + expand(""), "Keep"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted"]);
});

test("partial mode treats expressions used as integer sizes as scalar", () => {
  const xml = [
    type(display("{bad()}"), "Child"),
    type(display("{count, view(default)na}"), "Unknown"),
    type(display("{count}") + expand("<ArrayItems><Size>count</Size><ValuePointer>ptr</ValuePointer></ArrayItems>"), "Sized"),
    type(expand("<ArrayItems><Size>count</Size><ValuePointer>ptr</ValuePointer></ArrayItems>"), "SizedOnly"),
  ].join("\n");
  const result = generate(xml, { mode: "partial" });
  assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
  assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
    ["skipped", "accepted", "accepted", "accepted"]);
});

test("selection fallbacks emit warnings while keeping generic rules", () => {
  const xml = [
    type(display("{bad()}"), "Thing", 'Priority="High" ExcludeView="debug"'),
    type(display("fallback"), "Thing", 'Priority="Low"'),
    type(display("{child,view(debug)}"), "Nested"),
    type(display("independent"), "Independent"),
  ].join("\n");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, { mode: "partial" }, target);
    assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
    assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
      ["skipped", "accepted", "accepted", "accepted"]);
  }
});

test("partial mode tracks nested visualization dependencies inside Synthetic children", () => {
  const xml = [
    type(display("{unsupported()}"), "Child"),
    type(expand(synthetic(display("{child}"), 'Name="row"')), "ParentDisplay"),
    type(expand(synthetic("<Expand><ExpandedItem>child</ExpandedItem></Expand>", 'Name="nested"')), "ParentExpanded"),
    type(expand(synthetic(display("{count,d}"), 'Name="scalar"')), "ScalarOnly"),
  ].join("\n");
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, { mode: "partial" }, target);
    assert.equal(result.status, "partial", JSON.stringify(result.diagnostics));
    assert.deepEqual(result.coverage.rules.map((rule) => rule.status),
      ["skipped", "accepted", "accepted", "accepted"]);
    for (const index of [1, 2]) {
      assert.ok(result.coverage.rules[index].diagnostics.some(({ code, severity }) =>
        code === "NV_DEPENDENCY" && severity === "warning"));
    }
  }
});
test("Synthetic display checks participate in Optional layout validation", () => {
  const xml = type(display("parent") + expand(synthetic(display("{missing}"), 'Name="row"')),
    "Probe", 'Optional="true"');
  const result = generate(xml);
  assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
  assert.match(result.code, /def _validate_0\(value, view, text\):/);
  assert.match(result.code, /_member_type\(_layout_type\(value\), "missing"\)/);
  const unreachable = generate(type(display("parent") +
    expand(synthetic(display("ok") + display("{missing}"), 'Name="row"')), "Probe", 'Optional="true"'));
  assert.equal(unreachable.status, "success", JSON.stringify(unreachable.diagnostics));
  assert.doesNotMatch(unreachable.code, /"missing"/);
});

test("string view is emitted as a text projection and validated independently", () => {
  const xml = type(display("regular") + "<StringView>text,[length]s8</StringView>");
  const result = generate(xml, { stringView: true }, "lldb");
  assert.equal(result.status, "success");
  assert.match(result.code, /_STRING_VIEW = True/);
  assert.match(result.code, /"s8b", _integer/);
  assert.ok(generate(xml, { stringView: "yes" }).diagnostics.some(({ code }) => code === "NV_OPTIONS"));
});

test("StringView accepts no-address modifiers and length-qualified array formats", () => {
  for (const text of ["text,na", "text,nd", "text,[length]na"]) {
    const result = generate(type(display("regular") + `<StringView>${text}</StringView>`));
    assert.equal(result.status, "success", text + " " + JSON.stringify(result.diagnostics));
    assert.match(result.code, /"s8b"/, text);
  }
  const intrinsic = generate(type(display("regular") +
    '<Intrinsic Name="data" Expression="ptr"/><Intrinsic Name="size" Expression="len"/>' +
    "<StringView>data(),[size()]na</StringView>"));
  assert.equal(intrinsic.status, "success", JSON.stringify(intrinsic.diagnostics));
  assert.match(intrinsic.code, /"s8b"/);
});

test("named casts and void comma conditions parse and generate", () => {
  for (const [text, type] of [
    ["reinterpret_cast<$T1 *>(_Ptr)", "$T1 *"],
    ["reinterpret_cast<char*>(_Ptr) - 16", "char *"],
    ["static_cast<unsigned int>(x)", "unsigned int"],
    ["const_cast<char *>(ptr)", "char *"],
  ]) {
    const parsed = parseExpression(text);
    if (text.startsWith("reinterpret_cast<char*>(_Ptr) -")) {
      assert.equal(parsed.expression.kind, "binary", text);
      assert.equal(parsed.expression.left.kind, "cast", text);
      assert.equal(parsed.expression.left.type, type, text);
    } else {
      assert.equal(parsed.expression.kind, "cast", text);
      assert.equal(parsed.expression.type, type, text);
    }
  }
  const xml = type(display("comma", 'Condition="(void)((_Mybase *)this)->_Myfirst._Val, true"'));
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /if _truth\(_sequence\(/);
    const validated = generate(type(display("comma",
      'Optional="true" Condition="(void)((_Mybase *)this)->_Myfirst._Val, true"')), undefined, target);
    assert.equal(validated.status, "success", JSON.stringify(validated.diagnostics));
    assert.match(validated.code, /_logical_type\(value, _sequence_type\(/);
  }
});

test("parameterized Intrinsic type queries pass call argument counts", () => {
  const declarations = '<Intrinsic Name="add" Expression="left + right">' +
    '<Parameter Type="int" Name="left"/><Parameter Type="int" Name="right"/></Intrinsic>';
  const xml = type(declarations + display("{add(value, 2)}"), "OptionalIntrinsic", 'Optional="true"');
  for (const target of ["gdb", "lldb"]) {
    const result = generate(xml, undefined, target);
    assert.equal(result.status, "success", JSON.stringify(result.diagnostics));
    assert.match(result.code, /_intrinsic_s1_t1_0_type\(value, .+, .+\)/);
    assert.doesNotMatch(result.code, /_intrinsic_s1_t1_0_type\(value\)/);
  }
});

test("intrinsic arguments still validate local addresses", () => {
  const declarations = '<Intrinsic Name="id" Expression="arg"><Parameter Type="int" Name="arg"/></Intrinsic>';
  const custom = generate(type(declarations + expand(
    '<CustomListItems><Variable Name="v" InitialValue="1"/><Item Name="x">id(&amp;v)</Item></CustomListItems>'),
  "IntrinsicLocal"));
  assert.equal(custom.status, "failure");
  assert.ok(custom.diagnostics.some(({ code }) => code === "NV_LOCAL_ADDRESS"));

  const nested = generate(type(
    '<Intrinsic Name="id" Expression="arg"><Parameter Type="int" Name="arg"/></Intrinsic>' +
    '<Intrinsic Name="wrap" Expression="id(&amp;arg)"><Parameter Type="int" Name="arg"/></Intrinsic>' +
    display("{wrap(value)}"), "IntrinsicParameterLocal"));
  assert.equal(nested.status, "failure");
  assert.ok(nested.diagnostics.some(({ code }) => code === "NV_LOCAL_ADDRESS"));
});

test("qualified, const, alias and template cast types parse", () => {
  const casts = [
    ["(const char*)data", "const char *"],
    ["(value_type*)begin", "value_type *"],
    ["(llvm::ArrayType*)p", "llvm::ArrayType *"],
    ["(llvm::Use**)p", "llvm::Use * *"],
    ["(llvm::ArrayRef<clang::TemplateArgument> *)p", "llvm::ArrayRef<clang::TemplateArgument> *"],
    ["reinterpret_cast<Outer<Inner<int>>>(p)", "Outer<Inner<int>>"],
    ["(storage_type *)buffer", "storage_type *"],
    ["(MapEntryTy**)table", "MapEntryTy * *"],
    ["(llvm::ISD::NodeType)this->NodeType", "llvm::ISD::NodeType"],
  ];
  for (const [text, type] of casts) {
    const parsed = parseExpression(text);
    assert.equal(parsed.expression.kind, "cast", text);
    assert.equal(parsed.expression.type, type, text);
  }
  for (const [text, type] of [
    ["sizeof(llvm::ArrayRef<clang::TemplateArgument>)", "llvm::ArrayRef<clang::TemplateArgument>"],
    ["sizeof(Outer<Inner<int>>)", "Outer<Inner<int>>"],
    ["sizeof(const unsigned char *)", "const unsigned char *"],
    ["sizeof(MyType)", "MyType"],
  ]) {
    const parsed = parseExpression(text);
    assert.deepEqual(parsed.expression, { kind: "sizeof", type }, text);
  }
});

test("type pattern overlap and subset handle argument packs", () => {
  assert.equal(overlaps(parseTypePattern("A<*,int>"), parseTypePattern("A<int>")), false);
  assert.equal(overlaps(parseTypePattern("A<*>"), parseTypePattern("A<int,float>")), true);
  assert.equal(subset(parseTypePattern("A<int>"), parseTypePattern("A<*>")), true);
  assert.equal(subset(parseTypePattern("A<*,int>"), parseTypePattern("A<*>")), true);
  assert.equal(subset(parseTypePattern("A<*>"), parseTypePattern("A<int>")), false);
  assert.equal(subset(parseTypePattern("A<int,float>"), parseTypePattern("A<*,int>")), false);
});

test("template parameters, nested enum scopes and string literals parse", () => {
  assert.deepEqual(parseExpression("$T2").expression, { kind: "template", index: 2 });
  assert.deepEqual(parseExpression("$T6::IntMask").expression,
    { kind: "enumerator", scope: "$T6", name: "IntMask" });
  assert.deepEqual(parseExpression("$T2::InfoTy::IntMask").expression,
    { kind: "enumerator", scope: "$T2::InfoTy", name: "IntMask" });
  assert.deepEqual(parseExpression('"$T4",s8b'), {
    expression: { kind: "string", text: "$T4" }, format: "s8b",
  });
  assert.deepEqual(parseExpression('"a\\n\\"b",sb').expression, { kind: "string", text: 'a\n"b' });
  const nested = parseExpression("($T1)(*(intptr_t *)Value.Data & $T6::PointerBitMask)");
  assert.equal(nested.expression.kind, "cast");
  assert.equal(nested.expression.type, "$T1");
});

test("combined no-address, no-derived and view format modifiers parse", () => {
  assert.deepEqual(parseExpression("(TypeDecl *)this,view(cpp)nand"), {
    expression: { kind: "cast", type: "TypeDecl *", object: { kind: "identifier", name: "this" } },
    view: "cpp", noAddress: true, noDerived: true,
  });
  assert.deepEqual(parseExpression("BufferPtr,nasb"), {
    expression: { kind: "identifier", name: "BufferPtr" }, format: "sb", noAddress: true,
  });
  assert.deepEqual(parseExpression("ExplicitSpec,view(int)en"), {
    expression: { kind: "identifier", name: "ExplicitSpec" }, format: "en", view: "int",
  });
  assert.deepEqual(parseExpression("value,nand").noAddress, true);
  assert.deepEqual(parseExpression("StoredNameKind(Ptr & PtrMask),en").expression, {
    kind: "cast", type: "StoredNameKind",
    object: { kind: "binary", operator: "&", left: { kind: "identifier", name: "Ptr" },
      right: { kind: "identifier", name: "PtrMask" } },
  });
  const generated = generate(type(display("{BufferPtr,nasb}") + expand(item("BufferPtr,nasb"))));
  assert.equal(generated.status, "success", JSON.stringify(generated.diagnostics));
});

test("bare numeric lengths qualify array expressions", () => {
  const parsed = parseExpression("(unsigned char *)Value.buffer,1");
  assert.equal(parsed.expression.kind, "cast");
  assert.equal(parsed.expression.type, "unsigned char *");
  assert.deepEqual(parsed.length, { kind: "integer", text: "1" });
  assert.equal(parsed.format, "array");
  assert.deepEqual(parseExpression("data,0x10").length, { kind: "integer", text: "0x10" });
  assert.deepEqual(parseExpression("data,0b10").length, { kind: "integer", text: "0b10" });
  for (const text of ["data,08", "data,1LLUu"]) {
    assert.throws(() => parseExpression(text), (error) => error.code === "NV_EXPRESSION", text);
  }
});

test("length-qualified no-address and no-derived modifiers default to arrays", () => {
  const length = { kind: "identifier", name: "size" };
  assert.deepEqual(parseExpression("data,[size]na"), {
    expression: { kind: "identifier", name: "data" }, format: "array", length, noAddress: true,
  });
  assert.deepEqual(parseExpression("data,[size]nd"), {
    expression: { kind: "identifier", name: "data" }, format: "array", length, noDerived: true,
  });
  assert.deepEqual(parseExpression("data,[size]nand"), {
    expression: { kind: "identifier", name: "data" }, format: "array", length, noAddress: true, noDerived: true,
  });
});

test("Item and display values accept string formats, raw lengths and view modifiers", () => {
  for (const text of [
    "this+1,s", '"$T4",s8b', "(unsigned char *)Value.buffer,1",
    "this,view(flags)na", "(Value*)this,nd", "Decl,view(name)nd",
  ]) {
    const result = generate(type(expand(item(text))));
    assert.equal(result.status, "success", text + " " + JSON.stringify(result.diagnostics));
  }
  const displayForm = generate(type(display("{Decl,view(name)nd}") +
    display('{" ",sb}') + display("{(unsigned char *)Value.buffer,1}")));
  assert.equal(displayForm.status, "success", JSON.stringify(displayForm.diagnostics));
});
