export function corpusCases(project, stringView) {
  if (project === "glm") return [
    { variable: "float_vector1", summary: "[0.123457]", children: [["x", "float", "0.123457"]] },
    { variable: "double_vector1", summary: "[0.123457]", children: [["x", "double", "0.123457"]] },
    { variable: "int_vector1", summary: "[42]", children: [["x", "int", "42"]] },
    { variable: "bool_vector1", summary: "[1]", children: [["x", "bool", "true"]] },
    { variable: "bool_vector2", summary: "[0 1]", children: [["x", "bool", "false"], ["y", "bool", "true"]] },
    { variable: "bool_vector3", summary: "[1 0 1]", children: [
      ["x", "bool", "true"], ["y", "bool", "false"], ["z", "bool", "true"],
    ] },
    { variable: "bool_vector4", summary: "[0 1 0 1]", children: [
      ["x", "bool", "false"], ["y", "bool", "true"], ["z", "bool", "false"], ["w", "bool", "true"],
    ] },
  ];
  if (project === "nlohmann-json") return [
    { variable: "json_null", summary: "null", children: [] },
    { variable: "json_bool", summary: "true", children: [] },
    { variable: "json_integer", summary: "-42", children: [] },
  ];
  if (project === "llvm") return [
    { variable: "empty", summary: "[]", children: [["[size]", "unsigned long", "0"]] },
    { variable: "single", summary: "[7]", children: [["[size]", "unsigned long", "1"], ["[0]", "int", "7"]] },
    { variable: "many", summary: "5 elements", children: [
      ["[size]", "unsigned long", "5"], ...[7, 8, 9, 10, 11].map((value, index) => [`[${index}]`, "int", String(value)]),
    ] },
    { variable: "empty_ref", summary: stringView ? null : '""', children: [["[size]", "unsigned long", "0"]] },
    { variable: "short_ref", summary: stringView ? "nat" : '"nat"', children: [
      ["[size]", "unsigned long", "3"], ["[0]", "char", "110"], ["[1]", "char", "97"], ["[2]", "char", "116"],
    ] },
    { variable: "binary_ref", summary: stringView ? "a\\0b" : '"a\\u0000b"', children: [
      ["[size]", "unsigned long", "3"], ["[0]", "char", "97"], ["[1]", "char", "0"], ["[2]", "char", "98"],
    ] },
  ];
  throw Error(`No runtime fixture for ${project}`);
}
