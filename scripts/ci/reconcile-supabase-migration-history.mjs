#!/usr/bin/env node
/**
 * Reconcile Supabase CLI migration timestamps previously recorded by the
 * Supabase migration API. This changes migration metadata only; it never runs
 * migration SQL. Every remote name must map to a committed local migration.
 */
import { readdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import pg from "pg";

const { Pool } = pg;
const BOOTSTRAP_ALIAS = "prisma_runtime_schema_bootstrap_20261122";
const BOOTSTRAP_LOCAL = "20261122000000_prisma_runtime_schema_bootstrap";

export function buildMigrationHistoryPlan(localFiles, remoteRows) {
  const localByName = new Map();
  const localByVersion = new Map();
  for (const file of localFiles) {
    const base = file.replace(/\.sql$/i, "");
    const match = /^(\d{14})_(.+)$/.exec(base);
    if (!match) throw new Error("Invalid Supabase migration filename: " + file);
    if (localByName.has(base)) throw new Error("Duplicate local migration: " + base);
    if (localByVersion.has(match[1])) throw new Error("Duplicate local migration timestamp: " + match[1]);
    localByName.set(base, { version: match[1], name: base });
    localByVersion.set(match[1], { version: match[1], name: base });
  }

  const remote = remoteRows.map((row) => {
    const rawName = row.name == null ? "" : String(row.name);
    const remoteVersion = String(row.version ?? "");
    const mappedName = rawName === BOOTSTRAP_ALIAS ? BOOTSTRAP_LOCAL : rawName;
    const local = rawName ? localByName.get(mappedName) : localByVersion.get(remoteVersion);
    if (!local) throw new Error("Remote migration has no committed local counterpart: " + (rawName || remoteVersion));
    if (!/^\d{14}$/.test(String(row.version ?? ""))) {
      throw new Error("Invalid remote migration version for " + rawName);
    }
    return { remoteVersion, remoteName: rawName || local.name, localVersion: local.version, localName: local.name };
  });

  const remoteVersionOwners = new Map();
  for (const row of remote) {
    const owner = remoteVersionOwners.get(row.remoteVersion);
    if (owner && owner !== row.remoteName) throw new Error("Remote migration version collision: " + row.remoteVersion);
    remoteVersionOwners.set(row.remoteVersion, row.remoteName);
  }

  const localVersions = new Map();
  for (const row of remote) {
    const targetOwner = remoteVersionOwners.get(row.localVersion);
    if (targetOwner && targetOwner !== row.localName) {
      throw new Error("Local timestamp is already owned by another remote migration: " + row.localVersion);
    }
    const owner = localVersions.get(row.localVersion);
    if (owner && owner !== row.localName) throw new Error("Local migration version collision: " + row.localVersion);
    localVersions.set(row.localVersion, row.localName);
  }

  return remote
    .filter((row) => row.remoteVersion !== row.localVersion)
    .sort((a, b) => a.localVersion.localeCompare(b.localVersion))
    .map((row) => ({
      name: row.localName,
      oldVersion: row.remoteVersion,
      newVersion: row.localVersion,
      addLocalVersion: !remoteVersionOwners.has(row.localVersion),
    }));
}

function runSupabase(args, databaseUrl) {
  return new Promise((resolve, reject) => {
    const child = spawn("supabase", [...args, "--db-url", databaseUrl, "--yes"], {
      stdio: "inherit",
      shell: false,
      env: process.env,
    });
    child.once("error", () => reject(new Error("Could not start the pinned Supabase CLI.")));
    child.once("close", (code) => code === 0
      ? resolve()
      : reject(new Error("Supabase migration history repair failed with exit code " + (code ?? "unknown") + ".")));
  });
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  const localFiles = (await readdir("supabase/migrations"))
    .filter((file) => file.endsWith(".sql") && file !== "seed.sql")
    .sort();
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10000 });
  try {
    const result = await pool.query(
      "SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version",
    );
    const plan = buildMigrationHistoryPlan(localFiles, result.rows);
    if (!plan.length) {
      console.log("Supabase migration history timestamps already match committed migrations.");
      return;
    }

    for (const item of plan) {
      if (item.addLocalVersion) {
        await runSupabase(
          ["migration", "repair", item.newVersion, "--status", "applied"],
          databaseUrl,
        );
      }
      await runSupabase(
        ["migration", "repair", item.oldVersion, "--status", "reverted"],
        databaseUrl,
      );
      console.log("Reconciled migration history:", item.name);
    }

    const verify = await pool.query(
      "SELECT version FROM supabase_migrations.schema_migrations",
    );
    const versions = new Set(verify.rows.map((row) => String(row.version)));
    for (const item of plan) {
      if (!versions.has(item.newVersion)) {
        throw new Error("Migration history reconciliation did not persist " + item.name);
      }
      if (versions.has(item.oldVersion)) {
        throw new Error("Legacy migration timestamp remains for " + item.name);
      }
    }
    console.log("Supabase migration history timestamp reconciliation passed.");
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error("Supabase migration history reconciliation blocked:", error instanceof Error ? error.message : "unknown error");
    process.exitCode = 1;
  });
}
