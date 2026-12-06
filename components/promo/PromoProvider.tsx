"use client";
import { createContext, useContext, type ReactNode } from "react";
import { resolvePromo, type ResolvedPromo } from "@/lib/promo-phases";
import { campaignLabel } from "@/lib/sale-campaign";

// The running promo for every client component (lib/promo-phases.ts: the last sale, no dates, no countdown). One provider in
// app/layout.tsx. Fixed texts, so server and client HTML always match.

interface PromoState {
  promo: ResolvedPromo;
  /** Sale label now (lib/promo-phases.ts via lib/sale-campaign.ts). */
  saleLabel: string | null;
}

const state: PromoState = { promo: resolvePromo(), saleLabel: campaignLabel() };
const PromoContext = createContext<PromoState>(state);

export function PromoProvider({ children }: { children: ReactNode }) {
  return <PromoContext.Provider value={state}>{children}</PromoContext.Provider>;
}

export const usePromo = () => useContext(PromoContext);
