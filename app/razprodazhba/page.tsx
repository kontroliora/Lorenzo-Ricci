import type { Metadata } from "next";
import { products } from "@/lib/products";
import { getPriceOverrides, applyOverrides } from "@/lib/price-overrides";
import { getSoldOutSlugs } from "@/lib/sold-out";
import { isCollectionSlug, collectionRank } from "@/lib/new-collection";
import { ProductCard } from "@/components/product/ProductCard";
import { LAST_SALE } from "@/lib/promo-phases";
import type { Product } from "@/lib/types";

export const metadata: Metadata = {
  title: "Разпродажба",
  description: "Последна разпродажба на Lorenzo Ricci. Последните бройки бижута, часовници и изделия от крокодилска кожа.",
};

// Rebuilt hourly like the home page; a sell-out (STOCK_TAG, lib/stock-pages.ts) or a price change rebuilds it at once.
export const revalidate = 3600;

// The last sale (owner, 06.12.2026): every collection on the shelf, grouped by category, women's jewellery first. Only products
// that can be bought now: the catalogue's own switch and the live stock (wallet_inventory, lib/sold-out.ts) - stock 0 is left out.
// Prices are the shop's own (catalogue + panel overrides), exactly as on every other page.
const GROUPS: { id: string; title: string; match: (p: Product) => boolean }[] = [
  { id: "damski-bizhuta", title: "Дамски бижута", match: (p) => isCollectionSlug(p.slug) },
  { id: "chasovnici", title: "Часовници", match: (p) => p.category === "watches" },
  { id: "mazhki-bizhuta", title: "Мъжки бижута", match: (p) => p.category === "jewellery" && !isCollectionSlug(p.slug) },
  { id: "portfeyli", title: "Портфейли", match: (p) => p.category === "wallets" },
  { id: "kartodarzhateli", title: "Картодържатели", match: (p) => p.category === "cardholders" },
  { id: "chanti", title: "Чанти", match: (p) => p.category === "bags" },
];

export default async function LastSalePage() {
  const [overrides, soldOut] = await Promise.all([getPriceOverrides(), getSoldOutSlugs()]);
  const off = new Set(soldOut);
  const buyable = applyOverrides(products, overrides).filter((p) => p.inStock && !off.has(p.slug));
  const groups = GROUPS.map((g) => {
    const list = buyable.filter(g.match);
    if (g.id === "damski-bizhuta") list.sort((a, b) => collectionRank(a.slug) - collectionRank(b.slug));
    return { ...g, list };
  }).filter((g) => g.list.length > 0);

  return (
    <div className="min-h-screen pt-[116px] pb-24">
      <div className="relative py-20 sm:py-28 px-5 sm:px-8 text-center bg-black">
        <p className="font-sans text-[10px] font-light tracking-[0.32em] uppercase text-white/60 mb-5">{LAST_SALE.eyebrow}</p>
        <h1 className="font-serif text-display-lg text-white mb-5 [text-wrap:balance]">{LAST_SALE.title}</h1>
        <div className="w-10 h-px bg-white/40 mx-auto my-5" />
        {LAST_SALE.subtitle && (
          <p className="font-sans text-sm font-light text-white/80 max-w-xl mx-auto leading-relaxed tracking-wide [text-wrap:balance]">
            {LAST_SALE.subtitle}
          </p>
        )}
        {groups.length > 1 && (
          <nav aria-label="Категории" className="mt-8 flex flex-wrap justify-center gap-x-5 gap-y-2">
            {groups.map((g) => (
              <a key={g.id} href={`#${g.id}`} className="font-sans text-[11px] tracking-[0.18em] uppercase text-white/70 hover:text-white underline-offset-4 hover:underline py-1">
                {g.title}
              </a>
            ))}
          </nav>
        )}
      </div>
      <div className="max-w-7xl mx-auto px-5 sm:px-8">
        {groups.map((g, gi) => (
          <section key={g.id} id={g.id} className="mt-14 scroll-mt-[130px]" data-testid={`sale-group-${g.id}`}>
            <h2 className="font-serif text-2xl sm:text-3xl text-navy mb-6 sm:mb-8">{g.title}</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-8">
              {g.list.map((p, i) => (
                <div key={p.slug} data-slug={p.slug}>
                  <ProductCard product={p} priority={gi === 0 && i < 2} />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
