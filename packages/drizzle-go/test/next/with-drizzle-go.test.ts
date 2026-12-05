import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { init } from "../../src/init.ts";
import {
  enableGoRoutes,
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
  resetDrizzleGo,
  withDrizzleGo,
} from "../../src/next/index.ts";
import { fixturesDir, packageDir } from "../helpers.ts";

const goEnv = {
  GOPROXY: "off",
  GOFLAGS: "-mod=readonly",
  GOSUMDB: "off",
  GOTOOLCHAIN: "local",
};
const scratchDir = path.join(packageDir, "test", ".tmp-next");
const appDir = path.join(scratchDir, "app");
const noPgxDir = path.join(scratchDir, "no-pgx");
const usersGo = path.join(appDir, "dbgen", "users.go");
const context = { defaultConfig: {} };

beforeAll(async () => {
  await rm(scratchDir, { recursive: true, force: true });
  await mkdir(scratchDir, { recursive: true });
  for (const dir of [appDir, noPgxDir]) {
    await cp(path.join(fixturesDir, "apps", "fresh"), dir, { recursive: true });
  }
  await init({ projectDir: appDir, env: goEnv });
  await writeFile(path.join(noPgxDir, "go.mod"), "module example.com/nopgx\n\ngo 1.25.0\n");
}, 120_000);

afterEach(async () => {
  await resetDrizzleGo();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await rm(scratchDir, { recursive: true, force: true });
});

describe("enableGoRoutes", () => {
  const cases: Array<{ name: string; input: object; expected: object }> = [
    { name: "empty config", input: {}, expected: { experimental: { goRoutes: true } } },
    {
      name: "keeps other experimental flags",
      input: { experimental: { typedEnv: true } },
      expected: { experimental: { typedEnv: true, goRoutes: true } },
    },
    {
      name: "respects an explicit false",
      input: { experimental: { goRoutes: false } },
      expected: { experimental: { goRoutes: false } },
    },
    {
      name: "keeps other keys",
      input: { output: "standalone" },
      expected: { output: "standalone", experimental: { goRoutes: true } },
    },
  ];
  it.each(cases)("$name", ({ input, expected }) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(enableGoRoutes(input)).toEqual(expected);
  });
});

describe("withDrizzleGo", { timeout: 120_000 }, () => {
  it("does nothing but enable goRoutes for next start", async () => {
    const config = await withDrizzleGo({ output: "standalone" }, { projectDir: noPgxDir })(
      "phase-production-server",
      context,
    );
    expect(config).toEqual({ output: "standalone", experimental: { goRoutes: true } });
  });

  it("resolves a config function with the phase", async () => {
    const seen: string[] = [];
    const wrapped = withDrizzleGo(
      (phase) => {
        seen.push(phase);
        return { basePath: "/x" };
      },
      { projectDir: noPgxDir },
    );
    expect(await wrapped("phase-info", context)).toEqual({
      basePath: "/x",
      experimental: { goRoutes: true },
    });
    expect(seen).toEqual(["phase-info"]);
  });

  it("generates once per process for next build", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const wrapped = withDrizzleGo({}, { projectDir: appDir });
    await wrapped(PHASE_PRODUCTION_BUILD, context);
    const first = (await stat(usersGo)).mtimeMs;
    await rm(usersGo);
    await wrapped(PHASE_PRODUCTION_BUILD, context);
    // The second load reuses the first generation instead of regenerating.
    await expect(stat(usersGo)).rejects.toThrow();
    await resetDrizzleGo();
    await wrapped(PHASE_PRODUCTION_BUILD, context);
    expect((await stat(usersGo)).mtimeMs).toBeGreaterThanOrEqual(first);
  });

  it("fails next build with a fix-it message when pgx is not available", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await expect(
      withDrizzleGo({}, { projectDir: noPgxDir })(PHASE_PRODUCTION_BUILD, context),
    ).rejects.toThrow(/github\.com\/jackc\/pgx\/v5 is missing .*run "drizzle-go init"/);
  });

  it("only warns about pgx during next dev", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withDrizzleGo({}, { projectDir: noPgxDir, watch: false })(
      PHASE_DEVELOPMENT_SERVER,
      context,
    );
    expect(warn.mock.calls.flat().join("\n")).toMatch(/pgx\/v5 is missing/);
  });

  it("fails next build on schema errors but keeps next dev running", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const options = { projectDir: appDir, drizzleConfig: "missing.config.ts" };
    await expect(withDrizzleGo({}, options)(PHASE_PRODUCTION_BUILD, context)).rejects.toThrow(
      /drizzle config not found/,
    );
    await resetDrizzleGo();
    await withDrizzleGo({}, { ...options, watch: false })(PHASE_DEVELOPMENT_SERVER, context);
    expect(error.mock.calls.flat().join("\n")).toMatch(/drizzle config not found/);
  });

  it("watches the schema during next dev", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const schemaFile = path.join(appDir, "src", "db", "schema.ts");
    const original = await readFile(schemaFile, "utf8");
    try {
      await withDrizzleGo({}, { projectDir: appDir })(PHASE_DEVELOPMENT_SERVER, context);
      await writeFile(
        schemaFile,
        original.replace("email: text()", "nickname: text(),\n  email: text()"),
      );
      await waitFor(async () => /Nickname\s+\*string/.test(await readFile(usersGo, "utf8")));
    } finally {
      await writeFile(schemaFile, original);
    }
  });
});

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for regeneration");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
