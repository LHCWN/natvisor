// C integer rules use metadata supplied by each debugger. These helpers
// operate on typed values produced by generated Python expressions.
export const scalars = String.raw`
class _RenderError(Exception):
    pass


_STRING_LITERAL_TYPE = object()
_UNKNOWN_TYPE = object()
_ACTIVE_VIEW = [_DEFAULT_VIEW]


class _ViewScope:
    def __init__(self, view):
        self.view = view
        self.previous = None

    def __enter__(self):
        self.previous = _ACTIVE_VIEW[0]
        _ACTIVE_VIEW[0] = self.view
        return self

    def __exit__(self, *_):
        _ACTIVE_VIEW[0] = self.previous
        return False


def _view_scope(view):
    return _ViewScope(view)


def _view_aware(index):
    def decorate(function):
        def wrapper(*args, **kwargs):
            if "view" in kwargs:
                view = kwargs["view"]
            elif len(args) > index:
                view = args[index]
            else:
                view = _DEFAULT_VIEW
            with _view_scope(view):
                return function(*args, **kwargs)
        return wrapper
    return decorate


def _view_aware_generator(index):
    def decorate(function):
        def wrapper(*args, **kwargs):
            if "view" in kwargs:
                view = kwargs["view"]
            elif len(args) > index:
                view = args[index]
            else:
                view = _DEFAULT_VIEW
            with _view_scope(view):
                yield from function(*args, **kwargs)
        return wrapper
    return decorate


def _view_generator(iterator, view):
    with _view_scope(view):
        yield from iterator


def _split_type_name(name):
    depth = 0
    parts = []
    current = ""
    for ch in name:
        if ch == "<":
            depth += 1
            current += ch
        elif ch == ">":
            depth -= 1
            current += ch
        elif ch.isspace() and depth == 0:
            if current:
                parts.append(current)
                current = ""
        else:
            current += ch
    if current:
        parts.append(current)
    stars = 0
    words = []
    for part in parts:
        if part == "*":
            stars += 1
        elif part in ("&", "&&"):
            raise _RenderError("reference types are not supported as cast targets")
        elif part in ("const", "volatile"):
            continue
        else:
            words.append(part)
    if not words:
        raise _RenderError("invalid type name: " + name)
    return " ".join(words), stars


def _string_literal_type(context):
    return _STRING_LITERAL_TYPE


def _string_literal(context, text):
    if "$T" not in text:
        return text
    return re.sub(r"\$T([1-9]\d*)", lambda match: _template_label(context, int(match.group(1))), text)


def _template_constant_type(context, index):
    return _type(_template_value(context, index))


def _template_constant(context, index):
    return _template_value(context, index)


def _rank(name, size):
    name = name.replace("unsigned ", "").replace("signed ", "").strip()
    if name in ("bool", "char", "signed", "unsigned") and size == 1:
        return 0
    if "short" in name:
        return 1
    if "long long" in name:
        return 4
    if "long" in name:
        return 3
    return 2 if size >= 4 else size - 1


_integer_types = (
    ("int", "unsigned int"),
    ("long", "unsigned long"),
    ("long long", "unsigned long long"),
)


def _abi_integer_type(context, signed, width):
    name = "ptrdiff_t" if signed else "size_t"
    for spelling in (name, "std::" + name):
        tp = _typedef_type(context, spelling)
        if tp is not None and _type_kind(tp) == "int" and not _is_enum(tp) and _type_size(tp) == width:
            if _int_type(tp)[1] == signed:
                return tp
    # Without typedef metadata, use the usual ILP32, LP64 or LLP64 type.
    for pair in _integer_types:
        tp = _named_type(context, pair[0] if signed else pair[1])
        if _type_size(tp) == width:
            return tp
    raise _RenderError("no integer type matches the target pointer width")


def _fits(number, bits, signed):
    limit = 1 << (bits - signed)
    return (-limit if signed else 0) <= number < limit


def _make_int(context, number, tp, wrap=False):
    bits, signed, _ = _int_type(tp)
    if wrap or not signed:
        number %= 1 << bits
        if signed and number >= (1 << (bits - 1)):
            number -= 1 << bits
    if not _fits(number, bits, signed):
        raise _RenderError("signed integer overflow")
    return _make(context, tp, number)


def _constant_type(context, text):
    digits = text.rstrip("uUlL")
    suffix = text[len(digits):].lower()
    decimal = not digits.startswith("0")
    base = 16 if digits[:2].lower() == "0x" else 2 if digits[:2].lower() == "0b" else 10 if decimal else 8
    number = int(digits, base)
    for signed_name, unsigned_name in _integer_types[suffix.count("l"):]:
        for name in ([unsigned_name] if "u" in suffix else [signed_name] if decimal else [signed_name, unsigned_name]):
            tp = _named_type(context, name)
            bits, signed, _ = _int_type(tp)
            if _fits(number, bits, signed):
                return tp, number
    raise _RenderError("integer literal exceeds supported target types")


def _constant(context, text):
    tp, number = _constant_type(context, text)
    return _make(context, tp, number)


def _constant_float_type(context, text):
    suffix = text[-1:]
    name = "float" if suffix in ("f", "F") else "double"
    body = text[:-1] if suffix in ("f", "F") else text
    try:
        number = float(body)
    except ValueError:
        raise _RenderError("invalid floating-point literal")
    if number != number or number in (float("inf"), float("-inf")):
        raise _RenderError("floating-point literal out of range")
    return _named_type(context, name), number


def _constant_float(context, text):
    tp, number = _constant_float_type(context, text)
    return _make_float(context, tp, number)


def _boolean(context, outcome):
    return _make(context, _named_type(context, "bool"), int(outcome))


def _truth(value):
    if _kind(value) == "pointer":
        return _address(value) != 0
    if _kind(value) == "float":
        return _float(value) != 0
    return _integer(value) != 0


def _numeric_float(value):
    if _kind(value) == "float":
        return _float(value)
    return float(_integer(value))


def _narrow_float(number, tp):
    size = _type_size(tp)
    if size == 4:
        try:
            return struct.unpack("<f", struct.pack("<f", number))[0]
        except OverflowError:
            return math.copysign(float("inf"), number)
        except struct.error:
            raise _RenderError("invalid floating-point result")
    if size == 8:
        return number
    raise _RenderError("unsupported floating-point width")


def _float_usual(context, a, b):
    floating = [tp for tp in (a, b) if _type_kind(tp) == "float"]
    if not floating:
        raise _RenderError("expected floating-point type")
    for tp in floating:
        if _type_size(tp) not in (4, 8):
            raise _RenderError("unsupported floating-point width")
    if any(_type_size(tp) == 8 for tp in floating):
        return _named_type(context, "double")
    return _named_type(context, "float")


def _promote(context, tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    if _type_kind(tp) == "float":
        return tp
    tp = _integer_base(tp)
    bits, signed, rank = _int_type(tp)
    if rank < 2:
        int_type = _named_type(context, "int")
        int_bits, _, _ = _int_type(int_type)
        return int_type if signed or bits < int_bits else _named_type(context, "unsigned int")
    return tp


def _usual(context, a, b):
    a, b = _promote(context, a), _promote(context, b)
    ab, sa, ra = _int_type(a)
    bb, sb, rb = _int_type(b)
    if ra < rb or (ra == rb and sa and not sb):
        a, b, ab, bb, sa, sb, ra, rb = b, a, bb, ab, sb, sa, rb, ra
    if sa == sb or not sa or ab > bb:
        return a
    return _named_type(context, _integer_types[ra - 2][1])


def _has_layout(probe):
    try:
        probe()
        return True
    except _EXPECTED:
        return False


def _try_layout(probe):
    try:
        return probe()
    except _EXPECTED:
        return None


def _pointer_layout(tp):
    if tp is _UNKNOWN_TYPE:
        return _UNKNOWN_TYPE
    if _type_kind(tp) != "pointer":
        raise _RenderError("expected pointer type")
    return _pointee(tp)


def _deref_type(tp):
    if tp is _UNKNOWN_TYPE:
        return _UNKNOWN_TYPE
    if _type_kind(tp) == "pointer":
        return _pointee(tp)
    return _UNKNOWN_TYPE


def _indexed_type(tp, index_type):
    _int_type(index_type)
    if tp is _UNKNOWN_TYPE:
        return _UNKNOWN_TYPE
    if _type_kind(tp) != "pointer" and not _is_array_type(tp):
        return _UNKNOWN_TYPE
    return _index_type(tp)


def _sequence(left, right):
    return right


def _sequence_type(first, second):
    return second


def _cast_type(context, name, operand):
    target = _named_type(context, name)
    if name == "void":
        return target
    if name == "bool":
        return _logical_type(context, operand)
    if operand is _UNKNOWN_TYPE:
        return target
    target_kind, operand_kind = _type_kind(target), _type_kind(operand)
    if target_kind == "pointer":
        if operand_kind != "pointer":
            if operand_kind == "other":
                if not _is_array_type(operand):
                    raise _RenderError("pointer cast requires an integer, pointer or array")
            elif operand_kind == "float":
                raise _RenderError("pointer cast requires an integer or pointer")
            else:
                _int_type(operand)
    elif target_kind == "float":
        if operand_kind not in ("int", "bool", "float"):
            raise _RenderError("unsupported floating-point cast")
        if operand_kind != "float":
            _int_type(operand)
    else:
        target_bits, _signed, _rank = _int_type(target)
        if operand_kind == "pointer":
            pointer_bits = _type_size(_named_type(context, "void *")) * 8
            if target_bits < pointer_bits:
                raise _RenderError("integer cast cannot hold a pointer")
        elif operand_kind != "float":
            _int_type(operand)
    return target


def _reinterpret_local_type(context, source, name):
    target = _named_type(context, name)
    if _type_kind(source) not in ("int", "float") or _type_kind(target) not in ("int", "float"):
        raise _RenderError("local bit reinterpretation requires scalar integer or floating-point types")
    if _is_enum(source) or _is_enum(target):
        raise _RenderError("local bit reinterpretation does not support enum types")
    if _type_size(source) != _type_size(target):
        raise _RenderError("local bit reinterpretation requires matching type widths")
    return target


def _reinterpret_local(context, value, name):
    source = _type(value)
    target = _reinterpret_local_type(context, source, name)
    size = _type_size(source)
    if _type_kind(source) == "float":
        if size == 4:
            payload = struct.pack("<f", _float(value))
        elif size == 8:
            payload = struct.pack("<d", _float(value))
        else:
            raise _RenderError("unsupported floating-point width")
    else:
        bits, _signed, _ = _int_type(source)
        payload = (_integer(value) % (1 << bits)).to_bytes(size, "little")
    if _type_kind(target) == "float":
        if size == 4:
            number = struct.unpack("<f", payload)[0]
        elif size == 8:
            number = struct.unpack("<d", payload)[0]
        else:
            raise _RenderError("unsupported floating-point width")
        return _make_float(context, target, number)
    bits, signed, _ = _int_type(target)
    number = int.from_bytes(payload, "little")
    if signed and number >= (1 << (bits - 1)):
        number -= 1 << bits
    return _make_int(context, number, target)


def _sizeof_type(context, name):
    _type_size(_named_type(context, name))
    return _size_type(context)


def _logical_type(context, *types):
    for scalar in types:
        if scalar is _UNKNOWN_TYPE:
            continue
        if _type_kind(scalar) not in ("bool", "int", "pointer", "float"):
            raise _RenderError("expected scalar type in condition")
    return _named_type(context, "bool")


def _binary_type(context, op, left, right):
    if op in ("&&", "||"):
        return _logical_type(context, left, right)
    if left is _UNKNOWN_TYPE or right is _UNKNOWN_TYPE:
        if op in ("==", "!=", "<", "<=", ">", ">="):
            return _named_type(context, "bool")
        return _UNKNOWN_TYPE
    left_kind, right_kind = _type_kind(left), _type_kind(right)
    if "other" in (left_kind, right_kind):
        if op in ("==", "!="):
            return _named_type(context, "bool")
        if op in ("+", "-"):
            return _UNKNOWN_TYPE
    lp, rp = left_kind == "pointer", right_kind == "pointer"
    if lp or rp:
        if lp != rp:
            _int_type(right if lp else left)
        if op in ("==", "!="):
            return _named_type(context, "bool")
        if lp and rp and op == "-":
            return _size_type(context, True)
        if lp != rp and (op == "+" or (op == "-" and lp)):
            return left if lp else right
        raise _RenderError("unsupported pointer operation")
    if left_kind == "float" or right_kind == "float":
        if left_kind not in ("int", "bool", "float") or right_kind not in ("int", "bool", "float"):
            raise _RenderError("unsupported floating-point operand")
        if op in ("==", "!=", "<", "<=", ">", ">="):
            return _named_type(context, "bool")
        if op in ("+", "-", "*", "/"):
            return _float_usual(context, left, right)
        raise _RenderError("unsupported floating-point operation")
    _int_type(right)
    tp = _promote(context, left) if op in ("<<", ">>") else _usual(context, left, right)
    return _named_type(context, "bool") if op in ("==", "!=", "<", "<=", ">", ">=") else tp


def _conditional_type(context, condition, yes, no):
    _logical_type(context, condition)
    return _ternary_type(context, yes, no)


def _ternary_type(context, yes, no):
    if yes == no:
        return yes
    if yes is _UNKNOWN_TYPE or no is _UNKNOWN_TYPE:
        return _UNKNOWN_TYPE
    yes_kind, no_kind = _type_kind(yes), _type_kind(no)
    if yes_kind in ("int", "bool") and no_kind in ("int", "bool"):
        return _usual(context, yes, no)
    if yes_kind == "float" or no_kind == "float":
        if yes_kind in ("int", "bool", "float") and no_kind in ("int", "bool", "float"):
            return _float_usual(context, yes, no)
    if yes_kind == "pointer" and no_kind == "pointer":
        if _void_type(_pointee(yes)) and not _void_type(_pointee(no)):
            return no
        return yes
    raise _RenderError("conditional arms have unsupported mixed types")


def _ternary(context, condition, yes, no, yes_type, no_type):
    tp = _ternary_type(context, yes_type, no_type)
    value = yes() if condition else no()
    if tp is _UNKNOWN_TYPE:
        return value
    if _type(value) == tp:
        return value
    if _type_kind(tp) == "float":
        return _make_float(context, tp, _narrow_float(_numeric_float(value), tp))
    if _type_kind(tp) == "pointer":
        number = _address(value) if _kind(value) == "pointer" else _integer(value)
        return _make(context, tp, number)
    return _make_int(context, _integer(value), tp)


def _converted(number, tp):
    bits, signed, _ = _int_type(tp)
    return number if signed else number % (1 << bits)


def _parse_formatted(text, integer, decimal):
    try:
        if integer:
            return int(text) if decimal else int(float(text))
        return float(text)
    except (ValueError, OverflowError):
        raise _RenderError("invalid formatted number")


def _formatted_integer(text, decimal, tp):
    number = _parse_formatted(text, True, decimal)
    bits, signed, _ = _int_type(tp)
    if not _fits(number, bits, signed):
        raise _RenderError("formatted value does not fit target type")
    return number


def _cast(context, name, value):
    tp = _named_type(context, name)
    if name == "void":
        return value
    if name == "bool":
        return _boolean(context, _truth(value))
    kind = _type_kind(tp)
    if kind == "pointer":
        if _kind(value) == "pointer":
            return _make(context, tp, _address(value))
        if _kind(value) == "other":
            address = _array_address(value)
            if address is None:
                raise _RenderError("pointer cast requires an integer, pointer or array")
            return _make(context, tp, address)
        if _kind(value) == "float":
            raise _RenderError("pointer cast requires an integer or pointer")
        bits = _type_size(tp) * 8
        number = _integer(value) % (1 << bits)
        return _make(context, tp, number)
    if kind == "float":
        if _kind(value) == "float":
            number = _float(value)
        elif _kind(value) in ("int", "bool"):
            number = float(_integer(value))
        else:
            raise _RenderError("unsupported cast to floating-point type")
        return _make_float(context, tp, _narrow_float(number, tp))
    if _kind(value) == "pointer":
        bits, _signed, _ = _int_type(tp)
        pointer_bits = _type_size(_named_type(context, "void *")) * 8
        if bits < pointer_bits:
            raise _RenderError("integer cast cannot hold a pointer")
        return _make_int(context, _address(value), tp)
    if _kind(value) == "float":
        number = _float(value)
        if number != number or number in (float("inf"), float("-inf")):
            raise _RenderError("floating-point conversion is not finite")
        number = int(number)
        bits, signed, _ = _int_type(tp)
        if not _fits(number, bits, signed):
            raise _RenderError("floating-point conversion out of range")
        return _make_int(context, number, tp)
    return _make_int(context, _integer(value), tp, wrap=True)


def _sizeof(context, name):
    return _make(context, _size_type(context), _type_size(_named_type(context, name)))


def _unary(context, operator, value):
    if operator == "*":
        return _deref(value)
    if operator == "&":
        return _address_of(value)
    if operator == "!":
        return _boolean(context, not _truth(value))
    tp = _type(value)
    if _type_kind(tp) == "float":
        if operator == "+":
            return value
        if operator == "-":
            return _make_float(context, tp, -_float(value))
        raise _RenderError("unsupported floating-point unary operation")
    tp = _promote(context, tp)
    number = _integer(value)
    result = -number if operator == "-" else ~number if operator == "~" else number
    return _make_int(context, result, tp)


def _div(a, b):
    if not b:
        raise _RenderError("division by zero")
    quotient = abs(a) // abs(b)
    return -quotient if (a < 0) != (b < 0) else quotient


def _pointer_op(context, operator, left, right):
    lp = _kind(left) == "pointer"
    rp = _kind(right) == "pointer"
    a = _address(left) if lp else _integer(left)
    b = _address(right) if rp else _integer(right)
    if operator in ("==", "!="):
        if lp != rp and (b if lp else a):
            raise _RenderError("pointer comparison requires another pointer or zero")
        return _boolean(context, (a == b) == (operator == "=="))
    if lp and rp:
        if operator != "-" or not _same_pointee(left, right):
            raise _RenderError("unsupported pointer operation")
        size = _type_size(_pointee(_type(left)))
        if not (a and b) or (a - b) % size:
            raise _RenderError("invalid pointer difference")
        return _make_int(context, (a - b) // size, _size_type(context, True))
    if operator == "+" or (operator == "-" and lp):
        return _offset(left, b if operator == "+" else -b) if lp else _offset(right, a)
    raise _RenderError("unsupported pointer operation")


def _float_binary(context, op, left, right):
    tp = _float_usual(context, _type(left), _type(right))
    a = _narrow_float(_numeric_float(left), tp)
    b = _narrow_float(_numeric_float(right), tp)
    if op == "==":
        return _boolean(context, a == b)
    if op == "!=":
        return _boolean(context, a != b)
    if op == "<":
        return _boolean(context, a < b)
    if op == "<=":
        return _boolean(context, a <= b)
    if op == ">":
        return _boolean(context, a > b)
    if op == ">=":
        return _boolean(context, a >= b)
    if op not in ("+", "-", "*", "/"):
        raise _RenderError("unsupported floating-point operation")
    if op == "+":
        result = a + b
    elif op == "-":
        result = a - b
    elif op == "*":
        result = a * b
    elif b == 0.0:
        if a == 0.0 or a != a:
            result = float("nan")
        else:
            sign = (a > 0.0) == (math.copysign(1.0, b) > 0.0)
            result = float("inf") if sign else float("-inf")
    else:
        result = a / b
    return _make_float(context, tp, _narrow_float(result, tp))


def _binary(context, op, left, right):
    if op in ("==", "!="):
        if _kind(left) == "other":
            left = _smart_pointer_operand(left, "compare")
            if left is None:
                raise _RenderError("unsupported smart pointer comparison")
        if _kind(right) == "other":
            right = _smart_pointer_operand(right, "compare")
            if right is None:
                raise _RenderError("unsupported smart pointer comparison")
    elif op in ("+", "-"):
        if _kind(left) == "other":
            left = _smart_pointer_operand(left, "offset")
            if left is None:
                raise _RenderError("unsupported smart pointer operation")
        if _kind(right) == "other":
            right = _smart_pointer_operand(right, "offset")
            if right is None:
                raise _RenderError("unsupported smart pointer operation")
    if "pointer" in (_kind(left), _kind(right)):
        return _pointer_op(context, op, left, right)
    if _kind(left) == "float" or _kind(right) == "float":
        return _float_binary(context, op, left, right)
    a, b = _integer(left), _integer(right)
    if op in ("<<", ">>"):
        tp = _promote(context, _type(left))
        bits, signed, _ = _int_type(tp)
        if b < 0 or b >= bits or (op == "<<" and signed and a < 0):
            raise _RenderError("invalid C++ shift")
        if op == ">>":
            return _make_int(context, a >> b, tp)
        shifted = a << b
        # C++17 permits a nonnegative signed operand to shift into the sign
        # bit if the result fits in the corresponding unsigned type.
        if signed and not _fits(shifted, bits, False):
            raise _RenderError("signed integer overflow")
        return _make_int(context, shifted, tp, wrap=True)
    tp = _usual(context, _type(left), _type(right))
    a, b = _converted(a, tp), _converted(b, tp)
    if op == "==":
        return _boolean(context, a == b)
    if op == "!=":
        return _boolean(context, a != b)
    if op == "<":
        return _boolean(context, a < b)
    if op == "<=":
        return _boolean(context, a <= b)
    if op == ">":
        return _boolean(context, a > b)
    if op == ">=":
        return _boolean(context, a >= b)
    if op in ("/", "%"):
        quotient = _div(a, b)
        bits, signed, _ = _int_type(tp)
        if signed and not _fits(quotient, bits, signed):
            raise _RenderError("signed integer division overflow")
        result = quotient if op == "/" else a - quotient * b
    elif op == "+":
        result = a + b
    elif op == "-":
        result = a - b
    elif op == "*":
        result = a * b
    elif op == "&":
        result = a & b
    elif op == "|":
        result = a | b
    elif op == "^":
        result = a ^ b
    else:
        raise AssertionError("unknown generated operator: " + op)
    return _make_int(context, result, tp)


def _enum_constant(context, scope, name):
    return _lookup_enum_constant(context, scope, name)


def _enumerator(context, scope, name):
    tp, number = _enum_constant(context, scope, name)
    return _make(context, tp, number)


def _enum_label(value):
    tp = _type(value)
    if not _is_enum(tp):
        raise _RenderError("en requires an enum value")
    number = _integer(value)
    for label, member in _enum_members(tp):
        if member == number:
            return label
    return str(number)


def _heap_array(value):
    if isinstance(value, str) or _kind(value) != "pointer":
        raise _RenderError("hv requires a pointer")
    raise _RenderError("hv heap-array bounds are unavailable")


def _formatted_item(context, value, specification, length, view, depth, name, rule_id, budget):
    if specification in ("d", "g", "e", "f", "en"):
        return _format_child(context, value, specification)
    selected_view = view if view is not None else _DEFAULT_VIEW
    def summary(_parent, _view, _depth):
        with _view_scope(selected_view):
            if specification == "hv":
                return _heap_array(value)
            if specification in _string_formats:
                return _format(context, value, specification, length, selected_view, depth)
            if specification == "array":
                return _format(context, value, "array", length, selected_view, depth)
            if specification in ("na", "nd", "nand") or view is not None:
                return _nested_summary(value, selected_view, depth, "na" not in specification)
            raise _RenderError("unsupported Item format")
    return _make_synthetic(context, depth, selected_view, name, rule_id, summary, None, budget)


def _nested_summary(value, view, depth, include_address):
    if depth >= _MAX_DEPTH:
        raise _RenderError("nested summary depth exceeded")
    prefix = ""
    if _kind(value) == "pointer":
        address = _address(value)
        if not address:
            return "0x0"
        if include_address:
            prefix = format(address, "#x") + " "
        value = _deref(value)
    selected = _select(value, view)
    if selected is not None and selected[1] is not None:
        rendered = selected[1](value, view, depth + 1)
        if rendered is not None:
            return prefix + rendered
    if _kind(value) in ("pointer", "int", "bool", "float"):
        return prefix + _format(value, value, "", view=view, depth=depth + 1)
    return prefix + _raw_summary(value, view, depth)


_STRING_VIEW_FORMATS = {
    "s": "sb", "sb": "sb", "s8": "s8b", "s8b": "s8b",
    "su": "sub", "sub": "sub", "s32": "s32b", "s32b": "s32b",
}


def _smart_pointer_entry(value, view=None):
    if view is None:
        view = _ACTIVE_VIEW[0]
    if _kind(value) != "other":
        return None
    rule = _select(value, view)
    if rule is None or len(rule) < 7 or rule[6] is None:
        return None
    return rule[6](value, view)


def _smart_pointer_operand(value, operation, view=None):
    if view is None:
        view = _ACTIVE_VIEW[0]
    if _kind(value) == "pointer":
        return value
    entry = _smart_pointer_entry(value, view)
    if entry is None:
        return None
    if operation in ("index", "offset") and entry[1] != "Indexable":
        raise _RenderError("SmartPointer usage does not support " + operation)
    pointer = entry[0]
    if _kind(pointer) != "pointer":
        raise _RenderError("SmartPointer expression must produce a pointer")
    return pointer


def _smart_pointer_string_format(pointer, format):
    if format in _STRING_VIEW_FORMATS:
        return _STRING_VIEW_FORMATS[format]
    if format is not None:
        return None
    if _kind(pointer) != "pointer":
        return None
    return _character_format(_pointee(_type(pointer)))


def _smart_pointer_string_view(value, entry, view, depth):
    pointer, usage, default_expansion, no_address, no_derived, format, length, selected_view = entry
    if _kind(pointer) != "pointer":
        raise _RenderError("SmartPointer expression must produce a pointer")
    string_format = _smart_pointer_string_format(pointer, format)
    if string_format is None:
        return None
    if _address(pointer) == 0:
        return ""
    return _format(value, pointer, string_format, length, selected_view or view, depth)


def _smart_pointer_display(value, entry, view, depth):
    pointer, usage, default_expansion, no_address, no_derived, format, length, selected_view = entry
    if _kind(pointer) != "pointer":
        raise _RenderError("SmartPointer expression must produce a pointer")
    selected = selected_view or view
    if format is not None:
        if _address(pointer) == 0:
            return "0x0"
        return _format(value, pointer, format, length, selected, depth)
    if no_address:
        return _nested_summary(pointer, selected, depth, False)
    return _format(value, pointer, "", length, selected, depth)


def _smart_pointer_expand(value, entry, depth, budget, view):
    pointer, usage, default_expansion, no_address, no_derived, format, length, selected_view = entry
    if _kind(pointer) != "pointer":
        raise _RenderError("SmartPointer expression must produce a pointer")
    if _address(pointer) == 0 or _void_type(_pointee(_type(pointer))):
        return
    yield from _expanded(pointer, depth, budget, no_derived, selected_view or view)


_string_formats = ("s", "sb", "s8", "s8b", "su", "sub", "s32", "s32b")


def _string_width(element_type, specification):
    width = 2 if specification in ("su", "sub") else 4 if specification.startswith("s32") else 1
    _int_type(element_type)
    if _type_size(element_type) != width:
        raise _RenderError("string format and element width disagree")
    return width


def _string_element_type(tp, specification):
    element = _index_type(tp)
    if _type_kind(element) == "other":
        _type_size(element)
        return
    _string_width(element, specification)


def _display_type(tp, specification):
    if tp is _UNKNOWN_TYPE:
        return
    if tp is _STRING_LITERAL_TYPE:
        if specification not in _string_formats:
            raise _RenderError("string literal requires a string format")
        return
    if specification in _string_formats:
        _string_element_type(tp, specification)
    elif specification == "array":
        _type_size(_index_type(tp))
    elif specification == "en":
        if not _is_enum(tp):
            raise _RenderError("en requires an enum value")
        _int_type(tp)
    elif specification in ("na", "nd"):
        return
    elif _type_kind(tp) != ("float" if specification in ("g", "e", "f") else "pointer"):
        _int_type(tp)


def _text(value, specification, length):
    element_type, available = _element_type(value)
    aggregate = _type_kind(element_type) == "other"
    width = _string_width(element_type, specification) if not aggregate else (
        2 if specification in ("su", "sub") else 4 if specification.startswith("s32") else 1)
    if aggregate:
        _type_size(element_type)
    encoding = "utf-16-le" if width == 2 else "utf-32-le" if width == 4 else (
        "utf-8" if specification.startswith("s8") else "latin-1")
    data = bytearray()
    limit = _MAX_STRING_BYTES // width
    if length is not None and (length < 0 or (available is not None and length > available)):
        raise _RenderError("invalid string length")
    units = limit if length is None and available is None else available if length is None else length
    capped = units > limit or (length is None and available is None)
    if aggregate:
        if _kind(value) != "pointer":
            raise _RenderError("string format on an aggregate requires a pointer")
        address = _address(value)
        for index in range(min(limit, units)):
            unit = _read_uint(value, address + index * width, width) % (1 << (width * 8))
            if not unit and length is None:
                capped = False
                break
            data.extend(unit.to_bytes(width, "little"))
    else:
        for index in range(min(limit, units)):
            unit = _integer(_index(value, index)) % (1 << (width * 8))
            if not unit and length is None:
                capped = False
                break
            data.extend(unit.to_bytes(width, "little"))
    text = data.decode(encoding, errors="replace") + ("…" if capped else "")
    return text.replace("\0", "\\0") if specification.endswith("b") else _json_quote(text)


def _format(context, value, specification, length=None, view=_DEFAULT_VIEW, depth=0):
    if specification == "hv":
        return _heap_array(value)
    if isinstance(value, str):
        if specification in _string_formats:
            return value if specification.endswith("b") else _json_quote(value)
        if not specification:
            return _json_quote(value)
        raise _RenderError("string literal requires a string format")
    if specification in _string_formats:
        return _text(value, specification, length)
    if specification == "array":
        _, available = _element_type(value)
        if length < 0 or (available is not None and length > available):
            raise _RenderError("invalid display array length")
        limit = min(_MAX_CHILDREN, _MAX_STRING_BYTES, length)
        elements = []
        size = 2
        for index in range(limit):
            element = _format(context, _index(value, index), "", view=view, depth=depth)
            size += len(element.encode("utf-8")) + 2
            if size > _MAX_STRING_BYTES:
                break
            elements.append(element)
        if len(elements) < length:
            elements.append("…")
        return "[" + ", ".join(elements) + "]"
    kind = _kind(value)
    if specification == "en":
        return _enum_label(value)
    if specification == "g":
        return format(_float(value), "g") if kind == "float" else str(_integer(value))
    if specification in ("e", "f"):
        return format(_float(value) if kind == "float" else float(_integer(value)), specification)
    if kind == "pointer":
        if not specification:
            return format(_address(value), "#x")
        if specification in ("x", "X", "xb", "Xb", "o", "b", "bb", "d"):
            return _format_number(_address(value), _type_size(_type(value)) * 8, specification)
        raise _RenderError("expected numeric format for pointer")
    if kind == "float" and not specification:
        return str(_float(value))
    if kind in ("int", "bool"):
        number = _integer(value)
        if specification:
            bits, _, _ = _int_type(_type(value))
            return _format_number(number, bits, specification)
        if kind == "bool" and not specification:
            return "true" if number else "false"
        return str(number)
    if kind == "other" and not specification:
        return _nested_summary(value, view, depth, False)
    raise _RenderError("display expression requires a supported scalar or string format")


def _format_number(number, bits, specification):
    if specification == "d":
        return str(number)
    unsigned = number % (1 << bits)
    if specification in ("b", "bb"):
        return ("0b" if specification == "b" else "") + format(unsigned, "0" + str(bits) + "b")
    if specification == "o":
        return "0" + format(unsigned, "0" + str((bits + 2) // 3) + "o")
    digits = {"x": "#x", "X": "#X", "xb": "x", "Xb": "X"}
    if specification not in digits:
        raise _RenderError("unsupported numeric format")
    return format(unsigned, digits[specification])
`;

export const declarativeCalls = String.raw`
_LLVM_OPCODE_NAMES = {
    1: "ret", 2: "br", 3: "br", 4: "switch", 5: "indirectbr", 6: "invoke",
    7: "resume", 8: "unreachable", 9: "cleanupret", 10: "catchret", 11: "catchswitch", 12: "callbr",
    13: "fneg", 14: "add", 15: "fadd", 16: "sub", 17: "fsub", 18: "mul",
    19: "fmul", 20: "udiv", 21: "sdiv", 22: "fdiv", 23: "urem", 24: "srem",
    25: "frem", 26: "shl", 27: "lshr", 28: "ashr", 29: "and", 30: "or", 31: "xor",
    32: "alloca", 33: "load", 34: "store", 35: "getelementptr", 36: "fence", 37: "cmpxchg",
    38: "atomicrmw", 39: "trunc", 40: "zext", 41: "sext", 42: "fptoui", 43: "fptosi",
    44: "uitofp", 45: "sitofp", 46: "fptrunc", 47: "fpext", 48: "ptrtoint", 49: "ptrtoaddr",
    50: "inttoptr", 51: "bitcast", 52: "addrspacecast", 53: "cleanuppad", 54: "catchpad", 55: "icmp",
    56: "fcmp", 57: "phi", 58: "call", 59: "select", 62: "va_arg", 63: "extractelement",
    64: "insertelement", 65: "shufflevector", 66: "extractvalue", 67: "insertvalue", 68: "landingpad", 69: "freeze",
    70: "bitinsert", 71: "bitextract",
}


def _declarative_call(context, name, receiver, *arguments):
    if name == "getOpcodeName":
        opcode = _integer(arguments[0])
        label = _LLVM_OPCODE_NAMES.get(opcode)
        if label is None:
            raise _RenderError("unknown LLVM instruction opcode " + str(opcode))
        return label
    if name == "getName":
        return _llvm_value_name(context, receiver)
    raise _RenderError("unsupported declarative call " + name)


`;
