/**
 * Garante RPCs críticas no destino (auto no arranque se APP_APPLY_BUNDLED_RPCS=auto|once|force).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { databaseUrlForLibpq } from "./lib/database-url-libpq.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const REQUIRED_RPCS = [
  {
    name: "calculate_rate_price",
    args: "p_establishment_id uuid, p_category_id uuid, p_pricing_plan_id uuid, p_date date, p_adults integer, p_children integer",
  },
  { name: "cancel_expired_preregistrations", args: "" },
  {
    name: "user_can_access_establishment",
    args: "p_user_id uuid, p_establishment_id uuid",
  },
  { name: "generate_reservation_code", args: "" },
  {
    name: "create_reservation_with_lock",
    args:
      "p_reservation_data jsonb, p_checkin_date date, p_checkout_date date, p_establishment_id uuid, p_room_id uuid, p_category_id uuid",
  },
  { name: "get_fnrh_settings_public", args: "p_establishment_id uuid" },
  {
    name: "calculate_category_availability",
    args: "p_establishment_id uuid, p_category_id uuid, p_date date",
  },
  {
    name: "calculate_category_availability",
    args: "p_establishment_id uuid, p_category_id uuid, p_date date",
  },
  {
    name: "sync_rate_inventory_from_reservations",
    args: "p_establishment_id uuid, p_category_id uuid, p_date date",
  },
  {
    name: "company_has_feature_access",
    args: "p_feature_key text, p_company_id uuid",
  },
  {
    name: "get_company_api_credentials_status",
    args: "p_company_id uuid",
  },
  {
    name: "rotate_company_api_credentials",
    args: "p_company_id uuid",
  },
  {
    name: "create_notification_for_establishment",
    args:
      "p_establishment_id uuid, p_type notification_type, p_title text, p_message text, p_priority notification_priority, p_metadata jsonb",
  },
  {
    name: "get_resolved_email_template",
    args: "p_event_type email_event_type, p_establishment_id uuid",
  },
  {
    name: "log_activity",
    args:
      "p_establishment_id uuid, p_user_id uuid, p_action_type text, p_entity_type text, p_description text, p_entity_id uuid, p_entity_code text, p_old_values jsonb, p_new_values jsonb, p_metadata jsonb",
  },
];

function loadApplyOrder(rpcDir) {
  const orderFile = path.join(rpcDir, "apply-order.txt");
  if (!fs.existsSync(orderFile)) {
    return fs
      .readdirSync(rpcDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
  }
  return fs
    .readFileSync(orderFile, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

function clientConfig(url) {
  const ssl =
    /supabase\.com/i.test(url) || process.env.PGSSLMODE === "require"
      ? { rejectUnauthorized: false }
      : undefined;
  return { connectionString: url, ssl };
}

/** Compara só tipos (pg às vezes omite nomes: "uuid" vs "p_company_id uuid"). */
function normalizeIdentityArgTypes(identityArgs) {
  const raw = (identityArgs ?? "").trim();
  if (!raw) return "";
  return raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) => {
      const tokens = part.split(/\s+/);
      return tokens[tokens.length - 1];
    })
    .join(",");
}

async function listPublicFunctionSignatures(client, name) {
  const { rows } = await client.query(
    `SELECT pg_get_function_identity_arguments(p.oid) AS args
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = $1`,
    [name],
  );
  return rows.map((r) => r.args);
}

async function hasPublicFunction(client, name, identityArgs) {
  const expected = normalizeIdentityArgTypes(identityArgs);
  const signatures = await listPublicFunctionSignatures(client, name);
  return signatures.some((args) => normalizeIdentityArgTypes(args) === expected);
}

async function hasPgcryptoCrypt(client) {
  const { rows } = await client.query(
    `SELECT 1
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.proname = 'crypt' AND n.nspname IN ('public', 'extensions')
     LIMIT 1`,
  );
  return rows.length > 0;
}

/** Versao antiga usava crypt() sem schema; pgcrypto esta em extensions. */
async function guestVerifyPasswordStale(client) {
  const { rows } = await client.query(
    `SELECT pg_get_functiondef(p.oid) AS def
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'verify_guest_password'
     LIMIT 1`,
  );
  if (!rows[0]?.def) return true;
  return !String(rows[0].def).includes("extensions.crypt");
}

async function bundledRpcsComplete(client) {
  for (const rpc of REQUIRED_RPCS) {
    if (!(await hasPublicFunction(client, rpc.name, rpc.args))) return false;
  }
  return true;
}

/** SQL aplicado mesmo em modo auto quando as RPCs ainda não existem (schema parcial em produção). */
const INCREMENTAL_PATCHES = [
  {
    sql: "company_api_credentials_rpcs.sql",
    checks: [
      { name: "get_company_api_credentials_status", args: "p_company_id uuid" },
      { name: "rotate_company_api_credentials", args: "p_company_id uuid" },
    ],
  },
  {
    sql: "generate_rate_recommendations.sql",
    checks: [
      {
        name: "generate_rate_recommendations",
        args: "p_establishment_id uuid, p_start_date date, p_end_date date, p_category_id uuid",
      },
    ],
  },
  {
    sql: "apply_recommendation_price.sql",
    checks: [
      {
        name: "apply_recommendation_price",
        args:
          "p_establishment_id uuid, p_category_id uuid, p_pricing_plan_id uuid, p_date date, p_suggested_price numeric",
      },
    ],
  },
  {
    sql: "guest_account_rpcs.sql",
    requiresPgcrypto: true,
    checks: [
      { name: "verify_guest_password", args: "p_account_id uuid, p_password text" },
    ],
  },
  {
    sql: "guest_password_reset_rpcs.sql",
    requiresPgcrypto: true,
    checks: [
      { name: "request_guest_password_reset", args: "p_email text" },
      { name: "reset_guest_password", args: "p_reset_token text, p_new_password text" },
    ],
  },
  {
    // Reaplica se a RPC existir mas ainda sem o early-return de is_active=false
    sql: "get_resolved_email_template.sql",
    checks: [
      { name: "get_resolved_email_template", args: "p_event_type email_event_type, p_establishment_id uuid" },
    ],
    alwaysApply: true,
  },
  {
    migrationSql: "financial_ar_ap/20251118160000_financial_title_settlements_phase2.sql",
    checks: [
      {
        name: "register_receivable_settlement",
        args:
          "p_receivable_id uuid, p_amount numeric, p_effective_date date, p_payment_method text, p_reference text, p_idempotency_key text, p_notes text, p_batch_id uuid",
      },
    ],
  },
];

async function applyIncrementalPatches(client, url, rpcDir) {
  const migrationDir = path.join(__dirname, "migration");
  const pgcryptoBootstrap = path.join(migrationDir, "pgcrypto-bootstrap.sql");
  for (const patch of INCREMENTAL_PATCHES) {
    let needs = Boolean(patch.alwaysApply);
    for (const check of patch.checks) {
      if (!(await hasPublicFunction(client, check.name, check.args))) {
        needs = true;
        break;
      }
    }
    if (patch.requiresPgcrypto && !(await hasPgcryptoCrypt(client))) {
      needs = true;
    }
    if (patch.sql === "guest_account_rpcs.sql" && (await guestVerifyPasswordStale(client))) {
      needs = true;
    }
    if (!needs) continue;
    if (patch.requiresPgcrypto && fs.existsSync(pgcryptoBootstrap)) {
      console.log("=== Patch incremental: pgcrypto-bootstrap.sql (crypt ausente) ===");
      applySqlFileWithPsql(url, pgcryptoBootstrap, { stopOnError: true });
    }
    const filePath = patch.migrationSql
      ? path.normalize(path.join(migrationDir, patch.migrationSql))
      : path.normalize(path.join(rpcDir, patch.sql));
    if (!fs.existsSync(filePath)) {
      console.error(`Patch em falta: ${filePath}`);
      continue;
    }
    console.log(
      `=== Patch incremental: ${patch.migrationSql || patch.sql} (RPC obrigatória ausente) ===`,
    );
    const ok = applySqlFileWithPsql(url, filePath, { stopOnError: true });
    if (!ok) {
      console.error(`Patch ${patch.sql} falhou — veja erros psql acima.`);
    }
  }
}

function applySqlFileWithPsql(url, filePath, { stopOnError = false } = {}) {
  const result = spawnSync(
    "psql",
    [url, "-v", `ON_ERROR_STOP=${stopOnError ? 1 : 0}`, "-f", filePath],
    {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  if (result.stdout?.trim()) console.log(result.stdout.trim());
  if (result.stderr?.trim()) console.log(result.stderr.trim());
  if (result.status !== 0) {
    console.error(`psql saiu com código ${result.status} em ${path.basename(filePath)}`);
  }
  return result.status === 0;
}

async function main() {
  const mode = (process.env.APP_APPLY_BUNDLED_RPCS || "auto").trim().toLowerCase();
  if (["false", "0", "skip", "no", "off"].includes(mode)) return;

  const url = databaseUrlForLibpq(process.env.DATABASE_URL ?? "");
  if (!url) return;

  const marker = process.env.BUNDLED_RPCS_STATE_FILE || "/app/storage/.bundled-rpcs-applied";
  if ((mode === "once" || mode === "true") && fs.existsSync(marker)) {
    console.log(`Bundled RPCs: marcador ${marker} existe (APP_APPLY_BUNDLED_RPCS=${mode}).`);
    return;
  }

  const client = new pg.Client(clientConfig(url));
  await client.connect();

  const rpcDir = process.env.BUNDLED_RPCS_DIR || path.join(__dirname, "migration", "rpc");

  if (mode === "auto") {
    await applyIncrementalPatches(client, url, rpcDir);
    if (await bundledRpcsComplete(client)) {
      await client.end();
      return;
    }
  }

  const files = loadApplyOrder(rpcDir);

  console.log(`=== Bundled RPCs (modo=${mode}, ${files.length} ficheiros) ===`);
  for (const name of files) {
    const filePath = path.normalize(path.join(rpcDir, name));
    if (!fs.existsSync(filePath)) {
      console.error(`Ficheiro em falta: ${filePath}`);
      continue;
    }
    console.log(`  aplicando ${name}...`);
    applySqlFileWithPsql(url, filePath);
  }

  let rateOk = await hasPublicFunction(client, REQUIRED_RPCS[0].name, REQUIRED_RPCS[0].args);
  if (!rateOk) {
    const minimal = path.join(rpcDir, "calculate_rate_price_minimal.sql");
    if (fs.existsSync(minimal)) {
      console.warn("  tentando calculate_rate_price_minimal.sql (fallback)...");
      applySqlFileWithPsql(url, minimal);
      rateOk = await hasPublicFunction(client, REQUIRED_RPCS[0].name, REQUIRED_RPCS[0].args);
    }
  }

  let allOk = true;
  for (const rpc of REQUIRED_RPCS) {
    const ok = await hasPublicFunction(client, rpc.name, rpc.args);
    if (ok) {
      console.log(`OK: public.${rpc.name}(${rpc.args || ""})`);
    } else {
      const found = await listPublicFunctionSignatures(client, rpc.name);
      if (found.length > 0) {
        console.error(
          `ERROR: public.${rpc.name} — esperado (${rpc.args || "sem args"}); no DB: ${found.join(" | ")}`,
        );
      } else {
        console.error(`ERROR: public.${rpc.name} ainda ausente.`);
      }
      allOk = false;
    }
  }

  const strict = (process.env.APP_APPLY_BUNDLED_RPCS_STRICT || "false").toLowerCase() === "true";
  if (allOk) {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, new Date().toISOString());
  } else if (strict) {
    await client.end();
    process.exit(1);
  }

  await client.end();
}

main().catch((err) => {
  console.error(err);
  if ((process.env.APP_APPLY_BUNDLED_RPCS_STRICT || "false").toLowerCase() === "true") {
    process.exit(1);
  }
});