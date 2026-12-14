typedef __SIZE_TYPE__ size_t;
typedef __PTRDIFF_TYPE__ ptrdiff_t;

static int array[] = {1, 2, 3};

struct AbiStruct {
    int *first;
    int *last;
    size_t compiled_size;
    ptrdiff_t compiled_difference;
};
struct AbiStruct abi_struct = {array, array + 2, sizeof(int), 2};

union AbiUnion {
    int n;
};
union AbiUnion abi_union = {17};

void _start(void) {}
