import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sqlPath = path.join(
  __dirname,
  '../../supabase/migrations/20261208194500_checkin_charges_reservation_id_unique.sql',
);
const sql = fs.readFileSync(sqlPath, 'utf8');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query(sql);
  console.log('Migration applied OK');
  const { rows } = await client.query(
    `SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.checkin_charges'::regclass AND contype = 'u'`,
  );
  console.log('Unique constraints on checkin_charges:', rows.map((r) => r.conname).join(', '));
} finally {
  await client.end();
}