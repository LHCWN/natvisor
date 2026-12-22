export type Target = "gdb" | "lldb";

export interface NatvisSource {
  readonly name: string;
  readonly text: string;
}

export interface Diagnostic {
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly source: string;
  readonly line: number;
  readonly column?: number;
  readonly ruleId?: string;
  readonly target?: Target;
}

export interface GenerationOptions {
  readonly mode?: "strict" | "partial";
  readonly view?: string;
  readonly stringView?: boolean;
  readonly maxChildren?: number;
  readonly maxTraversalSteps?: number;
  readonly maxStringBytes?: number;
  readonly maxDepth?: number;
}

export interface RuleCoverage {
  readonly id: string;
  readonly source: string;
  readonly line: number;
  readonly type: string;
  readonly status: "accepted" | "skipped" | "error";
  readonly supported: readonly string[];
  readonly unsupported: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
}

export interface CoverageReport {
  readonly schemaVersion: 1;
  readonly libraryVersion: string;
  readonly target: Target;
  readonly sources: readonly string[];
  readonly rules: readonly RuleCoverage[];
  readonly diagnostics: readonly Diagnostic[];
  readonly limits: Readonly<Required<GenerationOptions>>;
}

export type TranspilationResult = {
  readonly diagnostics: readonly Diagnostic[];
  readonly coverage: CoverageReport;
} & (
  | { readonly status: "success" | "partial"; readonly code: string }
  | { readonly status: "failure"; readonly code: null }
);

export interface Location {
  readonly source: string;
  readonly line: number;
}

export type Expression =
  | {
      readonly kind: "intrinsic"; readonly binding: string;
      readonly arguments: readonly Expression[];
    }
  | { readonly kind: "local"; readonly slot: number }
  | { readonly kind: "parameter"; readonly index: number; readonly type: string }
  | { readonly kind: "identifier"; readonly name: string }
  | { readonly kind: "enumerator"; readonly scope: string; readonly name: string }
  | { readonly kind: "integer"; readonly text: string }
  | { readonly kind: "float"; readonly text: string }
  | { readonly kind: "string"; readonly text: string }
  | { readonly kind: "template"; readonly index: number }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "member"; readonly object: Expression; readonly name: string; readonly indirect: boolean }
  | { readonly kind: "index"; readonly object: Expression; readonly index: Expression }
  | { readonly kind: "unary"; readonly operator: string; readonly object: Expression }
  | { readonly kind: "binary"; readonly operator: string; readonly left: Expression; readonly right: Expression }
  | { readonly kind: "conditional"; readonly condition: Expression; readonly yes: Expression; readonly no: Expression }
  | { readonly kind: "cast"; readonly type: string; readonly object: Expression }
  | { readonly kind: "sizeof"; readonly type: string }
  | {
      readonly kind: "call"; readonly name: string; readonly receiver: Expression | null;
      readonly arguments: readonly Expression[];
    };

export type Format =
  | "x" | "X" | "xb" | "Xb" | "o" | "b" | "bb" | "d" | "g" | "e" | "f" | "en"
  | "s" | "s8" | "su" | "s32" | "sb" | "s8b" | "sub" | "s32b"
  | "na" | "nd" | "array";

export interface FormattedExpression {
  readonly expression: Expression;
  readonly format?: Format;
  readonly length?: Expression;
  readonly view?: string;
  readonly noAddress?: boolean;
  readonly noDerived?: boolean;
  readonly heapArray?: boolean;
}

export type DisplayPart = string | FormattedExpression;
export interface ViewFilter {
  readonly includeViews?: readonly string[];
  readonly excludeViews?: readonly string[];
}
export interface Guard extends ViewFilter { readonly condition?: Expression; readonly optional?: true }
export interface Candidate<T> extends Guard { readonly value: T }
export interface Display extends Guard { readonly parts: readonly DisplayPart[] }

export type CustomStatement =
  | ({ readonly kind: "exec"; readonly slot: number; readonly value: Expression } & Guard)
  | ({
      readonly kind: "yield"; readonly name?: readonly DisplayPart[]; readonly value: Expression;
      readonly format?: Format; readonly length?: Expression; readonly view?: string;
      readonly noAddress?: boolean; readonly noDerived?: boolean; readonly heapArray?: boolean;
    } & Guard)
  | ({ readonly kind: "break" } & Guard)
  | ({ readonly kind: "loop"; readonly statements: readonly CustomStatement[] } & Guard)
  | { readonly kind: "branch"; readonly choices: readonly (Guard & {
      readonly statements: readonly CustomStatement[];
    })[] };

export interface CustomList extends Guard {
  readonly kind: "custom";
  readonly binding: string;
  readonly variables: readonly Expression[];
  readonly size?: Expression;
  readonly maxItems?: number;
  readonly statements: readonly CustomStatement[];
}

export interface Synthetic extends Guard {
  readonly kind: "synthetic";
  readonly name: string;
  readonly displays: readonly Display[];
  readonly expansion?: readonly Expansion[];
}

export type Expansion =
  | CustomList
  | Synthetic
  | ({
      readonly kind: "item"; readonly name: string; readonly value: Expression;
      readonly format?: Format; readonly length?: Expression; readonly view?: string;
      readonly noAddress?: boolean; readonly noDerived?: boolean; readonly heapArray?: boolean;
    } & Guard)
  | ({
      readonly kind: "expanded"; readonly value: Expression; readonly raw: boolean;
      readonly view?: string; readonly heapArray?: boolean;
    } & Guard)
  | ({
      readonly kind: "array" | "index";
      readonly sizes: readonly Candidate<Expression>[];
      readonly values: readonly Candidate<FormattedExpression>[];
    } & Guard)
  | ({
      readonly kind: "list" | "tree";
      readonly size?: Expression;
      readonly head: Expression;
      readonly next: Expression;
      readonly right?: Expression;
      readonly value: FormattedExpression;
      readonly nodeCondition?: Expression;
      readonly name?: readonly DisplayPart[];
    } & Guard);

export interface TypePattern {
  readonly names: readonly string[];
  readonly template: boolean;
  readonly arguments: readonly (TypePattern | "*")[];
  readonly following?: TypePattern;
}

export interface SmartPointer extends Guard {
  readonly usage: "Minimal" | "Indexable";
  readonly defaultExpansion: boolean;
  readonly expression: Expression;
  readonly format?: Format;
  readonly length?: Expression;
  readonly view?: string;
  readonly noAddress: boolean;
  readonly noDerived: boolean;
}

export interface IntrinsicParameter {
  readonly name?: string;
  readonly type: string;
}

export interface IntrinsicDefinition {
  readonly body: Expression;
  readonly optional: boolean;
  readonly parameters: readonly IntrinsicParameter[];
  readonly returnType?: string;
}

export interface Intrinsic {
  readonly binding: string;
  readonly definitions: readonly IntrinsicDefinition[];
}

export interface Rule extends Location, ViewFilter {
  readonly id: string;
  readonly sourceIndex: number;
  readonly type: string;
  readonly priority: number;
  readonly optional: boolean;
  readonly pattern: TypePattern | null;
  readonly inheritable: boolean;
  readonly alternatives: readonly (TypePattern | null)[];
  readonly alternativeInheritable: readonly boolean[];
  readonly intrinsics: readonly Intrinsic[];
  readonly smartPointers: readonly SmartPointer[];
  readonly displays: readonly Display[];
  readonly stringViews: readonly Display[];
  readonly expansion?: readonly Expansion[];
  readonly diagnostics: readonly Diagnostic[];
  readonly constructs: readonly string[];
  readonly unsupported: readonly string[];
  readonly recoverable: readonly string[];
}

declare const documentBrand: unique symbol;
export interface NatvisDocument { readonly [documentBrand]: true }

export interface DocumentData {
  readonly sources: readonly string[];
  readonly rules: readonly Rule[];
  readonly intrinsics: readonly Intrinsic[];
  readonly fatal: boolean;
}

export interface ParseResult {
  readonly document: NatvisDocument | null;
  readonly diagnostics: readonly Diagnostic[];
}
