import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mergeOptions, resolveOutDir } from "../src/generate.ts";
import { findGoModule, goExecutable, readModulePath } from "../src/go/module.ts";
import { defaultModulePath } from "../src/init.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "drizzle-go-gen-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("findGoModule", () => {
  it("walks up to the nearest go.mod", async () => {
    await writeFile(path.join(dir, "go.mod"), "module example.com/web\n\ngo 1.25.0\n");
    const nested = path.join(dir, "apps", "web", "src");
    await mkdir(nested, { recursive: true });
    expect(findGoModule(nested)).toEqual({
      root: dir,
      goModPath: path.join(dir, "go.mod"),
      modulePath: "example.com/web",
    });
  });

  const modules: Array<[source: string, modulePath: string]> = [
    ["module example.com/web\n", "example.com/web"],
    ['// comment\nmodule "example.com/quoted"\n', "example.com/quoted"],
    ["\tmodule   spaced/path // trailing\n", "spaced/path"],
  ];
  it.each(modules)("reads the module directive of %j", async (source, modulePath) => {
    await writeFile(path.join(dir, "go.mod"), source);
    expect(readModulePath(path.join(dir, "go.mod"))).toBe(modulePath);
  });

  it("rejects a go.mod without a module directive", async () => {
    await writeFile(path.join(dir, "go.mod"), "go 1.25.0\n");
    expect(() => readModulePath(path.join(dir, "go.mod"))).toThrow(/no module directive/);
  });
});

describe("goExecutable", () => {
  it("prefers TURBOPACK_GO", () => {
    expect(goExecutable({ TURBOPACK_GO: "/opt/go/bin/go" })).toBe("/opt/go/bin/go");
    expect(goExecutable({ TURBOPACK_GO: "" })).toBe("go");
    expect(goExecutable({})).toBe("go");
  });
});

describe("resolveOutDir", () => {
  const root = path.resolve("/repo/apps/web");
  const cases: Array<[outDir: string, expected: string | RegExp]> = [
    ["dbgen", path.join(root, "dbgen")],
    ["internal/db", path.join(root, "internal", "db")],
    ["./x/../dbgen", path.join(root, "dbgen")],
    ["..", /must be a directory inside the Go module/],
    ["../other", /must be a directory inside the Go module/],
    [".", /must be a directory inside the Go module/],
  ];
  it.each(cases)("%s", (outDir, expected) => {
    if (typeof expected === "string") expect(resolveOutDir(root, outDir)).toBe(expected);
    else expect(() => resolveOutDir(root, outDir)).toThrow(expected);
  });
});

describe("mergeOptions", () => {
  it("lets call options win and merges override maps", () => {
    const merged = mergeOptions(
      {
        outDir: "dbgen",
        packageName: "db",
        structNames: { people: "Person" },
        overrides: {
          types: { interval: { goType: "string" } },
          columns: { "a.b": { goType: "int" } },
        },
      },
      {
        outDir: "internal/dbgen",
        structNames: { data: "Datum" },
        overrides: { columns: { "a.b": { goType: "int64" } } },
      },
    );
    expect(merged).toEqual({
      outDir: "internal/dbgen",
      packageName: "db",
      structNames: { people: "Person", data: "Datum" },
      overrides: {
        types: { interval: { goType: "string" } },
        columns: { "a.b": { goType: "int64" } },
      },
    });
  });

  it("adds nothing when neither side sets maps", () => {
    expect(mergeOptions({}, { outDir: "x" })).toEqual({ outDir: "x" });
  });
});

describe("defaultModulePath", () => {
  const cases: Array<[pkgName: string | undefined, folder: string, expected: string]> = [
    ["@acme/web", "web", "acme/web"],
    ["example-next", "x", "example-next"],
    ["My App!", "x", "my-app"],
    [undefined, "Site_1", "site_1"],
  ];
  it.each(cases)("%s in %s → %s", async (pkgName, folder, expected) => {
    const project = path.join(dir, folder);
    await mkdir(project, { recursive: true });
    if (pkgName !== undefined) {
      await writeFile(path.join(project, "package.json"), JSON.stringify({ name: pkgName }));
    }
    expect(defaultModulePath(project)).toBe(expected);
  });
});
