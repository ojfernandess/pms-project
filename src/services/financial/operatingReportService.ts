import { supabase } from "@/integrations/supabase/client";
import {
  computeBillingAnalyticRows,
  computeDailySalesResult,
  computeEstablishmentReportRows,
  computeMonthlySalesBillingTable,
  computeOccupancyTotals,
  computePeriodReport,
  computeSalesAnalyticRows,
  dailyLineLabels,
  maintenanceTicketsToNightBlocks,
  mergeNightBlocks,
  occupancyPct,
  occupancyRate,
  previousThreeCalendarMonths,
  previousYearRange,
  rankMonthsByGross,
  toDateOnly,
  yoyChange,
  type BillingMode,
  type CleaningFeeReportMode,
  type GroupBy,
  type MetricTotals,
  type MonthRank,
  type AnalyticReservation,
  type BillingAnalyticRow,
  type EstablishmentReportRow,
  type LodgingUnitSnapshot,
  type MonthlySalesBillingRow,
  type NormalizedReservation,
  type OccupancyNightBlock,
  type OccupancyTotals,
  type PeriodReport,
  type SalesAnalyticRow,
  adr,
  formatSalesChannelDisplay,
} from "@/lib/financial/operatingReportEngine";
import {
  allocateStripeFeesToPmsPayments,
  extractStripePaymentIntentId,
  isStripePmsPayment,
  isStripePmsPayment,
  resolvePaymentProcessingFee,
  stripeBalanceFeeToCurrency,
} from "@/lib/financial/stripeSalesBillingFees";
import {
  buildInstallmentSalesDisplay,
  computeDirectCounterReceiptDates,
  formatReceiptDatesLabel,
  pickPrimaryExpectedReceiptDate,
  type PaymentReceiptRow,
} from "@/lib/financial/paymentReceiptForecast";
import { PARKING_FEE_KIND } from "@/lib/parkingFeeConfig";
import {
  parseHotelOtaFinancialSettings,
  resolveOtaCommissionPct,
  resolveOtaPartnerCarrierId,
  type HotelOtaFinancialSettings,
} from "@/lib/financial/otaFinancialConfig";
import { computeOtaExpectedReceiptDate, resolveReservationOtaPartner } from "@/lib/financial/otaPayoutForecast";

const RESERVATION_SELECT = `
  id,
  establishment_id,
  reservation_code,
  identification_number,
  guest_name,
  status,
  cancelled_at,
  checkin_date,
  checkout_date,
  checkin_time,
  checkout_time,
  created_at,
  total_amount,
  paid_amount,
  payment_status,
  channel,
  room_id,
  category_id,
  pricing_plans(code, name, plan_type),
  guest:clients!guest_id(full_name),
  client:clients!client_id(full_name),
  reservation_service_fees(
    amount,
    quantity,
    service_fees(service_kind)
  )
`;

type RawReservation = {
  id: string;
  establishment_id: string;
  reservation_code?: string;
  identification_number?: number | string | null;
  guest_name?: string | null;
  status: string;
  cancelled_at: string | null;
  checkin_date: string;
  checkout_date: string;
  checkin_time?: string | null;
  checkout_time?: string | null;
  created_at: string;
  total_amount: number;
  paid_amount: number;
  payment_status: string;
  channel: string | null;
  room_id: string | null;
  category_id: string | null;
  pricing_plans?: { code?: string | null; name?: string | null; plan_type?: string | null } | null;
  guest?: { full_name?: string | null } | null;
  client?: { full_name?: string | null } | null;
  reservation_service_fees?: Array<{
    amount?: number;
    quantity?: number;
    service_fees?: { service_kind?: string | null } | null;
  }>;
};

async function fetchAllRows<T>(build: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const page = 1000;
  const all: T[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await build(from, from + page - 1);
    if (error) throw new Error(error.message);
    const chunk = data || [];
    all.push(...chunk);
    if (chunk.length < page) break;
    from += page;
  }
  return all;
}

function serviceFeesTotal(fees?: Array<{ amount?: number; quantity?: number }>): number {
  return (fees || []).reduce((sum, f) => sum + Number(f.amount || 0) * Number(f.quantity ?? 1), 0);
}

function cleaningFeesTotal(
  fees?: Array<{
    amount?: number;
    quantity?: number;
    service_fees?: { service_kind?: string | null } | null;
  }>,
): number {
  return (fees || [])
    .filter((f) => String(f.service_fees?.service_kind || "") === "cleaning_fee")
    .reduce((sum, f) => sum + Number(f.amount || 0) * Number(f.quantity ?? 1), 0);
}

function parkingFeesTotal(
  fees?: Array<{
    amount?: number;
    quantity?: number;
    service_fees?: { service_kind?: string | null } | null;
  }>,
): number {
  return (fees || [])
    .filter((f) => String(f.service_fees?.service_kind || "") === PARKING_FEE_KIND)
    .reduce((sum, f) => sum + Number(f.amount || 0) * Number(f.quantity ?? 1), 0);
}

function isLodgingUnit(room: {
  exclude_from_billing?: boolean | null;
  hide_from_map?: boolean | null;
  is_blocked?: boolean | null;
  category_type?: string | null;
}): boolean {
  if (room.exclude_from_billing) return false;
  if (room.hide_from_map) return false;
  if (room.is_blocked) return false;
  const type = String(room.category_type || "").toLowerCase();
  if (type.includes("comum") || type.includes("common_area") || type === "common") return false;
  return true;
}

function matchChannelCommission(
  reservation: RawReservation,
  otaByReservation: Map<string, number>,
  channels: Array<{ name?: string | null; commission_rate?: number | null }>,
): number {
  const fromOta = otaByReservation.get(reservation.id);
  if (fromOta != null) return Number(fromOta) || 0;
  const ch = String(reservation.channel || "").trim().toLowerCase();
  if (!ch || ch === "direct" || ch === "direto" || ch === "balcão" || ch === "balcao") return 0;
  const found = channels.find((c) => String(c.name || "").trim().toLowerCase() === ch);
  return Number(found?.commission_rate) || 0;
}

async function loadReservationsOverlapping(
  establishmentIds: string[],
  startDate: string,
  endDate: string,
): Promise<RawReservation[]> {
  if (!establishmentIds.length) return [];
  const unique = new Map<string, RawReservation>();

  const createdRows = await fetchAllRows<RawReservation>(async (from, to) => {
    const { data, error } = await supabase
      .from("reservations")
      .select(RESERVATION_SELECT)
      .in("establishment_id", establishmentIds)
      .gte("created_at", `${startDate}T00:00:00`)
      .lte("created_at", `${endDate}T23:59:59.999`)
      .range(from, to);
    if (error) return { data: null, error };
    return { data: (data || []) as RawReservation[], error: null };
  });
  for (const row of createdRows) unique.set(row.id, row);

  const overlapRows = await fetchAllRows<RawReservation>(async (from, to) => {
    const { data, error } = await supabase
      .from("reservations")
      .select(RESERVATION_SELECT)
      .in("establishment_id", establishmentIds)
      .lte("checkin_date", endDate)
      .gt("checkout_date", startDate)
      .range(from, to);
    if (error) return { data: null, error };
    return { data: (data || []) as RawReservation[], error: null };
  });
  for (const row of overlapRows) unique.set(row.id, row);

  return [...unique.values()];
}

const PAYMENT_SELECT =
  "id, reservation_id, amount, payment_date, establishment_id, payment_method, installments, payment_type_id, carrier_id, notes, payment_types(card_fee, installments_2_6_fee, installments_7_12_fee, payment_days, show_installment_schedule_in_sales, payment_method), payment_carriers(code, description)";

async function loadStripeFeeMaps(reservationIds: string[]) {
  const feeByIntent = new Map<string, number>();
  const feeByReservation = new Map<string, number>();
  const intentByStripePaymentId = new Map<string, string>();

  if (!reservationIds.length) {
    return { feeByIntent, feeByReservation };
  }

  const stripePayments: Array<{
    id: string;
    reservation_id: string | null;
    stripe_payment_intent_id: string;
  }> = [];

  for (let i = 0; i < reservationIds.length; i += 200) {
    const chunk = reservationIds.slice(i, i + 200);
    const { data, error } = await supabase
      .from("stripe_payments")
      .select("id, reservation_id, stripe_payment_intent_id")
      .in("reservation_id", chunk)
      .in("status", ["succeeded", "partially_refunded", "refunded"]);
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      stripePayments.push(row as typeof stripePayments[number]);
      if (row.id && row.stripe_payment_intent_id) {
        intentByStripePaymentId.set(String(row.id), String(row.stripe_payment_intent_id));
      }
    }
  }

  for (let i = 0; i < reservationIds.length; i += 200) {
    const chunk = reservationIds.slice(i, i + 200);
    const { data, error } = await supabase
      .from("stripe_balance_transactions")
      .select("fee, stripe_payment_id, stripe_source_id, reservation_id")
      .in("reservation_id", chunk);
    if (error) {
      if (/stripe_balance_transactions|does not exist|não encontrada/i.test(error.message)) {
        break;
      }
      throw new Error(error.message);
    }
    for (const row of data || []) {
      const fee = stripeBalanceFeeToCurrency((row as { fee?: number | string }).fee);
      if (!(fee > 0)) continue;
      const rid = String((row as { reservation_id?: string }).reservation_id || "");
      if (rid) feeByReservation.set(rid, (feeByReservation.get(rid) || 0) + fee);

      const spId = String((row as { stripe_payment_id?: string }).stripe_payment_id || "");
      const intent =
        (spId ? intentByStripePaymentId.get(spId) : undefined) ||
        (() => {
          const source = String((row as { stripe_source_id?: string }).stripe_source_id || "");
          return source.startsWith("pi_") ? source : null;
        })();
      if (intent) feeByIntent.set(intent, (feeByIntent.get(intent) || 0) + fee);
    }
  }

  return { feeByIntent, feeByReservation };
}

function buildStripeFeeByPmsPaymentId(
  payments: any[],
  refundedByPayment: Map<string, number>,
  feeByIntent: Map<string, number>,
  feeByReservation: Map<string, number>,
): Map<string, number> {
  const byPaymentId = new Map<string, number>();
  const stripeByReservation = new Map<
    string,
    Array<{ id: string; net: number; intentId: string | null }>
  >();

  for (const p of payments) {
    if (!isStripePmsPayment(p)) continue;
    const rid = String(p.reservation_id || "");
    if (!rid) continue;
    const net = Number(p.amount || 0) - (refundedByPayment.get(p.id) || 0);
    const list = stripeByReservation.get(rid) || [];
    list.push({
      id: String(p.id),
      net,
      intentId: extractStripePaymentIntentId(p.notes),
    });
    stripeByReservation.set(rid, list);
  }

  for (const [rid, rows] of stripeByReservation) {
    const allocated = allocateStripeFeesToPmsPayments(
      rows,
      feeByIntent,
      feeByReservation.get(rid) || 0,
    );
    for (const [paymentId, fee] of allocated) {
      byPaymentId.set(paymentId, fee);
    }
  }

  return byPaymentId;
}

async function loadPaymentsAndRefunds(
  reservationIds: string[],
  establishmentIds: string[],
  extraPaymentStart?: string,
  extraPaymentEnd?: string,
) {
  const netByReservation = new Map<string, number>();
  const carrierFeesByReservation = new Map<string, number>();
  const firstPaymentByReservation = new Map<string, string>();
  const carrierLabelByReservation = new Map<string, string>();
  const carrierNetAmountByReservation = new Map<string, number>();
  const stripePaymentNetByReservation = new Map<string, number>();
  const extraReservationIds: string[] = [];

  const payments: any[] = [];

  if (reservationIds.length) {
    for (let i = 0; i < reservationIds.length; i += 200) {
      const chunk = reservationIds.slice(i, i + 200);
      const { data, error } = await supabase
        .from("payments")
        .select(PAYMENT_SELECT)
        .in("reservation_id", chunk);
      if (error) throw new Error(error.message);
      payments.push(...(data || []));
    }
  }

  if (extraPaymentStart && extraPaymentEnd && establishmentIds.length) {
    const { data, error } = await supabase
      .from("payments")
      .select(PAYMENT_SELECT)
      .in("establishment_id", establishmentIds)
      .gte("payment_date", `${extraPaymentStart}T00:00:00`)
      .lte("payment_date", `${extraPaymentEnd}T23:59:59.999`);
    if (error) throw new Error(error.message);
    const known = new Set(payments.map((p) => p.id));
    for (const p of data || []) {
      if (!known.has((p as any).id)) payments.push(p);
    }
  }

  const paymentIds = payments.map((p) => p.id).filter(Boolean);
  const refundedByPayment = new Map<string, number>();
  for (let i = 0; i < paymentIds.length; i += 200) {
    const chunk = paymentIds.slice(i, i + 200);
    const { data: refunds, error: refError } = await supabase
      .from("financial_refunds")
      .select("payment_id, amount, status")
      .in("payment_id", chunk)
      .in("status", ["processed", "approved"]);
    if (refError) break;
    for (const r of refunds || []) {
      const pid = String((r as any).payment_id || "");
      refundedByPayment.set(pid, (refundedByPayment.get(pid) || 0) + Number((r as any).amount || 0));
    }
  }

  const allReservationIdsForStripe = [...new Set([
    ...reservationIds,
    ...payments.map((p) => String(p.reservation_id || "")).filter(Boolean),
  ])];
  const { feeByIntent, feeByReservation } = await loadStripeFeeMaps(allReservationIdsForStripe);
  const stripeFeeByPaymentId = buildStripeFeeByPmsPaymentId(
    payments,
    refundedByPayment,
    feeByIntent,
    feeByReservation,
  );

  const knownReservations = new Set(reservationIds);
  for (const p of payments) {
    const rid = String(p.reservation_id || "");
    if (!rid) continue;
    const pd = toDateOnly(p.payment_date);
    if (!knownReservations.has(rid)) {
      if (extraPaymentStart && extraPaymentEnd && pd >= extraPaymentStart && pd <= extraPaymentEnd) {
        extraReservationIds.push(rid);
      } else {
        continue;
      }
    }
    const net = Number(p.amount || 0) - (refundedByPayment.get(p.id) || 0);
    netByReservation.set(rid, (netByReservation.get(rid) || 0) + net);
    const fee = resolvePaymentProcessingFee(p, net, stripeFeeByPaymentId);
    if (fee > 0) {
      carrierFeesByReservation.set(rid, (carrierFeesByReservation.get(rid) || 0) + fee);
    }
    if (isStripePmsPayment(p) && net > 0) {
      const stripeNet = Math.max(0, net - fee);
      stripePaymentNetByReservation.set(
        rid,
        (stripePaymentNetByReservation.get(rid) || 0) + stripeNet,
      );
    }
    if (pd && net > 0) {
      const prev = firstPaymentByReservation.get(rid);
      if (!prev || pd < prev) firstPaymentByReservation.set(rid, pd);
    }
  }

  for (const p of payments) {
    const rid = String(p.reservation_id || "");
    if (!rid) continue;
    const net = Number(p.amount || 0) - (refundedByPayment.get(p.id) || 0);
    if (net <= 0) continue;
    const prevBest = carrierNetAmountByReservation.get(rid) || 0;
    if (net >= prevBest) {
      const carrier = Array.isArray((p as any).payment_carriers)
        ? (p as any).payment_carriers[0]
        : (p as any).payment_carriers;
      const code = carrier?.code ? String(carrier.code) : "";
      const desc = carrier?.description ? String(carrier.description) : "";
      const label = code && desc ? `${code} - ${desc}` : code || desc || "";
      if (label) {
        carrierLabelByReservation.set(rid, label);
        carrierNetAmountByReservation.set(rid, net);
      }
    }
  }

  const paymentsByReservation = new Map<string, PaymentReceiptRow[]>();
  for (const p of payments) {
    const rid = String(p.reservation_id || "");
    if (!rid) continue;
    const list = paymentsByReservation.get(rid) || [];
    list.push(p as PaymentReceiptRow);
    paymentsByReservation.set(rid, list);
  }

  const directReceiptLabelByReservation = new Map<string, string>();
  const directReceiptPrimaryByReservation = new Map<string, string>();
  const installmentDisplayByReservation = new Map<
    string,
    ReturnType<typeof buildInstallmentSalesDisplay>
  >();

  for (const [rid, list] of paymentsByReservation) {
    const receiptDates = computeDirectCounterReceiptDates(list);
    if (receiptDates.length) {
      directReceiptLabelByReservation.set(rid, formatReceiptDatesLabel(receiptDates));
      const primary = pickPrimaryExpectedReceiptDate(receiptDates);
      if (primary) directReceiptPrimaryByReservation.set(rid, primary);
    }
    const installmentDisplay = buildInstallmentSalesDisplay(list);
    if (installmentDisplay) installmentDisplayByReservation.set(rid, installmentDisplay);
  }

  return {
    netByReservation,
    carrierFeesByReservation,
    firstPaymentByReservation,
    carrierLabelByReservation,
    stripePaymentNetByReservation,
    directReceiptLabelByReservation,
    directReceiptPrimaryByReservation,
    installmentDisplayByReservation,
    extraReservationIds: [...new Set(extraReservationIds)],
  };
}

const HOTEL_OTA_FINANCIAL_SELECT =
  "establishment_id, booking_com_payout_day, ota_payout_rules, ota_partner_payment_carriers, ota_commission_settings, auto_payment_ota, auto_payment_channel_carrier_id, auto_payment_carrier_id";

const HOTEL_OTA_FINANCIAL_SELECT_LEGACY =
  "establishment_id, auto_payment_ota, auto_payment_channel_carrier_id, auto_payment_carrier_id";

function isMissingColumnError(message: string): boolean {
  return /coluna não encontrada|column not found/i.test(message);
}

async function loadOtaFinancialSettingsByEstablishment(
  establishmentIds: string[],
): Promise<Map<string, HotelOtaFinancialSettings>> {
  const map = new Map<string, HotelOtaFinancialSettings>();
  if (!establishmentIds.length) return map;
  let { data, error } = await supabase
    .from("hotel_settings")
    .select(HOTEL_OTA_FINANCIAL_SELECT)
    .in("establishment_id", establishmentIds);
  if (error && isMissingColumnError(error.message)) {
    ({ data, error } = await supabase
      .from("hotel_settings")
      .select(HOTEL_OTA_FINANCIAL_SELECT_LEGACY)
      .in("establishment_id", establishmentIds));
  }
  if (error) throw new Error(error.message);
  for (const row of data || []) {
    const estId = String((row as any).establishment_id || "");
    if (estId) map.set(estId, parseHotelOtaFinancialSettings(row as Record<string, unknown>));
  }
  return map;
}

async function loadCarrierLabels(carrierIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ids = [...new Set(carrierIds.filter(Boolean))];
  if (!ids.length) return map;
  const { data, error } = await supabase.from("payment_carriers").select("id, code, description").in("id", ids);
  if (error) return map;
  for (const row of data || []) {
    const id = String((row as any).id);
    const code = String((row as any).code || "");
    const desc = String((row as any).description || "");
    map.set(id, code && desc ? `${code} - ${desc}` : code || desc || id);
  }
  return map;
}

async function normalizeReservations(
  rows: RawReservation[],
  establishmentIds: string[],
  paymentWindow?: { startDate: string; endDate: string },
  otaSettingsByEstablishment?: Map<string, HotelOtaFinancialSettings>,
): Promise<NormalizedReservation[]> {
  const ids = rows.map((r) => r.id);
  const {
    netByReservation,
    carrierFeesByReservation,
    firstPaymentByReservation,
    carrierLabelByReservation,
    stripePaymentNetByReservation,
    directReceiptLabelByReservation,
    directReceiptPrimaryByReservation,
    installmentDisplayByReservation,
    extraReservationIds,
  } = await loadPaymentsAndRefunds(
    ids,
    establishmentIds,
    paymentWindow?.startDate,
    paymentWindow?.endDate,
  );
  const otaSettings = otaSettingsByEstablishment ?? (await loadOtaFinancialSettingsByEstablishment(establishmentIds));
  const configuredCarrierIds: string[] = [];
  for (const s of otaSettings.values()) {
    const fallback = s.autoPaymentChannelCarrierId || s.autoPaymentCarrierId;
    if (fallback) configuredCarrierIds.push(fallback);
    for (const id of Object.values(s.otaPartnerPaymentCarriers)) configuredCarrierIds.push(id);
  }
  const carrierLabelsById = await loadCarrierLabels(configuredCarrierIds);

  let extraRows: RawReservation[] = [];
  const missing = extraReservationIds.filter((id) => !ids.includes(id));
  if (missing.length) {
    const { data } = await supabase.from("reservations").select(RESERVATION_SELECT).in("id", missing);
    extraRows = (data || []) as RawReservation[];
  }
  const allRows = [...rows, ...extraRows];

  const roomIds = [...new Set(allRows.map((r) => r.room_id).filter(Boolean))] as string[];
  const ownerByRoom = new Map<string, number>();
  if (roomIds.length) {
    const { data: rooms } = await supabase.from("rooms").select("id, commission").in("id", roomIds);
    for (const room of rooms || []) {
      ownerByRoom.set((room as any).id, Number((room as any).commission || 0));
    }
  }

  const { data: channels } = await supabase
    .from("ota_channels")
    .select("id, name, commission_rate, establishment_id")
    .in("establishment_id", establishmentIds);

  const otaByReservation = new Map<string, number>();
  const otaNameByReservation = new Map<string, string>();
  const otaSourceByReservation = new Map<string, string>();
  if (allRows.length) {
    const otaLinks: any[] = [];
    const ids = allRows.map((r) => r.id);
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await supabase
        .from("ota_reservations")
        .select("reservation_id, ota_channel_id, ota_source_channel_name, ota_channels(name)")
        .in("reservation_id", ids.slice(i, i + 200));
      otaLinks.push(...(data || []));
    }
    const rateByChannel = new Map((channels || []).map((c: any) => [c.id, Number(c.commission_rate || 0)]));
    const nameByChannel = new Map((channels || []).map((c: any) => [c.id, String(c.name || "").trim()]));
    for (const link of otaLinks) {
      const rid = String(link.reservation_id || "");
      const channelId = link.ota_channel_id;
      const rate = rateByChannel.get(channelId);
      if (rid && rate != null) otaByReservation.set(rid, rate);
      const embeddedName = Array.isArray(link.ota_channels)
        ? link.ota_channels[0]?.name
        : link.ota_channels?.name;
      const channelName =
        (embeddedName && String(embeddedName).trim()) || nameByChannel.get(channelId) || "";
      if (rid && channelName) otaNameByReservation.set(rid, channelName);
      const sourceName = link.ota_source_channel_name ? String(link.ota_source_channel_name).trim() : "";
      if (rid && sourceName) otaSourceByReservation.set(rid, sourceName);
    }
  }

  return allRows.map((r) => {
    const estSettings = otaSettings.get(r.establishment_id) || parseHotelOtaFinancialSettings(null);
    const otaSource = otaSourceByReservation.get(r.id) || "";
    const otaChannelName = otaNameByReservation.get(r.id) || "";
    const partner = resolveReservationOtaPartner(otaSource, otaChannelName, r.channel);
    const baseCommission = matchChannelCommission(r, otaByReservation, channels || []);
    const channelCommissionPct = resolveOtaCommissionPct(partner, estSettings, baseCommission);
    const otaExpectedReceiptDate = computeOtaExpectedReceiptDate({
      partner,
      createdAtDate: toDateOnly(r.created_at),
      checkinDate: toDateOnly(r.checkin_date),
      checkoutDate: toDateOnly(r.checkout_date),
      settings: estSettings,
    });
    const isCounterSale = !partner || partner === "Direct";
    const directReceiptLabel = directReceiptLabelByReservation.get(r.id) || "";
    const directReceiptPrimary = directReceiptPrimaryByReservation.get(r.id) || null;
    const expectedReceiptDate =
      otaExpectedReceiptDate || (isCounterSale ? directReceiptPrimary : null);
    const expectedReceiptDatesLabel =
      !otaExpectedReceiptDate && isCounterSale && directReceiptLabel && directReceiptLabel !== "—"
        ? directReceiptLabel
        : null;
    const installmentInfo = installmentDisplayByReservation.get(r.id);
    const actualReceiptDate = firstPaymentByReservation.get(r.id) || null;
    let paymentCarrierLabel = carrierLabelByReservation.get(r.id) || "";
    if (!paymentCarrierLabel && estSettings.autoPaymentOta && partner && partner !== "Direct") {
      const carrierId = resolveOtaPartnerCarrierId(partner, estSettings);
      if (carrierId) paymentCarrierLabel = carrierLabelsById.get(carrierId) || "Portador channel";
    }
    return {
    id: r.id,
    establishmentId: r.establishment_id,
    roomId: r.room_id ? String(r.room_id) : null,
    status: r.status,
    cancelledAt: r.cancelled_at,
    checkinDate: toDateOnly(r.checkin_date),
    checkoutDate: toDateOnly(r.checkout_date),
    createdAtDate: toDateOnly(r.created_at),
    totalAmount: Number(r.total_amount || 0),
    serviceFeesTotal: serviceFeesTotal(r.reservation_service_fees),
    cleaningFeeTotal: cleaningFeesTotal(r.reservation_service_fees),
    parkingFeeTotal: parkingFeesTotal(r.reservation_service_fees),
    paymentStatus: r.payment_status,
    paidAmount: Number(r.paid_amount || 0),
    netPayments: netByReservation.get(r.id) || 0,
    firstPaymentDate: actualReceiptDate,
    channelCommissionPct,
    ownerPct: r.room_id ? ownerByRoom.get(r.room_id) || 0 : 0,
    paymentCarrierFees: carrierFeesByReservation.get(r.id) || 0,
    stripePaymentNet: stripePaymentNetByReservation.get(r.id) || 0,
    otaChannelName: otaChannelName,
    otaPartnerKey: partner || "",
    otaSourceChannelName: otaSource,
    expectedReceiptDate,
    expectedReceiptDatesLabel,
    installmentsLabel: installmentInfo?.installmentsLabel || "",
    upcomingInstallmentsLabel: installmentInfo?.upcomingInstallmentsLabel || "",
    actualReceiptDate,
    paymentCarrierLabel,
    };
  });
}

async function loadLodgingUnits(establishmentIds: string[]): Promise<LodgingUnitSnapshot[]> {
  if (!establishmentIds.length) return [];
  const { data: rooms, error } = await supabase
    .from("rooms")
    .select("id, establishment_id, exclude_from_billing, hide_from_map, is_blocked, status, category_id")
    .in("establishment_id", establishmentIds);
  if (error) throw new Error(error.message);

  const categoryIds = [...new Set((rooms || []).map((r: any) => r.category_id).filter(Boolean))];
  const typeByCategory = new Map<string, string>();
  if (categoryIds.length) {
    const { data: cats } = await supabase.from("room_categories").select("id, type").in("id", categoryIds);
    for (const c of cats || []) typeByCategory.set((c as any).id, (c as any).type || "");
  }

  return (rooms || [])
    .filter((r: any) =>
      isLodgingUnit({
        exclude_from_billing: r.exclude_from_billing,
        hide_from_map: r.hide_from_map,
        is_blocked: r.is_blocked,
        category_type: typeByCategory.get(r.category_id),
      }),
    )
    .map((r: any) => ({
      id: String(r.id),
      establishmentId: String(r.establishment_id),
      isBlocked: Boolean(r.is_blocked),
      status: String(r.status || "available"),
    }));
}

export async function countActiveLodgingUnits(establishmentIds: string[]): Promise<number> {
  const units = await loadLodgingUnits(establishmentIds);
  return units.filter((u) => !u.isBlocked).length;
}

async function loadMaintenanceNightBlocks(
  establishmentIds: string[],
  rangeStart: string,
  rangeEnd: string,
): Promise<OccupancyNightBlock[]> {
  if (!establishmentIds.length) return [];

  const tickets = await fetchAllRows<{
    room_id: string;
    establishment_id: string;
    status: string;
    opened_at: string;
    reported_at: string | null;
    completed_at: string | null;
    resolved_at: string | null;
  }>(async (from, to) => {
    const { data, error } = await supabase
      .from("maintenance_tickets")
      .select("room_id, establishment_id, status, opened_at, reported_at, completed_at, resolved_at")
      .in("establishment_id", establishmentIds)
      .in("status", ["open", "in_progress", "completed"])
      .lte("opened_at", `${rangeEnd}T23:59:59.999`)
      .range(from, to);
    if (error) return { data: null, error };
    return { data: data || [], error: null };
  });

  const relevant = tickets.filter((t) => {
    const status = String(t.status || "").toLowerCase();
    if (status === "open" || status === "in_progress") return true;
    if (status === "completed") {
      const done = toDateOnly(t.completed_at || t.resolved_at || t.opened_at);
      const opened = toDateOnly(t.opened_at || t.reported_at || "");
      return opened <= rangeEnd && done >= rangeStart;
    }
    return false;
  });

  return maintenanceTicketsToNightBlocks(
    relevant.map((t) => ({
      roomId: String(t.room_id),
      establishmentId: String(t.establishment_id),
      status: String(t.status || ""),
      openedAt: t.opened_at,
      reportedAt: t.reported_at,
      completedAt: t.completed_at,
      resolvedAt: t.resolved_at,
    })),
    rangeEnd,
  );
}

function formatRateTypeLabel(planType: string | null | undefined): string {
  const p = String(planType || "").toLowerCase();
  if (p.includes("package") || p.includes("pacote")) return "Pacote";
  return "Padrão";
}

function formatRateCodeLabel(plan?: { code?: string | null; name?: string | null } | null): string {
  const code = String(plan?.code || "").trim();
  const name = String(plan?.name || "").trim();
  if (code && name) return `${code} - ${name}`;
  return code || name || "—";
}

function buildAnalyticReservations(
  normalized: NormalizedReservation[],
  rawById: Map<string, RawReservation>,
  establishmentMeta: Map<string, { name: string; numericId: number | null }>,
): AnalyticReservation[] {
  return normalized.map((n) => {
    const raw = rawById.get(n.id);
    const est = establishmentMeta.get(n.establishmentId);
    const reservationCode = String(raw?.reservation_code || "").trim();
    const idNum = raw?.identification_number != null ? String(raw.identification_number) : null;
    const displayReservation = reservationCode || idNum || n.id.slice(0, 8);
    const guestFromRel = raw?.guest?.full_name || raw?.client?.full_name;
    const guestName = String(raw?.guest_name || guestFromRel || "").trim() || "—";
    const companyName = String(raw?.client?.full_name || guestFromRel || "").trim() || "—";
    const plan = raw?.pricing_plans;
    return {
      ...n,
      reservationCode,
      identificationNumber: idNum,
      displayReservation,
      guestName,
      companyName,
      channelLabel: formatSalesChannelDisplay(raw?.channel, n.otaChannelName),
      channelDisplay: formatSalesChannelDisplay(raw?.channel, n.otaChannelName),
      otaChannelName: n.otaChannelName || "",
      establishmentName: est?.name || n.establishmentId,
      establishmentNumericId: est?.numericId ?? null,
      rateCodeLabel: formatRateCodeLabel(plan),
      rateTypeLabel: formatRateTypeLabel(plan?.plan_type),
      createdAtIso: raw?.created_at || "",
      checkinTime: raw?.checkin_time ?? null,
      checkoutTime: raw?.checkout_time ?? null,
    };
  });
}

function nightBlocksFromRaw(rows: RawReservation[]): OccupancyNightBlock[] {
  const blocks: OccupancyNightBlock[] = [];
  for (const r of rows) {
    if (String(r.status || "").toLowerCase() !== "blocked") continue;
    if (!r.room_id) continue;
    blocks.push({
      roomId: String(r.room_id),
      establishmentId: String(r.establishment_id),
      checkinDate: toDateOnly(r.checkin_date),
      checkoutDate: toDateOnly(r.checkout_date),
    });
  }
  return blocks;
}

export type OperatingFilters = {
  startDate: string;
  endDate: string;
  establishmentIds: string[];
  groupBy: GroupBy;
  billingMode: BillingMode;
  compareYoy: boolean;
  cleaningFeeReportMode?: CleaningFeeReportMode;
};

export type TotalsView = MetricTotals & {
  adr: number;
  occupancy: number | null;
  occupiedNights: number;
  availableNights: number;
};

function withRates(
  t: MetricTotals,
  occupancy: Pick<OccupancyTotals, "occupiedNights" | "availableNights" | "rate">,
): TotalsView {
  return {
    ...t,
    occupiedNights: occupancy.occupiedNights,
    availableNights: occupancy.availableNights,
    adr: adr(t.gross, t.billedNights),
    occupancy: occupancy.rate,
  };
}

function legacyOccupancyFromBilling(t: MetricTotals, availableNights: number): OccupancyTotals {
  return {
    occupiedNights: t.billedNights,
    availableNights,
    rate: occupancyRate(t.billedNights, availableNights),
  };
}

export type OperatingReportResult = {
  period: PeriodReport & { billingView: TotalsView };
  previousMonths: Array<{
    key: string;
    label: string;
    startDate: string;
    endDate: string;
    view: TotalsView;
    rank: MonthRank;
  }>;
  previousMonthsTotal: TotalsView;
  yoy: null | {
    startDate: string;
    endDate: string;
    billingView: TotalsView;
    grossChange: number | null;
    netChange: number | null;
    occupancyChange: number | null;
  };
  monthlySalesBilling: MonthlySalesBillingRow[];
  periodOccupancy: OccupancyTotals;
  establishmentRows: EstablishmentReportRow[];
  salesAnalytic: SalesAnalyticRow[];
  billingAnalytic: BillingAnalyticRow[];
  salesAnalyticTotal: number;
  billingAnalyticTotal: number;
};

export async function fetchOperatingReport(filters: OperatingFilters): Promise<OperatingReportResult> {
  const {
    startDate,
    endDate,
    establishmentIds,
    groupBy,
    billingMode,
    compareYoy,
    cleaningFeeReportMode = "lodging_only",
  } = filters;
  const prevMonths = previousThreeCalendarMonths(startDate);
  const yoyRange = compareYoy ? previousYearRange(startDate, endDate) : null;
  const fetchStart = [startDate, prevMonths[0].startDate, yoyRange?.startDate].filter(Boolean).sort()[0] as string;
  const fetchEnd = [endDate, prevMonths[2].endDate, yoyRange?.endDate].filter(Boolean).sort().at(-1) as string;

  const [raw, lodgingUnits, establishmentMeta, maintenanceNightBlocks] = await Promise.all([
    loadReservationsOverlapping(establishmentIds, fetchStart, fetchEnd),
    loadLodgingUnits(establishmentIds),
    establishmentIds.length
      ? supabase.from("establishments").select("id, name, numeric_id").in("id", establishmentIds)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string; numeric_id?: number }>, error: null }),
    loadMaintenanceNightBlocks(establishmentIds, fetchStart, fetchEnd),
  ]);
  if (establishmentMeta.error) throw new Error(establishmentMeta.error.message);

  const activeUnitCount = lodgingUnits.filter((u) => !u.isBlocked).length;
  const nightBlocks = mergeNightBlocks(nightBlocksFromRaw(raw), maintenanceNightBlocks);
  const establishmentNames = new Map(
    (establishmentMeta.data || []).map((e) => [String(e.id), String(e.name || e.id)]),
  );
  const establishmentMetaById = new Map(
    (establishmentMeta.data || []).map((e) => [
      String(e.id),
      { name: String(e.name || e.id), numericId: typeof e.numeric_id === "number" ? e.numeric_id : null },
    ]),
  );
  const rawById = new Map(raw.map((r) => [r.id, r]));

  const paymentWindow = billingMode === "payment_attribution" ? { startDate: fetchStart, endDate: fetchEnd } : undefined;
  const otaSettingsByEstablishment = await loadOtaFinancialSettingsByEstablishment(establishmentIds);
  const normalized = await normalizeReservations(raw, establishmentIds, paymentWindow, otaSettingsByEstablishment);

  const periodOccupancy = computeOccupancyTotals(
    normalized,
    lodgingUnits,
    nightBlocks,
    establishmentIds,
    startDate,
    endDate,
  );

  const period = computePeriodReport({
    reservations: normalized,
    startDate,
    endDate,
    groupBy,
    billingMode,
    activeUnitCount,
    cleaningFeeReportMode,
  });

  const monthReports = prevMonths.map((m) => {
    const r = computePeriodReport({
      reservations: normalized,
      startDate: m.startDate,
      endDate: m.endDate,
      groupBy: "month",
      billingMode,
      activeUnitCount,
      cleaningFeeReportMode,
    });
    return { ...m, report: r };
  });
  const ranks = rankMonthsByGross(monthReports.map((m) => ({ key: m.key, gross: m.report.billing.gross })));
  const previousMonthsAcc = {
    gross: 0,
    channelCommission: 0,
    ownerShare: 0,
    net: 0,
    billedNights: 0,
    reservationCount: 0,
    availableNights: 0,
    adr: 0,
    occupancy: 0,
  };
  for (const m of monthReports) {
    previousMonthsAcc.gross += m.report.billing.gross;
    previousMonthsAcc.channelCommission += m.report.billing.channelCommission;
    previousMonthsAcc.ownerShare += m.report.billing.ownerShare;
    previousMonthsAcc.net += m.report.billing.net;
    previousMonthsAcc.billedNights += m.report.billing.billedNights;
    previousMonthsAcc.reservationCount += m.report.billing.reservationCount;
    previousMonthsAcc.availableNights += m.report.availableNights;
  }
  previousMonthsAcc.adr = adr(previousMonthsAcc.gross, previousMonthsAcc.billedNights);
  previousMonthsAcc.occupancy = occupancyPct(previousMonthsAcc.billedNights, previousMonthsAcc.availableNights);

  let yoy: OperatingReportResult["yoy"] = null;
  if (yoyRange) {
    const yoyReport = computePeriodReport({
      reservations: normalized,
      startDate: yoyRange.startDate,
      endDate: yoyRange.endDate,
      groupBy,
      billingMode,
      activeUnitCount,
      cleaningFeeReportMode,
    });
    const yoyOcc = legacyOccupancyFromBilling(yoyReport.billing, yoyReport.availableNights);
    const yoyView = withRates(yoyReport.billing, yoyOcc);
    const currentView = withRates(period.billing, periodOccupancy);
    yoy = {
      startDate: yoyRange.startDate,
      endDate: yoyRange.endDate,
      billingView: yoyView,
      grossChange: yoyChange(currentView.gross, yoyView.gross),
      netChange: yoyChange(currentView.net, yoyView.net),
      occupancyChange:
        currentView.occupancy != null && yoyView.occupancy != null
          ? yoyChange(currentView.occupancy, yoyView.occupancy)
          : null,
    };
  }

  const establishmentRows = computeEstablishmentReportRows({
    reservations: normalized,
    units: lodgingUnits,
    nightBlocks,
    establishmentIds,
    establishmentNames,
    startDate,
    endDate,
    billingMode,
    groupBy,
    cleaningFeeReportMode,
  });

  const analyticReservations = buildAnalyticReservations(normalized, rawById, establishmentMetaById);
  const salesAnalytic = computeSalesAnalyticRows(
    analyticReservations,
    startDate,
    endDate,
    cleaningFeeReportMode,
  );
  const billingAnalytic = computeBillingAnalyticRows(
    analyticReservations,
    startDate,
    endDate,
    cleaningFeeReportMode,
  );
  const salesAnalyticTotal = salesAnalytic.reduce((sum, row) => sum + row.grossTotal, 0);
  const billingAnalyticTotal = billingAnalytic.reduce((sum, row) => sum + row.periodAmount, 0);

  return {
    period: { ...period, billingView: withRates(period.billing, periodOccupancy) },
    previousMonths: monthReports.map((m) => ({
      key: m.key,
      label: m.label,
      startDate: m.startDate,
      endDate: m.endDate,
      view: withRates(m.report.billing, legacyOccupancyFromBilling(m.report.billing, m.report.availableNights)),
      rank: ranks[m.key],
    })),
    previousMonthsTotal: previousMonthsAcc,
    yoy,
    monthlySalesBilling: computeMonthlySalesBillingTable(
      normalized,
      startDate,
      endDate,
      billingMode,
      cleaningFeeReportMode,
    ),
    periodOccupancy,
    establishmentRows,
    salesAnalytic,
    billingAnalytic,
    salesAnalyticTotal,
    billingAnalyticTotal,
  };
}

export type DailyResultLineConfig = {
  id: string;
  label: string;
  establishmentIds: string[];
  displayOrder: number;
  isUnified: boolean;
  isActive: boolean;
};

export type DailyResultRow = {
  lineId: string;
  nightsLabel: string;
  revenueLabel: string;
  nights: number;
  gross: number;
};

export async function fetchDailyResult(args: {
  day: string;
  lines: DailyResultLineConfig[];
}): Promise<DailyResultRow[]> {
  const active = args.lines.filter((l) => l.isActive).sort((a, b) => a.displayOrder - b.displayOrder);
  const establishmentIds = [...new Set(active.flatMap((l) => l.establishmentIds))];
  if (!establishmentIds.length) return [];

  const raw = await loadReservationsOverlapping(establishmentIds, args.day, args.day);
  const createdOnly = raw.filter((r) => toDateOnly(r.created_at) === toDateOnly(args.day));
  const normalized = await normalizeReservations(createdOnly, establishmentIds);

  return active.map((line) => {
    const metrics = computeDailySalesResult(normalized, args.day, line.establishmentIds);
    const labels = dailyLineLabels(line.label, line.isUnified);
    return {
      lineId: line.id,
      nightsLabel: labels.nights,
      revenueLabel: labels.revenue,
      nights: metrics.nights,
      gross: metrics.gross,
    };
  });
}
