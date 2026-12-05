/**
 * Deterministic Go naming: word splitting, PascalCase with Go initialisms,
 * singular row struct names and table file names.
 */

/** golint's commonInitialisms, plus DB and UTC. */
const INITIALISMS: ReadonlySet<string> = new Set([
  "ACL",
  "API",
  "ASCII",
  "CPU",
  "CSS",
  "DB",
  "DNS",
  "EOF",
  "GUID",
  "HTML",
  "HTTP",
  "HTTPS",
  "ID",
  "IP",
  "JSON",
  "LHS",
  "QPS",
  "RAM",
  "RHS",
  "RPC",
  "SLA",
  "SMTP",
  "SQL",
  "SSH",
  "TCP",
  "TLS",
  "TTL",
  "UDP",
  "UI",
  "UID",
  "UTC",
  "UTF8",
  "UUID",
  "URI",
  "URL",
  "VM",
  "XML",
  "XMPP",
  "XSRF",
  "XSS",
]);

const UPPER = /^\p{Lu}$/u;
const DIGIT = /^\p{Nd}$/u;
const WORD_CHAR = /[\p{L}\p{Nd}]/u;
const ALL_DIGITS = /^\p{Nd}+$/u;

type CharClass = "upper" | "lower" | "digit";

function classify(ch: string): CharClass {
  if (DIGIT.test(ch)) return "digit";
  if (UPPER.test(ch)) return "upper";
  // Lowercase, titlecase and uncased letters all continue a word.
  return "lower";
}

/** Splits one run of letters and digits at camelCase and letter/digit boundaries. */
function splitChunk(chunk: readonly string[]): string[] {
  const words: string[] = [];
  let current: string[] = [];
  const flush = (): void => {
    if (current.length > 0) words.push(current.join(""));
    current = [];
  };
  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk[i] as string;
    const cls = classify(ch);
    const prev = current.length > 0 ? classify(current[current.length - 1] as string) : undefined;
    if (prev !== undefined) {
      if ((prev === "digit") !== (cls === "digit")) {
        flush();
      } else if (prev === "lower" && cls === "upper") {
        flush();
      } else if (prev === "upper" && cls === "lower" && current.length > 1) {
        // An upper-case run followed by lower case: "APIKey" -> "API", "Key".
        // A run followed by a lone "s" is a plural initialism: "IDs", "URLs".
        const next = chunk[i + 1];
        const pluralInitialism =
          ch === "s" && current.length >= 2 && (next === undefined || classify(next) !== "lower");
        if (!pluralInitialism) {
          const last = current.pop() as string;
          flush();
          current.push(last);
        }
      }
    }
    current.push(ch);
  }
  flush();
  return words;
}

/**
 * Splits an identifier-like string into words. Characters other than letters
 * and digits separate words; camelCase humps and letter/digit changes do too.
 */
export function splitWords(input: string): string[] {
  const words: string[] = [];
  let chunk: string[] = [];
  for (const ch of input) {
    if (WORD_CHAR.test(ch)) {
      chunk.push(ch);
    } else if (chunk.length > 0) {
      words.push(...splitChunk(chunk));
      chunk = [];
    }
  }
  if (chunk.length > 0) words.push(...splitChunk(chunk));
  return words;
}

function capitalize(word: string): string {
  const [first = "", ...rest] = [...word];
  return first.toUpperCase() + rest.join("").toLowerCase();
}

/** PascalCase form of one word, honouring initialisms and their plurals ("ids" -> "IDs"). */
function pascalWord(word: string): string {
  if (ALL_DIGITS.test(word)) return word;
  const upper = word.toUpperCase();
  if (INITIALISMS.has(upper)) return upper;
  if (word.length > 2 && (word.endsWith("s") || word.endsWith("S"))) {
    const stem = upper.slice(0, -1);
    if (INITIALISMS.has(stem)) return `${stem}s`;
  }
  return capitalize(word);
}

/** Joins words in PascalCase, merging "utf" + "8" into the UTF8 initialism. */
function pascalWords(words: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i] as string;
    const next = words[i + 1];
    if (
      next !== undefined &&
      ALL_DIGITS.test(next) &&
      INITIALISMS.has((word + next).toUpperCase())
    ) {
      out.push((word + next).toUpperCase());
      i++;
      continue;
    }
    out.push(pascalWord(word));
  }
  return out;
}

/**
 * Exported Go identifier for a TS key, export name or DB name: `userId` ->
 * `UserID`, `created_at` -> `CreatedAt`. A result that would not start with
 * an upper-case letter (a digit, an uncased letter, or nothing) gets an `X`
 * prefix so it stays exported.
 */
export function pascalCase(input: string): string {
  const name = pascalWords(splitWords(input)).join("");
  return /^\p{Lu}/u.test(name) ? name : `X${name}`;
}

/**
 * PascalCase words of input without any prefix, for appending to another
 * identifier (enum constants). Empty when input has no letters or digits.
 */
export function pascalSuffix(input: string): string {
  return pascalWords(splitWords(input)).join("");
}

/**
 * Unexported Go identifier: the first word lower-cased entirely (`APIKeys` ->
 * `apiKeys`). A result that would start with a digit gets an `x` prefix.
 */
export function lowerCamelCase(input: string): string {
  const words = pascalWords(splitWords(input));
  if (words.length === 0) return "x";
  const [first = "", ...rest] = words;
  const name = first.toLowerCase() + rest.join("");
  return /^\p{L}/u.test(name) ? name : `x${name}`;
}

/** snake_case file stem; digits stay attached to the preceding word (`oauth2Tokens` -> `oauth2_tokens`). */
export function snakeCase(input: string): string {
  const parts: string[] = [];
  for (const word of splitWords(input)) {
    const lower = word.toLowerCase();
    if (ALL_DIGITS.test(word) && parts.length > 0) {
      parts[parts.length - 1] += lower;
    } else {
      parts.push(lower);
    }
  }
  return parts.length > 0 ? parts.join("_") : "x";
}

/** Irregular plurals and words whose singular is the same as the plural, by lower-case last word. */
const IRREGULAR: ReadonlyMap<string, string> = new Map([
  ["people", "person"],
  ["children", "child"],
  ["men", "man"],
  ["women", "woman"],
  ["mice", "mouse"],
  ["geese", "goose"],
  ["feet", "foot"],
  ["teeth", "tooth"],
  ["indices", "index"],
  ["vertices", "vertex"],
  ["matrices", "matrix"],
  ["analyses", "analysis"],
  ["crises", "crisis"],
  ["criteria", "criterion"],
  ["quizzes", "quiz"],
  // -ie words the "ies" -> "y" rule would break.
  ["movies", "movie"],
  ["cookies", "cookie"],
  ["pies", "pie"],
  ["ties", "tie"],
  ["zombies", "zombie"],
  ["calories", "calorie"],
  ["rookies", "rookie"],
  ["selfies", "selfie"],
  // Singular already, or invariant.
  ["news", "news"],
  ["series", "series"],
  ["species", "species"],
  ["status", "status"],
  ["address", "address"],
  ["alias", "alias"],
  ["bias", "bias"],
  ["gas", "gas"],
  ["canvas", "canvas"],
  ["atlas", "atlas"],
  ["bus", "bus"],
  ["campus", "campus"],
  ["analysis", "analysis"],
  ["axis", "axis"],
  ["basis", "basis"],
  ["crisis", "crisis"],
]);

/** Ordered suffix rules applied to the lower-case last word; the first match wins. */
const SUFFIX_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(.)ies$/u, "$1y"], // categories -> category
  [/sses$/u, "ss"], // addresses -> address
  [/([tpnlgsx])uses$/u, "$1us"], // statuses -> status, bonuses -> bonus
  [/ouses$/u, "ouse"], // houses -> house
  [/iases$/u, "ias"], // aliases -> alias
  [/xes$/u, "x"], // boxes -> box
  [/zzes$/u, "zz"], // buzzes -> buzz
  [/([^aeiou])ches$/u, "$1ch"], // batches -> batch (caches -> cache below)
  [/shes$/u, "sh"], // hashes -> hash
  [/(ss|us|is)$/u, "$1"], // already singular
  [/s$/u, ""], // users -> user
];

function singularWord(word: string): string {
  const lower = word.toLowerCase();
  const irregular = IRREGULAR.get(lower);
  let singular = lower;
  if (irregular !== undefined) {
    singular = irregular;
  } else {
    for (const [pattern, replacement] of SUFFIX_RULES) {
      if (pattern.test(lower)) {
        singular = lower.replace(pattern, replacement);
        break;
      }
    }
  }
  if (singular === lower) return word;
  // Plural initialisms: "IDs" -> "ID".
  if (INITIALISMS.has(singular.toUpperCase())) return singular.toUpperCase();
  return capitalize(singular);
}

/**
 * Singular form of a PascalCase table variable, changing only its last word:
 * `UserSessions` -> `UserSession`, `Categories` -> `Category`, `APIKeys` ->
 * `APIKey`. Returns the input unchanged when no rule applies (`Data`, `News`).
 */
export function singularize(tableVar: string): string {
  const words = splitWords(tableVar);
  const last = words[words.length - 1];
  if (last === undefined || ALL_DIGITS.test(last)) return tableVar;
  const singular = singularWord(last);
  if (singular === last) return tableVar;
  return tableVar.slice(0, tableVar.length - last.length) + singular;
}

/** GOOS values from go/build (internal/syslist). */
const KNOWN_OS: ReadonlySet<string> = new Set([
  "aix",
  "android",
  "darwin",
  "dragonfly",
  "freebsd",
  "hurd",
  "illumos",
  "ios",
  "js",
  "linux",
  "nacl",
  "netbsd",
  "openbsd",
  "plan9",
  "solaris",
  "wasip1",
  "windows",
  "zos",
]);

/** GOARCH values from go/build (internal/syslist). */
const KNOWN_ARCH: ReadonlySet<string> = new Set([
  "386",
  "amd64",
  "amd64p32",
  "arm",
  "armbe",
  "arm64",
  "arm64be",
  "loong64",
  "mips",
  "mipsle",
  "mips64",
  "mips64le",
  "mips64p32",
  "mips64p32le",
  "ppc",
  "ppc64",
  "ppc64le",
  "riscv",
  "riscv64",
  "s390",
  "s390x",
  "sparc",
  "sparc64",
  "wasm",
]);

/** File stems the emitter writes itself. */
const RESERVED_STEMS: ReadonlySet<string> = new Set(["doc", "enums"]);

/**
 * File name for a table: snake_case of its export name plus `.go`. `_table`
 * is appended when the stem would make Go treat the file specially (a
 * `_test` suffix or a GOOS/GOARCH build-constraint suffix) or would collide
 * with a file the emitter writes (`doc`, `enums`, `runtime_*`).
 */
export function tableFileName(exportName: string): string {
  const stem = snakeCase(exportName);
  const parts = stem.split("_");
  const last = parts[parts.length - 1] as string;
  const special =
    (parts.length > 1 && (last === "test" || KNOWN_OS.has(last) || KNOWN_ARCH.has(last))) ||
    RESERVED_STEMS.has(stem) ||
    stem.startsWith("runtime_");
  return `${special ? `${stem}_table` : stem}.go`;
}
