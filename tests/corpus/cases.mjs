export function corpusCases(project, stringView, live = false) {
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
    { variable: "float_vector2", summary: "[3 4]", children: [
      ["[len]", "float", "5"], ["x", "float", "3"], ["y", "float", "4"],
    ] },
    { variable: "float_vector2_zero", summary: "[0 0]", children: [
      ["[len]", "float", "0"], ["x", "float", "0"], ["y", "float", "0"],
    ] },
    { variable: "float_vector3", summary: "[1 0.5 0.25]", children: [
      ["[len]", "float", "1.14564"],
      ["[rgba]", "synthetic", "\n          \n          #FF7F3FFF\n        "],
      ["x", "float", "1"], ["y", "float", "0.5"], ["z", "float", "0.25"],
    ] },
    { variable: "double_vector2", summary: "[3 4]", children: [
      ["[len]", "double", "5"], ["x", "double", "3"], ["y", "double", "4"],
    ] },
    { variable: "float_quaternion", summary: "1 + 2i + 3j + 4k", children: [
      ["[len]", "float", "5.47723"], ["x", "float", "2"], ["y", "float", "3"], ["z", "float", "4"], ["w", "float", "1"],
    ] },
    { variable: "float_matrix", summary: "[[1 3] [2 4]]", children: [
      ["row 1", "synthetic", "[1 2]"],
      ["row 2", "synthetic", "[3 4]"],
      ["columns", "synthetic", null, [
        ["col 1", "aggregate", "[1 3]"],
        ["col 2", "aggregate", "[2 4]"],
      ]],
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
    ...(live ? [
      { variable: "small_vector", summary: "[1, 2]", children: [
        ["[size]", "unsigned int", "2"], ["[capacity]", "unsigned int", "4"],
        ["[0]", "int", "1"], ["[1]", "int", "2"],
      ] },
      { variable: "small_string", summary: stringView ? "abc" : '"abc"', children: [
        ["[size]", "unsigned long", "3"], ["[capacity]", "unsigned long", "8"],
        ["[0]", "char", "97"], ["[1]", "char", "98"], ["[2]", "char", "99"],
      ] },
      { variable: "pointer_int_pair", summary: "3: 0x0 [2]", children: [
        ["[ptr]", "int *", "0x0"], ["[int]", "unsigned long", "2"],
      ] },
    ] : []),
  ];
  throw Error(`No runtime fixture for ${project}`);
}
