"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { Award, Truck, Eye, Flame, PackageX, Gem } from "lucide-react";
import type { Product } from "@/lib/types";
import { useCartStore } from "@/lib/store";
import { reviewSummary } from "@/lib/reviews";
import { useCountry } from "@/lib/country";
import { displayPrice, eurText, isOnSale, requiresPrepayment } from "@/lib/price";
import { PayLine } from "@/components/product/CodNote";
import { ProductCountdown } from "@/components/product/ProductCountdown";
import { StickyCartBar } from "@/components/product/StickyCartBar";
import { CARD_PAYMENTS_ENABLED } from "@/lib/payments";
import { trackFbEvent, trackWithCapi, genEventId } from "@/lib/fbq";
import { getProductBySlug } from "@/lib/products";
import { PAGE_LOW_STOCK_MAX } from "@/lib/home-card-hints";
import { usePromo } from "@/components/promo/PromoProvider";
import { BG_FREE_SHIPPING_EUR, bgShipsFree } from "@/lib/shipping-rules";
import { isVelvetBoxCardholder } from "@/lib/velvet-box";
import { SavingsLine, OnePlusOneLine, OnePlusOneBadge, FreeShippingBadge, BoxLine, WarrantyLine, ExchangeLine, GoldLine } from "@/components/product/PriceExtras";
import { OnePlusOnePicker, type PickOption } from "@/components/product/OnePlusOnePicker";
import { ProductDetails } from "@/components/product/ProductDetails";
import { collectionSwatches, isCollectionSlug, collectionGroupOf, collectionMatchOf, collectionRank, collectionKindRow, collectionModelRow, COLLECTION_GROUP_LABEL } from "@/lib/new-collection";
import { CollectionFreePicker, type FreeItem, type FreePickerText } from "@/components/product/CollectionFreePicker";
import { SizeLine } from "@/components/product/SizeLine";
import { CollectionModelRow } from "@/components/product/CollectionModelRow";
import { CollectionTwoBoxes, TWO_BOX_BG, TWO_BOX_CARD_BG, type TwoBoxText } from "@/components/product/CollectionTwoBoxes";
import { previewProductPhoto, warmProductPhoto } from "@/lib/warm-product";
import { opoGroupOf, opoPriceLineBg, opoPairPrice, opoPairPriceBg } from "@/lib/one-plus-one";
import { useLeatherStock } from "@/lib/use-gifts";
import { savingsWithWatchGiftEur, watchGiftActive, WATCH_GIFT_CHOICES, WATCH_GIFT_TEXT } from "@/lib/watch-gift";
import { CLUTCH_GIFT_CHOICES, defaultClutchGift, giftDisplayName, isGiftClutch, matchingCardholder } from "@/lib/gifts";
import { SHELF } from "@/lib/storefront";
import { ChristmasDeliveryLine } from "@/components/ui/ChristmasDeliveryLine";
import { readJewelUrgency, decrementJewelUrgency, isJewelUrgencyEligible, type JewelUrgency } from "@/lib/jewel-urgency";

// A colour swatch reads as sold out when its product is switched off in
// lib/products.ts (inStock: false - the owner's single on/off switch); the
// hand-written inStock flags in the variant lists below are only a fallback.
const variantOff = (v: { slug: string; inStock: boolean }) => !(getProductBySlug(v.slug)?.inStock ?? v.inStock);

// Colour switching must feel instant on phones. Two things make it slow by
// default: the product route is dynamic (the root layout reads geo headers), so a
// tap normally waits for a server render; and the new colour's big photo is
// fetched only after that. <Link prefetch> handles the route; this fetches the
// other colour's main photo at the exact size this device already loaded, so it
// paints from cache after the tap. Deduped per slug for the page's lifetime.
// Renders a description paragraph, turning **text** into <strong> spans and line breaks into
// <br>. Sections' `body` is plain owner-supplied copy (not full markdown) — this only exists so
// pasted "**bold**" phrases and line breaks render correctly instead of showing raw asterisks.
function BoldedText({ text }: { text: string }) {
  // [\s\S] instead of the `s` flag: the project targets ES2017, where dotAll fails to compile.
  const parts = text.split(/\*\*([\s\S]+?)\*\*/g);
  return (
    <>
      {parts.map((part, i) => {
        const lines = part.split("\n");
        const withBreaks = lines.map((line, li) => (
          <span key={li}>
            {li > 0 && <br />}
            {line}
          </span>
        ));
        return i % 2 === 1 ? (
          <strong key={i} className="font-medium text-charcoal">{withBreaks}</strong>
        ) : (
          <span key={i}>{withBreaks}</span>
        );
      })}
    </>
  );
}

// The other product's main photo, downloaded and decoded ahead at the URL this screen's gallery uses (lib/warm-product.ts;
// the resized copy its srcset picks, lib/image-loader.ts). A tap / hover asks for it first.
function prefetchMainImage(slug: string) { warmProductPhoto(slug, "high"); }

// Grouped, not one flat list: a product's swatch row is whichever group its own
// slug belongs to, so the Yachting trio switches only among itself and the
// original three do the same - adding a collection here never bleeds into the
// others' product pages. Same swatch UI/Link pattern either way (see below).
const WATCH_VARIANT_GROUPS = [
  [
    { slug: "chrono-black",   label: "Black", color: "#111111", inStock: true },
    { slug: "golden-eclipse", label: "Gold",  color: "#C9A84C", inStock: true },
    { slug: "polar-frost",    label: "Blue",  color: "#5B8DB8", inStock: true },
  ],
  [
    { slug: "yachting-black", label: "Black", color: "#111111", inStock: true },
    { slug: "yachting-blue",  label: "Blue",  color: "#1C3450", inStock: true },
    { slug: "yachting-white", label: "White", color: "#FFFFFF", inStock: true },
  ],
];

const WALLET_VARIANTS = [
  { slug: "wallet-alabastro", label: "Alabastro - Бял",  color: "#E8E0D4", inStock: true  },
  { slug: "wallet-rubino",    label: "Rubino - Червен", color: "#8B1F1F", inStock: false },
  { slug: "wallet-smeraldo",  label: "Smeraldo - Зелен", color: "#2A4A1E", inStock: false },
];

const CARDHOLDER_VARIANTS = [
  { slug: "cardholder-ambra",     label: "Ambra - Оранжев",    color: "#C47A1A", inStock: true },
  { slug: "cardholder-bianco",    label: "Bianco - Бял",       color: "#E8E4DC", inStock: true },
  { slug: "cardholder-valentina", label: "Valentina - Розов",  color: "#C44B8A", inStock: true },
  { slug: "cardholder-zaffiro",   label: "Zaffiro - Тъмносин", color: "#1A2B4A", inStock: true },
  // 2026-09-27 batch - swatches sampled from each product's own front photo.
  { slug: "cardholder-onice",     label: "Onice - Черен",      color: "#1B1818", inStock: true },
  { slug: "cardholder-giada",     label: "Giada - Тъмнозелен", color: "#1F362B", inStock: true },
  { slug: "cardholder-cremisi",   label: "Cremisi - Червен",   color: "#BD0F1A", inStock: true },
  { slug: "cardholder-perla",     label: "Perla - Сив",        color: "#A99B8F", inStock: true },
  { slug: "cardholder-topazio",   label: "Topazio - Жълт",     color: "#E4AB05", inStock: true },
  { slug: "cardholder-marina",    label: "Marina - Син",       color: "#1B5A80", inStock: true },
  { slug: "cardholder-panna",     label: "Panna - Кремаво бял", color: "#EFE7D6", inStock: true },
];

// Evening clutches (the Milano Avorio bag is a one-off and has no siblings).
const CLUTCH_VARIANTS = [
  { slug: "clutch-torino",    label: "Torino - Черен",        color: "#1B1818", inStock: true },
  { slug: "clutch-verona",    label: "Verona - Бордо",        color: "#6B1F2B", inStock: true },
  { slug: "clutch-toscana",   label: "Toscana - Тъмнозелен",  color: "#1F3A2E", inStock: true },
  { slug: "clutch-portofino", label: "Portofino - Кремав",    color: "#EFE6D6", inStock: true },
  { slug: "clutch-capri",     label: "Capri - Тъмносин",      color: "#1F2D4F", inStock: true },
];

// The colour name shown after "Цвят:" (owner, 09.11.2026): "Onice - Черен" -> "Черен"; the watches' English labels in Bulgarian.
const WATCH_COLOUR_BG: Record<string, string> = { Black: "Черен", Gold: "Златен", Blue: "Син", White: "Бял" };
// Women's collection: the swatch label is shown as it is (bracelets "Gold" / "Silver" - owner, 27.11.2026), never through the watches' map.
const colourNameBg = (label: string, slug?: string): string =>
  slug && isCollectionSlug(slug) ? label : WATCH_COLOUR_BG[label] ?? label.split(" - ").pop() ?? label;

// Viber quick-order deep link - opens a 1:1 chat with the store number.
// Format verified against the de-facto standard: viber://chat?number=<E.164>,
// tappable on iOS/Android. %2B is the encoded leading "+".
const VIBER_LINK = "viber://chat?number=%2B359888081811";

// Product-page Viber quick-order button. Hidden for now - flip to `true` to
// bring it back (nothing is deleted).
const SHOW_VIBER = false;

// The women's collection's free-item picker (components/product/CollectionFreePicker.tsx), Bulgarian wording.
const FREE_PICKER_BG: FreePickerText = {
  title: "Изберете второто бижу – безплатно:", setLabel: "Комплект", free: "Безплатно с 1+1",
  groups: { clover: COLLECTION_GROUP_LABEL.clover.bg, nail: COLLECTION_GROUP_LABEL.nail.bg, snake: COLLECTION_GROUP_LABEL.snake.bg },
  chooseSecond: "Избери за второ бижу", details: "Виж всички детайли", soldOut: "Изчерпан", second: "Второ бижу:", freeShort: "Безплатно",
  change: "Смени", close: "Затвори", again: "Още едно такова", remove: "Махни", zoom: "Бърз преглед",
};
// Women's collection, no free piece picked yet: the main and the sticky button send the customer to box 2; a small link adds 1 only.
const CHOOSE_LABEL_BG = "↑ ИЗБЕРЕТЕ БЕЗПЛАТНОТО БИЖУ";
const ADD_ONE_BG = "или добави само 1";
// Cardholders (owner, 09.11.2026): the same two boxes as the women's collection.
const CHOOSE_LABEL_CARD_BG = "↑ ИЗБЕРЕТЕ БЕЗПЛАТНИЯ КАРТОДЪРЖАТЕЛ";
const FREE_PICKER_CARD_BG: FreePickerText = { ...FREE_PICKER_BG, title: "Изберете втория – безплатно:", groups: {}, again: "Още един такъв", chooseSecond: "Избери за втори" };
// Watch + free cardholder (lib/watch-gift.ts, owner 14.11.2026): the same two boxes - 1 the watch, 2 the cardholder gift. Nothing
// pre-selected; until one is picked the buttons scroll to box 2 and a small link adds the watch alone (the cart reminds then).
const TWO_BOX_WATCH_BG: TwoBoxText = {
  ...TWO_BOX_BG, yours: "Изберете часовник", yoursShort: "Часовник", second: "Изберете кардхолдър", secondShort: "Кардхолдър –", free: "Подарък",
};
const FREE_PICKER_WATCH_BG: FreePickerText = {
  ...FREE_PICKER_BG, title: "Изберете кардхолдър – подарък:", groups: {}, free: "Подарък към часовника", chooseSecond: "Избери за подарък",
  second: "Подарък:", freeShort: "Подарък", again: "",
};
const CHOOSE_LABEL_WATCH_BG = "↑ ИЗБЕРЕТЕ ПОДАРЪКА";
const ADD_WATCH_ONLY_BG = "или добави само часовника";
// Clutch + free cardholder (lib/gifts.ts, owner 18.11.2026): the same two boxes - 1 the clutch, 2 the free cardholder. The matching
// colour is pre-selected when in stock ("Съвпадащ цвят" above it), else the first one in stock. A tap on the selected one clears it:
// the buttons then scroll to box 2 and a small link adds the clutch alone. None left: the clutch sells alone (CLUTCH_SOLO_BG).
const TWO_BOX_CLUTCH_BG: TwoBoxText = {
  ...TWO_BOX_BG, yours: "Изберете клъч", yoursShort: "Клъч", second: "Изберете кардхолдър", secondShort: "Кардхолдър –", free: "Безплатно",
};
const FREE_PICKER_CLUTCH_BG: FreePickerText = {
  ...FREE_PICKER_BG, title: "Изберете кардхолдър – безплатно:", groups: {}, setLabel: "Съвпадащ цвят", free: "Безплатно към клъча",
  chooseSecond: "Избери този кардхолдър", second: "Кардхолдър:", freeShort: "Безплатно", again: "",
};
const CHOOSE_LABEL_CLUTCH_BG = "↑ ИЗБЕРЕТЕ БЕЗПЛАТНИЯ КАРДХОЛДЪР";
const ADD_CLUTCH_ONLY_BG = "или добави само клъча";
const CLUTCH_SOLO_BG = "Безплатните кардхолдъри към клъча са изчерпани – в момента клъчът се продава самостоятелно, без кардхолдър.";

// Show the low-stock line only when AVAILABLE units are at or below PAGE_LOW_STOCK_MAX (lib/home-card-hints.ts).

interface ProductInfoProps {
  product: Product;
  reviewCount?: number;
  reviewAvg?: number;
  // Women's collection (components/product/CollectionProductView.tsx): the pieces that cannot be bought (the "Вид" / "Камък" rows leave
  // them out), a lookup of every piece as the page sees it (price overrides applied), and the in-place switch of step 1.
  soldOut?: string[];
  pieceOf?: (slug: string) => Product | undefined;
  onSwitch?: (slug: string) => void;
  onPickChange?: (slug: string | null) => void; // the free second piece picked in step 2 (null = none), for blocks that depend on it
}

export function ProductInfo({ product, reviewCount = 0, reviewAvg, soldOut = [], pieceOf, onSwitch, onPickChange }: ProductInfoProps) {
  const { addItem, items: cartItems } = useCartStore();
  const [added, setAdded] = useState(false);
  // 1+1 group: the free second item picked on the page (null = none; may be this same model)
  const [pick, setPick] = useState<string | null>(null);
  // Colour swatch tapped: shown as selected at once while the (prefetched) sibling page loads.
  const [pendingVariant, setPendingVariant] = useState<string | null>(null);
  useEffect(() => { setPendingVariant(null); }, [product.slug]);
  const shownVariant = pendingVariant ?? product.slug;
  // Women's collection with the in-place switch: step 1's selectors change the piece shown here, with no page load.
  const inCollection = isCollectionSlug(product.slug);
  const inPlace = inCollection && !!onSwitch;
  // A piece as the page sees it (price overrides applied); other products: the plain catalogue.
  const lookup = (slug: string): Product | undefined => pieceOf?.(slug) ?? getProductBySlug(slug);
  const tapVariant = (e: React.MouseEvent, slug: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    if (inPlace) { e.preventDefault(); if (slug !== product.slug) onSwitch!(slug); return; }
    if (slug !== product.slug) { setPendingVariant(slug); previewProductPhoto(slug); }
  };
  const opoStock = useLeatherStock(!!opoGroupOf(product.slug)); // the group's live stock (one batched call)
  const watchGiftOn = product.category === "watches" && watchGiftActive(); // watch + free cardholder (lib/watch-gift.ts)
  const clutchGiftOn = isGiftClutch(product.slug) && SHELF.leather; // clutch + free cardholder of the customer's choice (lib/gifts.ts)
  const giftOn = watchGiftOn || clutchGiftOn;
  const giftStock = useLeatherStock(giftOn); // the cardholders' live stock (same batched call)
  const swatchStock = useLeatherStock(true); // the other colours' live stock (sold out = grey, crossed-out swatch) - one cached batched call
  // A product with no description content (e.g. the Yachting watches until they're
  // measured) gets no Описание tab and opens on the specs instead of an empty tab.
  const hasDescription = Boolean(
    product.descriptionSections?.length || product.tabDescription?.length ||
    product.description.trim(),
  );
  const tabs: readonly ("description" | "specs" | "delivery")[] = hasDescription
    ? ["description", "specs", "delivery"]
    : ["specs", "delivery"];
  const [activeTab, setActiveTab] = useState<"description" | "specs" | "delivery">(hasDescription ? "description" : "specs");
  const [walletStock, setWalletStock] = useState<number | null>(null);
  const [stockLoaded, setStockLoaded] = useState(false);
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  // Gold jewellery only, and only half of those (lib/jewel-urgency.ts - isJewelUrgencyEligible):
  // fake "останали" / "разглеждат" pair, re-read per slug, so switching the piece via the
  // Вид/Камък selectors gets its own fresh number (or none, for silver / the other half).
  const [jewelUrgency, setJewelUrgency] = useState<JewelUrgency | null>(null);
  useEffect(() => {
    if (!isJewelUrgencyEligible(product)) { setJewelUrgency(null); return; }
    setJewelUrgency(readJewelUrgency(product.slug));
  }, [product.slug, product.category, product.metal]);

  const variants =
    product.category === "watches"
      ? (WATCH_VARIANT_GROUPS.find((g) => g.some((v) => v.slug === product.slug)) ?? WATCH_VARIANT_GROUPS[0])
      : product.category === "wallets" ? WALLET_VARIANTS
      : product.category === "cardholders" ? CARDHOLDER_VARIANTS
      : product.category === "bags" && product.slug !== "bag-milano-avorio" ? CLUTCH_VARIANTS // the one-off bag has no siblings
      : product.category === "jewellery" && collectionSwatches(product.slug, "bg").length > 0 ? collectionSwatches(product.slug, "bg") // 2026 collection: gold / silver
      : null;

  // Small colour groups (watches, wallets: 3): warm the other colours' main photo
  // once the page has settled. Big groups (cardholders: 11) only on touch/hover,
  // so a phone doesn't download eight large photos it may never look at.
  useEffect(() => {
    if (!variants || variants.length > 4) return;
    const others = variants.filter((v) => v.slug !== product.slug);
    const id = window.setTimeout(() => others.forEach((v) => warmProductPhoto(v.slug)), 1500);
    return () => window.clearTimeout(id);
  }, [variants, product.slug]);

  // ALL sellable categories read the live available number (/api/stock =
  // KV − reserved for watches/jewellery, wallet_inventory for leather) - same as
  // the admin panel. So a product at 0 available shows "Изчерпан" + a locked
  // button automatically, for every category (no manual per-product flag).
  const hasInventory =
    product.category === "watches" ||
    product.category === "jewellery" ||
    product.category === "wallets" ||
    product.category === "cardholders" ||
    product.category === "bags";

  // Leather goods get one extra bullet (5 vs 4) - their copy needs room for both
  // the hide/relief description and the construction/format lines. Watches and
  // jewellery stay at 4.
  const isLeatherGoods =
    product.category === "wallets" ||
    product.category === "cardholders" ||
    product.category === "bags";
  const featuresLimit = isLeatherGoods ? 5 : 4;

  useEffect(() => {
    const pick = () => {
      const r = Math.random();
      if (r < 0.12) return 2;
      if (r < 0.80) return 3 + Math.floor(Math.random() * 6);
      return 9 + Math.floor(Math.random() * 6);
    };
    let current = pick();
    setViewerCount(current);
    let timerId: number;
    const schedule = () => {
      timerId = window.setTimeout(() => {
        const drift = 1 + Math.floor(Math.random() * 2);
        const dir = Math.random() < 0.5 ? -1 : 1;
        current = Math.min(14, Math.max(2, current + dir * drift));
        setViewerCount(current);
        schedule();
      }, 45000 + Math.random() * 15000);
    };
    schedule();
    return () => window.clearTimeout(timerId);
  }, []);

  useEffect(() => {
    if (!hasInventory) return;
    // The piece can change under this component (step 1 switches in place): the previous piece's number must never be applied to
    // the new one, and a slow answer for a piece the visitor already left is ignored.
    let cancelled = false;
    setWalletStock(null);
    setStockLoaded(false);
    fetch(`/api/stock/${product.slug}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setWalletStock(typeof d.stock === "number" ? d.stock : null);
        setStockLoaded(true);
      })
      .catch(() => { if (!cancelled) setStockLoaded(true); });
    return () => { cancelled = true; };
  }, [product.slug, hasInventory]);

  // inStock: false in lib/products.ts is the owner's hard off switch ("not for
  // sale"), whatever the count says; otherwise the live count decides (0 = sold
  // out), and with no live number the product counts as available.
  const liveCount = hasInventory && stockLoaded && walletStock !== null ? walletStock : null;
  const effectiveInStock = product.inStock && (liveCount === null || liveCount > 0);
  // What the stock hint shows: a switched-off product reads as 0 ("Изчерпан").
  const shownCount = product.inStock ? liveCount : 0;
  // Women's jewellery, genuinely in stock: the fake urgency pair stands in for the real low-stock
  // line below (effectiveInStock already covers product.inStock + liveCount from the real API above -
  // a genuinely sold-out piece still falls through to the real "Изчерпан" block, not this one).
  const showFakeJewelUrgency = isJewelUrgencyEligible(product) && effectiveInStock && jewelUrgency !== null;

  // Cap the cart quantity at the LIVE stock (not the static products.ts value)
  // for leather goods, so the +/− stepper and re-adds can't exceed what we hold.
  // Until this product's own number arrives, the group's batched live stock (already loaded: the 1+1 picker reads it) stands in -
  // the catalogue's static stock is 0 for the women's collection, which would lock the picker for a moment after every in-place switch.
  const batchedStock = opoStock?.[product.slug];
  const effectiveStock =
    hasInventory && stockLoaded && walletStock !== null ? walletStock : typeof batchedStock === "number" ? batchedStock : product.stock;

  useEffect(() => {
    trackFbEvent("ViewContent", {
      content_ids:  [product.sku],
      content_name: product.name,
      content_type: "product",
      value:        product.price,
      currency:     "EUR", // Meta needs the ISO code; product.currency is the display symbol
    });
  }, [product.slug]);

  const price = displayPrice(product, useCountry());
  // Under the price: the saving while the struck EUR price is shown (not on a sold-out product) with the running campaign's badge.
  // Watches during the cardholder offer: + the free cardholder's €65 (lib/watch-gift.ts).
  const saved = effectiveInStock && (price.original || (product.category === "watches" && watchGiftActive())) ? savingsWithWatchGiftEur(product) : null;
  const campaign = usePromo().saleLabel; // lib/promo-phases.ts, else lib/sale-campaign.ts
  // Beside it: the free-delivery badge when the product alone reaches the threshold (not on a sold-out product).
  const shipsFree = effectiveInStock && bgShipsFree(product);

  // ── 1+1 (lib/one-plus-one.ts): the group's models, each available when its live stock, less what the cart already holds, covers
  //    it (the page's own model needs 2 for "the same one again"). A pick that stops being available is dropped.
  const opoGroup = opoGroupOf(product.slug);
  const opo = effectiveInStock ? opoGroup : undefined;
  const inCart = (slug: string) => cartItems.find((i) => i.product.slug === slug)?.quantity ?? 0;
  const freeLeft = (slug: string): number => {
    const p = lookup(slug);
    if (!p || !p.inStock) return 0;
    const live = slug === product.slug ? effectiveStock : (opoStock?.[slug] ?? p.stock);
    return (typeof live === "number" ? live : Infinity) - inCart(slug);
  };
  const pickOptions: PickOption[] = opo
    ? [...opo.slugs].flatMap((slug) => {
        const p = lookup(slug);
        if (!p) return [];
        return [{ slug, name: opo.text.bg.shortName(p.name), image: p.coverImage, available: freeLeft(slug) >= (slug === product.slug ? 2 : 1) && freeLeft(product.slug) >= 1 }];
      })
    : [];
  // Women's collection (owner, 08.11.2026): NO default pick. Box 2 shows the picker open; the customer taps the free piece. Until
  // then the buttons read "↑ Изберете безплатното бижу" (they scroll to box 2) and "или добави само 1" adds the piece alone.
  const picked = opo && pick ? pickOptions.find((o) => o.slug === pick && o.available) ?? null : null;
  // A collection piece keeps the free second piece while step 1 switches (the page is then keyed per opened page); elsewhere a new product starts clean.
  // Clutch: until the customer touches box 2 the pick is the default one (matching colour, else the first in stock).
  const [giftTouched, setGiftTouched] = useState(false);
  useEffect(() => { if (!inCollection) { setPick(null); setGiftTouched(false); } }, [product.slug, inCollection]);
  const choosePick = (slug: string | null) => { setPick(slug); setGiftTouched(true); };
  const removePick = () => setPick(null);
  // Women's collection: the redesigned picker (set card, groups, quick view) gets the same options with more to show.
  const country = useCountry();
  // Cardholders' 1+1 (owner, 09.11.2026): the same boxes, one grid (no groups), in the group's own order.
  const cardOpo = opo?.id === "cardholders";
  const freeItems: FreeItem[] = opo && (isCollectionSlug(product.slug) || cardOpo)
    ? pickOptions.flatMap((o) => {
        const p = lookup(o.slug);
        const group = cardOpo ? "all" as const : collectionGroupOf(o.slug);
        if (!p || !group) return [];
        return [{ slug: o.slug, name: p.name, image: p.coverImage, images: p.images, available: o.available, group,
          priceText: displayPrice(p, country).text, description: p.description || p.shortDescription, href: `/products/${o.slug}`, sizeLine: p.sizeLine }];
      }).sort((a, b) => (cardOpo ? 0 : collectionRank(a.slug) - collectionRank(b.slug)))
    : [];
  // The pair costs the dearer of the two (the cheaper one is free): €65 for two cardholders, €109 / €115 for jewellery.
  const pickedPrice = picked ? (lookup(picked.slug)?.price ?? product.price) : product.price;
  // Report the valid pick (not a stale one that became unavailable) to the page.
  const pickedSlug = picked?.slug ?? null;
  useEffect(() => { onPickChange?.(pickedSlug); }, [pickedSlug, onPickChange]);
  // The pay line's card price: 5% (max €25) off what the button adds - the 1+1 pair price once a second piece is picked (same base as the checkout).
  const cardGoods = picked ? opoPairPrice(product.price, pickedPrice) : product.price;
  const eurComma = (n: number) => `€${n.toFixed(2).replace(".", ",")}`;
  const pairLabel = picked && opo ? opo.text.bg.addPair({ one: opoPairPriceBg(product.price, pickedPrice) }) : null;

  // ── Watch / clutch + free cardholder: every cardholder, available when its live stock less what the cart already holds (bought or
  //    chosen as a gift) covers one more. Sold out = greyed, struck and "Изчерпан" in the grid. A pick that stops being available
  //    is dropped. A clutch with no cardholder left sells alone (no box 2) - the clutch itself is never blocked by its cardholder.
  const watchGift = watchGiftOn && effectiveInStock;
  const clutchGift = clutchGiftOn && effectiveInStock;
  const giftUsed = (slug: string) => cartItems.reduce((n, i) => n + (i.product.slug === slug ? i.quantity : 0) + (i.giftSlugs ?? []).filter((g) => g === slug).length, 0);
  const giftItems: FreeItem[] = watchGift || clutchGift
    ? (clutchGift ? CLUTCH_GIFT_CHOICES : WATCH_GIFT_CHOICES).flatMap((slug) => {
        const p = getProductBySlug(slug);
        if (!p) return [];
        const live = giftStock?.[slug] ?? p.stock;
        return [{ slug, name: p.name, image: p.coverImage, images: p.images, available: p.inStock && (typeof live === "number" ? live : Infinity) - giftUsed(slug) >= 1,
          group: "all" as const, priceText: displayPrice(p, country).text, description: p.description || p.shortDescription, href: `/products/${slug}` }];
      })
    : [];
  const giftAvailable = (slug: string) => giftItems.some((i) => i.slug === slug && i.available);
  const clutchSolo = clutchGift && !giftItems.some((i) => i.available); // every cardholder sold out: the clutch alone
  const giftBoxes = watchGift || (clutchGift && !clutchSolo);
  const giftPickSlug = clutchGift && !giftTouched ? defaultClutchGift(product.slug, giftAvailable) : pick;
  const pickedGift = giftBoxes && giftPickSlug ? giftItems.find((i) => i.slug === giftPickSlug && i.available) ?? null : null;
  const giftPrice = pickedGift ? getProductBySlug(pickedGift.slug)?.price ?? 0 : 0;
  // "Съвпадащ цвят" above the clutch's own colour - only while that one can be picked.
  const clutchMatch = clutchGift ? matchingCardholder(product.slug) ?? null : null;
  const clutchMatchShown = clutchMatch && giftAvailable(clutchMatch) ? clutchMatch : null;

  const handleAdd = () => {
    if (isJewelUrgencyEligible(product)) {
      setJewelUrgency((prev) => (prev ? decrementJewelUrgency(product.slug, prev) : prev));
    }
    if (giftBoxes || clutchGift) {
      addItem({ ...product, stock: effectiveStock }, pickedGift?.slug);
      setAdded(true);
      setPick(null);
      setGiftTouched(false);
      setTimeout(() => setAdded(false), 2000);
      trackWithCapi("AddToCart", {
        content_ids: [product.sku], content_name: product.name, content_type: "product", value: product.price, currency: "EUR", num_items: 1,
      }, genEventId("ATC"));
      return;
    }
    addItem({ ...product, stock: effectiveStock });
    const second = picked ? lookup(picked.slug) : undefined;
    if (second) addItem(second.slug === product.slug ? { ...product, stock: effectiveStock } : { ...second, stock: opoStock?.[second.slug] ?? second.stock });
    setAdded(true);
    setPick(null);
    setTimeout(() => setAdded(false), 2000);
    trackWithCapi("AddToCart", {
      content_ids:  second ? [product.sku, second.sku] : [product.sku],
      content_name: second ? `${product.name} + ${second.name}` : product.name,
      content_type: "product",
      value:        second ? opoPairPrice(product.price, second.price) : product.price, // the cheaper one is free
      currency:     "EUR",
      num_items:    second ? 2 : 1,
    }, genEventId("ATC"));
  };

  const handleViberClick = () => {
    trackFbEvent("Contact", {
      content_ids:  [product.sku],
      content_name: product.name,
      content_type: "product",
    });
  };

  // Step 1's selectors of a women's-collection piece (BG): "Вид" = every kind of piece step 2 offers, "Камък" / "Камъни". Both come from the
  // same catalogue as step 2's grid (the 1+1 group's slugs, lib/new-collection.ts), so no kind is listed in a second place.
  const soldOutSet = new Set(soldOut);
  const rowAllowed = (s: string) => !!lookup(s) && (!opoGroup || opoGroup.slugs.has(s));
  const typeRow = inCollection ? collectionKindRow(product.slug, "bg", soldOutSet, rowAllowed) : null;
  const modelRow = inCollection ? collectionModelRow(product.slug, "bg", soldOutSet, rowAllowed) : null;
  const rowSwitch = inPlace ? onSwitch : undefined;

  // The add-to-cart button and its payment line (placed under the picker for a women's-collection piece, else lower down).
  const velvetBox = isVelvetBoxCardholder(product.slug); // new cardholders: the box line (lib/velvet-box.ts), no warranty line
  const twoBoxes = ((inCollection || cardOpo) && !!opo) || giftBoxes; // women's collection / cardholders with their 1+1, watches / clutches with the cardholder
  // Specs tab of a women's-collection 1+1: a section per piece (the second one once picked).
  const pairSpecs = inCollection && !!opo && !cardOpo && !giftBoxes;
  const secondPiece = pairSpecs && picked ? lookup(picked.slug) ?? null : null;
  // Nothing picked yet (and something is pickable): the buttons point to box 2 instead of adding.
  const mustChoose = giftBoxes ? !pickedGift && giftItems.some((i) => i.available) : twoBoxes && !picked && freeItems.some((i) => i.available);
  const chooseLabel = mustChoose ? (watchGift ? CHOOSE_LABEL_WATCH_BG : clutchGift ? CHOOSE_LABEL_CLUTCH_BG : cardOpo ? CHOOSE_LABEL_CARD_BG : CHOOSE_LABEL_BG) : null;
  // Clutch with its cardholder picked: "Добави 2 в количката – €299" (the cardholder is free, the price stays the clutch's).
  const ctaPairLabel = clutchGift && pickedGift ? `Добави 2 в количката – ${price.text}` : pairLabel;
  const goToBox2 = () => document.querySelector("[data-testid=box-second]")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const cta = (
    <>
    <button
      data-main-cta="true"
      onClick={!effectiveInStock ? undefined : chooseLabel && !added ? goToBox2 : handleAdd}
      disabled={!effectiveInStock}
      className={`w-full justify-center text-center ${chooseLabel && !added ? (chooseLabel.length > 30 ? "max-sm:px-2 max-sm:text-[11px] max-sm:tracking-[0.05em]" /* the cardholders' long label: one line at 375px */ : "max-sm:px-3 max-sm:tracking-[0.1em]") : ""} ${
        effectiveInStock
          ? "btn-primary"
          : "font-sans text-[11px] tracking-[0.22em] uppercase px-8 py-4 bg-ink-faint/20 text-ink-muted border border-border cursor-not-allowed"
      }`}
    >
      {!effectiveInStock
        ? "ИЗЧЕРПАНА НАЛИЧНОСТ"
        : added
        ? "✓ ДОБАВЕНО В КОЛИЧКАТА"
        : chooseLabel ?? ctaPairLabel ?? "ДОБАВИ В КОЛИЧКАТА"}
    </button>
    {chooseLabel && !added && (
      <button type="button" data-testid="add-one" onClick={handleAdd}
        className="block mx-auto -mt-1 py-2 px-3 font-sans text-xs text-ink-muted underline underline-offset-2 hover:text-charcoal">
        {watchGift ? ADD_WATCH_ONLY_BG : clutchGift ? ADD_CLUTCH_ONLY_BG : ADD_ONE_BG}
      </button>
    )}
  
    </>
  );

  // The colour row (also used inside box 1 of the women's collection's two boxes).
  const shownLabel = variants?.find((v) => v.slug === shownVariant)?.label;
  // Every product with colours (watches since 14.11.2026, all others since 19.11.2026 - e.g. Zaffiro under the other cardholders
  // looked available on phones): a colour sold out in LIVE stock (not only switched off in the catalog) is greyed, crossed out and
  // not clickable, with "Изчерпан" in its label - another colour's page can't be opened from a sold-out swatch.
  const watchSwatchOff = (v: { slug: string; inStock: boolean }) =>
    v.slug !== product.slug && (variantOff(v) || (swatchStock?.[v.slug] ?? 1) <= 0);
  const swatchOff = (v: { slug: string; inStock: boolean }) => variantOff(v) || watchSwatchOff(v);
  const swatchDot = (v: { slug: string; inStock: boolean; color: string }) => (
                  <span
                    className={`relative block w-6 h-6 rounded-full border-2 transition-all duration-200 ${
                      shownVariant === v.slug
                        ? "border-navy scale-110 shadow-[0_0_0_2px_rgba(15,40,80,0.15)]"
                        : watchSwatchOff(v) ? "border-border" : "border-border hover:border-navy/40"
                    } ${watchSwatchOff(v) ? "opacity-35 grayscale" : swatchOff(v) ? "opacity-50" : ""}`}
                    style={{ backgroundColor: v.color }}
                  >
                  {/* Diagonal strikethrough for out-of-stock */}
                  {swatchOff(v) && (
                    <span
                      className="absolute inset-0 rounded-full overflow-hidden pointer-events-none"
                      aria-label="Изчерпан"
                    >
                      <svg viewBox="0 0 24 24" className="w-full h-full">
                        <line x1="4" y1="4" x2="20" y2="20" stroke="white" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                    </span>
                  )}
                  </span>
  );
  const colourRow = variants ? (
          <div className="flex items-start gap-3">
            {/* label on the first swatch row (11 cardholder colours wrap inside box 1 on phones); same height as a swatch target */}
            <span className="flex-shrink-0 font-sans text-[10px] leading-6 [@media(pointer:coarse)]:leading-[44px] text-ink-muted tracking-widest uppercase">Цвят:{shownLabel && <span className="ml-1.5 text-xs normal-case tracking-normal text-ink">{colourNameBg(shownLabel, shownVariant)}</span>}</span>
            <div className="flex flex-wrap items-center gap-2 min-w-0 [@media(pointer:coarse)]:gap-0">
              {variants.map((v) => watchSwatchOff(v) ? (
                <span
                  key={v.slug}
                  role="img"
                  aria-disabled="true"
                  aria-label={`${v.label} – Изчерпан`}
                  title={`${colourNameBg(v.label, v.slug)} – Изчерпан`}
                  data-testid={`swatch-off-${v.slug}`}
                  className="flex items-center justify-center w-6 h-6 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 cursor-not-allowed"
                >
                  {swatchDot(v)}
                </span>
              ) : (
                <Link
                  key={v.slug}
                  href={`/products/${v.slug}`}
                  title={v.label}
                  prefetch={inPlace ? false : true}
                  onClick={(e) => tapVariant(e, v.slug)}
                  scroll={false} // a colour switch keeps the visitor where they are (no jump to the top)
                  onTouchStart={() => prefetchMainImage(v.slug)}
                  onMouseEnter={() => prefetchMainImage(v.slug)}
                  aria-label={v.label}
                  className="flex items-center justify-center w-6 h-6 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11"
                >
                  {swatchDot(v)}
                </Link>
              ))}
            </div>
          </div>
      ) : null;

  return (
    <div className="flex flex-col gap-6">
      {/* Category */}
      <p className="font-sans text-[10px] text-ink-muted tracking-widest uppercase">
        {product.category === "watches" ? "Часовници"
          : product.category === "wallets" ? "Портфейли"
          : product.category === "cardholders" ? "Кардхолдъри"
          : product.category === "bags" ? "Чанти"
          : "Бижута"} / {product.name}
      </p>

      {/* Name (no catalogue badge above it: the badges sit by the price) */}
      <div>
        <h1 className="font-serif text-display-md text-charcoal leading-tight">{product.name}</h1>
        <p className="font-sans text-[10px] text-ink-muted tracking-[0.2em] mt-1.5">
          Арт. {product.sku}
        </p>
        {!twoBoxes && product.sizeLine && <SizeLine text={product.sizeLine} className="mt-2" />}
      </div>

      {/* Women's collection: "Вид" row (necklace / bracelet of the same model and metal) above the colour */}
      {!twoBoxes && typeRow && <CollectionModelRow row={typeRow} current={product.slug} hrefPrefix="/products/" onPrefetch={prefetchMainImage} onSelect={rowSwitch} />}

      {!twoBoxes && colourRow}

      {/* Women's collection: stone / stones row (other models, same type and metal) */}
      {!twoBoxes && modelRow && <CollectionModelRow row={modelRow} current={product.slug} hrefPrefix="/products/" onPrefetch={prefetchMainImage} onSelect={rowSwitch} />}

      {/* Rating */}
      {reviewCount > 0 && (
        <div className="flex items-center gap-3">
          <div className="star-rating text-sm">★★★★★</div>
          <a
            href="#reviews"
            className="font-sans text-xs text-ink-muted tracking-wide hover:text-navy transition-colors [@media(pointer:coarse)]:py-3.5 [@media(pointer:coarse)]:-my-3.5"
          >
            {(reviewAvg ?? reviewSummary[product.slug]?.avg ?? 4.8).toFixed(1)} · {reviewCount} {reviewCount === 1 ? "ревю" : "ревюта"}
          </a>
        </div>
      )}

      {/* Price */}
      <div className="py-5 border-y border-border">
        <div className={`flex ${opo || watchGift ? "flex-wrap items-center gap-x-3 gap-y-2" : "items-baseline gap-4"}`}>
          <span className={`font-serif text-4xl text-navy ${opo || watchGift ? "mr-1" : ""}`}>
            {price.text}
          </span>
          {/* Sale: the prior price (lowest of the last 30 days - lib/price.ts isOnSale) */}
          {price.original && (
            <span className="font-sans text-lg text-ink-muted line-through">
              {price.original}
            </span>
          )}
          {/* 1+1 group: the red badge right after the price, then the green free-delivery one */}
          {opo && <OnePlusOneBadge text={opo.text.bg.badge} />}
          {/* Watches (lib/watch-gift.ts): the same red badge - "+ КАРДХОЛДЪР ПОДАРЪК" */}
          {watchGift && <OnePlusOneBadge text={WATCH_GIFT_TEXT.badge} />}
          {opo && shipsFree && <FreeShippingBadge text="Безплатна доставка" size="page" />}
        </div>
        <SavingsLine text={saved !== null ? `Спестявате ${eurText(saved)}` : null} campaign={campaign} freeShipping={shipsFree && !opo ? "Безплатна доставка" : null} />
        {/* Promo countdown under the price (lib/promo-phases.ts); nothing when the running phase has none */}
        <ProductCountdown />
        {/* Under €60 (owner, 08.11.2026): how much more for free delivery, counted on what the button adds */}
        {effectiveInStock && !shipsFree && cardGoods < BG_FREE_SHIPPING_EUR && (
          <p data-testid="free-ship-line" className="font-sans text-[13px] leading-snug text-ink-soft">
            Безплатна доставка при поръчка над €{BG_FREE_SHIPPING_EUR} (още {eurComma(BG_FREE_SHIPPING_EUR - cardGoods).replace(/,00$/, "")})
          </p>
        )}
        {/* Women's jewellery only (owner, 21.11.2026): fake "останали" / "разглеждат" pair, independent
            of the real stock - lib/jewel-urgency.ts. Replaces the real low-stock block below while the
            piece is genuinely in stock; a genuinely sold-out piece still shows the real block (not this one). */}
        {showFakeJewelUrgency && jewelUrgency && (
          <div data-testid="stock-viewers" className="mt-3 border border-[#B3121F]/20 bg-[#B3121F]/[0.035] px-3.5 py-2.5 flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Flame aria-hidden className="h-3.5 w-3.5 shrink-0 text-[#B3121F]" strokeWidth={1.75} />
              <p className="font-sans text-[12.5px] leading-snug text-charcoal">
                <span className="font-medium text-[#B3121F]">
                  {jewelUrgency.stock === 1 ? "Остава последният брой" : `Остават само ${jewelUrgency.stock} броя`}
                </span>
                {" · поръчайте, преди да се "}
                {jewelUrgency.stock === 1 ? "изчерпи" : "изчерпат"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Eye aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted" strokeWidth={1.75} />
              <p className="font-sans text-[12.5px] leading-snug text-ink-soft">
                {jewelUrgency.viewers} души разглеждат този продукт в момента
              </p>
            </div>
          </div>
        )}
        {/* Stock + live viewers (owner, 15.11.2026; restyled 21.11.2026 to match the jewellery urgency box below -
            same bordered-box language, real numbers/logic untouched): right under the price row, above the box /
            warranty / exchange lines. Stock = the number AVAILABLE from live inventory (/api/stock), only below the
            low-stock threshold. Viewers = only next to the low-stock line. */}
        {!showFakeJewelUrgency && shownCount !== null && shownCount <= PAGE_LOW_STOCK_MAX && (
          <div
            data-testid="stock-viewers"
            className={`mt-3 border px-3.5 py-2.5 flex flex-col gap-1.5 ${
              shownCount === 0
                ? "border-ink-faint/40 bg-ink-faint/[0.06]"
                : product.slug === "bag-milano-avorio"
                ? "border-navy/20 bg-navy/[0.035]"
                : "border-[#B3121F]/20 bg-[#B3121F]/[0.035]"
            }`}
          >
            <div className="flex items-center gap-2">
              {shownCount === 0 ? (
                <>
                  <PackageX aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted" strokeWidth={1.75} />
                  <p className="font-sans text-[12.5px] leading-snug text-ink-muted">Изчерпан</p>
                </>
              ) : product.slug === "bag-milano-avorio" ? (
                // A one-of-one is limited, not "running out".
                <>
                  <Gem aria-hidden className="h-3.5 w-3.5 shrink-0 text-navy" strokeWidth={1.75} />
                  <p className="font-sans text-[12.5px] leading-snug text-navy font-medium">Лимитиран до 1 брой</p>
                </>
              ) : (
                <>
                  <Flame aria-hidden className="h-3.5 w-3.5 shrink-0 text-[#B3121F]" strokeWidth={1.75} />
                  <p className="font-sans text-[12.5px] leading-snug font-medium text-[#B3121F]">
                    {shownCount === 1 ? "Остава последният брой" : `Остават само ${shownCount} броя`}
                  </p>
                </>
              )}
            </div>
            {viewerCount !== null && shownCount > 0 && (
              <div className="flex items-center gap-2">
                <Eye aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted" strokeWidth={1.75} />
                <p className="font-sans text-[12.5px] leading-snug text-ink-soft">
                  {viewerCount} души разглеждат този продукт в момента
                </p>
              </div>
            )}
          </div>
        )}
        {inCollection && <BoxLine text="Луксозна велурена кутия LORENZO RICCI" />}
        {velvetBox && <BoxLine text="Луксозна кутия LORENZO RICCI" />}
        {inCollection && <WarrantyLine text="Доживотна гаранция" href={"/warranty/jewelry"} />}
        {product.category === "watches" && <WarrantyLine text="5 години гаранция" href={"/warranty/jewelry#chasovnici"} />}
        {/* Order (owner, 12.11.2026): box -> lifetime/watch warranty -> 30-day exchange (all products) */}
        <ExchangeLine text="30 дни лесна замяна" href="/policies/returns" first={!inCollection && !velvetBox && product.category !== "watches"} />
        {/* Gold jewellery only (Product.metal unset = gold). Not on the women's collection (owner, 27.11.2026): the classic jewellery keeps it */}
        {product.category === "jewellery" && !inCollection && (product.metal ?? "gold") === "gold" && <GoldLine text="18 карата PVD" />}
        {/* Watches, 01.12-21.12 only (lib/christmas-delivery.ts) */}
        {product.category === "watches" && <ChristmasDeliveryLine className="mt-2 font-sans text-[13px] leading-snug font-medium text-[#2E6B3F]" />}
        {/* Cardholders while the watch gift runs (lib/watch-gift.ts): every watch comes with one free */}
        {product.category === "cardholders" && watchGiftActive() && (
          <p data-testid="watch-gift-line" className="mt-2 font-sans text-[13px] leading-snug text-[#2E6B3F]">
            <Link href="/watches" className="underline underline-offset-2 decoration-[#2E6B3F]/40 hover:decoration-[#2E6B3F]">{WATCH_GIFT_TEXT.cardholderLine}</Link>
          </p>
        )}
        {/* 1+1 group (lib/one-plus-one.ts): "2 картодържателя за €65 ..." and the free second one, picked here */}
        {opo && !twoBoxes && <OnePlusOneLine badge={opo.text.bg.badge} line={opoPriceLineBg(product.slug)} size="page" />}
        {opo && !twoBoxes && (
          isCollectionSlug(product.slug)
            ? <CollectionFreePicker items={freeItems} currentName={product.name} selfSlug={product.slug} matchSlug={collectionMatchOf(product.slug)} selected={picked?.slug ?? null} onSelect={choosePick} onRemove={removePick} text={FREE_PICKER_BG} />
            : <OnePlusOnePicker title={opo.text.bg.pickTitle} options={pickOptions} selected={picked?.slug ?? null} onSelect={setPick} soldOutLabel="Изчерпан" />
        )}
      </div>

      {/* Women's collection: two numbered boxes (your piece + its selectors, the free second piece), the summary and the button
          (components/product/CollectionTwoBoxes.tsx). Sold out (no 1+1): the plain button. */}
      {giftBoxes ? (
        <CollectionTwoBoxes
          t={clutchGift ? TWO_BOX_CLUTCH_BG : TWO_BOX_WATCH_BG}
          current={{ name: product.name, image: product.coverImage, priceText: price.text, type: "bracelet" /* unused for watches / clutches */ }}
          selectors={colourRow}
          items={giftItems}
          selfSlug={product.slug}
          matchSlug={clutchMatchShown}
          pickerText={clutchGift ? FREE_PICKER_CLUTCH_BG : FREE_PICKER_WATCH_BG}
          picked={pickedGift}
          pickedLabel={clutchGift && pickedGift ? <>{giftDisplayName(pickedGift.slug)} – <span className="font-semibold text-[#2F6B3B]">Безплатно</span></> : undefined}
          onSelect={choosePick}
          totalText={price.text}
          // struck (owner, 14.11.2026): the watch's own struck price (€140 while on sale) + the cardholder's €65 = €205
          struckText={pickedGift ? eurText((isOnSale(product) ? (product.originalPrice as number) : product.price) + giftPrice) : null}
          cta={cta}
        />
      ) : twoBoxes ? (
        <CollectionTwoBoxes
          t={cardOpo ? TWO_BOX_CARD_BG : TWO_BOX_BG}
          current={{ name: product.name, image: product.coverImage, priceText: opoPairPriceBg(product.price, 0) /* "€109", like the totals */, type: product.slug.startsWith("necklace") ? "necklace" : "bracelet", sizeLine: product.sizeLine }}
          selectors={(typeRow || colourRow || modelRow) ? (
            <div className="flex flex-col gap-4">
              {typeRow && <CollectionModelRow row={typeRow} current={product.slug} hrefPrefix="/products/" onPrefetch={prefetchMainImage} onSelect={rowSwitch} />}
              {colourRow}
              {modelRow && <CollectionModelRow row={modelRow} current={product.slug} hrefPrefix="/products/" onPrefetch={prefetchMainImage} onSelect={rowSwitch} />}
            </div>
          ) : null}
          items={freeItems}
          selfSlug={product.slug}
          matchSlug={cardOpo ? null : collectionMatchOf(product.slug)}
          pickerText={cardOpo ? FREE_PICKER_CARD_BG : FREE_PICKER_BG}
          picked={picked ? freeItems.find((i) => i.slug === picked.slug) ?? null : null}
          onSelect={choosePick}
          totalText={opoPairPriceBg(product.price, picked ? pickedPrice : 0)}
          struckText={picked ? opoPairPriceBg(product.price + pickedPrice, 0) : null /* the two prices together, same € format */}
          cta={cta}
        />
      ) : inCollection && cta}

      {/* How to pay, one line under the price (not for a prepayment product) */}
      {effectiveInStock && !requiresPrepayment(product) && (
        CARD_PAYMENTS_ENABLED
          ? <PayLine text="Наложен платеж или карта (−5% допълнително)" marks={true} />
          : <PayLine text="Наложен платеж" marks={false} />
      )}

      {/* Clutch with every cardholder sold out: it sells alone - say so plainly */}
      {clutchSolo && (
        <p data-testid="clutch-solo" className="font-sans text-[13px] leading-snug text-ink-soft border border-border bg-ivory px-4 py-3">{CLUTCH_SOLO_BG}</p>
      )}

      {/* Features */}
      <ul className="flex flex-col gap-2.5">
        {product.features.slice(0, featuresLimit).map((f) => (
          <li key={f} className="flex items-start gap-3 text-sm">
            <span className="text-navy mt-0.5 flex-shrink-0 text-xs">◈</span>
            <span className="font-sans font-light text-ink-soft leading-relaxed tracking-wide">{f}</span>
          </li>
        ))}
      </ul>

      {/* 2026 collection: "Детайли" rows that have a value + the box line (nothing for other products) */}
      <ProductDetails title="Детайли" rows={product.details} note={product.deliveryNote} />

      {/* Natural-variation note: above the CTA on desktop so it's read before ordering;
          on phones it sits right under the button instead (owner: a text block on top
          of the button reads badly there). Same text, one of the two renders. */}
      {product.materialNote && (
        <p className="hidden sm:block font-sans text-xs font-light text-ink-soft leading-relaxed tracking-wide border-l-2 border-navy/20 pl-3">
          {product.materialNote}
        </p>
      )}

      {/* CTA (a women's-collection piece has it right after the picker, further up) */}
      {!twoBoxes && !inCollection && cta}

      {/* Phones: the natural-variation note goes under the button (see above). */}
      {product.materialNote && (
        <p className="sm:hidden font-sans text-[11px] font-light text-ink-muted leading-relaxed tracking-wide">
          {product.materialNote}
        </p>
      )}

      {/* Viber quick order - hidden via SHOW_VIBER (flip the flag to bring it back) */}
      {SHOW_VIBER && (
      <div className="flex flex-col gap-3 -mt-2">
        <div className="flex items-center gap-3">
          <div className="flex-1 h-px bg-ink-faint/20" />
          <span className="font-sans text-[10px] text-ink-muted tracking-[0.18em] uppercase">или</span>
          <div className="flex-1 h-px bg-ink-faint/20" />
        </div>
        <a
          href={VIBER_LINK}
          onClick={handleViberClick}
          className="inline-flex w-full items-center justify-center gap-2.5 border border-[#7360F2]/40 text-charcoal font-sans font-light text-xs tracking-[0.22em] uppercase px-8 py-4 transition-all duration-300 hover:bg-[#7360F2]/[0.06] hover:border-[#7360F2]/70 active:scale-[0.98]"
        >
          <ViberIcon className="w-5 h-5 flex-shrink-0" />
          Поръчай директно по Viber
        </a>
        <p className="text-center font-sans text-[11px] text-ink-muted tracking-wide">
          или ни добавете: <span className="text-ink-soft">+359 888 081 811</span>
        </p>
      </div>
      )}

      <StickyCartBar product={product} effectiveInStock={effectiveInStock} onAdd={handleAdd} pairLabel={ctaPairLabel} chooseLabel={chooseLabel} onChoose={goToBox2} />

      {/* Trust strip */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-0 border border-border">
        {[
          {
            // Watches: 5-year commercial guarantee. Jewellery: lifetime. Leather: no
            // warranty is offered (owner, 2026-09-27), so the tile stays craftsmanship.
            label: product.category === "watches"
              ? "5 години търговска гаранция"
              : product.category === "jewellery"
              ? "Доживотна гаранция"
              : "Майсторска изработка",
            Icon: Award,
            href: product.category === "watches" ? "/warranty/jewelry#chasovnici" : product.category === "jewellery" ? "/warranty/jewelry" : undefined,
          },
          { label: "Доставка за 1–2 работни дни с Еконт", Icon: Truck,  href: undefined },
          { label: "Преглед и тест",              Icon: Eye,       href: undefined },
        ].map(({ label, Icon, href }, i, all) => {
          const inner = (
            <>
              <Icon className="w-4 h-4 text-ink-muted flex-shrink-0" strokeWidth={1.5} />
              <p className={`font-sans text-[11px] font-light tracking-wide leading-snug ${
                href ? "text-navy border-b border-transparent hover:border-navy/30 transition-colors duration-200" : "text-ink-soft"
              }`}>
                {label}
              </p>
            </>
          );
          // Three cells (the 30-day exchange moved up by the price, owner 12.11.2026): one even row of three on desktop;
          // on a phone two cells, then the third across the full width (no empty half-cell).
          const last = i === all.length - 1;
          const cls = `py-4 px-5 flex items-center gap-3 ${last ? "col-span-2 lg:col-span-1" : "border-b border-border lg:border-b-0"} ${i === 0 ? "border-r border-border" : ""} ${i === 1 ? "lg:border-r lg:border-border" : ""}`;
          return href ? (
            <Link key={label} href={href} className={`${cls} group hover:bg-ivory-warm transition-colors duration-200`}>
              {inner}
            </Link>
          ) : (
            <div key={label} className={cls}>
              {inner}
            </div>
          );
        })}
      </div>

      {/* Tabs */}
      <div>
        <div className="flex border-b border-border overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`font-sans text-[11px] tracking-widest uppercase px-4 py-3 min-h-[44px] max-[373px]:px-2.5 max-[373px]:tracking-wider max-[349px]:px-2 max-[349px]:text-[10px] transition-all duration-200 ${
                activeTab === tab
                  ? "text-charcoal border-b-2 border-navy -mb-px"
                  : "text-ink-muted hover:text-ink-soft"
              }`}
            >
              {tab === "description" ? "Описание" : tab === "specs" ? "Спецификации" : "Доставка"}
            </button>
          ))}
        </div>

        <div className="pt-5">
          {activeTab === "description" && (
            <div className="flex flex-col gap-4">
              {product.descriptionSections ? (
                product.descriptionSections.map((section, i) => {
                  const paragraphs = Array.isArray(section.body) ? section.body : [section.body];
                  return (
                    <div key={i}>
                      <p className="font-sans text-sm font-medium text-charcoal tracking-wide mb-0.5">
                        {section.heading}
                      </p>
                      {paragraphs.map((para, j) => (
                        <p
                          key={j}
                          className={`font-sans text-sm font-light text-ink-soft leading-relaxed tracking-wide ${j > 0 ? "mt-2" : ""}`}
                        >
                          <BoldedText text={para} />
                        </p>
                      ))}
                    </div>
                  );
                })
              ) : product.tabDescription ? (
                product.tabDescription.map((para, i) => (
                  <p key={i} className="font-sans text-sm font-light text-ink-soft leading-relaxed tracking-wide">
                    {para}
                  </p>
                ))
              ) : (
                <p className="font-sans text-sm font-light text-ink-soft leading-relaxed tracking-wide">
                  {product.description}
                </p>
              )}
            </div>
          )}
          {activeTab === "specs" && (pairSpecs ? (
            // Women's collection 1+1 (owner, 18.11.2026): one section per piece, both following the current choice in place; the rows
            // common to both (Опаковка, Гаранция) once, under the two.
            <div data-testid="specs-pair" className="flex flex-col gap-6">
              <section data-testid="specs-first">
                <SpecsHeading n={1} name={product.name} />
                <SpecRows rows={product.specs.filter((r) => !COMMON_SPEC_LABELS.has(r.label))} />
              </section>
              <section data-testid="specs-second">
                <SpecsHeading n={2} name={secondPiece?.name ?? null} />
                {secondPiece
                  ? <SpecRows rows={secondPiece.specs.filter((r) => !COMMON_SPEC_LABELS.has(r.label))} />
                  : <p className="font-sans text-sm font-light text-ink-soft py-2">Изберете второ бижу, за да видите спецификациите му</p>}
              </section>
              <SpecRows rows={product.specs.filter((r) => COMMON_SPEC_LABELS.has(r.label))} />
            </div>
          ) : (
            <SpecRows rows={product.specs} />
          ))}
          {activeTab === "delivery" && (
            <div className="flex flex-col gap-4 text-sm font-light text-ink-soft leading-relaxed tracking-wide">
              <p><strong className="text-charcoal font-normal">Безплатна доставка</strong> за поръчки над €60</p>
              <p>Доставяме с <strong className="text-charcoal font-normal">Еконт</strong> в цяла България</p>
              <p>Обработваме до 14:00 ч. - изпращаме същия ден. <strong className="text-charcoal font-normal">Доставка за 1–2 работни дни с Еконт</strong>.</p>
              {CARD_PAYMENTS_ENABLED && <p><strong className="text-charcoal font-normal">Плащане с карта</strong> - −5% отстъпка от стоката (до €25).</p>}
              <p><strong className="text-charcoal font-normal">Преглед и тест преди плащане</strong>{CARD_PAYMENTS_ENABLED ? " при наложен платеж" : ""} - право да откажете на място.</p>
              <p><strong className="text-charcoal font-normal">30 дни лесна замяна</strong> - пишете на info@lorenzo-ricci.com</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// The rows shown once under both pieces of the 1+1 in the "Спецификации" tab (lib/new-collection-products.ts puts them last).
const COMMON_SPEC_LABELS = new Set(["Опаковка", "Гаранция"]);

// "Спецификации" rows. An empty value (e.g. a size not measured yet) hides the whole row - customers never see a placeholder like "TBD".
function SpecRows({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <div className="flex flex-col gap-3">
      {rows.filter(({ value }) => value.trim() !== "").map(({ label, value }) => (
        <div key={label} className="flex justify-between gap-4 py-2 border-b border-border">
          <span className="font-sans text-[11px] text-ink-muted tracking-wide uppercase">{label}</span>
          <span className="font-sans text-sm font-light text-charcoal text-right max-w-[60%]">{value}</span>
        </div>
      ))}
    </div>
  );
}

function SpecsHeading({ n, name }: { n: 1 | 2; name: string | null }) {
  return (
    <p className="font-sans text-xs font-medium tracking-[0.12em] uppercase text-charcoal mb-1">
      Бижу {n}{name ? <span className="normal-case tracking-normal font-normal"> – {name}</span> : null}
    </p>
  );
}

// Official Viber logo (Simple Icons), tinted in the Viber brand purple.
function ViberIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="#7360F2" aria-hidden="true">
      <path d="M11.4 0C9.473.028 5.333.344 3.02 2.467 1.302 4.187.696 6.7.633 9.817.57 12.933.488 18.776 6.12 20.36h.003l-.004 2.416s-.037.977.61 1.177c.777.242 1.234-.5 1.98-1.302.407-.44.972-1.084 1.397-1.58 3.85.326 6.812-.416 7.15-.525.776-.252 5.176-.816 5.892-6.657.74-6.02-.36-9.83-2.34-11.546-.596-.55-3.006-2.3-8.375-2.323 0 0-.395-.025-1.037-.017zm.058 1.693c.545-.004.88.017.88.017 4.542.02 6.717 1.388 7.222 1.846 1.675 1.435 2.53 4.868 1.906 9.897v.002c-.604 4.878-4.174 5.184-4.832 5.395-.28.09-2.882.737-6.153.524 0 0-2.436 2.94-3.197 3.704-.12.12-.26.167-.352.144-.13-.033-.166-.188-.165-.414l.02-4.018c-4.762-1.32-4.485-6.292-4.43-8.895.054-2.604.543-4.738 1.996-6.173 1.96-1.773 5.474-2.018 7.11-2.03zm.38 2.602c-.167 0-.303.135-.304.302 0 .167.133.303.3.305 1.624.01 2.946.537 4.028 1.592 1.073 1.046 1.62 2.468 1.633 4.334.002.167.14.3.307.3.166-.002.3-.138.3-.304-.014-1.984-.618-3.596-1.816-4.764-1.19-1.16-2.692-1.753-4.447-1.765zm-3.96.695c-.19-.032-.4.005-.616.117l-.01.002c-.43.247-.816.562-1.146.932-.002.004-.006.004-.008.008-.267.323-.42.638-.46.948-.008.046-.01.093-.007.14 0 .136.022.27.065.4l.013.01c.135.48.473 1.276 1.205 2.604.42.768.903 1.5 1.446 2.186.27.344.56.673.87.984l.132.132c.31.308.64.6.984.87.686.543 1.418 1.027 2.186 1.447 1.328.733 2.126 1.07 2.604 1.206l.01.014c.13.042.265.064.402.063.046.002.092 0 .138-.008.31-.036.627-.19.948-.46.004 0 .003-.002.008-.005.37-.33.683-.72.93-1.148l.003-.01c.225-.432.15-.842-.18-1.12-.004 0-.698-.58-1.037-.83-.36-.255-.73-.492-1.113-.71-.51-.285-1.032-.106-1.248.174l-.447.564c-.23.283-.657.246-.657.246-3.12-.796-3.955-3.955-3.955-3.955s-.037-.426.248-.656l.563-.448c.277-.215.456-.737.17-1.248-.217-.383-.454-.756-.71-1.115-.25-.34-.826-1.033-.83-1.035-.137-.165-.31-.265-.502-.297zm4.49.88c-.158.002-.29.124-.3.282-.01.167.115.312.282.324 1.16.085 2.017.466 2.645 1.15.63.688.93 1.524.906 2.57-.002.168.13.306.3.31.166.003.305-.13.31-.297.025-1.175-.334-2.193-1.067-2.994-.74-.81-1.777-1.253-3.05-1.346h-.024zm.463 1.63c-.16.002-.29.127-.3.287-.008.167.12.31.288.32.523.028.875.175 1.113.422.24.245.388.62.416 1.164.01.167.15.295.318.287.167-.008.295-.15.287-.317-.03-.644-.215-1.178-.58-1.557-.367-.378-.893-.574-1.52-.607h-.018z" />
    </svg>
  );
}
