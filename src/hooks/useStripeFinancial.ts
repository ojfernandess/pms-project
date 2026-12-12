import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invokePmsFunction } from "@/lib/pmsApi";
import { getSelectedEstablishmentId } from "@/lib/establishmentUtils";
import { toast } from "sonner";

export type StripeFinancialSummary = {
  period: { start: string; end: string };
  totals: {
    gross_cents: number;
    fee_cents: number;
    net_cents: number;
    payout_cents: number;
  };
  balance: { available: number; pending: number; currency: string } | null;
  transactions: Array<{
    id: string;
    stripe_id: string;
    type: string;
    amount_cents: number;
    fee_cents: number;
    net_cents: number;
    currency: string;
    description: string | null;
    reservation_id: string | null;
    stripe_created: string;
  }>;
  last_synced_at: string | null;
};

export function useStripeFinancial(startDate: string, endDate: string) {
  const establishmentId = getSelectedEstablishmentId();
  const queryClient = useQueryClient();

  const summaryQuery = useQuery({
    queryKey: ["stripe-financial-summary", establishmentId, startDate, endDate],
    enabled: !!establishmentId && !!startDate && !!endDate,
    queryFn: async () => {
      const { data, error } = await invokePmsFunction<StripeFinancialSummary>("stripe-financial-summary", {
        body: {
          establishment_id: establishmentId,
          start_date: startDate,
          end_date: endDate,
        },
      });
      if (error) throw error;
      if (!data) throw new Error("Resposta vazia");
      return data;
    },
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await invokePmsFunction<{ synced: number }>("stripe-balance-sync", {
        body: { establishment_id: establishmentId },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      toast.success(`Extrato sincronizado (${data?.synced ?? 0} movimentos)`);
      void queryClient.invalidateQueries({ queryKey: ["stripe-financial-summary"] });
    },
    onError: (err: Error) => {
      toast.error(err.message || "Falha ao sincronizar extrato Stripe");
    },
  });

  return {
    summary: summaryQuery.data,
    isLoading: summaryQuery.isLoading,
    isError: summaryQuery.isError,
    error: summaryQuery.error,
    refetch: summaryQuery.refetch,
    sync: syncMutation.mutate,
    isSyncing: syncMutation.isPending,
  };
}