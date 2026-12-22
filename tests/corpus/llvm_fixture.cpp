#include <llvm/ADT/ArrayRef.h>
#include <llvm/ADT/PointerIntPair.h>
#include <llvm/ADT/PointerUnion.h>
#include <llvm/ADT/SmallString.h>
#include <llvm/ADT/SmallVector.h>
#include <llvm/ADT/StringRef.h>
#include <llvm/IR/BasicBlock.h>
#include <llvm/IR/Function.h>
#include <llvm/IR/IRBuilder.h>
#include <llvm/IR/Instructions.h>
#include <llvm/IR/LLVMContext.h>
#include <llvm/IR/Module.h>
#include <llvm/Support/Error.h>
#include <memory>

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
llvm::Expected<int> expected_error(llvm::make_error<llvm::StringError>(
    "probe failure", llvm::inconvertibleErrorCode()));
int union_value = 7;
llvm::PointerUnion<int *, double *> pointer_union;
llvm::LLVMContext llvm_context;
std::unique_ptr<llvm::Module> llvm_module;
llvm::Function *probe_function = nullptr;
llvm::Argument *probe_argument = nullptr;
llvm::Instruction *probe_add = nullptr;
llvm::Instruction *probe_ret = nullptr;

void build_ir() {
    llvm_module = std::make_unique<llvm::Module>("probe", llvm_context);
    llvm::Type *i32 = llvm::Type::getInt32Ty(llvm_context);
    llvm::FunctionType *type = llvm::FunctionType::get(i32, {i32}, false);
    probe_function = llvm::Function::Create(type, llvm::GlobalValue::ExternalLinkage,
                                            "fn", llvm_module.get());
    probe_argument = probe_function->getArg(0);
    probe_argument->setName("arg");
    llvm::BasicBlock *entry = llvm::BasicBlock::Create(llvm_context, "entry", probe_function);
    llvm::IRBuilder<> builder(entry);
    llvm::Value *sum = builder.CreateAdd(probe_argument, builder.getInt32(5), "sum");
    probe_add = llvm::cast<llvm::Instruction>(sum);
    probe_ret = builder.CreateRet(sum);
    pointer_union = &union_value;
}

extern "C" __attribute__((noinline)) void natvisor_stop() {
    volatile int keep = static_cast<int>(small_vector.size()) +
        static_cast<int>(probe_function != nullptr) + static_cast<int>(probe_add != nullptr);
    (void)keep;
}

int main() {
    build_ir();
    natvisor_stop();
    const bool value_ok = static_cast<bool>(expected_value);
    const bool error_ok = !static_cast<bool>(expected_error);
    (void)llvm::toString(expected_error.takeError());
    return (empty.empty() && single.size() == 1 && many.size() == 5 &&
        small_vector.size() == 2 && small_string.size() == 3 && value_ok && error_ok &&
        static_cast<bool>(pointer_union)) ? 0 : 1;
}
