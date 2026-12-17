import { useMemo } from "react";
import { useSiteSettings } from "@/hooks/useSiteSettings";
import { isFeatureEnabledForEstablishment } from "@/lib/featureAccess";

/** Feature por empresa: habilita importação de config/reservas ao criar estabelecimento. */
export function useEstablishmentBootstrapImportFeature(companyId: string | null | undefined) {
  const { settings } = useSiteSettings();

  const enabled = useMemo(() => {
    return isFeatureEnabledForEstablishment(
      (settings?.features_enabled as Record<string, unknown> | undefined)?.establishment_bootstrap_import,
      companyId,
      true,
    );
  }, [settings?.features_enabled, companyId]);

  return { enabled, companyId: companyId || null };
}