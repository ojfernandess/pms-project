#!/bin/sh
# Reserva Faturada (fases 1–5) no Postgres do deploy — não usar supabase db push.
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
MIG_DIR="$SCRIPT_DIR/reserva_faturada"

PSQL_URL="${1:-${PSQL_DATABASE_URL:-${DATABASE_URL:-}}}"
if [ -z "$PSQL_URL" ]; then
  echo "apply-reserva-faturada: DATABASE_URL ausente" >&2
  exit 1
fi

if [ ! -d "$MIG_DIR" ]; then
  echo "apply-reserva-faturada: diretório $MIG_DIR não encontrado" >&2
  exit 1
fi

for f in \
  20261208130000_reserva_faturada_phase1_company_billing.sql \
  20261208140000_reserva_faturada_phase2_reservation_billing.sql \
  20261208150000_reserva_faturada_phase3_city_ledger.sql \
  20261208160000_reserva_faturada_phase4_consolidated_invoice.sql \
  20261208170000_reserva_faturada_phase5_dashboard_permissions.sql
do
  path="$MIG_DIR/$f"
  if [ ! -f "$path" ]; then
    echo "apply-reserva-faturada: ficheiro em falta $f" >&2
    exit 1
  fi
  echo "Applying Reserva Faturada: $f"
  psql "$PSQL_URL" -v ON_ERROR_STOP=1 -f "$path"
done

echo "Reserva Faturada migrations applied."