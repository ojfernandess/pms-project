# Auditoria — Contas bancárias compartilhadas (Contas a Receber)

## Diagnóstico da estrutura atual

### Contas bancárias (`bank_accounts`, `20250126000003`)

| Aspecto | Situação |
|---------|----------|
| Vínculo | `establishment_id NOT NULL` — **1 conta = 1 estabelecimento** |
| Organização | Sem `company_id`; isolamento só por estabelecimento |
| Padrão | `is_default` único por `establishment_id` |
| UI | `BankAccountDialog` + `useBankReconciliation` — cadastro por hotel selecionado |
| RLS | `user_can_access_establishment(establishment_id)` |

**Limitação:** a mesma conta física precisa ser cadastrada N vezes (ou só existe no hotel “dono”), impedindo extrato único e conciliação centralizada.

### Quitações AR/AP (`financial_title_settlements`, fase 2)

| Aspecto | Situação |
|---------|----------|
| Origem da receita | `establishment_id` no título **e** na quitação (correto para DRE por hotel) |
| Conta bancária | **Não há** `bank_account_id` no recebimento |
| RPC | `register_receivable_settlement` — sem destino bancário |
| Caixa | Trigger `post_financial_settlement_to_cash_flow` — fluxo por **estabelecimento de origem** (correto) |

**Limitação:** saldo bancário real não é derivado dos recebimentos registrados; conciliação usa `bank_reconciliation` desconectada das quitações AR.

### Conciliação (`bank_reconciliation`)

- Ligada a `establishment_id` + `bank_account_id`.
- Match com `payments`, `accounts_receivable`, `accounts_payable` — não com `financial_title_settlements`.
- Extrato importado (OFX/CNAB/manual) por estabelecimento.

### Contas a Receber (fase 4)

- Título com `establishment_id`, `reservation_id`, devedor, categorias.
- Recebimento: UI em `AccountsReceivableList`, lote em `ReceivableBatchPaymentDialog` — forma, referência, data; **sem conta bancária**.

### Multiempresa

- `establishments.company_id` agrupa hotéis da mesma empresa.
- Compartilhamento **deve** restringir-se ao mesmo `company_id` (fase 1).
- Hotéis de CNPJs distintos: exige tratamento intercompany (fase posterior; metadados e validações, sem misturar saldos contábeis).

## Arquitetura proposta

```
companies
   └── bank_accounts (cadastro único, company_id, sharing_scope, opening_balance)
          ├── bank_account_establishment_access (hotéis autorizados)
          └── bank_account_config_audit (histórico de sharing)

financial_title_settlements (+ bank_account_id)
   └── trigger → bank_account_movements (extrato único, establishment_id = origem)

bank_reconciliation (inalterado; conciliação no nível da conta)
```

### Escopos de sharing

- `exclusive` — só `establishment_id` “casa” (comportamento atual).
- `selected` — lista em `bank_account_establishment_access`.
- `company` — todos os estabelecimentos ativos da mesma `company_id`.

### Regras preservadas

- `accounts_receivable.establishment_id` = origem da receita (nunca trocado pelo hotel da conta).
- `financial_title_settlements.establishment_id` = estabelecimento do título.
- `cash_flow_transactions` continuam no estabelecimento de origem.
- `bank_account_movements` registram **onde o dinheiro entrou** + **qual hotel gerou** a receita.

## Entregas desta implementação

1. Migração SQL + cópia em `backend/scripts/migration/financial_ar_ap/`.
2. RPCs: `list_bank_accounts_for_establishment`, `get_bank_account_statement`, `save_bank_account_sharing`.
3. `register_receivable_settlement` / `_batch` / `register_payable_settlement` com `p_bank_account_id` opcional.
4. Serviços front + seletor de conta nos recebimentos.
5. UI cadastro com sharing + extrato consolidado na conciliação.
6. Testes Vitest de regras de acesso (mesma empresa / exclusive).

## Fase 2 (em desenvolvimento)

Migração `20261218160000_bank_sharing_edit_reconcile_transfers.sql`:

| Recurso | Entrega |
|---------|---------|
| Editar sharing | RPC `get_bank_account_sharing` + `BankAccountSharingDialog` |
| Conciliação ↔ quitações | `matched_financial_settlement_id` + `auto_match_bank_reconciliation_to_settlements` |
| Transferências | `register_bank_account_transfer` + `BankAccountTransferDialog` |
| Intercompany | Tabela `financial_intercompany_entries` + flag `p_allow_intercompany` |

## Fase 3 (`20261218170000_intercompany_ui_manual_reconcile.sql`)

| Recurso | UI / RPC |
|---------|-----------|
| Listar intercompany | `list_financial_intercompany_entries` + `FinancialIntercompanyPanel` |
| Baixar obrigação | `settle_financial_intercompany_entry` |
| Match manual | `ReconciliationManualMatchDialog` + `manual_match_bank_reconciliation_settlement` |

## Pendente (roadmap)

- Permissão `financial.consolidated_view` dedicada.
- Cancelar obrigação intercompany (`status` cancelled).
- Painel de divergência agregada (extrato × soma quitações).