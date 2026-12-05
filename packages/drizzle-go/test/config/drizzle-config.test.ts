import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findDrizzleConfig, loadDrizzleConfig } from "../../src/config/drizzle-config.ts";
import { loadOptionsFile, validateOptions } from "../../src/config/options.ts";
import { fixturesDir } from "../helpers.ts";

const basicDir = path.join(fixturesDir, "projects", "basic");

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "drizzle-go-config-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function write(file: string, contents: string): Promise<void> {
  const target = path.join(dir, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
}

function config(value: unknown): string {
  return `export default ${JSON.stringify(value)};\n`;
}

describe("loadDrizzleConfig", () => {
  it("loads a drizzle-kit config and expands its glob", async () => {
    const info = await loadDrizzleConfig(basicDir);
    expect(info.configPath).toBe(path.join(basicDir, "drizzle.config.ts"));
    expect(info.schemaFiles).toEqual([
      path.join(basicDir, "src", "db", "schema", "posts.ts"),
      path.join(basicDir, "src", "db", "schema", "users.ts"),
    ]);
  });

  const schemaForms: Array<{ name: string; schema: unknown; expected: string[] }> = [
    { name: "single file", schema: "./db/a.ts", expected: ["db/a.ts"] },
    { name: "directory", schema: "./db", expected: ["db/a.ts", "db/nested/b.mts"] },
    { name: "glob", schema: "./db/**/*.mts", expected: ["db/nested/b.mts"] },
    {
      name: "array with overlap",
      schema: ["./db/a.ts", "./db/*.ts", "./db/nested/b.mts"],
      expected: ["db/a.ts", "db/nested/b.mts"],
    },
  ];

  it.each(schemaForms)("schema as $name", async ({ schema, expected }) => {
    await write("db/a.ts", "export {};\n");
    await write("db/nested/b.mts", "export {};\n");
    await write("db/types.d.ts", "export {};\n");
    await write("drizzle.config.mjs", config({ dialect: "postgresql", schema }));
    const info = await loadDrizzleConfig(dir);
    expect(info.schemaFiles).toEqual(expected.map((file) => path.join(dir, ...file.split("/"))));
  });

  const invalid: Array<{ name: string; value: unknown; error: RegExp }> = [
    {
      name: "non-postgres dialect",
      value: { dialect: "mysql", schema: "./a.ts" },
      error: /only "postgresql" is supported/,
    },
    { name: "missing schema", value: { dialect: "postgresql" }, error: /must set "schema"/ },
    {
      name: "empty schema array",
      value: { dialect: "postgresql", schema: [] },
      error: /must set "schema"/,
    },
    {
      name: "schema path that does not exist",
      value: { dialect: "postgresql", schema: "./missing.ts" },
      error: /"\.\/missing\.ts" matched no files/,
    },
    {
      name: "glob that matches nothing",
      value: { dialect: "postgresql", schema: "./src/**/*.ts" },
      error: /matched no files/,
    },
  ];

  it.each(invalid)("rejects $name", async ({ value, error }) => {
    await write("drizzle.config.mjs", config(value));
    await expect(loadDrizzleConfig(dir)).rejects.toThrow(error);
  });

  it("reports a config that fails to load", async () => {
    await write("drizzle.config.mjs", 'import "does-not-exist-pkg";\nexport default {};\n');
    await expect(loadDrizzleConfig(dir)).rejects.toThrow(/failed to load .*drizzle\.config\.mjs/);
  });
});

describe("findDrizzleConfig", () => {
  it("prefers drizzle.config.ts over .js", async () => {
    await write("drizzle.config.js", config({}));
    await write("drizzle.config.ts", config({}));
    expect(findDrizzleConfig(dir)).toBe(path.join(dir, "drizzle.config.ts"));
  });

  it("uses an explicit path", async () => {
    await write("config/db.config.mjs", config({}));
    expect(findDrizzleConfig(dir, "config/db.config.mjs")).toBe(
      path.join(dir, "config", "db.config.mjs"),
    );
  });

  it("fails when there is no config", () => {
    expect(() => findDrizzleConfig(dir)).toThrow(/no drizzle config found/);
  });
});

describe("options", () => {
  it("loads drizzle-go.config.ts", async () => {
    const loaded = await loadOptionsFile(basicDir);
    expect(loaded.path).toBe(path.join(basicDir, "drizzle-go.config.ts"));
    expect(loaded.options).toEqual({
      outDir: "internal/dbgen",
      overrides: { types: { interval: { goType: "string" } } },
    });
  });

  it("returns empty options when there is no file", async () => {
    expect(await loadOptionsFile(dir)).toEqual({ path: undefined, options: {} });
  });

  const invalid: Array<[name: string, value: unknown, error: RegExp]> = [
    ["not an object", [], /must export an options object/],
    ["outDir type", { outDir: 1 }, /"outDir" must be a string/],
    ["structNames value", { structNames: { people: "" } }, /structNames"\.people must be/],
    ["overrides type", { overrides: "x" }, /"overrides" must be an object/],
    ["override goType", { overrides: { types: { x: {} } } }, /\["x"\]\.goType must be/],
    [
      "override import",
      { overrides: { columns: { "a.b": { goType: "string", import: 1 } } } },
      /\["a\.b"\]\.import must be a string/,
    ],
  ];

  it.each(invalid)("rejects %s", (_name, value, error) => {
    expect(() => validateOptions(value, "test")).toThrow(error);
  });
});
