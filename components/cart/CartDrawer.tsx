"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useCartStore, CART_RESERVATION_MS } from "@/lib/store";
import { useGiftLines } from "@/lib/use-gifts";
import { CheckoutForm } from "./CheckoutForm";
import { CartCrossSell } from "./CartCrossSell";
import { watchJewelDiscounts } from "@/lib/watch-jewel";
import { CartGiftRow } from "./GiftRow";
import { trackWithCapi, firstInitiateCheckout, genEventId } from "@/lib/fbq";
import { opoLines } from "@/lib/bundles";
import { opoFreeUnits, opoPairLineDiscounts, opoOddPairs, opoOddPairsMessage } from "@/lib/one-plus-one";
import { DrawerTop, ReserveLine, LineItem, SumRow, TotalRow, TrustRow, type TrustIcon } from "./drawer-ui";
import { isOnSale } from "@/lib/price";
import { cartSavingsEur } from "@/lib/cart-savings";
import { BG_SHIPPING_LABEL, bgShippingCost } from "@/lib/shipping-rules";
import { CartGiftChooser } from "./CartGiftChooser";
import { getProductBySlug } from "@/lib/products";
import { useLeatherStock } from "@/lib/use-gifts";
import { useCountry } from "@/lib/country";
import { displayPrice } from "@/lib/price";
import { CLUTCH_GIFT_CHOICES, isGiftClutch, matchingCardholder } from "@/lib/gifts";
import type { CartItem } from "@/lib/types";
import { ChristmasDeliveryLine } from "@/components/ui/ChristmasDeliveryLine";
import { fmtAvg, fmtCount, type ReviewStats } from "@/lib/site-reviews-shared";


const CART_TIMEOUT = CART_RESERVATION_MS / 1000;

// The third icon under the button follows the cart (owner, 23.11.2026): jewellery -> lifetime warranty, watch -> 5 years, leather
// only -> 30-day easy exchange; a mixed cart -> the one of its dearest product.
function cartWarranty(items: CartItem[]): { icon: TrustIcon; label: string } {
  const kindOf = (c: string) => (c === "watches" ? "watch" : c === "jewellery" ? "jewel" : "leather");
  const top = items.reduce<CartItem | null>((best, i) => (!best || i.product.price > best.product.price ? i : best), null);
  const kind = top ? kindOf(top.product.category) : "jewel";
  return kind === "watch" ? { icon: "shield", label: "5 години гаранция" }
    : kind === "jewel" ? { icon: "shield", label: "Доживотна гаранция" }
    : { icon: "return", label: "30 дни лесна замяна" };
}

export function CartDrawer({ reviewStats }: { reviewStats?: ReviewStats | null }) {
  const { isOpen, closeCart, items, removeItem, updateQuantity, totalPrice, totalItems, bundleDiscount,
    pendingCheckout, clearPendingCheckout, addLineGift } =
    useCartStore();
  const [showCheckout, setShowCheckout] = useState(false);
  // Owner, 01.12.2026: nothing pops up between the cart and the checkout any more. The 1+1 free piece (CartCrossSell) and a
  // clutch's free cardholder ("Избери си подаръка", CartGiftChooser) are chosen IN the cart; "Продължи към плащане" is never blocked.
  // The order was refused because a clutch's chosen cardholder just ran out: this message heads the cart's gift choice.
  const [giftSoldOutMsg, setGiftSoldOutMsg] = useState<string | null>(null);
  const liveStock = useLeatherStock(isOpen);
  const country = useCountry();
  const drawerRef = useRef<HTMLDivElement>(null);
  // Free gift cardholders for the clutches in the cart - display only, never cart items, so
  // they stay out of the subtotal, the free-shipping threshold and every discount.
  const giftLines = useGiftLines(items);
  const subtotal = totalPrice();
  const { totalDiscount } = bundleDiscount();
  const afterBundles = subtotal - totalDiscount;
  // Promo codes are switched off (owner, 08.11.2026 - lib/promo.ts PROMO_CODES_ENABLED): no field, no promo discount.
  const promoDiscount = 0;
  const total = afterBundles - promoDiscount;
  // The card saving is shown only in the checkout, on the card payment option (owner, 08.11.2026).
  const count = totalItems();
  // The redesigned cart step (owner, 08.11.2026): one "Спестявате" = every saving together (sale prices, sets incl. 1+1, promo). Shared with the checkout summary so both always show the same number (lib/cart-savings.ts).
  const allSavings = cartSavingsEur(items, totalDiscount, promoDiscount);
  const freeUnits = opoFreeUnits(opoLines(items));
  // Yachting "2 for €99" (lib/one-plus-one.ts): each paired watch shows its share (€49,50 + €49,50); an odd count can't go on.
  const pairOff = opoPairLineDiscounts(opoLines(items));
  const oddPairs = opoOddPairs(opoLines(items));
  // A watch in the cart: one unit of each "Допълнете визията" piece shows at €19 (lib/watch-jewel.ts; display only, the saving is
  // already in totalDiscount).
  const watchJewel = watchJewelDiscounts(items);
  const eur = (n: number) => `€${Number.isInteger(Math.round(n * 100) / 100) ? Math.round(n) : n.toFixed(2).replace(".", ",")}`;
  // Delivery: a flat €5 per order (lib/shipping-rules.ts, owner 01.12.2026); the cart's "Общо" = goods + delivery, like the checkout.
  const shipping = bgShippingCost();

  // ── Cart countdown timer ────────────────────────────────────────────────────
  // The reservation countdown runs from the saved start (lib/store.ts reservedAt), so a reload or a reopened tab continues it
  // instead of starting again at 15:00.
  const reservedAt = useCartStore((s) => s.reservedAt);
  const [nowTs, setNowTs] = useState(() => Date.now());
  useEffect(() => {
    if (!reservedAt) return;
    setNowTs(Date.now());
    const id = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [reservedAt]);
  const timeLeft = reservedAt ? Math.max(0, Math.ceil((CART_RESERVATION_MS - (nowTs - reservedAt)) / 1000)) : CART_TIMEOUT;

  const timerMM = String(Math.floor(timeLeft / 60)).padStart(2, "0");
  const timerSS = String(timeLeft % 60).padStart(2, "0");
  // ───────────────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!isOpen) setShowCheckout(false);
  }, [isOpen]);

  const goCheckout = () => {
    setShowCheckout(true);
    const now = useCartStore.getState().items;
    if (firstInitiateCheckout(`bg:${useCartStore.getState().reservedAt ?? "none"}`)) trackWithCapi("InitiateCheckout", {
      content_ids: now.map((i) => i.product.sku),
      num_items:   now.reduce((s, i) => s + i.quantity, 0),
      value:       total,
      currency:    "EUR",
    }, genEventId("IC"));
  };
  // The first clutch line still owed a cardholder (lib/gifts.ts) and the cardholders that can
  // be its free one (in stock, not already used up by the cart); a clutch's matching colour first.
  const owesGift = (i: CartItem) =>
    isGiftClutch(i.product.slug) && (i.giftSlugs?.length ?? 0) < i.quantity;
  const giftlessLine = items.find(owesGift);
  const giftSuggestions = giftlessLine
    ? CLUTCH_GIFT_CHOICES.flatMap((slug) => {
        const p = getProductBySlug(slug);
        if (!p || !p.inStock) return [];
        const used = items.reduce((n, i) => n + (i.product.slug === slug ? i.quantity : 0) + (i.giftSlugs ?? []).filter((g) => g === slug).length, 0);
        if ((liveStock?.[slug] ?? p.stock ?? 1) - used <= 0) return [];
        return [{ slug, name: p.name, image: p.coverImage, priceText: displayPrice(p, country).text }];
      }).sort((a, b) => Number(b.slug === matchingCardholder(giftlessLine.product.slug)) - Number(a.slug === matchingCardholder(giftlessLine.product.slug)))
    : [];
  const chooseGift = (slug: string) => {
    if (!giftlessLine) return;
    addLineGift(giftlessLine.product.id, slug);
    setGiftSoldOutMsg(null);   // another line (or unit) still without one: the block stays and asks for the next
  };
  const giftText = { title: giftSoldOutMsg ?? "Избери си подаръка – портфейл за карти към клъча", sub: giftSoldOutMsg ? "Изберете друг – безплатно към клъча:" : "Към всеки клъч получавате портфейл за карти от крокодилска кожа безплатно. Изберете го с едно докосване:", free: "Безплатно" };
  const startCheckout = goCheckout;

  // Recovery link landed → jump straight to the checkout step.
  useEffect(() => {
    if (pendingCheckout && items.length > 0) {
      setShowCheckout(true);
      clearPendingCheckout();
    }
  }, [pendingCheckout, items.length, clearPendingCheckout]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeCart();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [closeCart]);

  useEffect(() => {
    document.body.style.overflow = isOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [isOpen]);

  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-charcoal/60 backdrop-blur-xs z-[70] transition-opacity duration-400 ${
          isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        onClick={closeCart}
      />

      {/* Drawer */}
      <div
        ref={drawerRef}
        className={`fixed top-0 right-0 h-full w-full sm:w-[440px] bg-white z-[80] flex flex-col shadow-2xl transition-transform duration-400 ease-out ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
        role="dialog"
        aria-label="Количка"
      >
        {/* Header - checkout step: same light style as the cart, with the way back to the cart in it */}
        {showCheckout ? (
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <button
              onClick={() => setShowCheckout(false)}
              className="flex items-center gap-2 min-h-[44px] -my-2 pr-3 font-sans text-sm font-medium text-navy/70 transition-colors hover:text-navy"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden><path d="M8.5 2.5 4 7l4.5 4.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
              Количка
            </button>
            <h2 className="font-serif text-[20px] text-navy">Поръчка</h2>
            <button onClick={closeCart} aria-label="Затвори" className="flex items-center justify-center min-h-[44px] min-w-[44px] -my-2 -mr-3 text-2xl leading-none text-navy/60 transition-colors hover:text-navy">×</button>
          </div>
        ) : (
        <>
          <DrawerTop title={count > 0 ? `Количка · ${count} ${count === 1 ? "продукт" : "продукта"}` : "Количка"} onClose={closeCart} closeLabel="Затвори" />
          {items.length > 0 ? (
            <ReserveLine expired={timeLeft === 0}>
              {timeLeft > 0 ? <>Продуктите са запазени за вас <span className="font-medium text-charcoal tabular-nums">{timerMM}:{timerSS}</span> мин.</> : "Времето за резервация изтече."}
            </ReserveLine>
          ) : <div className="border-b border-border" />}
        </>
        )}



        {/* Countdown in the checkout step: the same small line as in the cart */}
        {items.length > 0 && showCheckout && (
          <div className="pt-3">
            <ReserveLine expired={timeLeft === 0}>
              {timeLeft > 0 ? <>Продуктите са запазени за вас <span className="font-medium text-charcoal tabular-nums">{timerMM}:{timerSS}</span> мин.</> : "Времето за резервация изтече."}
            </ReserveLine>
          </div>
        )}

        {showCheckout ? (
          <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6 sm:py-6">
            <CheckoutForm
              items={items}
              total={total}
              onSuccess={() => {
                closeCart();
                setShowCheckout(false);
              }}
              onGiftSoldOut={(msg) => {
                setShowCheckout(false);   // back to the cart: its "Избери си подаръка" block asks for another one
                setGiftSoldOutMsg(msg);
              }}
            />
          </div>
        ) : items.length === 0 ? (
          <div data-testid="drawer-empty" className="flex-1 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="font-serif text-[22px] text-navy">Количката е празна</p>
            <p className="font-sans text-[13px] text-ink-muted">Добавете продукти, за да продължите</p>
            <button onClick={closeCart} className="btn-outline mt-3">Продължи пазаруването</button>
          </div>
        ) : (
          <>
            {/* Items + the 1+1 upsell / cross-sell */}
            <div className="flex-1 overflow-y-auto px-5 sm:px-6 pb-4">
              {items.map(({ product, quantity }, idx) => {
                const gifts = giftLines.filter((g) => g.clutchSlug === product.slug);
                const free = freeUnits[idx] ?? 0;   // units the 1+1 makes free: "€109" struck + "Безплатно" (display only)
                const paid = quantity - free;
                return (
                  <Fragment key={product.id}>
                    <LineItem
                      image={product.coverImage}
                      name={product.name}
                      quantity={quantity}
                      canInc={!(product.stock != null && quantity >= product.stock)}
                      onDec={() => updateQuantity(product.id, quantity - 1)}
                      onInc={() => updateQuantity(product.id, quantity + 1)}
                      onRemove={() => removeItem(product.id)}
                      priceText={paid > 0 ? eur(product.price * paid - (watchJewel.get(product.slug) ?? 0) - (pairOff[idx] ?? 0)) : null}
                      originalText={paid > 0 && isOnSale(product) ? eur((product.originalPrice as number) * paid) : null}
                      free={free > 0 ? { count: free, unitText: eur(product.price) } : null}
                      freeText="Безплатно"
                      labels={{ dec: "Намали количеството", inc: "Увеличи количеството", remove: "Премахни" }}
                    />
                    {gifts.map((g) => <CartGiftRow key={g.giftSlug} gift={g} />)}
                  </Fragment>
                );
              })}
              <CartGiftChooser title={giftText.title} sub={giftText.sub} choices={giftSuggestions} freeText={giftText.free} onChoose={chooseGift} />
              <CartCrossSell />
            </div>

            {/* Footer: summary, button, 3 icons */}
            <div className="px-5 sm:px-6 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] border-t border-border bg-white">
              <div className="flex flex-col gap-1.5">
                {allSavings > 0 && <SumRow label="Спестявате" value={`−${eur(allSavings)}`} tone="free" testId="drawer-discount" />}
                <SumRow label={BG_SHIPPING_LABEL} value={eur(shipping)} testId="drawer-shipping" />
                <TotalRow label="Общо" value={eur(total + shipping)} />
              </div>
              {/* 01.12-21.12 only (lib/christmas-delivery.ts) */}
              <ChristmasDeliveryLine className="mt-2 font-sans text-[12px] font-medium text-[#2E6B3F] text-center" />

              {/* Social proof right above the button (owner, 23.11.2026); the one site-wide number, lib/site-reviews.ts */}
              {reviewStats && (
                <p data-testid="drawer-rating" className="mt-3 font-sans text-[11px] font-light text-ink-muted text-center tracking-wide">
                  <span className="text-navy" aria-hidden>★</span> {fmtAvg(reviewStats.avg)} от {fmtCount(reviewStats.count)} клиенти
                </p>
              )}
              {oddPairs.length > 0 && (
                <p data-testid="drawer-pairs-only" role="alert" className="mt-3 font-sans text-[12.5px] leading-snug font-medium text-[#B3121F] text-center">
                  {opoOddPairsMessage(oddPairs[0])}
                </p>
              )}
              <button
                data-testid="drawer-checkout"
                onClick={oddPairs.length > 0 ? () => document.querySelector("[data-testid=yachting-pair-cart]")?.scrollIntoView({ behavior: "smooth", block: "center" }) : startCheckout}
                aria-disabled={oddPairs.length > 0}
                style={oddPairs.length > 0 ? { opacity: 0.55 } : undefined}
                className={`btn-primary w-full ${reviewStats ? "mt-2" : "mt-4"} py-4 text-[12px] font-semibold`}
              >
                Продължи към плащане
              </button>
              <TrustRow items={[
                { icon: "cash", label: "Наложен платеж" },
                { icon: "eye", label: "Преглед преди плащане" },
                cartWarranty(items),
              ]} />
            </div>
          </>
        )}
      </div>
    </>
  );
}
