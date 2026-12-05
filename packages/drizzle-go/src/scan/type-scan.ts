import { parseSync } from "oxc-parser";

/**
 * Drizzle's `$type<T>()` returns the builder unchanged at runtime, so the loaded schema has no
 * record of it. This scanner finds the calls in the schema source instead.
 */

/** A `.$type<T>()` call found in source. */
export interface TypeAnnotation {
  /** Absolute path of the source file. */
  file: string;
  /** 1-based line of the call. */
  line: number;
  /** Name of the variable the call sits in, e.g. `users` or a helper like `timestamps`. */
  owner: string | undefined;
  /** Property key of the column the call belongs to, e.g. `nick`. */
  key: string | undefined;
}

/** `...spread` of an identifier inside a variable's initializer, e.g. `users` spreads `timestamps`. */
export interface SpreadReference {
  file: string;
  owner: string;
  spread: string;
}

export interface TypeScanResult {
  annotations: TypeAnnotation[];
  spreads: SpreadReference[];
}

interface AstNode {
  type: string;
  start: number;
  [key: string]: unknown;
}

/** Scans one module's source for `$type` calls and identifier spreads. */
export function scanTypeAnnotations(file: string, source: string): TypeScanResult {
  const parsed = parseSync(file, source);
  const firstError = parsed.errors[0];
  if (firstError !== undefined) {
    throw new Error(`drizzle-go: could not parse ${file}: ${firstError.message}`);
  }

  const lineStarts = computeLineStarts(source);
  const annotations: TypeAnnotation[] = [];
  const spreads: SpreadReference[] = [];
  const ancestors: AstNode[] = [];

  const visit = (node: AstNode): void => {
    if (isTypeCall(node)) {
      annotations.push({
        file,
        line: lineOf(lineStarts, node.start),
        owner: nearestOwner(ancestors),
        key: nearestPropertyKey(ancestors),
      });
    }
    if (node.type === "SpreadElement") {
      const argument = node["argument"] as AstNode | undefined;
      const owner = nearestOwner(ancestors);
      if (argument?.type === "Identifier" && owner !== undefined) {
        spreads.push({ file, owner, spread: argument["name"] as string });
      }
    }

    ancestors.push(node);
    for (const [key, value] of Object.entries(node)) {
      if (key === "parent") continue;
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) visit(item);
      } else if (isNode(value)) {
        visit(value);
      }
    }
    ancestors.pop();
  };

  visit(parsed.program as unknown as AstNode);
  return { annotations, spreads };
}

function isNode(value: unknown): value is AstNode {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

function isTypeCall(node: AstNode): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = node["callee"] as AstNode | undefined;
  if (callee?.type !== "MemberExpression" || callee["computed"] === true) return false;
  const property = callee["property"] as AstNode | undefined;
  return property?.type === "Identifier" && property["name"] === "$type";
}

/** Key of the closest enclosing object property, i.e. the column key in `{ nick: ... }`. */
function nearestPropertyKey(ancestors: AstNode[]): string | undefined {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const node = ancestors[i];
    if (node?.type !== "Property") continue;
    const key = node["key"] as AstNode | undefined;
    if (key === undefined || node["computed"] === true) return undefined;
    if (key.type === "Identifier") return key["name"] as string;
    if (key.type === "Literal" && typeof key["value"] === "string") return key["value"];
    return undefined;
  }
  return undefined;
}

/** Name of the closest enclosing `const name = ...` declarator. */
function nearestOwner(ancestors: AstNode[]): string | undefined {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const node = ancestors[i];
    if (node?.type !== "VariableDeclarator") continue;
    const id = node["id"] as AstNode | undefined;
    return id?.type === "Identifier" ? (id["name"] as string) : undefined;
  }
  return undefined;
}

function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function lineOf(lineStarts: number[], offset: number): number {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((lineStarts[mid] ?? 0) <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}
