export const lldbImports = String.raw`
import lldb
import json
import math
import re
import struct
import sys
import types

_json_quote = lambda text: json.dumps(text, ensure_ascii=False)
`;

export const lldbValues = String.raw`
_EXPECTED = (_RenderError,)
_SYNTHETIC = {}


def _checked(value):
    if not value.IsValid():
        raise _RenderError("invalid value")
    error = value.GetError()
    if error.Fail():
        raise _RenderError(error.GetCString() or "unavailable value")
    return value


def _raw(value):
    return _checked(value.GetNonSyntheticValue())


def _layout_type(value):
    return value.GetType().GetCanonicalType().GetUnqualifiedType()


def _local_layout(value):
    return value if isinstance(value, lldb.SBType) else _layout_type(value)


def _void_type(tp):
    return tp.GetBasicType() == lldb.eBasicTypeVoid


def _type(value):
    return _layout_type(_checked(value))


def _type_kind(tp):
    flags = tp.GetTypeFlags()
    if tp.GetBasicType() == lldb.eBasicTypeBool:
        return "bool"
    if tp.IsPointerType():
        return "pointer"
    if flags & lldb.eTypeIsFloat:
        return "float"
    if flags & lldb.eTypeIsInteger or tp.GetTypeClass() == lldb.eTypeClassEnumeration:
        return "int"
    return "other"


def _kind(value):
    return _type_kind(_type(value))


def _type_size(tp):
    size = tp.GetByteSize()
    if not tp.IsValid() or not size or tp.GetBasicType() == lldb.eBasicTypeVoid:
        raise _RenderError("type has no object size")
    return size


def _int_type(tp):
    tp = _integer_base(tp)
    kind = _type_kind(tp)
    if kind not in ("int", "bool") or tp.GetByteSize() > 8:
        raise _RenderError("expected an integer no wider than 64 bits")
    size = _type_size(tp)
    signed = bool(tp.GetTypeFlags() & lldb.eTypeIsSigned)
    return size * 8, signed, 0 if kind == "bool" else _rank(tp.GetName() or "", size)


def _read_scalar(value, signed):
    error = lldb.SBError()
    number = (value.GetValueAsSigned if signed else value.GetValueAsUnsigned)(error)
    if error.Fail():
        raise _RenderError(error.GetCString() or "unavailable scalar")
    return number


def _is_enum(tp):
    return tp.GetTypeClass() == lldb.eTypeClassEnumeration


def _integer_base(tp):
    return tp.GetEnumerationIntegerType().GetCanonicalType().GetUnqualifiedType() if _is_enum(tp) else tp


def _enum_type(context, name):
    tp = context.GetTarget().FindFirstType(name).GetCanonicalType().GetUnqualifiedType()
    if not tp.IsValid() or not _is_enum(tp):
        raise _RenderError("expected enum type: " + name)
    return tp


def _enum_members(tp):
    members = tp.GetEnumMembers()
    _, signed, _ = _int_type(tp)
    for index in range(members.GetSize()):
        member = members.GetTypeEnumMemberAtIndex(index)
        number = member.GetValueAsSigned() if signed else member.GetValueAsUnsigned()
        yield member.GetName().rsplit("::", 1)[-1], number


def _integer(value):
    _, signed, _ = _int_type(_type(value))
    return _read_scalar(value, signed)


def _float(value):
    if _kind(value) != "float":
        raise _RenderError("expected floating-point value")
    error = lldb.SBError()
    data = value.GetData()
    size = value.GetByteSize()
    if size == 4:
        result = data.GetFloat(error, 0)
    elif size == 8:
        result = data.GetDouble(error, 0)
    else:
        raise _RenderError("unsupported floating-point width")
    if error.Fail():
        raise _RenderError(error.GetCString() or "unavailable floating-point value")
    return result


def _address(value):
    if _kind(value) != "pointer":
        raise _RenderError("expected pointer")
    return _read_scalar(value, False)


def _address_of(value):
    return _checked(value.AddressOf())


def _pointee(tp):
    return tp.GetPointeeType().GetCanonicalType().GetUnqualifiedType()


def _pointer_type(tp):
    return tp.GetPointerType()


def _member_type(tp, name, depth=0):
    if not tp.IsValid() or depth >= _MAX_DEPTH:
        raise _RenderError("unavailable layout for member " + name)
    fields = [tp.GetFieldAtIndex(index) for index in range(tp.GetNumberOfFields())]
    for field in fields:
        if field.GetName() == name:
            return field.GetType().GetCanonicalType().GetUnqualifiedType()
    anonymous = [field for field in fields if not field.GetName()]
    bases = [tp.GetDirectBaseClassAtIndex(index) for index in range(tp.GetNumberOfDirectBaseClasses())]
    for parent in anonymous + bases:
        try:
            return _member_type(parent.GetType().GetCanonicalType(), name, depth + 1)
        except _RenderError:
            continue
    raise _RenderError("unknown member " + name)


def _index_type(tp):
    if tp.IsPointerType():
        return _pointee(tp)
    if tp.IsArrayType():
        return tp.GetArrayElementType()
    raise _RenderError("expected array or pointer type")


def _same_pointee(a, b):
    return _pointee(_type(a)) == _pointee(_type(b))


def _named_type(context, name):
    words = name.split()
    stars = words.count("*")
    base = " ".join(words[:len(words) - stars])
    target = context.GetTarget()
    if base.startswith("$T"):
        owner = _layout_type(context)
        if owner.IsPointerType():
            owner = _pointee(owner)
        tp = owner.GetTemplateArgumentType(int(base[2:]) - 1)
    elif base in ("size_t", "ptrdiff_t"):
        tp = _size_type(context, base == "ptrdiff_t")
    else:
        if base != "signed char":
            base = base.removeprefix("signed ")
        if base in ("signed", "unsigned"):
            base = "int" if base == "signed" else "unsigned int"
        if base.endswith(" int") and base != "unsigned int":
            base = base[:-4]
        known = {
            "void": lldb.eBasicTypeVoid, "bool": lldb.eBasicTypeBool, "char": lldb.eBasicTypeChar,
            "signed char": lldb.eBasicTypeSignedChar, "unsigned char": lldb.eBasicTypeUnsignedChar,
            "short": lldb.eBasicTypeShort, "unsigned short": lldb.eBasicTypeUnsignedShort,
            "int": lldb.eBasicTypeInt, "unsigned int": lldb.eBasicTypeUnsignedInt,
            "long": lldb.eBasicTypeLong, "unsigned long": lldb.eBasicTypeUnsignedLong,
            "long long": lldb.eBasicTypeLongLong, "unsigned long long": lldb.eBasicTypeUnsignedLongLong,
            "wchar_t": lldb.eBasicTypeWChar, "char16_t": lldb.eBasicTypeChar16,
            "char32_t": lldb.eBasicTypeChar32, "float": lldb.eBasicTypeFloat,
            "double": lldb.eBasicTypeDouble,
        }
        if base not in known:
            raise _RenderError("unavailable type: " + name)
        tp = target.GetBasicType(known[base])
    if not tp.IsValid():
        raise _RenderError("unavailable type: " + name)
    for _ in range(stars):
        tp = tp.GetPointerType()
    return tp.GetCanonicalType().GetUnqualifiedType()


def _size_type(context, signed=False):
    width = context.GetTarget().GetAddressByteSize()
    return _abi_integer_type(context, signed, width)


def _typedef_type(context, name):
    tp = context.GetTarget().FindFirstType(name)
    return tp.GetCanonicalType().GetUnqualifiedType() if tp.IsValid() else None


def _byteorder(context):
    order = context.GetTarget().GetByteOrder()
    if order == lldb.eByteOrderLittle:
        return "little"
    if order == lldb.eByteOrderBig:
        return "big"
    raise _RenderError("unknown target byte order")


def _make(context, tp, number, name="value"):
    size = _type_size(tp)
    target = context.GetTarget()
    data, error = lldb.SBData(), lldb.SBError()
    data.SetDataWithOwnership(error, number.to_bytes(size, _byteorder(context), signed=number < 0),
                 target.GetByteOrder(), target.GetAddressByteSize())
    if error.Fail():
        raise _RenderError(error.GetCString() or "cannot create scalar data")
    return _checked(target.CreateValueFromData(name, data, tp))


def _make_synthetic(parent, depth, view, name, rule_id, summary, children, budget):
    target = parent.GetTarget()
    tp = parent.GetType()
    size = _type_size(tp)
    error = lldb.SBError()
    data = lldb.SBData()
    data.SetDataWithOwnership(error, bytes(size), target.GetByteOrder(), target.GetAddressByteSize())
    if error.Fail():
        raise _RenderError(error.GetCString() or "cannot create synthetic child data")
    value = target.CreateValueFromData(name, data, tp)
    if not value.IsValid():
        raise _RenderError("cannot create synthetic child value")
    entry = (rule_id, summary, children, _raw(parent), depth, view, budget)
    raw = value.GetNonSyntheticValue()
    raw.SetSyntheticChildrenGenerated(True)
    _SYNTHETIC[value.GetID()] = entry
    _SYNTHETIC[raw.GetID()] = entry
    if hasattr(raw, "SetTypeSynthetic"):
        raw.SetTypeSynthetic(lldb.SBTypeSynthetic.CreateWithClassName(_REGISTRATION + "._SyntheticChild"))
    return value


def _synthetic_entry(value):
    if not _SYNTHETIC:
        return None
    entry = _SYNTHETIC.get(value.GetID())
    if entry is not None:
        return entry
    return _SYNTHETIC.get(value.GetNonSyntheticValue().GetID())


def _make_float(context, tp, number, name="value"):
    size = _type_size(tp)
    if size == 4:
        code = "f"
    elif size == 8:
        code = "d"
    else:
        raise _RenderError("unsupported floating-point width")
    target = context.GetTarget()
    order = _byteorder(context)
    try:
        payload = struct.pack(("<" if order == "little" else ">") + code, number)
    except (OverflowError, struct.error):
        raise _RenderError("formatted value does not fit target type")
    data, error = lldb.SBData(), lldb.SBError()
    data.SetDataWithOwnership(error, payload, target.GetByteOrder(), target.GetAddressByteSize())
    if error.Fail():
        raise _RenderError(error.GetCString() or "cannot create floating-point data")
    return _checked(target.CreateValueFromData(name, data, tp))


def _item_format_type(tp, specification):
    if specification not in ("d", "g", "e", "f"):
        raise _RenderError("unsupported Item format")
    kind = _type_kind(tp)
    if kind == "float":
        if specification == "d":
            raise _RenderError("Item format d requires an integer type")
        return "float"
    basic = tp.GetBasicType()
    char_types = (
        lldb.eBasicTypeChar, lldb.eBasicTypeSignedChar, lldb.eBasicTypeUnsignedChar,
        lldb.eBasicTypeWChar, lldb.eBasicTypeSignedWChar, lldb.eBasicTypeUnsignedWChar,
        lldb.eBasicTypeChar16, lldb.eBasicTypeChar32, getattr(lldb, "eBasicTypeChar8", -1),
    )
    if kind != "int" or _is_enum(tp) or basic == lldb.eBasicTypeBool or basic in char_types:
        raise _RenderError("Item format requires a plain integer or floating-point type")
    _int_type(tp)
    return "int"


def _format_child(context, value, specification):
    tp = _type(value)
    kind = _item_format_type(tp, specification)
    if specification == "d":
        return value
    text = _format(context, value, specification)
    if kind == "float":
        return _make_float(context, tp, _parse_formatted(text, False, False))
    return _make(context, tp, _formatted_integer(text, specification == "g", tp), "value")


def _member(value, name):
    if _kind(value) == "pointer":
        raise _RenderError("member access on a pointer requires ->")
    return _raw(value.GetChildMemberWithName(name, lldb.eNoDynamicValues))


def _at_address(value, address, tp):
    target = value.GetTarget()
    process = target.GetProcess()
    if process.IsValid():
        resolved = target.ResolveLoadAddress(address)
        return _raw(target.CreateValueFromAddress("element", resolved, tp))
    # A target with only a loaded file has no load addresses. Reading its
    # section at a file address also supports post-build formatter inspection.
    resolved = target.ResolveFileAddress(address)
    size = _type_size(tp)
    if not resolved.IsValid() or size > 1048576:
        raise _RenderError("unavailable file-backed object")
    error = lldb.SBError()
    contents = target.ReadMemory(resolved, size, error)
    if error.Fail() or contents is None or len(contents) != size:
        raise _RenderError(error.GetCString() or "incomplete file-backed object")
    data = lldb.SBData()
    data.SetDataWithOwnership(error, contents, target.GetByteOrder(), target.GetAddressByteSize())
    if error.Fail():
        raise _RenderError(error.GetCString() or "invalid file-backed object")
    return _raw(target.CreateValueFromData("element", data, tp))


def _deref(value):
    address = _address(value)
    if not address:
        raise _RenderError("cannot dereference null")
    element = _pointee(_type(value))
    _type_size(element)
    original = value.Dereference()
    if original.IsValid() and original.GetError().Success():
        return _raw(original)
    return _at_address(value, address, element)


def _offset(value, count):
    address = _address(value)
    if not address:
        raise _RenderError("cannot offset null pointer")
    tp = _type(value)
    result = address + count * _type_size(_pointee(tp))
    if not 0 < result < (1 << (_type_size(tp) * 8)):
        raise _RenderError("pointer arithmetic exceeds target address space")
    return _make(value, tp, result)


def _element_type(value):
    tp = _type(value)
    if tp.IsPointerType():
        return _pointee(tp), None
    if tp.IsArrayType():
        element = tp.GetArrayElementType()
        return element, _type_size(tp) // _type_size(element)
    raise _RenderError("expected an array or pointer")


def _index(value, index):
    element, available = _element_type(value)
    if available is None:
        base = _address(value)
        address = base + index * _type_size(element)
        if not base or not 0 < address < (1 << (_type_size(_type(value)) * 8)):
            raise _RenderError("invalid indexed address")
        return _at_address(value, address, element)
    if not 0 <= index < available:
        raise _RenderError("array index out of range")
    return _raw(value.GetChildAtIndex(index, lldb.eNoDynamicValues, False))


def _raw_segment(value):
    def read(index):
        child = _raw(value.GetChildAtIndex(index, lldb.eNoDynamicValues, False))
        return child.GetName(), child
    return value.GetNumChildren(), read, lambda i: read(i)[0]


def _type_name(value):
    tp = value.GetType().GetCanonicalType().GetUnqualifiedType()
    if tp.GetTypeClass() & (lldb.eTypeClassClass | lldb.eTypeClassStruct | lldb.eTypeClassUnion):
        return tp.GetName()
    return None
`;

export const lldbRegistration = String.raw`
def _summary(value, _dictionary):
    entry = _synthetic_entry(value)
    if entry is not None:
        rule_id, summary, _children, parent, depth, view, _budget = entry
        if summary is None:
            return ""
        try:
            return summary(parent, view, depth + 1) or ""
        except _EXPECTED as error:
            return _message(rule_id, error)
    rule = _select(value, text=_STRING_VIEW)
    if rule is None or rule[1] is None:
        return ""
    try:
        return rule[1](_raw(value), text=_STRING_VIEW) or ""
    except _EXPECTED as error:
        return _message(rule[0], error)


class _ChildrenProvider:
    def __init__(self, value, _dictionary):
        self.value = value
        self.parts = None
        self.cache = {}
        self.rule = None
        self.rule_id = None
        self.update()

    def update(self):
        self.parts = None
        self.cache = {}
        self.rule = None
        self.rule_id = None
        return False

    def _parts(self):
        if self.parts is not None:
            return self.parts
        self.parts = []
        remaining = _MAX_CHILDREN
        try:
            for count, read, names in self._segments():
                if isinstance(read, _Nodes):
                    # LLDB asks for the exact count before requesting children.
                    if min(count, remaining):
                        try:
                            read.get(min(count, remaining) - 1)
                        except _EXPECTED as error:
                            self._report(error)
                    count, read = len(read.cache), read.get
                count = min(remaining, count)
                self.parts.append((count, read, names))
                remaining -= count
                if not remaining:
                    break
        except _EXPECTED as error:
            self._report(error)
        return self.parts

    def _report(self, error):
        print(_message(self.rule_id or "synthetic", error))

    def num_children(self, max_count=None):
        count = sum(size for size, _, _ in self._parts())
        return count if max_count is None else min(max_count, count)

    def has_children(self):
        return self.num_children() > 0

    def get_child_at_index(self, index):
        if index < 0:
            return None
        if index in self.cache:
            return self.cache[index]
        offset = index
        for count, read, _ in self._parts():
            if offset < count:
                try:
                    name, value = read(offset)
                    if _synthetic_entry(value) is not None:
                        self.cache[index] = value
                        return value
                    # Clone preserves storage metadata when there is a load
                    # address. A file-backed bitfield needs its extracted
                    # number, since GetData exposes the backing bytes.
                    if value.GetName() == name:
                        child = value
                    elif value.GetLoadAddress() != lldb.LLDB_INVALID_ADDRESS:
                        child = value.Clone(name)
                    elif _kind(value) in ("int", "bool") and _type_size(_type(value)) <= 8:
                        child = _make(self.value, value.GetType(), _integer(value), name)
                    else:
                        child = self.value.GetTarget().CreateValueFromData(name, value.GetData(), value.GetType())
                    self.cache[index] = _checked(child)
                    return child
                except _EXPECTED as error:
                    self._report(error)
                    return None
            offset -= count
        return None

    def get_child_index(self, name):
        offset = 0
        for count, _, names in self._parts():
            if names is None:
                if name.startswith("[") and name.endswith("]") and name[1:-1].isdigit():
                    index = int(name[1:-1])
                    if index < count and "[" + str(index) + "]" == name:
                        return offset + index
            else:
                for index in range(count):
                    if names(index) == name:
                        return offset + index
            offset += count
        return -1


def _synthetic_segments(provider, entry):
    rule_id, _summary, children, parent, depth, view, budget = entry
    provider.rule_id = rule_id
    if children is None:
        return ()
    if depth >= _MAX_DEPTH:
        raise _RenderError("nested expansion depth exceeded")
    return children(parent, depth + 1, budget, view)


class _Synthetic(_ChildrenProvider):
    def _segments(self):
        entry = _synthetic_entry(self.value)
        if entry is not None:
            return _synthetic_segments(self, entry)
        self.rule = _select(self.value, text=_STRING_VIEW)
        self.rule_id = self.rule[0] if self.rule is not None else None
        raw = _raw(self.value)
        if self.rule is None or self.rule[2] is None:
            return (_raw_segment(raw),)
        return self.rule[2](raw, 0, [_MAX_STEPS])


class _SyntheticChild(_ChildrenProvider):
    def _segments(self):
        entry = _synthetic_entry(self.value)
        return () if entry is None else _synthetic_segments(self, entry)


def _register(debugger, _dictionary):
    # LLDB resolves callbacks by qualified Python name inside its session.
    # Publish them under a stable name independent of the imported filename.
    module = types.ModuleType(_REGISTRATION)
    module._summary = _summary
    module._Synthetic = _Synthetic
    module._SyntheticChild = _SyntheticChild
    sys.modules[_REGISTRATION] = module
    result = lldb.SBCommandReturnObject()
    debugger.GetCommandInterpreter().HandleCommand("script import " + _REGISTRATION, result)
    if not result.Succeeded():
        raise _RenderError(result.GetError() or "cannot import LLDB providers")
    category = debugger.GetCategory(_REGISTRATION)
    if category.IsValid():
        debugger.DeleteCategory(_REGISTRATION)
    category = debugger.CreateCategory(_REGISTRATION)
    flags = lldb.eTypeOptionCascade | lldb.eTypeOptionSkipPointers | lldb.eTypeOptionSkipReferences
    providers = {}
    for regex, rule in _RULES:
        if not _visible_rule(rule, _DEFAULT_VIEW):
            continue
        summary, synthetic = providers.get(regex.pattern, (False, False))
        providers[regex.pattern] = (
            summary or rule[1] is not None or (len(rule) > 5 and rule[5]),
            synthetic or rule[2] is not None,
        )
    for regex, (has_summary, has_synthetic) in providers.items():
        specifier = lldb.SBTypeNameSpecifier(regex, True)
        if has_summary:
            summary = lldb.SBTypeSummary.CreateWithFunctionName(_REGISTRATION + "._summary", flags)
            if not category.AddTypeSummary(specifier, summary):
                raise _RenderError("cannot register LLDB summary for " + regex)
        if has_synthetic:
            synthetic = lldb.SBTypeSynthetic.CreateWithClassName(_REGISTRATION + "._Synthetic", flags)
            if not category.AddTypeSynthetic(specifier, synthetic):
                raise _RenderError("cannot register LLDB synthetic for " + regex)
    category.SetEnabled(True)
`;
