import Link from "next/link";

// Инвентар: Наличности | История | Лист за преброяване (owner 12.12.2026). The middleware keeps Коко / Деивид out of all of /inventory;
// the history page checks owner / Павел itself as well.
export function InventoryTabs({ active }: { active: "stock" | "history" }) {
  const tab = (on: boolean) =>
    `px-4 py-2 text-[11px] font-sans tracking-[0.15em] uppercase border ${on ? "bg-white text-[#0a0e1f] border-white" : "border-white/15 text-white/55 hover:text-white hover:border-white/40"}`;
  return (
    <div className="flex flex-wrap gap-2 mb-8">
      <Link href="/lr-panel-v8m3q/inventory" className={tab(active === "stock")}>Наличности</Link>
      <Link href="/lr-panel-v8m3q/inventory/history" className={tab(active === "history")}>История</Link>
      <Link href="/lr-panel-v8m3q/prebroyavane" className={tab(false)}>Лист за преброяване ↗</Link>
    </div>
  );
}
