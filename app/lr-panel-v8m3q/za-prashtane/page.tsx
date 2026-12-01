// "За пращане днес" (owner, 01.12.2026): Коко's only page (middleware sends the fulfillment role here and nowhere else).
// No board, no tabs, no search, no stats. The owner may open it too (?g=womens_jewelry shows Деивид's list, to check it).
import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { logout } from "../actions";
import { ShipToday } from "@/components/ship/ShipToday";
import type { ShipGroup } from "@/lib/ship-today";
import {
  adminShipList, adminShipCreate, adminShipSetOffice, adminShipOffices, adminShipPrint, adminShipHandOver, adminShipSaveSender,
} from "./actions";

export const dynamic = "force-dynamic";

export default async function ShipTodayPage({ searchParams }: { searchParams: Promise<{ g?: string }> }) {
  const session = await getAdminSession().catch(() => null);
  if (!session) redirect("/lr-panel-v8m3q/login");
  const asked: ShipGroup | undefined = session.role === "owner" && (await searchParams).g === "womens_jewelry" ? "womens_jewelry" : undefined;
  const initial = await adminShipList(asked);
  const api = {
    list: adminShipList.bind(null, asked),
    create: adminShipCreate.bind(null, asked),
    setOffice: adminShipSetOffice.bind(null, asked),
    offices: adminShipOffices,
    print: adminShipPrint.bind(null, asked),
    handOver: adminShipHandOver.bind(null, asked),
    saveSender: adminShipSaveSender.bind(null, asked),
  };
  return (
    <div className="min-h-screen bg-[#f5f0e8]">
      <header className="bg-[#0a0e1f] text-white">
        <div className="max-w-[640px] mx-auto px-4 py-3 flex items-center justify-between">
          <p className="tracking-[0.2em] uppercase text-[15px]" style={{ fontFamily: "Georgia, serif" }}>Lorenzo Ricci</p>
          <form action={logout}><button type="submit" className="text-[14px] text-white/70 py-2 pl-3">Изход</button></form>
        </div>
      </header>
      <ShipToday api={api} initial={initial} />
    </div>
  );
}
