import { execFile } from "node:child_process";
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CliIO, runCli } from "../../src/cli/index.ts";
import { type GenerateResult, generate } from "../../src/generate.ts";
import { watchSchema } from "../../src/watch.ts";
import { fixturesDir, packageDir } from "../helpers.ts";

const run = promisify(execFile);

/** Offline Go: pgx is already in the module cache, and the test must not touch the network. */
const goEnv: NodeJS.ProcessEnv = {
  GOPROXY: "off",
  // Read-only, like a Next.js build: a go.mod or go.sum that needs fixing must fail here.
  GOFLAGS: "-mod=readonly",
  GOSUMDB: "off",
  GOTOOLCHAIN: "local",
};

// Inside the package so the copied app resolves drizzle-orm and drizzle-kit from node_modules.
const scratchDir = path.join(packageDir, "test", ".tmp");
const appDir = path.join(scratchDir, `fresh-${process.pid}-${Date.now()}`);
const schemaFile = path.join(appDir, "src", "db", "schema.ts");
const usersGo = path.join(appDir, "dbgen", "users.go");

function cliIO(): CliIO & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    cwd: appDir,
    env: { ...process.env, ...goEnv },
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    out,
    err,
  };
}

beforeAll(async () => {
  // Clear apps left behind by interrupted runs; afterAll does not run when a run is killed.
  await rm(scratchDir, { recursive: true, force: true });
  await mkdir(scratchDir, { recursive: true });
  await cp(path.join(fixturesDir, "apps", "fresh"), appDir, { recursive: true });
});

afterAll(async () => {
  await rm(appDir, { recursive: true, force: true });
});

describe("drizzle-go CLI from zero", { timeout: 180_000 }, () => {
  it("refuses to generate before init", async () => {
    const io = cliIO();
    expect(await runCli(["generate"], io)).toBe(1);
    expect(io.err.join("\n")).toMatch(/no go\.mod found .*Run "drizzle-go init" first/);
  });

  it("init creates go.mod and adds pgx", async () => {
    const io = cliIO();
    expect(await runCli(["init"], io)).toBe(0);
    const goMod = await readFile(path.join(appDir, "go.mod"), "utf8");
    expect(goMod).toMatch(/^module acme\/fresh-app$/m);
    expect(goMod).toMatch(/^go 1\.25\.0$/m);
    expect(goMod).toMatch(/^\s*(require\s+)?github\.com\/jackc\/pgx\/v5 v5\.13\.0\b/m);
    expect(await readFile(path.join(appDir, "go.sum"), "utf8")).toContain(
      "github.com/jackc/pgx/v5",
    );
    expect(io.out[0]).toMatch(/created .*go\.mod \(module acme\/fresh-app\)/);
  });

  it("init again keeps the existing go.mod", async () => {
    const before = await readFile(path.join(appDir, "go.mod"), "utf8");
    const io = cliIO();
    expect(await runCli(["init", "--module", "ignored/path"], io)).toBe(0);
    expect(io.out[0]).toMatch(/using .*go\.mod/);
    expect(await readFile(path.join(appDir, "go.mod"), "utf8")).toBe(before);
  });

  it("generate writes a package that gofmt and go vet accept", async () => {
    const io = cliIO();
    expect(await runCli(["generate"], io)).toBe(0);
    expect(io.err).toEqual([]);
    expect(io.out.at(-1)).toMatch(/generated package dbgen in .*\(\d+ written, 0 unchanged\)/);

    const users = await readFile(usersGo, "utf8");
    expect(users).toContain("type User struct");
    expect(users).toContain('CreatedAt time.Time `db:"created_at" json:"createdAt"`');

    const opts = { cwd: appDir, env: { ...process.env, ...goEnv } };
    const gofmt = await run("gofmt", ["-l", "dbgen"], opts);
    expect(gofmt.stdout).toBe("");
    await run("go", ["vet", "./dbgen/..."], opts);
  });

  it("a second generate writes nothing", async () => {
    const before = (await stat(usersGo)).mtimeMs;
    const result = await generate({ projectDir: appDir });
    expect(result.written).toEqual([]);
    expect(result.deleted).toEqual([]);
    expect(result.unchanged).toContain("users.go");
    expect((await stat(usersGo)).mtimeMs).toBe(before);
  });

  it("--watch regenerates on schema changes and survives broken edits", async () => {
    const original = await readFile(schemaFile, "utf8");
    const results: GenerateResult[] = [];
    const errors: unknown[] = [];
    const watcher = watchSchema({
      projectDir: appDir,
      debounceMs: 50,
      onGenerate: (result) => results.push(result),
      onError: (error) => errors.push(error),
    });
    try {
      await watcher.ready;
      expect(results).toHaveLength(1);
      expect(results[0]?.written).toEqual([]);

      await writeFile(
        schemaFile,
        original.replace("title: text().notNull(),", "title: text().notNull(),\n  body: text(),"),
      );
      await waitFor(() => results.length >= 2);
      expect(results[1]?.written).toEqual(["posts.go"]);
      expect(await readFile(path.join(appDir, "dbgen", "posts.go"), "utf8")).toMatch(
        /Body\s+\*string/,
      );

      await writeFile(schemaFile, `${original}\nexport const broken = ;\n`);
      await waitFor(() => errors.length >= 1);
      expect(await readFile(path.join(appDir, "dbgen", "posts.go"), "utf8")).toMatch(
        /Body\s+\*string/,
      );

      await writeFile(schemaFile, original);
      await waitFor(() => results.some((r, i) => i >= 2 && r.written.includes("posts.go")));
      expect(await readFile(path.join(appDir, "dbgen", "posts.go"), "utf8")).not.toContain("Body");
    } finally {
      await watcher.close();
    }
  });
});

describe("runCli arguments", () => {
  const cases: Array<{ argv: string[]; code: number; stream: "out" | "err"; match: RegExp }> = [
    { argv: ["--help"], code: 0, stream: "out", match: /Usage: drizzle-go/ },
    { argv: [], code: 1, stream: "err", match: /Usage: drizzle-go/ },
    { argv: ["build"], code: 1, stream: "err", match: /unknown command "build"/ },
    { argv: ["generate", "extra"], code: 1, stream: "err", match: /unexpected argument "extra"/ },
    { argv: ["generate", "--nope"], code: 1, stream: "err", match: /Unknown option '--nope'/ },
  ];
  it.each(cases)("$argv → exit $code", async ({ argv, code, stream, match }) => {
    const io = cliIO();
    expect(await runCli(argv, io)).toBe(code);
    expect((stream === "out" ? io.out : io.err).join("\n")).toMatch(match);
  });
});

async function waitFor(condition: () => boolean, timeoutMs = 20_000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for the watcher");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
