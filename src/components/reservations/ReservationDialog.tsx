import { useState, useEffect, useMemo, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useReservationActions } from "@/hooks/useReservations";
import { usePricing } from "@/hooks/usePricing";
import { useCleaningFeeConfig } from "@/hooks/useCleaningFeeConfig";
import { useParkingFeeConfig } from "@/hooks/useParkingFeeConfig";
import {
  attachCleaningFeeToReservation,
  isCleaningFeeConfigured,
} from "@/lib/cleaningFeeConfig";
import {
  computeParkingFeeTotal,
  isParkingFeeConfigured,
  PARKING_FEE_KIND,
} from "@/lib/parkingFeeConfig";
import { provisionParkingForLodgingReservation } from "@/lib/parkingReservationSync";
import { getSelectedEstablishmentId } from "@/lib/establishmentUtils";
import { displayServiceFeeName, filterServiceFeesForReservation } from "@/lib/serviceFeeScope";
import { ReservationQuoteSummary } from "@/components/reservations/ReservationQuoteSummary";
import { useHotelSettings } from "@/hooks/useHotelSettings";
import { DEFAULT_HOTEL_TZ, zonedLocalDateTimeToUtcIso } from "@/lib/hotelTimezoneDate";
import { useRateSystem } from "@/hooks/useRateSystem";
import { 
  calculateReservationTotal, 
  getAvailableRooms, 
  validateRoomCapacity,
  validateRoomAvailability,
  validateCategoryAvailability,
  formatCurrency,
  formatCNPJ,
  formatCPF,
  calculateNights
} from "@/lib/reservationUtils";
import { Loader2, UserPlus, DollarSign, ArrowLeftRight, User, Edit2, Trash2, XCircle, Plus, X, Building2 } from "lucide-react";
import { format, parseISO, startOfDay, isBefore, differenceInDays, isAfter } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Switch } from "@/components/ui/switch";
import { ReservationPaymentModal } from "./ReservationPaymentModal";
import { ReservationPaymentShareActions } from "./ReservationPaymentShareActions";
import { CancelReservationDialog } from "./CancelReservationDialog";
import { AddServiceFeeDialog } from "./AddServiceFeeDialog";
import { useServiceFees } from "@/hooks/useServiceFees";
import { useReservationServiceFees } from "@/hooks/useReservationServiceFees";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/hooks/usePermissions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AlertTriangle } from "lucide-react";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { ReservationBillingSection } from "@/components/reservations/ReservationBillingSection";
import { listCrmB2bCompanies, syncCrmCompanyBillingClient, type CrmB2bCompany } from "@/lib/crm/crmAdvanced";
import {
  canSubmitDocumentSearch,
  clientMatchesDocumentQuery,
  crmCompanyDisplayName,
  filterCrmCompaniesForLookup,
  financialDataFromCrmCompany,
  isCnpjNameSearch,
  resolveCrmBillingClientId,
  stripDocumentDigits,
  escapeIlikePattern,
} from "@/lib/billing/crmCompanyLookup";
import {
  buildBillingDetailsPayload,
  defaultAllocationForFees,
  isBilledReservationMode,
  parseReservationBillingDetails,
  suggestDueDate,
  validateBillingBeforeSave,
  type BillingFeeLine,
  type BillingPayer,
  type ReservationBillingMode,
} from "@/lib/billing/reservationBilling";
import { parseCommercialTerms, resolvePaymentTermDays } from "@/lib/billing/crmCompanyCommercialTerms";

/** Evita `GET .../clients?id=eq.null` quando a reserva é de canal OTA sem ficha em `clients`. */
function isValidUuidForClientLookup(id: unknown): boolean {
  if (id == null) return false;
  const s = String(id).trim();
  if (!s || s.toLowerCase() === "null") return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

type GuestFormSlice = {
  full_name: string;
  email: string;
  phone: string;
  document_number: string;
  document_type: string;
};

/** Reservas Channel Manager (Aiosell) guardam contacto em `ota_reservations`; no formulário o identificador é email. */
function mergeOtaChannelGuestContact(
  channel: string | null | undefined,
  ota: { ota_guest_email?: string | null; ota_guest_phone?: string | null } | null | undefined,
  guest: GuestFormSlice
): GuestFormSlice {
  if (channel !== "ota" || !ota) return guest;
  const email = String(ota.ota_guest_email ?? "").trim();
  const phone = String(ota.ota_guest_phone ?? "").trim();
  const next = { ...guest };
  if (email) {
    next.email = email;
    next.document_type = "Email";
    next.document_number = email;
  }
  if (phone) {
    next.phone = phone;
  }
  return next;
}

/** `room_id` pode estar vazio em reservas OTA; o embed `rooms` traz o quarto atribuído. */
function resolveRoomIdFromReservationData(data: Record<string, unknown>): string {
  const raw = data.room_id;
  if (raw != null && String(raw).trim() !== "") return String(raw).trim();
  const emb = data.rooms as { id?: string } | { id?: string }[] | null | undefined;
  if (Array.isArray(emb)) return emb[0]?.id ? String(emb[0].id).trim() : "";
  if (emb && typeof emb === "object" && emb.id != null) return String(emb.id).trim();
  return "";
}

interface ReservationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
  reservationId?: string; // Para edição
  initialEditMode?: boolean; // Para abrir diretamente em modo de edição
  initialData?: {
    checkin_date?: string;
    checkout_date?: string;
    category_id?: string;
    room_id?: string;
    channel?: string;
    pricing_plan_id?: string;
    adults?: number;
    children?: number;
    total_amount?: number;
    action?: "confirmed" | "blocked" | "preregistration";
  }; // Para pré-preencher ao criar nova reserva
}

export const ReservationDialog = ({ 
  open, 
  onOpenChange, 
  onSuccess,
  reservationId,
  initialEditMode = false,
  initialData
}: ReservationDialogProps) => {
  const { createReservation, updateReservation, isCreating, isUpdating, cancelReservation } = useReservationActions();
  const { calculatePrice, calculateNightlyBreakdown } = usePricing();
  const { settings: hotelSettings } = useHotelSettings();
  const { ratePlans } = useRateSystem();
  const { canDelete, canBilled } = usePermissions();
  const [isEditMode, setIsEditMode] = useState(false);
  const canShowBillingSection = canBilled("read") || canBilled("create") || canBilled("update");
  const canEditBillingFields =
    reservationId && isEditMode ? canBilled("update") : canBilled("create");
  const queryClient = useQueryClient();
  const { selectedEstablishment } = useEstablishment();
  const tenantCompanyId = selectedEstablishment?.company_id;

  const [billingMode, setBillingMode] = useState<ReservationBillingMode>("prepaid");
  const [crmCompanyId, setCrmCompanyId] = useState("");
  const [billingDueDate, setBillingDueDate] = useState("");
  const [billingPurchaseOrder, setBillingPurchaseOrder] = useState("");
  const [billingCostCenter, setBillingCostCenter] = useState("");
  const [billingNotesExtra, setBillingNotesExtra] = useState("");
  const [billingAllocation, setBillingAllocation] = useState<Record<string, BillingPayer>>({ base: "guest" });
  const [postCreateReservationId, setPostCreateReservationId] = useState<string | null>(null);
  const viewReservationId = reservationId ?? postCreateReservationId ?? undefined;
  const [loading, setLoading] = useState(false);
  const [availableRooms, setAvailableRooms] = useState<any[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);

  const [calculatedTotal, setCalculatedTotal] = useState<number>(0);
  const [nightlyQuoteLines, setNightlyQuoteLines] = useState<
    Array<{ date: string; dayLabel: string; amount: number }>
  >([]);
  const [includeCleaningInQuote, setIncludeCleaningInQuote] = useState(true);
  const [includeParkingInQuote, setIncludeParkingInQuote] = useState(true);
  const [isManualPrice, setIsManualPrice] = useState(false); // Flag para indicar que o preço foi definido manualmente
  const [promotionCode, setPromotionCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<any>(null); // Cupom aplicado
  const [validatingCoupon, setValidatingCoupon] = useState(false); // Validando cupom
  
  // Estados para taxas/serviços
  const { serviceFees } = useServiceFees();
  const {
    serviceFees: reservationServiceFees,
    addServiceFee,
    updateServiceFee,
    removeServiceFee,
    isAdding: isAddingServiceFee,
    isUpdating: isUpdatingServiceFee,
  } = useReservationServiceFees(viewReservationId);
  const [addServiceFeeDialogOpen, setAddServiceFeeDialogOpen] = useState(false);
  const [selectedServiceFee, setSelectedServiceFee] = useState<{ id: string; name: string; description?: string } | null>(null);
  const [editingServiceFee, setEditingServiceFee] = useState<{ id: string; amount: number; quantity: number; notes?: string } | null>(null);
  const [serviceFeeSuggest, setServiceFeeSuggest] = useState<{
    amount: number;
    quantity: number;
    quantityHint?: string;
  } | null>(null);

  const [calculatingPrice, setCalculatingPrice] = useState(false);
  const [createNewClient, setCreateNewClient] = useState(true); // Sempre criar novo cliente
  const [creatingClient, setCreatingClient] = useState(false);
  
  // Estados para busca automática por documento
  const [searchingFinancialClient, setSearchingFinancialClient] = useState(false);
  const [searchingGuestClient, setSearchingGuestClient] = useState(false);
  const [foundFinancialClientId, setFoundFinancialClientId] = useState<string | null>(null);
  const [foundGuestClientId, setFoundGuestClientId] = useState<string | null>(null);
  
  // Estados para busca inicial
  const [searchStep, setSearchStep] = useState<"initial" | "found" | "not_found">("initial");
  const [initialSearchDocument, setInitialSearchDocument] = useState("");
  const [initialSearchDocumentType, setInitialSearchDocumentType] = useState("CPF");
  const [searchingInitialClient, setSearchingInitialClient] = useState(false);
  const [initialCrmCompanyMatches, setInitialCrmCompanyMatches] = useState<CrmB2bCompany[]>([]);
  /** Responsável financeiro é pessoa jurídica (empresa CNPJ), hóspede separado. */
  const [financialResponsibleIsCompany, setFinancialResponsibleIsCompany] = useState(false);
  const [financialCrmCompanyMatches, setFinancialCrmCompanyMatches] = useState<CrmB2bCompany[]>([]);

  const initialSearchIsCnpj = initialSearchDocumentType === "CNPJ";

  const [formData, setFormData] = useState({
    client_id: "",
    category_id: "",
    room_id: "",
    checkin_date: "",
    checkout_date: "",
    checkin_time: "",
    checkout_time: "",
    adults: 1,
    children: 0,
    channel: "direct",
    pricing_plan_id: "",
    notes: "",
  });

  const [reservationAction, setReservationAction] = useState<"confirmed" | "blocked" | "preregistration" | null>(null);
  const [expirationDate, setExpirationDate] = useState("");
  const [expirationTime, setExpirationTime] = useState("23:59");
  const [blockReason, setBlockReason] = useState("");
  const [showPastDateAlert, setShowPastDateAlert] = useState(false);
  const [pendingReservationData, setPendingReservationData] = useState<any>(null);

  const [clientData, setClientData] = useState({
    full_name: "",
    email: "",
    phone: "",
    document_number: "",
    document_type: "CPF",
  });

  // Estados para responsável financeiro e hóspede
  const [clientType, setClientType] = useState<"guest" | "financial">("guest");
  const [hasFinancialResponsible, setHasFinancialResponsible] = useState(false);
  const [financialResponsibleData, setFinancialResponsibleData] = useState({
    full_name: "",
    email: "",
    phone: "",
    document_number: "",
    document_type: "CPF",
  });
  const [guestData, setGuestData] = useState({
    full_name: "",
    email: "",
    phone: "",
    document_number: "",
    document_type: "CPF",
  });

  // Estados para modal de pagamento
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [currentReservation, setCurrentReservation] = useState<any | null>(null);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);

  const loadRoomsForReservation = useCallback(
    async (
      categoryId: string,
      checkinDate: string,
      checkoutDate: string,
      roomIdForInclude: string,
      excludeReservationId: string | undefined
    ) => {
      if (!categoryId) {
        setAvailableRooms([]);
        return;
      }

      setLoadingRooms(true);
      try {
        if (
          checkinDate &&
          checkoutDate &&
          new Date(checkoutDate) > new Date(checkinDate)
        ) {
          let rooms = await getAvailableRooms(
            categoryId,
            checkinDate,
            checkoutDate,
            roomIdForInclude || undefined,
            excludeReservationId
          );
          if (
            excludeReservationId &&
            roomIdForInclude &&
            !rooms.some((r) => r.id === roomIdForInclude)
          ) {
            const { data: currentRoom } = await supabase
              .from("rooms")
              .select("*")
              .eq("id", roomIdForInclude)
              .maybeSingle();
            if (currentRoom) {
              rooms = [currentRoom, ...rooms];
            }
          }
          setAvailableRooms(rooms);
        } else {
          const { data: rooms, error } = await supabase
            .from("rooms")
            .select("*")
            .eq("category_id", categoryId)
            .eq("is_blocked", false)
            .order("room_number");

          if (error) throw error;

          let finalRooms = rooms || [];
          if (
            excludeReservationId &&
            roomIdForInclude &&
            !finalRooms.find((r) => r.id === roomIdForInclude)
          ) {
            const { data: currentRoom } = await supabase
              .from("rooms")
              .select("*")
              .eq("id", roomIdForInclude)
              .maybeSingle();
            if (currentRoom) {
              finalRooms = [currentRoom, ...finalRooms];
            }
          }
          setAvailableRooms(finalRooms);
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Erro ao buscar quartos";
        console.error("Erro ao buscar quartos:", error);
        toast.error(message);
        setAvailableRooms([]);
      } finally {
        setLoadingRooms(false);
      }
    },
    []
  );

  // Buscar clientes
  const { data: clients } = useQuery({
    queryKey: ["clients"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("clients")
        .select("id, full_name, email")
        .order("full_name");

      if (error) throw error;
      return data;
    },
  });

  // Buscar categorias filtradas por estabelecimento
  const { data: categories } = useQuery({
    queryKey: ["room_categories", localStorage.getItem("selectedEstablishmentId")],
    queryFn: async () => {
      const establishmentId = localStorage.getItem("selectedEstablishmentId");
      let query = supabase
        .from("room_categories")
        .select("*")
        .order("name");

      if (establishmentId) {
        query = query.eq("establishment_id", establishmentId);
      }

      const { data, error } = await query;

      if (error) throw error;
      
      // Remover duplicatas baseado no ID
      if (data) {
        const uniqueCategories = Array.from(
          new Map(data.map((cat) => [cat.id, cat])).values()
        );
        return uniqueCategories;
      }
      
      return data;
    },
  });

  const quoteCategoryBuildingId = useMemo(() => {
    const cat = categories?.find((c) => c.id === formData.category_id);
    return (cat as { building_id?: string | null } | undefined)?.building_id ?? null;
  }, [categories, formData.category_id]);

  const scopedServiceFeesForQuote = useMemo(
    () => filterServiceFeesForReservation(serviceFees ?? [], quoteCategoryBuildingId),
    [serviceFees, quoteCategoryBuildingId],
  );

  const { data: cleaningFeeConfig } = useCleaningFeeConfig(quoteCategoryBuildingId);
  const { data: parkingFeeConfig } = useParkingFeeConfig(quoteCategoryBuildingId);
  const cleaningConfigured = isCleaningFeeConfigured(cleaningFeeConfig);
  const parkingConfigured = isParkingFeeConfigured(parkingFeeConfig);

  const openServiceFeeDialog = (
    fee: { id: string; name: string; description?: string; service_kind?: string | null },
    existing: { id: string; amount: number; quantity: number; notes?: string } | null,
  ) => {
    setSelectedServiceFee(fee);
    setEditingServiceFee(existing);
    if (!existing) {
      const kind = fee.service_kind;
      if (
        kind === PARKING_FEE_KIND &&
        parkingConfigured &&
        parkingFeeConfig &&
        formData.checkin_date &&
        formData.checkout_date
      ) {
        const nights = calculateNights(formData.checkin_date, formData.checkout_date);
        const { amount, quantity } = computeParkingFeeTotal(parkingFeeConfig, nights);
        const quantityHint =
          parkingFeeConfig.billingMode === "daily"
            ? `${nights} diária(s) entre check-in e check-out da reserva`
            : "Valor único para o período da reserva (check-in → check-out)";
        setServiceFeeSuggest({ amount, quantity, quantityHint });
      } else {
        setServiceFeeSuggest(null);
      }
    } else {
      setServiceFeeSuggest(null);
    }
    setAddServiceFeeDialogOpen(true);
  };

  const persistParkingIfNeeded = async (created: {
    id: string;
    reservation_code?: string | null;
    establishment_id?: string | null;
    client_id?: string | null;
    guest_id?: string | null;
    guest_name?: string | null;
  }) => {
    if (!includeParkingInQuote || !parkingConfigured) {
      return;
    }
    const establishmentId =
      created.establishment_id || getSelectedEstablishmentId() || "";
    if (!establishmentId) return;

    try {
      const result = await provisionParkingForLodgingReservation({
        lodgingReservationId: created.id,
        establishmentId,
        buildingId: quoteCategoryBuildingId,
        checkinDate: formData.checkin_date,
        checkoutDate: formData.checkout_date,
        clientId: created.client_id ?? formData.client_id,
        guestId: created.guest_id ?? formData.guest_id ?? created.client_id,
        guestName: created.guest_name ?? clientData.full_name ?? formData.guest_name ?? null,
        adults: formData.adults,
        children: formData.children,
        lodgingReservationCode: created.reservation_code ?? undefined,
      });
      if (result.warning) {
        toast.warning(result.warning);
      } else if (result.parkingReservationId) {
        toast.success("Estacionamento: taxa incluída e vaga reservada no mapa.");
      }
      queryClient.invalidateQueries({ queryKey: ["reservation_service_fees", created.id] });
      queryClient.invalidateQueries({ queryKey: ["reservations"] });
      queryClient.invalidateQueries({ queryKey: ["occupancy_map_rooms"] });
    } catch (e) {
      console.error(e);
      toast.error("Reserva criada, mas não foi possível vincular o estacionamento.");
    }
  };

  const persistReservationBillingMeta = async (reservationId: string) => {
    const billingCompany = crmB2bCompanies.find((c) => c.id === crmCompanyId);
    const billingTermDays = billingCompany
      ? resolvePaymentTermDays(parseCommercialTerms(billingCompany.commercial_terms))
      : 30;
    const shouldLinkCrmCompany =
      Boolean(crmCompanyId) &&
      (isBilledReservationMode(billingMode) || financialResponsibleIsCompany);

    try {
      const { error } = await supabase
        .from("reservations")
        .update({
          billing_mode: billingMode,
          billing_details: isBilledReservationMode(billingMode)
            ? buildBillingDetailsPayload({
                allocation: billingAllocation,
                paymentTermDays: billingTermDays,
                dueDate: billingDueDate,
                purchaseOrder: billingPurchaseOrder,
                costCenter: billingCostCenter,
                billingNotes: billingNotesExtra,
              })
            : {},
          crm_company_id: shouldLinkCrmCompany ? crmCompanyId : null,
        })
        .eq("id", reservationId);
      if (error) {
        console.error("Erro ao gravar faturamento da reserva:", error);
        toast.error("Reserva criada, mas não foi possível salvar o modo de faturamento.");
        return;
      }
      if (isBilledReservationMode(billingMode) && crmCompanyId) {
        const { error: syncArError } = await supabase.rpc("sync_billed_reservation_company_receivable", {
          p_reservation_id: reservationId,
          p_finalize: false,
        });
        if (syncArError) {
          console.warn("Sync AR empresa:", syncArError);
        }
      }
      const estId = getSelectedEstablishmentId();
      if (isBilledReservationMode(billingMode) && crmCompanyId && estId) {
        queryClient.invalidateQueries({ queryKey: ["crm-company-financial", crmCompanyId] });
        queryClient.invalidateQueries({ queryKey: ["corporate-billing-dashboard", estId] });
      }
    } catch (e) {
      console.error(e);
    }
  };

  const persistCleaningFeeIfNeeded = async (createdReservationId: string) => {
    if (!includeCleaningInQuote || !cleaningConfigured || !cleaningFeeConfig?.serviceFeeId) {
      return;
    }
    try {
      await attachCleaningFeeToReservation({
        reservationId: createdReservationId,
        serviceFeeId: cleaningFeeConfig.serviceFeeId,
        amount: cleaningFeeConfig.amount,
      });
      queryClient.invalidateQueries({ queryKey: ["reservation_service_fees", createdReservationId] });
    } catch (e) {
      console.error(e);
      toast.error("Reserva criada, mas não foi possível vincular a taxa de limpeza.");
    }
  };

  // Calcular total incluindo taxas, limpeza na cotação e desconto do cupom
  const { data: crmB2bCompanies = [], isLoading: crmCompaniesLoading } = useQuery({
    queryKey: ["crm-b2b", tenantCompanyId, "reservation-dialog"],
    queryFn: () => listCrmB2bCompanies(tenantCompanyId!),
    enabled: !!tenantCompanyId && open,
  });

  const lodgingBaseForBilling = useMemo(() => {
    const baseTotal = calculatedTotal || 0;
    return appliedCoupon && appliedCoupon.valid ? appliedCoupon.final_amount : baseTotal;
  }, [calculatedTotal, appliedCoupon]);

  const billingFeeLines: BillingFeeLine[] = useMemo(() => {
    const lines: BillingFeeLine[] = [];
    reservationServiceFees.forEach((fee: any) => {
      const amt = Number(fee.amount || 0) * Number(fee.quantity || 1);
      if (amt <= 0) return;
      lines.push({
        key: `fee-${fee.id}`,
        label: displayServiceFeeName(fee.service_fees) || fee.service_fees?.name || "Taxa",
        amount: amt,
      });
    });
    if (!reservationId && cleaningConfigured && includeCleaningInQuote && cleaningFeeConfig?.amount) {
      lines.push({
        key: "quote-cleaning",
        label: "Taxa de limpeza (cotação)",
        amount: Number(cleaningFeeConfig.amount),
      });
    }
    if (!reservationId && parkingConfigured && includeParkingInQuote && parkingFeeConfig) {
      const nights = calculateNights(formData.checkin_date, formData.checkout_date);
      const b = computeParkingFeeTotal(parkingFeeConfig, nights);
      const amt = b.amount * b.quantity;
      if (amt > 0) {
        lines.push({
          key: "quote-parking",
          label: "Estacionamento (cotação)",
          amount: amt,
        });
      }
    }
    return lines;
  }, [
    reservationServiceFees,
    reservationId,
    cleaningConfigured,
    includeCleaningInQuote,
    cleaningFeeConfig?.amount,
    parkingConfigured,
    includeParkingInQuote,
    parkingFeeConfig,
    formData.checkin_date,
    formData.checkout_date,
  ]);

  useEffect(() => {
    if (!isBilledReservationMode(billingMode)) return;
    setHasFinancialResponsible(true);
    setBillingAllocation((prev) => {
      const next = defaultAllocationForFees(lodgingBaseForBilling, billingFeeLines, billingMode);
      return { ...next, ...prev };
    });
  }, [billingMode, lodgingBaseForBilling, billingFeeLines]);

  useEffect(() => {
    if (!crmCompanyId || !isBilledReservationMode(billingMode)) return;
    const company = crmB2bCompanies.find((c) => c.id === crmCompanyId);
    const terms = parseCommercialTerms(company?.commercial_terms);
    setBillingDueDate(suggestDueDate(formData.checkin_date, terms));
  }, [crmCompanyId, billingMode, formData.checkin_date, crmB2bCompanies]);

  const resetBillingForm = useCallback(() => {
    setBillingMode("prepaid");
    setCrmCompanyId("");
    setBillingDueDate("");
    setBillingPurchaseOrder("");
    setBillingCostCenter("");
    setBillingNotesExtra("");
    setBillingAllocation({ base: "guest" });
  }, []);

  const totalWithFees = useMemo(() => {
    const baseTotal = calculatedTotal || 0;
    const feesTotal = reservationServiceFees.reduce((sum: number, fee: any) => {
      return sum + Number(fee.amount || 0) * Number(fee.quantity || 1);
    }, 0);

    const discountedBase =
      appliedCoupon && appliedCoupon.valid ? appliedCoupon.final_amount : baseTotal;

    const quoteCleaning =
      !reservationId && cleaningConfigured && includeCleaningInQuote
        ? Number(cleaningFeeConfig?.amount || 0)
        : 0;

    const quoteParking =
      !reservationId && parkingConfigured && includeParkingInQuote && parkingFeeConfig
        ? (() => {
            const nights = calculateNights(formData.checkin_date, formData.checkout_date);
            const b = computeParkingFeeTotal(parkingFeeConfig, nights);
            return b.amount * b.quantity;
          })()
        : 0;

    return discountedBase + feesTotal + quoteCleaning + quoteParking;
  }, [
    calculatedTotal,
    reservationServiceFees,
    appliedCoupon,
    reservationId,
    cleaningConfigured,
    includeCleaningInQuote,
    cleaningFeeConfig?.amount,
    parkingConfigured,
    includeParkingInQuote,
    parkingFeeConfig,
    formData.checkin_date,
    formData.checkout_date,
  ]);

  const linkCrmCompanyToFinancial = useCallback((company: CrmB2bCompany) => {
    const establishmentId =
      selectedEstablishment?.id || localStorage.getItem("selectedEstablishmentId");
    setCrmCompanyId(company.id);
    setFinancialResponsibleData(financialDataFromCrmCompany(company));
    setFoundFinancialClientId(resolveCrmBillingClientId(company, establishmentId));
    setFinancialCrmCompanyMatches([]);
  }, [selectedEstablishment?.id]);

  const selectClientTypeCompany = useCallback(() => {
    setHasFinancialResponsible(true);
    setFinancialResponsibleIsCompany(true);
    if (clientData.document_type === "CNPJ" && clientData.full_name) {
      setFinancialResponsibleData({ ...clientData });
      setFoundFinancialClientId(foundGuestClientId);
    } else {
      setFinancialResponsibleData((prev) => ({
        ...prev,
        document_type: "CNPJ",
        document_number:
          initialSearchDocumentType === "CNPJ" && !isCnpjNameSearch(initialSearchDocument)
            ? initialSearchDocument
            : prev.document_type === "CNPJ"
              ? prev.document_number
              : "",
      }));
    }
    setGuestData({
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    });
    setFoundGuestClientId(null);
    setClientData({
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    });
  }, [
    initialSearchDocument,
    initialSearchDocumentType,
    clientData,
    foundGuestClientId,
  ]);

  const selectClientTypePerson = useCallback(() => {
    if (!financialResponsibleIsCompany && hasFinancialResponsible) return;
    setFinancialResponsibleIsCompany(false);
    setFinancialCrmCompanyMatches([]);
    if (!financialResponsibleData.full_name && clientData.full_name) {
      setFinancialResponsibleData({ ...clientData });
      setFoundFinancialClientId(foundGuestClientId);
      toast.info("Dados movidos para o responsável financeiro. Cadastre o hóspede abaixo.");
    }
    setClientData({
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    });
    setFoundGuestClientId(null);
    setHasFinancialResponsible(true);
  }, [
    financialResponsibleIsCompany,
    hasFinancialResponsible,
    financialResponsibleData.full_name,
    clientData,
    foundGuestClientId,
  ]);

  const consolidateToUnifiedGuest = useCallback(() => {
    let consolidatedData = {
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    };
    let consolidatedId: string | null = null;

    if (guestData.full_name) {
      consolidatedData = { ...guestData };
      consolidatedId = foundGuestClientId;
      toast.info("Dados do hóspede movidos para o cliente único.");
    } else if (financialResponsibleData.full_name) {
      consolidatedData = { ...financialResponsibleData };
      consolidatedId = foundFinancialClientId;
      toast.info("Dados do responsável financeiro movidos para o cliente único.");
    }

    setClientData(consolidatedData);
    setFoundGuestClientId(consolidatedId);
    setGuestData({
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    });
    setFinancialResponsibleData({
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    });
    setFoundFinancialClientId(null);
    setFinancialResponsibleIsCompany(false);
    setFinancialCrmCompanyMatches([]);
    setCrmCompanyId("");
    setHasFinancialResponsible(false);
  }, [guestData, financialResponsibleData, foundGuestClientId, foundFinancialClientId]);

  const applyCrmCompanyAsFinancialResponsible = useCallback((company: CrmB2bCompany) => {
    const establishmentId =
      selectedEstablishment?.id || localStorage.getItem("selectedEstablishmentId");
    const fin = financialDataFromCrmCompany(company);
    setHasFinancialResponsible(true);
    setFinancialResponsibleIsCompany(true);
    setFinancialResponsibleData(fin);
    setCrmCompanyId(company.id);
    setFoundFinancialClientId(resolveCrmBillingClientId(company, establishmentId));
    setGuestData({
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    });
    setFoundGuestClientId(null);
    setClientData({
      full_name: "",
      email: "",
      phone: "",
      document_number: "",
      document_type: "CPF",
    });
    setInitialCrmCompanyMatches([]);
    setFinancialCrmCompanyMatches([]);
    setSearchStep("found");
    toast.success(`Empresa "${crmCompanyDisplayName(company)}" encontrada no CRM!`);
  }, [selectedEstablishment?.id]);

  const resolveSearchEstablishmentId = useCallback((): string | null => {
    const raw = selectedEstablishment?.id || localStorage.getItem("selectedEstablishmentId");
    if (!raw || !isValidUuidForClientLookup(raw)) return null;
    return String(raw).trim();
  }, [selectedEstablishment?.id]);

  const queryClientsMatchingDocument = async (
    documentType: string,
    rawQuery: string,
    establishmentId: string | null,
  ) => {
    const estabId =
      establishmentId && isValidUuidForClientLookup(establishmentId) ? establishmentId : null;

    const broadCnpjSearch =
      documentType === "CNPJ" &&
      (isCnpjNameSearch(rawQuery) || stripDocumentDigits(rawQuery).length >= 8);

    if (documentType === "CNPJ" && isCnpjNameSearch(rawQuery)) {
      let query = supabase
        .from("clients")
        .select("*")
        .eq("document_type", documentType)
        .ilike("full_name", `%${escapeIlikePattern(rawQuery.trim())}%`);
      if (estabId) query = query.eq("establishment_id", estabId);
      const { data, error } = await query.order("created_at", { ascending: false }).limit(20);
      if (error) throw error;
      return data ?? [];
    }

    let query = supabase.from("clients").select("*").eq("document_type", documentType);
    if (estabId) {
      query = query.eq("establishment_id", estabId);
    }

    if (broadCnpjSearch) {
      const { data, error } = await query.order("created_at", { ascending: false }).limit(150);
      if (error) throw error;
      return (data ?? []).filter((c) => clientMatchesDocumentQuery(c, documentType, rawQuery));
    }

    const { data, error } = await query
      .eq("document_number", rawQuery)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw error;
    return data ?? [];
  };

  const searchFinancialCompany = async () => {
    const raw = financialResponsibleData.document_number.trim();
    const nameQuery = financialResponsibleData.full_name.trim();
    const canSearch =
      canSubmitDocumentSearch("CNPJ", raw) ||
      (nameQuery.length >= 3 && isCnpjNameSearch(nameQuery));
    if (!canSearch) {
      toast.error("Informe CNPJ (8+ dígitos) ou nome da empresa (3+ letras)");
      return;
    }
    const query = raw || nameQuery;
    const establishmentId = resolveSearchEstablishmentId();
    try {
      setSearchingFinancialClient(true);
      setFinancialCrmCompanyMatches([]);
      const clients = await queryClientsMatchingDocument("CNPJ", query, establishmentId);
      const crmHits = filterCrmCompaniesForLookup(crmB2bCompanies, query);
      if (clients.length > 0) {
        const c = clients[0];
        setFinancialResponsibleData({
          full_name: c.full_name || "",
          email: c.email || "",
          phone: c.phone || "",
          document_number: c.document_number || "",
          document_type: "CNPJ",
        });
        setFoundFinancialClientId(c.id);
        if (crmHits.length === 1) setCrmCompanyId(crmHits[0].id);
        toast.success(`Empresa "${c.full_name}" encontrada nos clientes do hotel.`);
        return;
      }
      if (crmHits.length > 1) {
        setFinancialCrmCompanyMatches(crmHits);
        toast.info("Várias empresas no CRM — selecione uma.");
        return;
      }
      if (crmHits.length === 1) {
        linkCrmCompanyToFinancial(crmHits[0]);
        toast.success(`Empresa "${crmCompanyDisplayName(crmHits[0])}" encontrada no CRM!`);
        return;
      }
      toast.info("Empresa não encontrada. Preencha os dados para cadastro.");
      setFoundFinancialClientId(null);
    } catch (e) {
      console.error(e);
      toast.error("Erro ao buscar empresa");
    } finally {
      setSearchingFinancialClient(false);
    }
  };

  // Função para busca inicial de cliente
  const searchInitialClient = async () => {
    if (!canSubmitDocumentSearch(initialSearchDocumentType, initialSearchDocument)) {
      toast.error(
        initialSearchDocumentType === "CNPJ"
          ? "Informe pelo menos 8 dígitos do CNPJ ou 3 letras do nome da empresa"
          : "Digite pelo menos 5 caracteres do documento",
      );
      return;
    }

    if (reservationId) {
      console.log("⚠️ Busca cancelada: editando reserva existente");
      return;
    }

    try {
      setSearchingInitialClient(true);
      setInitialCrmCompanyMatches([]);
      const establishmentId = resolveSearchEstablishmentId();
      const doc = initialSearchDocument.trim();

      let clients: Awaited<ReturnType<typeof queryClientsMatchingDocument>> = [];
      try {
        clients = await queryClientsMatchingDocument(
          initialSearchDocumentType,
          doc,
          establishmentId,
        );
      } catch (clientQueryErr) {
        console.warn("Busca em clients falhou, continuando com CRM:", clientQueryErr);
        if (initialSearchDocumentType !== "CNPJ") throw clientQueryErr;
      }

      if (clients.length > 1) {
        toast.warning(
          `Encontrados ${clients.length} cadastros com este critério. Usando o mais recente.`,
        );
      }

      const clientFound = clients.length > 0 ? clients[0] : null;
      let crmHits: CrmB2bCompany[] = [];

      if (initialSearchDocumentType === "CNPJ") {
        crmHits = filterCrmCompaniesForLookup(crmB2bCompanies, doc);
      }

      if (clientFound) {
        setClientData({
          full_name: clientFound.full_name || "",
          email: clientFound.email || "",
          phone: clientFound.phone || "",
          document_number: clientFound.document_number || "",
          document_type: clientFound.document_type || "CPF",
        });
        setFoundGuestClientId(clientFound.id);

        if (crmHits.length === 1) {
          setCrmCompanyId(crmHits[0].id);
        }

        setSearchStep("found");
        toast.success(`Cliente "${clientFound.full_name}" encontrado!`);
        return;
      }

      if (crmHits.length > 1) {
        setInitialCrmCompanyMatches(crmHits);
        toast.info("Várias empresas no CRM coincidem — selecione uma abaixo.");
        return;
      }

      if (crmHits.length === 1) {
        applyCrmCompanyAsFinancialResponsible(crmHits[0]);
        return;
      }

      setClientData({
        full_name: "",
        email: "",
        phone: "",
        document_number: isCnpjNameSearch(doc) ? "" : doc,
        document_type: initialSearchDocumentType,
      });
      setSearchStep("not_found");
      toast.info("Nenhum cliente ou empresa encontrado. Preencha os dados para cadastro.");
    } catch (error) {
      console.error("❌ Erro ao buscar cliente:", error);
      toast.error("Erro ao buscar cliente");
    } finally {
      setSearchingInitialClient(false);
    }
  };
  
  // Função para buscar cliente por documento (responsável financeiro e hóspede duplo)
  const searchClientByDocument = async (
    documentNumber: string,
    documentType: string,
    isFinancial: boolean,
    isSimpleMode: boolean = false,
  ) => {
    if (!canSubmitDocumentSearch(documentType, documentNumber)) return;

    if (reservationId) {
      console.log("⚠️ Busca cancelada: editando reserva existente");
      return;
    }

    const setSearching = isFinancial ? setSearchingFinancialClient : setSearchingGuestClient;
    const setFoundId = isFinancial ? setFoundFinancialClientId : setFoundGuestClientId;

    let setData;
    if (isSimpleMode) {
      setData = setClientData;
    } else {
      setData = isFinancial ? setFinancialResponsibleData : setGuestData;
    }

    try {
      setSearching(true);
      const establishmentId = localStorage.getItem("selectedEstablishmentId");
      const doc = documentNumber.trim();

      const clients = await queryClientsMatchingDocument(documentType, doc, establishmentId);

      if (clients.length > 1) {
        toast.warning(
          `Encontrados ${clients.length} cadastros com este critério. Usando o mais recente.`,
        );
      }

      const clientFound = clients.length > 0 ? clients[0] : null;

      if (clientFound) {
        const clientInfo = {
          full_name: clientFound.full_name || "",
          email: clientFound.email || "",
          phone: clientFound.phone || "",
          document_number: clientFound.document_number || "",
          document_type: clientFound.document_type || "CPF",
        };
        setData(clientInfo);
        setFoundId(clientFound.id);
        if (isFinancial && documentType === "CNPJ") {
          const crmHits = filterCrmCompaniesForLookup(crmB2bCompanies, doc);
          if (crmHits.length === 1) setCrmCompanyId(crmHits[0].id);
        }
        toast.success(`Cliente "${clientFound.full_name}" encontrado!`);
        return;
      }

      if (isFinancial && documentType === "CNPJ") {
        const crmHits = filterCrmCompaniesForLookup(crmB2bCompanies, doc);
        if (crmHits.length === 1) {
          const company = crmHits[0];
          setData(financialDataFromCrmCompany(company));
          setCrmCompanyId(company.id);
          setFoundId(resolveCrmBillingClientId(company, establishmentId));
          toast.success(`Empresa "${crmCompanyDisplayName(company)}" encontrada no CRM!`);
          return;
        }
        if (crmHits.length > 1) {
          toast.info("Várias empresas no CRM coincidem — refine a busca (CNPJ completo ou nome).");
          return;
        }
      }

      setFoundId(null);
      toast.info("Cliente não encontrado. Preencha os dados para cadastro.");
    } catch (error) {
      console.error("❌ Erro ao buscar cliente:", error);
      toast.error("Erro ao buscar cliente");
    } finally {
      setSearching(false);
    }
  };

  // Atualizar horários padrão quando as configurações do hotel mudarem
  useEffect(() => {
    if (hotelSettings && !reservationId && !formData.checkin_time && !formData.checkout_time) {
      const defaultCheckinTime = hotelSettings.checkin_time 
        ? hotelSettings.checkin_time.substring(0, 5) 
        : "14:00";
      const defaultCheckoutTime = hotelSettings.checkout_time 
        ? hotelSettings.checkout_time.substring(0, 5) 
        : "12:00";
      
      setFormData(prev => ({
        ...prev,
        checkin_time: prev.checkin_time || defaultCheckinTime,
        checkout_time: prev.checkout_time || defaultCheckoutTime,
      }));
    }
  }, [hotelSettings, reservationId]);

  // Resetar formulário quando abrir/fechar
  useEffect(() => {
    if (!open) {
      // Obter horários padrão do hotel
      const defaultCheckinTime = hotelSettings?.checkin_time 
        ? hotelSettings.checkin_time.substring(0, 5) 
        : "14:00";
      const defaultCheckoutTime = hotelSettings?.checkout_time 
        ? hotelSettings.checkout_time.substring(0, 5) 
        : "12:00";
      
      setFormData({
        client_id: "",
        category_id: "",
        room_id: "",
        checkin_date: "",
        checkout_date: "",
        checkin_time: defaultCheckinTime,
        checkout_time: defaultCheckoutTime,
        adults: 1,
        children: 0,
        channel: "direct",
        pricing_plan_id: "",
        notes: "",
      });
      setClientData({
        full_name: "",
        email: "",
        phone: "",
        document_number: "",
        document_type: "CPF",
      });
      setFinancialResponsibleData({
        full_name: "",
        email: "",
        phone: "",
        document_number: "",
        document_type: "CPF",
      });
      setGuestData({
        full_name: "",
        email: "",
        phone: "",
        document_number: "",
        document_type: "CPF",
      });
      setHasFinancialResponsible(false);
      setFinancialResponsibleIsCompany(false);
      setFinancialCrmCompanyMatches([]);
      resetBillingForm();
      setCreateNewClient(true); // Sempre em modo de cadastro
      setFoundFinancialClientId(null);
      setFoundGuestClientId(null);
      setSearchStep("initial");
      setInitialSearchDocument("");
      setInitialSearchDocumentType("CPF");
      setPromotionCode("");
      setAppliedCoupon(null);
      setReservationAction(null);
      setExpirationDate("");
      setExpirationTime("23:59");
      setBlockReason("");
    } else if (open && !reservationId && initialData) {
      // Pré-preencher com dados iniciais ao criar nova reserva
      setFormData(prev => {
        // Se initialData tem pricing_plan_id, usar ele (mesmo que seja string vazia, significa que não foi selecionado)
        // Se não tem, manter o valor anterior ou string vazia
        const pricingPlanId = initialData.pricing_plan_id !== undefined 
          ? initialData.pricing_plan_id 
          : (prev.pricing_plan_id || "");
        
        return {
        ...prev,
        checkin_date: initialData.checkin_date || prev.checkin_date,
        checkout_date: initialData.checkout_date || prev.checkout_date,
        category_id: initialData.category_id || prev.category_id,
        room_id: initialData.room_id || prev.room_id,
        channel: initialData.channel || prev.channel,
          pricing_plan_id: pricingPlanId,
          adults: initialData.adults !== undefined ? initialData.adults : prev.adults,
          children: initialData.children !== undefined ? initialData.children : prev.children,
        };
      });
      setReservationAction(initialData.action || null);
      if (initialData.total_amount) {
        setCalculatedTotal(initialData.total_amount);
        setIsManualPrice(true); // Marcar como preço manual quando vem do initialData
      } else {
        setIsManualPrice(false); // Resetar se não houver valor manual
      }
    }
  }, [open, reservationId, initialData]);

  useEffect(() => {
    if (!open) setPostCreateReservationId(null);
  }, [open]);

  // Buscar reserva para edição
  useEffect(() => {
    if (viewReservationId && open) {
      // Ao abrir uma reserva existente, iniciar em modo de VISUALIZAÇÃO
      // A menos que initialEditMode seja true (quando vem de "Editar Responsável e Hóspede")
      setIsEditMode(initialEditMode || false);
      
      const fetchReservation = async () => {
        const { data, error } = await supabase
          .from("reservations")
          .select(`
            *, 
            financial_responsible:clients!client_id(full_name, email, phone, document_number, document_type),
            guest:clients!guest_id(full_name, email, phone, document_number, document_type),
            rooms(id, room_number)
          `)
          .eq("id", viewReservationId)
          .single();

        if (error) {
          setCurrentReservation(null);
          toast.error("Erro ao carregar reserva");
          return;
        }
        
        // Buscar informações do usuário que cancelou separadamente
        let cancelledByUser = null;
        if (data?.cancelled_by) {
          const { data: userData } = await supabase
            .from("users")
            .select("id, email, full_name")
            .eq("id", data.cancelled_by)
            .single();
          
          if (userData) {
            cancelledByUser = userData;
          }
        }

        if (data) {
          // Não permitir editar apenas bloqueios através deste modal
          if (data.status === "blocked") {
            toast.error("Bloqueios não podem ser editados através deste modal. Use o modal específico de bloqueios.");
            onOpenChange(false);
            return;
          }

          const { data: otaRow } = await supabase
            .from("ota_reservations")
            .select("ota_guest_email, ota_guest_phone")
            .eq("reservation_id", viewReservationId)
            .maybeSingle();

          // Obter horários padrão do hotel se não houver horários específicos na reserva
          const defaultCheckinTime = hotelSettings?.checkin_time 
            ? hotelSettings.checkin_time.substring(0, 5) 
            : "14:00";
          const defaultCheckoutTime = hotelSettings?.checkout_time 
            ? hotelSettings.checkout_time.substring(0, 5) 
            : "12:00";

          const dr = data as Record<string, unknown>;
          const resolvedRoomId = resolveRoomIdFromReservationData(dr);

          const billingRow = data as {
            billing_mode?: ReservationBillingMode;
            crm_company_id?: string | null;
            billing_details?: unknown;
          };
          if (billingRow.billing_mode) setBillingMode(billingRow.billing_mode);
          else setBillingMode("prepaid");
          setCrmCompanyId(billingRow.crm_company_id || "");
          const parsedBilling = parseReservationBillingDetails(billingRow.billing_details);
          setBillingPurchaseOrder(parsedBilling.purchase_order || "");
          setBillingCostCenter(parsedBilling.cost_center || "");
          setBillingNotesExtra(parsedBilling.billing_notes || "");
          if (parsedBilling.due_date) setBillingDueDate(parsedBilling.due_date);
          if (parsedBilling.allocation) setBillingAllocation(parsedBilling.allocation);
          if (isBilledReservationMode(billingRow.billing_mode || "prepaid")) {
            setHasFinancialResponsible(true);
          }

          setFormData({
            client_id: isValidUuidForClientLookup(data.client_id) ? String(data.client_id) : "",
            category_id: data.category_id,
            room_id: resolvedRoomId,
            checkin_date: data.checkin_date,
            checkout_date: data.checkout_date,
            checkin_time: data.checkin_time ? data.checkin_time.substring(0, 5) : defaultCheckinTime,
            checkout_time: data.checkout_time ? data.checkout_time.substring(0, 5) : defaultCheckoutTime,
            adults: data.adults,
            children: data.children,
            channel: data.channel || "direct",
            pricing_plan_id: data.pricing_plan_id || "",
            notes: data.notes || "",
          });

          await loadRoomsForReservation(
            data.category_id,
            data.checkin_date,
            data.checkout_date,
            resolvedRoomId,
            viewReservationId || undefined
          );
          
          // Armazenar dados completos da reserva para o modal de pagamento
          setCurrentReservation({
            ...data,
            guest_name: data.guest?.full_name || data.financial_responsible?.full_name,
            cancelled_by_user: cancelledByUser,
          });

          // Carregar cupom aplicado se houver
          if (data.coupon_id) {
            const { data: couponData } = await supabase
              .from("discount_coupons")
              .select("code, name, discount_type, discount_value, apply_to")
              .eq("id", data.coupon_id)
              .single();
            
            if (couponData) {
              // Calcular desconto aplicado
              const checkin = new Date(data.checkin_date + 'T12:00:00');
              const checkout = new Date(data.checkout_date + 'T12:00:00');
              const nights = Math.ceil((checkout.getTime() - checkin.getTime()) / (1000 * 60 * 60 * 24));
              
              // Validar cupom novamente para obter informações completas
              const establishmentId = localStorage.getItem("selectedEstablishmentId");
              if (establishmentId) {
                const { data: validationData } = await supabase.rpc('validate_and_apply_discount', {
                  p_code: couponData.code,
                  p_establishment_id: establishmentId,
                  p_total_amount: data.total_amount,
                  p_nights: nights,
                });
                
                if (validationData && validationData.valid) {
                  setAppliedCoupon(validationData);
                  setPromotionCode(couponData.code);
                }
              }
            }
          }

          // Carregar dados completos do cliente para exibir no formulário (reservas OTA podem não ter client_id)
          const applyGuestFromReservationRow = () => {
            const dr = data as Record<string, unknown>;
            const name =
              String(dr.guest_name || "").trim() ||
              String((data as { guest?: { full_name?: string } }).guest?.full_name || "").trim() ||
              String(
                (data as { financial_responsible?: { full_name?: string } }).financial_responsible?.full_name || ""
              ).trim() ||
              "Hóspede";
            const base: GuestFormSlice = {
              full_name: name,
              email: String(dr.guest_email || "").trim(),
              phone: String(dr.guest_phone || "").trim(),
              document_number: "",
              document_type: "CPF",
            };
            setClientData(mergeOtaChannelGuestContact(data.channel, otaRow, base));
            setFoundGuestClientId(null);
            setFoundFinancialClientId(null);
            setHasFinancialResponsible(false);
            setSearchStep("found");
          };

          if (!isValidUuidForClientLookup(data.client_id)) {
            if (isValidUuidForClientLookup(data.guest_id)) {
              const { data: guestOnlyRows, error: guestOnlyErr } = await supabase
                .from("clients")
                .select("*")
                .eq("id", data.guest_id)
                .order("created_at", { ascending: false })
                .limit(1);
              const guestOnly = guestOnlyRows && guestOnlyRows.length > 0 ? guestOnlyRows[0] : null;
              if (!guestOnlyErr && guestOnly) {
                setClientData(
                  mergeOtaChannelGuestContact(data.channel, otaRow, {
                    full_name: guestOnly.full_name || "",
                    email: guestOnly.email || "",
                    phone: guestOnly.phone || "",
                    document_number: guestOnly.document_number || "",
                    document_type: guestOnly.document_type || "CPF",
                  })
                );
                setFoundGuestClientId(String(data.guest_id));
                setFoundFinancialClientId(null);
                setHasFinancialResponsible(false);
                setSearchStep("found");
              } else if (guestOnlyErr) {
                console.error("Erro ao carregar cliente (hóspede):", guestOnlyErr);
                toast.error("Erro ao carregar dados do cliente");
              } else {
                applyGuestFromReservationRow();
              }
            } else {
              applyGuestFromReservationRow();
            }
          } else {
            const { data: clientDataArray, error: clientError } = await supabase
              .from("clients")
              .select("*")
              .eq("id", data.client_id)
              .order("created_at", { ascending: false })
              .limit(1);

            const clientData = clientDataArray && clientDataArray.length > 0 ? clientDataArray[0] : null;

            if (!clientError && clientData) {
              // Verificar se há guest_id diferente (modo duplo)
              if (
                data.guest_id &&
                data.guest_id !== data.client_id &&
                isValidUuidForClientLookup(data.guest_id)
              ) {
                // Modo duplo: Responsável financeiro diferente do hóspede
                setFinancialResponsibleData({
                  full_name: clientData.full_name || "",
                  email: clientData.email || "",
                  phone: clientData.phone || "",
                  document_number: clientData.document_number || "",
                  document_type: clientData.document_type || "CPF",
                });
                setFoundFinancialClientId(String(data.client_id));

                // Carregar dados do hóspede
                const { data: guestClientDataArray, error: guestError } = await supabase
                  .from("clients")
                  .select("*")
                  .eq("id", data.guest_id)
                  .order("created_at", { ascending: false })
                  .limit(1);

                const guestClientData =
                  guestClientDataArray && guestClientDataArray.length > 0 ? guestClientDataArray[0] : null;

                if (!guestError && guestClientData) {
                  setGuestData(
                    mergeOtaChannelGuestContact(data.channel, otaRow, {
                      full_name: guestClientData.full_name || "",
                      email: guestClientData.email || "",
                      phone: guestClientData.phone || "",
                      document_number: guestClientData.document_number || "",
                      document_type: guestClientData.document_type || "CPF",
                    })
                  );
                  setFoundGuestClientId(String(data.guest_id));
                }

                setFinancialResponsibleIsCompany(
                  (clientData.document_type || "") === "CNPJ" || Boolean(billingRow.crm_company_id),
                );
                setHasFinancialResponsible(true);
                setClientData({
                  full_name: guestClientData?.full_name || "",
                  email: guestClientData?.email || "",
                  phone: guestClientData?.phone || "",
                  document_number: guestClientData?.document_number || "",
                  document_type: guestClientData?.document_type || "CPF",
                });
              } else {
                // Modo simples: Cliente é o hóspede e responsável
                setClientData(
                  mergeOtaChannelGuestContact(data.channel, otaRow, {
                    full_name: clientData.full_name || "",
                    email: clientData.email || "",
                    phone: clientData.phone || "",
                    document_number: clientData.document_number || "",
                    document_type: clientData.document_type || "CPF",
                  })
                );
                setFoundGuestClientId(String(data.client_id));
                setHasFinancialResponsible(false);
              }

              // Mudar para etapa "found" para mostrar os dados
              setSearchStep("found");
            } else if (clientError) {
              console.error("Erro ao carregar cliente:", clientError);
              toast.error("Erro ao carregar dados do cliente");
            }
          }
        }
      };

      void fetchReservation();
    } else if (!viewReservationId && open && !initialData) {
      // Nova reserva: sempre em modo de EDIÇÃO
      setIsEditMode(true);
      setCurrentReservation(null);
      // Reset form for new reservation (apenas se não houver initialData)
      // Obter horários padrão do hotel
      const defaultCheckinTime = hotelSettings?.checkin_time 
        ? hotelSettings.checkin_time.substring(0, 5) 
        : "14:00";
      const defaultCheckoutTime = hotelSettings?.checkout_time 
        ? hotelSettings.checkout_time.substring(0, 5) 
        : "12:00";
      
      setFormData({
        client_id: "",
        category_id: "",
        room_id: "",
        checkin_date: "",
        checkout_date: "",
        checkin_time: defaultCheckinTime,
        checkout_time: defaultCheckoutTime,
        adults: 1,
        children: 0,
        channel: "direct",
        notes: "",
      });
      setAvailableRooms([]);
      setCalculatedTotal(0);
      setIsManualPrice(false); // Resetar flag ao limpar
    }
  }, [viewReservationId, open, initialData, loadRoomsForReservation, initialEditMode, hotelSettings, onOpenChange]);

  // Buscar quartos quando categoria/datas mudarem (ou ao editar com room_id já resolvido)
  useEffect(() => {
    void loadRoomsForReservation(
      formData.category_id,
      formData.checkin_date,
      formData.checkout_date,
      formData.room_id || "",
      viewReservationId || undefined
    );
  }, [
    formData.category_id,
    formData.checkin_date,
    formData.checkout_date,
    formData.room_id,
    reservationId,
    loadRoomsForReservation,
  ]);

  const provisionalLodgingTotal = useMemo(() => {
    if (!formData.category_id || !formData.checkin_date || !formData.checkout_date || !categories?.length) {
      return 0;
    }
    const category = categories.find((c) => c.id === formData.category_id);
    if (!category) return 0;
    return calculateReservationTotal(
      Number(category.base_price) || 0,
      formData.checkin_date,
      formData.checkout_date,
    );
  }, [formData.category_id, formData.checkin_date, formData.checkout_date, categories]);

  const displayLodgingTotal =
    calculatedTotal > 0 ? calculatedTotal : provisionalLodgingTotal;

  // Calcular total quando necessário (com tarifário dinâmico)
  useEffect(() => {
    // Evitar cálculo se estiver editando uma reserva existente sem mudanças
    if (viewReservationId && !isEditMode) {
      return;
    }

    // Se o preço foi definido manualmente, não recalcular automaticamente
    if (isManualPrice) {
      return;
    }

  if (
      formData.category_id &&
      formData.checkin_date &&
      formData.checkout_date &&
      categories &&
      provisionalLodgingTotal > 0
    ) {
      setCalculatedTotal(provisionalLodgingTotal);
    }

    let cancelled = false;
    const timeoutId = setTimeout(async () => {
      if (
        formData.category_id &&
        formData.checkin_date &&
        formData.checkout_date &&
        categories &&
        !cancelled
      ) {
        setCalculatingPrice(true);
        try {
          // Tentar calcular com tarifário dinâmico usando o plano selecionado
          const dynamicPrice = await calculatePrice(
            formData.category_id,
            formData.checkin_date,
            formData.checkout_date,
            promotionCode || undefined,
            formData.pricing_plan_id && formData.pricing_plan_id.trim() !== "" ? formData.pricing_plan_id : undefined,
            undefined,
            formData.adults,
            formData.children
          );

          if (cancelled) return;

          if (dynamicPrice > 0) {
            setCalculatedTotal(dynamicPrice);
            // Remover cupom aplicado quando o preço é recalculado para evitar inconsistências
            if (appliedCoupon) {
              setAppliedCoupon(null);
            }
          } else {
            // Fallback para cálculo simples
            const category = categories.find((c) => c.id === formData.category_id);
            if (category) {
              const total = calculateReservationTotal(
                category.base_price,
                formData.checkin_date,
                formData.checkout_date
              );
              setCalculatedTotal(total);
              // Remover cupom aplicado quando o preço é recalculado para evitar inconsistências
              if (appliedCoupon) {
                setAppliedCoupon(null);
              }
            }
          }
        } catch (error) {
          if (cancelled) return;
          // Fallback para cálculo simples
          const category = categories.find((c) => c.id === formData.category_id);
          if (category) {
            const total = calculateReservationTotal(
              category.base_price,
              formData.checkin_date,
              formData.checkout_date
            );
            setCalculatedTotal(total);
            // Remover cupom aplicado quando o preço é recalculado para evitar inconsistências
            if (appliedCoupon) {
              setAppliedCoupon(null);
            }
          }
        } finally {
          if (!cancelled) {
          setCalculatingPrice(false);
          }
        }
      } else {
        if (!cancelled) {
        setCalculatedTotal(0);
      setIsManualPrice(false); // Resetar flag ao limpar
      }
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [
    formData.category_id,
    formData.checkin_date,
    formData.checkout_date,
    formData.pricing_plan_id,
    formData.adults,
    formData.children,
    categories,
    promotionCode,
    reservationId,
    isEditMode,
    isManualPrice,
    provisionalLodgingTotal,
  ]);

  useEffect(() => {
    if (viewReservationId && !isEditMode) return;
    if (isManualPrice) return;

    let cancelled = false;
    const timeoutId = setTimeout(async () => {
      if (!formData.category_id || !formData.checkin_date || !formData.checkout_date) {
        if (!cancelled) setNightlyQuoteLines([]);
        return;
      }
      try {
        const lines = await calculateNightlyBreakdown(
          formData.category_id,
          formData.checkin_date,
          formData.checkout_date,
          formData.pricing_plan_id && formData.pricing_plan_id.trim() !== ""
            ? formData.pricing_plan_id
            : undefined,
          formData.adults,
          formData.children,
        );
        if (!cancelled) setNightlyQuoteLines(lines);
      } catch {
        if (!cancelled) setNightlyQuoteLines([]);
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [
    formData.category_id,
    formData.checkin_date,
    formData.checkout_date,
    formData.pricing_plan_id,
    formData.adults,
    formData.children,
    reservationId,
    isEditMode,
    isManualPrice,
    provisionalLodgingTotal,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      let clientId = formData.client_id;

      // Sempre criar ou usar cliente existente (busca por documento)
      const establishmentId =
        selectedEstablishment?.id || localStorage.getItem("selectedEstablishmentId");

      const distinctGuestFlow =
        hasFinancialResponsible ||
        financialResponsibleIsCompany ||
        isBilledReservationMode(billingMode);

      const billingValidation = validateBillingBeforeSave({
        billingMode,
        crmCompanyId: crmCompanyId || null,
        hasGuestDistinct: distinctGuestFlow,
        guestName: distinctGuestFlow ? guestData.full_name : clientData.full_name,
      });
      if (billingValidation) {
        toast.error(billingValidation);
        setLoading(false);
        return;
      }

      if (isBilledReservationMode(billingMode)) {
        if (!establishmentId) {
          toast.error("Estabelecimento não selecionado");
          setLoading(false);
          return;
        }
        try {
          const synced = await syncCrmCompanyBillingClient(crmCompanyId, establishmentId);
          clientId = synced.clientId;
          setFoundFinancialClientId(synced.clientId);
          setHasFinancialResponsible(true);
          const company = crmB2bCompanies.find((c) => c.id === crmCompanyId);
          if (company) {
            setFinancialResponsibleData({
              full_name: company.trade_name || company.legal_name,
              email: company.email || "",
              phone: company.phone || "",
              document_number: company.document_number || "",
              document_type: "CNPJ",
            });
          }
        } catch (syncErr) {
          toast.error((syncErr as Error).message || "Não foi possível vincular cliente financeiro da empresa");
          setLoading(false);
          return;
        }
      }

      let financialClientId: string | null = foundFinancialClientId;

      const needsDistinctGuest = distinctGuestFlow;

      if (needsDistinctGuest) {
        if (!guestData.full_name?.trim()) {
          toast.error("Nome do hóspede é obrigatório");
          setLoading(false);
          return;
        }

        if (!isBilledReservationMode(billingMode)) {
        if (financialResponsibleIsCompany) {
          if (!financialResponsibleData.full_name?.trim()) {
            toast.error("Informe a razão social ou nome fantasia da empresa");
            setLoading(false);
            return;
          }
          if (stripDocumentDigits(financialResponsibleData.document_number).length < 14) {
            toast.error("Informe um CNPJ válido da empresa");
            setLoading(false);
            return;
          }
        } else if (
          !financialResponsibleData.full_name ||
          !financialResponsibleData.email ||
          !financialResponsibleData.phone
        ) {
          toast.error("Dados do responsável financeiro são obrigatórios (Nome, Email e Telefone)");
          setLoading(false);
          return;
        }

        setCreatingClient(true);

        financialClientId = foundFinancialClientId;
        if (financialResponsibleIsCompany && crmCompanyId && establishmentId && !financialClientId) {
          try {
            const synced = await syncCrmCompanyBillingClient(crmCompanyId, establishmentId);
            financialClientId = synced.clientId;
            setFoundFinancialClientId(synced.clientId);
          } catch (syncErr) {
            console.warn("Sync CRM billing client:", syncErr);
          }
        }

        // Responsável Financeiro: Usar existente se encontrado, senão criar
        if (!financialClientId) {
          const { data: financialClient, error: financialError } = await supabase
            .from("clients")
            .insert([{
              full_name: financialResponsibleData.full_name,
              email: financialResponsibleData.email,
              phone: financialResponsibleData.phone,
              document_number: financialResponsibleData.document_number || null,
              document_type: financialResponsibleData.document_type || null,
              establishment_id: establishmentId || undefined,
              ...(financialResponsibleIsCompany && crmCompanyId
                ? { crm_company_id: crmCompanyId }
                : {}),
            }])
            .select()
            .single();

          if (financialError) {
            console.error("Erro ao criar responsável financeiro:", financialError);
            toast.error("Erro ao criar responsável financeiro");
            setCreatingClient(false);
            setLoading(false);
            return;
          }
          financialClientId = financialClient.id;
          toast.success(`Responsável financeiro "${financialClient.full_name}" cadastrado!`);
        } else {
          toast.info(`Usando responsável financeiro existente: "${financialResponsibleData.full_name}"`);
        }
        } else if (clientId) {
          financialClientId = String(clientId);
        }

        // Hóspede: Usar existente se encontrado, senão criar
        let guestClientId = foundGuestClientId;
        if (!guestClientId) {
          const { data: guestClient, error: guestError } = await supabase
            .from("clients")
            .insert([{
              full_name: guestData.full_name,
              email: guestData.email || null,
              phone: guestData.phone || null,
              document_number: guestData.document_number || null,
              document_type: guestData.document_type || null,
              establishment_id: establishmentId || undefined,
            }])
            .select()
            .single();

          if (guestError) {
            console.error("Erro ao criar hóspede:", guestError);
            toast.error("Erro ao criar hóspede");
            setCreatingClient(false);
            setLoading(false);
            return;
          }
          guestClientId = guestClient.id;
          toast.success(`Hóspede "${guestClient.full_name}" cadastrado!`);
        } else {
          toast.info(`Usando hóspede existente: "${guestData.full_name}"`);
        }

        if (!financialClientId) {
          toast.error("Não foi possível identificar o responsável financeiro da reserva.");
          setCreatingClient(false);
          setLoading(false);
          return;
        }

        if (guestClientId && financialClientId === guestClientId && distinctGuestFlow) {
          toast.error(
            "O responsável financeiro não pode ser o mesmo cadastro do hóspede. Verifique a empresa no CRM ou o tipo de cliente.",
          );
          setCreatingClient(false);
          setLoading(false);
          return;
        }

        clientId = financialClientId;

        // Armazenar guest_id para enviar na reserva
        formData.guest_id = guestClientId;
        formData.guest_name = guestData.full_name;
        
        setCreatingClient(false);
      } else {
        // Modo simples: Hóspede = Responsável Financeiro
        if (!clientData.full_name) {
          toast.error("Nome do cliente é obrigatório");
          setLoading(false);
          return;
        }

        setCreatingClient(true);
        
        // Usar existente se encontrado (modo simples usa guestData internamente)
        let singleClientId = foundGuestClientId;
        if (!singleClientId) {
        const { data: newClient, error: clientError } = await supabase
          .from("clients")
          .insert([{
            full_name: clientData.full_name,
            email: clientData.email || null,
            phone: clientData.phone || null,
            document_number: clientData.document_number || null,
            document_type: clientData.document_type || null,
            establishment_id: establishmentId || undefined,
          }])
          .select()
          .single();

        if (clientError) {
          toast.error(clientError.message || "Erro ao cadastrar cliente");
          setLoading(false);
          setCreatingClient(false);
          return;
        }

          singleClientId = newClient.id;
          toast.success(`Cliente "${newClient.full_name}" cadastrado com sucesso!`);
        } else {
          toast.info(`Usando cliente existente: "${clientData.full_name}"`);
        }

        clientId = singleClientId;
        formData.guest_name = clientData.full_name;
        setCreatingClient(false);
      }
        
        // Invalidar cache de clientes para atualizar a lista
        queryClient.invalidateQueries({ queryKey: ["clients"] });

      // Determinar se é bloqueio ou pré-reserva
      const isBlocked = reservationAction === "blocked";
      const isPreReservation = reservationAction === "preregistration";
      
      // Para bloqueios e pré-reservas, criar cliente temporário se necessário
      if (!clientId && (isBlocked || isPreReservation)) {
        const establishmentId = localStorage.getItem("selectedEstablishmentId");
        const { data: tempClient, error: clientError } = await supabase
          .from("clients")
          .insert([{
            full_name: isBlocked ? "Bloqueio Temporário" : "Pré-reserva Temporária",
            email: `temp_${Date.now()}@temp.com`,
            document_type: "CPF",
            document_number: `00000000000`,
            establishment_id: establishmentId || undefined,
          }])
          .select()
          .single();

        if (clientError) {
          toast.error("Erro ao criar cliente temporário");
          setLoading(false);
          return;
        }

        clientId = tempClient.id;
      } else if (!clientId && !isBlocked && !isPreReservation) {
        toast.error(createNewClient ? "Erro ao cadastrar cliente" : "Selecione um cliente");
        setLoading(false);
        return;
      }

      if (!formData.category_id) {
        toast.error("Selecione uma categoria");
        return;
      }

      if (!formData.checkin_date || !formData.checkout_date) {
        toast.error("Selecione as datas de check-in e check-out");
        return;
      }

      if (new Date(formData.checkout_date) <= new Date(formData.checkin_date)) {
        toast.error("Data de check-out deve ser posterior ao check-in");
        return;
      }

      // Validar motivo do bloqueio
      if (isBlocked && !blockReason.trim()) {
        toast.error("Informe o motivo do bloqueio");
        return;
      }

      // Validar data e hora de expiração para pré-reserva
      if (isPreReservation) {
        if (!expirationDate) {
          toast.error("Informe a data de expiração da pré-reserva");
          return;
        }
        if (!expirationTime || expirationTime.trim() === "") {
          toast.error("Informe a hora de expiração da pré-reserva");
          return;
        }
        // Validar formato da hora (HH:MM)
        const timeRegex = /^([0-1][0-9]|2[0-3]):[0-5][0-9]$/;
        if (!timeRegex.test(expirationTime)) {
          toast.error("Hora de expiração inválida. Use o formato HH:MM (ex: 14:30)");
          return;
        }
      }

      // Validar capacidade (apenas para reservas normais)
      if (!isBlocked && !isPreReservation) {
        const category = categories?.find((c) => c.id === formData.category_id);
        if (category) {
          const capacityCheck = validateRoomCapacity(
            category,
            formData.adults,
            formData.children
          );
          if (!capacityCheck.valid) {
            toast.error(capacityCheck.reason);
            return;
          }
        }
      }

      // Validar disponibilidade ANTES de criar a reserva
      const roomIdToCheck = formData.room_id || null;
      
      if (roomIdToCheck) {
        // Verificar se o quarto está interditado ANTES de validar disponibilidade
        const { data: roomCheck } = await supabase
          .from("rooms")
          .select("is_blocked, room_number, name")
          .eq("id", roomIdToCheck)
          .single();
        
        if (roomCheck?.is_blocked === true) {
          toast.error(`O quarto ${roomCheck.room_number || roomCheck.name || ""} está interditado e não pode receber reservas`);
          setLoading(false);
          return;
        }
        
        // Validar disponibilidade do quarto específico
        const availabilityCheck = await validateRoomAvailability(
          roomIdToCheck,
          formData.checkin_date,
          formData.checkout_date,
          reservationId || undefined
        );

        if (!availabilityCheck.available) {
          toast.error(availabilityCheck.reason || "Quarto não está disponível neste período");
          setLoading(false);
          return;
        }
      } else {
        // Validar disponibilidade por categoria (sem quarto específico)
        const categoryAvailability = await validateCategoryAvailability(
          formData.category_id,
          formData.checkin_date,
          formData.checkout_date,
          reservationId || undefined
        );

        if (!categoryAvailability.available) {
          toast.error(categoryAvailability.reason || "Nenhum quarto disponível neste período");
          setLoading(false);
          return;
        }
      }


      // Determinar status baseado na ação e pagamento
      // IMPORTANTE: Nunca usar "checkedin" ao criar uma nova reserva
      // "checkedin" só deve ser usado quando o check-in é realizado
      // NOVA LÓGICA:
      // - "unpaid": reserva sem pagamento (padrão para novas reservas)
      // - "confirmed": reserva com pagamento completo (só quando há pagamento)
      // - "pending": reserva paga mas com taxas adicionais sem pagamento
      // - "blocked": bloqueio de quarto
      // - "preregistration": pré-reserva
      let status: "unpaid" | "pending" | "confirmed" | "blocked" | "preregistration" = "unpaid";
      if (isBlocked) {
        status = "blocked";
      } else if (isPreReservation) {
        status = "preregistration";
      } else {
        // Por padrão, criar como "unpaid" (sem pagamento)
        // O status será atualizado automaticamente quando o pagamento for lançado
        status = "unpaid";
      }

      // Limpar pricing_plan_id se estiver vazio
      const pricingPlanId = formData.pricing_plan_id && formData.pricing_plan_id.trim() !== "" 
        ? formData.pricing_plan_id 
        : null;

      const reservationData: any = {
        client_id: clientId as string,
        category_id: formData.category_id,
        room_id: formData.room_id || null,
        checkin_date: formData.checkin_date,
        checkout_date: formData.checkout_date,
        checkin_time: formData.checkin_time || null,
        checkout_time: formData.checkout_time || null,
        adults: isBlocked ? 0 : formData.adults,
        children: isBlocked ? 0 : formData.children,
        channel: formData.channel || "direct",
        pricing_plan_id: pricingPlanId,
        notes: (isBlocked ? `Bloqueio: ${blockReason}` : formData.notes) || null,
        total_amount: isBlocked ? 0 : (appliedCoupon && appliedCoupon.valid ? appliedCoupon.final_amount : calculatedTotal),
        coupon_id: appliedCoupon && appliedCoupon.valid ? appliedCoupon.coupon_id : null,
        status: status,
        // IMPORTANTE: Campos financeiros só devem ser incluídos para novas reservas
        // Para atualizações, esses campos serão preservados do currentReservation se não forem alterados
        ...(reservationId ? {} : {
          // IMPORTANTE: Toda nova reserva deve ser criada sem pagamento
          // O pagamento deve ser lançado separadamente através do modal de pagamento
          payment_status: "pending",
          paid_amount: 0,
        }),
      };

      // Adicionar guest_id e guest_name se houver responsável financeiro diferente
      if (distinctGuestFlow) {
        // Modo duplo: Responsável financeiro diferente do hóspede
        // Usar foundGuestClientId se disponível (do estado atual), senão usar formData.guest_id
        const guestIdToUse = foundGuestClientId || formData.guest_id;
        const guestNameToUse = guestData.full_name || formData.guest_name || clientData.full_name;
        
        if (guestIdToUse) {
          reservationData.guest_id = guestIdToUse;
          reservationData.guest_name = guestNameToUse || null;
        } else {
          // Fallback: se não houver guest_id, usar o clientId (não deveria acontecer)
          reservationData.guest_id = clientId as string;
          reservationData.guest_name = guestNameToUse || null;
        }
      } else {
        // Modo simples: guest_id = client_id (mesmo cliente)
        reservationData.guest_id = clientId as string;
        reservationData.guest_name = (formData.guest_name || clientData.full_name) || null;
      }
      
      // Garantir que guest_name não seja string vazia
      if (reservationData.guest_name === "") {
        reservationData.guest_name = null;
      }

      const billingCompany = crmB2bCompanies.find((c) => c.id === crmCompanyId);
      const billingTermDays = billingCompany
        ? resolvePaymentTermDays(parseCommercialTerms(billingCompany.commercial_terms))
        : 30;
      reservationData.billing_mode = billingMode;
      reservationData.crm_company_id =
        isBilledReservationMode(billingMode) || (financialResponsibleIsCompany && crmCompanyId)
          ? crmCompanyId || null
          : null;
      reservationData.billing_details = isBilledReservationMode(billingMode)
        ? buildBillingDetailsPayload({
            allocation: billingAllocation,
            paymentTermDays: billingTermDays,
            dueDate: billingDueDate,
            purchaseOrder: billingPurchaseOrder,
            costCenter: billingCostCenter,
            billingNotes: billingNotesExtra,
          })
        : {};

      // Adicionar data de expiração para pré-reserva
      if (isPreReservation && expirationDate && expirationTime) {
        // Validar formato da hora antes de processar
        const timeRegex = /^([0-1][0-9]|2[0-3]):[0-5][0-9]$/;
        if (!timeRegex.test(expirationTime)) {
          toast.error("Hora de expiração inválida. Use o formato HH:MM (ex: 14:30)");
          setLoading(false);
          return;
        }
        
        const hotelTimezone = hotelSettings?.timezone?.trim() || DEFAULT_HOTEL_TZ;
        let expirationISOString: string;
        try {
          expirationISOString = zonedLocalDateTimeToUtcIso(
            expirationDate,
            expirationTime,
            hotelTimezone,
          );
        } catch {
          toast.error("Data ou hora de expiração inválida");
          setLoading(false);
          return;
        }

        reservationData.expiration_date = expirationISOString;
      }

      // Verificar se a data de check-in é no passado (apenas para novas reservas)
      if (!reservationId && formData.checkin_date) {
        // Criar data no timezone local para evitar problemas de conversão UTC
        // Parse da string "yyyy-MM-dd" como data local (não UTC)
        const [year, month, day] = formData.checkin_date.split('-').map(Number);
        const checkinDate = startOfDay(new Date(year, month - 1, day));
        const today = startOfDay(new Date());
        
        if (isBefore(checkinDate, today)) {
          // Data no passado: mostrar alerta antes de criar
          setPendingReservationData({
            ...reservationData,
            hasFinancialResponsible,
            financialClientId: foundFinancialClientId,
            guestId: foundGuestClientId || formData.guest_id,
            guestData,
            financialResponsibleData,
            isBlocked,
            isPreReservation,
            expirationDate: isPreReservation && expirationDate && expirationTime ? (() => {
              const timeRegex = /^([0-1][0-9]|2[0-3]):[0-5][0-9]$/;
              if (!timeRegex.test(expirationTime)) return null;
              try {
                return zonedLocalDateTimeToUtcIso(
                  expirationDate,
                  expirationTime,
                  hotelSettings?.timezone?.trim() || DEFAULT_HOTEL_TZ,
                );
              } catch {
                return null;
              }
            })() : null,
            blockReason: isBlocked ? blockReason : null,
          });
          setShowPastDateAlert(true);
          setLoading(false);
          return;
        }
      }

      if (viewReservationId) {
        // Ao atualizar, garantir que guest_id e guest_name sejam preservados
        // Se não foram definidos no reservationData, tentar manter os valores existentes
        // IMPORTANTE: Remover payment_status e paid_amount do reservationData para não sobrescrever valores originais
        const { payment_status: _, paid_amount: __, ...reservationDataWithoutPayment } = reservationData;
        const updateData = { ...reservationDataWithoutPayment };
        
        // IMPORTANTE: Preservar campos que não devem ser alterados quando apenas o responsável é editado
        // SEMPRE buscar valores originais da reserva diretamente do banco para garantir preservação correta
        const { data: originalReservation } = await supabase
          .from("reservations")
          .select(`
            room_id, 
            category_id, 
            paid_amount, 
            total_amount, 
            payment_status, 
            status, 
            guest_id, 
            guest_name, 
            checkin_date, 
            checkout_date,
            client_id,
            financial_responsible:clients!client_id(full_name, email, phone, document_number, document_type),
            guest:clients!guest_id(full_name, email, phone, document_number, document_type)
          `)
          .eq("id", reservationId)
          .single();
        
        if (!originalReservation) {
          toast.error("Erro ao buscar dados originais da reserva");
          setLoading(false);
          return;
        }
        
        const originalRoomId = originalReservation.room_id;
        const originalCategoryId = originalReservation.category_id;
        const originalPaidAmount = originalReservation.paid_amount || 0;
        const originalTotalAmount = originalReservation.total_amount || 0;
        const originalPaymentStatus = originalReservation.payment_status || "pending";
        const originalStatus = originalReservation.status || "pending";
        const originalGuestId = originalReservation.guest_id;
        const originalGuestName = originalReservation.guest_name;
        const originalClientId = originalReservation.client_id;
        
        // IMPORTANTE: Atualizar perfil do responsável financeiro se os dados foram alterados
        let finalClientId = originalClientId;
        
        if (hasFinancialResponsible) {
          // Modo duplo: Verificar se os dados do responsável financeiro foram alterados
          const financialDataChanged = financialResponsibleData.full_name && (
            financialResponsibleData.full_name !== (originalReservation.financial_responsible?.full_name || "") ||
            financialResponsibleData.email !== (originalReservation.financial_responsible?.email || "") ||
            financialResponsibleData.phone !== (originalReservation.financial_responsible?.phone || "") ||
            financialResponsibleData.document_number !== (originalReservation.financial_responsible?.document_number || "")
          );
          
          if (financialDataChanged) {
            // Dados do responsável financeiro foram alterados, atualizar perfil
            if (foundFinancialClientId || originalClientId) {
              // Responsável financeiro já existe, atualizar perfil
              const financialIdToUpdate = foundFinancialClientId || originalClientId;
              const { error: updateFinancialError } = await supabase
                .from("clients")
                .update({
                  full_name: financialResponsibleData.full_name,
                  email: financialResponsibleData.email,
                  phone: financialResponsibleData.phone,
                  document_number: financialResponsibleData.document_number || null,
                  document_type: financialResponsibleData.document_type || null,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", financialIdToUpdate);
              
              if (updateFinancialError) {
                console.error("Erro ao atualizar perfil do responsável financeiro:", updateFinancialError);
                toast.error("Erro ao atualizar perfil do responsável financeiro");
                setLoading(false);
                return;
              }
              
              finalClientId = financialIdToUpdate;
              toast.success(`Perfil do responsável financeiro "${financialResponsibleData.full_name}" atualizado!`);
            } else {
              // Responsável financeiro não existe, criar novo
              const { data: newFinancialClient, error: createFinancialError } = await supabase
                .from("clients")
                .insert([{
                  full_name: financialResponsibleData.full_name,
                  email: financialResponsibleData.email,
                  phone: financialResponsibleData.phone,
                  document_number: financialResponsibleData.document_number || null,
                  document_type: financialResponsibleData.document_type || null,
                  establishment_id: establishmentId || undefined,
                }])
                .select()
                .single();
              
              if (createFinancialError) {
                console.error("Erro ao criar responsável financeiro:", createFinancialError);
                toast.error("Erro ao criar responsável financeiro");
                setLoading(false);
                return;
              }
              
              finalClientId = newFinancialClient.id;
              toast.success(`Responsável financeiro "${financialResponsibleData.full_name}" cadastrado!`);
            }
          } else if (foundFinancialClientId) {
            // Usar o client_id encontrado se não houve alterações
            finalClientId = foundFinancialClientId;
          }
        } else {
          // Modo simples: Verificar se os dados do cliente foram alterados
          const clientDataChanged = clientData.full_name && (
            clientData.full_name !== (originalReservation.financial_responsible?.full_name || "") ||
            clientData.email !== (originalReservation.financial_responsible?.email || "") ||
            clientData.phone !== (originalReservation.financial_responsible?.phone || "") ||
            clientData.document_number !== (originalReservation.financial_responsible?.document_number || "")
          );
          
          if (clientDataChanged && originalClientId) {
            // Dados do cliente foram alterados, atualizar perfil
            const { error: updateClientError } = await supabase
              .from("clients")
              .update({
                full_name: clientData.full_name,
                email: clientData.email || null,
                phone: clientData.phone || null,
                document_number: clientData.document_number || null,
                document_type: clientData.document_type || null,
                updated_at: new Date().toISOString(),
              })
              .eq("id", originalClientId);
            
            if (updateClientError) {
              console.error("Erro ao atualizar perfil do cliente:", updateClientError);
              toast.error("Erro ao atualizar perfil do cliente");
              setLoading(false);
              return;
            }
            
            finalClientId = originalClientId;
            toast.success(`Perfil do cliente "${clientData.full_name}" atualizado!`);
          }
        }
        
        // Atualizar client_id na reserva se foi alterado
        updateData.client_id = finalClientId;
        
        // Preservar room_id se não foi alterado explicitamente
        if (!formData.room_id || formData.room_id === "") {
          // Se room_id não foi alterado, manter o valor original da reserva
          updateData.room_id = originalRoomId;
          console.log("✅ Preservando room_id original:", originalRoomId?.substring(0, 8) || "null");
        }
        
        // Preservar category_id se não foi alterado explicitamente
        if (!formData.category_id || formData.category_id === "") {
          updateData.category_id = originalCategoryId;
          console.log("✅ Preservando category_id original:", originalCategoryId?.substring(0, 8) || "null");
        }
        
        // IMPORTANTE: Preservar valores financeiros e de pagamento que NÃO devem ser alterados ao editar dados do hóspede/responsável
        // Preservar paid_amount SEMPRE (não deve ser alterado ao editar dados do hóspede ou responsável)
        updateData.paid_amount = originalPaidAmount;
        console.log("✅ Preservando paid_amount original:", originalPaidAmount);
        
        // Preservar payment_status SEMPRE (não deve ser alterado ao editar dados do hóspede ou responsável)
        // Este campo só deve ser alterado através do modal de pagamento
        updateData.payment_status = originalPaymentStatus;
        console.log("✅ Preservando payment_status original:", originalPaymentStatus);
        
        // Preservar total_amount se não foi alterado explicitamente
        // Verificar se o calculatedTotal é diferente do valor original
        const newTotalAmount = isBlocked ? 0 : calculatedTotal;
        
        // Só atualizar total_amount se realmente mudou (e não é bloqueio)
        if (isBlocked) {
          // Para bloqueios, total_amount deve ser 0
          updateData.total_amount = 0;
        } else if (Math.abs(newTotalAmount - originalTotalAmount) > 0.01) {
          // Total mudou significativamente, atualizar
          updateData.total_amount = newTotalAmount;
          console.log("✅ Atualizando total_amount:", originalTotalAmount, "->", newTotalAmount);
        } else {
          // Total não mudou, preservar o original
          updateData.total_amount = originalTotalAmount;
          console.log("✅ Preservando total_amount original:", originalTotalAmount);
        }
        
        // Preservar status se não foi alterado explicitamente
        // Só atualizar status se realmente mudou (ex: de pending para confirmed)
        if (updateData.status && updateData.status !== originalStatus) {
          // Status foi alterado explicitamente, manter a alteração
          console.log("✅ Atualizando status:", originalStatus, "->", updateData.status);
        } else {
          // Status não foi alterado, preservar o original
          updateData.status = originalStatus;
          console.log("✅ Preservando status original:", originalStatus);
        }
        
        // IMPORTANTE: Atualizar perfil do hóspede se os dados foram alterados
        let finalGuestId = originalGuestId;
        let finalGuestName = originalGuestName;
        
        if (hasFinancialResponsible) {
          // Modo duplo: Responsável financeiro diferente do hóspede
          // Verificar se os dados do hóspede foram alterados
          const guestDataChanged = guestData.full_name && (
            guestData.full_name !== originalGuestName ||
            guestData.email !== (currentReservation?.guest?.email || "") ||
            guestData.phone !== (currentReservation?.guest?.phone || "") ||
            guestData.document_number !== (currentReservation?.guest?.document_number || "")
          );
          
          if (guestDataChanged) {
            // Dados do hóspede foram alterados, atualizar ou criar cliente
            if (foundGuestClientId || originalGuestId) {
              // Hóspede já existe, atualizar perfil
              const guestIdToUpdate = foundGuestClientId || originalGuestId;
              const { error: updateGuestError } = await supabase
                .from("clients")
                .update({
                  full_name: guestData.full_name,
                  email: guestData.email || null,
                  phone: guestData.phone || null,
                  document_number: guestData.document_number || null,
                  document_type: guestData.document_type || null,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", guestIdToUpdate);
              
              if (updateGuestError) {
                console.error("Erro ao atualizar perfil do hóspede:", updateGuestError);
                toast.error("Erro ao atualizar perfil do hóspede");
                setLoading(false);
                return;
              }
              
              finalGuestId = guestIdToUpdate;
              finalGuestName = guestData.full_name;
              toast.success(`Perfil do hóspede "${guestData.full_name}" atualizado!`);
            } else {
              // Hóspede não existe, criar novo
              const { data: newGuestClient, error: createGuestError } = await supabase
                .from("clients")
                .insert([{
                  full_name: guestData.full_name,
                  email: guestData.email || null,
                  phone: guestData.phone || null,
                  document_number: guestData.document_number || null,
                  document_type: guestData.document_type || null,
                  establishment_id: establishmentId || undefined,
                }])
                .select()
                .single();
              
              if (createGuestError) {
                console.error("Erro ao criar hóspede:", createGuestError);
                toast.error("Erro ao criar hóspede");
                setLoading(false);
                return;
              }
              
              finalGuestId = newGuestClient.id;
              finalGuestName = guestData.full_name;
              toast.success(`Hóspede "${guestData.full_name}" cadastrado!`);
            }
          } else {
            // Não houve alterações nos dados do hóspede
            // Preservar guest_id original, mas atualizar guest_name se foi alterado no formulário
            if (originalGuestId) {
              finalGuestId = originalGuestId;
            } else if (foundGuestClientId) {
              // Se não há guest_id original mas encontrou um novo, usar o encontrado
              finalGuestId = foundGuestClientId;
            }
            
            // Atualizar guest_name se foi alterado no formulário
            if (guestData.full_name && guestData.full_name !== originalGuestName) {
              finalGuestName = guestData.full_name;
            } else {
              finalGuestName = originalGuestName;
            }
          }
        } else {
          // Modo simples: Hóspede = Responsável Financeiro
          // Verificar se os dados do cliente foram alterados
          const clientDataChanged = clientData.full_name && (
            clientData.full_name !== (currentReservation?.financial_responsible?.full_name || "") ||
            clientData.email !== (currentReservation?.financial_responsible?.email || "") ||
            clientData.phone !== (currentReservation?.financial_responsible?.phone || "") ||
            clientData.document_number !== (currentReservation?.financial_responsible?.document_number || "")
          );
          
          if (clientDataChanged && originalGuestId) {
            // Dados do cliente foram alterados e há um guest_id, atualizar perfil
            const { error: updateClientError } = await supabase
              .from("clients")
              .update({
                full_name: clientData.full_name,
                email: clientData.email || null,
                phone: clientData.phone || null,
                document_number: clientData.document_number || null,
                document_type: clientData.document_type || null,
                updated_at: new Date().toISOString(),
              })
              .eq("id", originalGuestId);
            
            if (updateClientError) {
              console.error("Erro ao atualizar perfil do cliente:", updateClientError);
              toast.error("Erro ao atualizar perfil do cliente");
              setLoading(false);
              return;
            }
            
            finalGuestId = originalGuestId;
            finalGuestName = clientData.full_name;
            toast.success(`Perfil do cliente "${clientData.full_name}" atualizado!`);
          }
        }
        
        // Atualizar guest_id e guest_name na reserva
        updateData.guest_id = finalGuestId;
        updateData.guest_name = finalGuestName;
        
        console.log("📋 Dados preservados na atualização:", {
          room_id: updateData.room_id?.substring(0, 8) || "null",
          category_id: updateData.category_id?.substring(0, 8) || "null",
          paid_amount: updateData.paid_amount,
          total_amount: updateData.total_amount,
          payment_status: updateData.payment_status,
          status: updateData.status,
          guest_id: updateData.guest_id?.substring(0, 8) || "null",
        });
        
        // Verificar se as datas foram alteradas (extensão ou alteração de período)
        // Usar as datas originais já buscadas acima
        const originalCheckin = originalReservation.checkin_date;
        const originalCheckout = originalReservation.checkout_date;
        console.log("✅ Datas originais obtidas do banco:", { originalCheckin, originalCheckout });
        
        const newCheckin = updateData.checkin_date;
        const newCheckout = updateData.checkout_date;
        
        // Normalizar datas para comparação (remover hora se houver)
        const normalizeDate = (dateStr: string | null | undefined): string | null => {
          if (!dateStr) return null;
          return dateStr.split('T')[0]; // Pegar apenas a parte da data (YYYY-MM-DD)
        };
        
        const normalizedOriginalCheckin = normalizeDate(originalCheckin);
        const normalizedOriginalCheckout = normalizeDate(originalCheckout);
        const normalizedNewCheckin = normalizeDate(newCheckin);
        const normalizedNewCheckout = normalizeDate(newCheckout);
        
        // Verificar se as datas foram alteradas (comparar strings de data normalizadas)
        const datesChanged = normalizedNewCheckin && normalizedNewCheckout && 
          normalizedOriginalCheckin && normalizedOriginalCheckout &&
          ((normalizedOriginalCheckin !== normalizedNewCheckin) || 
           (normalizedOriginalCheckout !== normalizedNewCheckout));
        
        console.log("🔍 Comparação de datas:", {
          originalCheckin: normalizedOriginalCheckin,
          originalCheckout: normalizedOriginalCheckout,
          newCheckin: normalizedNewCheckin,
          newCheckout: normalizedNewCheckout,
          datesChanged
        });
        
        // Se as datas foram alteradas, SEMPRE validar disponibilidade antes de atualizar
        if (datesChanged) {
          // Verificar se é uma extensão de reserva (checkout posterior)
          const isExtension = normalizedOriginalCheckout && normalizedNewCheckout &&
            isAfter(parseISO(normalizedNewCheckout), parseISO(normalizedOriginalCheckout));
          
          // Verificar se checkout foi reduzido (não é extensão)
          const isReduction = normalizedOriginalCheckout && normalizedNewCheckout &&
            isBefore(parseISO(normalizedNewCheckout), parseISO(normalizedOriginalCheckout));
          
          console.log("🔍 Validando alteração de datas:", {
            originalCheckin: normalizedOriginalCheckin,
            originalCheckout: normalizedOriginalCheckout,
            newCheckin: normalizedNewCheckin,
            newCheckout: normalizedNewCheckout,
            isExtension,
            isReduction,
            reservationId
          });
          
          // VALIDAÇÃO 1: Se for extensão, verificar se a nova data de check-out é posterior à atual
          if (isExtension) {
            console.log("📅 Extensão de reserva detectada");
            
            // Calcular noites adicionais
            const additionalNights = differenceInDays(
              parseISO(normalizedNewCheckout!),
              parseISO(normalizedOriginalCheckout!)
            );
            
            // VALIDAÇÃO 2: Verificar política de estadia máxima (se configurada)
            // Por enquanto, vamos apenas logar - pode ser expandido no futuro
            const totalNights = calculateNights(normalizedOriginalCheckin!, normalizedNewCheckout!);
            console.log(`📊 Total de noites após extensão: ${totalNights} (${additionalNights} noites adicionais)`);
            
            // VALIDAÇÃO 3: Verificar disponibilidade especificamente para o período de extensão
            const roomIdToCheck = updateData.room_id || null;
            
            if (!roomIdToCheck) {
              toast.error("Não é possível estender uma reserva sem quarto específico. Selecione um quarto primeiro.");
              setLoading(false);
              return;
            }
            
            // Verificar se o quarto está interditado ANTES de validar disponibilidade
            const { data: roomCheck, error: roomError } = await supabase
              .from("rooms")
              .select("is_blocked, room_number, name, status")
              .eq("id", roomIdToCheck)
              .single();
            
            if (roomError) {
              console.error("Erro ao verificar quarto:", roomError);
              toast.error("Erro ao verificar disponibilidade do quarto");
              setLoading(false);
              return;
            }
            
            if (roomCheck?.is_blocked === true) {
              toast.error(`❌ O quarto ${roomCheck.room_number || roomCheck.name || ""} está interditado e não pode receber extensões de reserva`);
              setLoading(false);
              return;
            }
            
            if (roomCheck?.status && !["available", "cleaning"].includes(roomCheck.status)) {
              toast.error(`❌ O quarto ${roomCheck.room_number || roomCheck.name || ""} está ${roomCheck.status === "maintenance" ? "em manutenção" : "indisponível"} e não pode receber extensões`);
              setLoading(false);
              return;
            }
            
            // VALIDAÇÃO 4: Verificar disponibilidade especificamente para o período de extensão
            // Verificar conflitos no período entre checkout original e novo checkout
            try {
              console.log("🔍 Verificando disponibilidade para período de extensão:", {
                extensionStart: normalizedOriginalCheckout,
                extensionEnd: normalizedNewCheckout,
                roomId: roomIdToCheck
              });
              
              // Verificar disponibilidade para o período completo (checkin original até novo checkout)
              const availabilityCheck = await validateRoomAvailability(
                roomIdToCheck,
                normalizedOriginalCheckin || newCheckin, // Usar checkin original
                normalizedNewCheckout || newCheckout, // Usar novo checkout
                reservationId // Excluir a reserva atual da verificação
              );

              if (!availabilityCheck.available) {
                console.warn("❌ Disponibilidade não confirmada para extensão:", availabilityCheck.reason);
                
                // Mensagem mais específica para extensões
                if (availabilityCheck.conflictingReservation) {
                  const conflict = availabilityCheck.conflictingReservation;
                  const conflictGuest = conflict.guest_name || conflict.reservation_code || "outro hóspede";
                  toast.error(
                    `❌ Não é possível estender a reserva. O quarto já está reservado para ${conflictGuest} no período de ${format(parseISO(conflict.checkin_date), "dd/MM/yyyy", { locale: ptBR })} a ${format(parseISO(conflict.checkout_date), "dd/MM/yyyy", { locale: ptBR })}.`,
                    { duration: 6000 }
                  );
                } else {
                  toast.error(availabilityCheck.reason || "❌ Quarto não está disponível para o período de extensão solicitado");
                }
                setLoading(false);
                return;
              }
              
              console.log("✅ Disponibilidade confirmada para extensão de reserva");
              toast.success(`✅ Extensão de ${additionalNights} noite(s) disponível! A reserva pode ser estendida até ${format(parseISO(normalizedNewCheckout!), "dd/MM/yyyy", { locale: ptBR })}.`, { duration: 4000 });
            } catch (error: any) {
              console.error("Erro ao validar disponibilidade para extensão:", error);
              toast.error("❌ Erro ao verificar disponibilidade para extensão. Tente novamente.");
              setLoading(false);
              return;
            }
          } else if (isReduction) {
            // Se checkout foi reduzido, apenas avisar (não precisa validar disponibilidade)
            console.log("📅 Redução de período detectada (checkout anterior)");
            // Permitir redução sem validação de disponibilidade
          } else {
            // Mudança de período (checkin ou checkout alterados, mas não é extensão)
            console.log("📅 Alteração de período detectada (não é extensão)");
            
            const roomIdToCheck = updateData.room_id || null;
            
            if (roomIdToCheck) {
              // Verificar se o quarto está interditado ANTES de validar disponibilidade
              const { data: roomCheck, error: roomError } = await supabase
                .from("rooms")
                .select("is_blocked, room_number, name")
                .eq("id", roomIdToCheck)
                .single();
              
              if (roomError) {
                console.error("Erro ao verificar quarto:", roomError);
                toast.error("Erro ao verificar disponibilidade do quarto");
                setLoading(false);
                return;
              }
              
              if (roomCheck?.is_blocked === true) {
                toast.error(`O quarto ${roomCheck.room_number || roomCheck.name || ""} está interditado e não pode receber reservas`);
                setLoading(false);
                return;
              }
              
              // Validar disponibilidade do quarto específico (excluindo a reserva atual)
              try {
                const availabilityCheck = await validateRoomAvailability(
                  roomIdToCheck,
                  normalizedNewCheckin || newCheckin,
                  normalizedNewCheckout || newCheckout,
                  reservationId // Excluir a reserva atual da verificação
                );

                if (!availabilityCheck.available) {
                  console.warn("❌ Disponibilidade não confirmada:", availabilityCheck.reason);
                  toast.error(availabilityCheck.reason || "Quarto não está disponível neste período");
                  setLoading(false);
                  return;
                }
                
                console.log("✅ Disponibilidade confirmada para o quarto");
              } catch (error: any) {
                console.error("Erro ao validar disponibilidade do quarto:", error);
                toast.error("Erro ao verificar disponibilidade. Tente novamente.");
                setLoading(false);
                return;
              }
            } else {
              // Validar disponibilidade por categoria (sem quarto específico)
              try {
                const categoryAvailability = await validateCategoryAvailability(
                  updateData.category_id,
                  normalizedNewCheckin || newCheckin,
                  normalizedNewCheckout || newCheckout,
                  reservationId // Excluir a reserva atual da verificação
                );

                if (!categoryAvailability.available) {
                  console.warn("❌ Disponibilidade não confirmada na categoria:", categoryAvailability.reason);
                  toast.error(categoryAvailability.reason || "Nenhum quarto disponível neste período");
                  setLoading(false);
                  return;
                }
                
                console.log("✅ Disponibilidade confirmada na categoria");
              } catch (error: any) {
                console.error("Erro ao validar disponibilidade da categoria:", error);
                toast.error("Erro ao verificar disponibilidade. Tente novamente.");
                setLoading(false);
                return;
              }
            }
          }
        } else {
          // Se as datas não mudaram, ainda assim validar se há quarto específico e se está interditado
          const roomIdToCheck = updateData.room_id || null;
          if (roomIdToCheck) {
            const { data: roomCheck } = await supabase
              .from("rooms")
              .select("is_blocked, room_number, name")
              .eq("id", roomIdToCheck)
              .single();
            
            if (roomCheck?.is_blocked === true) {
              toast.error(`O quarto ${roomCheck.room_number || roomCheck.name || ""} está interditado e não pode receber reservas`);
              setLoading(false);
              return;
            }
          }
        }
        
        await updateReservation({
          id: viewReservationId,
          ...updateData,
        });
        
        // Invalidar cache de reservas para atualizar a lista e o mapa
        queryClient.invalidateQueries({ queryKey: ["reservations"] });
        queryClient.refetchQueries({ queryKey: ["reservations"] });
        
        // Invalidar cache de clientes se os dados foram atualizados
        queryClient.invalidateQueries({ queryKey: ["clients"] });
        
        // Sair do modo de edição após salvar
        setIsEditMode(false);
        
        // Mostrar mensagem de sucesso
        toast.success("Reserva atualizada com sucesso!");
      } else {
        // Limpar campos opcionais que podem estar como string vazia
        const cleanReservationData = {
          ...reservationData,
          notes: reservationData.notes && reservationData.notes.trim() !== "" ? reservationData.notes : null,
          guest_name: reservationData.guest_name && reservationData.guest_name.trim() !== "" ? reservationData.guest_name : null,
          checkin_time: reservationData.checkin_time && reservationData.checkin_time.trim() !== "" ? reservationData.checkin_time : null,
          checkout_time: reservationData.checkout_time && reservationData.checkout_time.trim() !== "" ? reservationData.checkout_time : null,
        };
        
        // Validar campos obrigatórios antes de enviar
        if (!cleanReservationData.client_id) {
          toast.error("Cliente é obrigatório");
          setLoading(false);
          return;
        }
        if (!cleanReservationData.category_id) {
          toast.error("Categoria é obrigatória");
          setLoading(false);
          return;
        }
        if (!cleanReservationData.checkin_date) {
          toast.error("Data de check-in é obrigatória");
          setLoading(false);
          return;
        }
        if (!cleanReservationData.checkout_date) {
          toast.error("Data de check-out é obrigatória");
          setLoading(false);
          return;
        }
        if (!cleanReservationData.room_id) {
          toast.error("Selecione um quarto");
          setLoading(false);
          return;
        }
        
        console.log("📤 Dados da reserva a serem enviados:", cleanReservationData);
        
        const created = await createReservation({
          ...cleanReservationData,
          skipPreCreateAvailabilityCheck: Boolean(cleanReservationData.room_id),
        });
        if (created?.id) {
          await persistReservationBillingMeta(created.id);
          void persistCleaningFeeIfNeeded(created.id);
          void persistParkingIfNeeded(created);
          if (createNewClient) {
            queryClient.invalidateQueries({ queryKey: ["clients"] });
          }
          onSuccess();
          setPostCreateReservationId(created.id);
          setIsEditMode(false);
          toast.success("Reserva criada. Envie ou copie o link de pagamento abaixo, se necessário.");
          return;
        }
      }

      // Limpar formulário
      // Obter horários padrão do hotel
      const defaultCheckinTime = hotelSettings?.checkin_time 
        ? hotelSettings.checkin_time.substring(0, 5) 
        : "14:00";
      const defaultCheckoutTime = hotelSettings?.checkout_time 
        ? hotelSettings.checkout_time.substring(0, 5) 
        : "12:00";
      
      setFormData({
        client_id: "",
        category_id: "",
        room_id: "",
        checkin_date: "",
        checkout_date: "",
        checkin_time: defaultCheckinTime,
        checkout_time: defaultCheckoutTime,
        adults: 1,
        children: 0,
        channel: "direct",
        pricing_plan_id: "",
        notes: "",
      });
      setClientData({
        full_name: "",
        email: "",
        phone: "",
        document_number: "",
        document_type: "CPF",
      });
      setCreateNewClient(false);
      setPromotionCode("");
      setAppliedCoupon(null);
      setReservationAction(null);
      setExpirationDate("");
      setExpirationTime("23:59");
      setBlockReason("");

      // Invalidar cache de clientes se criou novo cliente
      if (createNewClient) {
        queryClient.invalidateQueries({ queryKey: ["clients"] });
      }

      onSuccess();
      onOpenChange(false);
    } catch (error: any) {
      toast.error(error.message || "Erro ao salvar reserva");
    } finally {
      setLoading(false);
      setCreatingClient(false);
    }
  };

  // Função para validar e aplicar cupom
  const handleApplyCoupon = async () => {
    if (!promotionCode.trim()) {
      return;
    }

    const establishmentId = localStorage.getItem("selectedEstablishmentId");
    if (!establishmentId) {
      toast.error("Estabelecimento não selecionado");
      return;
    }

    if (!formData.checkin_date || !formData.checkout_date) {
      toast.error("Selecione as datas de check-in e check-out primeiro");
      return;
    }

    const checkin = new Date(formData.checkin_date + 'T12:00:00');
    const checkout = new Date(formData.checkout_date + 'T12:00:00');
    const nights = Math.ceil((checkout.getTime() - checkin.getTime()) / (1000 * 60 * 60 * 24));

    // Usar apenas o total calculado da reserva (sem taxas)
    // O desconto deve ser aplicado apenas no valor da reserva, não nas taxas
    const baseTotal = calculatedTotal || 0;

    if (baseTotal <= 0) {
      toast.error("Calcule o preço primeiro antes de aplicar o cupom");
      return;
    }

    setValidatingCoupon(true);
    try {
      const { data, error } = await supabase.rpc('validate_and_apply_discount', {
        p_code: promotionCode.trim().toUpperCase(),
        p_establishment_id: establishmentId,
        p_total_amount: baseTotal,
        p_nights: nights,
      });

      if (error) throw error;

      if (data.valid) {
        setAppliedCoupon(data);
        toast.success(`Cupom "${data.coupon_name}" aplicado com sucesso!`);
      } else {
        setAppliedCoupon(null);
        toast.error(data.error || "Cupom inválido");
      }
    } catch (error: any) {
      console.error("Erro ao validar cupom:", error);
      setAppliedCoupon(null);
      toast.error(error.message || "Erro ao validar cupom");
    } finally {
      setValidatingCoupon(false);
    }
  };

  const selectedCategory = categories?.find((c) => c.id === formData.category_id);

  // Função para abrir modal de cancelamento
  const handleCancelReservation = () => {
    if (!viewReservationId) return;
    setCancelDialogOpen(true);
  };

  // Função para confirmar cancelamento
  const handleConfirmCancel = async (reason: string, refundPayments: boolean) => {
    if (!viewReservationId) return;

    try {
      setLoading(true);
      await cancelReservation({ id: viewReservationId, reason, refundPayments });
      onSuccess();
      onOpenChange(false);
      setCancelDialogOpen(false);
    } catch (error: any) {
      toast.error(error.message || "Erro ao cancelar reserva");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between">
            <span>
              {viewReservationId 
                ? (isEditMode ? "Editar Responsável" : "Detalhes da Reserva")
                : reservationAction === "blocked"
                ? "Bloquear Quarto"
                : reservationAction === "preregistration"
                ? "Criar Pré-reserva"
                : "Nova Reserva"}
            </span>
            {/* Ícone de Cancelar Reserva - só aparece em modo de visualização e se não estiver cancelada/checkedout */}
            {viewReservationId && !isEditMode && currentReservation && 
             !["cancelled", "checkedout"].includes(currentReservation.status) && canDelete("reservations") && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCancelReservation}
                disabled={loading}
                className="text-destructive hover:text-destructive hover:bg-destructive/10 gap-2"
                title="Cancelar reserva"
              >
                <Trash2 className="h-4 w-4" />
                <span className="text-xs">Cancelar Reserva</span>
              </Button>
            )}
          </DialogTitle>
          <DialogDescription>
            {viewReservationId 
              ? (isEditMode 
                  ? "Edite os dados do responsável financeiro e/ou hóspede." 
                  : "Visualize os detalhes da reserva.")
              : "Preencha os dados da reserva do hóspede."}
          </DialogDescription>
        </DialogHeader>
        
        {/* Alerta de Reserva Cancelada */}
        {viewReservationId && !isEditMode && currentReservation?.status === "cancelled" && (
          <div className="bg-red-50 border-2 border-red-200 rounded-lg p-4 mb-4">
            <div className="flex items-start gap-3">
              <XCircle className="h-5 w-5 text-red-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <h3 className="font-semibold text-red-900 mb-2">Reserva Cancelada</h3>
                <div className="space-y-1 text-sm text-red-800">
                  {currentReservation.cancelled_at && (
                    <div>
                      <span className="font-medium">Cancelada em: </span>
                      {format(parseISO(currentReservation.cancelled_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                    </div>
                  )}
                  {currentReservation.cancelled_by_user && (
                    <div>
                      <span className="font-medium">Cancelada por: </span>
                      {currentReservation.cancelled_by_user.full_name || currentReservation.cancelled_by_user.email || "Usuário desconhecido"}
                    </div>
                  )}
                  {currentReservation.cancellation_reason && (
                    <div className="mt-2 pt-2 border-t border-red-200">
                      <span className="font-medium">Motivo: </span>
                      <span>{currentReservation.cancellation_reason}</span>
                    </div>
                  )}
                  {!currentReservation.cancelled_at && !currentReservation.cancelled_by_user && (
                    <div className="text-red-600 italic">
                      Informações de cancelamento não disponíveis
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {/* Cliente - Oculto apenas para bloqueios */}
            {reservationAction !== "blocked" && (
              <div className="col-span-2">
                <div className={`space-y-4 p-4 border rounded-lg ${viewReservationId && !isEditMode ? 'bg-slate-50' : 'bg-muted/50'} relative`}>
                  {/* Ícone de Editar - só aparece em modo de visualização */}
                  {viewReservationId && !isEditMode && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setIsEditMode(true)}
                      className="absolute top-2 right-2 gap-2 h-8 px-2"
                      title="Editar dados do responsável e hóspede"
                    >
                      <Edit2 className="h-4 w-4" />
                      <span className="text-xs">Editar</span>
                    </Button>
                  )}
                  {/* Etapa 1: Busca inicial por documento */}
                  {searchStep === "initial" && (
                    <div className="space-y-4">
                <div className="flex items-center gap-2">
                        <UserPlus className="h-4 w-4 text-primary" />
                        <span className="text-sm font-medium">Buscar Cliente por Documento</span>
                      </div>
                      
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <Label htmlFor="initial_document_type">Tipo de Documento *</Label>
                          <Select
                            value={initialSearchDocumentType}
                            onValueChange={(value) => {
                              setInitialSearchDocumentType(value);
                              setInitialSearchDocument("");
                              setInitialCrmCompanyMatches([]);
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="CPF">CPF</SelectItem>
                              <SelectItem value="CNPJ">CNPJ</SelectItem>
                              <SelectItem value="RG">RG</SelectItem>
                              <SelectItem value="Passaporte">Passaporte</SelectItem>
                              <SelectItem value="CNH">CNH</SelectItem>
                              <SelectItem value="Outro">Outro</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        
                        <div className="col-span-2">
                          <Label htmlFor="initial_document_number">Número do Documento *</Label>
                          <div className="flex gap-2">
                            <Input
                              id="initial_document_number"
                              value={initialSearchDocument}
                              onChange={(e) => {
                                let value = e.target.value;
                                setInitialCrmCompanyMatches([]);
                                if (initialSearchDocumentType === "CNPJ") {
                                  if (!isCnpjNameSearch(value)) {
                                    value = formatCNPJ(value);
                                  }
                                } else if (initialSearchDocumentType === "CPF") {
                                  value = formatCPF(value);
                                }
                                setInitialSearchDocument(value);
                              }}
                              placeholder={
                                initialSearchDocumentType === "CNPJ"
                                  ? "CNPJ, razão social ou nome fantasia"
                                  : initialSearchDocumentType === "CPF"
                                    ? "000.000.000-00"
                                    : "Digite o número do documento"
                              }
                              maxLength={
                                initialSearchDocumentType === "CNPJ" && isCnpjNameSearch(initialSearchDocument)
                                  ? 120
                                  : initialSearchDocumentType === "CNPJ"
                                    ? 18
                                    : initialSearchDocumentType === "CPF"
                                      ? 14
                                      : undefined
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  searchInitialClient();
                                }
                              }}
                            />
                            <Button
                              type="button"
                              onClick={searchInitialClient}
                              disabled={
                                searchingInitialClient ||
                                !canSubmitDocumentSearch(initialSearchDocumentType, initialSearchDocument)
                              }
                            >
                              {searchingInitialClient ? (
                                <>
                                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                                  Buscando...
                                </>
                              ) : (
                                "Buscar"
                              )}
                            </Button>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            {initialSearchDocumentType === "CNPJ"
                              ? "Busca em clientes do hotel e empresas cadastradas no CRM (CNPJ ou nome)."
                              : "Digite o documento e clique em Buscar para localizar o cliente."}
                          </p>
                          {initialCrmCompanyMatches.length > 0 ? (
                            <div className="mt-3 space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3">
                              <p className="text-xs font-medium text-indigo-900">
                                Empresas no CRM — selecione a correta:
                              </p>
                              <ul className="space-y-2 max-h-40 overflow-y-auto">
                                {initialCrmCompanyMatches.map((company) => (
                                  <li key={company.id}>
                                    <button
                                      type="button"
                                      className="w-full text-left rounded-md border bg-white px-3 py-2 text-sm hover:border-indigo-400 hover:bg-indigo-50/80 transition-colors"
                                      onClick={() => applyCrmCompanyAsFinancialResponsible(company)}
                                    >
                                      <span className="flex items-center gap-2 font-medium">
                                        <Building2 className="h-4 w-4 text-indigo-600 shrink-0" />
                                        {crmCompanyDisplayName(company)}
                                      </span>
                                      {company.document_number ? (
                                        <span className="text-xs text-muted-foreground block mt-0.5">
                                          CNPJ {company.document_number}
                                        </span>
                                      ) : null}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {/* Etapa 2: Cliente encontrado - Escolher tipo */}
                  {searchStep === "found" && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <UserPlus className="h-4 w-4 text-green-600" />
                            <span className="text-sm font-medium text-green-700">
                              {hasFinancialResponsible && financialResponsibleData.full_name
                                ? `Empresa / responsável: ${financialResponsibleData.full_name}`
                                : `Cliente encontrado: ${clientData.full_name || "—"}`}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-1">
                            {hasFinancialResponsible && financialResponsibleData.document_number ? (
                              <>
                                Documento: {financialResponsibleData.document_type}{" "}
                                {financialResponsibleData.document_number}
                                {crmCompanyId ? " · vinculada ao CRM" : ""}
                              </>
                            ) : clientData.document_number ? (
                              <>
                                Documento: {clientData.document_type} {clientData.document_number}
                              </>
                            ) : (
                              "Informe os dados do hóspede abaixo."
                            )}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          {hasFinancialResponsible && !reservationId && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                // Trocar dados entre hóspede e responsável financeiro
                                // Usar guestData em vez de clientData no modo com responsável financeiro
                                const tempData = { ...guestData };
                                setGuestData({ ...financialResponsibleData });
                                setFinancialResponsibleData(tempData);
                                
                                // Trocar IDs também
                                const tempId = foundGuestClientId;
                                setFoundGuestClientId(foundFinancialClientId);
                                setFoundFinancialClientId(tempId);
                                
                                console.log("Troca realizada:", {
                                  novoGuestData: financialResponsibleData,
                                  novoFinancialData: tempData,
                                  novoGuestId: foundFinancialClientId,
                                  novoFinancialId: tempId
                                });
                                
                                toast.success("Dados trocados entre hóspede e responsável financeiro!");
                              }}
                              title="Trocar dados entre hóspede e responsável financeiro"
                            >
                              <ArrowLeftRight className="h-4 w-4" />
                            </Button>
                          )}
                          {!reservationId && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setSearchStep("initial");
                                setInitialSearchDocument("");
                                setInitialCrmCompanyMatches([]);
                                setFinancialCrmCompanyMatches([]);
                                setFoundGuestClientId(null);
                                setCrmCompanyId("");
                                setFinancialResponsibleIsCompany(false);
                                setHasFinancialResponsible(false);
                                setFinancialResponsibleData({
                                  full_name: "",
                                  email: "",
                                  phone: "",
                                  document_number: "",
                                  document_type: "CPF",
                                });
                              }}
                            >
                              Nova Busca
                            </Button>
                          )}
                          {reservationId && (
                            <span className="text-xs text-slate-500">
                              (Editando reserva existente)
                            </span>
                          )}
                        </div>
                      </div>

                  {/* Tipo de Cliente - Aparece em nova reserva ou ao editar reserva existente */}
                  {(!reservationId || (reservationId && isEditMode)) && (
                    <div className="space-y-2">
                      <Label>Tipo de Cliente</Label>
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center space-x-2">
                          <input
                            type="radio"
                            id="guest_only"
                            name="clientType"
                            checked={!hasFinancialResponsible}
                            onChange={() => {
                              if (hasFinancialResponsible) consolidateToUnifiedGuest();
                              else setHasFinancialResponsible(false);
                            }}
                            className="h-4 w-4"
                          />
                          <Label htmlFor="guest_only" className="font-normal cursor-pointer">
                            Hóspede é o responsável financeiro
                          </Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <input
                            type="radio"
                            id="has_financial"
                            name="clientType"
                            checked={hasFinancialResponsible && !financialResponsibleIsCompany}
                            onChange={() => selectClientTypePerson()}
                            className="h-4 w-4"
                          />
                          <Label htmlFor="has_financial" className="font-normal cursor-pointer">
                            Responsável financeiro diferente do hóspede (pessoa física)
                          </Label>
                        </div>
                        {initialSearchIsCnpj ? (
                          <div className="flex items-center space-x-2">
                            <input
                              type="radio"
                              id="company_cnpj"
                              name="clientType"
                              checked={hasFinancialResponsible && financialResponsibleIsCompany}
                              onChange={() => selectClientTypeCompany()}
                              className="h-4 w-4"
                            />
                            <Label htmlFor="company_cnpj" className="font-normal cursor-pointer">
                              Empresa (CNPJ) como responsável financeiro
                            </Label>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {/* Responsável Financeiro - Etapa Found */}
                  {hasFinancialResponsible && (
                    <div className="space-y-3 border-l-4 border-orange-500 pl-4 bg-orange-50/50 py-3 rounded-r">
                      <div>
                        <Label className="text-base font-semibold text-orange-900">
                          {financialResponsibleIsCompany
                            ? "Empresa (responsável financeiro)"
                            : "Responsável Financeiro"}
                        </Label>
                        <p className="text-xs text-slate-600 mt-1">
                          {financialResponsibleIsCompany
                            ? "Pessoa jurídica que pagará a reserva; o hóspede é cadastrado abaixo."
                            : foundFinancialClientId
                              ? "Dados do responsável financeiro (já cadastrado)"
                              : "Pessoa responsável pelo pagamento da reserva"}
                        </p>
                  </div>
                  {financialResponsibleIsCompany ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <Label>Empresa no CRM</Label>
                        <Select
                          value={crmCompanyId || ""}
                          onValueChange={(id) => {
                            const company = crmB2bCompanies.find((c) => c.id === id);
                            if (company) linkCrmCompanyToFinancial(company);
                          }}
                          disabled={reservationId ? !isEditMode : false}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Selecione ou busque pelo CNPJ abaixo" />
                          </SelectTrigger>
                          <SelectContent>
                            {crmB2bCompanies
                              .filter((c) => c.is_active !== false)
                              .map((c) => (
                                <SelectItem key={c.id} value={c.id}>
                                  {crmCompanyDisplayName(c)}
                                  {c.document_number ? ` — ${c.document_number}` : ""}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="col-span-2">
                        <Label htmlFor="financial_company_name">
                          Razão social / Nome fantasia *{" "}
                          {foundFinancialClientId && (
                            <span className="text-green-600 ml-2">✓ Cadastrado</span>
                          )}
                        </Label>
                        <Input
                          id="financial_company_name"
                          value={financialResponsibleData.full_name}
                          onChange={(e) =>
                            setFinancialResponsibleData({
                              ...financialResponsibleData,
                              full_name: e.target.value,
                            })
                          }
                          placeholder="Nome da empresa"
                          disabled={reservationId ? !isEditMode : false}
                        />
                      </div>
                      <div className="col-span-2">
                        <Label htmlFor="financial_company_cnpj">CNPJ *</Label>
                        <div className="flex gap-2">
                          <Input
                            id="financial_company_cnpj"
                            value={financialResponsibleData.document_number}
                            onChange={(e) => {
                              let value = e.target.value;
                              if (!isCnpjNameSearch(value)) value = formatCNPJ(value);
                              setFinancialResponsibleData({
                                ...financialResponsibleData,
                                document_type: "CNPJ",
                                document_number: value,
                              });
                              setFoundFinancialClientId(null);
                              setFinancialCrmCompanyMatches([]);
                            }}
                            placeholder="CNPJ ou nome para buscar no CRM"
                            disabled={reservationId ? !isEditMode : false}
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void searchFinancialCompany()}
                            disabled={searchingFinancialClient || (reservationId ? !isEditMode : false)}
                          >
                            {searchingFinancialClient ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              "Buscar"
                            )}
                          </Button>
                        </div>
                        {financialCrmCompanyMatches.length > 0 ? (
                          <ul className="mt-2 space-y-1 max-h-32 overflow-y-auto">
                            {financialCrmCompanyMatches.map((company) => (
                              <li key={company.id}>
                                <button
                                  type="button"
                                  className="w-full text-left text-sm rounded border px-2 py-1.5 hover:bg-indigo-50"
                                  onClick={() => linkCrmCompanyToFinancial(company)}
                                >
                                  <Building2 className="inline h-3.5 w-3.5 mr-1 text-indigo-600" />
                                  {crmCompanyDisplayName(company)}
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                      <div>
                        <Label htmlFor="financial_company_email">Email</Label>
                        <Input
                          id="financial_company_email"
                          type="email"
                          value={financialResponsibleData.email}
                          onChange={(e) =>
                            setFinancialResponsibleData({
                              ...financialResponsibleData,
                              email: e.target.value,
                            })
                          }
                          disabled={reservationId ? !isEditMode : false}
                        />
                      </div>
                      <div>
                        <Label htmlFor="financial_company_phone">Telefone</Label>
                        <Input
                          id="financial_company_phone"
                          value={financialResponsibleData.phone}
                          onChange={(e) =>
                            setFinancialResponsibleData({
                              ...financialResponsibleData,
                              phone: e.target.value,
                            })
                          }
                          disabled={reservationId ? !isEditMode : false}
                        />
                      </div>
                    </div>
                  ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                          <Label htmlFor="financial_full_name">
                            Nome Completo * {foundFinancialClientId && <span className="text-green-600 ml-2">✓ Cadastrado</span>}
                          </Label>
                      <Input
                            id="financial_full_name"
                            value={financialResponsibleData.full_name}
                        onChange={(e) =>
                              setFinancialResponsibleData({ ...financialResponsibleData, full_name: e.target.value })
                        }
                            placeholder="Nome completo do responsável financeiro"
                            required={hasFinancialResponsible}
                            disabled={reservationId ? (!isEditMode) : false}
                            className={
                              viewReservationId && !isEditMode 
                                ? "bg-slate-100" 
                                : foundFinancialClientId ? "bg-green-50" : ""
                            }
                      />
                    </div>
                    <div>
                          <Label htmlFor="financial_email">Email *</Label>
                      <Input
                            id="financial_email"
                        type="email"
                            value={financialResponsibleData.email}
                        onChange={(e) =>
                              setFinancialResponsibleData({ ...financialResponsibleData, email: e.target.value })
                        }
                        placeholder="email@exemplo.com"
                            required={hasFinancialResponsible}
                            disabled={reservationId ? (!isEditMode) : false}
                            className={
                              viewReservationId && !isEditMode 
                                ? "bg-slate-100" 
                                : foundFinancialClientId ? "bg-green-50" : ""
                            }
                      />
                    </div>
                    <div>
                          <Label htmlFor="financial_phone">Telefone *</Label>
                      <Input
                            id="financial_phone"
                            value={financialResponsibleData.phone}
                        onChange={(e) =>
                              setFinancialResponsibleData({ ...financialResponsibleData, phone: e.target.value })
                        }
                        placeholder="(00) 00000-0000"
                            required={hasFinancialResponsible}
                            disabled={reservationId ? (!isEditMode) : false}
                            className={
                              viewReservationId && !isEditMode 
                                ? "bg-slate-100" 
                                : foundFinancialClientId ? "bg-green-50" : ""
                            }
                      />
                    </div>
                    <div>
                          <Label htmlFor="financial_document_type">Tipo de Documento</Label>
                      <Select
                            value={financialResponsibleData.document_type}
                            onValueChange={(value) => {
                              setFinancialResponsibleData({ ...financialResponsibleData, document_type: value, document_number: "" });
                              setFoundFinancialClientId(null); // Resetar quando mudar o tipo
                            }}
                            disabled={reservationId ? (!isEditMode) : false}
                      >
                        <SelectTrigger className={viewReservationId && !isEditMode ? "bg-slate-100" : ""}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="CPF">CPF</SelectItem>
                          <SelectItem value="CNPJ">CNPJ</SelectItem>
                          <SelectItem value="RG">RG</SelectItem>
                          <SelectItem value="Passaporte">Passaporte</SelectItem>
                          <SelectItem value="CNH">CNH</SelectItem>
                              <SelectItem value="Outro">Outro</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                          <Label htmlFor="financial_document_number">
                            Número do Documento {searchingFinancialClient && <Loader2 className="inline h-3 w-3 animate-spin ml-1" />}
                          </Label>
                      <Input
                            id="financial_document_number"
                            value={financialResponsibleData.document_number}
                            onChange={(e) => {
                              let value = e.target.value;
                              // Aplicar máscara baseado no tipo de documento
                              if (financialResponsibleData.document_type === "CNPJ") {
                                value = formatCNPJ(value);
                              } else if (financialResponsibleData.document_type === "CPF") {
                                value = formatCPF(value);
                              }
                              setFinancialResponsibleData({ ...financialResponsibleData, document_number: value });
                              setFoundFinancialClientId(null); // Resetar quando mudar
                            }}
                            onBlur={(e) => {
                              if (e.target.value.length >= 5 && (isEditMode || !reservationId)) {
                                searchClientByDocument(e.target.value, financialResponsibleData.document_type, true);
                              }
                            }}
                        placeholder={
                          financialResponsibleData.document_type === "CNPJ" 
                            ? "00.000.000/0000-00" 
                            : financialResponsibleData.document_type === "CPF"
                            ? "000.000.000-00"
                            : "Digite o número do documento"
                        }
                        maxLength={financialResponsibleData.document_type === "CNPJ" ? 18 : financialResponsibleData.document_type === "CPF" ? 14 : undefined}
                            disabled={reservationId ? (!isEditMode) : false}
                            className={
                              foundFinancialClientId 
                                ? "border-green-500 bg-green-50" 
                                : (viewReservationId && !isEditMode ? "bg-slate-100" : "")
                            }
                      />
                          {foundFinancialClientId && (
                            <p className="text-xs text-green-600 mt-1">✓ Cliente encontrado no sistema</p>
                          )}
                    </div>
                  </div>
                  )}
                </div>
                  )}

                  {/* Ícone de troca centralizado */}
                  {hasFinancialResponsible && !financialResponsibleIsCompany && (
                    <div className="flex justify-center my-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          // Trocar dados entre responsável financeiro e hóspede
                          const tempFinancial = { ...financialResponsibleData };
                          const tempGuest = { ...guestData };
                          const tempFinancialId = foundFinancialClientId;
                          const tempGuestId = foundGuestClientId;
                          
                          // Trocar os dados
                          setFinancialResponsibleData({
                            full_name: tempGuest.full_name || "",
                            email: tempGuest.email || "",
                            phone: tempGuest.phone || "",
                            document_number: tempGuest.document_number || "",
                            document_type: tempGuest.document_type || "CPF",
                          });
                          setGuestData({
                            full_name: tempFinancial.full_name || "",
                            email: tempFinancial.email || "",
                            phone: tempFinancial.phone || "",
                            document_number: tempFinancial.document_number || "",
                            document_type: tempFinancial.document_type || "CPF",
                          });
                          // Limpar os IDs encontrados para permitir edição após a troca
                          setFoundFinancialClientId(null);
                          setFoundGuestClientId(null);
                          
                          toast.success("Dados trocados entre Responsável Financeiro e Hóspede");
                        }}
                        className="h-10 w-10 rounded-full border-2 border-slate-300 hover:border-blue-500 hover:bg-blue-50 shadow-sm"
                        title="Trocar dados entre Responsável Financeiro e Hóspede"
                        disabled={viewReservationId && !isEditMode}
                      >
                        <ArrowLeftRight className="h-5 w-5 text-slate-600" />
                      </Button>
                </div>
                  )}

                  {/* Dados do Hóspede */}
                  <div className={cn(
                    "space-y-3 rounded",
                    hasFinancialResponsible && "border-l-4 border-blue-500 pl-4 bg-blue-50/50 py-3 rounded-r"
                  )}>
                    {hasFinancialResponsible && (
                      <div>
                        <Label className="text-base font-semibold text-blue-900">
                          Dados do Hóspede
                        </Label>
                        <p className="text-xs text-slate-600 mt-1">
                          Pessoa que ficará hospedada (receberá informações da reserva)
                        </p>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <Label htmlFor="guest_full_name">
                          Nome Completo * {foundGuestClientId && hasFinancialResponsible && <span className="text-green-600 ml-2">✓ Cadastrado</span>}
                        </Label>
                        <Input
                          id="guest_full_name"
                          value={hasFinancialResponsible ? guestData.full_name : clientData.full_name}
                          onChange={(e) => {
                            if (hasFinancialResponsible) {
                              setGuestData({ ...guestData, full_name: e.target.value });
                            } else {
                              setClientData({ ...clientData, full_name: e.target.value });
                            }
                          }}
                          placeholder="Nome completo do hóspede"
                  required
                          disabled={reservationId ? (!isEditMode) : (!hasFinancialResponsible && foundGuestClientId !== null)}
                          className={
                            viewReservationId && !isEditMode 
                              ? "bg-slate-100" 
                              : (foundGuestClientId && hasFinancialResponsible) ? "bg-green-50" : ""
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor="guest_email">Email</Label>
                        <Input
                          id="guest_email"
                          type="email"
                          value={hasFinancialResponsible ? guestData.email : clientData.email}
                          onChange={(e) => {
                            if (hasFinancialResponsible) {
                              setGuestData({ ...guestData, email: e.target.value });
                            } else {
                              setClientData({ ...clientData, email: e.target.value });
                            }
                          }}
                          placeholder="email@exemplo.com"
                          disabled={reservationId ? (!isEditMode) : (!hasFinancialResponsible && foundGuestClientId !== null)}
                          className={
                            viewReservationId && !isEditMode 
                              ? "bg-slate-100" 
                              : (foundGuestClientId && hasFinancialResponsible) ? "bg-green-50" : ""
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor="guest_phone">Telefone</Label>
                        <Input
                          id="guest_phone"
                          value={hasFinancialResponsible ? guestData.phone : clientData.phone}
                          onChange={(e) => {
                            if (hasFinancialResponsible) {
                              setGuestData({ ...guestData, phone: e.target.value });
                            } else {
                              setClientData({ ...clientData, phone: e.target.value });
                            }
                          }}
                          placeholder="(00) 00000-0000"
                          disabled={reservationId ? (!isEditMode) : (!hasFinancialResponsible && foundGuestClientId !== null)}
                          className={
                            viewReservationId && !isEditMode 
                              ? "bg-slate-100" 
                              : (foundGuestClientId && hasFinancialResponsible) ? "bg-green-50" : ""
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor="guest_document_type">Tipo de Documento</Label>
                        <Select
                          value={hasFinancialResponsible ? guestData.document_type : clientData.document_type}
                          onValueChange={(value) => {
                            if (hasFinancialResponsible) {
                              setGuestData({ ...guestData, document_type: value, document_number: "" });
                            } else {
                              setClientData({ ...clientData, document_type: value, document_number: "" });
                            }
                            setFoundGuestClientId(null); // Resetar quando mudar o tipo
                          }}
                          disabled={reservationId ? (!isEditMode) : (hasFinancialResponsible ? false : foundGuestClientId !== null)}
                >
                  <SelectTrigger className={viewReservationId && !isEditMode ? "bg-slate-100" : ""}>
                            <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                            <SelectItem value="CPF">CPF</SelectItem>
                            <SelectItem value="RG">RG</SelectItem>
                            <SelectItem value="Passaporte">Passaporte</SelectItem>
                            <SelectItem value="CNH">CNH</SelectItem>
                            <SelectItem value="Email">Email</SelectItem>
                            <SelectItem value="Outro">Outro</SelectItem>
                  </SelectContent>
                </Select>
                      </div>
                      <div>
                        <Label htmlFor="guest_document_number">
                          Número do Documento {searchingGuestClient && <Loader2 className="inline h-3 w-3 animate-spin ml-1" />}
                        </Label>
                        <Input
                          id="guest_document_number"
                          value={hasFinancialResponsible ? guestData.document_number : clientData.document_number}
                          onChange={(e) => {
                            let value = e.target.value;
                            const docType = hasFinancialResponsible ? guestData.document_type : clientData.document_type;
                            // Aplicar máscara baseado no tipo de documento
                            if (docType === "CNPJ") {
                              value = formatCNPJ(value);
                            } else if (docType === "CPF") {
                              value = formatCPF(value);
                            }
                            if (hasFinancialResponsible) {
                              setGuestData({ ...guestData, document_number: value });
                            } else {
                              setClientData({ ...clientData, document_number: value });
                            }
                            setFoundGuestClientId(null); // Resetar quando mudar
                          }}
                          onBlur={(e) => {
                            if (e.target.value.length >= 5 && (isEditMode || !reservationId)) {
                              const docType = hasFinancialResponsible ? guestData.document_type : clientData.document_type;
                              const isSimpleMode = !hasFinancialResponsible;
                              searchClientByDocument(e.target.value, docType, false, isSimpleMode);
                            }
                          }}
                          placeholder={
                            (hasFinancialResponsible ? guestData.document_type : clientData.document_type) === "CNPJ" 
                              ? "00.000.000/0000-00" 
                              : (hasFinancialResponsible ? guestData.document_type : clientData.document_type) === "CPF"
                              ? "000.000.000-00"
                              : (hasFinancialResponsible ? guestData.document_type : clientData.document_type) === "Email"
                              ? "email@exemplo.com"
                              : "Digite o número do documento"
                          }
                          maxLength={(hasFinancialResponsible ? guestData.document_type : clientData.document_type) === "CNPJ" ? 18 : (hasFinancialResponsible ? guestData.document_type : clientData.document_type) === "CPF" ? 14 : undefined}
                          disabled={reservationId ? (!isEditMode) : (hasFinancialResponsible ? false : foundGuestClientId !== null)}
                          className={
                            foundGuestClientId 
                              ? "border-green-500 bg-green-50" 
                              : (viewReservationId && !isEditMode ? "bg-slate-100" : "")
                          }
                        />
                        {foundGuestClientId && (
                          <p className="text-xs text-green-600 mt-1">✓ Cliente encontrado no sistema</p>
                        )}
                      </div>
                    </div>
                  </div>
                    </div>
                  )}
                  
                  {/* Etapa 3: Cliente não encontrado - Cadastrar novo */}
                  {searchStep === "not_found" && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <UserPlus className="h-4 w-4 text-orange-600" />
                            <span className="text-sm font-medium text-orange-700">
                              Cliente Não Encontrado - Cadastrar Novo
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-1">
                            Documento: {initialSearchDocumentType} {initialSearchDocument}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setSearchStep("initial");
                            setInitialSearchDocument("");
                            setClientData({
                              full_name: "",
                              email: "",
                              phone: "",
                              document_number: "",
                              document_type: "CPF",
                            });
                          }}
                        >
                          Nova Busca
                        </Button>
                      </div>

                      {/* Tipo de Cliente para cadastro */}
                      <div className="space-y-2">
                        <Label>Tipo de Cliente</Label>
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center space-x-2">
                            <input
                              type="radio"
                              id="guest_only_new"
                              name="clientType_new"
                              checked={!hasFinancialResponsible}
                              onChange={() => {
                                setFinancialResponsibleIsCompany(false);
                                setFinancialCrmCompanyMatches([]);
                                setCrmCompanyId("");
                                setHasFinancialResponsible(false);
                              }}
                              className="h-4 w-4"
                            />
                            <Label htmlFor="guest_only_new" className="font-normal cursor-pointer">
                              Hóspede é o responsável financeiro
                            </Label>
                          </div>
                          <div className="flex items-center space-x-2">
                            <input
                              type="radio"
                              id="has_financial_new"
                              name="clientType_new"
                              checked={hasFinancialResponsible && !financialResponsibleIsCompany}
                              onChange={() => selectClientTypePerson()}
                              className="h-4 w-4"
                            />
                            <Label htmlFor="has_financial_new" className="font-normal cursor-pointer">
                              Responsável financeiro diferente do hóspede (pessoa física)
                            </Label>
                          </div>
                          {initialSearchIsCnpj ? (
                            <div className="flex items-center space-x-2">
                              <input
                                type="radio"
                                id="company_cnpj_new"
                                name="clientType_new"
                                checked={hasFinancialResponsible && financialResponsibleIsCompany}
                                onChange={() => selectClientTypeCompany()}
                                className="h-4 w-4"
                              />
                              <Label htmlFor="company_cnpj_new" className="font-normal cursor-pointer">
                                Empresa (CNPJ) como responsável financeiro
                              </Label>
                            </div>
                          ) : null}
                        </div>
                      </div>

                      {/* Formulário de cadastro (reutilizar o existente) */}
                      {/* Responsável Financeiro */}
                      {hasFinancialResponsible && (
                        <div className="space-y-3 border-l-4 border-orange-500 pl-4 bg-orange-50/50 py-3 rounded-r">
                          <div>
                            <Label className="text-base font-semibold text-orange-900">
                              {financialResponsibleIsCompany
                                ? "Empresa (responsável financeiro)"
                                : "Responsável Financeiro"}
                            </Label>
                            <p className="text-xs text-slate-600 mt-1">
                              {financialResponsibleIsCompany
                                ? "Pessoa jurídica que pagará a reserva."
                                : "Pessoa responsável pelo pagamento da reserva"}
                            </p>
                          </div>
                          {financialResponsibleIsCompany ? (
                            <div className="grid grid-cols-2 gap-3">
                              <div className="col-span-2">
                                <Label>Empresa no CRM</Label>
                                <Select
                                  value={crmCompanyId || ""}
                                  onValueChange={(id) => {
                                    const company = crmB2bCompanies.find((c) => c.id === id);
                                    if (company) linkCrmCompanyToFinancial(company);
                                  }}
                                >
                                  <SelectTrigger>
                                    <SelectValue placeholder="Selecione ou busque pelo CNPJ" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {crmB2bCompanies
                                      .filter((c) => c.is_active !== false)
                                      .map((c) => (
                                        <SelectItem key={c.id} value={c.id}>
                                          {crmCompanyDisplayName(c)}
                                        </SelectItem>
                                      ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="col-span-2">
                                <Label htmlFor="financial_company_name_new">Razão social / Nome fantasia *</Label>
                                <Input
                                  id="financial_company_name_new"
                                  value={financialResponsibleData.full_name}
                                  onChange={(e) =>
                                    setFinancialResponsibleData({
                                      ...financialResponsibleData,
                                      full_name: e.target.value,
                                    })
                                  }
                                />
                              </div>
                              <div className="col-span-2">
                                <Label htmlFor="financial_company_cnpj_new">CNPJ *</Label>
                                <div className="flex gap-2">
                                  <Input
                                    id="financial_company_cnpj_new"
                                    value={financialResponsibleData.document_number}
                                    onChange={(e) => {
                                      let value = e.target.value;
                                      if (!isCnpjNameSearch(value)) value = formatCNPJ(value);
                                      setFinancialResponsibleData({
                                        ...financialResponsibleData,
                                        document_type: "CNPJ",
                                        document_number: value,
                                      });
                                    }}
                                  />
                                  <Button type="button" variant="secondary" onClick={() => void searchFinancialCompany()}>
                                    Buscar
                                  </Button>
                                </div>
                              </div>
                              <div>
                                <Label htmlFor="financial_company_email_new">Email</Label>
                                <Input
                                  id="financial_company_email_new"
                                  type="email"
                                  value={financialResponsibleData.email}
                                  onChange={(e) =>
                                    setFinancialResponsibleData({
                                      ...financialResponsibleData,
                                      email: e.target.value,
                                    })
                                  }
                                />
                              </div>
                              <div>
                                <Label htmlFor="financial_company_phone_new">Telefone</Label>
                                <Input
                                  id="financial_company_phone_new"
                                  value={financialResponsibleData.phone}
                                  onChange={(e) =>
                                    setFinancialResponsibleData({
                                      ...financialResponsibleData,
                                      phone: e.target.value,
                                    })
                                  }
                                />
                              </div>
                            </div>
                          ) : (
                          <div className="grid grid-cols-2 gap-3">
                            <div className="col-span-2">
                              <Label htmlFor="financial_full_name_new">Nome Completo *</Label>
                              <Input
                                id="financial_full_name_new"
                                value={financialResponsibleData.full_name}
                                onChange={(e) =>
                                  setFinancialResponsibleData({ ...financialResponsibleData, full_name: e.target.value })
                                }
                                placeholder="Nome completo do responsável financeiro"
                                required={hasFinancialResponsible}
                              />
                            </div>
                            <div>
                              <Label htmlFor="financial_email_new">Email *</Label>
                              <Input
                                id="financial_email_new"
                                type="email"
                                value={financialResponsibleData.email}
                                onChange={(e) =>
                                  setFinancialResponsibleData({ ...financialResponsibleData, email: e.target.value })
                                }
                                placeholder="email@exemplo.com"
                                required={hasFinancialResponsible}
                              />
                            </div>
                            <div>
                              <Label htmlFor="financial_phone_new">Telefone *</Label>
                              <Input
                                id="financial_phone_new"
                                value={financialResponsibleData.phone}
                                onChange={(e) =>
                                  setFinancialResponsibleData({ ...financialResponsibleData, phone: e.target.value })
                                }
                                placeholder="(00) 00000-0000"
                                required={hasFinancialResponsible}
                              />
                            </div>
                            <div>
                              <Label htmlFor="financial_document_type_new">Tipo de Documento</Label>
                              <Select
                                value={financialResponsibleData.document_type}
                                onValueChange={(value) => {
                                  setFinancialResponsibleData({ ...financialResponsibleData, document_type: value, document_number: "" });
                                  setFoundFinancialClientId(null);
                                }}
                >
                  <SelectTrigger>
                                  <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                                  <SelectItem value="CPF">CPF</SelectItem>
                                  <SelectItem value="CNPJ">CNPJ</SelectItem>
                                  <SelectItem value="RG">RG</SelectItem>
                                  <SelectItem value="Passaporte">Passaporte</SelectItem>
                                  <SelectItem value="CNH">CNH</SelectItem>
                                  <SelectItem value="Outro">Outro</SelectItem>
                  </SelectContent>
                </Select>
                            </div>
                            <div>
                              <Label htmlFor="financial_document_number_new">
                                Número do Documento {searchingFinancialClient && <Loader2 className="inline h-3 w-3 animate-spin ml-1" />}
                              </Label>
                              <Input
                                id="financial_document_number_new"
                                value={financialResponsibleData.document_number}
                                onChange={(e) => {
                                  let value = e.target.value;
                                  // Aplicar máscara baseado no tipo de documento
                                  if (financialResponsibleData.document_type === "CNPJ") {
                                    value = formatCNPJ(value);
                                  } else if (financialResponsibleData.document_type === "CPF") {
                                    value = formatCPF(value);
                                  }
                                  setFinancialResponsibleData({ ...financialResponsibleData, document_number: value });
                                  setFoundFinancialClientId(null);
                                }}
                                onBlur={(e) => {
                                  if (e.target.value.length >= 5) {
                                    searchClientByDocument(e.target.value, financialResponsibleData.document_type, true);
                                  }
                                }}
                                placeholder={
                                  financialResponsibleData.document_type === "CNPJ" 
                                    ? "00.000.000/0000-00" 
                                    : financialResponsibleData.document_type === "CPF"
                                    ? "000.000.000-00"
                                    : "Digite o número do documento"
                                }
                                maxLength={financialResponsibleData.document_type === "CNPJ" ? 18 : financialResponsibleData.document_type === "CPF" ? 14 : undefined}
                                className={foundFinancialClientId ? "border-green-500 bg-green-50" : ""}
                              />
                              {foundFinancialClientId && (
                                <p className="text-xs text-green-600 mt-1">✓ Cliente encontrado no sistema</p>
                              )}
                            </div>
                          </div>
                          )}
                        </div>
                      )}

                      {/* Ícone de troca centralizado */}
                      {hasFinancialResponsible && !financialResponsibleIsCompany && (
                        <div className="flex justify-center my-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              // Trocar dados entre responsável financeiro e hóspede
                              // Na seção "not_found", os dados do hóspede estão em clientData
                              const tempFinancial = { ...financialResponsibleData };
                              const tempGuest = searchStep === "not_found" ? { ...clientData } : { ...guestData };
                              const tempFinancialId = foundFinancialClientId;
                              const tempGuestId = foundGuestClientId;
                              
                              // Trocar os dados
                              setFinancialResponsibleData({
                                full_name: tempGuest.full_name || "",
                                email: tempGuest.email || "",
                                phone: tempGuest.phone || "",
                                document_number: tempGuest.document_number || "",
                                document_type: tempGuest.document_type || "CPF",
                              });
                              
                              if (searchStep === "not_found") {
                                // Na seção "not_found", atualizar clientData
                                setClientData({
                                  full_name: tempFinancial.full_name || "",
                                  email: tempFinancial.email || "",
                                  phone: tempFinancial.phone || "",
                                  document_number: tempFinancial.document_number || "",
                                  document_type: tempFinancial.document_type || "CPF",
                                });
                              } else {
                                // Na seção "found", atualizar guestData
                                setGuestData({
                                  full_name: tempFinancial.full_name || "",
                                  email: tempFinancial.email || "",
                                  phone: tempFinancial.phone || "",
                                  document_number: tempFinancial.document_number || "",
                                  document_type: tempFinancial.document_type || "CPF",
                                });
                              }
                              
                              // Limpar os IDs encontrados para permitir edição após a troca
                              setFoundFinancialClientId(null);
                              setFoundGuestClientId(null);
                              
                              toast.success("Dados trocados entre Responsável Financeiro e Hóspede");
                            }}
                            className="h-10 w-10 rounded-full border-2 border-slate-300 hover:border-blue-500 hover:bg-blue-50 shadow-sm"
                            title="Trocar dados entre Responsável Financeiro e Hóspede"
                            disabled={viewReservationId && !isEditMode}
                          >
                            <ArrowLeftRight className="h-5 w-5 text-slate-600" />
                          </Button>
                        </div>
                      )}

                      {/* Dados do Hóspede (documento pré-preenchido) */}
                      <div className={cn(
                        "space-y-3 rounded",
                        hasFinancialResponsible && "border-l-4 border-blue-500 pl-4 bg-blue-50/50 py-3 rounded-r"
                      )}>
                        {hasFinancialResponsible && (
                          <div>
                            <Label className="text-base font-semibold text-blue-900">
                              Dados do Hóspede
                            </Label>
                            <p className="text-xs text-slate-600 mt-1">
                              Pessoa que ficará hospedada (receberá informações da reserva)
                            </p>
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-3">
                          <div className="col-span-2">
                            <Label htmlFor="guest_full_name_new">Nome Completo *</Label>
                            <Input
                              id="guest_full_name_new"
                              value={clientData.full_name}
                              onChange={(e) => setClientData({ ...clientData, full_name: e.target.value })}
                              placeholder="Nome completo do hóspede"
                              required
                            />
                          </div>
                          <div>
                            <Label htmlFor="guest_email_new">Email</Label>
                              <Input
                                id="guest_email_new"
                                type="email"
                                value={clientData.email}
                                onChange={(e) => setClientData({ ...clientData, email: e.target.value })}
                                placeholder="email@exemplo.com"
                                disabled={viewReservationId && !isEditMode}
                                className={viewReservationId && !isEditMode ? "bg-slate-100" : ""}
                              />
                          </div>
                          <div>
                            <Label htmlFor="guest_phone_new">Telefone</Label>
                              <Input
                                id="guest_phone_new"
                                value={clientData.phone}
                                onChange={(e) => setClientData({ ...clientData, phone: e.target.value })}
                                placeholder="(00) 00000-0000"
                                disabled={viewReservationId && !isEditMode}
                                className={viewReservationId && !isEditMode ? "bg-slate-100" : ""}
                              />
                          </div>
                          <div>
                            <Label htmlFor="guest_document_type_new">Tipo de Documento</Label>
                              <Input
                                id="guest_document_type_new"
                                value={clientData.document_type}
                                disabled
                                className="bg-slate-100"
                                title="Tipo de documento do hóspede"
                              />
                          </div>
                          <div>
                            <Label htmlFor="guest_document_number_new">Número do Documento</Label>
                              <Input
                                id="guest_document_number_new"
                                value={clientData.document_number}
                                disabled
                                className="bg-slate-100"
                                title="Documento do hóspede (não editável)"
                              />
                              {(!viewReservationId || isEditMode) && (
                                <p className="text-xs text-slate-500 mt-1">Documento informado na busca</p>
                              )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Categoria - Desabilitado se vier de initialData */}
            <div>
              <Label htmlFor="category_id">Categoria *</Label>
              <Select
                value={formData.category_id}
                onValueChange={(value) =>
                  setFormData({ ...formData, category_id: value, room_id: "" })
                }
                required
                disabled={!!(initialData?.category_id && !reservationId)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione uma categoria" />
                </SelectTrigger>
                <SelectContent>
                  {categories?.map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      {category.name} {category.base_price ? `- ${formatCurrency(category.base_price)}/noite` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Canal */}
            <div>
              <Label htmlFor="channel">Canal</Label>
              <Select
                value={formData.channel}
                onValueChange={(value) =>
                  setFormData({ ...formData, channel: value })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="direct">Direto</SelectItem>
                  <SelectItem value="ota">Channel Manager (OTA)</SelectItem>
                  <SelectItem value="booking">Booking.com</SelectItem>
                  <SelectItem value="airbnb">Airbnb</SelectItem>
                  <SelectItem value="expedia">Expedia</SelectItem>
                  <SelectItem value="other">Outro</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Plano Tarifário */}
            <div>
              <Label htmlFor="pricing_plan">Plano Tarifário</Label>
              <Select
                value={formData.pricing_plan_id || "__none__"}
                onValueChange={(value) =>
                  setFormData({ ...formData, pricing_plan_id: value === "__none__" ? "" : value })
                }
              >
                <SelectTrigger id="pricing_plan">
                  <SelectValue placeholder="Selecione um plano" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Nenhum (Usar padrão)</SelectItem>
                  {ratePlans
                    .filter(plan => plan.is_active)
                    .map((plan) => (
                      <SelectItem key={plan.id} value={plan.id}>
                        {plan.name} {plan.code ? `(${plan.code})` : ""}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            {/* Check-in - Desabilitado se vier de initialData */}
            <div>
              <Label htmlFor="checkin_date">Check-in *</Label>
              <Input
                id="checkin_date"
                type="date"
                value={formData.checkin_date}
                onChange={(e) =>
                  setFormData({ ...formData, checkin_date: e.target.value })
                }
                min={new Date().toISOString().split("T")[0]}
                required
                disabled={!!(initialData?.checkin_date && !reservationId) || (viewReservationId && !isEditMode)}
              />
            </div>

            {/* Horário de Check-in */}
            <div>
              <Label htmlFor="checkin_time">Horário Check-in</Label>
              <Input
                id="checkin_time"
                type="time"
                value={formData.checkin_time}
                onChange={(e) =>
                  setFormData({ ...formData, checkin_time: e.target.value })
                }
                disabled={viewReservationId && !isEditMode}
              />
            </div>

            {/* Check-out - Desabilitado se vier de initialData */}
            <div>
              <Label htmlFor="checkout_date">Check-out *</Label>
              <Input
                id="checkout_date"
                type="date"
                value={formData.checkout_date}
                onChange={(e) =>
                  setFormData({ ...formData, checkout_date: e.target.value })
                }
                min={
                  formData.checkin_date
                    ? new Date(
                        new Date(formData.checkin_date).getTime() +
                          24 * 60 * 60 * 1000
                      )
                        .toISOString()
                        .split("T")[0]
                    : new Date().toISOString().split("T")[0]
                }
                required
                disabled={!!(initialData?.checkout_date && !reservationId) || (viewReservationId && !isEditMode)}
              />
            </div>

            {/* Horário de Check-out */}
            <div>
              <Label htmlFor="checkout_time">Horário Check-out</Label>
              <Input
                id="checkout_time"
                type="time"
                value={formData.checkout_time}
                onChange={(e) =>
                  setFormData({ ...formData, checkout_time: e.target.value })
                }
                disabled={viewReservationId && !isEditMode}
              />
            </div>

            {/* Adultos */}
            <div>
              <Label htmlFor="adults">Adultos *</Label>
              <Input
                id="adults"
                type="number"
                min="1"
                max={selectedCategory?.capacity_adults || 10}
                value={formData.adults}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    adults: parseInt(e.target.value) || 1,
                  })
                }
                required
              />
              {selectedCategory && (
                <p className="text-xs text-muted-foreground mt-1">
                  Máximo: {selectedCategory.capacity_adults}
                </p>
              )}
            </div>

            {/* Crianças */}
            <div>
              <Label htmlFor="children">Crianças</Label>
              <Input
                id="children"
                type="number"
                min="0"
                max={
                  selectedCategory
                    ? selectedCategory.capacity_children
                    : 10
                }
                value={formData.children}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    children: parseInt(e.target.value) || 0,
                  })
                }
              />
              {selectedCategory && (
                <p className="text-xs text-muted-foreground mt-1">
                  Máximo: {selectedCategory.capacity_children}
                </p>
              )}
            </div>

            {/* Quarto - Oculto se vier de initialData (mapa de reservas) */}
            {!(initialData?.room_id && !reservationId) && (
              <div className="col-span-2">
                <Label htmlFor="room_id">Quarto *</Label>
                {loadingRooms ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Buscando quartos disponíveis...
                  </div>
                ) : (
                  <Select
                    value={formData.room_id || ""}
                    onValueChange={async (value) => {
                      const roomId = value;
                      
                      // Verificar se o quarto selecionado está interditado
                      if (roomId) {
                        const { data: selectedRoom } = await supabase
                          .from("rooms")
                          .select("is_blocked, room_number, name")
                          .eq("id", roomId)
                          .single();
                        
                        if (selectedRoom?.is_blocked === true) {
                          toast.error(`O quarto ${selectedRoom.room_number || selectedRoom.name || ""} está interditado e não pode receber reservas`);
                          return; // Não atualizar o formData
                        }
                      }
                      
                      setFormData({ ...formData, room_id: roomId });
                    }}
                    required
                    disabled={
                      availableRooms.length === 0 &&
                      !(reservationId && (formData.room_id || "").trim())
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={
                        availableRooms.length === 0 && !(reservationId && (formData.room_id || "").trim())
                          ? "Nenhum quarto disponível"
                          : "Selecione um quarto"
                      } />
                    </SelectTrigger>
                    <SelectContent>
                      {availableRooms.map((room) => (
                        <SelectItem key={room.id} value={room.id}>
                          {room.room_number} {room.floor && `- Andar ${room.floor}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {formData.category_id && !loadingRooms && (
                  <>
                    {!formData.checkin_date || !formData.checkout_date ? (
                      <p className="text-xs text-muted-foreground mt-1">
                        Preencha as datas de check-in e check-out para ver a disponibilidade
                      </p>
                    ) : availableRooms.length === 0 &&
                      !(reservationId && (formData.room_id || "").trim()) ? (
                      <p className="text-xs text-warning mt-1">
                        Nenhum quarto disponível neste período
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            )}

            {/* Cupom de Desconto */}
            {formData.checkin_date && formData.checkout_date && displayLodgingTotal > 0 && (
              <div className="col-span-2">
                <Label htmlFor="promotion_code">Cupom de Desconto (opcional)</Label>
                <div className="flex gap-2">
                  <Input
                    id="promotion_code"
                    value={promotionCode}
                    onChange={(e) => setPromotionCode(e.target.value.toUpperCase())}
                    placeholder="Digite o código do cupom"
                    disabled={validatingCoupon || !!appliedCoupon}
                    className="flex-1"
                  />
                  {appliedCoupon ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setAppliedCoupon(null);
                        setPromotionCode("");
                      }}
                      className="px-4"
                    >
                      <X className="h-4 w-4 mr-2" />
                      Remover
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={handleApplyCoupon}
                      disabled={validatingCoupon || !promotionCode.trim()}
                      className="px-4 bg-green-600 hover:bg-green-700 text-white"
                    >
                      {validatingCoupon ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        "Aplicar"
                      )}
                    </Button>
                  )}
                </div>
                {appliedCoupon && (
                  <div className="mt-2 p-2 bg-green-50 border border-green-200 rounded text-sm text-green-800">
                    <div className="font-semibold">
                      Cupom "{appliedCoupon.coupon_name}" aplicado! Desconto de{" "}
                      {appliedCoupon.discount_type === "percentage"
                        ? `${appliedCoupon.discount_value}%`
                        : `R$ ${appliedCoupon.discount_value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Cotação estimada */}
            {formData.checkin_date &&
              formData.checkout_date &&
              reservationAction !== "blocked" &&
              new Date(formData.checkout_date) > new Date(formData.checkin_date) && (
                <ReservationQuoteSummary
                  checkinDate={formData.checkin_date}
                  checkoutDate={formData.checkout_date}
                  nightlyLines={nightlyQuoteLines}
                  lodgingTotal={displayLodgingTotal}
                  cleaningFee={cleaningFeeConfig?.amount ?? 0}
                  cleaningConfigured={cleaningConfigured}
                  includeCleaning={includeCleaningInQuote}
                  onIncludeCleaningChange={setIncludeCleaningInQuote}
                  loading={calculatingPrice && calculatedTotal <= 0 && provisionalLodgingTotal <= 0}
                  hasCategory={Boolean(formData.category_id)}
                  couponFinalAmount={
                    appliedCoupon && appliedCoupon.valid ? appliedCoupon.final_amount : null
                  }
                  showCleaningToggle={!reservationId}
                  parkingFee={parkingFeeConfig?.amount ?? 0}
                  parkingConfigured={parkingConfigured}
                  parkingBillingMode={parkingFeeConfig?.billingMode ?? "period"}
                  includeParking={includeParkingInQuote}
                  onIncludeParkingChange={setIncludeParkingInQuote}
                  showParkingToggle={!reservationId}
                />
              )}

            {reservationAction !== "blocked" &&
            reservationAction !== "preregistration" &&
            canShowBillingSection &&
            (!viewReservationId || isEditMode) ? (
              <div className="col-span-2">
                <ReservationBillingSection
                  billingMode={billingMode}
                  onBillingModeChange={setBillingMode}
                  crmCompanyId={crmCompanyId}
                  onCrmCompanyIdChange={setCrmCompanyId}
                  companies={crmB2bCompanies}
                  companiesLoading={crmCompaniesLoading}
                  dueDate={billingDueDate}
                  onDueDateChange={setBillingDueDate}
                  purchaseOrder={billingPurchaseOrder}
                  onPurchaseOrderChange={setBillingPurchaseOrder}
                  costCenter={billingCostCenter}
                  onCostCenterChange={setBillingCostCenter}
                  billingNotes={billingNotesExtra}
                  onBillingNotesChange={setBillingNotesExtra}
                  allocation={billingAllocation}
                  onAllocationChange={(key, payer) =>
                    setBillingAllocation((prev) => ({ ...prev, [key]: payer }))
                  }
                  baseAmount={lodgingBaseForBilling}
                  fees={billingFeeLines}
                  paidAmount={Number(currentReservation?.paid_amount || 0)}
                  disabled={!canEditBillingFields}
                />
              </div>
            ) : null}

            {/* Motivo do Bloqueio - Apenas para bloqueios */}
            {reservationAction === "blocked" && (
              <div className="col-span-2">
                <Label htmlFor="block_reason">Motivo do Bloqueio *</Label>
                <Textarea
                  id="block_reason"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  placeholder="Ex: Manutenção, Limpeza, Reforma, etc."
                  rows={3}
                  required
                />
              </div>
            )}

            {/* Data de Expiração - Apenas para pré-reservas */}
            {reservationAction === "preregistration" && (
              <div className="col-span-2 grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="expiration_date">Data de Expiração *</Label>
                  <Input
                    id="expiration_date"
                    type="date"
                    value={expirationDate}
                    onChange={(e) => setExpirationDate(e.target.value)}
                    min={(() => {
                      // Usar data de hoje no timezone local para permitir seleção de hoje
                      const today = new Date();
                      const year = today.getFullYear();
                      const month = String(today.getMonth() + 1).padStart(2, '0');
                      const day = String(today.getDate()).padStart(2, '0');
                      return `${year}-${month}-${day}`;
                    })()}
                    required
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="expiration_time">Hora de Expiração *</Label>
                  <Input
                    id="expiration_time"
                    type="time"
                    value={expirationTime || "23:59"}
                    onChange={(e) => {
                      const value = e.target.value;
                      setExpirationTime(value || "23:59");
                    }}
                    required
                    className="mt-1"
                    onBlur={(e) => {
                      // Garantir que sempre tenha um valor válido
                      if (!e.target.value || e.target.value.trim() === "") {
                        setExpirationTime("23:59");
                      }
                    }}
                  />
                </div>
              </div>
            )}

            {/* Taxas / Consumo - apenas para reservas existentes */}
            {viewReservationId && !isEditMode && (
              <div className="col-span-2">
                <Label className="text-base font-semibold mb-3 block">Taxas / Consumo</Label>
                <div className="space-y-2 border rounded-lg p-4 bg-slate-50">
                  {scopedServiceFeesForQuote.map((fee: any) => {
                      const existingFee = reservationServiceFees.find(
                        (rsf: any) => rsf.service_fees?.id === fee.id || rsf.service_fee_id === fee.id
                      );
                      const feeAmount = existingFee 
                        ? Number(existingFee.amount || 0) * Number(existingFee.quantity || 1)
                        : 0;

                      return (
                        <div
                          key={fee.id}
                          className="flex items-center justify-between p-3 border rounded-lg bg-white hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex-1">
                            <div className="font-medium text-sm">{displayServiceFeeName(fee)}</div>
                            {existingFee && (
                              <div className="text-xs text-muted-foreground mt-1">
                                Qtd: {existingFee.quantity} × {formatCurrency(existingFee.amount || 0)}
                                {existingFee.notes && ` - ${existingFee.notes}`}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="text-right min-w-[100px]">
                              <div className="font-semibold">
                                {formatCurrency(feeAmount)}
                              </div>
                            </div>
                            {existingFee ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    openServiceFeeDialog(fee, {
                                      id: existingFee.id,
                                      amount: existingFee.amount || 0,
                                      quantity: existingFee.quantity || 1,
                                      notes: existingFee.notes,
                                    })
                                  }
                                  title="Editar taxa"
                                  className="h-8 w-8 p-0"
                                >
                                  <Edit2 className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={async () => {
                                    if (confirm(`Remover a taxa "${fee.name}"?`)) {
                                      try {
                                        await removeServiceFee(existingFee.id);
                                      } catch (error) {
                                        console.error(error);
                                      }
                                    }
                                  }}
                                  title="Remover taxa"
                                  className="h-8 w-8 p-0 text-destructive hover:text-destructive"
                                >
                                  <X className="h-4 w-4" />
                                </Button>
                              </div>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => openServiceFeeDialog(fee, null)}
                                title="Adicionar taxa"
                                className="h-8 w-8 p-0"
                              >
                                <Plus className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Observações */}
            <div className="col-span-2">
              <Label htmlFor="notes">Observações</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) =>
                  setFormData({ ...formData, notes: e.target.value })
                }
                rows={3}
                placeholder={reservationAction === "blocked" ? "Observações adicionais sobre o bloqueio" : "Observações sobre a reserva"}
                disabled={viewReservationId && !isEditMode}
              />
            </div>
          </div>

          {/* Resumo de Valores - apenas para reservas existentes */}
          {viewReservationId && !isEditMode && currentReservation && (
            <div className="space-y-4 border-t pt-4">
              <div className="grid grid-cols-3 gap-4 p-4 bg-slate-50 rounded-lg">
                <div>
                  <div className="text-sm text-muted-foreground mb-1">Valor Total</div>
                  <div className="text-lg font-bold text-blue-600">
                    {formatCurrency(totalWithFees)}
                  </div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground mb-1">Valor Pago</div>
                  <div className="text-lg font-bold text-orange-600">
                    {formatCurrency(currentReservation.paid_amount || 0)}
                  </div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground mb-1">Valor Restante</div>
                  <div className="text-lg font-bold text-red-600">
                    {formatCurrency(Math.max(0, totalWithFees - (currentReservation.paid_amount || 0)))}
                  </div>
                </div>
              </div>
              <ReservationPaymentShareActions
                reservationId={viewReservationId}
                establishmentId={String(currentReservation.establishment_id || getSelectedEstablishmentId() || "")}
                totalAmount={totalWithFees}
                paidAmount={Number(currentReservation.paid_amount || 0)}
                reservationStatus={currentReservation.status}
                reservationCode={currentReservation.reservation_code}
                guestPhone={
                  currentReservation.guest?.phone ||
                  currentReservation.financial_responsible?.phone ||
                  guestData.phone ||
                  financialResponsibleData.phone ||
                  null
                }
              />
            </div>
          )}

          <div className="flex justify-between gap-2">
            {/* Botão Lançar Pagamento - apenas para reservas existentes */}
            {viewReservationId && currentReservation && (
            <Button
              type="button"
              variant="outline"
                onClick={() => {
                  setPaymentModalOpen(true);
                }}
                className="gap-2"
            >
                <DollarSign className="h-4 w-4" />
                Lançar Pagamento
            </Button>
            )}
            
            <div className="flex gap-2 ml-auto">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (viewReservationId && isEditMode) {
                  // Se estava editando, voltar para visualização
                  setIsEditMode(false);
                } else {
                  // Senão, fechar dialog
                  onOpenChange(false);
                }
              }}
            >
              {viewReservationId && isEditMode ? "Cancelar Edição" : "Fechar"}
            </Button>
            
            {/* Botão submit só aparece em modo de edição ou nova reserva */}
            {(!viewReservationId || isEditMode) && (
            <Button
              type="submit"
              disabled={loading || isCreating || isUpdating}
            >
              {loading || isCreating || isUpdating ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Salvando...
                </>
              ) : viewReservationId ? (
                  "Salvar Alterações"
              ) : (
                "Criar Reserva"
              )}
            </Button>
            )}
            </div>
          </div>
        </form>

      {/* Modal de Cancelamento */}
      {viewReservationId && (
        <CancelReservationDialog
          open={cancelDialogOpen}
          onOpenChange={(open) => {
            setCancelDialogOpen(open);
          }}
          reservationId={viewReservationId}
          reservationCode={currentReservation?.reservation_code}
          paidAmount={currentReservation?.paid_amount || 0}
          hasPayments={(currentReservation?.paid_amount || 0) > 0}
          onConfirm={handleConfirmCancel}
        />
      )}

      {/* Modal de Adicionar/Editar Taxa */}
      {selectedServiceFee && viewReservationId && (
        <AddServiceFeeDialog
          open={addServiceFeeDialogOpen}
          onOpenChange={(open) => {
            setAddServiceFeeDialogOpen(open);
            if (!open) {
              setSelectedServiceFee(null);
              setEditingServiceFee(null);
              setServiceFeeSuggest(null);
            }
          }}
          serviceFee={selectedServiceFee}
          reservationId={viewReservationId}
          existingFee={editingServiceFee || undefined}
          suggestedAmount={serviceFeeSuggest?.amount}
          suggestedQuantity={serviceFeeSuggest?.quantity}
          quantityHint={serviceFeeSuggest?.quantityHint}
          onConfirm={async (data) => {
            try {
              if (editingServiceFee) {
                await updateServiceFee({
                  id: editingServiceFee.id,
                  ...data,
                });
              } else {
                await addServiceFee({
                  reservation_id: reservationId,
                  ...data,
                });
              }
              setAddServiceFeeDialogOpen(false);
              setSelectedServiceFee(null);
              setEditingServiceFee(null);
            } catch (error) {
              console.error(error);
            }
          }}
          isSubmitting={isAddingServiceFee || isUpdatingServiceFee}
        />
      )}

      {/* Alerta para data no passado */}
      <AlertDialog open={showPastDateAlert} onOpenChange={setShowPastDateAlert}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <div className="flex items-center gap-3 mb-2">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-amber-100">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
              </div>
              <AlertDialogTitle className="text-lg font-semibold">
                Atenção: Data de Check-in no Passado
              </AlertDialogTitle>
            </div>
            <AlertDialogDescription className="text-base pt-2">
              Você está tentando criar uma reserva com data de check-in no passado ({pendingReservationData?.checkin_date ? format(new Date(pendingReservationData.checkin_date), "dd/MM/yyyy", { locale: ptBR }) : ""}).
              <br /><br />
              Deseja continuar mesmo assim? Esta ação pode ser útil para registrar reservas retroativas ou ajustes de histórico.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setShowPastDateAlert(false);
              setPendingReservationData(null);
            }}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!pendingReservationData) {
                  setShowPastDateAlert(false);
                  return;
                }

                try {
                  setLoading(true);
                  
                  // Remover campos auxiliares antes de criar, mas preservar expirationDate se for pré-reserva
                  const { hasFinancialResponsible, financialClientId, guestId, guestData, financialResponsibleData, isBlocked, isPreReservation, expirationDate, blockReason, ...cleanReservationData } = pendingReservationData;

                  // Se for pré-reserva, incluir expirationDate no cleanReservationData
                  if (isPreReservation && expirationDate) {
                    cleanReservationData.expiration_date = expirationDate;
                  }

                  // Limpar campos opcionais que podem estar como string vazia
                  if (cleanReservationData.pricing_plan_id === "" || !cleanReservationData.pricing_plan_id) {
                    cleanReservationData.pricing_plan_id = null;
                  }
                  if (cleanReservationData.notes === "" || !cleanReservationData.notes) {
                    cleanReservationData.notes = null;
                  }
                  if (cleanReservationData.guest_name === "" || !cleanReservationData.guest_name) {
                    cleanReservationData.guest_name = null;
                  }
                  if (cleanReservationData.checkin_time === "" || !cleanReservationData.checkin_time) {
                    cleanReservationData.checkin_time = null;
                  }
                  if (cleanReservationData.checkout_time === "" || !cleanReservationData.checkout_time) {
                    cleanReservationData.checkout_time = null;
                  }
                  
                  const createdPast = await createReservation({
                    ...cleanReservationData,
                    skipPreCreateAvailabilityCheck: Boolean(cleanReservationData.room_id),
                  });
                  if (createdPast?.id) {
                    await persistReservationBillingMeta(createdPast.id);
                    await persistCleaningFeeIfNeeded(createdPast.id);
                    await persistParkingIfNeeded(createdPast);
                  }

                  // Limpar formulário
                  const defaultCheckinTime = hotelSettings?.checkin_time 
                    ? hotelSettings.checkin_time.substring(0, 5) 
                    : "14:00";
                  const defaultCheckoutTime = hotelSettings?.checkout_time 
                    ? hotelSettings.checkout_time.substring(0, 5) 
                    : "12:00";
                  
                  setFormData({
                    client_id: "",
                    category_id: "",
                    room_id: "",
                    checkin_date: "",
                    checkout_date: "",
                    checkin_time: defaultCheckinTime,
                    checkout_time: defaultCheckoutTime,
                    adults: 1,
                    children: 0,
                    channel: "direct",
                    notes: "",
                  });
                  setClientData({
                    full_name: "",
                    email: "",
                    phone: "",
                    document_number: "",
                    document_type: "CPF",
                  });
                  setCreateNewClient(false);
                  setPromotionCode("");
                  setReservationAction(null);
                  setExpirationDate("");
                  setExpirationTime("23:59");
                  setBlockReason("");

                  queryClient.invalidateQueries({ queryKey: ["clients"] });
                  onSuccess();
                  onOpenChange(false);
                } catch (error: any) {
                  toast.error(error.message || "Erro ao salvar reserva");
                } finally {
                  setLoading(false);
                  setShowPastDateAlert(false);
                  setPendingReservationData(null);
                }
              }}
              className="bg-amber-600 hover:bg-amber-700"
            >
              Continuar Mesmo Assim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </DialogContent>
    </Dialog>

    <ReservationPaymentModal
      open={paymentModalOpen}
      onOpenChange={setPaymentModalOpen}
      reservation={currentReservation}
      onSuccess={() => {
        queryClient.invalidateQueries({ queryKey: ["reservations"] });
        onSuccess();
        if (viewReservationId) {
          supabase
            .from("reservations")
            .select(`
              *, 
              financial_responsible:clients!client_id(full_name),
              guest:clients!guest_id(full_name),
              rooms(room_number)
            `)
            .eq("id", reservationId)
            .single()
            .then(({ data }) => {
              if (data) {
                setCurrentReservation({
                  ...data,
                  guest_name: data.guest?.full_name || data.financial_responsible?.full_name,
                });
              }
            });
        }
      }}
    />
    </>
  );
};

export default ReservationDialog;

