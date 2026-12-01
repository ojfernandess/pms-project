export type HotelPublicPlanDefaults = {
  public_pricing_plan_id?: string | null;
  public_pricing_plan_1_id?: string | null;
  public_pricing_plan_1_title?: string | null;
  public_pricing_plan_2_id?: string | null;
  public_pricing_plan_2_title?: string | null;
};

export type RoomCategoryPublicPlanFields = {
  public_pricing_plan_1_inherit?: boolean | null;
  public_pricing_plan_1_id?: string | null;
  public_pricing_plan_1_title?: string | null;
  public_pricing_plan_2_inherit?: boolean | null;
  public_pricing_plan_2_id?: string | null;
  public_pricing_plan_2_title?: string | null;
};

export type ResolvedCategoryPublicPlans = {
  plan1Id: string | null;
  plan1Title: string | null;
  plan2Id: string | null;
  plan2Title: string | null;
};

function resolvePlanSlot(
  inherit: boolean | null | undefined,
  categoryId: string | null | undefined,
  categoryTitle: string | null | undefined,
  hotelId: string | null | undefined,
  hotelTitle: string | null | undefined,
): { id: string | null; title: string | null } {
  const usesEstablishmentDefault = inherit !== false;
  if (usesEstablishmentDefault) {
    return {
      id: hotelId ?? null,
      title: hotelTitle ?? null,
    };
  }
  return {
    id: categoryId ?? null,
    title: categoryTitle ?? null,
  };
}

/** Plano exibido na página pública: herda do estabelecimento ou usa override da categoria. */
export function resolveCategoryPublicPlans(
  category: RoomCategoryPublicPlanFields | null | undefined,
  hotel: HotelPublicPlanDefaults | null | undefined,
): ResolvedCategoryPublicPlans {
  const plan1 = resolvePlanSlot(
    category?.public_pricing_plan_1_inherit,
    category?.public_pricing_plan_1_id,
    category?.public_pricing_plan_1_title,
    hotel?.public_pricing_plan_1_id,
    hotel?.public_pricing_plan_1_title,
  );
  const plan2 = resolvePlanSlot(
    category?.public_pricing_plan_2_inherit,
    category?.public_pricing_plan_2_id,
    category?.public_pricing_plan_2_title,
    hotel?.public_pricing_plan_2_id,
    hotel?.public_pricing_plan_2_title,
  );

  return {
    plan1Id: plan1.id,
    plan1Title: plan1.title,
    plan2Id: plan2.id,
    plan2Title: plan2.title,
  };
}

export function categoryHasPublicPlans(
  category: RoomCategoryPublicPlanFields | null | undefined,
  hotel: HotelPublicPlanDefaults | null | undefined,
): boolean {
  const plans = resolveCategoryPublicPlans(category, hotel);
  return Boolean(plans.plan1Id || plans.plan2Id);
}

export function resolvePlanIdForCategorySelection(
  category: RoomCategoryPublicPlanFields | null | undefined,
  hotel: HotelPublicPlanDefaults | null | undefined,
  selectedPlan: "plan1" | "plan2" | null | undefined,
): string | null {
  const plans = resolveCategoryPublicPlans(category, hotel);
  if (selectedPlan === "plan1") return plans.plan1Id;
  if (selectedPlan === "plan2") return plans.plan2Id;
  // Não usar public_pricing_plan_id (uso interno/PMS); só slots configurados para exibição pública.
  return plans.plan1Id || plans.plan2Id || null;
}

/** IDs de planos efetivamente exibidos na página pública / motor (ordem: plano 1, plano 2). */
export function listConfiguredPublicPlanIds(
  category: RoomCategoryPublicPlanFields | null | undefined,
  hotel: HotelPublicPlanDefaults | null | undefined,
): string[] {
  const plans = resolveCategoryPublicPlans(category, hotel);
  const ids: string[] = [];
  if (plans.plan1Id) ids.push(plans.plan1Id);
  if (plans.plan2Id && plans.plan2Id !== plans.plan1Id) ids.push(plans.plan2Id);
  return ids;
}

export type PublicPlanDisplaySlot = {
  slot: "plan1" | "plan2";
  planId: string;
  title: string | null;
};

export function listPublicPlanDisplaySlots(
  category: RoomCategoryPublicPlanFields | null | undefined,
  hotel: HotelPublicPlanDefaults | null | undefined,
): PublicPlanDisplaySlot[] {
  const plans = resolveCategoryPublicPlans(category, hotel);
  const out: PublicPlanDisplaySlot[] = [];
  if (plans.plan1Id) {
    out.push({ slot: "plan1", planId: plans.plan1Id, title: plans.plan1Title });
  }
  if (plans.plan2Id && plans.plan2Id !== plans.plan1Id) {
    out.push({ slot: "plan2", planId: plans.plan2Id, title: plans.plan2Title });
  }
  return out;
}