import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { StaffIdentityService } from "../auth/staff-identity.service";
import { PrismaService } from "../prisma/prisma.service";
import { SchemaReadinessService } from "../prisma/schema-readiness.service";
import { stripeRequest } from "./stripe-client";

type BalanceTransaction = {
  id: string;
  amount: number;
  fee: number;
  net: number;
  currency: string;
  type: string;
  created: number;
  available_on?: number;
  description?: string | null;
  source?: string | { id?: string; payment_intent?: string | { id?: string } | null } | null;
  metadata?: Record<string, string>;
};

type BalanceList = { data: BalanceTransaction[]; has_more: boolean };

type StripeBalance = {
  available: Array<{ amount: number; currency: string }>;
  pending: Array<{ amount: number; currency: string }>;
};

const SYNC_LOOKBACK_DAYS = 120;
const PAGE_LIMIT = 100;

@Injectable()
export class StripeFinancialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: StaffIdentityService,
    private readonly schemaReadiness: SchemaReadinessService,
  ) {}

  async sync(
    authorization: string | undefined,
    establishmentId: string | undefined,
  ): Promise<{ status: number; body: unknown }> {
    const authError = await this.requireAuth(authorization, establishmentId);
    if (authError) return authError;

    const secretKey = await this.establishmentSecretKey(establishmentId!);
    if (!secretKey) {
      return { status: 400, body: { error: "Stripe não configurado ou chave secreta em falta" } };
    }

    await this.schemaReadiness.ensureStripeBalanceTransactions();

    const createdGte = Math.floor(Date.now() / 1000) - SYNC_LOOKBACK_DAYS * 24 * 60 * 60;
    let startingAfter: string | undefined;
    let synced = 0;
    let pages = 0;

    do {
      const query = new URLSearchParams({
        limit: String(PAGE_LIMIT),
        "created[gte]": String(createdGte),
      });
      if (startingAfter) query.set("starting_after", startingAfter);

      const page = await stripeRequest<BalanceList>(
        secretKey,
        "GET",
        `/balance_transactions?${query.toString()}`,
      );
      pages += 1;

      for (const row of page.data) {
        await this.upsertBalanceRow(establishmentId!, row);
        synced += 1;
      }

      const last = page.data[page.data.length - 1];
      startingAfter = page.has_more && last ? last.id : undefined;
    } while (startingAfter && pages < 50);

    return { status: 200, body: { synced, establishment_id: establishmentId } };
  }

  async summary(
    authorization: string | undefined,
    body: { establishment_id?: string; start_date?: string; end_date?: string },
  ): Promise<{ status: number; body: unknown }> {
    const establishmentId = body.establishment_id;
    const authError = await this.requireAuth(authorization, establishmentId);
    if (authError) return authError;

    await this.schemaReadiness.ensureStripeBalanceTransactions();

    const start = body.start_date ? new Date(`${body.start_date}T00:00:00.000Z`) : monthStart(new Date());
    const end = body.end_date ? new Date(`${body.end_date}T23:59:59.999Z`) : monthEnd(new Date());

    const rows = await this.prisma.stripe_balance_transactions.findMany({
      where: {
        establishment_id: establishmentId!,
        stripe_created: { gte: start, lte: end },
      },
      orderBy: { stripe_created: "desc" },
      take: 500,
    });

    let grossCents = 0;
    let feeCents = 0;
    let netCents = 0;
    let payoutCents = 0;

    for (const row of rows) {
      const type = row.type.toLowerCase();
      if (type === "payout" || type === "payout_cancel") {
        payoutCents += Number(row.net);
        continue;
      }
      if (type.includes("refund") || type === "adjustment") {
        grossCents += Number(row.amount);
        feeCents += Number(row.fee);
        netCents += Number(row.net);
        continue;
      }
      grossCents += Number(row.amount);
      feeCents += Number(row.fee);
      netCents += Number(row.net);
    }

    let balance: { available: number; pending: number; currency: string } | null = null;
    const secretKey = await this.establishmentSecretKey(establishmentId!);
    if (secretKey) {
      try {
        const bal = await stripeRequest<StripeBalance>(secretKey, "GET", "/balance");
        const avail = bal.available?.[0];
        const pend = bal.pending?.[0];
        balance = {
          available: avail?.amount ?? 0,
          pending: pend?.amount ?? 0,
          currency: (avail?.currency || pend?.currency || "brl").toUpperCase(),
        };
      } catch {
        balance = null;
      }
    }

    const lastSync = await this.prisma.stripe_balance_transactions.findFirst({
      where: { establishment_id: establishmentId! },
      orderBy: { updated_at: "desc" },
      select: { updated_at: true },
    });

    return {
      status: 200,
      body: {
        period: { start: start.toISOString(), end: end.toISOString() },
        totals: {
          gross_cents: grossCents,
          fee_cents: feeCents,
          net_cents: netCents,
          payout_cents: payoutCents,
        },
        balance,
        transactions: rows.map((r) => ({
          id: r.id,
          stripe_id: r.stripe_balance_transaction_id,
          type: r.type,
          amount_cents: Number(r.amount),
          fee_cents: Number(r.fee),
          net_cents: Number(r.net),
          currency: r.currency,
          description: r.description,
          reservation_id: r.reservation_id,
          stripe_created: r.stripe_created.toISOString(),
        })),
        last_synced_at: lastSync?.updated_at?.toISOString() ?? null,
      },
    };
  }

  /** Chamado pelo worker sem JWT. */
  async syncAllEstablishments(): Promise<{ synced_establishments: number; total_rows: number }> {
    await this.schemaReadiness.ensureStripeBalanceTransactions();

    const configs = await this.prisma.stripe_establishment_config.findMany({
      where: { is_enabled: true },
      select: { establishment_id: true },
    });
    let totalRows = 0;
    for (const cfg of configs) {
      const secretKey = await this.establishmentSecretKey(cfg.establishment_id);
      if (!secretKey) continue;
      const createdGte = Math.floor(Date.now() / 1000) - SYNC_LOOKBACK_DAYS * 24 * 60 * 60;
      let startingAfter: string | undefined;
      let pages = 0;
      do {
        const query = new URLSearchParams({
          limit: String(PAGE_LIMIT),
          "created[gte]": String(createdGte),
        });
        if (startingAfter) query.set("starting_after", startingAfter);
        const page = await stripeRequest<BalanceList>(
          secretKey,
          "GET",
          `/balance_transactions?${query.toString()}`,
        );
        pages += 1;
        for (const row of page.data) {
          await this.upsertBalanceRow(cfg.establishment_id, row);
          totalRows += 1;
        }
        const last = page.data[page.data.length - 1];
        startingAfter = page.has_more && last ? last.id : undefined;
      } while (startingAfter && pages < 20);
    }
    return { synced_establishments: configs.length, total_rows: totalRows };
  }

  private async requireAuth(authorization: string | undefined, establishmentId: string | undefined) {
    if (!authorization) return { status: 401, body: { error: "Autorização obrigatória" } };
    if (!establishmentId) return { status: 400, body: { error: "establishment_id é obrigatório" } };
    const userId = await this.identity.resolve(authorization);
    if (!userId) return { status: 401, body: { error: "Token inválido" } };
    return null;
  }

  private async establishmentSecretKey(establishmentId: string): Promise<string | null> {
    const config = await this.prisma.stripe_establishment_config.findFirst({
      where: { establishment_id: establishmentId, is_enabled: true },
    });
    if (!config) return null;
    const global = await this.prisma.stripe_global_config.findFirst({ select: { test_mode: true } });
    const testMode = global?.test_mode ?? true;
    return testMode ? config.test_secret_key : config.live_secret_key;
  }

  private async upsertBalanceRow(establishmentId: string, row: BalanceTransaction): Promise<void> {
    const sourceId = this.sourceId(row.source);
    const paymentIntentId = this.paymentIntentFromSource(row.source);

    let stripePaymentId: string | null = null;
    let reservationId: string | null = null;

    if (paymentIntentId) {
      const payment = await this.prisma.stripe_payments.findUnique({
        where: { stripe_payment_intent_id: paymentIntentId },
        select: { id: true, reservation_id: true },
      });
      if (payment) {
        stripePaymentId = payment.id;
        reservationId = payment.reservation_id;
      }
    }

    const metaEstablishment = row.metadata?.establishment_id;
    if (metaEstablishment && metaEstablishment !== establishmentId) {
      return;
    }

    const data: Prisma.stripe_balance_transactionsUpsertArgs["create"] = {
      establishment_id: establishmentId,
      stripe_balance_transaction_id: row.id,
      stripe_source_id: sourceId,
      type: row.type,
      amount: BigInt(row.amount),
      fee: BigInt(row.fee ?? 0),
      net: BigInt(row.net),
      currency: (row.currency || "brl").toLowerCase(),
      description: row.description ?? null,
      stripe_created: new Date(row.created * 1000),
      available_on: row.available_on ? new Date(row.available_on * 1000) : null,
      reservation_id: reservationId,
      stripe_payment_id: stripePaymentId,
      metadata: (row.metadata ?? {}) as Prisma.InputJsonValue,
    };

    await this.prisma.stripe_balance_transactions.upsert({
      where: { stripe_balance_transaction_id: row.id },
      create: data,
      update: {
        establishment_id: establishmentId,
        stripe_source_id: sourceId,
        type: row.type,
        amount: BigInt(row.amount),
        fee: BigInt(row.fee ?? 0),
        net: BigInt(row.net),
        currency: (row.currency || "brl").toLowerCase(),
        description: row.description ?? null,
        stripe_created: new Date(row.created * 1000),
        available_on: row.available_on ? new Date(row.available_on * 1000) : null,
        reservation_id: reservationId,
        stripe_payment_id: stripePaymentId,
        metadata: (row.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  private sourceId(source: BalanceTransaction["source"]): string | null {
    if (!source) return null;
    if (typeof source === "string") return source;
    return source.id ?? null;
  }

  private paymentIntentFromSource(source: BalanceTransaction["source"]): string | null {
    if (!source || typeof source === "string") {
      if (typeof source === "string" && source.startsWith("pi_")) return source;
      return null;
    }
    const pi = source.payment_intent;
    if (!pi) return null;
    if (typeof pi === "string") return pi;
    return pi.id ?? null;
  }
}

function monthStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function monthEnd(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 23, 59, 59, 999));
}