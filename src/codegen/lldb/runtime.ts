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
_ENUM_TYPES = [None]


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
    return value if value is _UNKNOWN_TYPE or isinstance(value, lldb.SBType) else _layout_type(value)


def _void_type(tp):
    return False if tp is _UNKNOWN_TYPE else tp.GetBasicType() == lldb.eBasicTypeVoid


def _type(value):
    return _layout_type(_checked(value))


def _type_kind(tp):
    if tp is _UNKNOWN_TYPE:
        return "other"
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


def _is_array_type(tp):
    return False if tp is _UNKNOWN_TYPE else tp.IsArrayType()


def _is_record_type(tp):
    if tp is _UNKNOWN_TYPE:
        return False
    return bool(tp.GetTypeClass() & (lldb.eTypeClassClass | lldb.eTypeClassStruct | lldb.eTypeClassUnion))


def _array_address(value):
    if not _type(value).IsArrayType():
        return None
    address = _checked(value).AddressOf()
    if address.IsValid():
        error = lldb.SBError()
        number = address.GetValueAsUnsigned(error)
        if error.Success():
            return number
    load = _checked(value).GetLoadAddress()
    if load != lldb.LLDB_INVALID_ADDRESS:
        return load
    raise _RenderError("array has no address")


def _type_size(tp):
    if tp is _UNKNOWN_TYPE:
        return 1
    size = tp.GetByteSize()
    if not tp.IsValid() or not size or tp.GetBasicType() == lldb.eBasicTypeVoid:
        raise _RenderError("type has no object size")
    return size


def _int_type(tp):
    if tp is _UNKNOWN_TYPE:
        return 64, False, 2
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
    return False if tp is _UNKNOWN_TYPE else tp.GetTypeClass() == lldb.eTypeClassEnumeration


def _integer_base(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    return tp.GetEnumerationIntegerType().GetCanonicalType().GetUnqualifiedType() if _is_enum(tp) else tp


def _normalize_type_name(name):
    return re.sub(r"\s+", "", name).replace("2u", "2")


def _enum_member(tp, name):
    for label, number in _enum_members(tp):
        if label == name:
            return number
    return None


def _all_enum_types(context):
    if _ENUM_TYPES[0] is not None:
        return _ENUM_TYPES[0]
    target = context.GetTarget() if hasattr(context, "GetTarget") else context
    result = []
    for module_index in range(target.GetNumModules()):
        types = target.GetModuleAtIndex(module_index).GetTypes(lldb.eTypeClassEnumeration)
        for index in range(types.GetSize()):
            tp = types.GetTypeAtIndex(index)
            if tp.IsValid() and tp.GetTypeClass() == lldb.eTypeClassEnumeration:
                result.append(tp)
    _ENUM_TYPES[0] = result
    return result


def _nested_enum_constant(context, scope_type, name):
    prefix = _normalize_type_name(scope_type.GetName() or "")
    if not prefix:
        return None
    matches = {}
    for candidate in _all_enum_types(context):
        candidate_name = _normalize_type_name(candidate.GetName() or "")
        if not candidate_name.startswith(prefix + "::"):
            continue
        number = _enum_member(candidate, name)
        if number is not None and candidate_name not in matches:
            matches[candidate_name] = (candidate, number)
    return next(iter(matches.values())) if len(matches) == 1 else None


def _enum_constant_in_type(context, tp, name, depth=0):
    if depth >= _MAX_DEPTH or not tp.IsValid():
        return None
    tp = tp.GetCanonicalType().GetUnqualifiedType()
    if _is_enum(tp):
        try:
            number = _enum_member(tp, name)
        except _RenderError:
            return None
        return (tp, number) if number is not None else None
    if not (tp.GetTypeClass() & (lldb.eTypeClassClass | lldb.eTypeClassStruct | lldb.eTypeClassUnion)):
        return None
    found = _nested_enum_constant(context, tp, name)
    if found is not None:
        return found
    for index in range(tp.GetNumberOfDirectBaseClasses()):
        found = _enum_constant_in_type(context, tp.GetDirectBaseClassAtIndex(index).GetType(), name, depth + 1)
        if found is not None:
            return found
    return None


def _enum_constant_value(value, name):
    found = _enum_constant_in_type(value, _type(value), name)
    if found is None:
        return None
    enum_type, number = found
    return _make(value, enum_type, number, name)


def _namespace_enum_constant(context, scope, name):
    prefix = _normalize_type_name(scope) + "::"
    direct, nested = {}, {}
    for candidate in _all_enum_types(context):
        candidate_name = _normalize_type_name(candidate.GetName() or "")
        if not candidate_name.startswith(prefix):
            continue
        number = _enum_member(candidate, name)
        if number is None:
            continue
        bucket = nested if "::" in candidate_name[len(prefix):] else direct
        bucket.setdefault(candidate_name, (candidate, number))
    matches = list(direct.values()) or list(nested.values())
    return matches[0] if len(matches) == 1 else None


def _lookup_enum_constant(context, scope, name):
    tp = None
    try:
        tp = _resolve_scope_type(context, scope)
    except _RenderError:
        pass
    if tp is not None:
        if _is_enum(tp):
            number = _enum_member(tp, name)
            if number is not None:
                return tp, number
            raise _RenderError("unknown enumerator: " + scope + "::" + name)
        found = _nested_enum_constant(context, tp, name)
        if found is not None:
            return found
    found = _namespace_enum_constant(context, scope, name)
    if found is not None:
        return found
    raise _RenderError("unknown enumerator: " + scope + "::" + name)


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
    if tp is _UNKNOWN_TYPE:
        return tp
    return tp.GetPointeeType().GetCanonicalType().GetUnqualifiedType()


def _pointer_type(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    return tp.GetPointerType()


def _member_type(tp, name, depth=0):
    if tp is _UNKNOWN_TYPE:
        return tp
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
    found = _enum_constant_in_type(lldb.debugger.GetSelectedTarget(), tp, name)
    if found is not None:
        return found[0]
    raise _RenderError("unknown member " + name)


def _field_location(tp, name, depth=0):
    if depth >= _MAX_DEPTH or not tp.IsValid():
        return None
    fields = [tp.GetFieldAtIndex(index) for index in range(tp.GetNumberOfFields())]
    for field in fields:
        if field.GetName() == name:
            return field.GetOffsetInBytes(), field.GetType().GetCanonicalType().GetUnqualifiedType()
    for field in fields:
        if field.GetName():
            continue
        found = _field_location(field.GetType().GetCanonicalType(), name, depth + 1)
        if found is not None:
            return field.GetOffsetInBytes() + found[0], found[1]
    for index in range(tp.GetNumberOfDirectBaseClasses()):
        base = tp.GetDirectBaseClassAtIndex(index)
        found = _field_location(base.GetType().GetCanonicalType(), name, depth + 1)
        if found is not None:
            return base.GetOffsetInBytes() + found[0], found[1]
    return None


def _index_type(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    if tp.IsPointerType():
        return _pointee(tp)
    if tp.IsArrayType():
        return tp.GetArrayElementType()
    raise _RenderError("expected array or pointer type")


def _same_pointee(a, b):
    return _pointee(_type(a)) == _pointee(_type(b))


def _owner_type(context):
    if isinstance(context, lldb.SBType):
        owner = context.GetCanonicalType().GetUnqualifiedType()
    else:
        owner = _layout_type(context)
    if owner.IsPointerType():
        owner = _pointee(owner)
    return owner


def _scope_parts(name):
    parts, current, depth, index = [], "", 0, 0
    while index < len(name):
        ch = name[index]
        if ch == "<":
            depth += 1
            current += ch
            index += 1
        elif ch == ">":
            depth -= 1
            current += ch
            index += 1
        elif depth == 0 and name.startswith("::", index):
            parts.append(current)
            current = ""
            index += 2
        else:
            current += ch
            index += 1
    if current or not parts:
        parts.append(current)
    return parts


def _strip_template(name):
    position = name.find("<")
    return name if position < 0 else name[:position]


_ALL_TYPES = [None]


def _all_types(context):
    if _ALL_TYPES[0] is not None:
        return _ALL_TYPES[0]
    target = context.GetTarget() if hasattr(context, "GetTarget") else context
    masks = (lldb.eTypeClassClass | lldb.eTypeClassStruct |
             lldb.eTypeClassUnion | lldb.eTypeClassEnumeration)
    result = {}
    for module_index in range(target.GetNumModules()):
        types = target.GetModuleAtIndex(module_index).GetTypes(masks)
        for index in range(types.GetSize()):
            tp = types.GetTypeAtIndex(index)
            if not tp.IsValid():
                continue
            tp = tp.GetCanonicalType().GetUnqualifiedType()
            key = _normalize_type_name(tp.GetName() or "")
            if key and key not in result:
                result[key] = tp
    _ALL_TYPES[0] = result
    return result


def _lookup_type_name(context, name):
    target = context.GetTarget()
    tp = target.FindFirstType(name)
    if tp.IsValid():
        return tp.GetCanonicalType().GetUnqualifiedType()
    tp = _all_types(target).get(_normalize_type_name(name))
    return tp if tp is not None else None


def _base_type_names(tp, depth=0, seen=None):
    if depth >= _MAX_DEPTH or not tp.IsValid():
        return []
    if seen is None:
        seen = set()
    key = tp.GetCanonicalType().GetName() or ""
    if key in seen:
        return []
    seen.add(key)
    names = []
    for index in range(tp.GetNumberOfDirectBaseClasses()):
        member = tp.GetDirectBaseClassAtIndex(index)
        base = member.GetType().GetCanonicalType().GetUnqualifiedType()
        if base.IsValid():
            names.append(base.GetName() or "")
            names.extend(_base_type_names(base, depth + 1, seen))
    return names


def _field_typedef(tp, base, depth=0, seen=None):
    if depth >= _MAX_DEPTH or not tp.IsValid():
        return None
    if seen is None:
        seen = set()
    key = tp.GetCanonicalType().GetName() or ""
    if key in seen:
        return None
    seen.add(key)
    for index in range(tp.GetNumberOfFields()):
        field = tp.GetFieldAtIndex(index)
        field_type = field.GetType()
        label = field_type.GetName() or ""
        last = label.rsplit("::", 1)[-1] if "::" in label else label
        if last == base:
            canonical = field_type.GetCanonicalType().GetUnqualifiedType()
            if canonical.IsValid():
                return canonical
    for index in range(tp.GetNumberOfFields()):
        field = tp.GetFieldAtIndex(index)
        if field.GetName():
            continue
        nested = field.GetType().GetCanonicalType().GetUnqualifiedType()
        found = _field_typedef(nested, base, depth + 1, seen)
        if found is not None:
            return found
    for index in range(tp.GetNumberOfDirectBaseClasses()):
        member = tp.GetDirectBaseClassAtIndex(index)
        nested = member.GetType().GetCanonicalType().GetUnqualifiedType()
        found = _field_typedef(nested, base, depth + 1, seen)
        if found is not None:
            return found
    return None


def _resolve_owner_type(context, owner, base):
    owner_name = owner.GetName() or ""
    if not base.startswith("$T"):
        try:
            nested = owner.FindDirectNestedType(base)
        except Exception:
            nested = None
        if nested is not None and nested.IsValid():
            return nested.GetCanonicalType().GetUnqualifiedType()
    candidates = []
    if "::" not in base:
        candidates.append(owner_name + "::" + base)
        for base_name in _base_type_names(owner):
            candidates.append(base_name + "::" + base)
        parts = _scope_parts(owner_name)
        stripped = parts[:-1] + [_strip_template(parts[-1])] if parts else []
        if stripped:
            candidates.append("::".join(stripped) + "::" + base)
        for index in range(len(parts) - 1, 0, -1):
            prefix = "::".join(parts[:index])
            candidates.append(prefix + "::" + base)
    for candidate in candidates:
        found = _lookup_type_name(context, candidate)
        if found is not None:
            return found
    found = _field_typedef(owner, base)
    if found is not None:
        return found
    if base == "value_type":
        try:
            types = []
            for index in range(owner.GetNumberOfTemplateArguments()):
                if owner.GetTemplateArgumentKind(index) == lldb.eTemplateArgumentKindType:
                    argument = owner.GetTemplateArgumentType(index)
                    if argument.IsValid():
                        types.append(argument)
            if len(types) == 1:
                return types[0].GetCanonicalType().GetUnqualifiedType()
        except Exception:
            pass
    return _lookup_type_name(context, base)


def _template_arguments_from_name(owner):
    name = owner.GetName() if owner.IsValid() else None
    if not name:
        return []
    start = name.find("<")
    if start < 0:
        return []
    depth = 0
    end = -1
    for index in range(start, len(name)):
        ch = name[index]
        if ch == "<":
            depth += 1
        elif ch == ">":
            depth -= 1
            if depth == 0:
                end = index
                break
    if end < 0:
        return []
    args = []
    current = ""
    depth = 0
    for ch in name[start + 1:end]:
        if ch == "<":
            depth += 1
        elif ch == ">":
            depth -= 1
        if ch == "," and depth == 0:
            if current.strip():
                args.append(current.strip())
            current = ""
        else:
            current += ch
    if current.strip():
        args.append(current.strip())
    return args


def _template_argument_text(owner, index):
    args = _template_arguments_from_name(owner)
    return args[index - 1] if 0 < index <= len(args) else None


def _template_argument_kind(owner, index):
    if owner.IsValid() and 0 < index <= owner.GetNumberOfTemplateArguments():
        return owner.GetTemplateArgumentKind(index - 1)
    return None


def _template_text_value(context, index, text):
    text = text.strip()
    if text == "true":
        return _boolean(context, True)
    if text == "false":
        return _boolean(context, False)
    if re.fullmatch(r"[+-]?(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+)(?:[uU](?:ll|LL|[lL])?|(?:ll|LL|[lL])[uU]?)?", text):
        return _constant(context, text)
    raise _RenderError("unavailable template argument $T" + str(index))


def _template_type(context, index):
    owner = _owner_type(context)
    kind = _template_argument_kind(owner, index)
    if kind == lldb.eTemplateArgumentKindType:
        tp = owner.GetTemplateArgumentType(index - 1)
        if not tp.IsValid():
            raise _RenderError("unavailable template argument $T" + str(index))
        return tp.GetCanonicalType().GetUnqualifiedType()
    if kind is not None and kind != lldb.eTemplateArgumentKindNull:
        raise _RenderError("template parameter $T" + str(index) + " is not a type")
    text = _template_argument_text(owner, index)
    if text is None:
        raise _RenderError("unavailable template argument $T" + str(index))
    try:
        return _named_type(context, text)
    except _RenderError:
        raise _RenderError("unavailable template argument $T" + str(index))


def _template_value(context, index):
    owner = _owner_type(context)
    kind = _template_argument_kind(owner, index)
    if kind == lldb.eTemplateArgumentKindType:
        raise _RenderError("template parameter $T" + str(index) + " is not a value")
    if kind is not None and kind != lldb.eTemplateArgumentKindNull:
        value = owner.GetTemplateArgumentValue(context.GetTarget(), index - 1)
        if value.IsValid():
            return _checked(value)
    text = _template_argument_text(owner, index)
    if text is None:
        raise _RenderError("unavailable template argument $T" + str(index))
    return _template_text_value(context, index, text)


def _template_label(context, index):
    owner = _owner_type(context)
    kind = _template_argument_kind(owner, index)
    if kind == lldb.eTemplateArgumentKindType:
        tp = owner.GetTemplateArgumentType(index - 1)
        if not tp.IsValid():
            raise _RenderError("unavailable template argument $T" + str(index))
        return tp.GetName() or ""
    if kind is not None and kind != lldb.eTemplateArgumentKindNull:
        value = owner.GetTemplateArgumentValue(context.GetTarget(), index - 1)
        if value.IsValid():
            try:
                value_kind = _type_kind(_type(value))
                if value_kind in ("int", "bool"):
                    return str(_integer(value))
                if value_kind == "float":
                    return str(_float(value))
                if value_kind == "pointer":
                    return format(_address(value), "#x")
            except _EXPECTED:
                pass
            return value.GetValue() or ""
    text = _template_argument_text(owner, index)
    if text is None:
        raise _RenderError("unavailable template argument $T" + str(index))
    return text


def _resolve_scope_type(context, scope):
    if scope.startswith("$T"):
        parts = scope.split("::")
        match = re.fullmatch(r"\$T([1-9]\d*)", parts[0])
        if match is None:
            raise _RenderError("unavailable type: " + scope)
        tp = _template_type(context, int(match.group(1)))
        for part in parts[1:]:
            found = _resolve_owner_type(context, tp, part)
            if found is None:
                raise _RenderError("unavailable type: " + scope)
            tp = found
        return tp
    tp = _lookup_type_name(context, scope)
    if tp is None:
        tp = _resolve_owner_type(context, _owner_type(context), scope)
    if tp is None:
        raise _RenderError("unavailable type: " + scope)
    return tp


def _named_type(context, name):
    base, stars = _split_type_name(name)
    if base.startswith("$T"):
        match = re.fullmatch(r"\$T([1-9]\d*)", base)
        if match is None:
            raise _RenderError("invalid template parameter " + base)
        tp = _template_type(context, int(match.group(1)))
    elif base in ("size_t", "ptrdiff_t"):
        tp = _size_type(context, base == "ptrdiff_t")
    else:
        target = context.GetTarget()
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
        if base in known:
            tp = target.GetBasicType(known[base])
        else:
            tp = _lookup_type_name(context, base) if "::" in base else None
            if tp is None:
                tp = _resolve_owner_type(context, _owner_type(context), base)
            if tp is None:
                raise _RenderError("unavailable type: " + name)
    if not tp.IsValid():
        raise _RenderError("unavailable type: " + name)
    for _ in range(stars):
        tp = tp.GetPointerType()
    return tp.GetCanonicalType().GetUnqualifiedType()


def _read_uint(context, address, width):
    names = {1: "unsigned char", 2: "unsigned short", 4: "unsigned int", 8: "unsigned long long"}
    tp = _named_type(context, names.get(width, "unsigned long long"))
    return _integer(_at_address(context, address, tp))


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
    return _checked(context.CreateValueFromData(name, data, tp))


def _make_synthetic(parent, depth, view, name, rule_id, summary, children, budget):
    target = parent.GetTarget()
    tp = parent.GetType()
    size = _type_size(tp)
    error = lldb.SBError()
    data = lldb.SBData()
    data.SetDataWithOwnership(error, bytes(size), target.GetByteOrder(), target.GetAddressByteSize())
    if error.Fail():
        raise _RenderError(error.GetCString() or "cannot create synthetic child data")
    value = parent.CreateValueFromData(name, data, tp)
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
    if tp is _UNKNOWN_TYPE:
        if specification in _string_formats:
            return "string"
        if specification == "array":
            return "array"
        if specification == "en":
            return "enum"
        if specification in ("na", "nd"):
            return "nested"
        if specification not in ("d", "g", "e", "f"):
            raise _RenderError("unsupported Item format")
        return "float" if specification in ("e", "f") else "int"
    if tp is _STRING_LITERAL_TYPE:
        if specification in _string_formats:
            return "string"
        raise _RenderError("string literal requires a string format")
    if specification in _string_formats:
        _string_element_type(tp, specification)
        return "string"
    if specification == "array":
        _type_size(_index_type(tp))
        return "array"
    if specification == "en":
        if not _is_enum(tp):
            raise _RenderError("en requires an enum value")
        _int_type(tp)
        return "enum"
    if specification in ("na", "nd"):
        return "nested"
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
    if specification in ("d", "en"):
        return value
    text = _format(context, value, specification)
    if kind == "float":
        return _make_float(context, tp, _parse_formatted(text, False, False))
    return _make(context, tp, _formatted_integer(text, specification == "g", tp), "value")


def _member(value, name):
    if _kind(value) == "pointer":
        raise _RenderError("member access on a pointer requires ->")
    child = value.GetChildMemberWithName(name, lldb.eNoDynamicValues)
    if child.IsValid():
        return _raw(child)
    constant = _enum_constant_value(value, name)
    if constant is not None:
        return constant
    found = _field_location(_type(value), name)
    if found is not None:
        offset, member_type = found
        try:
            address = _object_address(value)
            if address:
                return _at_address(value, address + offset, member_type)
        except _EXPECTED:
            pass
    raise _RenderError("unknown member " + name)


def _object_address(value):
    return _address(_address_of(value))


def _declarative_read_bytes(context, address, length):
    target = context.GetTarget()
    process = target.GetProcess()
    error = lldb.SBError()
    if process.IsValid():
        data = process.ReadMemory(address, length, error)
        if error.Success() and data is not None:
            return bytes(data)
    resolved = target.ResolveFileAddress(address)
    if resolved.IsValid():
        error = lldb.SBError()
        data = target.ReadMemory(resolved, length, error)
        if error.Success() and data is not None:
            return bytes(data)
    raise _RenderError(error.GetCString() or "cannot read value name")


def _llvm_typed_value_name(context, implementation, target):
    try:
        value_names = _member(implementation, "ValueNames")
        buckets = _member(value_names, "Buckets")
        count = _integer(_member(value_names, "NumBuckets"))
        try:
            used = _member(value_names, "Used")
        except _EXPECTED:
            used = None
    except _EXPECTED:
        return None
    if not count or _kind(buckets) != "pointer" or _address(buckets) == 0:
        return None
    has_used = used is not None and _kind(used) == "pointer" and _address(used) != 0
    for index in range(count):
        if has_used:
            word = _integer(_index(used, index // 32))
            if not (word >> (index % 32)) & 1:
                continue
        try:
            pair = _index(buckets, index)
            key = _member(pair, "first")
            if _kind(key) != "pointer" or _address(key) != target:
                continue
            entry_pointer = _member(pair, "second")
        except _EXPECTED:
            continue
        entry_address = _address(entry_pointer) if _kind(entry_pointer) == "pointer" else 0
        if not entry_address:
            return ""
        try:
            entry = _at_address(entry_pointer, entry_address, _pointee(_type(entry_pointer)))
            length = _integer(_member(entry, "keyLength"))
            data_address = entry_address + _type_size(_type(entry))
        except _EXPECTED:
            return None
        if length <= 0:
            return ""
        if length > _MAX_STRING_BYTES:
            raise _RenderError("value name exceeds maxStringBytes")
        try:
            return _declarative_read_bytes(context, data_address, length).decode("utf-8", errors="replace")
        except _EXPECTED:
            return None
    return None


def _llvm_scan_value_name(context, implementation, target):
    width = _type_size(_named_type(context, "void *"))
    try:
        window = _declarative_read_bytes(context, implementation, 4096)
    except _EXPECTED:
        return None
    header = 2 * width + 8
    for offset in range(0, len(window) - header + 1, width):
        buckets = int.from_bytes(window[offset:offset + width], "little")
        used = int.from_bytes(window[offset + width:offset + 2 * width], "little")
        entries = int.from_bytes(window[offset + 2 * width:offset + 2 * width + 4], "little")
        count = int.from_bytes(window[offset + 2 * width + 4:offset + 2 * width + 8], "little")
        if not buckets or not used or not entries or not count:
            continue
        if entries > count or count & (count - 1) or count > 65536:
            continue
        words = (count + 31) // 32
        try:
            used_bytes = _declarative_read_bytes(context, used, words * 4)
        except _EXPECTED:
            continue
        bits = sum(bin(int.from_bytes(used_bytes[i * 4:i * 4 + 4], "little")).count("1") for i in range(words))
        if bits != entries:
            continue
        for index in range(count):
            word = int.from_bytes(used_bytes[(index // 32) * 4:(index // 32) * 4 + 4], "little")
            if not (word >> (index % 32)) & 1:
                continue
            try:
                pair = _declarative_read_bytes(context, buckets + index * 2 * width, 2 * width)
            except _EXPECTED:
                break
            if int.from_bytes(pair[0:width], "little") != target:
                continue
            entry_address = int.from_bytes(pair[width:2 * width], "little")
            if not entry_address:
                return ""
            try:
                length = int.from_bytes(_declarative_read_bytes(context, entry_address, width), "little")
            except _EXPECTED:
                continue
            if length <= 0:
                return ""
            if length > _MAX_STRING_BYTES:
                raise _RenderError("value name exceeds maxStringBytes")
            try:
                data = _declarative_read_bytes(context, entry_address + 2 * width, length)
            except _EXPECTED:
                continue
            return data.decode("utf-8", errors="replace")
    return None


def _llvm_value_name(context, receiver):
    value = context if receiver is None else receiver
    if _kind(value) == "pointer":
        value = _deref(value)
    try:
        if not _truth(_member(value, "HasName")):
            return ""
        value_type = _deref(_member(value, "VTy"))
        llvm_context = _member(value_type, "Context")
        impl_pointer = _member(llvm_context, "pImpl")
        impl_address = _address(impl_pointer)
    except _EXPECTED:
        raise _RenderError("getName() requires an LLVM Value layout")
    target = _object_address(value)
    try:
        name = _llvm_typed_value_name(context, _deref(impl_pointer), target)
        if name is not None:
            return name
    except _EXPECTED:
        pass
    name = _llvm_scan_value_name(context, impl_address, target)
    return name if name is not None else ""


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
    if _kind(value) != "pointer":
        value = _smart_pointer_operand(value, "dereference")
        if value is None:
            raise _RenderError("expected pointer")
    address = _address(value)
    if not address:
        raise _RenderError("cannot dereference null")
    element = _pointee(_type(value))
    _type_size(element)
    original = value.Dereference()
    if original.IsValid() and original.GetError().Success():
        if value.GetTarget().GetProcess().IsValid() or original.GetLoadAddress() == lldb.LLDB_INVALID_ADDRESS:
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
    if _kind(value) != "pointer" and not _is_array_type(_type(value)):
        value = _smart_pointer_operand(value, "index")
        if value is None:
            raise _RenderError("expected an array or pointer")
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


def _character_format(tp):
    if not tp.IsValid():
        return None
    tp = tp.GetCanonicalType().GetUnqualifiedType()
    name = tp.GetName() or ""
    if name not in ("char", "signed char", "unsigned char", "char8_t", "wchar_t", "char16_t", "char32_t"):
        return None
    try:
        width = _type_size(tp)
    except _EXPECTED:
        return None
    return {1: "s8b", 2: "sub", 4: "s32b"}.get(width)


def _type_names(value):
    names = []
    seen = set()
    def add(tp, depth=0):
        if depth >= _MAX_DEPTH or not tp.IsValid():
            return
        tp = tp.GetCanonicalType().GetUnqualifiedType()
        if not (tp.GetTypeClass() & (lldb.eTypeClassClass | lldb.eTypeClassStruct | lldb.eTypeClassUnion)):
            return
        label = tp.GetName()
        if label and label not in seen:
            seen.add(label)
            names.append((label, depth == 0))
        for index in range(tp.GetNumberOfDirectBaseClasses()):
            add(tp.GetDirectBaseClassAtIndex(index).GetType(), depth + 1)
    add(_layout_type(value))
    return names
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
                        if _kind(value) in ("int", "bool", "float", "pointer"):
                            child = self.value.CreateValueFromData(name, value.GetData(), value.GetType())
                        else:
                            child = value
                    elif value.GetLoadAddress() != lldb.LLDB_INVALID_ADDRESS:
                        child = self.value.CreateValueFromAddress(name, value.GetLoadAddress(), value.GetType())
                    elif _kind(value) in ("int", "bool") and _type_size(_type(value)) <= 8:
                        child = _make(self.value, value.GetType(), _integer(value), name)
                    else:
                        child = self.value.CreateValueFromData(name, value.GetData(), value.GetType())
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


def _discover_derived_providers(target):
    import os
    rules = [(pattern, rule, inheritable) for pattern, rule, inheritable in _RULES if _visible_rule(rule, _DEFAULT_VIEW)]
    masks = lldb.eTypeClassClass | lldb.eTypeClassStruct | lldb.eTypeClassUnion
    found = {}
    saved = None
    devnull = None
    try:
        saved = os.dup(2)
        devnull = os.open(os.devnull, os.O_WRONLY)
        os.dup2(devnull, 2)
    except OSError:
        saved = None
        devnull = None
    try:
        for module_index in range(target.GetNumModules()):
            types = target.GetModuleAtIndex(module_index).GetTypes(masks)
            for index in range(types.GetSize()):
                tp = types.GetTypeAtIndex(index)
                if not tp.IsValid():
                    continue
                tp = tp.GetCanonicalType().GetUnqualifiedType()
                name = tp.GetName() or ""
                if not name or any(pattern.fullmatch(name) for pattern, _rule, _inheritable in rules):
                    continue
                stack = [tp]
                seen = set()
                summary, synthetic = False, False
                while stack:
                    current = stack.pop()
                    key = current.GetCanonicalType().GetName() or ""
                    if key in seen:
                        continue
                    seen.add(key)
                    for base_index in range(current.GetNumberOfDirectBaseClasses()):
                        base = current.GetDirectBaseClassAtIndex(base_index).GetType().GetCanonicalType().GetUnqualifiedType()
                        base_name = base.GetName() or ""
                        for pattern, rule, inheritable in rules:
                            if inheritable and pattern.fullmatch(base_name):
                                summary = summary or rule[1] is not None or (len(rule) > 5 and rule[5])
                                synthetic = synthetic or rule[2] is not None
                        stack.append(base)
                if summary or synthetic:
                    found[name] = (summary, synthetic)
    finally:
        if saved is not None:
            os.dup2(saved, 2)
            os.close(saved)
        if devnull is not None:
            os.close(devnull)
    return found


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
    for regex, rule, _inheritable in _RULES:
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
    target = debugger.GetSelectedTarget()
    if target.IsValid():
        for type_name, (has_summary, has_synthetic) in _discover_derived_providers(target).items():
            specifier = lldb.SBTypeNameSpecifier(type_name, False)
            if has_summary:
                summary = lldb.SBTypeSummary.CreateWithFunctionName(_REGISTRATION + "._summary", flags)
                if not category.AddTypeSummary(specifier, summary):
                    raise _RenderError("cannot register LLDB derived summary for " + type_name)
            if has_synthetic:
                synthetic = lldb.SBTypeSynthetic.CreateWithClassName(_REGISTRATION + "._Synthetic", flags)
                if not category.AddTypeSynthetic(specifier, synthetic):
                    raise _RenderError("cannot register LLDB derived synthetic for " + type_name)
    category.SetEnabled(True)
`;
