import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, Link2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import {
  getCrmB2bCompany,
  getCrmCompanyFinancialSummary,
  syncCrmCompanyBillingClient,
  upsertCrmB2bCompany,
  type CrmCompanyFinancialSummary,
} from "@/lib/crm/crmAdvanced";
import {
  buildCommercialTermsPayload,
  parseCommercialTerms,
  resolvePaymentTermDays,
} from "@/lib/billing/crmCompanyCommercialTerms";
import { companyBillingStatusLabel } from "@/lib/billing/reservationBilling";
import { formatCurrency } from "@/lib/reservationUtils";
import {
  CrmCompanyFormFields,
  emptyCrmCompanyFormState,
  type CrmCompanyFormState,
} from "@/components/crm/CrmCompanyFormFields";

function companyToFormState(company: Awaited<ReturnType<typeof getCrmB2bCompany>>): CrmCompanyFormState {
  const terms = parseCommercialTerms(company.commercial_terms);
  return {
    legalName: company.legal_name || "",
    tradeName: company.trade_name || "",
    documentNumber: company.document_number || "",
    partnerType: company.partner_type || "corporate",
    email: company.email || "",
    phone: company.phone || "",
    address: company.address || "",
    commercialOwner: company.commercial_owner || "",
    financialContactName: terms.financial_contact_name || "",
    billingEmail: terms.billing_email || "",
    stateRegistration: terms.state_registration || "",
    city: terms.city || "",
    state: terms.state || "",
    postalCode: terms.postal_code || "",
    paymentTermPreset: terms.payment_term_preset || "net_30",
    paymentTermDaysCustom: String(terms.payment_term_days ?? resolvePaymentTermDays(terms)),
    creditLimit: terms.credit_limit != null ? String(terms.credit_limit) : "",
    notes: company.notes || "",
    isActive: company.is_active !== false,
  };
}

type Props = {
  crmCompanyId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantCompanyId: string | undefined;
};

export function CrmCompanyBillingSheet({
  crmCompanyId,
  open,
  onOpenChange,
  tenantCompanyId,
}: Props) {
  const { selectedEstablishment } = useEstablishment();
  const establishmentId = selectedEstablishment?.id;
  const queryClient = useQueryClient();
  const [form, setForm] = useState<CrmCompanyFormState>(emptyCrmCompanyFormState());

  const companyQuery = useQuery({
    queryKey: ["crm-b2b-detail", crmCompanyId],
    queryFn: () => getCrmB2bCompany(crmCompanyId!),
    enabled: open && !!crmCompanyId,
  });

  const summaryQuery = useQuery({
    queryKey: ["crm-company-financial", crmCompanyId, establishmentId],
    queryFn: () => getCrmCompanyFinancialSummary(crmCompanyId!, establishmentId!),
    enabled: open && !!crmCompanyId && !!establishmentId,
  });

  useEffect(() => {
    if (companyQuery.data) setForm(companyToFormState(companyQuery.data));
  }, [companyQuery.data]);

  const billingClientId = useMemo(() => {
    if (!establishmentId || !companyQuery.data?.billing_clients) return null;
    return (
      companyQuery.data.billing_clients.find((b) => b.establishment_id === establishmentId)?.client_id ??
      null
    );
  }, [companyQuery.data, establishmentId]);

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!tenantCompanyId || !crmCompanyId) throw new Error("Empresa inválida");
      const commercialTerms = buildCommercialTermsPayload({
        paymentTermPreset: form.paymentTermPreset,
        paymentTermDaysCustom: Number(form.paymentTermDaysCustom),
        creditLimit: form.creditLimit ? Number(form.creditLimit) : undefined,
        billingEmail: form.billingEmail,
        financialContactName: form.financialContactName,
        stateRegistration: form.stateRegistration,
        city: form.city,
        state: form.state,
        postalCode: form.postalCode,
      });
      return upsertCrmB2bCompany({
        id: crmCompanyId,
        companyId: tenantCompanyId,
        legalName: form.legalName.trim(),
        tradeName: form.tradeName || undefined,
        documentNumber: form.documentNumber || undefined,
        partnerType: form.partnerType,
        email: form.email || undefined,
        phone: form.phone || undefined,
        address: form.address || undefined,
        commercialOwner: form.commercialOwner || undefined,
        notes: form.notes || undefined,
        commercialTerms,
        isActive: form.isActive,
      });
    },
    onSuccess: () => {
      toast.success("Empresa atualizada");
      void queryClient.invalidateQueries({ queryKey: ["crm-b2b", tenantCompanyId] });
      void queryClient.invalidateQueries({ queryKey: ["crm-b2b-detail", crmCompanyId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const syncMutation = useMutation({
    mutationFn: () => syncCrmCompanyBillingClient(crmCompanyId!, establishmentId!),
    onSuccess: () => {
      toast.success("Cliente financeiro vinculado neste estabelecimento");
      void queryClient.invalidateQueries({ queryKey: ["crm-b2b-detail", crmCompanyId] });
      void summaryQuery.refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const summary = summaryQuery.data as CrmCompanyFinancialSummary | undefined;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{companyQuery.data?.trade_name || companyQuery.data?.legal_name || "Empresa"}</SheetTitle>
          <SheetDescription>
            Cadastro corporativo e histórico financeiro (Contas a Receber) — Fase Reserva Faturada
          </SheetDescription>
        </SheetHeader>

        {companyQuery.isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <Tabs defaultValue="data" className="mt-4">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="data">Cadastro</TabsTrigger>
              <TabsTrigger value="finance">Financeiro</TabsTrigger>
            </TabsList>

            <TabsContent value="data" className="space-y-4 mt-4">
              {companyQuery.data?.is_active === false ? (
                <Badge variant="secondary">Inativa</Badge>
              ) : (
                <Badge className="bg-emerald-600">Ativa</Badge>
              )}
              <CrmCompanyFormFields value={form} onChange={(p) => setForm((s) => ({ ...s, ...p }))} />
              <Button
                className="w-full"
                disabled={!form.legalName.trim() || saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                {saveMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Salvar alterações"}
              </Button>
            </TabsContent>

            <TabsContent value="finance" className="space-y-4 mt-4">
              <div className="flex flex-wrap gap-2 items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  Estabelecimento: <span className="font-medium text-foreground">{selectedEstablishment?.name}</span>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  disabled={!establishmentId || syncMutation.isPending}
                  onClick={() => syncMutation.mutate()}
                >
                  {syncMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Link2 className="h-4 w-4" />
                  )}
                  Vincular cliente financeiro
                </Button>
              </div>
              {billingClientId ? (
                <p className="text-xs text-muted-foreground">
                  Cliente PMS vinculado: <code className="text-[10px]">{billingClientId}</code>
                </p>
              ) : (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2">
                  Nenhum cliente financeiro neste estabelecimento. Use &quot;Vincular&quot; antes de faturar reservas.
                </p>
              )}

              {summaryQuery.isError ? (
                <p className="text-sm text-destructive">
                  {(summaryQuery.error as Error)?.message || "Não foi possível carregar o financeiro da empresa."}
                </p>
              ) : summaryQuery.isLoading ? (
                <Loader2 className="h-6 w-6 animate-spin mx-auto" />
              ) : summaryQuery.isSuccess ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <CardStat label="Faturado" value={formatCurrency(Number(summary?.total_billed || 0))} />
                    <CardStat label="Recebido" value={formatCurrency(Number(summary?.total_received || 0))} />
                    <CardStat label="Pendente" value={formatCurrency(Number(summary?.total_pending || 0))} />
                    <CardStat label="Vencido" value={formatCurrency(Number(summary?.total_overdue || 0))} />
                  </div>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">{summary?.invoice_count || 0} título(s) em AR</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void summaryQuery.refetch()}
                    >
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                  </div>
                  {(summary?.recent_receivables?.length ?? 0) > 0 ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Descrição</TableHead>
                          <TableHead className="text-right">Recebido</TableHead>
                          <TableHead className="text-right">Saldo</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(summary?.recent_receivables ?? []).map((row) => {
                          const paid = Number(row.paid_amount || 0);
                          const balance = Math.max(0, Number(row.amount || 0) - paid);
                          return (
                            <TableRow key={row.id}>
                              <TableCell className="text-xs max-w-[180px] truncate">
                                {row.description}
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                {formatCurrency(paid)}
                              </TableCell>
                              <TableCell className="text-right text-xs">{formatCurrency(balance)}</TableCell>
                              <TableCell>
                                <Badge
                                  variant={row.status === "partial" ? "secondary" : "outline"}
                                  className="text-[10px]"
                                >
                                  {companyBillingStatusLabel(row.status)}
                                </Badge>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  ) : (
                    <p className="text-sm text-muted-foreground">Nenhum título em Contas a Receber para esta empresa.</p>
                  )}
                </>
              ) : null}
            </TabsContent>
          </Tabs>
        )}
      </SheetContent>
    </Sheet>
  );
}

function CardStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
    </div>
  );
}