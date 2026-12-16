"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { RESULTS_PATHS } from "./ResultsNav";
import { StaffTasks } from "./StaffTasks";

const TABS: { href: string; label: string; match?: string[] }[] = [
  { href: "/lr-panel-v8m3q/inventory", label: "Инвентар" },
  { href: "/lr-panel-v8m3q/orders",    label: "Поръчки" },
  { href: "/lr-panel-v8m3q/reviews",   label: "Ревюта" },
];

// Owner-only tabs. Hidden from the employee — each page also re-checks
// server-side, so hiding the tab is UX, not the security boundary.
// Оборот · Трафик · ROAS are ONE tab (owner, 21.11.2026): the tab opens Оборот and the
// three switch between each other inside the page (components/admin/ResultsNav.tsx), so the
// nav stays short. `match` keeps the tab highlighted on all three routes.
const OWNER_TABS: { href: string; label: string; match?: string[] }[] = [
  { href: "/lr-panel-v8m3q/revenue", label: "Оборот · Трафик · ROAS", match: RESULTS_PATHS },
  { href: "/lr-panel-v8m3q/waitlist", label: "Международни" },
  { href: "/lr-panel-v8m3q/partner", label: "Партньор" },
  { href: "/lr-panel-v8m3q/orders/confirm-emails", label: "Имейл потвърждения" },
  { href: "/lr-panel-v8m3q/pratki", label: "Проблеми с пратките" },
];

// Коко / Деивид: only Поръчки ("За пращане днес" is its "За изпълнение" status since 02.12.2026)
const STAFF_TABS: { href: string; label: string; match?: string[] }[] = [
  { href: "/lr-panel-v8m3q/orders", label: "Поръчки" },
];

/**
 * Primary admin navigation — big, tappable tabs shown on every panel page.
 * Distinct from the public storefront menu.
 */
export function AdminNav({ role: serverRole }: { role?: string } = {}) {
  const pathname = usePathname() ?? "";
  const [owner, setOwner] = useState(serverRole === "owner");

  const [role, setRole] = useState<string>(serverRole ?? "employee");

  useEffect(() => {
    if (serverRole) return;
    // admin_users self-read RLS returns only the caller's own role row.
    createClient()
      .from("admin_users")
      .select("role")
      .maybeSingle()
      .then(({ data }) => {
        const r = (data as { role?: string } | null)?.role ?? "employee";
        setRole(r);
        setOwner(r === "owner");
      });
  }, [serverRole]);

  // fulfillment (Коко, Деивид): only Поръчки (owner, 02.12.2026); the middleware enforces it on the server
  const tabs = role === "fulfillment" ? STAFF_TABS : owner ? [...TABS, ...OWNER_TABS] : TABS;

  // Narrow screens: the row scrolls (scrollbar hidden); a fade on the right while more tabs are out of view.
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const update = () => setMore(el.scrollWidth - el.scrollLeft - el.clientWidth > 4);
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { el.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [tabs.length]);

  return (
    <>
    <nav className="border-b border-white/10 bg-[#0a0e1f] sticky top-0 z-30">
      <div className="relative max-w-5xl mx-auto">
      <div ref={row} className="px-2 sm:px-6 flex items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => {
          const active = (t.match ?? [t.href]).some((h) => pathname.startsWith(h));
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`flex-1 sm:flex-none text-center whitespace-nowrap px-6 xl:px-4 py-4 font-sans text-sm sm:text-[13px] font-medium tracking-[0.14em] xl:tracking-[0.1em] uppercase transition-colors border-b-2 ${
                active
                  ? "text-white border-white bg-white/[0.04]"
                  : "text-white/40 border-transparent hover:text-white/80 hover:bg-white/[0.02]"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
        {/* "Виж като" (owner, 10.12.2026; lib/view-as.ts): open the panel exactly as Коко / Деивид see it, read-only */}
        {owner && role !== "fulfillment" && (
          <div className="ml-auto flex items-center gap-1 pl-3 pr-8 sm:pr-2 shrink-0 font-sans text-[11px] tracking-[0.08em] uppercase text-white/35 whitespace-nowrap">
            <span>Виж като</span>
            <a href="/lr-panel-v8m3q/view-as?as=koko" className="px-2 py-1 rounded border border-white/15 text-white/70 hover:text-white hover:border-white/40">Коко</a>
            <a href="/lr-panel-v8m3q/view-as?as=deivid" className="px-2 py-1 rounded border border-white/15 text-white/70 hover:text-white hover:border-white/40">Деивид</a>
          </div>
        )}
      </div>
      <div aria-hidden className={`pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#0a0e1f] to-transparent transition-opacity ${more ? "opacity-100" : "opacity-0"}`} />
      </div>
    </nav>
    {/* "Задачи за теб" right under the menu (05.12.2026), collapsed to one thin bar; it loads nothing for other roles */}
    {owner && <StaffTasks />}{/* Коко / Деивид: the short line on top of the orders board (OrdersBoard.tsx), owner 08.12.2026 */}
    </>
  );
}
