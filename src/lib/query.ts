import {
  type ComparisonOperatorToken,
  type ExpressionToken,
  type LiteralExpressionToken,
  type ParserAst,
  type RangeExpressionToken,
  type TagToken,
  parse,
  SyntaxError as LiqeSyntaxError,
} from "liqe";
import type { Finding, Occurrence } from "./types.ts";

type ValueTest = (value: string) => boolean;
type FindingTest = (finding: Finding) => boolean;

const escapeRegExp = (value: string) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

const wildcardTest = (pattern: string): ValueTest => {
  const source = pattern
    .split(/([*?])/)
    .map((part) => (part === "*" ? ".*" : part === "?" ? "." : escapeRegExp(part)))
    .join("");
  const regex = new RegExp(`^${source}$`, "is");
  return (value) => regex.test(value);
};

// liqe converts unquoted numbers, true, false and null (`0012` becomes 12) and then ends a
// number's location at the converted length.
export const expressionText = (expression: ExpressionToken, query: string): string =>
  expression.type === "LiteralExpression" && !expression.quoted
    ? (/^[^\s()]+/.exec(query.slice(expression.location.start))?.[0] ?? "")
    : query.slice(expression.location.start, expression.location.end);

class UnrunnableQueryError extends Error {}

const literalText = (expression: LiteralExpressionToken, query: string): string =>
  (expression.quoted ? expression.value : expressionText(expression, query)).toLowerCase();

const literalTest = (
  expression: LiteralExpressionToken,
  query: string,
  exact: boolean,
): ValueTest => {
  const { quoted } = expression;
  const text = literalText(expression, query);
  if (!quoted && text === "*") {
    return (item) => item !== "";
  }
  if (!quoted && /[*?]/.test(text)) {
    return wildcardTest(text);
  }
  if (exact) {
    return (item) => item.toLowerCase() === text;
  }
  return (item) => item.toLowerCase().includes(text);
};

const regexTest = (literal: string): ValueTest => {
  const patternWithoutSlashesAndFlags = literal.slice(1, literal.lastIndexOf("/"));
  let regex: RegExp;
  try {
    regex = new RegExp(patternWithoutSlashesAndFlags, "i");
  } catch {
    throw new UnrunnableQueryError("Invalid query: bad regular expression");
  }
  return (value) => regex.test(value);
};

const numberTest =
  (inRange: (number: number) => boolean): ValueTest =>
  (value) =>
    value !== "" && inRange(Number(value));

const rangeTest = ({ max, maxInclusive, min, minInclusive }: RangeExpressionToken["range"]) => {
  if (typeof min !== "number" || typeof max !== "number") {
    throw new UnrunnableQueryError("Invalid query: ranges need numbers");
  }
  return numberTest(
    (number) =>
      (minInclusive ? number >= min : number > min) &&
      (maxInclusive ? number <= max : number < max),
  );
};

const comparisons: Partial<
  Record<ComparisonOperatorToken["operator"], (number: number, limit: number) => boolean>
> = {
  ":<": (number, limit) => number < limit,
  ":<=": (number, limit) => number <= limit,
  ":>": (number, limit) => number > limit,
  ":>=": (number, limit) => number >= limit,
};

type Accessor = (finding: Finding) => Array<string>;

const each =
  (pick: (item: Occurrence) => string): Accessor =>
  (finding) =>
    finding.occurrences.map(pick);

export const fieldAliases = new Map<string, Accessor>([
  ["commit", (finding) => finding.commits],
  ["credential", (finding) => [finding.credentialId]],
  ["decoder", each((item) => item.decoder)],
  ["detector", (finding) => [finding.detector]],
  ["email", (finding) => finding.users],
  ["file", (finding) => [finding.file]],
  ["kind", each((item) => item.sourceKind)],
  ["line", (finding) => [finding.line === null ? "" : String(finding.line)]],
  ["org", (finding) => [finding.org, finding.orgName]],
  ["repo", (finding) => [finding.repository]],
  ["repository", (finding) => [finding.repository]],
  ["source", each((item) => `${item.sourceType}\n${item.sourceName}\n${item.sourceKind}`)],
  ["status", (finding) => [finding.verification]],
  ["test", (finding) => [String(finding.testFile)]],
  ["upload", each((item) => item.fileName)],
  ["user", (finding) => finding.users],
  ["verified", (finding) => [String(finding.verification === "verified")]],
]);

export const fieldValues = (finding: Finding, field: string): Array<string> => {
  const alias = fieldAliases.get(field);
  if (alias) {
    return alias(finding);
  }
  const values: Array<string> = [];
  for (const occurrence of finding.occurrences) {
    for (const [path, value] of Object.entries(occurrence.fields)) {
      const lower = path.toLowerCase();
      if (lower === field || lower.endsWith(`.${field}`)) {
        values.push(value);
      }
    }
  }
  return values;
};

const exactFields = new Set(["credential", "status", "test", "verified"]);

const valueTest = (
  { expression, field, operator }: TagToken,
  query: string,
  exact: boolean,
): ValueTest => {
  if (expression.type === "EmptyExpression") {
    throw new UnrunnableQueryError("Invalid query: missing value after :");
  }
  if (expression.type === "RegexExpression") {
    return regexTest(expression.value);
  }
  if (expression.type === "RangeExpression") {
    return rangeTest(expression.range);
  }
  // liqe leaves out the operator of a bare word, despite its types.
  if (field.type === "ImplicitField" || operator.operator === ":" || operator.operator === ":=") {
    return literalTest(expression, query, exact);
  }
  const compare = comparisons[operator.operator];
  const limit = expression.value;
  if (compare === undefined || typeof limit !== "number") {
    throw new UnrunnableQueryError(`Invalid query: ${operator.operator} needs a number`);
  }
  return numberTest((number) => compare(number, limit));
};

const plainText = ({ expression }: TagToken, query: string): string | null => {
  if (expression.type !== "LiteralExpression") {
    return null;
  }
  const text = literalText(expression, query);
  return expression.quoted || !/[*?]/.test(text) ? text : null;
};

const credentialIdShape = /^c-\d+$/;

const tagTest = (tag: TagToken, query: string): FindingTest => {
  if (tag.field.type === "ImplicitField") {
    // searchText is lower case and a typed word has no line break.
    const text = plainText(tag, query);
    if (text !== null) {
      const typedCredentialId =
        tag.expression.type === "LiteralExpression" &&
        !tag.expression.quoted &&
        credentialIdShape.test(text);
      return typedCredentialId
        ? (finding) => finding.credentialId.toLowerCase() === text
        : (finding) => finding.searchText.includes(text);
    }
    const test = valueTest(tag, query, false);
    return (finding) => finding.searchText.split("\n").some(test);
  }
  const field = tag.field.name.toLowerCase();
  const test = valueTest(tag, query, exactFields.has(field));
  return (finding) => fieldValues(finding, field).some(test);
};

const findingTest = (ast: ParserAst, query: string): FindingTest => {
  switch (ast.type) {
    case "EmptyExpression": {
      return () => true;
    }
    case "Tag": {
      return tagTest(ast, query);
    }
    case "ParenthesizedExpression": {
      return findingTest(ast.expression, query);
    }
    case "UnaryOperator": {
      const operand = findingTest(ast.operand, query);
      return (finding) => !operand(finding);
    }
    case "LogicalExpression": {
      const left = findingTest(ast.left, query);
      const right = findingTest(ast.right, query);
      return ast.operator.operator === "OR"
        ? (finding) => left(finding) || right(finding)
        : (finding) => left(finding) && right(finding);
    }
  }
};

export type CompiledQuery =
  | { ast: ParserAst; matches: FindingTest; text: string }
  | { error: string };

const liqeIncompleteQueryMessage = "Found no parsings.";

const errorText = (error: unknown): string => {
  if (error instanceof UnrunnableQueryError) {
    return error.message;
  }
  if (error instanceof LiqeSyntaxError) {
    return `Invalid query: syntax error at column ${error.column}`;
  }
  return error instanceof Error && error.message === liqeIncompleteQueryMessage
    ? "Invalid query: incomplete"
    : "Invalid query";
};

const compileParsed = (query: string): CompiledQuery => {
  const ast = parse(query);
  return { ast, matches: findingTest(ast, query), text: query };
};

const tryCompile = (query: string): CompiledQuery | null => {
  try {
    return compileParsed(query);
  } catch {
    return null;
  }
};

const parses = (query: string): boolean => {
  try {
    parse(query);
    return true;
  } catch {
    return false;
  }
};

const pathLike = /[/\\]|^[.~]/;
const wildcard = /[*?]/;
const unsupportedOperator = /[!+&|]/;
const parenthesizedTerm =
  /^(-?\(*)(-?)((?:(?![A-Za-z]:[/\\])[A-Za-z_][\w.]*:(?!\/\/))?)([^\s"()[\]{}]+?)(\)*)$/;

export const quoteUnparsableWords = (query: string): string =>
  query.replaceAll(/\S+/g, (word) => {
    const [, open, negate, field = "", value, close] = parenthesizedTerm.exec(word) ?? [];
    if (
      value === undefined ||
      !pathLike.test(value) ||
      wildcard.test(value) ||
      unsupportedOperator.test(value) ||
      parses(`${negate}${field}${value}`)
    ) {
      return word;
    }
    return `${open}${negate}${field}"${value.replaceAll("\\", String.raw`\\`)}"${close}`;
  });

// liqe's parse time grows quadratically with the length of a word.
const maxQueryLength = 500;

let last: { query: string; compiled: CompiledQuery } | null = null;

export const compileQuery = (query: string): CompiledQuery => {
  if (last?.query === query) {
    return last.compiled;
  }
  let compiled: CompiledQuery;
  if (query.length > maxQueryLength) {
    compiled = { error: `Query too long (max ${maxQueryLength} characters)` };
  } else {
    try {
      compiled = compileParsed(query);
    } catch (error) {
      const quoted = quoteUnparsableWords(query);
      compiled = (quoted !== query && tryCompile(quoted)) || { error: errorText(error) };
    }
  }
  last = { compiled, query };
  return compiled;
};
