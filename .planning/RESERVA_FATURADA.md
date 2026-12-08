# Reserva Faturada — Roadmap StayOS

## Fase 1 — Empresas e vínculo financeiro ✅ (em implementação)

- `crm_companies.is_active` + `commercial_terms` estruturados (prazo, limite, e-mail cobrança)
- `clients.crm_company_id` + `crm_company_billing_clients`
- RPC `sync_crm_company_billing_client`, `get_crm_company_financial_summary`
- UI `/crm/empresas`: cadastro completo, painel financeiro (AR por estabelecimento)

## Fase 2 — Reserva faturada na UI ✅

- Colunas `reservations.billing_mode`, `crm_company_id`, `billing_details`
- Modal de reserva: seção Pagamento/faturamento + split por item
- Sincroniza cliente financeiro da empresa ao salvar (faturado/misto)
- Detalhes da reserva: card resumo faturamento

Migração: `supabase/migrations/20261208140000_reserva_faturada_phase2_reservation_billing.sql`

## Fase 3 — Transferência City Ledger ✅

- `reservation_billing_split_amounts` + sync por escopo (`guest` | `company`)
- RPC idempotente `transfer_reservation_to_receivable` no checkout (trigger + não altera `paid_amount`)
- `recalculate_accounts_receivable_paid`: empresa só via quitações AR

Migração: `supabase/migrations/20261208150000_reserva_faturada_phase3_city_ledger.sql`

## Fase 4 — AR consolidado + pagamentos parciais UX ✅

- Tabelas `financial_billed_invoices` + `financial_billed_invoice_lines`
- RPCs: `list_company_receivables_for_consolidation`, `create_consolidated_billed_invoice`, `get_consolidated_billed_invoice`
- UI Financeiro → **Fatura consolidada**; detalhe do título com progresso % e timeline de quitações
- Títulos filhos consolidados ocultos da listagem (pagamento no pai via `register_receivable_settlement`)

Migração: `supabase/migrations/20261208160000_reserva_faturada_phase4_consolidated_invoice.sql`

## Fase 5 — Dashboard faturamento + permissões granulares ✅

- RPC `get_corporate_billing_dashboard` (KPIs, por mês, ranking empresa)
- Aba Financeiro → **Faturamento corporativo** (`CorporateBillingDashboard`) + export CSV
- Permissão `financial_billed`: read, create, update, consolidate, receive, reverse
- UI respeita permissões (reserva, AR, consolidação, recebimento)
- Matriz de cargos/usuários atualizada + migration nos roles padrão

Migração: `supabase/migrations/20261208170000_reserva_faturada_phase5_dashboard_permissions.sql`

---

Roadmap Reserva Faturada (fases 1–5) concluído no código; aplicar migrações `20261208130000` … `20261208170000` no Postgres de produção.