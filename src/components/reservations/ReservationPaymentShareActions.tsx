import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, Copy, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { useStripe } from "@/hooks/useStripe";
import { useSiteSettings } from "@/hooks/useSiteSettings";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { isFeatureEnabledForEstablishment } from "@/lib/featureAccess";
import {
  isCheckinChargeActiveForEstablishment,
  resolveReservationPaymentLink,
  resolveReservationWebCheckinLink,
  sendReservationCheckinCharge,
  type CheckinChargeIntent,
} from "@/lib/reservationPaymentShare";
import { formatCurrency } from "@/lib/reservationUtils";

type Props = {
  reservationId: string;
  establishmentId: string;
  totalAmount: number;
  paidAmount: number;
  reservationStatus?: string | null;
  guestPhone?: string | null;
  reservationCode?: string | null;
  /** Na etapa Pagamentos & Taxas: só cobrança (link/WhatsApp). Informações mantém o bloco completo. */
  sections?: "full" | "paymentOnly";
};

const CLOSED_STATUSES = new Set(["cancelled", "checkedout", "blocked"]);

export function ReservationPaymentShareActions({
  reservationId,
  establishmentId,
  totalAmount,
  paidAmount,
  reservationStatus,
  guestPhone,
  reservationCode,
  sections = "full",
}: Props) {
  const paymentOnly = sections === "paymentOnly";
  const { isStripeEnabled } = useStripe();
  const { settings: siteSettings } = useSiteSettings();
  const { selectedEstablishment } = useEstablishment();
  const companyId = selectedEstablishment?.company_id;

  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [phoneDialogOpen, setPhoneDialogOpen] = useState(false);
  const [pendingIntent, setPendingIntent] = useState<CheckinChargeIntent | null>(null);
  const [phoneOverride, setPhoneOverride] = useState("");

  const pendingAmount = Math.max(0, Number(totalAmount || 0) - Number(paidAmount || 0));

  const checkinFeatureOn = useMemo(() => {
    return isFeatureEnabledForEstablishment(
      (siteSettings?.features_enabled as Record<string, unknown> | undefined)?.checkin_charge_enabled,
      companyId,
      true,
    );
  }, [siteSettings?.features_enabled, companyId]);

  const configQuery = useQuery({
    queryKey: ["checkin_charge_config_enabled", establishmentId],
    queryFn: () => isCheckinChargeActiveForEstablishment(establishmentId),
    enabled: !!establishmentId && checkinFeatureOn,
  });

  const checkinChargeReady = checkinFeatureOn && configQuery.data === true;
  const status = String(reservationStatus || "").toLowerCase();

  if (CLOSED_STATUSES.has(status) || pendingAmount <= 0) return null;
  if (!isStripeEnabled && !checkinChargeReady) return null;

  const copyLink = async (context: "billing" | "reminder") => {
    const key = context === "billing" ? "copy-billing" : "copy-reminder";
    setLoadingAction(key);
    try {
      if (context === "reminder") {
        const link = await resolveReservationWebCheckinLink(reservationId, establishmentId);
        await navigator.clipboard.writeText(link);
        toast.success("Link de web check-in copiado.");
        return;
      }
      if (!isStripeEnabled) {
        toast.error("Copiar link de pagamento requer Stripe ativo no estabelecimento.");
        return;
      }
      const link = await resolveReservationPaymentLink({
        reservationId,
        establishmentId,
        pendingAmount,
        stripeEnabled: true,
        description: reservationCode
          ? `Pagamento reserva ${reservationCode}`
          : `Pagamento da reserva`,
      });
      await navigator.clipboard.writeText(link);
      toast.success("Link de pagamento copiado.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoadingAction(null);
    }
  };

  const runWhatsAppSend = async (intent: CheckinChargeIntent, phone?: string) => {
    const key = intent === "payment_pending" ? "wa-billing" : "wa-reminder";
    setLoadingAction(key);
    try {
      await sendReservationCheckinCharge({
        reservationId,
        intent,
        phoneOverride: phone,
      });
      toast.success(
        intent === "payment_pending"
          ? "Cobrança enviada pelo canal configurado em Mensagens & Cobranças."
          : "Lembrete de check-in enviado pelo canal configurado em Mensagens & Cobranças.",
      );
      setPhoneDialogOpen(false);
      setPendingIntent(null);
      setPhoneOverride("");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoadingAction(null);
    }
  };

  const openWhatsApp = (intent: CheckinChargeIntent) => {
    if (!checkinChargeReady) {
      toast.error("Configure e ative Mensagens & Cobranças para este estabelecimento.");
      return;
    }
    const phone = String(guestPhone || "").trim();
    if (!phone) {
      setPendingIntent(intent);
      setPhoneOverride("");
      setPhoneDialogOpen(true);
      return;
    }
    void runWhatsAppSend(intent, phone);
  };

  const confirmPhoneSend = () => {
    if (!pendingIntent) return;
    const phone = phoneOverride.trim();
    if (!phone) {
      toast.error("Informe o WhatsApp do hóspede.");
      return;
    }
    void runWhatsAppSend(pendingIntent, phone);
  };

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
      <p className="text-sm font-medium text-slate-800">Enviar link de pagamento ao hóspede</p>
      <p className="text-xs text-slate-500">
        Pendente: <span className="font-semibold text-slate-700">{formatCurrency(pendingAmount)}</span>
      </p>

      {(isStripeEnabled || checkinChargeReady) && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-600">Cobrança (Mensagens &amp; Cobranças)</p>
          <div className="flex flex-wrap gap-2">
            {isStripeEnabled && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-2"
                disabled={!!loadingAction}
                onClick={() => void copyLink("billing")}
              >
                {loadingAction === "copy-billing" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                Copiar link de pagamento
              </Button>
            )}
            {checkinChargeReady && (
              <Button
                type="button"
                variant="default"
                size="sm"
                className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                disabled={!!loadingAction}
                onClick={() => openWhatsApp("payment_pending")}
              >
                {loadingAction === "wa-billing" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MessageCircle className="h-4 w-4" />
                )}
                Enviar cobrança no WhatsApp
              </Button>
            )}
          </div>
        </div>
      )}

      {checkinChargeReady && !paymentOnly && (
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <p className="text-xs font-medium text-slate-600">Lembrete de check-in</p>
          <p className="text-[11px] text-slate-500">
            O WhatsApp usa o template configurado (check-in e pagamento). Copiar abaixo traz só o link de web check-in.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-2"
              disabled={!!loadingAction}
              onClick={() => void copyLink("reminder")}
            >
              {loadingAction === "copy-reminder" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              Copiar link de check-in
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="gap-2"
              disabled={!!loadingAction}
              onClick={() => openWhatsApp("checkin_reminder")}
            >
              {loadingAction === "wa-reminder" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <MessageCircle className="h-4 w-4" />
              )}
              Enviar lembrete no WhatsApp
            </Button>
          </div>
        </div>
      )}

      <Dialog open={phoneDialogOpen} onOpenChange={setPhoneDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>WhatsApp do hóspede</DialogTitle>
            <DialogDescription>
              Informe o número para enviar pelo canal configurado em Mensagens &amp; Cobranças (com DDD).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="guest-phone-override">Telefone</Label>
            <Input
              id="guest-phone-override"
              value={phoneOverride}
              onChange={(e) => setPhoneOverride(e.target.value)}
              placeholder="Ex.: 11999998888"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPhoneDialogOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" onClick={confirmPhoneSend} disabled={!!loadingAction}>
              {loadingAction?.startsWith("wa-") ? <Loader2 className="h-4 w-4 animate-spin" /> : "Enviar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}