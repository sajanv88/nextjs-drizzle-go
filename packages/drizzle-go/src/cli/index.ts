import path from "node:path";
import { parseArgs } from "node:util";
import { formatWarning, type GenerateResult, generate } from "../generate.ts";
import { isPgxAvailable, PGX_MODULE } from "../go/module.ts";
import { init } from "../init.ts";
import { watchSchema } from "../watch.ts";

export interface CliIO {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  /** Resolves when watch mode should stop. Default: SIGINT or SIGTERM. */
  untilStopped?: () => Promise<void>;
}

const USAGE = `Usage: drizzle-go <command> [options]

Commands:
  init        Create go.mod if missing and add ${PGX_MODULE}
  generate    Generate the Go package from the Drizzle schema

Options:
  --cwd <dir>        Next.js app directory (default: current directory)
  --config <file>    drizzle config file (default: drizzle.config.ts in --cwd)
  --out <dir>        Output directory inside the Go module (default: dbgen)
  --module <path>    Module path for a new go.mod (init only)
  --watch, -w        Regenerate when the schema changes (generate only)
  --help, -h         Show this help
`;

/** Runs the CLI and returns the exit code. */
export async function runCli(argv: string[], io: CliIO = defaultIO()): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.stderr(`drizzle-go: ${error instanceof Error ? error.message : String(error)}`);
    io.stderr(USAGE);
    return 1;
  }
  const { values, positionals } = parsed;
  const command = positionals[0];

  if (values.help === true || command === undefined) {
    (command === undefined && values.help !== true ? io.stderr : io.stdout)(USAGE);
    return command === undefined && values.help !== true ? 1 : 0;
  }
  if (positionals.length > 1) {
    io.stderr(`drizzle-go: unexpected argument "${positionals[1]}"`);
    return 1;
  }

  const projectDir = path.resolve(io.cwd, values.cwd ?? ".");
  try {
    switch (command) {
      case "init":
        return await runInit(projectDir, values.module, io);
      case "generate":
        if (values.watch === true) return await runWatch(projectDir, values, io);
        return await runGenerate(projectDir, values, io);
      default:
        io.stderr(`drizzle-go: unknown command "${command}"`);
        io.stderr(USAGE);
        return 1;
    }
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      cwd: { type: "string" },
      config: { type: "string" },
      out: { type: "string" },
      module: { type: "string" },
      watch: { type: "boolean", short: "w" },
      help: { type: "boolean", short: "h" },
    },
  });
}

type Values = ReturnType<typeof parse>["values"];

async function runInit(
  projectDir: string,
  modulePath: string | undefined,
  io: CliIO,
): Promise<number> {
  const { goModule, created } = await init({
    projectDir,
    env: io.env,
    ...(modulePath !== undefined && { modulePath }),
  });
  io.stdout(
    created
      ? `drizzle-go: created ${goModule.goModPath} (module ${goModule.modulePath})`
      : `drizzle-go: using ${goModule.goModPath} (module ${goModule.modulePath})`,
  );
  io.stdout(`drizzle-go: added ${PGX_MODULE} to the module`);
  io.stdout('drizzle-go: next, run "drizzle-go generate" or wrap next.config with withDrizzleGo');
  return 0;
}

function generateOptions(projectDir: string, values: Values) {
  return {
    projectDir,
    ...(values.config !== undefined && { drizzleConfig: values.config }),
    ...(values.out !== undefined && { outDir: values.out }),
  };
}

async function runGenerate(projectDir: string, values: Values, io: CliIO): Promise<number> {
  const result = await generate(generateOptions(projectDir, values));
  report(result, io);
  if (!(await isPgxAvailable(result.goModule.root, io.env))) {
    io.stderr(
      `drizzle-go: warning: ${PGX_MODULE} is not in this module's go.mod or the module cache. ` +
        'Next.js builds do not download modules: run "drizzle-go init" or "go mod download".',
    );
  }
  return 0;
}

async function runWatch(projectDir: string, values: Values, io: CliIO): Promise<number> {
  const watcher = watchSchema({
    ...generateOptions(projectDir, values),
    onGenerate: (result) => report(result, io),
    onError: (error) => io.stderr(error instanceof Error ? error.message : String(error)),
  });
  await watcher.ready;
  io.stdout("drizzle-go: watching for schema changes");
  await (io.untilStopped ?? untilSignal)();
  await watcher.close();
  return 0;
}

function report(result: GenerateResult, io: CliIO): void {
  for (const warning of result.warnings) io.stderr(formatWarning(warning));
  const where = path.relative(process.cwd(), result.outDir) || result.outDir;
  const changes = [`${result.written.length} written`, `${result.unchanged.length} unchanged`];
  if (result.deleted.length > 0) changes.push(`${result.deleted.length} deleted`);
  io.stdout(
    `drizzle-go: generated package ${result.packageName} in ${where} (${changes.join(", ")})`,
  );
}

function untilSignal(): Promise<void> {
  return new Promise((resolve) => {
    const stop = (): void => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      resolve();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
}

function defaultIO(): CliIO {
  return {
    cwd: process.cwd(),
    env: process.env,
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
  };
}
