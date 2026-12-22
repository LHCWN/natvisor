#include <cstdint>

namespace llvm {
template <typename T> struct StringMapEntry {
    unsigned long long keyLength;
};

template <typename A, typename B, typename C, typename D> struct PointerUnion {
    struct Bits {
        uintptr_t Value;
    } Val;
};
}

namespace clang {
class Type;
struct FieldDecl;
struct TagDecl;

struct PunnedPointerValue {
    const void *Data;
};

struct QualType {
    struct Punned {
        PunnedPointerValue Value;
    } Value;
};

struct TypeBitfields {
    unsigned TC : 8;
    unsigned Dependence : 5;
    unsigned CacheValid : 1;
    unsigned CachedLinkage : 3;
    unsigned CachedLocalOrUnnamed : 1;
    unsigned FromAST : 1;
    constexpr TypeBitfields(unsigned tc = 0, unsigned dependence = 0, bool cacheValid = false,
                            unsigned cachedLinkage = 0, bool cachedLocalOrUnnamed = false, bool fromAST = false)
        : TC(tc), Dependence(dependence), CacheValid(cacheValid), CachedLinkage(cachedLinkage),
          CachedLocalOrUnnamed(cachedLocalOrUnnamed), FromAST(fromAST) {}
};

struct BuiltinTypeBitfields {
    unsigned : 19;
    unsigned Kind : 10;
    constexpr BuiltinTypeBitfields(unsigned kind = 0) : Kind(kind) {}
};

struct DeclContextBitfields {
    unsigned long long DeclKind : 7;
    unsigned long long ExternalLexicalStorage : 1;
    unsigned long long ExternalVisibleStorage : 1;
    unsigned long long NeedToReconcileExternalVisibleStorage : 1;
    unsigned long long HasLazyLocalLexicalLookups : 1;
    unsigned long long HasLazyExternalLexicalLookups : 1;
    constexpr DeclContextBitfields(unsigned kind = 0)
        : DeclKind(kind), ExternalLexicalStorage(0), ExternalVisibleStorage(0),
          NeedToReconcileExternalVisibleStorage(0), HasLazyLocalLexicalLookups(0),
          HasLazyExternalLexicalLookups(0) {}
};

struct TagDeclBitfields {
    unsigned long long : 12;
    unsigned long long TagDeclKind : 3;
    unsigned long long IsCompleteDefinition : 1;
    unsigned long long IsBeingDefined : 1;
    unsigned long long IsEmbeddedInDeclarator : 1;
    unsigned long long IsFreeStanding : 1;
    unsigned long long IsCompleteDefinitionRequired : 1;
    unsigned long long IsThisDeclarationADemotedDefinition : 1;
    constexpr TagDeclBitfields(unsigned kind = 0)
        : TagDeclKind(kind), IsCompleteDefinition(1), IsBeingDefined(0),
          IsEmbeddedInDeclarator(0), IsFreeStanding(0), IsCompleteDefinitionRequired(0),
          IsThisDeclarationADemotedDefinition(0) {}
};

struct PointerIntPairStorage {
    PunnedPointerValue Value;
};

struct ExtQualsTypeCommonBase {
    const Type *BaseType;
    QualType CanonicalType;
};

namespace tok {
enum TokenKind : unsigned { unknown = 0, identifier = 5 };
}

struct IdentifierInfo {
    const void *Entry;
    unsigned TokenID;
};

struct DeclarationName {
    enum StoredNameKind : unsigned long long {
        StoredIdentifier = 0,
        StoredObjCZeroArgSelector = 1,
        StoredObjCOneArgSelector = 2,
        StoredCXXConstructorName = 3,
        StoredCXXDestructorName = 4,
        StoredCXXConversionFunctionName = 5,
        StoredCXXOperatorName = 6,
        StoredDeclarationNameExtra = 7,
        PtrMask = 7
    };
    unsigned long long Ptr;
};

enum TypeAlignment { TypeAlignmentInBits = 4 };

enum class Linkage : unsigned {
    Invalid = 0,
    External = 1,
    Internal = 2,
    UniqueExternal = 3,
    Module = 4,
    PrivateExternal = 5
};

enum class TagTypeKind : unsigned {
    Struct = 0,
    Interface = 1,
    Union = 2,
    Class = 3,
    Enum = 4
};

struct LocInfoType {
    enum Kind : unsigned { LocInfo = 90 };
};

struct Decl {
    enum Kind : unsigned { Record = 1, Field = 2, Var = 3 };
};

struct TemplateDecl;
struct UncommonTemplateNameStorage;
struct QualifiedTemplateName;
struct DependentTemplateName;

struct TemplateName {
    llvm::PointerUnion<clang::TemplateDecl *, clang::UncommonTemplateNameStorage *,
                       clang::QualifiedTemplateName *, clang::DependentTemplateName *> Storage;
};

struct ParsedTemplateArgument {
    enum KindType : unsigned { Type = 0, NonType = 1, Template = 2 };
    KindType Kind;
    const void *Arg;
};

struct alignas(16) Type {
    enum class TypeClass : unsigned {
        Builtin = 1,
        Pointer = 2,
        ConstantArray = 3,
        Record = 4,
        Paren = 5,
        BitInt = 6,
        LValueReference = 7,
        RValueReference = 8,
        VariableArray = 9,
        IncompleteArray = 10,
        Typedef = 11,
        Attributed = 12,
        Decayed = 13,
        TemplateTypeParm = 14,
        SubstTemplateTypeParm = 15,
        FunctionProto = 16,
        TemplateSpecialization = 17,
        DeducedTemplateSpecialization = 18,
        InjectedClassName = 19,
        DependentName = 20,
        PackExpansion = 21
    };

    const Type *BaseType;
    QualType CanonicalType;
    TypeBitfields TypeBits;
    BuiltinTypeBitfields BuiltinTypeBits;
    QualType PointeeType;
    QualType ElementType;
    unsigned long long Size;
    const TagDecl *decl;
    QualType OriginalTy;
    QualType AdjustedTy;
    QualType Inner;
    const void *DeclInfo;

    constexpr Type(const Type *self, QualType canonical, TypeBitfields bits,
                   BuiltinTypeBitfields builtin = BuiltinTypeBitfields{},
                   QualType pointee = QualType{}, QualType element = QualType{},
                   unsigned long long size = 0, const TagDecl *tag = nullptr,
                   QualType original = QualType{}, QualType adjusted = QualType{},
                   QualType inner = QualType{}, const void *declInfo = nullptr)
        : BaseType(self), CanonicalType(canonical), TypeBits(bits), BuiltinTypeBits(builtin),
          PointeeType(pointee), ElementType(element), Size(size), decl(tag),
          OriginalTy(original), AdjustedTy(adjusted), Inner(inner), DeclInfo(declInfo) {}
};

struct BuiltinType {
    enum Kind : unsigned {
        Void = 0,
        Bool = 1,
        Char_U = 2,
        UChar = 3,
        WChar_U = 4,
        Char16 = 5,
        Char32 = 6,
        UShort = 7,
        UInt = 8,
        ULong = 9,
        ULongLong = 10,
        UInt128 = 11,
        Char_S = 12,
        SChar = 13,
        WChar_S = 14,
        Short = 15,
        Int = 16,
        Long = 17,
        LongLong = 18,
        Int128 = 19,
        Half = 20,
        Float = 21,
        Double = 22,
        LongDouble = 23,
        NullPtr = 24
    };
    const Type *BaseType;
    QualType CanonicalType;
    TypeBitfields TypeBits;
    BuiltinTypeBitfields BuiltinTypeBits;
    QualType PointeeType;
    QualType ElementType;
    unsigned long long Size;
    const TagDecl *decl;
    QualType OriginalTy;
    QualType AdjustedTy;
    QualType Inner;
    const void *DeclInfo;
};

struct PointerType {
    const Type *BaseType;
    QualType CanonicalType;
    TypeBitfields TypeBits;
    BuiltinTypeBitfields BuiltinTypeBits;
    QualType PointeeType;
    QualType ElementType;
    unsigned long long Size;
    const TagDecl *decl;
    QualType OriginalTy;
    QualType AdjustedTy;
    QualType Inner;
    const void *DeclInfo;
};

struct ArrayType {
    const Type *BaseType;
    QualType CanonicalType;
    TypeBitfields TypeBits;
    BuiltinTypeBitfields BuiltinTypeBits;
    QualType PointeeType;
    QualType ElementType;
    unsigned long long Size;
    const TagDecl *decl;
    QualType OriginalTy;
    QualType AdjustedTy;
    QualType Inner;
    const void *DeclInfo;
};

struct ConstantArrayType {
    const Type *BaseType;
    QualType CanonicalType;
    TypeBitfields TypeBits;
    BuiltinTypeBitfields BuiltinTypeBits;
    QualType PointeeType;
    QualType ElementType;
    unsigned long long Size;
    const TagDecl *decl;
    QualType OriginalTy;
    QualType AdjustedTy;
    QualType Inner;
    const void *DeclInfo;
};

struct TagType {
    const Type *BaseType;
    QualType CanonicalType;
    TypeBitfields TypeBits;
    BuiltinTypeBitfields BuiltinTypeBits;
    QualType PointeeType;
    QualType ElementType;
    unsigned long long Size;
    const TagDecl *decl;
    QualType OriginalTy;
    QualType AdjustedTy;
    QualType Inner;
    const void *DeclInfo;
};

struct RecordType {
    const Type *BaseType;
    QualType CanonicalType;
    TypeBitfields TypeBits;
    BuiltinTypeBitfields BuiltinTypeBits;
    QualType PointeeType;
    QualType ElementType;
    unsigned long long Size;
    const TagDecl *decl;
    QualType OriginalTy;
    QualType AdjustedTy;
    QualType Inner;
    const void *DeclInfo;
};

struct DeclaratorDecl {
    DeclarationName Name;
    QualType DeclType;
};

struct FieldDecl {
    DeclarationName Name;
    QualType DeclType;
    PointerIntPairStorage NextInContextAndBits;
};

struct DeclContext {
    DeclContextBitfields DeclContextBits;
    TagDeclBitfields TagDeclBits;
    FieldDecl *FirstDecl;
    const void *LastDecl;
};

struct TagDecl {
    DeclContextBitfields DeclContextBits;
    TagDeclBitfields TagDeclBits;
    FieldDecl *FirstDecl;
    const void *LastDecl;
    DeclarationName Name;
    bool Implicit;
};

struct NameStorage {
    unsigned long long keyLength;
    char text[16];
};

struct TemplateDecl {
    const void *TemplatedDecl;
};

struct UncommonTemplateNameStorage {
    unsigned Bits;
};

struct QualifiedTemplateName {
    const void *NamedDecl;
};

struct DependentTemplateName {
    const void *NestedNameSpecifier;
};
}

static const void *layout_zero_pointer = nullptr;

static constexpr unsigned type_class(clang::Type::TypeClass value) {
    return static_cast<unsigned>(value);
}

clang::NameStorage widget_storage{6, {'W', 'i', 'd', 'g', 'e', 't', '\0'}};
clang::IdentifierInfo widget_identifier{&widget_storage, clang::tok::identifier};
clang::NameStorage field_storage{3, {'a', 'r', 'r', '\0'}};
clang::IdentifierInfo field_identifier{&field_storage, clang::tok::identifier};

clang::Type canonical_int{
    &canonical_int, clang::QualType{{{&canonical_int}}},
    clang::TypeBitfields(type_class(clang::Type::TypeClass::Builtin)),
    clang::BuiltinTypeBitfields(clang::BuiltinType::Int),
};

clang::Type type_constant_array{
    &type_constant_array, clang::QualType{{{&type_constant_array}}},
    clang::TypeBitfields(type_class(clang::Type::TypeClass::ConstantArray)),
    clang::BuiltinTypeBitfields(),
    clang::QualType(), clang::QualType{{{&canonical_int}}}, 4,
};

clang::FieldDecl field_decl{
    clang::DeclarationName{(uintptr_t)&field_identifier},
    clang::QualType{{{&type_constant_array}}}, clang::PointerIntPairStorage{{&layout_zero_pointer}},
};

clang::TagDecl tag_decl{
    clang::DeclContextBitfields(clang::Decl::Kind::Record),
    clang::TagDeclBitfields(static_cast<unsigned>(clang::TagTypeKind::Struct)),
    &field_decl, nullptr, clang::DeclarationName{(uintptr_t)&widget_identifier}, false,
};

clang::Type type_builtin{
    &type_builtin, clang::QualType{{{&type_builtin}}},
    clang::TypeBitfields(type_class(clang::Type::TypeClass::Builtin)),
    clang::BuiltinTypeBitfields(clang::BuiltinType::Bool),
};

clang::Type type_pointer{
    &type_pointer, clang::QualType{{{&type_pointer}}},
    clang::TypeBitfields(type_class(clang::Type::TypeClass::Pointer)),
    clang::BuiltinTypeBitfields(),
    clang::QualType{{{&canonical_int}}},
};

clang::Type type_record{
    &type_record, clang::QualType{{{&type_record}}},
    clang::TypeBitfields(type_class(clang::Type::TypeClass::Record)),
    clang::BuiltinTypeBitfields(),
    clang::QualType(), clang::QualType(), 0, &tag_decl,
};

clang::DeclaratorDecl declarator_decl{
    clang::DeclarationName{(uintptr_t)&field_identifier},
    clang::QualType{{{&type_constant_array}}},
};

clang::Type type_cached{
    &type_cached, clang::QualType{{{&type_cached}}},
    clang::TypeBitfields(type_class(clang::Type::TypeClass::Builtin), 0, true,
                         static_cast<unsigned>(clang::Linkage::External), false, true),
    clang::BuiltinTypeBitfields(clang::BuiltinType::Long),
};

clang::TemplateName template_name;
clang::ParsedTemplateArgument parsed_argument{clang::ParsedTemplateArgument::Template, &template_name};

llvm::PointerUnion<clang::TemplateDecl *, clang::UncommonTemplateNameStorage *,
                   clang::QualifiedTemplateName *, clang::DependentTemplateName *> layout_pointer_union{};
clang::TemplateDecl layout_template_decl{};
clang::TemplateName layout_template_name{};
clang::BuiltinType layout_builtin_type{};
clang::PointerType layout_pointer_type{};
clang::ConstantArrayType layout_constant_array_type{};
clang::ArrayType layout_array_type{};
clang::TagType layout_tag_type{};
clang::RecordType layout_record_type{};
clang::LocInfoType layout_loc_info_type{};
clang::DeclContext layout_decl_context{};
clang::Decl layout_decl{};
clang::DeclaratorDecl layout_declarator_decl{};
clang::ExtQualsTypeCommonBase layout_ext_quals_type{};
clang::IdentifierInfo layout_identifier_info{};
llvm::StringMapEntry<clang::IdentifierInfo *> layout_string_map_entry{8};
clang::Type::TypeClass layout_type_class = clang::Type::TypeClass::Builtin;
clang::BuiltinType::Kind layout_builtin_kind = clang::BuiltinType::Bool;
clang::LocInfoType::Kind layout_loc_info_kind = clang::LocInfoType::LocInfo;
clang::Decl::Kind layout_decl_kind = clang::Decl::Kind::Record;
clang::TagTypeKind layout_tag_kind = clang::TagTypeKind::Struct;
clang::Linkage layout_linkage = clang::Linkage::External;
clang::tok::TokenKind layout_token_kind = clang::tok::identifier;
clang::TypeAlignment layout_type_alignment = clang::TypeAlignmentInBits;
clang::DeclarationName::StoredNameKind layout_name_kind = clang::DeclarationName::StoredIdentifier;

extern "C" __attribute__((noinline)) void natvisor_stop() {
    volatile int keep = static_cast<int>(canonical_int.TypeBits.TC) +
        static_cast<int>(type_constant_array.Size) + static_cast<int>(tag_decl.Name.Ptr & 1) +
        static_cast<int>(layout_pointer_union.Val.Value) + static_cast<int>(parsed_argument.Kind);
    (void)keep;
}

int main() {
    natvisor_stop();
    return 0;
}
