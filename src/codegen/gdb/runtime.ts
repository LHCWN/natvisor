export const gdbImports = String.raw`
import gdb
import json
import math
import re
import struct

_json_quote = lambda text: json.dumps(text, ensure_ascii=False)
`;

export const gdbValues = String.raw`
_EXPECTED = (_RenderError, gdb.error)
_SYNTHETIC = {}
if not hasattr(gdb, "_natvisor_synthetic_serial"):
    gdb._natvisor_synthetic_serial = [1]
_synthetic_serial = gdb._natvisor_synthetic_serial


def _checked(value):
    if value.is_optimized_out or getattr(value, "is_unavailable", False):
        raise _RenderError("value is unavailable")
    return value


def _layout_type(value):
    return value.type.strip_typedefs().unqualified()


def _local_layout(value):
    return value if value is _UNKNOWN_TYPE or isinstance(value, gdb.Type) else _layout_type(value)


def _void_type(tp):
    return False if tp is _UNKNOWN_TYPE else tp.code == gdb.TYPE_CODE_VOID


def _type(value):
    return _layout_type(_checked(value))


def _type_kind(tp):
    if tp is _UNKNOWN_TYPE:
        return "other"
    code = tp.code
    if code == gdb.TYPE_CODE_BOOL:
        return "bool"
    if code in (gdb.TYPE_CODE_INT, gdb.TYPE_CODE_CHAR, gdb.TYPE_CODE_ENUM):
        return "int"
    if code == gdb.TYPE_CODE_PTR:
        return "pointer"
    if code == gdb.TYPE_CODE_FLT:
        return "float"
    return "other"


def _kind(value):
    return _type_kind(_type(value))


def _is_array_type(tp):
    return False if tp is _UNKNOWN_TYPE else tp.code == gdb.TYPE_CODE_ARRAY


def _is_record_type(tp):
    return False if tp is _UNKNOWN_TYPE else tp.code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION)


def _array_address(value):
    if _type(value).code != gdb.TYPE_CODE_ARRAY:
        return None
    address = _checked(value).address
    if address is None:
        raise _RenderError("array has no address")
    return int(address)


def _type_size(tp):
    if tp is _UNKNOWN_TYPE:
        return 1
    size = tp.sizeof
    if not isinstance(size, int) or size < 1 or tp.code == gdb.TYPE_CODE_VOID:
        raise _RenderError("type has no object size")
    return size


def _int_type(tp):
    if tp is _UNKNOWN_TYPE:
        return 64, False, 2
    tp = _integer_base(tp)
    if _type_kind(tp) not in ("int", "bool") or tp.sizeof > 8:
        raise _RenderError("expected an integer no wider than 64 bits")
    if tp.code == gdb.TYPE_CODE_BOOL:
        return tp.sizeof * 8, False, 0
    return tp.sizeof * 8, tp.is_signed, _rank(str(tp), tp.sizeof)


def _is_enum(tp):
    return False if tp is _UNKNOWN_TYPE else tp.code == gdb.TYPE_CODE_ENUM


def _integer_base(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    return tp.target().strip_typedefs().unqualified() if _is_enum(tp) else tp


def _enum_member(tp, name):
    for label, number in _enum_members(tp):
        if label == name:
            return number
    return None


def _lookup_enum_constant(context, scope, name):
    tp = _resolve_scope_type(context, scope)
    if _is_enum(tp):
        number = _enum_member(tp, name)
        if number is not None:
            return tp, number
        raise _RenderError("unknown enumerator: " + scope + "::" + name)
    found = _nested_enum_constant(tp, name)
    if found is not None:
        return found
    raise _RenderError("unknown enumerator: " + scope + "::" + name)


def _nested_enum_constant(tp, name):
    label = str(tp)
    try:
        output = gdb.execute("info types ^" + re.escape(label) + "::", to_string=True)
    except gdb.error:
        return None
    for line in output.splitlines():
        match = re.match(r"^\d+:\t(.+);$", line)
        if match is None:
            continue
        try:
            candidate = gdb.lookup_type(match.group(1))
        except gdb.error:
            continue
        if candidate.code != gdb.TYPE_CODE_ENUM:
            continue
        try:
            number = _enum_member(candidate, name)
        except _RenderError:
            continue
        if number is not None:
            return candidate, number
    return None


def _enum_constant_in_type(tp, name, depth=0):
    if depth >= _MAX_DEPTH:
        return None
    try:
        tp = tp.strip_typedefs().unqualified()
    except gdb.error:
        return None
    if tp.code == gdb.TYPE_CODE_ENUM:
        try:
            number = _enum_member(tp, name)
        except _RenderError:
            return None
        return (tp, number) if number is not None else None
    if tp.code not in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
        return None
    found = _nested_enum_constant(tp, name)
    if found is not None:
        return found
    for field in tp.fields():
        if field.is_base_class:
            found = _enum_constant_in_type(field.type, name, depth + 1)
            if found is not None:
                return found
    return None


def _enum_constant_value(value, name):
    found = _enum_constant_in_type(_type(value), name)
    if found is None:
        return None
    enum_type, number = found
    return _make(value, enum_type, number)


def _enum_members(tp):
    bits, signed, _ = _int_type(tp)
    for member in tp.fields():
        number = member.enumval % (1 << bits)
        if signed and number >= (1 << (bits - 1)):
            number -= 1 << bits
        yield member.name.rsplit("::", 1)[-1], number


def _integer(value):
    _int_type(_type(value))
    return int(value)


def _float(value):
    tp = _type(value)
    if _type_kind(tp) != "float":
        raise _RenderError("expected floating-point value")
    if _type_size(tp) not in (4, 8):
        raise _RenderError("unsupported floating-point width")
    return float(value)


def _address(value):
    if _kind(value) != "pointer":
        raise _RenderError("expected pointer")
    return int(value)


def _address_of(value):
    result = _checked(value).address
    if result is None:
        raise _RenderError("value has no address")
    return result


def _pointee(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    return tp.target().strip_typedefs().unqualified()


def _pointer_type(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    return tp.pointer()


def _member_type(tp, name, depth=0):
    if tp is _UNKNOWN_TYPE:
        return tp
    try:
        tp = tp.strip_typedefs().unqualified()
    except gdb.error:
        raise _RenderError("expected an aggregate type for member " + name)
    if tp.code not in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
        found = _enum_constant_in_type(tp, name)
        if found is not None:
            return found[0]
        raise _RenderError("expected an aggregate type for member " + name)
    if depth >= _MAX_DEPTH:
        raise _RenderError("expected an aggregate type for member " + name)
    fields = tp.fields()
    for field in fields:
        if field.name == name and not field.is_base_class:
            return field.type.strip_typedefs().unqualified()
    for field in fields:
        if field.is_base_class or field.name is None:
            try:
                return _member_type(field.type.strip_typedefs(), name, depth + 1)
            except _RenderError:
                continue
    found = _enum_constant_in_type(tp, name)
    if found is not None:
        return found[0]
    raise _RenderError("unknown member " + name)


def _index_type(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    if tp.code not in (gdb.TYPE_CODE_ARRAY, gdb.TYPE_CODE_PTR):
        raise _RenderError("expected array or pointer type")
    return _pointee(tp)


def _same_pointee(a, b):
    return _pointee(_type(a)) == _pointee(_type(b))


def _owner_type(context):
    if isinstance(context, gdb.Type):
        owner = context.strip_typedefs().unqualified()
    else:
        owner = _layout_type(context)
    if owner.code == gdb.TYPE_CODE_PTR:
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


def _lookup_type_name(name):
    try:
        return gdb.lookup_type(name).strip_typedefs().unqualified()
    except gdb.error:
        return None


def _base_type_names(tp, depth=0, seen=None):
    if depth >= _MAX_DEPTH or tp.code not in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
        return []
    if seen is None:
        seen = set()
    key = str(tp)
    if key in seen:
        return []
    seen.add(key)
    names = []
    for field in tp.fields():
        if not (field.is_base_class or field.name is None):
            continue
        try:
            base = field.type.strip_typedefs().unqualified()
        except gdb.error:
            continue
        names.append(str(base))
        names.extend(_base_type_names(base, depth + 1, seen))
    return names


def _field_typedef(tp, base, depth=0, seen=None):
    if depth >= _MAX_DEPTH or tp.code not in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
        return None
    if seen is None:
        seen = set()
    key = str(tp)
    if key in seen:
        return None
    seen.add(key)
    fields = tp.fields()
    for field in fields:
        try:
            label = str(field.type).strip()
        except gdb.error:
            label = ""
        last = label.rsplit("::", 1)[-1] if "::" in label else label
        if last == base:
            try:
                return field.type.strip_typedefs().unqualified()
            except gdb.error:
                pass
        if field.is_base_class or field.name is None:
            try:
                nested = field.type.strip_typedefs().unqualified()
            except gdb.error:
                continue
            found = _field_typedef(nested, base, depth + 1, seen)
            if found is not None:
                return found
    for field in fields:
        if not (field.is_base_class or field.name is None):
            continue
        try:
            nested = field.type.strip_typedefs().unqualified()
        except gdb.error:
            continue
        found = _field_typedef(nested, base, depth + 1, seen)
        if found is not None:
            return found
    return None


def _resolve_owner_type(owner, base):
    owner_name = owner.name or str(owner)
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
        found = _lookup_type_name(candidate)
        if found is not None:
            return found
    found = _field_typedef(owner, base)
    if found is not None:
        return found
    if base == "value_type":
        try:
            types = []
            index = 0
            while index < 16:
                try:
                    argument = owner.template_argument(index)
                except Exception:
                    break
                if isinstance(argument, gdb.Type):
                    types.append(argument)
                index += 1
            if len(types) == 1:
                return types[0].strip_typedefs().unqualified()
        except Exception:
            pass
    return _lookup_type_name(base)


def _template_argument_for_owner(owner, index):
    try:
        return owner.template_argument(index - 1)
    except Exception:
        raise _RenderError("unavailable template argument $T" + str(index))


def _template_type(context, index):
    argument = _template_argument_for_owner(_owner_type(context), index)
    if not isinstance(argument, gdb.Type):
        raise _RenderError("template parameter $T" + str(index) + " is not a type")
    return argument.strip_typedefs().unqualified()


def _template_value(context, index):
    argument = _template_argument_for_owner(_owner_type(context), index)
    if isinstance(argument, gdb.Type):
        raise _RenderError("template parameter $T" + str(index) + " is not a value")
    return argument


def _template_label(context, index):
    owner = _owner_type(context)
    try:
        argument = owner.template_argument(index - 1)
    except Exception:
        raise _RenderError("unavailable template argument $T" + str(index))
    if isinstance(argument, gdb.Type):
        return str(argument)
    try:
        kind = _type_kind(_type(argument))
        if kind in ("int", "bool"):
            return str(_integer(argument))
        if kind == "float":
            return str(_float(argument))
        if kind == "pointer":
            return format(_address(argument), "#x")
    except _EXPECTED:
        pass
    return str(argument)


def _resolve_scope_type(context, scope):
    if scope.startswith("$T"):
        parts = scope.split("::")
        match = re.fullmatch(r"\$T([1-9]\d*)", parts[0])
        if match is None:
            raise _RenderError("unavailable type: " + scope)
        tp = _template_type(context, int(match.group(1)))
        for part in parts[1:]:
            found = _resolve_owner_type(tp, part)
            if found is None:
                raise _RenderError("unavailable type: " + scope)
            tp = found
        return tp
    tp = _lookup_type_name(scope)
    if tp is None:
        tp = _resolve_owner_type(_owner_type(context), scope)
    if tp is None:
        raise _RenderError("unavailable type: " + scope)
    return tp


def _named_type(context, name):
    base, stars = _split_type_name(name)
    owner = _owner_type(context)
    if base.startswith("$T"):
        match = re.fullmatch(r"\$T([1-9]\d*)", base)
        if match is None:
            raise _RenderError("invalid template parameter " + base)
        tp = _template_type(context, int(match.group(1)))
    elif base in ("size_t", "ptrdiff_t"):
        tp = _size_type(context, base == "ptrdiff_t")
    else:
        aliases = {"signed": "int", "unsigned": "unsigned int", "signed int": "int",
                   "short int": "short", "long int": "long", "long long int": "long long",
                   "signed char": "signed char", "signed short": "short", "signed long": "long",
                   "unsigned short int": "unsigned short", "unsigned long int": "unsigned long",
                   "unsigned long long int": "unsigned long long"}
        tp = _lookup_type_name(aliases.get(base, base)) if "::" in base else None
        if tp is None:
            tp = _resolve_owner_type(owner, base)
        if tp is None:
            raise _RenderError("unavailable type: " + name)
    for _ in range(stars):
        tp = tp.pointer()
    return tp.strip_typedefs().unqualified()


def _read_uint(context, address, width):
    names = {1: "unsigned char", 2: "unsigned short", 4: "unsigned int", 8: "unsigned long long"}
    tp = _named_type(context, names.get(width, "unsigned long long"))
    try:
        pointer = gdb.Value(address).cast(tp.pointer())
        return int(pointer.dereference())
    except gdb.error as error:
        raise _RenderError(str(error))


def _size_type(context, signed=False):
    width = _type_size(_named_type(context, "void *"))
    return _abi_integer_type(context, signed, width)


def _typedef_type(_context, name):
    try:
        return gdb.lookup_type(name).strip_typedefs().unqualified()
    except gdb.error:
        return None


def _make(context, tp, number):
    return gdb.Value(number).cast(tp)


def _make_float(context, tp, number, name="value"):
    size = _type_size(tp)
    if size not in (4, 8):
        raise _RenderError("unsupported floating-point width")
    try:
        if size == 4:
            number = struct.unpack("<f", struct.pack("<f", number))[0]
        return gdb.Value(number).cast(tp)
    except (OverflowError, struct.error, gdb.error):
        raise _RenderError("cannot create floating-point value")


def _make_synthetic(parent, depth, view, name, rule_id, summary, children, budget):
    tp = _named_type(parent, "void *")
    width = _type_size(tp)
    base = 0x4e41545600000000 if width >= 8 else 0xde410000
    token = base + _synthetic_serial[0]
    _synthetic_serial[0] += 1
    _SYNTHETIC[token] = (rule_id, summary, children, parent, depth, view, budget)
    return _make(parent, tp, token)


def _synthetic_entry(value):
    if not _SYNTHETIC:
        return None
    try:
        tp = _type(value)
        if _type_kind(tp) != "pointer" or not _void_type(_pointee(tp)):
            return None
        return _SYNTHETIC.get(_address(value))
    except _EXPECTED:
        return None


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
    if kind != "int" or tp.code in (gdb.TYPE_CODE_BOOL, gdb.TYPE_CODE_ENUM, gdb.TYPE_CODE_CHAR):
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
        return _make(context, tp, _parse_formatted(text, False, False))
    return _make_int(context, _formatted_integer(text, specification == "g", tp), tp)


def _member(value, name):
    if _kind(value) == "pointer":
        raise _RenderError("member access on a pointer requires ->")
    try:
        return _checked(value[name])
    except gdb.error:
        constant = _enum_constant_value(value, name)
        if constant is None:
            raise _RenderError("unknown member " + name)
        return constant


def _deref(value):
    if _kind(value) != "pointer":
        value = _smart_pointer_operand(value, "dereference")
        if value is None:
            raise _RenderError("expected pointer")
    if not _address(value):
        raise _RenderError("cannot dereference null")
    _type_size(_pointee(_type(value)))
    return _checked(value.dereference())


def _object_address(value):
    return int(_address_of(value))


def _declarative_read_bytes(address, length):
    try:
        return gdb.selected_inferior().read_memory(address, length).tobytes()
    except gdb.error as error:
        raise _RenderError(str(error))


def _llvm_typed_value_name(implementation, target):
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
        if _kind(entry_pointer) != "pointer" or _address(entry_pointer) == 0:
            return ""
        try:
            entry = _deref(entry_pointer)
            length = _integer(_member(entry, "keyLength"))
            data_address = _address(entry_pointer) + _type_size(_type(entry))
        except _EXPECTED:
            return None
        if length <= 0:
            return ""
        if length > _MAX_STRING_BYTES:
            raise _RenderError("value name exceeds maxStringBytes")
        try:
            return _declarative_read_bytes(data_address, length).decode("utf-8", errors="replace")
        except _EXPECTED:
            return None
    return None


def _llvm_scan_value_name(context, implementation, target):
    width = _type_size(_named_type(context, "void *"))
    try:
        window = _declarative_read_bytes(implementation, 4096)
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
            used_bytes = _declarative_read_bytes(used, words * 4)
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
                pair = _declarative_read_bytes(buckets + index * 2 * width, 2 * width)
            except _EXPECTED:
                break
            if int.from_bytes(pair[0:width], "little") != target:
                continue
            entry_address = int.from_bytes(pair[width:2 * width], "little")
            if not entry_address:
                return ""
            try:
                length = int.from_bytes(_declarative_read_bytes(entry_address, width), "little")
            except _EXPECTED:
                continue
            if length <= 0:
                return ""
            if length > _MAX_STRING_BYTES:
                raise _RenderError("value name exceeds maxStringBytes")
            try:
                data = _declarative_read_bytes(entry_address + 2 * width, length)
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
        name = _llvm_typed_value_name(_deref(impl_pointer), target)
        if name is not None:
            return name
    except _EXPECTED:
        pass
    name = _llvm_scan_value_name(context, impl_address, target)
    return name if name is not None else ""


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
    if tp.code == gdb.TYPE_CODE_PTR:
        return _pointee(tp), None
    if tp.code == gdb.TYPE_CODE_ARRAY:
        low, high = tp.range()
        if low != 0:
            raise _RenderError("only zero-based arrays are supported")
        return _pointee(tp), high + 1
    raise _RenderError("expected an array or pointer")


def _index(value, index):
    if _kind(value) != "pointer" and not _is_array_type(_type(value)):
        value = _smart_pointer_operand(value, "index")
        if value is None:
            raise _RenderError("expected an array or pointer")
    _, available = _element_type(value)
    if available is None:
        return _deref(_offset(value, index))
    if not 0 <= index < available:
        raise _RenderError("array index out of range")
    return _checked(value[index])


def _raw_segment(value):
    tp = _type(value)
    if tp.code == gdb.TYPE_CODE_ARRAY:
        _, count = _element_type(value)
        return _indexed(count, lambda i: _index(value, i))
    if tp.code not in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
        return 0, None, None
    fields = [field for field in tp.fields() if field.name or field.is_base_class]
    def read(index):
        field = fields[index]
        name = field.name or str(field.type)
        return name, _checked(value.cast(field.type) if field.is_base_class else value[field])
    return len(fields), read, lambda i: fields[i].name or str(fields[i].type)


def _type_name(value):
    tp = _layout_type(value)
    return (tp.name or tp.tag) if tp.code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION) else None


def _character_format(tp):
    try:
        tp = tp.strip_typedefs().unqualified()
    except gdb.error:
        return None
    name = (tp.name or tp.tag or "").replace("const ", "").replace("volatile ", "").strip()
    if name not in ("char", "signed char", "unsigned char", "char8_t", "wchar_t", "char16_t", "char32_t") and tp.code != gdb.TYPE_CODE_CHAR:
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
        if depth >= _MAX_DEPTH:
            return
        try:
            tp = tp.strip_typedefs().unqualified()
        except gdb.error:
            return
        if tp.code not in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
            return
        label = tp.name or tp.tag
        if label and label not in seen:
            seen.add(label)
            names.append((label, depth == 0))
        for field in tp.fields():
            if field.is_base_class:
                add(field.type, depth + 1)
    add(_layout_type(value))
    return names
`;

export const gdbRegistration = String.raw`
class _Printer:
    def __init__(self, value, rule):
        self.value = value
        self.rule = rule

    def to_string(self):
        try:
            return self.rule[1](self.value, text=_STRING_VIEW) if self.rule[1] else None
        except _EXPECTED as error:
            return _message(self.rule[0], error)


class _ExpandedPrinter(_Printer):
    def children(self):
        try:
            for name, child in _pairs(self.rule[2], self.value):
                if _kind(child) in ("int", "bool", "float", "pointer") and child.is_lazy:
                    child.fetch_lazy()
                yield name, child
        except _EXPECTED as error:
            gdb.write(_message(self.rule[0], error) + "\n", gdb.STDERR)


class _SyntheticPrinter:
    _natvisor_synthetic = True

    def __init__(self, entry):
        self.rule_id, self.summary_fn, self.children_fn, self.parent, self.depth, self.view, self.budget = entry

    def to_string(self):
        if self.summary_fn is None:
            return None
        try:
            return self.summary_fn(self.parent, self.view, self.depth + 1)
        except _EXPECTED as error:
            return _message(self.rule_id, error)

    def children(self):
        if self.children_fn is None:
            return
        try:
            if self.depth >= _MAX_DEPTH:
                raise _RenderError("nested expansion depth exceeded")
            for name, child in _pairs(self.children_fn, self.parent, self.depth + 1, self.view, self.budget):
                if _kind(child) in ("int", "bool", "float", "pointer") and child.is_lazy:
                    child.fetch_lazy()
                yield name, child
        except _EXPECTED as error:
            gdb.write(_message(self.rule_id, error) + "\n", gdb.STDERR)


def _lookup(value):
    synthetic = _synthetic_entry(value)
    if synthetic is not None:
        return _SyntheticPrinter(synthetic)
    rule = _select(value, text=_STRING_VIEW)
    if rule is None:
        return None
    if rule[1] is not None and rule[2] is None:
        # GDB pretty printers with only to_string otherwise replace the raw
        # rendering. Expose the default children alongside the summary.
        rule = (rule[0], rule[1], lambda v, depth, budget, view=_DEFAULT_VIEW: (_raw_segment(v),))
    return _ExpandedPrinter(value, rule) if rule[2] is not None else _Printer(value, rule)


_lookup.name = _REGISTRATION


def register_natvisor(objfile=None):
    """Register on an objfile or globally when sourced as a command."""
    printers = objfile.pretty_printers if objfile is not None else gdb.pretty_printers
    for index, previous in enumerate(printers):
        if getattr(previous, "_natvisor_registration", None) == _REGISTRATION:
            printers[index] = _lookup
            break
    else:
        printers.append(_lookup)


_lookup._natvisor_registration = _REGISTRATION
register_natvisor(gdb.current_objfile())
`;
