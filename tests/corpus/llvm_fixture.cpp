#include <llvm/ADT/ArrayRef.h>
#include <llvm/ADT/StringRef.h>

int values[] = {7, 8, 9, 10, 11};
llvm::ArrayRef<int> empty;
llvm::ArrayRef<int> single{values, values + 1};
llvm::ArrayRef<int> many{values, values + 5};
const char word[] = "nat";
const char bytes[] = {'a', '\0', 'b'};
llvm::StringRef empty_ref;
llvm::StringRef short_ref{word, 3};
llvm::StringRef binary_ref{bytes, 3};

int main() {
    return empty.empty() && single.size() == 1 && many.size() == 5 ? 0 : 1;
}
