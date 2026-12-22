#include <cstddef>

#ifdef _MSC_VER
#define NOINLINE __declspec(noinline)
#else
#define NOINLINE __attribute__((noinline))
#endif

struct Basic { int n; };
class Private {
    int secret;
public:
    explicit constexpr Private(int value) : secret(value) {}
};
Basic basic{37}, negative{-3}, zero{0};
Private hidden{42};

struct Link { int value; Link *next; };
Link last{30, nullptr}, middle{20, &last}, first{10, &middle};
Link cycle{4, &cycle};
struct List { int size; Link *head; };
List empty_list{0, nullptr}, one_list{1, &last}, list{3, &first}, cyclic_list{4, &cycle};

struct Node { int value; Node *left; Node *right; bool sentinel; };
Node nil{0, &nil, &nil, true}, left{10, nullptr, nullptr, false},
     right{30, &nil, &nil, false}, root{20, &left, &right, false},
     cyclic{42, &cyclic, nullptr, false};
struct Tree { Node *root; };
Tree empty_tree{nullptr}, tree{&root}, leaf_tree{&left}, cyclic_tree{&cyclic}, sentinel_tree{&nil};

int numbers[] = {11, 22, 33, 44};
int big_values[100000] = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10};
struct Vector { int size; int *ptr; bool inline_storage; int buffer[3]; };
Vector empty_vector{0, nullptr, false, {}}, vector{4, numbers, false, {}},
       one_vector{1, numbers, false, {}}, internal{2, nullptr, true, {8, 9, 10}},
       huge{100000, big_values, false, {}}, bad_size{-1, nullptr, false, {}},
       null_vector{1, nullptr, false, {}}, bad_address{1, reinterpret_cast<int *>(1), false, {}};
struct ArrayPointerProbe { int count; int values[3]; };
ArrayPointerProbe array_pointer_probe{3, {31, 32, 33}};
struct IndexList { int size; int values[4]; };
IndexList reverse_list{4, {1, 2, 3, 4}}, empty_index{0, {}}, one_index{1, {17, 0, 0, 0}};
struct ConditionalIndex { int size; int values[3]; };
ConditionalIndex conditional_index{3, {-5, 6, -7}};
struct Pointers { Basic *p; int *begin; int *end; };
Pointers pointers{&basic, numbers, numbers + 4}, null_pointers{nullptr, numbers, numbers};

namespace demo {
template<class T> struct Box { T item; };
template<class T, class U> struct Pair { T a; U b; };
using Number = Box<int>;
struct Info { enum Values : unsigned long long { Mask = 7, Shift = 2 }; Values mark; };
template<class T> struct TemplateInfo { T value; };
template<class T, int N> struct TemplateCount { T value; };
template<class T, int N> struct TemplateArray { T values[N]; };
template<class T> struct AliasPtr { using value_type = T; void *data; };
template<class T> struct TemplateCast { void *data; };
struct Casting { const char *text; unsigned raw; };
struct ArrayCast { char text[4]; };
}
demo::Number boxed{24};
demo::TemplateInfo<demo::Info> template_info{demo::Info{demo::Info::Values::Mask}};
demo::TemplateCount<int, 9> template_count{5};
demo::TemplateArray<int, 3> template_array{{4, 5, 6}};
demo::AliasPtr<char> alias_ptr{const_cast<void *>(static_cast<const void *>("alias"))};
demo::TemplateCast<char> template_cast{const_cast<void *>(static_cast<const void *>("tmpl"))};
demo::Casting casting{"hello", 7};
demo::ArrayCast array_cast{"abc"};
demo::Box<short> special{15};
demo::Box<demo::Box<int>> nested_box{{51}};
demo::Pair<unsigned short, int> pair{65535, -7};
demo::Pair<short, int> pair_short{8, 1};
demo::Pair<demo::Box<int>, demo::Box<demo::Box<int>>> nested_pair{{3}, {{6}}};

struct Expr { int x, y; unsigned u; unsigned short small; unsigned long long wide; };
Expr expr{-7, 3, 1u, 65535, 18446744073709551615ULL};
struct Numeric { float real; int flag; };
Numeric numeric{1.5f, 1}, minus_float{-0.25f, -1};
struct FormattedItems { float real; double precise; int integer; double scientific; };
FormattedItems formatted_items{0.123456789f, 0.123456789012345, 42, 1.5};
struct FormattedOverflow { unsigned long long value; };
FormattedOverflow formatted_overflow{18446744073709551615ULL};
struct FormattedRejected { int *pointer; };
FormattedRejected formatted_rejected{nullptr};
struct Empty { int real; };
Empty empty_expansion{10};
struct Wrapper { Basic item; };
Wrapper expanded{{21}};
struct RawWrapper { Private item; };
RawWrapper raw_expanded{Private{12}};
struct RawChild { int x; };
struct RawFallback { RawChild child; };
RawFallback raw_fallback{{77}};
int reference_target = 77;
struct ReferenceProbe { int &ref; };
ReferenceProbe reference_probe{reference_target};
struct HeapArrayProbe { int *ptr; };
HeapArrayProbe heap_array_probe{numbers};
struct HeapArrayChildren { int *ptr; };
HeapArrayChildren heap_array_children{numbers};
struct Recursive { int value; Recursive *nested; };
Recursive recursive{1, &recursive};
struct Missing { int known; };
Missing missing{5};

struct Text { char utf8[12]; char16_t utf16[8]; };
Text text{"h\xc3\xa9", u"\U0001F642"}, empty_text{"", u""}, bad_utf8{"\xff", u"ok"},
     embedded{"a\0b", u"X\0Y"}, long_text{"abcdefghijk", u"abcdefg"};

struct ModernLayout { int current; Basic *p; };
struct LegacyLayout { int previous; };
struct UnknownLayout { int raw; };
struct AliasLayout { int current; Basic *p; };
struct FutureLayout { int current; Basic *p; struct { int current; } future_layout; };
struct InvalidOptionalLayout { int raw; };
ModernLayout modern{45, &basic}, modern_null{46, nullptr};
LegacyLayout legacy{21};
UnknownLayout unknown_layout{99};
AliasLayout alias_layout{18, &basic};
FutureLayout future_layout{3, nullptr, {77}};
InvalidOptionalLayout invalid_optional_layout{19};
struct OptionalLayout { int valid; Basic *nullable; };
OptionalLayout optional_layout{31, nullptr}, optional_fault{32, nullptr};

struct ModeView { int count; int hidden; };
ModeView mode_default{7, 20};
struct ViewOwner { ModeView child; };
ViewOwner view_owner{{8, 21}};
struct OtherViewOwner { ModeView child; };
OtherViewOwner other_view_owner{{9, 22}};
struct SummaryCycle { SummaryCycle *next; };
SummaryCycle summary_cycle{&summary_cycle};

namespace demo {
enum class Choice : unsigned long long { Low = 0, High = 9223372036854775808ULL };
}
struct EnumHolder { demo::Choice current; unsigned char flags; char32_t text[2]; };
EnumHolder enum_high{demo::Choice::High, 5, U"\u2615"},
           enum_low{demo::Choice::Low, 1, U""},
           enum_other{static_cast<demo::Choice>(4), 2, U""};

struct CustomValues { int count; int data[6]; };
CustomValues custom_values{6, {2, 0, 5, -1, 9, 9}}, custom_empty{0, {}};
struct CustomPointer { Link *start; };
CustomPointer custom_pointer{&first}, custom_null{nullptr}, custom_cycle{&cycle};
struct FormattedCustom { int count; int data[3]; };
FormattedCustom formatted_custom{3, {1, 2, 3}};
struct SyntheticItems { int a; int b; int values[4]; };
SyntheticItems synthetic_items{3, 4, {10, 20, 30, 40}};
struct FloatMath { float value; double precise; };
FloatMath float_math{1.5f, 2.5};
struct StuckLoop { int state; };
StuckLoop stuck{0};
struct LimitedLoop { int state; };
LimitedLoop limited{11};

enum WideEnum : unsigned long long { WideValue = 1ULL << 40 };
struct ScalarEdges {
    unsigned int three;
    WideEnum wide;
    int integer;
    unsigned int padding : 2;
    signed int bits : 3;
    unsigned int rest : 3;
};
ScalarEdges scalar_edges{3, WideValue, 17, 3, -2, 7};
struct ShiftOverflow { int n; };
ShiftOverflow shift_overflow{2};

struct OptionalFormats {
    int number;
    char narrow[3];
    char16_t wide[3];
    char *pointer;
};
OptionalFormats incompatible_formats{11, "ok", u"no", nullptr},
                compatible_fault{12, "ok", u"no", nullptr};
struct ReachableDisplays { int n; char text[3]; };
ReachableDisplays reachable_displays{23, "hi"};
struct TextPriority { char text[3]; };
TextPriority text_priority{"hi"};

namespace DeclarativeLLVM {
struct Value;
struct LLVMContextImpl;
struct LLVMContext { LLVMContextImpl *pImpl; };
struct Type { LLVMContext &Context; int ID; };
struct StringMapEntry { std::size_t keyLength; Value *second; };
struct DenseMapPair { const Value *first; StringMapEntry *second; };
struct DenseMap { DenseMapPair *Buckets; unsigned *Used; unsigned NumEntries; unsigned NumBuckets; };
struct LLVMContextImpl { DenseMap ValueNames; };
struct Value {
    enum ValueTy { UndefValueVal = 0, InstructionVal = 1 };
    unsigned SubclassID;
    bool HasName;
    Type *VTy;
};
struct Instruction : Value {};
struct EntryWithKey { StringMapEntry entry; char key[6]; };
}

struct SmartItem { int value; int extra; };
SmartItem smart_item{42, 7};
struct SmartTextItem { char text[4]; };
SmartTextItem smart_text_item{"hey"};
int smart_numbers[3] = {5, 6, 7};
template<class T> struct SmartDefault { T *ptr; };
template<class T> struct SmartPointee { T *ptr; };
template<class T> struct SmartNoExpand { int marker; T *ptr; };
template<class T> struct SmartIndexable { T *ptr; };
SmartDefault<SmartItem> smart_default{&smart_item};
SmartDefault<SmartItem> smart_default_null{nullptr};
SmartPointee<SmartItem> smart_pointee{&smart_item};
SmartPointee<SmartItem> smart_pointee_null{nullptr};
SmartNoExpand<SmartItem> smart_no_expand{11, &smart_item};
SmartNoExpand<SmartItem> smart_no_expand_null{11, nullptr};
SmartIndexable<SmartItem> smart_indexable{&smart_item};
struct SmartOps {
    SmartPointee<SmartItem> item;
    SmartIndexable<int> numbers;
    SmartIndexable<int> mid;
    SmartIndexable<SmartItem> nullable;
    SmartIndexable<SmartTextItem> text;
};
SmartOps smart_ops{{&smart_item}, {smart_numbers}, {&smart_numbers[1]}, {nullptr}, {&smart_text_item}};
struct SmartCustom { SmartIndexable<int> numbers; };
SmartCustom smart_custom{{smart_numbers}};
struct SmartViewItem { int value; };
SmartViewItem smart_view_item{55};
struct SmartView { SmartViewItem *ptr; };
SmartView smart_view{&smart_view_item};
struct SmartViewOwner { SmartView child; };
SmartViewOwner smart_view_owner{{&smart_view_item}};
struct SmartText { const char *ptr; };
SmartText smart_text{"hello"};
struct SmartInferred { const char *ptr; };
SmartInferred smart_inferred{"infer"};
struct SmartMinimal { SmartItem *ptr; };
SmartMinimal smart_minimal{&smart_item};
struct SmartSelf { SmartItem *ptr; };
SmartSelf smart_self{&smart_item};
struct SmartConditional { bool empty; SmartItem *ptr; };
SmartConditional smart_conditional{false, &smart_item}, smart_conditional_null{true, nullptr};
struct SmartNoDerived { SmartItem *ptr; };
SmartNoDerived smart_no_derived{&smart_item};
struct SmartWide { char16_t *ptr; };
char16_t smart_wide_text[] = u"h\u00e9";
SmartWide smart_wide{smart_wide_text};

struct InheritBase { int value; };
struct InheritDerived : InheritBase { int extra; };
struct InheritHidden { int value; };
struct InheritFallback { int marker; };
struct InheritHiddenDerived : InheritHidden, InheritFallback { int extra; };
struct InheritAliasHidden { int value; };
struct InheritAliasFallback { int marker; };
struct InheritAliasDerived : InheritAliasHidden, InheritAliasFallback { int extra; };
InheritBase inherit_base{11};
InheritDerived inherit_derived{12, 2};
InheritHidden inherit_hidden{21};
InheritHiddenDerived inherit_hidden_derived{22, 23, 3};
InheritAliasHidden inherit_alias_hidden{31};
InheritAliasDerived inherit_alias_derived{41, 42, 4};

struct IntrinsicParams { int value; };
IntrinsicParams intrinsic_params{7};
struct IntrinsicGlobal { int value; };
IntrinsicGlobal intrinsic_global{7};
struct IntrinsicShadow { int value; };
IntrinsicShadow intrinsic_shadow{7};
struct IntrinsicOptional { int value; };
IntrinsicOptional intrinsic_optional{9};

struct CastBase { int value; };
struct CastDerived : CastBase { int extra; };
CastDerived cast_derived{33, 4};
struct ReinterpretTest { Basic *ptr; };
ReinterpretTest reinterpret_test{&basic};
struct ViewPriority { int value; };
struct ViewPriorityOwner { ViewPriority child; };
ViewPriority view_priority{51};
ViewPriorityOwner view_priority_owner{{51}};

extern DeclarativeLLVM::Value declarative_value;
extern DeclarativeLLVM::Instruction declarative_instruction;
extern DeclarativeLLVM::EntryWithKey declarative_entry;
extern DeclarativeLLVM::DenseMapPair declarative_buckets[4];
extern unsigned declarative_used[1];
extern DeclarativeLLVM::LLVMContextImpl declarative_impl;
extern DeclarativeLLVM::LLVMContext declarative_context;
extern DeclarativeLLVM::Type declarative_type;

DeclarativeLLVM::Value::ValueTy declarative_enum_anchor = DeclarativeLLVM::Value::InstructionVal;
DeclarativeLLVM::DenseMapPair declarative_buckets[4] = {
    {&declarative_value, &declarative_entry.entry}, {nullptr, nullptr}, {nullptr, nullptr}, {nullptr, nullptr},
};
unsigned declarative_used[1] = {1};
DeclarativeLLVM::EntryWithKey declarative_entry{{5, &declarative_value}, {'h', 'e', 'l', 'l', 'o', '\0'}};
DeclarativeLLVM::LLVMContextImpl declarative_impl{{declarative_buckets, declarative_used, 1, 4}};
DeclarativeLLVM::LLVMContext declarative_context{&declarative_impl};
DeclarativeLLVM::Type declarative_type{declarative_context, 7};
DeclarativeLLVM::Value declarative_value{0, true, &declarative_type};
DeclarativeLLVM::Instruction declarative_instruction{DeclarativeLLVM::Value{2, false, &declarative_type}};

extern "C" NOINLINE void natvisor_stop() {
    volatile int keep = basic.n;
    (void)keep;
}

int main() {
    natvisor_stop();
    basic.n = 99;
    vector.size = 1;
    numbers[0] = 81;
    natvisor_stop();
    return 0;
}
