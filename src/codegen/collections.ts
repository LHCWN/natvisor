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
    if _type_kind(tp) not in ("int", "bool", "pointer"):
        raise _RenderError("visualizer variable requires an integer, bool or pointer type")
    return tp


def _local_initial(value):
    _local_type(_type(value))
    return value


def _assignment_type(target, source):
    kind = _type_kind(_local_type(target))
    if target == source:
        return target
    if kind == "pointer":
        if _type_kind(source) == "pointer":
            if _pointee(target) != _pointee(source) and not _void_type(_pointee(source)):
                raise _RenderError("incompatible visualizer pointer assignment")
        else:
            _int_type(source)
    else:
        _int_type(source)
    return target


def _assign_local(context, previous, value):
    target = _assignment_type(_type(previous), _type(value))
    if target == _type(value):
        return value
    if _type_kind(target) == "pointer":
        number = _address(value) if _kind(value) == "pointer" else _integer(value)
        if number != 0:
            raise _RenderError("only zero may be assigned across pointer types")
        return _make(context, target, 0)
    if _type_kind(target) == "bool":
        return _boolean(context, _truth(value))
    return _make_int(context, _integer(value), target, wrap=True)


def _visit(pointer, seen, budget):
    address = _address(pointer)
    if not address or address in seen or budget[0] == 0:
        return False
    budget[0] -= 1
    seen.add(address)
    return True


def _list_nodes(pointer, next_pointer, evaluate, count, budget):
    seen = set()
    for index in range(count):
        if not _visit(pointer, seen, budget):
            return
        node = _deref(pointer)
        yield "[" + str(index) + "]", evaluate(node)
        if index + 1 < count:
            pointer = next_pointer(node)


def _tree_nodes(pointer, left_pointer, right_pointer, evaluate, keep, count, budget):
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
        yield "[" + str(index) + "]", evaluate(node)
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


def _pairs(expand, value):
    remaining = _MAX_CHILDREN
    for count, read, _ in expand(value, 0, [_MAX_STEPS]):
        for i in range(min(remaining, count)):
            pair = read.get(i) if isinstance(read, _Nodes) else read(i)
            if pair is None:
                break
            yield pair
            remaining -= 1
        if not remaining:
            return
`;
