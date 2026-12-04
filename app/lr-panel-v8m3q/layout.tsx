import type { Metadata } from "next";
import { HealthBar } from "@/components/admin/HealthBar";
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
  // "Задачи за теб" lives under the menu since 05.12.2026: components/admin/AdminNav.tsx renders StaffTasks right below the tabs.
  return <>{me && <VersionWatch autoReload={me.role !== "owner"} />}<HealthBar />{children}</>;
}
