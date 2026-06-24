import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export function exists(path: string): boolean {
  return existsSync(path);
}

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function readText(path: string): Promise<string> {
  return readFile(path, "utf8");
}

export async function writeText(path: string, text: string): Promise<void> {
  await ensureDir(dirname(path));
  await writeFile(path, text, "utf8");
}

export async function moveFile(from: string, to: string): Promise<void> {
  await ensureDir(dirname(to));
  await rename(from, to);
}

export async function listFiles(dir: string): Promise<string[]> {
  if (!exists(dir)) return [];
  const entries = await readdir(dir);
  const result: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry);
    const info = await stat(path);
    if (info.isFile()) result.push(path);
  }
  return result;
}
