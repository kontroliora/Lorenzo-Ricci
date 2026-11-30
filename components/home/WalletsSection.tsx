"use client";
import { usePromoBadge } from "@/components/promo/PromoText";
import { Fragment } from "react";
import Image from "next/image";
import { soldOutLast } from "@/lib/sold-out-order";
import Link from "next/link";
import { useReveal } from "@/lib/useReveal";
import { getProductBySlug } from "@/lib/products";
import { useCountry } from "@/lib/country";
import { displayPrice } from "@/lib/price";
import { useGiftFor, useLeatherStock } from "@/lib/use-gifts";
import { giftDisplayName } from "@/lib/gifts";
import { lowStockCount, savingsEur, CARD_SAVINGS_CLASS, CARD_LOW_STOCK_CLASS, CARD_GIFT_CLASS } from "@/lib/home-card-hints";
import { bgShipsFree } from "@/lib/shipping-rules";
import { FreeShippingBadge, OnePlusOneLine, OnePlusOneBanner } from "@/components/product/PriceExtras";
import { opoGroupOf, opoPriceLineBg, cardholderOpo, opoPriceBg } from "@/lib/one-plus-one";

/** Home "Кожени изделия": the order of its rows, top to bottom. Clutches above the cardholders while the clutches are on
 *  promotion (17.11.2026 owner); when it ends, swap "clutches" and "cardholders" back. BG home only (RO: RoLeatherSection). */
export const LEATHER_ROW_ORDER = ["wallets", "clutches", "cardholders"] as const;
type LeatherRow = (typeof LEATHER_ROW_ORDER)[number];

type LeatherItem = { id: string; slug: string; name: string; sub: string; src: string };

const WALLETS: LeatherItem[] = [
  { id: "alabastro", slug: "wallet-alabastro",    name: 'Lorenzo Ricci "Alabastro"', sub: "Бял портфейл от крокодилска кожа",    src: `/Products/wallets/Alabastro/portfeil-alabastro-byal-krokodiilska-kozha.webp` },
  { id: "rubino",    slug: "wallet-rubino",       name: 'Lorenzo Ricci "Rubino"',    sub: "Червен портфейл от крокодилска кожа", src: `/Products/wallets/Rubino/portfeil-rubino-cherven-krokodiilska-kozha.webp` },
  { id: "smeraldo",  slug: "wallet-smeraldo",     name: 'Lorenzo Ricci "Smeraldo"',  sub: "Зелен портфейл от крокодилска кожа",  src: `/Products/wallets/Smeraldo/portfeil-smeraldo-zelen-krokodiilska-kozha.webp` },
];

const CARDHOLDERS: LeatherItem[] = [
  { id: "ambra",     slug: "cardholder-ambra",     name: 'Lorenzo Ricci "Ambra"',     sub: "Оранжев кардхолдър от крокодилска кожа", src: `/Products/wallets/Ambra/kardholder-ambra-oranjev-krokodiilska-kozha.webp` },
  { id: "bianco",    slug: "cardholder-bianco",    name: 'Lorenzo Ricci "Bianco"',    sub: "Бял кардхолдър от крокодилска кожа",     src: `/Products/wallets/Bianco/kardholder-bianco-byal-krokodiilska-kozha.webp` },
  { id: "valentina", slug: "cardholder-valentina", name: 'Lorenzo Ricci "Valentina"', sub: "Розов кардхолдър от крокодилска кожа",   src: `/Products/wallets/Valentina/kardholder-valentina-rozov-krokodiilska-kozha.webp` },
  { id: "zaffiro",   slug: "cardholder-zaffiro",   name: 'Lorenzo Ricci "Zaffiro"',   sub: "Тъмносин кардхолдър от крокодилска кожа",src: `/Products/wallets/Zaffiro/kardholder-zaffiro-sinen-krokodiilska-kozha.webp` },
  // 2026-09-27 batch (counts in wallet_inventory_restock_2026-09-27.sql).
  { id: "onice",     slug: "cardholder-onice",     name: 'Lorenzo Ricci "Onice"',     sub: "Черен кардхолдър от крокодилска кожа",      src: `/Products/wallets/Onice/kardholder-onice-cheren-krokodilska-kozha.webp` },
  { id: "giada",     slug: "cardholder-giada",     name: 'Lorenzo Ricci "Giada"',     sub: "Тъмнозелен кардхолдър от крокодилска кожа", src: `/Products/wallets/Giada/kardholder-giada-zelen-krokodilska-kozha.webp` },
  { id: "cremisi",   slug: "cardholder-cremisi",   name: 'Lorenzo Ricci "Cremisi"',   sub: "Червен кардхолдър от крокодилска кожа",     src: `/Products/wallets/Cremisi/kardholder-cremisi-cherven-krokodilska-kozha-v2.webp` },
  { id: "perla",     slug: "cardholder-perla",     name: 'Lorenzo Ricci "Perla"',     sub: "Сив кардхолдър от крокодилска кожа",        src: `/Products/wallets/Perla/kardholder-perla-siv-krokodilska-kozha.webp` },
  { id: "topazio",   slug: "cardholder-topazio",   name: 'Lorenzo Ricci "Topazio"',   sub: "Жълт кардхолдър от крокодилска кожа",       src: `/Products/wallets/Topazio/kardholder-topazio-zhalt-krokodilska-kozha.webp` },
  { id: "marina",    slug: "cardholder-marina",    name: 'Lorenzo Ricci "Marina"',    sub: "Син кардхолдър от крокодилска кожа",        src: `/Products/wallets/Marina/kardholder-marina-sin-krokodilska-kozha.webp` },
  { id: "panna",     slug: "cardholder-panna",     name: 'Lorenzo Ricci "Panna"',     sub: "Кремаво бял кардхолдър от крокодилска кожа", src: `/Products/wallets/Panna/kardholder-panna-kremavo-byal-krokodilska-kozha.webp` },
];

const CLUTCHES: LeatherItem[] = [
  { id: "torino",    slug: "clutch-torino",    name: 'Lorenzo Ricci "Torino"',    sub: "Черен вечерен клъч от крокодилска кожа",     src: `/Products/bags/Torino/klych-torino-cherna-krokodilska-kozha-preden-izgled.webp` },
  { id: "verona",    slug: "clutch-verona",    name: 'Lorenzo Ricci "Verona"',    sub: "Бордо вечерен клъч от крокодилска кожа",     src: `/Products/bags/Verona/klych-verona-cherven-krokodilska-kozha-preden-izgled.webp` },
  { id: "toscana",   slug: "clutch-toscana",   name: 'Lorenzo Ricci "Toscana"',   sub: "Тъмнозелен вечерен клъч от крокодилска кожа", src: `/Products/bags/Toscana/klych-toscana-zelen-krokodilska-kozha-preden-izgled.webp` },
  { id: "portofino", slug: "clutch-portofino", name: 'Lorenzo Ricci "Portofino"', sub: "Кремав вечерен клъч от крокодилска кожа",     src: `/Products/bags/Portofino/klych-portofino-krem-krokodilska-kozha-preden-izgled.webp` },
  { id: "capri",     slug: "clutch-capri",     name: 'Lorenzo Ricci "Capri"',     sub: "Тъмносин вечерен клъч от крокодилска кожа",   src: `/Products/bags/Capri/klych-capri-sin-krokodilska-kozha-preden-izgled.webp` },
];

function LeatherCard({ item, sold, sizes }: { item: LeatherItem; sold: boolean; sizes: string }) {
  const country = useCountry();
  const product = getProductBySlug(item.slug);
  const price = product ? displayPrice(product, country) : null;
  const stockMap = useLeatherStock(true);
  const saved = product && price?.original ? savingsEur(product) : null;
  const left = !sold ? lowStockCount(stockMap?.[item.slug]) : null;
  const shipsFree = !sold && !!product && bgShipsFree(product);
  // Clutches: the free cardholder that comes with the bag (none when no cardholder is left to give).
  const giftSlug = useGiftFor(item.slug, 1);
  const badge = usePromoBadge(product?.badge); // "ЧЕРЕН ПЕТЪК" follows the promo phase
  const opo = sold ? undefined : opoGroupOf(item.slug); // 1+1 group: badge on the photo + line under the price (as ProductCard)
  return (
    <Link href={`/products/${item.slug}`} className="group flex flex-col">
      <div className="relative aspect-square bg-ivory-warm border border-border overflow-hidden">
        {((badge && !sold) || opo) && (
          <div className="absolute top-2 left-2 z-10 flex flex-col items-start gap-1">
            {badge && !sold && (
              <span className="bg-white/90 text-navy border border-navy/20 font-sans text-[8px] sm:text-[9px] font-medium tracking-[0.16em] uppercase px-2 py-0.5">
                {badge}
              </span>
            )}
            {opo && (
              <span data-testid="card-opo-badge" className="bg-[#B3121F] text-white font-sans text-[9px] sm:text-[10px] font-medium tracking-[0.16em] uppercase px-2 py-1">
                {opo.text.bg.badge}
              </span>
            )}
          </div>
        )}
        <Image
          src={item.src}
          alt={`${item.name} - ${item.sub}, Crocodylus Siamensis, CITES сертифициран, ръчна изработка`}
          fill
          quality={80}
          sizes={sizes}
          className={`object-contain p-4 transition-transform duration-500 group-hover:scale-105 ${sold ? "opacity-50 grayscale" : ""}`}
        />
        {sold && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="font-sans text-[10px] tracking-[0.25em] uppercase bg-charcoal text-white px-3 py-1.5">
              Изчерпан
            </span>
          </div>
        )}
      </div>
      <div className="pt-2 sm:pt-3">
        <h3 className={`font-serif text-sm sm:text-base leading-snug ${sold ? "text-ink-muted" : "text-charcoal group-hover:text-navy transition-colors duration-200"}`}>
          {item.name}
        </h3>
        <p className="font-sans text-[11px] text-ink-muted mt-0.5 tracking-wide">
          {sold ? "Изчерпан" : item.sub}
        </p>
        {price && (
          <p className={`font-serif text-sm sm:text-base mt-1 ${sold ? "text-ink-muted" : "text-navy"}`}>
            {price.text}
            {price.original && <span className="font-sans text-[11px] text-ink-muted line-through ml-2">{price.original}</span>}
          </p>
        )}
        {saved !== null && !sold && (
          <p data-testid="home-savings" className={`mt-0.5 ${CARD_SAVINGS_CLASS}`}>Спестявате €{saved}</p>
        )}
        {opo && <OnePlusOneLine badge={opo.text.bg.badge} line={opoPriceLineBg(item.slug)} size="card" />}
        {giftSlug && !sold && (
          <p data-testid="card-gift" className={`mt-0.5 ${CARD_GIFT_CLASS}`}>🎁 + подарък: {giftDisplayName(giftSlug)}</p>
        )}
        {shipsFree && (
          <div className="mt-1.5"><FreeShippingBadge text="Безплатна доставка" size="card" /></div>
        )}
        {left !== null && (
          <p data-testid="home-low-stock" className={`mt-0.5 ${CARD_LOW_STOCK_CLASS}`}>Остават {left} бр.</p>
        )}
      </div>
    </Link>
  );
}

export function WalletsSection({ soldOut = [] }: { soldOut?: string[] }) {
  const featuresRef = useReveal();
  // Sold-out items are left out of this section. The server passes the list (lib/sold-out.ts: catalogue switch + live
  // wallet_inventory, rebuilt when a product sells out); the browser re-checks the live stock once (the batched call the cards share)
  // so a piece that sold out since the page was built disappears too. Their own pages still say "Изчерпан".
  const stockMap = useLeatherStock(true);

  const isSold = (item: LeatherItem) =>
    soldOut.includes(item.slug) || Number(stockMap?.[item.slug] ?? 1) <= 0 || getProductBySlug(item.slug)?.inStock === false;
  // Sold-out pieces stay visible (LeatherCard greys them out, "Изчерпан", no price colour) but come last in each row.
  const soldSlug = (slug: string) => { const it = [...WALLETS, ...CARDHOLDERS, ...CLUTCHES].find((x) => x.slug === slug); return it ? isSold(it) : false; };
  const wallets = soldOutLast(WALLETS, soldSlug);
  const cardholders = soldOutLast(CARDHOLDERS, soldSlug);
  const clutches = soldOutLast(CLUTCHES, soldSlug);
  const chOpo = cardholders.some((c) => !isSold(c)) ? cardholderOpo() : undefined; // the 1+1 banner, while one is buyable

  // One renderer per row; LEATHER_ROW_ORDER (top of the file) decides the order.
  const rows: Record<LeatherRow, React.ReactNode> = {
    wallets: (
        wallets.length > 0 && <div className="mb-6 sm:mb-10">
          <div className="flex items-center gap-4 mb-3 sm:mb-5">
            <p className="font-sans text-[10px] tracking-[0.28em] uppercase text-ink-faint">Портфейли</p>
            <div className="flex-1 h-px bg-border" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
            {wallets.map((w) => (
              <LeatherCard key={w.id} item={w} sold={isSold(w)} sizes="(max-width: 640px) 50vw, 33vw" />
            ))}
          </div>
        </div>
    ),
    cardholders: (
        cardholders.length > 0 && <div className="mb-8 sm:mb-16">
          <div className="flex items-center gap-4 mb-3 sm:mb-5">
            <p className="font-sans text-[10px] tracking-[0.28em] uppercase text-ink-faint">Кардхолдъри</p>
            <div className="flex-1 h-px bg-border" />
          </div>
          {chOpo && (
            <OnePlusOneBanner
              badge={chOpo.text.bg.badge}
              text={chOpo.text.bg.banner({ one: opoPriceBg(chOpo) })}
              cta={chOpo.text.bg.cta}
              href="/leather-goods#kardholdari"
            />
          )}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
            {cardholders.map((c) => (
              <LeatherCard key={c.id} item={c} sold={isSold(c)} sizes="(max-width: 640px) 50vw, 33vw" />
            ))}
          </div>
        </div>
    ),
    clutches: (
        clutches.length > 0 && <div className="mb-8 sm:mb-16">
          <div className="flex items-center gap-4 mb-3 sm:mb-5">
            <p className="font-sans text-[10px] tracking-[0.28em] uppercase text-ink-faint">Клъчове</p>
            <div className="flex-1 h-px bg-border" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-3">
            {clutches.map((c) => (
              <LeatherCard key={c.id} item={c} sold={isSold(c)} sizes="(max-width: 640px) 50vw, 20vw" />
            ))}
          </div>
        </div>
    ),
  };

  return (
    <section className="py-28 sm:py-40 bg-white border-y border-border">
      <div className="max-w-7xl mx-auto px-5 sm:px-8">

        {/* Header */}
        <div className="text-center mb-8 sm:mb-16">
          <p className="section-tag mb-4">Crocodylus Siamensis</p>
          <h2 className="section-title mb-4">Кожени изделия</h2>
          <div className="gold-divider" />
          <p className="font-sans text-sm font-light text-ink-muted max-w-md mx-auto mt-6 tracking-wide leading-relaxed">
            100% Естествена Крокодилска Кожа · CITES Сертифициран · Ръчна Изработка
          </p>
        </div>

        {/* Product rows, in LEATHER_ROW_ORDER (the rows with "mb-6"/"mb-8" keep their own spacing) */}
        {LEATHER_ROW_ORDER.map((r) => <Fragment key={r}>{rows[r]}</Fragment>)}

        {/* Certificate feature strip */}
        {/* Section-wide strip: it sits under products that don't all share one species
            or one CITES permit, so it states neither - each product's own specs carry
            its species. No gift box either: not every leather item ships in one. */}
        <div ref={featuresRef} className="grid grid-cols-1 sm:grid-cols-3 gap-8 text-center">
          {[
            {
              title: "100% Крокодилска Кожа",
              desc: "Органична текстура, характерна за автентичната кожа",
            },
            {
              title: "CITES Сертифициран",
              desc: "Документиран и легален произход",
            },
            {
              title: "Ръчна Изработка",
              desc: "Всяко изделие е уникално, ръчно изработено от майстор",
            },
          ].map(({ title, desc }, i) => (
            <div
              key={title}
              className={`reveal reveal-delay-${i + 1} flex flex-col items-center gap-3`}
            >
              <div className="w-px h-8 bg-navy/40 mb-1" />
              <h3 className="font-serif text-base text-charcoal">{title}</h3>
              <p className="font-sans text-xs font-light text-ink-muted tracking-wide leading-relaxed max-w-xs">
                {desc}
              </p>
            </div>
          ))}
        </div>

      </div>
    </section>
  );
}
