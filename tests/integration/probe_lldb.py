"""Read registered summaries and synthetic children using LLDB's SB API."""
import json
import lldb
import re
import sys

_previous = {}


def describe(child, depth=0):
    raw = child.GetNonSyntheticValue()
    if raw.IsSyntheticChildrenGenerated():
        summary = child.GetSummary() or None
        children = []
        if depth < 4:
            count = min(child.GetNumChildren(), 256)
            for index in range(count):
                nested = child.GetChildAtIndex(index)
                if nested.IsValid():
                    children.append(describe(nested, depth + 1))
        return [child.GetName(), "synthetic", summary] + ([children] if children else [])
    tp = child.GetType().GetCanonicalType().GetUnqualifiedType()
    if depth > 0 and tp.GetTypeClass() & (lldb.eTypeClassClass | lldb.eTypeClassStruct | lldb.eTypeClassUnion | lldb.eTypeClassArray):
        return [child.GetName(), "aggregate", child.GetSummary() or None]
    name = re.sub(r"\s+>", ">", tp.GetName())
    scalar_type = tp.GetEnumerationIntegerType() if tp.GetTypeClass() == lldb.eTypeClassEnumeration else tp
    flags = scalar_type.GetTypeFlags()
    if tp.IsPointerType():
        error = lldb.SBError()
        address = child.GetValueAsUnsigned(error)
        if error.Fail():
            raise RuntimeError(error.GetCString())
        text = format(address, "#x")
    elif flags & lldb.eTypeIsInteger:
        error = lldb.SBError()
        signed = flags & lldb.eTypeIsSigned
        number = (child.GetValueAsSigned if signed else child.GetValueAsUnsigned)(error)
        if error.Fail():
            raise RuntimeError(error.GetCString())
        if tp.GetBasicType() == lldb.eBasicTypeBool:
            text = "true" if number else "false"
        else:
            text = str(number)
    elif flags & lldb.eTypeIsFloat:
        text = format(float(child.GetValue()), "g")
    else:
        text = child.GetValue()
    return [child.GetName(), name, text]


def probe(target, case):
    name = case["variable"]
    value = _previous.get(name)
    if value is None:
        value = target.FindFirstGlobalVariable(name)
        if name in ("basic", "vector"):
            _previous[name] = value
    if not value.IsValid():
        raise RuntimeError("could not find " + case["variable"])
    if case.get("deref"):
        value = value.Dereference()
    value.SetPreferSyntheticValue(True)
    summary = value.GetSummary() or None
    count = value.GetNumChildren()
    children = []
    requested = min(case.get("sample", 256), count)
    # Fetch the last sampled child first to test random access.
    if requested:
        value.GetChildAtIndex(requested - 1)
    for index in range(requested):
        child = value.GetChildAtIndex(index)
        if child.IsValid():
            children.append(describe(child))
    result = {"summary": summary, "children": children, "count": count}
    if case.get("lookup"):
        child = value.GetChildMemberWithName(case["lookup"])
        result["lookup"] = describe(child) if child.IsValid() else None
    return result


def at_fixture_breakpoint(target, thread):
    if thread.GetStopReason() != lldb.eStopReasonBreakpoint:
        return False
    # LLDB reports breakpoint and location IDs in pairs.
    return any(
        target.FindBreakpointByID(thread.GetStopReasonDataAtIndex(index)).MatchesName("natvisor_fixture_stop")
        for index in range(0, thread.GetStopReasonDataCount(), 2)
    )


def report(debugger, path):
    with open(path, encoding="utf-8") as handle:
        cases = json.load(handle)
    target = debugger.GetSelectedTarget()
    if cases["live"]:
        thread = target.GetProcess().GetSelectedThread()
        if not at_fixture_breakpoint(target, thread):
            raise RuntimeError("expected breakpoint at natvisor_stop")
    results = []
    for item in cases["items"]:
        if not item.get("sample"):
            results.append(probe(target, item))
            continue
        reads = [0]
        def count_reads(frame, event, _):
            if (event == "call" and frame.f_code.co_name == "_index"
                    and frame.f_code.co_filename.endswith("natvisor_lldb.py")):
                reads[0] += 1
        prior = sys.getprofile()
        sys.setprofile(count_reads)
        try:
            measured = probe(target, item)
        finally:
            sys.setprofile(prior)
        measured["indexed_reads"] = reads[0]
        results.append(measured)
    print("NATVISOR_JSON " + json.dumps(results, ensure_ascii=True))


def __lldb_init_module(debugger, _dictionary):
    debugger.HandleCommand("command script add -f probe_lldb.command natvisor_probe")


def command(debugger, args, result, _dictionary):
    try:
        report(debugger, args.strip() or "cases.json")
    except RuntimeError as error:
        result.SetError(str(error))
