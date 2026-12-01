import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import { deividInMainPanel, PANEL_LOGIN } from "@/lib/partner/main-panel";

export const metadata: Metadata = {
  title: "Партньор - Lorenzo Ricci",
  robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0a0e1f" };

export const dynamic = "force-dynamic";

// Деивид works in the owner's panel once his account there exists (owner, 02.12.2026, lib/partner/main-panel.ts): every old /partner
// page (the sign-in too) then sends him to the panel's sign-in. The old panel stays in the code until it is removed.
export default async function PartnerLayout({ children }: { children: React.ReactNode }) {
  if (await deividInMainPanel()) redirect(PANEL_LOGIN);
  return <div className="min-h-screen bg-[#f5f0e8] text-[#0a0e1f] font-sans">{children}</div>;
}
