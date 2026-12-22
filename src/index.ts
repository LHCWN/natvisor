import { emit, fitsPython } from "./codegen/generate.js";
import { analyzeSelection } from "./semantics.js";
import { viewName } from "./frontend/expressions.js";
import { parseSources } from "./frontend/xml.js";
import type {
  CoverageReport, Diagnostic, DocumentData, GenerationOptions, NatvisDocument, NatvisSource,
  ParseResult, RuleCoverage, Target, TranspilationResult,
} from "./model.js";

export type {
  CoverageReport, Diagnostic, GenerationOptions, NatvisDocument, NatvisSource, ParseResult,
  RuleCoverage, Target, TranspilationResult,
} from "./model.js";

const version = "1.0.0";
const defaults = {
  mode: "strict",
  view: "",
  stringView: false,
  maxChildren: 1024,
  maxTraversalSteps: 4096,
  maxStringBytes: 4096,
  maxDepth: 32,
} as const;
const maximums = {
  maxChildren: 100_000,
  maxTraversalSteps: 1_000_000,
  maxStringBytes: 1_048_576,
  maxDepth: 128,
} as const;

export function parseNatvis(sources: readonly NatvisSource[]): ParseResult {
  const { data, diagnostics } = parseSources(sources);
  return { document: data as DocumentData & NatvisDocument, diagnostics };
}

function generate(target: Target, input: ParseResult, options: GenerationOptions = {}): TranspilationResult {
  const data = input.document as (DocumentData & NatvisDocument) | null;
  const rules = data?.rules ?? [];
  const sources = data?.sources ?? [];
  const diagnostics: Diagnostic[] = [...input.diagnostics];
  const limits: Required<GenerationOptions> = { ...defaults };
  const optionErrors: string[] = [];
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    optionErrors.push("options must be an object");
    options = {};
  }
  for (const key of Object.keys(options)) {
    if (!Object.hasOwn(defaults, key)) optionErrors.push("unknown option " + key);
  }
  if (options.mode === "partial" || options.mode === "strict") {
    Object.assign(limits, { mode: options.mode });
  } else if (options.mode !== undefined) {
    optionErrors.push("mode must be strict or partial");
  }
  if (options.view !== undefined) {
    if (typeof options.view !== "string" || (options.view !== "" && !viewName.test(options.view))) {
      optionErrors.push("view must be empty or a valid Natvis view name");
    } else {
      Object.assign(limits, { view: options.view });
    }
  }
  if (options.stringView !== undefined) {
    if (typeof options.stringView !== "boolean") optionErrors.push("stringView must be true or false");
    else Object.assign(limits, { stringView: options.stringView });
  }
  for (const key of Object.keys(maximums) as (keyof typeof maximums)[]) {
    const value = options[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 1 || value > maximums[key]) {
      optionErrors.push(`${key} must be an integer from 1 to ${maximums[key]}`);
    } else {
      Object.assign(limits, { [key]: value });
    }
  }
  diagnostics.push(...optionErrors.map((message): Diagnostic => ({
    code: "NV_OPTIONS", severity: "error", message, source: "<options>", line: 1, target,
  })));

  const selectable = rules.map((rule) => {
    const recovered = limits.mode === "strict" ? rule.recoverable : [];
    if (!recovered.length) return rule;
    return { ...rule, unsupported: [...new Set([...rule.unsupported, ...recovered])] };
  });
  const selection = analyzeSelection(selectable, target, fitsPython);
  const { unsupported, validations } = selection;
  diagnostics.push(...selection.diagnostics);
  const unsafeSelection = rules.some((rule) => (rule.pattern === null && rule.type.trim()) || rule.alternatives.includes(null));
  if (unsafeSelection && limits.mode === "partial") {
    diagnostics.push({
      code: "NV_TYPE_SELECTION", severity: "error", target, source: sources[0] ?? "<sources>", line: 1,
      message: "Cannot determine which types a malformed pattern could match",
    });
  }
  const accepted = rules.filter((rule) => !unsupported.get(rule.id)?.size);
  const rejected = rules.length - accepted.length;
  const failure = !data || data.fatal || optionErrors.length > 0 || unsafeSelection ||
    (rejected > 0 && (limits.mode === "strict" || accepted.length === 0));
  const covered: RuleCoverage[] = rules.map((rule) => {
    const features = unsupported.get(rule.id) ?? new Set<string>();
    return {
      id: rule.id, source: rule.source, line: rule.line, type: rule.type,
      status: features.size ? (failure ? "error" : "skipped") : "accepted",
      supported: rule.constructs.filter((feature) => !features.has(feature)),
      unsupported: [...features],
      diagnostics: diagnostics.filter((diagnostic) => diagnostic.ruleId === rule.id),
    };
  });
  const coverage: CoverageReport = {
    schemaVersion: 1, libraryVersion: version, target, sources, rules: covered, diagnostics, limits,
  };
  if (failure) return { status: "failure", code: null, diagnostics, coverage };
  return {
    status: rejected ? "partial" : "success",
    code: emit(target, accepted, sources, limits, validations, data?.intrinsics ?? []), diagnostics, coverage,
  };
}

export function generateGdb(input: ParseResult, options?: GenerationOptions): TranspilationResult {
  return generate("gdb", input, options);
}

export function generateLldb(input: ParseResult, options?: GenerationOptions): TranspilationResult {
  return generate("lldb", input, options);
}

export function transpile(sources: readonly NatvisSource[], target: Target, options?: GenerationOptions): TranspilationResult {
  return generate(target, parseNatvis(sources), options);
}
