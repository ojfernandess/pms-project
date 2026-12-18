# Auditoria — Mapa de Reservas (StayOS PMS)

**Data:** 2025-12-18 · **Branch:** PMS-Backend  
**Escopo:** Etapa 1 (diagnóstico) + quick wins estruturais (consulta, UX de carga, índice, cache cliente).

---

## Resumo executivo

A lentidão e a sensação de **mapa vazio** em períodos históricos **não** vêm principalmente de “carregar todas as reservas da propriedade”. O mapa **já filtra por sobreposição de datas** no PostgREST. Os gargalos reais são:

1. **UX:** a query de reservas não expõe `isFetching` / `isError`; durante a carga o grid renderiza com `reservations = []` → parece vazio.
2. **Troca de período:** sem `placeholderData` (dados anteriores), a lista zera a cada mudança de `queryKey`.
3. **Sem `AbortSignal`:** requisições lentas de um período antigo podem competir com a nova (React Query descarta resultado se a key mudou, mas o trabalho de rede/DB continua).
4. **Payload e joins:** `RESERVATION_MAP_SELECT` já é enxuto; categorias/quartos ainda usam `*` + logs `console.log` por quarto.
5. **Índice DB:** existe `establishment_id` e `checkin_date` separados; falta índice composto alinhado ao filtro `establishment + checkin/checkout + status != cancelled`.
6. **Refetch agressivo:** `refetchInterval: 10s` + realtime debounced → picos após importação em massa.
7. **Renderização:** componente monolítico (~5k linhas), **todas** as linhas de UH no DOM; virtualização é ganho futuro, alto risco para DnD.

Regras de negócio (check-in inclusivo, check-out exclusivo, overbooking, drag) **inalteradas** nesta entrega.

---

## 1. Fluxo frontend → backend

| Etapa | Implementação |
|--------|----------------|
| Componente | `ReservationCalendarMap.tsx` |
| Cliente HTTP | `supabase` → `VITE_PMS_API_URL` (Nest/PostgREST), não Supabase Cloud |
| Reservas | `GET` style: `.from("reservations").select(RESERVATION_MAP_SELECT)` com filtros |
| Quartos/categorias | Query `occupancy_map_rooms` → `rooms` + `room_categories` + `buildings` |
| Manutenção | `maintenance_tickets` (status aberto, sem filtro de data no DB — filtro no cliente) |
| Tarifário visual | `useRateSystem({ dateRange })` alinhado ao período visível |
| Realtime | `useEstablishmentReservationRealtime` → debounce 1,2s → `invalidateReservationViews` |

**Endpoints:** não há RPC dedicado ao mapa; usa API REST compatível Supabase (`/rest/v1/reservations`).

---

## 2. Filtro de datas (sobreposição)

Período visível: `visibleDates` = dia anterior a `startDate` até `startDate + viewDays - 1`.

Consulta atual (equivalente SQL):

```text
establishment_id = :id
AND status <> 'cancelled'
AND checkout_date >= :start
AND checkin_date <= :end
```

Isso cobre reservas que atravessam o intervalo. **Paginação:** `range` de 2000 em 2000 até esgotar (sem teto artificial de 1000).

**Períodos históricos lentos:** mesmo com filtro correto, muitas reservas podem intersectar um mês (hotel cheio + histórico); o custo é proporcional ao **volume no intervalo**, não ao total da propriedade. A demora percebida como “vazio” é majoritariamente **falta de estado de carregamento**.

---

## 3. N+1 e relacionamentos

- **Reservas:** um único select com embeds (`room_categories`, `pricing_plans`, `web_checkin`, `reservation_service_fees`) — **sem N+1** na listagem.
- **Quartos:** uma query; categorias outra — OK.
- **Pagamentos realtime:** evento em `payments` pode disparar `select` por `reservation_id` — pontual, não no load inicial do mapa.
- **Lista de reservas (aba tabela):** `useReservations` com select mais pesado — **desligada** na aba mapa (`listQueryEnabled`).

---

## 4. Índices existentes (reservations)

- `idx_reservations_establishment_id`
- `idx_reservations_checkin_date`
- `idx_reservations_status`
- `idx_reservations_room_active_stay_dates` (parcial: confirmed/checkedin, sem cancel)

**Lacuna:** nenhum índice composto `(establishment_id, checkin_date, checkout_date)` para o padrão do mapa com exclusão de canceladas.

---

## 5. Cache

| Camada | Situação |
|--------|----------|
| React Query | `queryKey` inclui estabelecimento + início/fim do período visível |
| Redis backend | Não usado para leitura do mapa nesta entrega (invalidação cross-módulo complexa) |
| Realtime | Invalida queries ativas; após importação causa rajada de refetch |

**Entrega:** `staleTime` por período, `placeholderData: keepPreviousData`, telemetria cliente (`reservationMapPerf`).

---

## 6. Importação em massa

- BullMQ / debounce no import já reduz refetch por linha.
- Realtime ainda dispara `refreshReservationQueries` — debounced 1,2s.
- Índice composto melhora INSERT+SELECT pós-import.

---

## 7. Melhorias implementadas nesta entrega

| Item | Arquivo |
|------|---------|
| Fetch paginado + AbortSignal + telemetria | `src/lib/reservationMapQuery.ts` |
| Métricas leves (sessionStorage) | `src/lib/reservationMapPerf.ts` |
| Estados de carga / erro / vazio | `ReservationCalendarMap.tsx` |
| `keepPreviousData`, staleTime, refetch intervalo inteligente | `ReservationCalendarMap.tsx` |
| Select enxuto de quartos | `ReservationCalendarMap.tsx` |
| Remoção de logs por quarto no load | `ReservationCalendarMap.tsx` |
| Índice composto mapa | `supabase/migrations/20261218120000_reservation_map_date_range_index.sql` |
| Filtro request aborted (logs backend) | `all-exceptions.filter.ts` (entrega anterior) |
| Manutenção por período + índice de posições + skeleton | etapa 2 — ver §8 |
| `maintenanceTicketOverlapsMapRange` | `src/lib/maintenanceTicketPeriod.ts` |

---

## 8. Roadmap

| Prioridade | Item | Status |
|------------|------|--------|
| P3 | Filtrar `maintenance_tickets` por overlap (SQL + filtro cliente) | **Feito** (etapa 2) |
| P3 | Memoização de posições / lista visível por quarto | **Feito** (`reservationMapVisibleIndex.ts`) |
| P3 | `content-visibility` nas linhas de categoria/quarto | **Feito** (paint off-screen) |
| P5 | Skeleton sobre a grade durante carga inicial do período | **Feito** |
| P1 | Virtualização de linhas (`@tanstack/react-virtual`) | **Feito** (≥48 linhas; pausa no drag/resize) |
| P2 | RPC `list_reservations_for_map` no Postgres | **Feito** (fallback REST se migração pendente) |
| P2 | Cache Redis read-through por `(establishment, start, end)` | **Feito** (`ReservationMapCacheService`) |

---

## 9. Metas de teste (homologação)

Medir com `window.__pmsReservationMapPerf` (dev) ou ring em sessionStorage:

| Cenário | Métrica alvo (engenharia) |
|---------|---------------------------|
| 1ª carga 30 dias, 500 reservas no intervalo | Grid utilizável ≤ 2s (rede estável) |
| Voltar a período já visitado | ≤ 1s (cache `staleTime`) |
| Navegar jan → fev rápido | Dados de jan não substituem fev |
| 5000+ reservas no intervalo | Sem omitir reservas (paginação 2k); pode exceder 2s → RPC/índice/virtualização |

---

## 10. Compatibilidade

Nenhuma alteração em: regras de disponibilidade, overbooking, tarifas, drag-and-drop, permissões, integrações OTA, contratos REST dos demais módulos.

---

## Arquivos modificados (esta entrega)

Ver commits em `PMS-Backend` após `17b7aa3`.