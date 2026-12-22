"""Read registered visualizers using GDB's normal API."""
import gdb
import itertools
import json
import re
import sys


def type_name(value):
    name = str(value.type.strip_typedefs().unqualified())
    return re.sub(r"\s+>", ">", name)


def describe(name, value, depth=0):
    visualizer = gdb.default_visualizer(value)
    if getattr(visualizer, "_natvisor_synthetic", False):
        summary = visualizer.to_string() or None
        children = []
        if depth < 4:
            for child_name, child in visualizer.children():
                children.append(describe(child_name, child, depth + 1))
        return [name, "synthetic", summary] + ([children] if children else [])
    tp = value.type.strip_typedefs()
    if tp.code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION, gdb.TYPE_CODE_ARRAY):
        if depth > 0:
            nested = gdb.default_visualizer(value)
            return [name, "aggregate", nested.to_string() if nested is not None else None]
        text = None
    elif tp.code == gdb.TYPE_CODE_BOOL:
        text = "true" if int(value) else "false"
    elif tp.code in (gdb.TYPE_CODE_INT, gdb.TYPE_CODE_CHAR, gdb.TYPE_CODE_ENUM):
        text = str(int(value))
    elif tp.code == gdb.TYPE_CODE_FLT:
        text = format(float(value), "g")
    else:
        text = value.format_string(raw=True)
    return [name, type_name(value), text]


def probe(case):
    name = case["variable"]
    value = gdb.parse_and_eval(name)
    if case.get("deref"):
        value = value.dereference()
    printer = gdb.default_visualizer(value)
    if case.get("raw"):
        if printer is not None:
            raise RuntimeError("expected fallback to the raw value for " + name)
        return {"summary": None,
                "children": [describe(field.name, value[field]) for field in value.type.fields()]}
    if printer is None or not printer.__class__.__qualname__.startswith("_natvisor_install"):
        raise RuntimeError("natvisor printer is inactive for " + name)
    result = {"summary": printer.to_string() or None, "children": []}
    if hasattr(printer, "children"):
        selected = itertools.islice(printer.children(), case.get("sample", 256))
        result["children"] = [describe(name, child) for name, child in selected]
    if case.get("lookup"):
        result["lookup"] = next((child for child in result["children"] if child[0] == case["lookup"]), None)
    return result


def report():
    with open(globals().get("natvisor_cases_path", "cases.json"), encoding="utf-8") as handle:
        cases = json.load(handle)
    if cases["live"] and gdb.newest_frame().name() != "natvisor_stop":
        raise RuntimeError("expected breakpoint at natvisor_stop")
    current = [printer for printer in gdb.pretty_printers
               if getattr(printer, "_natvisor_registration", None)]
    if len(current) != 1:
        raise RuntimeError("reloading must leave one natvisor registration")
    results = []
    for item in cases["items"]:
        if not item.get("sample"):
            results.append(probe(item))
            continue
        reads = [0]
        def count_reads(frame, event, _):
            if (event == "call" and frame.f_code.co_name == "_index"
                    and frame.f_code.co_filename.endswith("natvisor_gdb.py")):
                reads[0] += 1
        prior = sys.getprofile()
        sys.setprofile(count_reads)
        try:
            measured = probe(item)
        finally:
            sys.setprofile(prior)
        measured["indexed_reads"] = reads[0]
        results.append(measured)
    print("NATVISOR_JSON " + json.dumps(results, ensure_ascii=True))


report()
