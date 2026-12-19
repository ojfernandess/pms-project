# Aplicar migração — Contas a Receber / Pagar (Postgres no deploy)

O PMS em produção usa **PostgreSQL** (`DATABASE_URL`), não o Supabase Dashboard nem `supabase db push`.

Os SQL ficam em `backend/scripts/migration/financial_ar_ap/` (cópia das `supabase/migrations/202511181*.sql` — manter sincronizados ao alterar o domínio financeiro).

## Automático (recomendado)

No **deploy/restart do backend**, `docker-entrypoint.sh` executa `apply-financial-ar-ap.sh` quando existir (como `parking_service.sql`).

Requisitos no container:

- `postgresql-client` (`psql`)
- `DATABASE_URL` (URL libpq via `print-database-url-libpq.mjs` no entrypoint)
- `auth-compat.sql` já aplicado (`auth.uid()` para RPCs)

Variável opcional:

- `FINANCIAL_AR_AP_MIGRATION_ON_START` — default `true` (aplica em cada restart do backend). Defina `false` para pular (ex.: depuração).

## Manual (produção / staging)

```bash
# Na raiz do repositório ou no host com psql
cd backend
export DATABASE_URL="postgresql://USER:PASS@HOST:5432/pms"

PSQL_URL="$(node ./scripts/print-database-url-libpq.mjs)"
chmod +x ./scripts/migration/apply-financial-ar-ap.sh
./scripts/migration/apply-financial-ar-ap.sh "$PSQL_URL"
```

No container:

```bash
cd /app
./scripts/migration/apply-financial-ar-ap.sh "$(node ./scripts/print-database-url-libpq.mjs)"
```

## Ordem das fases (1 → 6)

1. `20251118150000` — sync AR reserva  
2. `20251118160000` — quitações / RPCs  
3. `20251118170000` — fornecedores AP  
4. `20251118180000` — AR manual / devedor  
5. `20251118190000` — caixa ← quitações  
6. `20251118195000` — prévia/correção AR legado  

## Pós-deploy (aplicação)

1. Financeiro → **Fluxo de Caixa** → *Sincronizar quitações → caixa* (se já havia quitações).  
2. Painel **Migração AR** → *Gerar prévia* → conferir → *Aplicar correção* (por estabelecimento).  
3. Testes: `npx vitest run src/lib/financial/`

## Extrato consolidado / Conciliação (`2026121815*`)

Pacote **contas compartilhadas** (após fases 1–6):

1. `20261218150000_bank_accounts_shared_establishments.sql` — `get_bank_account_statement`, quitação com conta destino  
2. `20261218160000_bank_sharing_edit_reconcile_transfers.sql`  
3. `20261218170000_intercompany_ui_manual_reconcile.sql`  

Se `apply-financial-ar-ap.sh` parar na fase 2 com `function name "register_receivable_settlement" is not unique`, a fase 2 já rodou antes e existe overload com `p_bank_account_id`. **As migrações 20261218* não chegaram a aplicar.** No container:

```bash
cd /app
PSQL="$(node ./scripts/print-database-url-libpq.mjs)"
psql "$PSQL" -v ON_ERROR_STOP=1 -f ./scripts/migration/financial_ar_ap/20261219120000_apply_bank_shared_grants_repair.sql
psql "$PSQL" -v ON_ERROR_STOP=1 -f ./scripts/migration/financial_ar_ap/20261218150000_bank_accounts_shared_establishments.sql
psql "$PSQL" -v ON_ERROR_STOP=1 -f ./scripts/migration/financial_ar_ap/20261218160000_bank_sharing_edit_reconcile_transfers.sql
psql "$PSQL" -v ON_ERROR_STOP=1 -f ./scripts/migration/financial_ar_ap/20261218170000_intercompany_ui_manual_reconcile.sql
```

Conferir: `SELECT routine_name FROM information_schema.routines WHERE routine_name = 'get_bank_account_statement';`

4. `20261219180000_payment_bank_reconciliation_sync.sql` — pagamentos de reserva (portador → conta) geram linhas em `bank_reconciliation` (PIX com 0 dias → conciliado automático ao pagamento).

## Verificação rápida

```sql
SELECT routine_name
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'register_receivable_settlement',
    'get_financial_cash_flow_report',
    'preview_financial_ar_migration'
  );
```

Deve listar as três funções.

**API (myapi):** cada RPC nova precisa constar no `RPCS` de `backend/src/data/data.service.ts`; sem isso o Nest responde **400** `Função não disponível`. Após alterar a lista, faça **redeploy do backend**.

```sql
SELECT EXISTS (
  SELECT 1 FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name = 'financial_title_settlements'
);
```