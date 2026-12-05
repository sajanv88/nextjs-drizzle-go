import type { SchemaIR, Warning } from "../ir/types.ts";
import type { TypeScanResult } from "../scan/type-scan.ts";
import { qualifiedName } from "./build-ir.ts";

/**
 * Turns `$type` calls found by the source scan into warnings on IR columns.
 *
 * A call inside a table definition maps to that table's column. A call inside a helper object
 * (`const timestamps = { createdAt: timestamp().$type<...>() }`) maps to every table that
 * spreads the helper. Anything else is reported with its file and line.
 */
export function typeWarnings(
  ir: SchemaIR,
  scans: readonly TypeScanResult[],
  toProjectPath: (file: string) => string,
): Warning[] {
  const tablesByExport = new Map(ir.tables.map((table) => [table.exportName, table]));
  const spreadersOf = new Map<string, Set<string>>();
  for (const scan of scans) {
    for (const ref of scan.spreads) {
      const owners = spreadersOf.get(ref.spread) ?? new Set<string>();
      owners.add(ref.owner);
      spreadersOf.set(ref.spread, owners);
    }
  }

  const warnings: Warning[] = [];
  const seen = new Set<string>();
  const push = (warning: Warning): void => {
    const id = `${warning.table ?? ""}|${warning.column ?? ""}|${warning.message}`;
    if (seen.has(id)) return;
    seen.add(id);
    warnings.push(warning);
  };

  for (const scan of scans) {
    for (const annotation of scan.annotations) {
      const where = `${toProjectPath(annotation.file)}:${annotation.line}`;
      const owners =
        annotation.owner === undefined
          ? []
          : tablesByExport.has(annotation.owner)
            ? [annotation.owner]
            : [...(spreadersOf.get(annotation.owner) ?? [])];

      let matched = false;
      for (const owner of owners) {
        const table = tablesByExport.get(owner);
        const column = table?.columns.find((c) => c.key === annotation.key);
        if (table === undefined || column === undefined) continue;
        matched = true;
        const qualified = qualifiedName(table.schema, table.name);
        push({
          code: "js-type",
          table: qualified,
          column: column.name,
          message: `${qualified}.${column.name}: $type narrows the TypeScript type only. Go uses the column's SQL type (${where}).`,
        });
      }
      if (!matched) {
        push({
          code: "js-type",
          message: `$type at ${where} narrows a TypeScript type only. Go uses the column's SQL type.`,
        });
      }
    }
  }
  return warnings;
}
