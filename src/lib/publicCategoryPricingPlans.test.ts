import { describe, expect, it } from "vitest";
import {
  listConfiguredPublicPlanIds,
  resolveCategoryPublicPlans,
  resolvePlanIdForCategorySelection,
} from "./publicCategoryPricingPlans";

const hotel = {
  public_pricing_plan_id: "legacy-balcao",
  public_pricing_plan_1_id: "plan-refundable",
  public_pricing_plan_1_title: "Reembolsável",
  public_pricing_plan_2_id: "plan-non-refundable",
  public_pricing_plan_2_title: "Não reembolsável",
};

describe("publicCategoryPricingPlans", () => {
  it("não usa public_pricing_plan_id ao resolver seleção", () => {
    const category = { public_pricing_plan_1_inherit: true, public_pricing_plan_2_inherit: true };
    expect(resolvePlanIdForCategorySelection(category, hotel, null)).toBe("plan-refundable");
    expect(resolvePlanIdForCategorySelection(category, hotel, undefined)).toBe("plan-refundable");
  });

  it("respeita override por categoria", () => {
    const category = {
      public_pricing_plan_1_inherit: false,
      public_pricing_plan_1_id: "cat-plan-a",
      public_pricing_plan_2_inherit: false,
      public_pricing_plan_2_id: "cat-plan-b",
    };
    const resolved = resolveCategoryPublicPlans(category, hotel);
    expect(resolved.plan1Id).toBe("cat-plan-a");
    expect(resolved.plan2Id).toBe("cat-plan-b");
    expect(listConfiguredPublicPlanIds(category, hotel)).toEqual(["cat-plan-a", "cat-plan-b"]);
  });
});