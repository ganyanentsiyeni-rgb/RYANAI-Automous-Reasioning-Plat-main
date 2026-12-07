#!/usr/bin/env node
/**
 * Build a disposable PostgreSQL URL for CI without committing user:password@host
 * literals into workflow YAML or package scripts.
 */
import { URL } from "node:url";

const username = process.env.POSTGRES_USER;
const password = process.env.POSTGRES_PASSWORD;
const database = process.env.POSTGRES_DATABASE;
const host = process.env.POSTGRES_HOST || "127.0.0.1";
const port = process.env.POSTGRES_PORT || "5432";
const schema = process.env.POSTGRES_SCHEMA;

if (!username || !password || !database) {
  throw new Error("POSTGRES_USER, POSTGRES_PASSWORD, and POSTGRES_DATABASE are required");
}
if (!/^[A-Za-z0-9_.-]+$/.test(database)) {
  throw new Error("POSTGRES_DATABASE contains unsupported characters");
}
if (!/^[A-Za-z0-9.-]+$/.test(host) || !/^\d+$/.test(port)) {
  throw new Error("Invalid disposable PostgreSQL host or port");
}

const url = new URL(`postgresql://${host}:${port}/${database}`);
url.username = username;
url.password = password;
if (schema) url.searchParams.set("schema", schema);
process.stdout.write(url.toString());
