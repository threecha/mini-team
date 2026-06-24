export interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean | string[]>;
}

export function parseArgs(args: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }

    const withoutPrefix = arg.slice(2);
    const [rawKey, inlineValue] = withoutPrefix.split(/=(.*)/s, 2);
    const key = rawKey.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    const next = args[index + 1];
    const value = inlineValue !== undefined
      ? inlineValue
      : next && !next.startsWith("--")
        ? (index += 1, next)
        : true;

    if (flags[key] === undefined) {
      flags[key] = value;
    } else if (Array.isArray(flags[key])) {
      (flags[key] as string[]).push(String(value));
    } else {
      flags[key] = [String(flags[key]), String(value)];
    }
  }

  return { positional, flags };
}

export function stringFlag(flags: ParsedArgs["flags"], key: string): string | undefined {
  const value = flags[key];
  if (Array.isArray(value)) return value.at(-1);
  if (value === true || value === false || value === undefined) return undefined;
  return String(value);
}

export function boolFlag(flags: ParsedArgs["flags"], key: string): boolean {
  return flags[key] === true || flags[key] === "true";
}

export function listFlag(flags: ParsedArgs["flags"], key: string): string[] {
  const value = flags[key];
  if (!value) return [];
  const raw = Array.isArray(value) ? value.join(",") : String(value);
  return raw.split(",").map((item) => item.trim()).filter(Boolean);
}
