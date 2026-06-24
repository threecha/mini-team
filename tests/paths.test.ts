import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assertLedgerRootIsNotToolRepository, defaultLedgerRoot, ledgerRoot } from "../src/paths.ts";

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
    await mkdir(join(root, "nested"), { recursive: true });
    await writeFile(join(root, ".miniteam.yml"), "version: 1\n", "utf8");
    assert.equal(ledgerRoot(join(root, "nested")), root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("MINITEAM_HOME overrides cwd discovery unless --home is provided", async () => {
  const root = await mkdtemp(join(tmpdir(), "miniteam-paths-"));
  const envHome = await mkdtemp(join(tmpdir(), "miniteam-env-home-"));
  const previous = process.env.MINITEAM_HOME;
  try {
    await writeFile(join(root, ".miniteam.yml"), "version: 1\n", "utf8");
    process.env.MINITEAM_HOME = envHome;
    assert.equal(ledgerRoot(root), envHome);
    assert.equal(ledgerRoot(root, "/tmp/explicit-ledger"), "/tmp/explicit-ledger");
  } finally {
    if (previous === undefined) {
      delete process.env.MINITEAM_HOME;
    } else {
      process.env.MINITEAM_HOME = previous;
    }
    await rm(root, { recursive: true, force: true });
    await rm(envHome, { recursive: true, force: true });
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

test("tool repository is rejected as a ledger root", async () => {
  const root = await mkdtemp(join(tmpdir(), "miniteam-tool-root-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "package.json"), "{\"name\":\"miniteam\"}\n", "utf8");
    await writeFile(join(root, "src", "cli.ts"), "", "utf8");
    assert.throws(() => assertLedgerRootIsNotToolRepository(root), /tool repository/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
