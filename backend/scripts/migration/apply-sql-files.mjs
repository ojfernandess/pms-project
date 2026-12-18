#!/usr/bin/env node
/**
 * Aplica um ou mais ficheiros .sql via pg (Windows/dev sem psql).
 * Uso: DATABASE_URL=... node scripts/migration/apply-sql-files.mjs path/to/a.sql path/to/b.sql
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { databaseUrlForLibpq } from "../lib/database-url-libpq.mjs";

const url = databaseUrlForLibpq(process.env.DATABASE_URL ?? "");
if (!url) {
  console.error("DATABASE_URL ausente");
  process.exit(1);
}

const files = process.argv.slice(2).map((f) => path.resolve(f));
if (files.length === 0) {
  console.error("Indique pelo menos um ficheiro .sql");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  for (const file of files) {
    const sql = fs.readFileSync(file, "utf8");
    console.log(`Applying ${path.basename(file)}...`);
    await client.query(sql);
    console.log(`OK ${path.basename(file)}`);
  }
} catch (e) {
  console.error(e);
  process.exit(1);
} finally {
  await client.end();
}