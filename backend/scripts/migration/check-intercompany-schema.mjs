#!/usr/bin/env node
import pg from "pg";
import { databaseUrlForLibpq } from "../lib/database-url-libpq.mjs";

const url = databaseUrlForLibpq(process.env.DATABASE_URL ?? "");
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows: rpcs } = await client.query(
    `SELECT routine_name FROM information_schema.routines
     WHERE routine_schema = 'public'
       AND routine_name IN (
         'list_financial_intercompany_entries',
         'settle_financial_intercompany_entry',
         'register_bank_account_transfer'
       )
     ORDER BY routine_name`,
  );
  const { rows: core } = await client.query(
    `SELECT
       to_regclass('public.financial_intercompany_entries')::text AS intercompany,
       to_regclass('public.financial_title_settlements')::text AS settlements,
       to_regclass('public.bank_accounts')::text AS bank_accounts`,
  );
  console.log("tables:", core[0]);
  console.log("rpcs:", rpcs.map((r) => r.routine_name).join(", ") || "(none)");
} finally {
  await client.end();
}