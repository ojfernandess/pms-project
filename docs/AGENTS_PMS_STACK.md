# Guia para agentes — stack do PMS (sem Supabase em produção)

Este documento é a **fonte de verdade operacional** para assistentes de IA e desenvolvedores. Leia antes de sugerir deploy, migrações, auth ou integrações.

## Resumo

| Área | Produção atual | **Não usar** em produção |
|------|----------------|---------------------------|
| Banco de dados | **PostgreSQL** do deploy (`DATABASE_URL` — Easypanel, Dokploy, Docker) | Supabase Postgres, `supabase db push`, SQL Editor do Supabase |
| API / REST / RPC | **NestJS** (`myapi.*` / `backend:3000`) + `DataService` (`/rest`) | Supabase PostgREST, Edge Functions como runtime |
| Auth | **JWT** do backend (`JWT_SECRET`) | Supabase Auth |
| Storage | **Minio / local** (`STORAGE_*` no backend) | Supabase Storage |
| Filas / CRM / workers | **Redis + BullMQ** (`pms-worker`) | Supabase cron para lógica nova |
| Frontend | SPA → `VITE_PMS_API_URL` / `resolvePmsApiUrl()` | Assumir que `supabase.rpc()` fala com a nuvem Supabase |

O repositório **ainda contém** pastas `supabase/migrations` e `supabase/functions` como **espelho histórico e scripts SQL versionados**. O ambiente em execução **não depende** do projeto Supabase.

---

## Frontend: pacote `@supabase/supabase-js`

O import `import { supabase } from "@/integrations/supabase/client"` é um **cliente compatível com a API Nest** (`createNestSupabase`), não o SDK ligado ao projeto Supabase.cloud.

- Chamadas `.from()`, `.rpc()`, `.auth` são encaminhadas para **`PMS_API_URL` / `myapi.*`** quando configurado.
- Ao debugar, verifique `runtime-config.js`, `VITE_PMS_API_URL` e [API_MODE_B_MYAPI.md](./API_MODE_B_MYAPI.md).
- Erros do tipo `Função não disponível: …` → RPC ausente em `backend/src/data/data.service.ts` (`RPCS`) **ou** função SQL não aplicada no Postgres.

---

## Banco de dados: como aplicar DDL/SQL

1. **Identifique o script** — em geral:
   - `supabase/migrations/<timestamp>_*.sql` (canônico no git), e/ou
   - `backend/scripts/migration/<módulo>/` (cópias para apply manual, ex.: `reserva_faturada/`).

2. **Aplique no Postgres de `DATABASE_URL`** (mesmo banco do backend/worker), **uma vez por ambiente**:

   **Linux / macOS / WSL (`psql`):**

   ```bash
   cd backend
   export DATABASE_URL="postgresql://USER:PASS@HOST:5432/DBNAME"
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migration/reserva_faturada/20261208210000_sync_company_receivable_on_billed_reservation.sql
   ```

   **Windows (PowerShell, sem `psql`) — a partir de `backend/` com `pg` instalado:**

   ```powershell
   foreach ($l in Get-Content ".env") {
     if ($l -match '^DATABASE_URL=(.+)$') { $env:DATABASE_URL = $matches[1].Trim('"') }
   }
   node -e "const fs=require('fs');const pg=require('pg');const p=process.argv[1];const sql=fs.readFileSync(p,'utf8');(async()=>{const c=new pg.Client({connectionString:process.env.DATABASE_URL});await c.connect();await c.query(sql);await c.end();console.log('OK',p);})().catch(e=>{console.error(e.message);process.exit(1);});" `
     "scripts/migration/reserva_faturada/20261208210000_sync_company_receivable_on_billed_reservation.sql"
   ```

3. **Scripts em lote** (quando existirem): ex. `backend/scripts/migration/apply-reserva-faturada.sh`, `apply-crm.sh` — exigem `psql` e `DATABASE_URL`. Atualize a lista de ficheiros no `.sh` quando adicionar migrations novas.

4. **Prisma**: `PRISMA_MIGRATE_ON_START` no deploy; não substitui RPCs SQL grandes em `supabase/migrations/`.

5. **Nunca** instruir o utilizador a “abrir o Supabase Dashboard” ou `supabase link` / `supabase db push` como passo de produção.

---

## Variáveis críticas (backend)

Ver `backend/.env.example`:

- `DATABASE_URL` — Postgres **do PMS** (host interno do compose ou managed PG).
- `REDIS_URL` — filas (CRM, import, infra sync).
- `JWT_SECRET`, `CORS_ORIGINS`, `PUBLIC_APP_URL`
- `SUPABASE_URL` / `SUPABASE_ANON_KEY` — **vazios** em produção pós-cutover; import legado só com `APP_IMPORT_SUPABASE_*` pontual.

Cutover e baseline: [migration/easypanel-postgres-cutover.md](./migration/easypanel-postgres-cutover.md), [migration/postgres-production-baseline.md](./migration/postgres-production-baseline.md).

---

## Deploy

- [DEPLOY_EASYPANEL.md](./DEPLOY_EASYPANEL.md), `deploy/dokploy/`
- Frontend: rebuild após mudar `VITE_*` / `runtime-config.js`.
- Backend + **worker** devem partilhar o mesmo `DATABASE_URL` e Redis.

Módulos com guias de apply manual:

- CRM: `backend/scripts/migration/APLICAR_CRM.md`
- Financeiro AR/AP: `backend/scripts/migration/APLICAR_FINANCIAL_AR_AP.md`
- Reserva faturada: `backend/scripts/migration/APLICAR_RESERVA_FATURADA.md`

---

## Checklist rápido para agentes

Ao corrigir bug de SQL/RPC em produção:

1. Corrigir/criar migration em `supabase/migrations/` (+ cópia em `backend/scripts/migration/` se o módulo usar pasta dedicada).
2. Garantir RPC na allowlist `backend/src/data/data.service.ts` se o front chamar `.rpc()`.
3. Documentar apply manual (path do `.sql`), **não** Supabase CLI.
4. Commit na branch acordada (ex. `PMS-Backend`); deploy backend se só SQL, ou front+back conforme alterações.
5. Verificar função: `SELECT routine_name FROM information_schema.routines WHERE routine_schema = 'public' AND routine_name = '...';`

Ao investigar dados vazios no CRM/financeiro:

- Confirmar migrations Reserva Faturada `20261208130000` … `20261208210000` aplicadas no **`DATABASE_URL` real** do ambiente.
- Confirmar cliente Nest a apontar para o mesmo banco que foi migrado.

---

## Segurança

- Não commitar `.env`, `DATABASE_URL`, dumps com dados reais.
- Não colar credenciais de produção em chat ou PR.
- Rotacionar segredos se expostos acidentalmente.

---

*Última atualização: alinhado ao cutover Postgres + API Nest (`myapi`). Se o produto voltar a hospedar PG na Supabase, este doc deve ser revisto explicitamente.*