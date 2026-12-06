"use client";
import { usePromo } from "@/components/promo/PromoProvider";
import { promoBadge } from "@/lib/promo-phases";

// Small client pieces for server-rendered places (lib/promo-phases.ts).

/** The sale label now ("Последна разпродажба"); `fallback` = what the server had. */
export function PromoSaleLabel({ fallback }: { fallback: string }) {
  return <>{usePromo().saleLabel ?? fallback}</>;
}

/** Hook for client components: the product badge - "Последни бройки" on every product ("Изчерпан" stays). */
export function usePromoBadge(badge: string | undefined): string {
  return promoBadge(badge);
}
