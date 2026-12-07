import type { Metadata } from "next";
import { redirectIfCollectionOff } from "@/lib/storefront-guard";
import { getSoldOutSlugs } from "@/lib/sold-out";
import { soldOutLast } from "@/lib/sold-out-order";
import { products } from "@/lib/products";
import { ProductCard } from "@/components/product/ProductCard";
import { getPriceOverrides, applyOverrides } from "@/lib/price-overrides";
import { LISTING_CARD_SIZES } from "@/lib/image-loader";

export const metadata: Metadata = {
  title: "Кожени изделия",
  description:
    "Lorenzo Ricci кожени изделия - портфейли за пари и за карти от 100% крокодилска кожа Crocodylus Siamensis. CITES сертифициран произход. Ръчна изработка.",
};

// Durable price overrides (supabase/product_price_overrides.sql, read via
// lib/price-overrides.ts) — page stays statically generated; the admin discount
// route calls revalidatePath("/leather-goods") on every write.

// Sold-out products are listed last (lib/sold-out-order.ts). Rebuilt hourly; a sell-out (lib/stock-pages.ts), a price
// change (admin discount route) and a campaign phase switch (/api/cron/campaign-phase) rebuild it at once.
export const revalidate = 3600;

export default async function LeatherGoodsPage() {
  redirectIfCollectionOff("leather"); // hidden collection (lib/storefront.ts)
  const overrides = await getPriceOverrides();
  const catalog = applyOverrides(products, overrides);
  const soldOut = new Set(await getSoldOutSlugs());
  const last = <T extends { slug: string }>(l: T[]) => soldOutLast(l, (s) => soldOut.has(s));
  const wallets     = last(catalog.filter((p) => p.category === "wallets"));
  const cardholders = last(catalog.filter((p) => p.category === "cardholders"));
  const bags        = last(catalog.filter((p) => p.category === "bags"));

  return (
    <div className="min-h-screen pt-[116px] pb-24">

      {/* Hero */}
      <div className="relative py-24 sm:py-32 px-5 sm:px-8 text-center overflow-hidden bg-charcoal-deep border-b border-white/5">
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              "repeating-linear-gradient(0deg, transparent, transparent 40px, rgba(255,255,255,1) 40px, rgba(255,255,255,1) 41px), repeating-linear-gradient(90deg, transparent, transparent 40px, rgba(255,255,255,1) 40px, rgba(255,255,255,1) 41px)",
          }}
        />
        <div className="relative z-10">
          <p className="font-sans text-[10px] font-light tracking-[0.32em] uppercase text-white/40 mb-5">
            Crocodylus Siamensis
          </p>
          <h1 className="font-serif text-display-lg text-white mb-5">Кожени изделия</h1>
          <div className="w-10 h-px bg-white/20 mx-auto my-5" />
          <p className="font-sans text-xs font-light text-white/45 max-w-md mx-auto leading-relaxed tracking-widest uppercase">
            100% Крокодилска Кожа · CITES Сертифициран · Ръчна Изработка
          </p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-5 sm:px-8">

        {/* ── Wallets ─────────────────────────────────────────── */}
        <div className="mt-20">
          <div className="flex items-center gap-5 mb-10">
            <div>
              <p className="section-tag mb-1">Колекция</p>
              <h2 className="font-serif text-display-sm text-charcoal">Портфейли</h2>
            </div>
            <div className="flex-1 h-px bg-border" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-10">
            {wallets.map((w) => (
              <ProductCard key={w.id} product={w} sizes={LISTING_CARD_SIZES} />
            ))}
          </div>
        </div>

        {/* ── Cardholders ── (#kardholdari: the home page's 1+1 banner links here) */}
        <div id="kardholdari" className="mt-20 scroll-mt-32">
          <div className="flex items-center gap-5 mb-10">
            <div>
              <p className="section-tag mb-1">Колекция</p>
              <h2 className="font-serif text-display-sm text-charcoal">Портфейли за карти</h2>
            </div>
            <div className="flex-1 h-px bg-border" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
            {cardholders.map((c) => (
              <ProductCard key={c.id} product={c} sizes={LISTING_CARD_SIZES} />
            ))}
          </div>
        </div>

        {/* ── Bags ─────────────────────────────────────────────── */}
        {bags.length > 0 && (
          <div className="mt-20">
            <div className="flex items-center gap-5 mb-10">
              <div>
                <p className="section-tag mb-1">Колекция</p>
                <h2 className="font-serif text-display-sm text-charcoal">Чанти</h2>
              </div>
              <div className="flex-1 h-px bg-border" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-10">
              {bags.map((b) => (
                <ProductCard key={b.id} product={b} sizes={LISTING_CARD_SIZES} />
              ))}
            </div>
          </div>
        )}

        {/* ── Certificate strip ────────────────────────────────── */}
        {/* Page-wide strip under products of different species (Milano Avorio is a Nile
            crocodile): no species, no permit number - each product's specs carry its
            own. No "Луксозна Опаковка" column: not every item ships in a gift box. */}
        <div className="mt-24 grid grid-cols-1 sm:grid-cols-3 gap-0 border border-border">
          {[
            { title: "100% Крокодилска Кожа",  sub: "Естествен релеф и текстура" },
            { title: "CITES Сертифициран",       sub: "Документиран и легален произход" },
            { title: "Ръчна Изработка",          sub: "Всяко изделие е уникално" },
          ].map(({ title, sub }, i, all) => (
            <div
              key={title}
              // Dividers between items only - the outer border already frames the last one.
              className={`px-8 py-8 flex flex-col gap-2 border-border ${i < all.length - 1 ? "border-b sm:border-b-0 sm:border-r" : ""}`}
            >
              <div className="w-4 h-px bg-navy/40 mb-1" />
              <p className="font-sans text-[11px] font-medium tracking-[0.18em] uppercase text-charcoal">{title}</p>
              <p className="font-sans text-[10px] font-light text-ink-faint tracking-wide">{sub}</p>
            </div>
          ))}
        </div>

        {/* ── FAQ ──────────────────────────────────────────────── */}
        <div className="mt-16 mb-4">
          <div className="flex items-center gap-4 mb-10">
            <div className="w-4 h-px bg-navy/30" />
            <p className="font-sans text-[10px] font-medium tracking-[0.26em] uppercase text-navy">
              Често задавани въпроси
            </p>
            <div className="flex-1 h-px bg-border" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-16 gap-y-10">
            {[
              {
                q: "От каква кожа са изработени продуктите?",
                // Page-wide answer: products here are of different species, so no species
                // or permit number - both are in each product's own specs.
                a: "100% естествена крокодилска кожа. Видът е посочен в спецификациите на всеки продукт, а произходът е документиран със CITES сертификат.",
              },
              {
                q: "Какво е CITES сертификат?",
                a: "Международен сертификат, гарантиращ законен и отговорен произход от лицензирана ферма. Получавате го физически с продукта.",
              },
              {
                q: "Всяко изделие уникално ли е?",
                a: "Да - ръчна изработка от майстор кожар. Естествената текстура на крокодилската кожа прави всяко изделие различно от останалите.",
              },
              {
                q: "Как да поддържам крокодилската кожа?",
                a: "Избягвайте влага и пряка слънчева светлина. Почиствайте с мека кърпа. Нанасяйте крем за екзотична кожа 1-2 пъти годишно.",
              },
            ].map(({ q, a }) => (
              <div key={q} className="border-t border-border pt-6">
                <p className="font-serif text-base text-charcoal mb-3">{q}</p>
                <p className="font-sans text-sm font-light text-ink-soft leading-relaxed tracking-wide">{a}</p>
              </div>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
}
