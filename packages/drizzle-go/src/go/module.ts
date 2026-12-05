import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** The only module the generated package depends on. */
export const PGX_MODULE = "github.com/jackc/pgx/v5";
/** pgx release drizzle-go generates and tests against. */
export const PGX_VERSION = "v5.13.0";
/** Lowest `go` directive that pgx v5.13 accepts. */
export const MIN_GO_VERSION = "1.25.0";

export interface GoModule {
  /** Directory that holds go.mod. */
  root: string;
  /** Absolute path of go.mod. */
  goModPath: string;
  /** Module path from the `module` directive, e.g. `example.com/web`. */
  modulePath: string;
}

/** Walks up from `startDir` to the nearest go.mod, the same lookup Next.js uses for route.go. */
export function findGoModule(startDir: string): GoModule | undefined {
  let dir = path.resolve(startDir);
  for (;;) {
    const goModPath = path.join(dir, "go.mod");
    if (existsSync(goModPath)) {
      return { root: dir, goModPath, modulePath: readModulePath(goModPath) };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Reads the `module` directive of a go.mod file. */
export function readModulePath(goModPath: string): string {
  const source = readFileSync(goModPath, "utf8");
  const match = /^\s*module\s+("([^"]+)"|(\S+))/m.exec(source);
  const modulePath = match?.[2] ?? match?.[3];
  if (modulePath === undefined) {
    throw new Error(`drizzle-go: ${goModPath} has no module directive`);
  }
  return modulePath;
}

/** The Go executable Next.js uses: `TURBOPACK_GO` when set, else `go` from PATH. */
export function goExecutable(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env["TURBOPACK_GO"];
  return configured !== undefined && configured !== "" ? configured : "go";
}

export interface GoRunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

/** Runs the go command and returns stdout. Errors include go's stderr. */
export function runGo(args: string[], options: GoRunOptions): Promise<string> {
  const env = { ...process.env, ...options.env };
  const go = goExecutable(env);
  return new Promise((resolve, reject) => {
    execFile(go, args, { cwd: options.cwd, env, windowsHide: true }, (error, stdout, stderr) => {
      if (error === null) {
        resolve(stdout);
        return;
      }
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      const detail = missing
        ? `"${go}" was not found. Install Go ${MIN_GO_VERSION} or newer, or set TURBOPACK_GO.`
        : stderr.trim() || error.message;
      reject(new Error(`drizzle-go: go ${args.join(" ")} failed: ${detail}`, { cause: error }));
    });
  });
}

/**
 * Whether the generated package's pgx imports resolve offline, as they must for a Next.js build. Next.js builds Go
 * routes with GOPROXY=off, so a missing module fails every route at build time.
 */
export async function isPgxAvailable(
  moduleRoot: string,
  env: NodeJS.ProcessEnv = {},
): Promise<boolean> {
  try {
    // Resolve the package the generated code imports the way a Next.js build does: offline and
    // with go.mod read-only. This fails when pgx, one of its dependencies or a go.sum line is
    // missing, not only when the pgx module itself is.
    await runGo(["list", `${PGX_MODULE}/pgxpool`], {
      cwd: moduleRoot,
      env: { ...env, GOPROXY: "off", GOFLAGS: "-mod=readonly" },
    });
    return true;
  } catch {
    return false;
  }
}
