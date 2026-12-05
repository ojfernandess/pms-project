import { supabase } from "@/integrations/supabase/client";
import { invokePmsFunction } from "@/lib/pmsApi";
import { getSelectedEstablishmentId } from "@/lib/establishmentUtils";

/**
 * Gera um link de pagamento para uma reserva
 */
export const generatePaymentLink = async (
  reservationId: string,
  amount: number,
  description?: string,
  establishmentIdOverride?: string,
): Promise<string> => {
  // Buscar dados da reserva
  const { data: reservation, error: reservationError } = await supabase
    .from("reservations")
    .select("id, guest_id, establishment_id")
    .eq("id", reservationId)
    .single();

  if (reservationError || !reservation) {
    throw new Error("Reserva não encontrada");
  }

  const establishmentId =
    String(establishmentIdOverride || "").trim() ||
    (reservation.establishment_id ? String(reservation.establishment_id) : "") ||
    getSelectedEstablishmentId() ||
    "";

  if (!establishmentId) {
    throw new Error("Establishment ID não encontrado");
  }

  // Criar Payment Intent
  const { data, error } = await invokePmsFunction("stripe-payment", {
    body: {
      establishment_id: establishmentId,
      amount,
      currency: "BRL",
      payment_type: "reservation_payment",
      reservation_id: reservationId,
      guest_id: reservation.guest_id,
      description: description || `Pagamento da reserva #${reservationId}`,
    },
  });

  if (error) {
    throw error;
  }

  // Retornar URL de pagamento
  // Você pode criar uma página de pagamento dedicada ou usar o Checkout do Stripe
  const siteUrl = window.location.origin;
  return `${siteUrl}/payment/${data.payment_intent_id}`;
};

/**
 * Gera link de pagamento para taxas adicionais
 */
export const generateAdditionalFeePaymentLink = async (
  reservationId: string,
  feeAmount: number,
  feeDescription: string
): Promise<string> => {
  return generatePaymentLink(
    reservationId,
    feeAmount,
    `Taxa adicional: ${feeDescription}`
  );
};

