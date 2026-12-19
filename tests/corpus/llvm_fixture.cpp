#include <llvm/ADT/ArrayRef.h>
#include <llvm/ADT/PointerIntPair.h>
#include <llvm/ADT/SmallString.h>
#include <llvm/ADT/SmallVector.h>
#include <llvm/ADT/StringRef.h>
#include <llvm/Support/Error.h>

int values[] = {7, 8, 9, 10, 11};
llvm::ArrayRef<int> empty;
llvm::ArrayRef<int> single{values, values + 1};
llvm::ArrayRef<int> many{values, values + 5};
llvm::SmallVector<int, 4> small_vector{1, 2};
llvm::SmallString<8> small_string(llvm::StringRef("abc"));
const char word[] = "nat";
const char bytes[] = {'a', '\0', 'b'};
llvm::StringRef empty_ref;
llvm::StringRef short_ref{word, 3};
llvm::StringRef binary_ref{bytes, 3};
using IntPointerPair = llvm::PointerIntPair<int *, 2, unsigned>;
IntPointerPair pointer_int_pair(nullptr, 2);
llvm::Expected<int> expected_value(5);

extern "C" __attribute__((noinline)) void natvisor_stop() {
    volatile int keep = static_cast<int>(small_vector.size());
    (void)keep;
}

int main() {
    natvisor_stop();
    return empty.empty() && single.size() == 1 && many.size() == 5 &&
        small_vector.size() == 2 && small_string.size() == 3 && static_cast<bool>(expected_value) ? 0 : 1;
}
