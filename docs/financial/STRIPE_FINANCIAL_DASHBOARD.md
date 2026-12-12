# Dashboard financeiro Stripe (referência para o PMS)

Escopo: estabelecimentos com **Stripe ativo** (`stripe_establishment_config`). Hoje o PMS grava cobranças em `stripe_payments` / webhook, mas **não** sincroniza taxas Stripe nem extrato de saldo — o líquido em **Faturamento de vendas** usa taxas de **Portadores** (`payment_types`), não a taxa real da Stripe.

## Fonte de verdade para valores que entram e saem

| Necessidade | API / recurso Stripe | Campos úteis |
|-------------|---------------------|--------------|
| Cada movimento no saldo Stripe (cobrança, taxa, estorno, saque) | [Balance Transactions](https://docs.stripe.com/api/balance_transactions/list) `GET /v1/balance_transactions` | `amount` (bruto), `fee`, `net`, `type`, `created`, `source` |
| Saldo atual (a receber / disponível) | [Balance](https://docs.stripe.com/api/balance) `GET /v1/balance` | `available`, `pending` por moeda |
| Saques para o banco | [Payouts](https://docs.stripe.com/api/payouts/list) `GET /v1/payouts` | `amount`, `arrival_date`, `status` |
| Conciliação “o que caiu no banco neste saque” | [Payout reconciliation](https://docs.stripe.com/reports/payout-reconciliation) (Dashboard ou Reports API) | CSV itemizado: gross, fee, net por transação |

Regra documentada pela Stripe: **`net = amount - fee`** em cada balance transaction ([Balance Transactions](https://docs.stripe.com/api/balance_transactions)).

Para **PaymentIntent** / **Charge**, a taxa Stripe fica na balance transaction vinculada (`fee_details`), não apenas no valor bruto do intent.

## Connect (plataforma com contas conectadas)

Se cada hotel for **connected account**:

- Relatório itemizado por conta: `connected_account_payouts.itemized.1` ([Connect report types](https://docs.stripe.com/reports/report-types/connect)) — colunas `gross`, `fee`, `net`, `connected_account`.
- Resumo de saldo da conta: `connected_account_balance.summary.1`.
- UI embutida (Express): [Balance report component](https://docs.stripe.com/connect/supported-embedded-components/balance-report) — saldo inicial, atividade (bruto/taxa/líquido por categoria), payouts.

Chamadas de API em nome da conta conectada usam o header `Stripe-Account: acct_xxx`.

## Como exibir “valor que o estabelecimento vai receber” (líquido correto)

1. **Cobrança ainda não liquidada** — usar `amount` do PaymentIntent e estimar taxa só se necessário; o valor definitivo aparece na balance transaction quando o pagamento é capturado.
2. **Após captura** — listar balance transactions com `source` = charge/payment_intent e exibir `net` (centavos → BRL).
3. **Previsão de saque** — saldo `pending` + `available`; data de chegada em payouts (`arrival_date` para payout automático).
4. **Conciliação com o PMS** — cruzar `stripe_payment_intent_id` em `stripe_payments` com balance transaction / charge `metadata` (reservation_id, establishment_id).

## Implementação no PMS

1. **Tabela** `stripe_balance_transactions` — migração `20261212140000_stripe_balance_transactions.sql`.
2. **Worker** `stripe-balance-sync` (horário) e endpoints `stripe-balance-sync` / `stripe-financial-summary` em `functions-compat.controller.ts`.
3. **UI** Financeiro → aba **Extrato Stripe** (`StripeFinancialDashboard.tsx`): bruto, taxas, líquido, saldo disponível/pendente, lista de movimentos.
4. **Webhook multi-tenant:** URL única `POST /functions/v1/stripe-webhook`; verificação com secret global e, em fallback, secrets por estabelecimento; roteamento por `stripe_payments` / metadata `establishment_id`.
5. **Configurações:** `StripeWebhookSetupCard` na aba Stripe (estabelecimento), diálogos Super Admin e estabelecimento.

### Pendente (opcional)

- Vincular taxa Stripe ao líquido do **Faturamento de vendas** quando o pagamento for Stripe (hoje portadores manuais em `payment_types`).

## Referências de código

- Pagamentos: `backend/src/edge/stripe-payments.service.ts`, webhook `stripe-webhook.service.ts`, financeiro `stripe-financial.service.ts`.
- Tabela legada: `stripe_payments` (amount em centavos na criação; sem `stripe_fee` / `net` na linha).