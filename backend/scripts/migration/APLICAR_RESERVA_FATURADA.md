# Aplicar migração — Reserva Faturada (Postgres no deploy)

## Automático

No restart do backend, `docker-entrypoint.sh` executa `apply-reserva-faturada.sh` quando `RESERVA_FATURADA_MIGRATION_ON_START=true` (default).

## Manual (produção agora)

```bash
cd backend
export DATABASE_URL="postgresql://..."
chmod +x ./scripts/migration/apply-reserva-faturada.sh
./scripts/migration/apply-reserva-faturada.sh "$(node ./scripts/print-database-url-libpq.mjs)"
```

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