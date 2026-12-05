import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api-postgres";
import { afterAll, describe, expect, it } from "vitest";
import { emitGo } from "../../src/emit/index.js";
import { buildSchemaIR } from "../../src/schema/build-ir.js";
import { runtimeSourceDir } from "../emit/fixtures.js";
import { drizzleRuntime, fixtureExports } from "../helpers.js";

// Generates dbgen from real Drizzle fixture schemas and runs the hand-written
// Go test in ./go against Postgres. drizzle-kit computes the statements that
// create and drop the same schemas' objects; the Go test's TestMain applies
// them (this package has no Node Postgres client). Needs TEST_DATABASE_URL
// (docker compose up) and pgx in the Go module cache (`go mod download` in
// go/runtime).

const databaseUrl = process.env["TEST_DATABASE_URL"] ?? "";
const fixtureNames = ["all-types", "pg-schema", "casing"] as const;
const goTestFile = fileURLToPath(new URL("./go/generated_integration_test.go", import.meta.url));
const GO_TIMEOUT = 600_000;

function go(cwd: string, args: string[]): string {
  const result = spawnSync("go", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      GOFLAGS: "-mod=mod",
      GOPROXY: "off",
      GOTOOLCHAIN: "local",
    },
  });
  if (result.error !== undefined) throw result.error;
  const output = `${result.stdout}${result.stderr}`;
  if (result.status !== 0) {
    throw new Error(`go ${args.join(" ")} failed (${String(result.status)}):\n${output}`);
  }
  return output;
}

/**
 * Statements that create every object of the schema, and statements that
 * drop them (tables, then enums, then schemas) without failing when they do
 * not exist, both computed by drizzle-kit.
 */
async function schemaStatements(
  imports: Record<string, unknown>,
): Promise<{ drop: string[]; create: string[] }> {
  const current = await generateDrizzleJson(imports);
  const empty = await generateDrizzleJson({});
  const create = await generateMigration(empty, current);
  const drop = (await generateMigration(current, empty)).map((statement) => {
    const guarded = statement.replace(/^DROP (TABLE|TYPE|SCHEMA) /u, "DROP $1 IF EXISTS ");
    if (guarded === statement) throw new Error(`unexpected drop statement: ${statement}`);
    return guarded;
  });
  return { drop, create };
}

const workDirs: string[] = [];
afterAll(() => {
  for (const dir of workDirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe.skipIf(databaseUrl === "")("generated dbgen against Postgres", () => {
  it(
    "round-trips every mapped type through the generated API",
    async () => {
      const modules = await Promise.all(
        fixtureNames.map(async (name) => ({
          file: `schemas/${name}.ts`,
          exports: await fixtureExports(name),
        })),
      );
      const ir = buildSchemaIR(modules, await drizzleRuntime());
      const imports = Object.assign({}, ...modules.map((m) => m.exports));
      const statements = await schemaStatements(imports);

      const root = mkdtempSync(join(tmpdir(), "drizzle-go-integration-"));
      workDirs.push(root);
      const goMod = readFileSync(join(runtimeSourceDir, "go.mod"), "utf8").replace(
        /^module .*$/m,
        "module example.com/integration",
      );
      writeFileSync(join(root, "go.mod"), goMod);
      copyFileSync(join(runtimeSourceDir, "go.sum"), join(root, "go.sum"));
      const pkg = join(root, "dbgen");
      mkdirSync(join(pkg, "testdata"), { recursive: true });
      for (const file of emitGo(ir).files) writeFileSync(join(pkg, file.path), file.contents);
      writeFileSync(join(pkg, "testdata", "schema.json"), JSON.stringify(statements, null, 2));
      copyFileSync(goTestFile, join(pkg, "generated_integration_test.go"));

      go(root, ["vet", "./dbgen/..."]);
      const output = go(root, ["test", "-count=1", "-v", "./dbgen/..."]);
      expect(output).toMatch(/^ok\s/m);
      expect(output).not.toMatch(/--- SKIP/);
    },
    GO_TIMEOUT,
  );
});
