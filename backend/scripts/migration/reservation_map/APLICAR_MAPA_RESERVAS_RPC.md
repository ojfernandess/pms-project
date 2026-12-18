# RPC `list_reservations_for_map`

Acelera o carregamento do mapa de reservas (uma query paginada com embeds leves).

### Deploy Docker / Easypanel / Dokploy

No **restart do backend**, `scripts/docker-entrypoint.sh` aplica automaticamente (se `RESERVATION_MAP_MIGRATION_ON_START` ≠ `false`):

1. `backend/scripts/migration/reservation_map/20261218120000_reservation_map_date_range_index.sql`
2. `backend/scripts/migration/reservation_map/20261218140000_list_reservations_for_map_rpc.sql`

Não é necessário rodar `psql` manualmente após rebuild + redeploy da imagem.

Os arquivos em `supabase/migrations/` são a **fonte de verdade** no repositório; a cópia em `backend/scripts/migration/reservation_map/` entra na imagem Docker.

### Aplicação manual (Postgres externo, CI, ou sem redeploy)

```powershell
psql $env:DATABASE_URL -f "backend/scripts/migration/reservation_map/20261218120000_reservation_map_date_range_index.sql"
psql $env:DATABASE_URL -f "backend/scripts/migration/reservation_map/20261218140000_list_reservations_for_map_rpc.sql"
```

O frontend usa fallback automático para PostgREST se a função ainda não existir no banco.

## Cache Redis (Etapa C)

Com `REDIS_URL` configurado no backend:

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `PMS_MAP_RESERVATION_CACHE_ENABLED` | `true` | Desliga read-through |
| `PMS_MAP_RESERVATION_CACHE_TTL_SEC` | `120` | TTL de cada página (máx. 600) |
| `PMS_MAP_RESERVATION_CACHE_STATS` | — | `1` loga hits/misses |

Invalidação (`INCR` da versão por estabelecimento) em mutações via REST (`reservations`, `payments`, `web_checkin`, `rooms`, `reservation_service_fees`), check-in/out Nest, e fim de job de importação.

Respostas RPC incluem header `X-PMS-Map-Cache: hit|miss` (telemetria no cliente via `reservationMapPerf`).