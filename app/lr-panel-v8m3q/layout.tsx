import type { Metadata } from "next";
import { HealthBar } from "@/components/admin/HealthBar";
import { StaffTasks } from "@/components/admin/StaffTasks";
import { VersionWatch } from "@/components/admin/VersionWatch";
import { getAdminSession } from "@/lib/supabase/admin-db";

// The entire admin area must never be indexed by search engines.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    googleBot: { index: false, follow: false },
  },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Health bar on top of every panel page (owner only; hidden on the login screen).
  // New-version watch for everyone signed in: Коко / Деивид reload by themselves, the owner gets the red bar (VersionWatch).
  const me = await getAdminSession().catch(() => null);
  // "Задачи за теб" (owner, 03.12.2026): Коко / Деивид get their open tasks on top of every tab, above everything else.
  return <>{me && <VersionWatch autoReload={me.role !== "owner"} />}{me?.role === "fulfillment" && <StaffTasks />}<HealthBar />{children}</>;
}
