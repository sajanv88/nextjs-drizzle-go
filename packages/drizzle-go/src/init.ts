import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  findGoModule,
  type GoModule,
  MIN_GO_VERSION,
  PGX_MODULE,
  PGX_VERSION,
  runGo,
} from "./go/module.ts";

export interface InitOptions {
  /** The Next.js app directory. Default: `process.cwd()`. */
  projectDir?: string;
  /** Module path for a new go.mod. Default: derived from package.json `name`. */
  modulePath?: string;
  /** Extra environment for the go command (GOPROXY, GOFLAGS, ...). */
  env?: NodeJS.ProcessEnv;
}

export interface InitResult {
  goModule: GoModule;
  /** Whether init wrote a new go.mod. */
  created: boolean;
}

const MODULE_PATH = /^[A-Za-z0-9][A-Za-z0-9._~/-]*$/;

/**
 * Prepares a Next.js app for drizzle-go: creates go.mod when neither the app nor a parent
 * directory has one, then adds pgx with `go get`, which also fills go.sum and the module cache.
 * Next.js builds never download Go modules, so this has to happen before `next build`.
 */
export async function init(options: InitOptions = {}): Promise<InitResult> {
  const projectDir = path.resolve(options.projectDir ?? process.cwd());
  let goModule = findGoModule(projectDir);
  let created = false;

  if (goModule === undefined) {
    const modulePath = options.modulePath ?? defaultModulePath(projectDir);
    if (!MODULE_PATH.test(modulePath) || modulePath.endsWith("/") || modulePath.includes("//")) {
      throw new Error(
        `drizzle-go: "${modulePath}" is not a valid Go module path. Pass one with --module.`,
      );
    }
    const goModPath = path.join(projectDir, "go.mod");
    await writeFile(goModPath, `module ${modulePath}\n\ngo ${MIN_GO_VERSION}\n`);
    goModule = { root: projectDir, goModPath, modulePath };
    created = true;
  }

  // Getting the pgxpool package, not only the module, records the modules it imports
  // (puddle, x/sync) in go.mod and go.sum. Next.js builds cannot add them later.
  await runGo(["get", `${PGX_MODULE}@${PGX_VERSION}`, `${PGX_MODULE}/pgxpool@${PGX_VERSION}`], {
    cwd: goModule.root,
    ...(options.env !== undefined && { env: options.env }),
  });
  return { goModule, created };
}

/** `@acme/web` → `acme/web`, `example-next` → `example-next`; falls back to the folder name. */
export function defaultModulePath(projectDir: string): string {
  const packageJson = path.join(projectDir, "package.json");
  let name: unknown;
  if (existsSync(packageJson)) {
    try {
      name = (JSON.parse(readFileSync(packageJson, "utf8")) as { name?: unknown }).name;
    } catch {
      name = undefined;
    }
  }
  const raw = typeof name === "string" && name !== "" ? name : path.basename(projectDir);
  const cleaned = raw
    .replace(/^@/, "")
    .toLowerCase()
    .replace(/[^a-z0-9._~/-]+/g, "-")
    .replace(/^[^a-z0-9]+|[-./]+$/g, "");
  return cleaned === "" ? "app" : cleaned;
}
