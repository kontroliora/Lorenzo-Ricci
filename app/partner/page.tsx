import Link from "next/link";
import { redirect } from "next/navigation";
import { partnerOrLogin } from "./session";
import { PartnerLogout } from "./PartnerLogout";
import { ShipToday } from "@/components/ship/ShipToday";
import { CallCarts } from "@/components/carts/CallCarts";
import type { CallCartView } from "@/lib/call-carts";
import {
  partnerShipList, partnerShipCreate, partnerShipSetOffice, partnerShipManual, partnerShipOffices, partnerShipPrint, partnerShipHandOver, partnerShipSaveSender,
  partnerCallCarts, partnerCallCart,
} from "./ship-actions";

export const dynamic = "force-dynamic";

// /partner = "За пращане днес" (owner, 01.12.2026): the partner's women's-jewellery parcels, three big buttons, nothing else.
// His full list with marks moved to /partner/poruchki; an old link with ?order=LR-... (e-mail, bell) goes straight there.
export default async function PartnerPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { order } = await searchParams;
  if (order) redirect(`/partner/poruchki?order=${encodeURIComponent(order)}`);
  await partnerOrLogin();
  const initial = await partnerShipList();
  let carts: CallCartView[] = [];
  try { carts = await partnerCallCarts(); } catch (e) { console.error("[partner] carts unavailable:", e instanceof Error ? e.message : e); }
  const api = {
    list: partnerShipList, create: partnerShipCreate, setOffice: partnerShipSetOffice, manual: partnerShipManual, offices: partnerShipOffices,
    print: partnerShipPrint, handOver: partnerShipHandOver, saveSender: partnerShipSaveSender,
  };
  return (
    <>
      <header className="bg-[#0a0e1f] text-white">
        <div className="max-w-[640px] mx-auto px-4 py-3 flex items-center justify-between">
          <p className="tracking-[0.2em] uppercase text-[15px]" style={{ fontFamily: "Georgia, serif" }}>Lorenzo Ricci</p>
          <PartnerLogout />
        </div>
      </header>
      <ShipToday api={api} initial={initial} footer={
        <p className="text-center mt-10">
          <Link href="/partner/poruchki" className="text-[16px] underline text-[#0a0e1f]">Всички поръчки, колички и бижута</Link>
        </p>
      } />
      <CallCarts api={{ list: partnerCallCarts, call: partnerCallCart }} initial={carts} />
    </>
  );
}
