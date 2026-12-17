import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "./prisma.service";

const REGISTER_RECEIVABLE_SETTLEMENT_SIG =
  "public.register_receivable_settlement(uuid,numeric,date,text,text,text,text,uuid)";
const FINANCIAL_SETTLEMENTS_PHASE2_REL =
  "financial_ar_ap/20251118160000_financial_title_settlements_phase2.sql";

@Injectable()
export class SchemaReadinessService implements OnModuleInit {
  private readonly logger = new Logger(SchemaReadinessService.name);
  /** false quando public.companies (e resto do PMS) ainda nao existe — ex. Postgres novo no Dokploy. */
  schemaReady = false;
  publicTableCount = 0;

  constructor(private readonly prisma: PrismaService) {}

  /** Garante DDL do extrato Stripe (idempotente). Pode ser chamado antes de sync manual. */
  async ensureStripeBalanceTransactions(): Promise<void> {
    await this.applyStripeBalanceTransactionsTable();
  }

  /** RPCs/tabelas de quitação AR/AP (register_receivable_settlement). */
  async ensureFinancialTitleSettlements(): Promise<void> {
    await this.applyFinancialTitleSettlementsPhase2();
  }

  async onModuleInit(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRaw<
        { companies: string | null; table_count: bigint | number }[]
      >`
        SELECT to_regclass('public.companies')::text AS companies,
               (SELECT count(*) FROM information_schema.tables
                WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS table_count
      `;
      const row = rows[0];
      this.publicTableCount = Number(row?.table_count ?? 0);
      this.schemaReady = Boolean(row?.companies);
      if (!this.schemaReady) {
        this.logger.error(
          `Schema PMS incompleto (${this.publicTableCount} tabelas em public; falta companies/site_settings). ` +
            "Restaure pg_dump do Easypanel ou aplique migracoes SQL. " +
            "PRISMA_MIGRATE_ON_START nao cria o schema completo do PMS.",
        );
        return;
      }
      this.logger.log(`Schema PMS validado (public.companies presente; ${this.publicTableCount} tabelas).`);
      await this.applyIncrementalSiteSettingsColumns();
      await this.applyAutoCheckoutColumns();
      await this.applyPublicReservationServiceFeeToggleColumns();
      await this.applyPlatformCustomDomainsTable();
      await this.applyRoomCategoryPublicPricingPlanColumns();
      await this.applyPaymentsIsRefundColumn();
      await this.applyStripeBalanceTransactionsTable();
      await this.applyPaymentTypesInstallmentSalesFlag();
      await this.applyFinancialTitleSettlementsPhase2();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Validacao de schema falhou: ${message}`);
    }
  }

  /** DDL idempotente para colunas novas em site_settings (Data API valida information_schema). */
  private async applyIncrementalSiteSettingsColumns(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.site_settings
        ADD COLUMN IF NOT EXISTS web_checkin_public_base_url TEXT
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.site_settings
        ADD COLUMN IF NOT EXISTS storage_config JSONB DEFAULT '{"provider":"local"}'::jsonb
      `);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Não foi possível garantir colunas incrementais em site_settings (web_checkin_public_base_url / storage_config): ${message}`,
      );
    }
  }

  private async applyAutoCheckoutColumns(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.hotel_settings
        ADD COLUMN IF NOT EXISTS auto_checkout_enabled BOOLEAN NOT NULL DEFAULT false
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.hotel_settings
        ADD COLUMN IF NOT EXISTS auto_checkout_time TIME NOT NULL DEFAULT '12:00:00'::time
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.reservations
        ADD COLUMN IF NOT EXISTS auto_checkout_disabled BOOLEAN NOT NULL DEFAULT false
      `);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Não foi possível garantir colunas de check-out automático: ${message}`);
    }
  }

  /** Colunas em companies para toggles de taxa na página/motor público (Data API valida information_schema). */
  private async applyPublicReservationServiceFeeToggleColumns(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.companies
        ADD COLUMN IF NOT EXISTS public_reservation_cleaning_fee_enabled boolean NOT NULL DEFAULT false
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.companies
        ADD COLUMN IF NOT EXISTS public_reservation_parking_option_enabled boolean NOT NULL DEFAULT false
      `);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Não foi possível garantir colunas public_reservation_*_enabled em companies: ${message}`,
      );
    }
  }

  /** Override de planos 1/2 por categoria na página pública (Data API valida information_schema). */
  private async applyRoomCategoryPublicPricingPlanColumns(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.room_categories
        ADD COLUMN IF NOT EXISTS public_pricing_plan_1_inherit BOOLEAN DEFAULT true
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.room_categories
        ADD COLUMN IF NOT EXISTS public_pricing_plan_1_id UUID REFERENCES public.pricing_plans(id) ON DELETE SET NULL
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.room_categories
        ADD COLUMN IF NOT EXISTS public_pricing_plan_1_title TEXT
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.room_categories
        ADD COLUMN IF NOT EXISTS public_pricing_plan_2_inherit BOOLEAN DEFAULT true
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.room_categories
        ADD COLUMN IF NOT EXISTS public_pricing_plan_2_id UUID REFERENCES public.pricing_plans(id) ON DELETE SET NULL
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.room_categories
        ADD COLUMN IF NOT EXISTS public_pricing_plan_2_title TEXT
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_room_categories_public_pricing_plan_1_id
        ON public.room_categories(public_pricing_plan_1_id)
        WHERE public_pricing_plan_1_id IS NOT NULL
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_room_categories_public_pricing_plan_2_id
        ON public.room_categories(public_pricing_plan_2_id)
        WHERE public_pricing_plan_2_id IS NOT NULL
      `);
      this.logger.log(
        "Colunas room_categories.public_pricing_plan_*_inherit/id/title garantidas (exibição pública por categoria).",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Não foi possível garantir colunas public_pricing_plan_* em room_categories: ${message}`,
      );
    }
  }

  /** Marca lançamentos de estorno (Data API / SELECT explícito). */
  private async applyPaymentsIsRefundColumn(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.payments
        ADD COLUMN IF NOT EXISTS is_refund boolean NOT NULL DEFAULT false
      `);
      await this.prisma.$executeRawUnsafe(`
        UPDATE public.payments
        SET is_refund = true
        WHERE is_refund = false
          AND (
            notes ~* '^\\[REFUND'
            OR amount < 0
          )
      `);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Não foi possível garantir payments.is_refund: ${message}`);
    }
  }

  private async applyPaymentTypesInstallmentSalesFlag(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.payment_types
        ADD COLUMN IF NOT EXISTS show_installment_schedule_in_sales BOOLEAN NOT NULL DEFAULT false
      `);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Não foi possível garantir payment_types.show_installment_schedule_in_sales: ${message}`);
    }
  }

  private async applyStripeBalanceTransactionsTable(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS public.stripe_balance_transactions (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          establishment_id UUID NOT NULL REFERENCES public.establishments(id) ON DELETE CASCADE,
          stripe_balance_transaction_id TEXT NOT NULL,
          stripe_source_id TEXT,
          stripe_payout_id TEXT,
          reservation_id UUID REFERENCES public.reservations(id) ON DELETE SET NULL,
          stripe_payment_id UUID REFERENCES public.stripe_payments(id) ON DELETE SET NULL,
          type TEXT NOT NULL,
          amount BIGINT NOT NULL,
          fee BIGINT NOT NULL DEFAULT 0,
          net BIGINT NOT NULL,
          currency TEXT NOT NULL DEFAULT 'brl',
          description TEXT,
          stripe_created TIMESTAMPTZ NOT NULL,
          available_on TIMESTAMPTZ,
          metadata JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT stripe_balance_transactions_stripe_id_unique UNIQUE (stripe_balance_transaction_id)
        )
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_establishment
        ON public.stripe_balance_transactions(establishment_id)
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_created
        ON public.stripe_balance_transactions(stripe_created)
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_reservation
        ON public.stripe_balance_transactions(reservation_id)
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_type
        ON public.stripe_balance_transactions(type)
      `);
      await this.prisma.$executeRawUnsafe(`
        ALTER TABLE public.stripe_balance_transactions ENABLE ROW LEVEL SECURITY
      `);
      await this.prisma.$executeRawUnsafe(`
        DROP POLICY IF EXISTS "Users can read stripe balance transactions" ON public.stripe_balance_transactions
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE POLICY "Users can read stripe balance transactions"
        ON public.stripe_balance_transactions FOR SELECT
        TO authenticated
        USING (
          establishment_id IN (
            SELECT establishment_id FROM public.employees
            WHERE user_id = auth.uid()
          )
        )
      `);
      await this.prisma.$executeRawUnsafe(`
        DROP TRIGGER IF EXISTS update_stripe_balance_transactions_updated_at ON public.stripe_balance_transactions
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE TRIGGER update_stripe_balance_transactions_updated_at
        BEFORE UPDATE ON public.stripe_balance_transactions
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()
      `);
      this.logger.log("Tabela stripe_balance_transactions garantida (extrato financeiro Stripe).");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Não foi possível garantir tabela stripe_balance_transactions: ${message}`);
    }
  }

  private resolvePrintDatabaseUrlScript(): string | null {
    const candidates = [
      join(process.cwd(), "scripts/print-database-url-libpq.mjs"),
      join(process.cwd(), "backend/scripts/print-database-url-libpq.mjs"),
      join(__dirname, "..", "..", "scripts/print-database-url-libpq.mjs"),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  private resolvePsqlDatabaseUrl(databaseUrl: string): string {
    const script = this.resolvePrintDatabaseUrlScript();
    if (!script) return databaseUrl;
    const result = spawnSync("node", [script], {
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      maxBuffer: 1024 * 1024,
    });
    const normalized = result.stdout?.trim();
    if (result.status === 0 && normalized) return normalized;
    return databaseUrl;
  }

  private resolveMigrationFile(relativePath: string): string | null {
    const candidates = [
      join(process.cwd(), "scripts/migration", relativePath),
      join(process.cwd(), "backend/scripts/migration", relativePath),
      join(__dirname, "..", "..", "scripts/migration", relativePath),
      join(__dirname, "..", "..", "..", "scripts/migration", relativePath),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  private async hasRegisterReceivableSettlementRpc(): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT to_regprocedure(${REGISTER_RECEIVABLE_SETTLEMENT_SIG}) IS NOT NULL AS ok
    `;
    return rows[0]?.ok === true;
  }

  private async applyFinancialTitleSettlementsPhase2(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      if (await this.hasRegisterReceivableSettlementRpc()) return;

      const filePath = this.resolveMigrationFile(FINANCIAL_SETTLEMENTS_PHASE2_REL);
      if (!filePath) {
        this.logger.warn(
          `RPC register_receivable_settlement ausente e migração ${FINANCIAL_SETTLEMENTS_PHASE2_REL} não encontrada no disco.`,
        );
        return;
      }

      const databaseUrl = process.env.DATABASE_URL?.trim();
      if (!databaseUrl) {
        this.logger.warn("DATABASE_URL ausente — não foi possível aplicar quitações AR/AP.");
        return;
      }

      const psqlUrl = this.resolvePsqlDatabaseUrl(databaseUrl);

      this.logger.warn(
        `RPC register_receivable_settlement ausente — aplicando ${FINANCIAL_SETTLEMENTS_PHASE2_REL} via psql.`,
      );
      const result = spawnSync("psql", [psqlUrl, "-v", "ON_ERROR_STOP=1", "-f", filePath], {
        encoding: "utf8",
        maxBuffer: 12 * 1024 * 1024,
      });
      if (result.stdout?.trim()) this.logger.log(result.stdout.trim());
      if (result.stderr?.trim()) this.logger.warn(result.stderr.trim());
      if (result.status !== 0) {
        throw new Error(`psql saiu com código ${result.status ?? "desconhecido"}`);
      }

      if (await this.hasRegisterReceivableSettlementRpc()) {
        this.logger.log("Quitações AR/AP (financial_title_settlements phase2) garantidas.");
      } else {
        throw new Error("register_receivable_settlement ainda ausente após migração phase2");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Não foi possível garantir register_receivable_settlement: ${message}`);
    }
  }

  private async applyPlatformCustomDomainsTable(): Promise<void> {
    if (!this.schemaReady) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS public.platform_custom_domains (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          hostname TEXT NOT NULL,
          company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
          service_type TEXT NOT NULL DEFAULT 'web_checkin',
          status TEXT NOT NULL DEFAULT 'pending_dns',
          verification_token TEXT NOT NULL,
          ownership_verified_at TIMESTAMPTZ,
          dns_last_checked_at TIMESTAMPTZ,
          dns_status TEXT,
          ssl_status TEXT,
          ssl_expires_at TIMESTAMPTZ,
          last_error TEXT,
          infra_cname_target TEXT,
          infra_a_target TEXT,
          verification_history JSONB DEFAULT '[]'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          CONSTRAINT platform_custom_domains_hostname_unique UNIQUE (hostname)
        )
      `);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Não foi possível garantir tabela platform_custom_domains: ${message}`);
    }
  }
}