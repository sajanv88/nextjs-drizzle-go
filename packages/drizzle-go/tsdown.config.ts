import { defineConfig, type UserConfig } from "tsdown";

const config: UserConfig = defineConfig({
  entry: { index: "src/index.ts", next: "src/next/index.ts", cli: "src/cli/bin.ts" },
  format: "esm",
  platform: "node",
  target: "node22",
  tsconfig: "tsconfig.build.json",
  dts: true,
  clean: true,
});

export default config;
