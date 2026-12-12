import { resolvePmsApiUrl } from "@/lib/runtimeConfig";

/** URL pública única do webhook Stripe no PMS (todos os estabelecimentos). */
export function stripeWebhookEndpointUrl(): string | null {
  try {
    const base = resolvePmsApiUrl().replace(/\/$/, "");
    return `${base}/functions/v1/stripe-webhook`;
  } catch {
    return null;
  }
}

export const STRIPE_WEBHOOK_EVENT_TYPES = [
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "charge.refunded",
  "payment_method.attached",
] as const;