import { fileURLToPath } from "node:url";
import type { EmitOptions } from "../../src/emit/index.js";
import type { SchemaIR } from "../../src/ir/types.js";
import { allTypes } from "../fixtures/ir/all-types.js";
import { naming, namingOptions } from "../fixtures/ir/naming.js";

export interface Fixture {
  name: string;
  ir: SchemaIR;
  options: EmitOptions;
}

export const fixtures: readonly Fixture[] = [
  { name: "all-types", ir: allTypes, options: {} },
  { name: "naming", ir: naming, options: namingOptions },
];

export const goldenRoot: string = fileURLToPath(new URL("../fixtures/golden/", import.meta.url));

export const runtimeSourceDir: string = fileURLToPath(
  new URL("../../go/runtime/", import.meta.url),
);

export const isRuntimeFile = (path: string): boolean =>
  /^runtime_(?:builder|pool|query)\.go$/.test(path);
