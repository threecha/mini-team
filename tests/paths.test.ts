import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { defaultLedgerRoot, ledgerRoot } from "../src/paths.ts";

test("explicit home overrides cwd discovery", async () => {
  const root = await mkdtemp(join(tmpdir(), "miniteam-paths-"));
  try {
    await writeFile(join(root, ".miniteam.yml"), "version: 1\n", "utf8");
    assert.equal(ledgerRoot(root, "/tmp/custom-ledger"), "/tmp/custom-ledger");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("nearest ledger marker wins before default home", async () => {
  const root = await mkdtemp(join(tmpdir(), "miniteam-paths-"));
  try {
    await writeFile(join(root, ".miniteam.yml"), "version: 1\n", "utf8");
    assert.equal(ledgerRoot(join(root, "nested")), root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("default home is used when no ledger marker exists", async () => {
  const root = await mkdtemp(join(tmpdir(), "miniteam-paths-"));
  try {
    assert.equal(ledgerRoot(root), defaultLedgerRoot());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
