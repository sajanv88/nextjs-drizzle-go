import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { GENERATED_HEADER, type GeneratedFile } from "./emit.js";

export interface WriteResult {
  /** Files whose contents changed, relative to the output directory. */
  written: string[];
  /** Files that already had the generated contents. */
  unchanged: string[];
  /** Stale generated `*.go` files that were removed. */
  deleted: string[];
}

/** Error codes Windows reports while another process replaces or holds the file. */
const TRANSIENT = new Set(["EPERM", "EACCES", "EBUSY"]);

function code(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}

/** Runs fn, retrying for a while on transient Windows sharing errors. */
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const c = code(error);
      if (c === undefined || !TRANSIENT.has(c) || attempt >= 20) throw error;
      await sleep(Math.min(10 * 2 ** attempt, 200));
    }
  }
}

async function readIfExists(path: string): Promise<Buffer | undefined> {
  try {
    return await retry(() => readFile(path));
  } catch (error) {
    if (code(error) === "ENOENT") return undefined;
    throw error;
  }
}

async function unlinkIfExists(path: string): Promise<boolean> {
  try {
    await retry(() => unlink(path));
    return true;
  } catch (error) {
    if (code(error) === "ENOENT") return false;
    throw error;
  }
}

function checkPath(path: string): void {
  const parts = path.split("/");
  if (
    path === "" ||
    isAbsolute(path) ||
    path.includes("\\") ||
    parts.some((p) => p === "" || p === "." || p === "..")
  ) {
    throw new Error(
      `drizzle-go: generated file path must be relative with forward slashes: ${path}`,
    );
  }
}

/** Writes one file atomically: a uniquely named temp file in the same directory, renamed over the target. */
async function writeAtomic(target: string, data: Buffer): Promise<void> {
  const temp = join(
    dirname(target),
    `.drizzle-go-${process.pid}-${randomBytes(6).toString("hex")}.tmp`,
  );
  await writeFile(temp, data);
  try {
    await retry(() => rename(temp, target));
  } catch (error) {
    await unlinkIfExists(temp);
    // A concurrent writer may hold the target; its contents are what we wanted.
    const current = await readIfExists(target);
    if (current === undefined || !current.equals(data)) throw error;
  }
}

/** Whether the file's first line is exactly the generated-code header. */
async function isGenerated(path: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await retry(() => open(path, "r"));
    const expected = Buffer.from(`${GENERATED_HEADER}\n`);
    const buf = Buffer.alloc(expected.length + 1);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const head = buf.subarray(0, bytesRead);
    return (
      head.subarray(0, expected.length).equals(expected) ||
      head.equals(Buffer.from(`${GENERATED_HEADER}\r\n`)) ||
      head.equals(Buffer.from(GENERATED_HEADER))
    );
  } catch (error) {
    if (code(error) === "ENOENT") return false;
    throw error;
  } finally {
    await handle?.close();
  }
}

/**
 * Writes generated files into outDir (created if missing) and removes stale
 * ones.
 *
 * - A file whose bytes already match is left alone (`unchanged`); any other
 *   is written to a temp file in its directory and renamed over the target
 *   (`written`).
 * - `*.go` files directly in outDir that are not in `files` are deleted only
 *   when their first line is exactly the drizzle-go generated-code header
 *   (`deleted`). Nothing else is ever deleted.
 *
 * Concurrent calls with the same files are safe. Returned paths are relative
 * to outDir, as given in `files`, and sorted.
 */
export async function writeGenerated(outDir: string, files: GeneratedFile[]): Promise<WriteResult> {
  const result: WriteResult = { written: [], unchanged: [], deleted: [] };
  const wanted = new Set<string>();
  for (const file of files) {
    checkPath(file.path);
    if (wanted.has(file.path)) throw new Error(`drizzle-go: duplicate generated file ${file.path}`);
    wanted.add(file.path);
  }
  await mkdir(outDir, { recursive: true });

  await Promise.all(
    files.map(async (file) => {
      const target = join(outDir, ...file.path.split("/"));
      const data = Buffer.from(file.contents, "utf8");
      const current = await readIfExists(target);
      if (current?.equals(data)) {
        result.unchanged.push(file.path);
        return;
      }
      await mkdir(dirname(target), { recursive: true });
      await writeAtomic(target, data);
      result.written.push(file.path);
    }),
  );

  // Compared case-insensitively: on Windows and macOS "Users.go" is "users.go".
  const keep = new Set([...wanted].map((p) => p.toLowerCase()));
  const entries = await readdir(outDir, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      if (!entry.isFile() || !entry.name.endsWith(".go") || keep.has(entry.name.toLowerCase())) {
        return;
      }
      const path = join(outDir, entry.name);
      if ((await isGenerated(path)) && (await unlinkIfExists(path))) {
        result.deleted.push(entry.name);
      }
    }),
  );

  result.written.sort();
  result.unchanged.sort();
  result.deleted.sort();
  return result;
}
