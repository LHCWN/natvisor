export const collections = String.raw`
def _count(value):
    size = _integer(value)
    if size < 0:
        raise _RenderError("negative child count")
    return min(size, _MAX_CHILDREN)


def _indexed(count, read):
    return count, lambda i: ("[" + str(i) + "]", read(i)), None


def _raw_expand(value):
    if _kind(value) == "pointer":
        value = _deref(value)
    return _raw_segment(value)


def _raw_summary(value, view, depth):
    if depth >= _MAX_DEPTH:
        raise _RenderError("nested summary depth exceeded")
    kind = _kind(value)
    if kind in ("int", "bool", "float"):
        return _format(None, value, "", view=view, depth=depth)
    if kind == "pointer":
        address = _address(value)
        return "0x0" if not address else format(address, "#x")
    tp = _type(value)
    array = _is_array_type(tp)
    if not array and not _is_record_type(tp):
        raise _RenderError("no summary for nested visualization in view " + (view or "<default>"))
    count, read, names = _raw_segment(value)
    parts = []
    size = 2
    limit = min(count, _MAX_CHILDREN)
    for index in range(limit):
        label, child = read(index)
        rendered = _format(None, child, "", view=view, depth=depth + 1)
        if array:
            part = rendered
        else:
            part = str(label) + "=" + rendered
        size += len(part.encode("utf-8")) + 2
        if size > _MAX_STRING_BYTES:
            parts.append("…")
            break
        parts.append(part)
    if len(parts) < count and (not parts or parts[-1] != "…"):
        parts.append("…")
    if array:
        return "[" + ", ".join(parts) + "]"
    return "{" + ", ".join(parts) + "}"


def _heap_array_expand(value):
    _heap_array(value)


def _expanded(value, depth, budget, raw, view):
    if _kind(value) == "pointer":
        value = _deref(value)
    selected = None if raw else _select(value, view)
    if selected is None or selected[2] is None:
        yield _raw_expand(value)
    elif depth >= _MAX_DEPTH:
        raise _RenderError("nested expansion depth exceeded")
    else:
        yield from selected[2](value, depth + 1, budget, view)


def _custom_step(budget):
    if budget[0] == 0:
        raise _RenderError("CustomListItems traversal budget exhausted")
    budget[0] -= 1


def _local_type(tp):
    if tp is _UNKNOWN_TYPE:
        return tp
    kind = _type_kind(tp)
    if kind not in ("int", "bool", "pointer", "float"):
        raise _RenderError("visualizer variable requires a scalar or pointer type")
    if kind == "float" and _type_size(tp) not in (4, 8):
        raise _RenderError("visualizer floating-point variable requires 32 or 64 bits")
    return tp


def _local_initial(value):
    _local_type(_type(value))
    return value


def _assignment_type(target, source):
    if target is _UNKNOWN_TYPE:
        return target
    kind = _type_kind(_local_type(target))
    source_kind = _type_kind(source)
    if target == source:
        return target
    if kind == "pointer":
        if source_kind == "pointer":
            if _pointee(target) != _pointee(source) and not _void_type(_pointee(source)):
                raise _RenderError("incompatible visualizer pointer assignment")
        else:
            _int_type(source)
    elif kind == "float":
        if source_kind not in ("int", "bool", "float"):
            raise _RenderError("incompatible visualizer assignment")
        if source_kind != "float":
            _int_type(source)
    else:
        if source_kind == "float":
            pass
        else:
            _int_type(source)
    return target


def _assign_local(context, previous, value):
    target = _assignment_type(_type(previous), _type(value))
    if target == _type(value):
        return value
    kind = _type_kind(target)
    if kind == "pointer":
        number = _address(value) if _kind(value) == "pointer" else _integer(value)
        if number != 0:
            raise _RenderError("only zero may be assigned across pointer types")
        return _make(context, target, 0)
    if kind == "bool":
        return _boolean(context, _truth(value))
    if kind == "float":
        if _kind(value) == "float":
            number = _float(value)
        elif _kind(value) in ("int", "bool"):
            number = float(_integer(value))
        else:
            raise _RenderError("unsupported floating-point assignment")
        return _make_float(context, target, _narrow_float(number, target))
    if _kind(value) == "float":
        number = _float(value)
        if number != number or number in (float("inf"), float("-inf")):
            raise _RenderError("floating-point assignment is not finite")
        number = int(number)
        bits, signed, _ = _int_type(target)
        if not _fits(number, bits, signed):
            raise _RenderError("floating-point assignment out of range")
        return _make_int(context, number, target)
    return _make_int(context, _integer(value), target, wrap=True)


def _visit(pointer, seen, budget):
    address = _address(pointer)
    if not address or address in seen or budget[0] == 0:
        return False
    budget[0] -= 1
    seen.add(address)
    return True


def _list_nodes(pointer, next_pointer, evaluate, count, budget, label=None):
    seen = set()
    for index in range(count):
        if not _visit(pointer, seen, budget):
            return
        node = _deref(pointer)
        text = label(node) if label is not None else "[" + str(index) + "]"
        yield text, evaluate(node, text)
        if index + 1 < count:
            pointer = next_pointer(node)


def _tree_nodes(pointer, left_pointer, right_pointer, evaluate, keep, count, budget, label=None):
    seen, stack = set(), []
    index = 0
    while index < count:
        while _visit(pointer, seen, budget):
            node = _deref(pointer)
            if keep is not None and not keep(node):
                break
            if len(stack) >= _MAX_DEPTH:
                return
            stack.append(node)
            pointer = left_pointer(node)
        if not stack:
            break
        node = stack.pop()
        text = label(node) if label is not None else "[" + str(index) + "]"
        yield text, evaluate(node, text)
        index += 1
        if index < count:
            pointer = right_pointer(node)


class _Nodes:
    def __init__(self, iterator):
        self.iterator = iterator
        self.cache = []
        self.done = False

    def get(self, index):
        while len(self.cache) <= index and not self.done:
            try:
                result = next(self.iterator, None)
            except _EXPECTED:
                self.done = True
                raise
            if result is None:
                self.done = True
            else:
                self.cache.append(result)
        return self.cache[index] if index < len(self.cache) else None


def _pairs(expand, value, depth=0, view=_DEFAULT_VIEW, budget=None):
    if budget is None:
        budget = [_MAX_STEPS]
    remaining = _MAX_CHILDREN
    for count, read, _ in expand(value, depth, budget, view):
        for i in range(min(remaining, count)):
            pair = read.get(i) if isinstance(read, _Nodes) else read(i)
            if pair is None:
                break
            yield pair
            remaining -= 1
        if not remaining:
            return
`;
