import type { Metadata } from "next";
import { HealthBar } from "@/components/admin/HealthBar";
import { VersionWatch } from "@/components/admin/VersionWatch";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { VIEW_AS_NAME, VIEW_AS_PATH } from "@/lib/view-as";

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
  // "Виж като Коко / Деивид" (owner, 10.12.2026; lib/view-as.ts): a bar on top while the owner previews their panel, read-only
  const other = me?.viewAs === "koko" ? { as: "deivid", name: VIEW_AS_NAME.womens_jewelry } : { as: "koko", name: VIEW_AS_NAME.koko };
  return <>
    {me?.viewAs && (
      <div className="sticky top-0 z-50 bg-amber-400 text-black font-sans text-[13px] px-4 py-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <span><b>Гледаш като {VIEW_AS_NAME[me.viewAs]}</b> · само преглед, бутоните не променят нищо</span>
        <a href={`${VIEW_AS_PATH}?as=${other.as}`} className="underline underline-offset-2">Виж като {other.name}</a>
        <a href={`${VIEW_AS_PATH}?as=off`} className="font-semibold bg-black text-amber-300 rounded px-3 py-1">Изход от прегледа</a>
      </div>
    )}
    {me && <VersionWatch autoReload={me.role !== "owner" && !me.viewAs} />}<HealthBar />{children}
  </>;
}
