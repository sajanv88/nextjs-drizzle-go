export { runCli } from "./cli/index.ts";
export {
  type DrizzleGoOptions,
  defineConfig,
  type TypeOverrides,
} from "./config/options.ts";
export {
  formatWarning,
  type GenerateOptions,
  type GenerateResult,
  generate,
} from "./generate.ts";
export { type GoModule, PGX_MODULE, PGX_VERSION } from "./go/module.ts";
export { type InitOptions, type InitResult, init } from "./init.ts";
export type { TypeOverride, Warning, WarningCode } from "./ir/types.ts";
export { type UnsupportedColumn, UnsupportedColumnTypeError } from "./schema/build-ir.ts";
export { type SchemaWatcher, type WatchOptions, watchSchema } from "./watch.ts";
