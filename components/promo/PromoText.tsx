"use client";
import { usePromo } from "@/components/promo/PromoProvider";
import { promoBadge } from "@/lib/promo-phases";

// Small client pieces for server-rendered places, so they follow the promo phase in the browser too (lib/promo-phases.ts).

/** The sale label now ("Кибер седмица", "Черен петък · финал", ...); `fallback` = what the server had. */
export function PromoSaleLabel({ fallback }: { fallback: string }) {
  return <>{usePromo().saleLabel ?? fallback}</>;
}

/** Hook for client components: the catalogue badge as shown now ("ЧЕРЕН ПЕТЪК" follows the phase; others unchanged). */
export function usePromoBadge(badge: string | undefined): string | null {
  const { promo, saleLabel } = usePromo();
  return badge ? promoBadge(badge, promo, saleLabel) : null;
}
