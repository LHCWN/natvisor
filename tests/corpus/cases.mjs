const child = (name, value, type = "int") => [name, type, String(value)];
const indexed = (values) => values.map((value, index) => child(`[${index}]`, value));
const syntheticChild = (name, summary, children = []) =>
  [name, "synthetic", summary, ...(children.length ? [children] : [])];
const scenario = (variable, summary, children = [], extra = {}) => ({ variable, summary, children, ...extra });

export function corpusCases(project, stringView, live = false, view = "") {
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
  if (project === "clang") {
    const canonical = (name, type) => [name, type, null];
    const kind = (value) => child("Kind", value, "clang::BuiltinType::Kind");
    const flags = (pattern) => syntheticChild("Flags", pattern);
    const typeClass = (value) => child("TypeClass", value, "clang::Type::TypeClass");
    if (view === "cmn") return [
      scenario("type_builtin", "BuiltinType", [
        typeClass(1), flags(/No TypeBits set beyond TypeClass/), canonical("Canonical", "clang::QualType"),
      ]),
      scenario("type_pointer", "PointerType", [
        typeClass(2), flags(/No TypeBits set beyond TypeClass/), canonical("Canonical", "clang::QualType"),
      ]),
      scenario("type_constant_array", "ConstantArrayType", [
        typeClass(3), flags(/No TypeBits set beyond TypeClass/), canonical("Canonical", "clang::QualType"),
      ]),
      scenario("type_record", "RecordType", [
        typeClass(4), flags(/No TypeBits set beyond TypeClass/), canonical("Canonical", "clang::QualType"),
      ]),
      scenario("type_cached", "BuiltinType", [
        typeClass(1), flags(/CachedLinkage: External FromAST/), canonical("Canonical", "clang::QualType"),
      ]),
    ];
    if (view === "flags") return [
      scenario("type_builtin", /No TypeBits set beyond TypeClass/, [kind(1)], { summaryRegex: true }),
      scenario("type_cached", "CachedLinkage: External FromAST", [kind(17)]),
    ];
    return [
      scenario("type_builtin", "BuiltinType  {bool}", [kind(1)]),
      scenario("type_pointer", /^PointerType  \{0x[0-9a-f]+ int \*\}$/, [
        canonical("PointeeType", "clang::QualType"),
        typeClass(2),
        flags(/No TypeBits set beyond TypeClass/),
        canonical("Canonical", "clang::QualType"),
      ], { summaryRegex: true }),
      scenario("type_constant_array", /^ConstantArrayType  \{0x[0-9a-f]+ int\[4\]\}$/, [
        child("Size", 4, "unsigned long long"),
        canonical("ElementType", "clang::QualType"),
      ], { summaryRegex: true }),
      scenario("type_record", "RecordType  {struct Widget}", [
        canonical("TagType", "clang::TagType"),
      ]),
      scenario("type_cached", "BuiltinType  {long}", [kind(17)]),
      scenario("declarator_decl", /^0x[0-9a-f]+ 0x[0-9a-f]+ int arr0x[0-9a-f]+ \[4\]$/, [
        canonical("Name", "clang::DeclarationName"),
        canonical("DeclType", "clang::QualType"),
      ], { summaryRegex: true }),
      scenario("tag_decl", "struct Widget", [
        child("DeclKind", 1, "clang::Decl::Kind"),
        syntheticChild("Members", null, [
          ["[0]", "aggregate", /^Field \{0x[0-9a-f]+ 0x[0-9a-f]+ int arr0x[0-9a-f]+ \[4\]\}$/],
        ]),
      ]),
      scenario("parsed_argument", /Template template argument:\s+0x0/, [
        child("Kind", 2, "clang::ParsedTemplateArgument::KindType"),
        ["Arg", "clang::TemplateName *", /^0x[0-9a-f]+(?: <[^>]+>)?$/],
      ], { summaryRegex: true }),
    ];
  }
  if (project === "microsoft-stl") {
    if (view !== "simple") throw Error("microsoft-stl runtime fixture requires NATVISOR_VIEW=simple");
    return [
      { variable: "msvc_vector", summary: "{ size=3 }", children: indexed([11, 22, 33]) },
      { variable: "msvc_array", summary: "{ size=3 }", children: indexed([4, 5, 6]) },
      { variable: "msvc_optional", summary: "42", children: [child("value", 42)] },
      { variable: "msvc_optional_empty", summary: "nullopt", children: [] },
      { variable: "msvc_pair", summary: "(11, 22)", children: [child("first", 11), child("second", 22)] },
      { variable: "msvc_list", summary: "{ size=2 }", children: indexed([10, 20]) },
      { variable: "msvc_map", summary: "{ size=2 }", children: [
        syntheticChild("[1]", "10"), syntheticChild("[2]", "20"),
      ] },
      { variable: "msvc_unique_ptr", summary: "unique_ptr 42", children: [], ignoreChildren: true },
      { variable: "msvc_unique_ptr_empty", summary: "empty", children: [], ignoreChildren: true },
      { variable: "msvc_shared_ptr", summary: /^shared_ptr 43 \[1 strong ref, 1 weak ref\]/, children: [],
        summaryRegex: true, ignoreChildren: true },
      { variable: "msvc_shared_ptr_empty", summary: "empty", children: [], ignoreChildren: true },
      { variable: "msvc_weak_ptr", summary: /^weak_ptr 43 \[1 strong ref, 1 weak ref\]/, children: [],
        summaryRegex: true, ignoreChildren: true },
      { variable: "msvc_weak_ptr_empty", summary: "empty", children: [], ignoreChildren: true },
      { variable: "msvc_vector_iterator", summary: "22", children: [], ignoreChildren: true },
      { variable: "msvc_list_iterator", summary: "10", children: [], ignoreChildren: true },
    ];
  }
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
      { variable: "expected_value", summary: /unknown member buffer/, children: [], summaryRegex: true },
      { variable: "expected_error", summary: "Error", children: [] },
      { variable: "pointer_union", summary: /unknown member Value/, children: [], summaryRegex: true },
      { variable: "probe_function", deref: true, summary: '"fn" 0 0 0 0', children: [], ignoreChildren: true },
      { variable: "probe_argument", deref: true, summary: '$(Type) 12 "arg" 0', children: [
        ["Operands", "llvm::User *", /^0x[0-9a-f]+$/],
      ] },
      { variable: "probe_add", deref: true, summary: '"add"', children: [
        ["[User]", "synthetic", /^0x[0-9a-f]+ \$\(Type\) 12 "sum" 0$/],
      ] },
      { variable: "probe_ret", deref: true, summary: '"ret"', children: [
        ["[User]", "synthetic", /^0x[0-9a-f]+ \$\(Type\) 7 anon 0$/],
      ] },
    ] : []),
  ];
  throw Error(`No runtime fixture for ${project}`);
}
