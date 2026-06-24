import type { ParsedMarkdown } from "../models.ts";

function parseScalar(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return undefined;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
}

export function parseYaml(text: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = text.split(/\r?\n/);
  let currentKey: string | undefined;
  let currentKind: "array" | "object" | undefined;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const arrayMatch = line.match(/^\s*-\s+(.*)$/);
    if (arrayMatch && currentKey) {
      if (currentKind !== "array") {
        result[currentKey] = [];
        currentKind = "array";
      }
      const current = result[currentKey];
      if (Array.isArray(current)) current.push(parseScalar(arrayMatch[1]));
      continue;
    }

    const nestedMatch = line.match(/^\s{2,}([A-Za-z0-9_-]+):\s*(.*)$/);
    if (nestedMatch && currentKey) {
      if (currentKind !== "object") {
        result[currentKey] = {};
        currentKind = "object";
      }
      const current = result[currentKey];
      if (current && typeof current === "object" && !Array.isArray(current)) {
        (current as Record<string, unknown>)[nestedMatch[1]] = parseScalar(nestedMatch[2]);
      }
      continue;
    }

    const keyMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!keyMatch) continue;
    const [, key, rawValue] = keyMatch;
    if (rawValue === "") {
      result[key] = [];
      currentKey = key;
      currentKind = "array";
    } else {
      result[key] = parseScalar(rawValue);
      currentKey = undefined;
      currentKind = undefined;
    }
  }

  return result;
}

function formatScalar(value: unknown): string {
  if (value === undefined || value === null) return "null";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  const text = String(value);
  if (/[:#\n\r]|^\s|\s$/.test(text)) return JSON.stringify(text);
  return text;
}

export function stringifyYaml(value: Record<string, unknown>): string {
  return Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .map(([key, item]) => {
      if (Array.isArray(item)) {
        if (item.length === 0) return `${key}:`;
        return [`${key}:`, ...item.map((entry) => `  - ${formatScalar(entry)}`)].join("\n");
      }
      return `${key}: ${formatScalar(item)}`;
    })
    .join("\n");
}

export function parseMarkdown<T extends Record<string, unknown>>(text: string): ParsedMarkdown<T> {
  if (!text.startsWith("---\n")) {
    return { frontmatter: {} as T, body: text };
  }
  const end = text.indexOf("\n---\n", 4);
  if (end === -1) {
    return { frontmatter: {} as T, body: text };
  }
  const frontmatter = parseYaml(text.slice(4, end)) as T;
  const body = text.slice(end + 5);
  return { frontmatter, body };
}

export function stringifyMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringifyYaml(frontmatter)}\n---\n${body.startsWith("\n") ? body : `\n${body}`}`;
}
