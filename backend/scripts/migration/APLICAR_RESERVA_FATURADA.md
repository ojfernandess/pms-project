# Aplicar migração — Reserva Faturada (Postgres no deploy)

> O PMS **não usa Supabase em produção**. Aplique estes `.sql` no Postgres de `DATABASE_URL`. Ver [docs/AGENTS_PMS_STACK.md](../../../docs/AGENTS_PMS_STACK.md).

## Automático

No restart do backend, `docker-entrypoint.sh` executa `apply-reserva-faturada.sh` quando `RESERVA_FATURADA_MIGRATION_ON_START=true` (default).

## Manual (produção agora)

```bash
cd backend
export DATABASE_URL="postgresql://..."
chmod +x ./scripts/migration/apply-reserva-faturada.sh
./scripts/migration/apply-reserva-faturada.sh "$(node ./scripts/print-database-url-libpq.mjs)"
```

Um ficheiro isolado (ex. patch pós-deploy):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f scripts/migration/reserva_faturada/20261208210000_sync_company_receivable_on_billed_reservation.sql
```

No Windows sem `psql`, ver exemplos em **docs/AGENTS_PMS_STACK.md**.

## API myapi

Após deploy do backend, as RPCs abaixo precisam estar em `backend/src/data/data.service.ts` (`RPCS`):

- `get_corporate_billing_dashboard`
- `sync_crm_company_billing_client`
- `get_crm_company_financial_summary`
- `list_company_receivables_for_consolidation`
- `create_consolidated_billed_invoice`
- `get_consolidated_billed_invoice`
- `transfer_reservation_to_receivable`

Sem função no Postgres → erro SQL. Sem entrada no `RPCS` → **400** `Função não disponível`.

## Verificação

```sql
SELECT routine_name
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name = 'get_corporate_billing_dashboard';
```