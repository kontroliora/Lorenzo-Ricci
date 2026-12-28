"use client";
import { Fragment, useState, useRef, useEffect, useMemo } from "react";
import type { CartItem } from "@/lib/types";
import { BG_CART_SESSION_KEY } from "@/lib/cart-session-keys";
import { useCartStore } from "@/lib/store";
import { BG_SHIPPING_EUR, BG_SHIPPING_LABEL, bgShippingCost } from "@/lib/shipping-rules";
import { cardDiscountEur, cardDiscountIsCapped, CARD_DISCOUNT_CAP_EUR } from "@/lib/card-discount";
import { calcBundleDiscount, bundleLineText, opoLines } from "@/lib/bundles";
import { opoOddPairs, opoOddPairsMessage } from "@/lib/one-plus-one";
import { clutchGiftLabel } from "@/lib/gifts";
import { getProductBySlug } from "@/lib/products";
import { isValidFullName, FULL_NAME_ERROR_BG } from "@/lib/full-name";
import { isValidPhoneBg, PHONE_ERROR_BG } from "@/lib/phone-bg";
import { suggestEmail } from "@/lib/email-typo";
import { useGiftLines } from "@/lib/use-gifts";
import { trackFbEvent, rememberMatchKeys } from "@/lib/fbq";
import { logCheckoutFailure } from "@/lib/checkout-log";
import { eurText, requiresPrepayment, PREPAYMENT_THRESHOLD_EUR } from "@/lib/price";
import { CARD_PAYMENTS_ENABLED, PENDING_ORDER_KEY, type PaymentMethod } from "@/lib/payments";
import { saveCardCartSnapshot } from "@/lib/card-cart-snapshot";
import { newOrderRef } from "@/lib/order-ref";
import {
  BrandMark, CoCheck, CoField, CoLegal, CoRadioCard, CoSection, CoSubmit, CoSummary, CoTrust, IconHome, IconOffice, PaymentMarks, SecureNote, coInput, coLegalLink,
  type SummaryLine, type SummaryRow,
} from "@/components/checkout/ui";
import { EcontOfficePicker, useEcontOffices } from "@/components/checkout/EcontOfficePicker";
import { officeLabel } from "@/lib/econt-label";
import { cartSavingsEur } from "@/lib/cart-savings";

// ─── Shipping options ────────────────────────────────────────────────────────
// What the customer is told is missing (the field names in the red summary above the button).
const PICK_OFFICE_BG = "Изберете офис на Еконт";
const FIELD_LABEL_BG: Record<string, string> = { name: "Две имена", phone: "Телефон", email: "Имейл", city: "Град", address: "Адрес", postCode: "Пощенски код", officeAddress: "Офис на Еконт" };

const SHIPPING_OPTIONS = [
  { id: "econt-office",  label: "Доставка чрез Еконт до офис",  courier: "econt", price: BG_SHIPPING_EUR },
  { id: "home-address",  label: "Доставка чрез Еконт до адрес", courier: "home",  price: BG_SHIPPING_EUR },
] as const;


// Same contact as the product-page Viber fallback (ProductInfo.tsx) - kept as a
// local literal here since prepayment orders are an interim, manual-only path.
const PREPAYMENT_VIBER_LINK = "viber://chat?number=%2B359888081811";
const PREPAYMENT_PHONE = "+359 888 081 811";

type ShippingId = (typeof SHIPPING_OPTIONS)[number]["id"];

// ─── Props ───────────────────────────────────────────────────────────────────
interface CheckoutFormProps {
  items: CartItem[];
  total: number; // after bundle + promo discounts
  promoCode?: string;
  promoDiscount?: number;
  promoRate?: number; // fraction of the applied code - for the "-X%" label (10% / 5%)
  onSuccess: () => void;
  /** /api/order refused a clutch's chosen cardholder that just ran out (code gift_sold_out): the choice is already dropped from the
   *  cart; the drawer goes back to the cart and asks for another one. */
  onGiftSoldOut?: (message: string) => void;
}

export function CheckoutForm({ items, total, promoCode, promoDiscount = 0, promoRate = 0.10, onSuccess, onGiftSoldOut }: CheckoutFormProps) {
  const { clearCart, dropLineGift } = useCartStore();
  const { totalDiscount, active: activeBundles } = calcBundleDiscount(items);
  // Free gift cardholders for the clutches - shown only; the order payload below still carries
  // just the paid lines, and the server adds (and stocks) the gifts itself.
  const giftLines = useGiftLines(items);
  const allSavings = cartSavingsEur(items, totalDiscount, promoDiscount);

  // €1500+ items: cash-on-delivery is not offered - no card/PSP integration exists
  // yet, so the honest interim behaviour is to block normal checkout and route the
  // customer to arrange payment directly, rather than show a non-functional
  // "pay by card" control. Replace this block once a real prepayment flow exists.
  const needsPrepayment = items.some((i) => requiresPrepayment(i.product));
  // Warranty in the trust line follows the cart (owner, 09.11.2026): watches 5 years, jewellery lifetime; both (or neither) = both.
  const hasWatch = items.some((i) => i.product.category === "watches");
  const hasJewel = items.some((i) => i.product.category === "jewellery");
  const warrantyLine = hasWatch && !hasJewel ? "5 г. гаранция на часовниците"
    : hasJewel && !hasWatch ? "Доживотна гаранция на бижутата"
    : "5 г. гаранция на часовниците · Доживотна на бижутата";

  // Seed contact fields from a recovered session (abandoned-cart link) so the
  // customer doesn't retype anything. Read once at mount from the store.
  const [form, setForm] = useState(() => {
    const p = useCartStore.getState().recoveryPrefill;
    return {
      name:  p?.name  ?? "",
      phone: p?.phone ?? "",
      email: p?.email ?? "",
      city: "",
      postCode: "",
      officeAddress: "",     // the chosen office's label (or the text typed by hand when Econt's list is unavailable)
      officeCity: "",        // the city of the chosen office: it becomes the order's city
      homeAddress: "",       // delivery to an address: kept apart from the office, so switching the method never mixes them
      econtOfficeCode: "",   // code of the office / automat chosen from Econt's list ("" = typed by hand)
      notes: "",
      smsMarketingConsent:   false,
      emailMarketingConsent: true,
    };
  });
  const [shippingId, setShippingId] = useState<ShippingId>("econt-office");
  // Cash on delivery stays the default; card (Stripe Checkout) is an opt-in and never offered for prepayment carts.
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cod");
  const [submitting, setSubmitting]         = useState(false);
  const [submitted, setSubmitted]           = useState(false);
  const purchaseFired  = useRef(false);
  // Double-submit protection: a synchronous lock (a second click in the same tick sees the state still "not submitting") and ONE order
  // reference per attempt (the idempotency key: /api/order treats the same reference twice as the same order, never a second row).
  const submitLock     = useRef(false);
  const attemptRef     = useRef<{ fp: string; ref: string } | null>(null);
  // "Вече имате поръчка…": the server found an order of this e-mail / phone with the same product in the last 24 h (409 possible_duplicate).
  const [dupPrompt, setDupPrompt] = useState<{ ref: string; at: string } | null>(null);
  const [noNewOrder, setNoNewOrder] = useState(false);   // the customer answered "Не, имам само тази": thank-you screen, no new order
  const sessionIdRef   = useRef("");
  const saveTimerRef   = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phoneTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Generate a stable session ID for this checkout attempt
  useEffect(() => {
    let id = sessionStorage.getItem(BG_CART_SESSION_KEY);
    if (!id) { id = crypto.randomUUID(); sessionStorage.setItem(BG_CART_SESSION_KEY, id); }
    sessionIdRef.current = id;
  }, []);

  // The checkout ended in an order: stop any capture still waiting (a late save would reopen the cart) and start the next cart with a
  // NEW id, so this one is never written again. close = also mark this cart converted on the server (the order did not carry its id).
  const endCartSession = (close: boolean) => {
    if (saveTimerRef.current)  { clearTimeout(saveTimerRef.current);  saveTimerRef.current = null; }
    if (phoneTimerRef.current) { clearTimeout(phoneTimerRef.current); phoneTimerRef.current = null; }
    const old = sessionIdRef.current;
    if (close && old) {
      fetch("/api/cart-session", {
        method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: old, close: true }),
      }).catch(() => {});
    }
    const next = crypto.randomUUID();
    sessionIdRef.current = next;
    try { sessionStorage.removeItem(BG_CART_SESSION_KEY); sessionStorage.setItem(BG_CART_SESSION_KEY, next); } catch { /* private mode */ }
  };

  // Coming back from Stripe with the browser's Back button can restore this page frozen mid-redirect
  // (bfcache) - give the customer a working button again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) { submitLock.current = false; setSubmitting(false); } };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const cartItemsPayload = () => items.map((i) => ({
    name:       i.product.name,
    sku:        i.product.sku,
    slug:       i.product.slug,
    price:      i.product.price,
    currency:   i.product.currency,
    quantity:   i.quantity,
    coverImage: i.product.coverImage,
  }));

  // Meta matching: keep the SHA-256 of a whole e-mail / mobile number (never the plain value) for the next ad events.
  useEffect(() => {
    const t = setTimeout(() => { void rememberMatchKeys({ email: form.email, phone: form.phone }, "bg"); }, 800);
    return () => clearTimeout(t);
  }, [form.email, form.phone]);

  // Phone-first capture: fires as soon as phone has ≥10 digits, even before email.
  // Captured regardless of consent - the customer's real consent value is sent
  // along and stored; the send policy is decided server-side.
  useEffect(() => {
    if (form.phone.replace(/\D/g, "").length < 10) return;
    if (items.length === 0) return;

    if (phoneTimerRef.current) clearTimeout(phoneTimerRef.current);
    phoneTimerRef.current = setTimeout(() => {
      fetch("/api/cart-session", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId:    sessionIdRef.current,
          phone:        form.phone.trim(),
          name:         form.name || undefined,
          items:        cartItemsPayload(),
          subtotal:     total,
          emailConsent: form.emailMarketingConsent,
        }),
      }).catch(() => {});
    }, 1500);

    return () => { if (phoneTimerRef.current) clearTimeout(phoneTimerRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.phone, form.emailMarketingConsent, form.name, items, total]);

  // Email capture: fires the moment the email looks valid - even if the customer
  // hasn't ticked consent or pressed submit. Adds email (+ phone if known).
  useEffect(() => {
    if (!form.email.includes("@")) return;
    if (items.length === 0) return;

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      fetch("/api/cart-session", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId:    sessionIdRef.current,
          email:        form.email,
          phone:        form.phone.replace(/\D/g, "").length >= 10 ? form.phone.trim() : undefined,
          name:         form.name || undefined,
          items:        cartItemsPayload(),
          subtotal:     total,
          emailConsent: form.emailMarketingConsent,
        }),
      }).catch(() => {});
    }, 1200);

    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.email, form.emailMarketingConsent, form.phone, form.name, items, total]);
  const [errors, setErrors]                 = useState<Record<string, string>>({});
  const [submitError, setSubmitError]       = useState("");
  const [formSummary, setFormSummary]       = useState("");   // red line above the button: what stopped the order (never a silent button)
  const [orderRef, setOrderRef]             = useState("");
  const [submittedTotal, setSubmittedTotal] = useState(0);
  // What the server actually gave as gifts (it can swap a sold-out cardholder for Bianco, or drop it).
  const [gifted, setGifted] = useState<{ gifts: { name: string; qty: number; forName: string }[]; notes: string[] }>({ gifts: [], notes: [] });

  // ── Derived values ─────────────────────────────────────────────────────────
  const isCardPay        = paymentMethod === "card" && !needsPrepayment;
  // Delivery: a flat €5 per order (lib/shipping-rules.ts, owner 01.12.2026) - office, automat or address, COD or card.
  const selectedOption   = SHIPPING_OPTIONS.find((o) => o.id === shippingId)!;
  const shippingCost     = bgShippingCost();
  // Paying by card: 5% off the goods (max €25), never together with a promo code. The server recomputes it (lib/card-discount.ts).
  const cardDiscount     = isCardPay ? cardDiscountEur(total, promoDiscount) : 0;
  const grandTotal       = total - cardDiscount + shippingCost;
  // What the card option promises, whichever method is selected: the exact saving and the total if paid by card - with the same
  // delivery as cash on delivery (lib/shipping-rules.ts: flat €5 for both), so it always equals the "Плати €X" button.
  const cardSaving       = cardDiscountEur(total, promoDiscount);
  const cardTotal        = total - cardSaving + shippingCost;
  const eurBg            = (n: number) => eurText(n); // the site's € format (owner, 09.11.2026): €79, €75,05
  const isHomeAddress    = shippingId === "home-address";
  // "До офис на Еконт": pick from Econt's official list. While it loads a placeholder shows; if it cannot be loaded
  // the old manual field is shown instead (and the order is saved with the typed text, no office code).
  const offices          = useEcontOffices(!isHomeAddress);
  // No Еконтомати (owner 06.12.2026): there is no "Преглед" / "Тест" at an automat, so a cash-on-delivery label cannot be made there.
  // Only offices (and mobile offices) are offered; a remembered automat code is not found here and the customer picks an office.
  const officeData       = useMemo(() => {
    if (!offices.data) return null;
    const list = offices.data.offices.filter((o) => o.t !== "a");
    const withOffice = new Set(list.map((o) => o.i));
    return { ...offices.data, offices: list, cities: offices.data.cities.filter((c) => withOffice.has(c.i)) };
  }, [offices.data]);
  const pickerActive     = !isHomeAddress && offices.status === "ready" && !!officeData;
  const pickerLoading    = !isHomeAddress && (offices.status === "idle" || offices.status === "loading");
  const chosenOffice     = officeData?.offices.find((o) => o.c === form.econtOfficeCode) ?? null;

  // ── Validation ─────────────────────────────────────────────────────────────
  const validate = () => {
    const errs: Record<string, string> = {};
    if (!isValidFullName(form.name))                      errs.name = FULL_NAME_ERROR_BG;
    if (!isValidPhoneBg(form.phone))                      errs.phone = PHONE_ERROR_BG;
    if (!form.email.trim())                                errs.email = "Въведете имейл";
    else if (!form.email.includes("@"))                    errs.email = "Невалиден имейл";
    if (isHomeAddress) {
      // delivery to an address: city, address, post code (under the delivery choice)
      if (!form.city.trim())                               errs.city = "Въведете град";
      if (!form.homeAddress.trim())                        errs.address = "Въведете личен адрес";
      if (!form.postCode.trim())                           errs.postCode = "Моля, въведете пощенски код";
    } else if (pickerActive) {
      // office / automat: the picker alone. The order's city is the city of the chosen office, so there is no separate city to type.
      if (!form.city.trim())                               errs.officeAddress = PICK_OFFICE_BG;
      else if (!form.econtOfficeCode)                      errs.officeAddress = PICK_OFFICE_BG;
    } else if (pickerLoading) {
      errs.officeAddress = "Списъкът с офисите на Еконт още се зарежда. Опитайте след секунда.";
    } else {
      // Econt's list cannot be loaded: the manual fallback needs the city too
      if (!form.city.trim())                               errs.city = "Въведете град";
      if (!form.officeAddress.trim())                      errs.officeAddress = "Въведете адрес на офис";
    }
    return errs;
  };

  // ── Helpers ─────────────────────────────────────────────────────────────────
  const clearError = (key: string) =>
    setErrors((prev) => { const n = { ...prev }; delete n[key]; return n; });

  const handleViberContactClick = () => {
    trackFbEvent("Contact", { content_category: "prepayment_required" });
  };

  // ── Submit ──────────────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent | null, confirmDuplicate = false) => {
    e?.preventDefault();
    if (submitLock.current) return;   // double click / double tap / Enter + click: the first submit is still running
    // Yachting only in twos (lib/one-plus-one.ts pairsOnly; /api/order refuses it too).
    const oddPairs = opoOddPairs(opoLines(items));
    if (oddPairs.length > 0) { setSubmitError(opoOddPairsMessage(oddPairs[0])); return; }
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      const keys = Object.keys(errs);
      setErrors(errs);
      setFormSummary(`Поръчката не е изпратена. Проверете: ${keys.map((k) => FIELD_LABEL_BG[k] ?? k).join(", ")}.`);
      logCheckoutFailure({ market: "bg", kind: "validation", fields: keys, delivery: isHomeAddress ? "home" : pickerActive ? "office" : "office-manual", picker: offices.status, sessionId: sessionIdRef.current || undefined });
      // Take the customer to the first problem. The message sits right at it (the picker prints it at its top); if that element is
      // somehow missing, the red summary above the button is shown instead: the button never "does nothing".
      setTimeout(() => {
        for (const k of keys) {
          const box = document.getElementById(`field-${k}`);
          if (!box) continue;
          (document.getElementById(`bg-${k}-err`) ?? box).scrollIntoView({ behavior: "smooth", block: "center" });
          (document.getElementById(`bg-${k}`) ?? box.querySelector<HTMLElement>("[data-error-focus]") ?? box.querySelector<HTMLElement>("input, button"))?.focus({ preventScroll: true });
          return;
        }
        document.getElementById("bg-form-summary")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 80);
      return;
    }
    setErrors({});
    setFormSummary("");
    setSubmitError("");
    submitLock.current = true;
    setSubmitting(true);
    setDupPrompt(null);
    const releaseSubmit = () => { submitLock.current = false; setSubmitting(false); };

    // One reference per attempt: the same cart + customer + payment method keeps the reference of the previous attempt, so a retry after
    // a timeout can never create a second order. A different cart / customer gets a new one.
    const fp = JSON.stringify([items.map((i) => [i.product.slug, i.quantity]), form.email.trim().toLowerCase(), form.phone.replace(/\D/g, ""), isCardPay, grandTotal]);
    if (attemptRef.current?.fp !== fp) attemptRef.current = { fp, ref: newOrderRef("LR") };
    const ref = attemptRef.current.ref;
    const capturedTotal = grandTotal;

    const orderSummary = {
      orderRef:  ref,
      sessionId: sessionIdRef.current || undefined,
      customer: (() => {
        // what the server gets: the address of the chosen delivery only (the other one stays in the form for a switch back)
        const { homeAddress, officeCity, ...rest } = form; void officeCity;
        return { ...rest, officeAddress: isHomeAddress ? homeAddress : form.officeAddress, postCode: isHomeAddress ? form.postCode : "", econtOfficeCode: isHomeAddress ? "" : form.econtOfficeCode, shippingMethod: selectedOption.label, courier: selectedOption.courier };
      })(),
      items: items.map((i) => ({
        sku:      i.product.sku,
        slug:     i.product.slug,
        name:     i.product.name,
        quantity: i.quantity,
        qty:      i.quantity,
        price:    i.product.price,
        currency: i.product.currency,
        // a clutch's free cardholders (lib/gifts.ts): the server re-checks them and adds them as €0 gift lines
        ...(i.giftSlugs?.length ? { giftSlugs: i.giftSlugs } : {}),
      })),
      bundles:      activeBundles.map(({ label, discount }) => ({ label, discount })),
      discount:     totalDiscount,
      promoCode:    promoCode || undefined,
      promoDiscount: promoDiscount || 0,
      subtotal:     total,
      cardDiscount: cardDiscount || 0,
      shipping:     { method: selectedOption.label, courier: selectedOption.courier, cost: shippingCost },
      total:        grandTotal,
      paymentMethod: isCardPay ? "card" : "cod",
      ...(confirmDuplicate ? { confirmDuplicate: true } : {}),   // the customer said "Да, нова поръчка" to the double-order question
      timestamp:    new Date().toISOString(),
    };

    try {
      const res = await fetch("/api/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(orderSummary),
      });
      if (!res.ok) {
        let msg = "Възникна грешка при изпращането на поръчката. Моля, опитайте отново.";
        let errCode = "";
        let soldOut: { forSlug?: unknown; giftSlug?: unknown }[] = [];
        let existing: { ref?: unknown; at?: unknown } | null = null;
        try {
          const body = await res.json();
          if (body?.existing && typeof body.existing === "object") existing = body.existing;
          if (body?.error) msg = body.error;
          if (typeof body?.code === "string") errCode = body.code;
          if (Array.isArray(body?.giftSoldOut)) soldOut = body.giftSoldOut;
        } catch { /* ignore parse error */ }
        // A 4xx: the server answered and created nothing, so the next attempt starts with a fresh reference. A 5xx / gateway timeout
        // (504) may have come AFTER the order was saved: a cash-on-delivery retry keeps the SAME reference, so the server answers with
        // the existing order instead of creating a second one. A card attempt always starts over (an unpaid card attempt is not an order).
        if (isCardPay || res.status < 500) attemptRef.current = null;
        if (errCode === "possible_duplicate" && existing && typeof existing.ref === "string") {
          // Not a failure: ask the customer (modal below). Nothing is logged as a checkout failure.
          setDupPrompt({ ref: existing.ref, at: typeof existing.at === "string" ? existing.at : "" });
          releaseSubmit();
          return;
        }
        logCheckoutFailure({ market: "bg", kind: "server", code: errCode || undefined, status: res.status, delivery: isHomeAddress ? "home" : pickerActive ? "office" : "office-manual", picker: offices.status, sessionId: sessionIdRef.current || undefined });
        if (errCode === "gift_sold_out" && soldOut.length) {
          // Back to the choice: the sold-out cardholder leaves the clutch line, the cart asks for another one (no silent swap).
          for (const g of soldOut) {
            const line = items.find((i) => i.product.slug === g.forSlug);
            if (line && typeof g.giftSlug === "string") dropLineGift(line.product.id, g.giftSlug);
          }
          releaseSubmit();
          if (onGiftSoldOut) { onGiftSoldOut(msg); return; }
        }
        setSubmitError(msg);
        releaseSubmit();
        return;
      }
      let cardCheckout: { url: string; ref: string } | null = null;
      try {
        const body = await res.json();
        if (isCardPay) {
          if (body?.paymentMethod === "card" && typeof body?.checkoutUrl === "string" && body.checkoutUrl) {
            cardCheckout = { url: body.checkoutUrl, ref: typeof body?.orderRef === "string" && body.orderRef ? body.orderRef : ref };
          }
        } else {
          setGifted({
            gifts: Array.isArray(body?.gifts) ? body.gifts : [],
            notes: Array.isArray(body?.giftNotes) ? body.giftNotes : [],
          });
        }
      } catch { /* an unreadable body doesn't undo an accepted order */ }

      if (isCardPay) {
        // Card: the order is only a reservation until Stripe confirms the payment - keep the cart, no Purchase,
        // no success screen. Remember the order for the return page and send the customer to Stripe.
        if (!cardCheckout) {
          attemptRef.current = null;
          setSubmitError("Не успяхме да отворим страницата за плащане. Моля, опитайте отново или изберете наложен платеж.");
          releaseSubmit();
          return;
        }
        try { sessionStorage.setItem(PENDING_ORDER_KEY, cardCheckout.ref); } catch { /* private mode: the return page still has ?ref= */ }
        // The cart is in memory only: leave a snapshot so "Плащането не беше завършено" can bring it back.
        saveCardCartSnapshot(cardCheckout.ref, items, { name: form.name, email: form.email, phone: form.phone });
        window.location.assign(cardCheckout.url);
        return; // stay in the "redirecting" state until the browser leaves the page
      }
    } catch {
      logCheckoutFailure({ market: "bg", kind: "network", sessionId: sessionIdRef.current || undefined });
      setSubmitError("Възникна грешка при свързването. Моля, опитайте отново.");
      // Outcome unknown (the order may have been saved): a cash-on-delivery retry keeps the same reference, so the server answers "already
      // received" instead of creating a second order. A card attempt starts over (an unpaid card attempt is not an order).
      if (isCardPay) attemptRef.current = null;
      releaseSubmit();
      return;
    }

    attemptRef.current = null;
    endCartSession(false);   // /api/order already marked this cart converted (it carried sessionId)
    setOrderRef(ref);
    setSubmittedTotal(capturedTotal);
    releaseSubmit();
    setSubmitted(true);
    clearCart();

    // Fire Purchase event exactly once - eventID=ref deduplicates with CAPI server event
    if (!purchaseFired.current) {
      purchaseFired.current = true;
      trackFbEvent("Purchase", {
        value:        capturedTotal,
        currency:     "EUR",
        content_ids:  items.map((i) => i.product.sku),
        contents:     items.map((i) => ({ id: i.product.sku, quantity: i.quantity })),
        content_type: "product",
        order_id:     ref,
      }, ref);
    }

    setTimeout(() => onSuccess(), 4000);
  };

  // "Не, имам само тази": the customer already has the order: thank-you screen with ITS number, nothing is created, no Purchase event.
  const keepOnlyExisting = () => {
    if (!dupPrompt) return;
    attemptRef.current = null;
    endCartSession(true);    // no order was sent with this cart's id: close it here
    setOrderRef(dupPrompt.ref);
    setSubmittedTotal(0);
    setNoNewOrder(true);
    setDupPrompt(null);
    setSubmitted(true);
    clearCart();
    setTimeout(() => onSuccess(), 4000);
  };
  const dupWhen = (() => {
    if (!dupPrompt?.at) return "";
    try {
      const d = new Date(dupPrompt.at);
      const tz = "Europe/Sofia";
      const sameDay = d.toLocaleDateString("bg-BG", { timeZone: tz }) === new Date().toLocaleDateString("bg-BG", { timeZone: tz });
      const time = d.toLocaleTimeString("bg-BG", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
      return sameDay ? `${time} часа` : `${d.toLocaleDateString("bg-BG", { timeZone: tz, day: "numeric", month: "long" })}, ${time} часа`;
    } catch { return ""; }
  })();

  // ── Success screen ──────────────────────────────────────────────────────────
  if (submitted) {
    return (
      <div className="flex flex-col items-center gap-6 py-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[#B7D9C0] bg-[#EEF7F0]">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#15803D" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>

        <div>
          <h3 className="font-serif text-2xl text-navy">{noNewOrder ? "Благодарим ви!" : "Поръчката е получена!"}</h3>
          <p className="mt-1 font-sans text-sm text-ink-muted">{noNewOrder ? "Вашата поръчка вече е при нас. Не създадохме нова." : null}{noNewOrder ? " " : ""}Номер: {orderRef}</p>
        </div>

        <div className="flex w-full flex-col gap-2.5 rounded-[8px] border border-border bg-[#FAFAF8] p-4 text-left">
          <div className="flex justify-between font-sans text-sm">
            <span className="text-ink-muted">Сума за плащане</span>
            <span className="font-semibold text-navy">{submittedTotal > 0 ? eurBg(submittedTotal) : "-"}</span>
          </div>
          <div className="flex justify-between font-sans text-sm">
            <span className="text-ink-muted">Начин на плащане</span>
            <span className="text-navy">Наложен платеж</span>
          </div>
          {gifted.gifts.map((g) => (
            <div key={`${g.forName}-${g.name}`} className="flex justify-between font-sans text-sm">
              <span className="text-[#2F6B3B]">Подарък към {g.forName}</span>
              <span className="text-[#2F6B3B]">{g.name} × {g.qty}</span>
            </div>
          ))}
        </div>

        {gifted.notes.length > 0 && (
          <div className="flex w-full flex-col gap-1.5 rounded-[8px] border border-[#E8D5A3] bg-[#FBF6E9] p-3 text-left">
            {gifted.notes.map((n) => (
              <p key={n} className="font-sans text-[13px] leading-relaxed text-[#6B5418]">{n}</p>
            ))}
          </div>
        )}

        {/* owner 07.12.2026: the call sentence ALWAYS (the old text, unchanged); the e-mail line too when there is an e-mail */}
        {form.email && (
          <p className="font-sans text-sm leading-relaxed text-ink-soft">
            Изпратихме потвърждение на <span className="font-medium text-navy">{form.email}</span>
          </p>
        )}
        <p data-testid="call-promise" className="font-sans text-sm leading-relaxed text-ink-soft">
          Ще се свържем с вас на <span className="font-medium text-navy">{form.phone}</span> в рамките на 24ч.
        </p>

        <p className="font-sans text-xs text-ink-muted">Плащате при получаване · 30 дни лесна замяна</p>
      </div>
    );
  }

  // ── Order summary rows (everything is computed above; this only formats it) ─
  const summaryLines: SummaryLine[] = items.flatMap(({ product, quantity }) => {
    const gifts = giftLines.filter((g) => g.clutchSlug === product.slug);
    const onSale = typeof product.originalPrice === "number" && product.originalPrice > product.price;
    const line: SummaryLine = {
      key: product.id,
      image: product.coverImage.src,
      imageAlt: product.coverImage.alt,
      name: product.name,
      quantity,
      price: eurBg(product.price * quantity),
      compareAt: onSale ? eurBg((product.originalPrice as number) * quantity) : undefined,
    };
    // A clutch's free cardholder: its own price struck through.
    return [line, ...gifts.map((gift) => {
      const gp = getProductBySlug(gift.giftSlug);
      return { key: `gift-${product.id}-${gift.giftSlug}`, image: gp?.coverImage.src, imageAlt: gp?.coverImage.alt, name: clutchGiftLabel(gift.clutchSlug, gift.giftSlug), quantity: gift.qty, price: "Безплатно", compareAt: gp ? eurBg(gp.price * gift.qty) : undefined, gift: true };
    })];
  });
  const summaryRows: SummaryRow[] = [
    ...activeBundles.map((b) => ({ key: `bundle-${b.id}`, label: bundleLineText(b), value: `-${eurBg(b.discount)}`, tone: "discount" as const })),
    ...(promoCode && promoDiscount > 0
      ? [{ key: "promo", label: `Промо ${promoCode} -${Math.round(promoRate * 100)}%`, value: `-${eurBg(promoDiscount)}`, tone: "discount" as const }]
      : []),
    ...(cardDiscount > 0
      ? [{ key: "card-discount", label: `−5% при плащане с карта${cardDiscountIsCapped(total, "EUR") ? ` (максимум €${CARD_DISCOUNT_CAP_EUR})` : ""}`, value: `-${eurBg(cardDiscount)}`, tone: "discount" as const }]
      : []),
    { key: "shipping", label: BG_SHIPPING_LABEL, value: eurBg(shippingCost) },
    // Right above the total: the cart's own "Спестявате" (same number, lib/cart-savings.ts), in green; only when there is a saving.
    ...(allSavings > 0 ? [{ key: "savings", label: "Спестявате", value: `−${eurBg(allSavings)}`, tone: "free" as const }] : []),
  ];
  const inputProps = (key: string) => ({
    id: `bg-${key}`,
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `bg-${key}-err` : undefined,
  });
  // The city is asked ONLY where it is needed: under "До адрес" and in the manual fallback. With the office picker it comes from the chosen office.
  const cityField = (
    <CoField id="field-city" htmlFor="bg-city" label="Град" error={errors.city} errorId="bg-city-err">
      <input type="text" placeholder="София" value={form.city}
        onChange={(e) => { setForm((f) => ({ ...f, city: e.target.value, ...(f.officeCity && f.officeCity.trim().toLowerCase() !== e.target.value.trim().toLowerCase() ? { officeAddress: "", econtOfficeCode: "", officeCity: "" } : {}) })); clearError("city"); }}
        className={coInput(!!errors.city)} autoComplete="address-level2" {...inputProps("city")} />
    </CoField>
  );

  // ── Form ────────────────────────────────────────────────────────────────────
  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-7" noValidate>
      {/* ── Order summary: first thing in the panel ─────────────────────────── */}
      <CoSummary
        lines={summaryLines}
        rows={summaryRows}
        totalLabel="Общо"
        total={eurBg(grandTotal)}
        toggleLabel="Покажи поръчката"
        hideLabel="Скрий поръчката"
      />

      <div>
        <h3 className="font-serif text-xl text-navy">{needsPrepayment ? "Поръчка с предплащане" : "Данни за доставка"}</h3>
        {needsPrepayment && <p className="mt-1 font-sans text-sm text-ink-muted">Урежда се директно с нас</p>}
      </div>

      {/* ── Form fields — none for a prepayment-only cart: those orders are arranged
             over Viber/phone, so only the note below is shown (owner, 2026-09-28). ── */}
      {!needsPrepayment && (
      <div className="flex flex-col gap-5">
        <CoField id="field-name" htmlFor="bg-name" label="Две имена" error={errors.name} errorId="bg-name-err">
          <input type="text" placeholder="Иван Иванов" value={form.name}
            onChange={(e) => { setForm((f) => ({ ...f, name: e.target.value })); clearError("name"); }}
            onBlur={(e) => { if (e.target.value.trim() && !isValidFullName(e.target.value)) setErrors((prev) => ({ ...prev, name: FULL_NAME_ERROR_BG })); }}
            className={coInput(!!errors.name)} autoComplete="name" {...inputProps("name")} />
        </CoField>

        <CoField id="field-phone" htmlFor="bg-phone" label="Телефон" error={errors.phone} errorId="bg-phone-err">
          <input type="tel" placeholder="0888 123 456" value={form.phone}
            onChange={(e) => { setForm((f) => ({ ...f, phone: e.target.value })); clearError("phone"); }}
            className={coInput(!!errors.phone)} autoComplete="tel" inputMode="tel" {...inputProps("phone")} />
        </CoField>
        <div className="-mt-2">
          <CoCheck checked={form.smsMarketingConsent} onChange={(v) => setForm((f) => ({ ...f, smsMarketingConsent: v }))}>
            Искам да получавам ексклузивни оферти по SMS
          </CoCheck>
        </div>

        <CoField id="field-email" htmlFor="bg-email" label="Имейл" error={errors.email} errorId="bg-email-err">
          <input type="email" placeholder="your@email.com" value={form.email}
            onChange={(e) => { setForm((f) => ({ ...f, email: e.target.value })); clearError("email"); }}
            className={coInput(!!errors.email)} autoComplete="email" inputMode="email" {...inputProps("email")} />
          {/* a mistyped domain (mail.bbg, gmail.con, anv.bg ...): a hint only, the customer decides (lib/email-typo.ts) */}
          {(() => {
            const fix = suggestEmail(form.email);
            return fix ? (
              <button type="button" onClick={() => { setForm((f) => ({ ...f, email: fix })); clearError("email"); }}
                className="self-start text-left font-sans text-[13px] text-[#B45309]">
                Имахте предвид <span className="font-semibold underline underline-offset-2">{fix}</span>?
              </button>
            ) : null;
          })()}
        </CoField>
        <div className="-mt-2">
          <CoCheck checked={form.emailMarketingConsent} onChange={(v) => setForm((f) => ({ ...f, emailMarketingConsent: v }))}>
            Искам да получавам оферти и новини по имейл
          </CoCheck>
        </div>

        {/* ── Shipping method radio cards (hidden for prepayment-required orders) ── */}
        {!needsPrepayment && (
        <CoSection title="Начин на доставка" aside={<BrandMark name="econt" height={18} />}>
          <div className="flex flex-col gap-2.5">
            {SHIPPING_OPTIONS.map((option) => (
              <CoRadioCard
                key={option.id}
                name="shippingMethod" value={option.id} selected={shippingId === option.id}
                onSelect={() => {
                  setShippingId(option.id);
                  // Everything typed is kept: the city is ONE value shared by both ways (office -> address and back), the address and the
                  // chosen office are remembered apart. An office remembered from another city is dropped when the city has changed since.
                  setForm((f) => (f.officeCity && f.city.trim() && f.officeCity.trim().toLowerCase() !== f.city.trim().toLowerCase() ? { ...f, officeAddress: "", econtOfficeCode: "", officeCity: "" } : f));
                  setErrors({}); setFormSummary("");
                }}
                icon={option.id === "econt-office" ? <IconOffice /> : <IconHome />}
                title={option.id === "econt-office" ? "До офис на Еконт" : "До адрес с Еконт"}
                subtitle="Доставка за 1–2 работни дни с Еконт"
                right={eurBg(option.price)}
              />
            ))}
          </div>
        </CoSection>
        )}

        {/* ── Where to, UNDER the delivery choice: an office = the picker alone (the order's city is the city of the chosen office);
               an address = city + address + post code. Nothing is asked twice, and what was typed survives a switch. ── */}
        {!isHomeAddress ? (
          pickerActive && officeData ? (
            <div id="field-officeAddress">
              <EcontOfficePicker
                data={officeData}
                cityHint={form.city}
                selected={chosenOffice}
                onCity={(c) => { setForm((f) => ({ ...f, city: c.n, ...(chosenOffice && chosenOffice.i !== c.i ? { officeAddress: "", econtOfficeCode: "", officeCity: "" } : {}) })); clearError("officeAddress"); }}
                onSelect={(o) => {
                  const cityName = o ? officeData?.cities.find((c) => c.i === o.i)?.n ?? "" : "";
                  setForm((f) => ({ ...f, officeAddress: o ? officeLabel(o) : "", econtOfficeCode: o ? o.c : "", officeCity: cityName, ...(cityName ? { city: cityName } : {}) }));
                  if (o) clearError("officeAddress");
                }}
                error={errors.officeAddress}
                errorId="bg-officeAddress-err"
              />
            </div>
          ) : pickerLoading ? (
            <div id="field-officeAddress" role="status" className="rounded-[8px] border border-border bg-[#FAFAF8] px-4 py-4 font-sans text-[13px] text-ink-muted">
              Зареждане на офисите на Еконт...
              {errors.officeAddress && <p id="bg-officeAddress-err" role="alert" className="mt-2 font-sans text-[13px] text-[#B42318]">{errors.officeAddress}</p>}
            </div>
          ) : (
            <>
              {cityField}
              <CoField
                id="field-officeAddress" htmlFor="bg-officeAddress" label="Адрес на офис на Еконт" error={errors.officeAddress} errorId="bg-officeAddress-err"
                hint="Списъкът с офисите на Еконт не се зарежда в момента. Въведете офиса ръчно (не Еконтомат)."
              >
                <input
                  type="text"
                  placeholder="Офис на Еконт..."
                  value={form.officeAddress}
                  onChange={(e) => { setForm((f) => ({ ...f, officeAddress: e.target.value, econtOfficeCode: "", officeCity: "" })); clearError("officeAddress"); }}
                  className={coInput(!!errors.officeAddress)}
                  autoComplete="off"
                  {...inputProps("officeAddress")}
                />
              </CoField>
            </>
          )
        ) : (
          <>
            {cityField}
            <CoField id="field-address" htmlFor="bg-address" label="Адрес за доставка" error={errors.address} errorId="bg-address-err">
              <input
                type="text"
                placeholder="Вашият точен адрес..."
                value={form.homeAddress}
                onChange={(e) => { setForm((f) => ({ ...f, homeAddress: e.target.value })); clearError("address"); }}
                className={coInput(!!errors.address)}
                autoComplete="street-address"
                {...inputProps("address")}
              />
            </CoField>
            <CoField id="field-postCode" htmlFor="bg-postCode" label="Пощенски код" error={errors.postCode} errorId="bg-postCode-err">
              <input type="text" placeholder="1000" value={form.postCode}
                onChange={(e) => { setForm((f) => ({ ...f, postCode: e.target.value })); clearError("postCode"); }}
                className={coInput(!!errors.postCode)} autoComplete="postal-code" inputMode="numeric" {...inputProps("postCode")} />
            </CoField>
          </>
        )}

        <CoField htmlFor="bg-notes" label="Бележка" optional>
          <textarea
            id="bg-notes"
            placeholder="Специални инструкции..."
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            rows={2}
            className={`${coInput(false)} resize-none py-3`}
          />
        </CoField>

        {/* ── Payment method radio cards (only while the card option is switched on). They sit right above the order button, like in the Romanian checkout: a customer who scrolls down to the button must see that paying by card (−5%) is possible. ── */}
        {CARD_PAYMENTS_ENABLED && (
        <CoSection title="Начин на плащане">
          <div className="flex flex-col gap-2.5">
            <CoRadioCard
              name="paymentMethod" value="cod" selected={paymentMethod === "cod"}
              onSelect={() => { setPaymentMethod("cod"); setSubmitError(""); }}
              title="Наложен платеж" subtitle="Плащате при получаване. Прегледай преди да платиш."
            />
            <CoRadioCard
              name="paymentMethod" value="card" selected={paymentMethod === "card"}
              onSelect={() => { setPaymentMethod("card"); setSubmitError(""); }}
              title="Плащане с карта"
              subtitle={promoDiscount > 0 || cardSaving <= 0 ? (promoDiscount > 0 ? "Отстъпката за карта не се комбинира с промо код" : undefined) : (
                <>
                  <span data-testid="card-saving">Спестявате {eurBg(cardSaving)} при плащане с карта</span>
                  <span data-testid="card-total" className="mt-0.5 block text-navy">Общо с карта: {eurBg(cardTotal)}</span>
                </>
              )}
              right={promoDiscount > 0 || cardSaving <= 0 ? undefined : <span data-testid="card-discount-badge" className="text-[#2F6B3B]">−{eurBg(cardSaving)}</span>}
            >
              <PaymentMarks label="Приемани карти и портфейли" revolutPay />
              {paymentMethod === "card" && (
                <SecureNote>Плащането се обработва сигурно от Stripe. Не съхраняваме данни за карти.</SecureNote>
              )}
            </CoRadioCard>
          </div>
        </CoSection>
        )}
      </div>
      )}

      {submitError && (
        <p role="alert" className="rounded-[6px] border border-[#F3C5C0] bg-[#FDF2F1] px-4 py-3 text-center font-sans text-[13px] leading-relaxed text-[#B42318]">
          {submitError}
        </p>
      )}

      {needsPrepayment ? (
        <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-[#FAFAF8] px-5 py-5 text-center">
          <p className="font-sans text-sm leading-relaxed text-ink-soft">
            Продукти на цена от €{PREPAYMENT_THRESHOLD_EUR} нагоре се поръчват с предплащане и се уреждат директно с нас -
            наложен платеж не е наличен за тази поръчка.
          </p>
          <a
            href={PREPAYMENT_VIBER_LINK}
            onClick={handleViberContactClick}
            className="flex h-14 w-full items-center justify-center rounded-[6px] bg-[#0F2850] px-6 font-sans text-base font-medium text-white transition-colors hover:bg-[#1A3A6B]"
          >
            Свържете се по Viber
          </a>
          <p className="font-sans text-xs text-ink-muted">
            или на телефон <span className="font-medium text-navy">{PREPAYMENT_PHONE}</span>
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-3">
            {formSummary && (
              <div id="bg-form-summary" role="alert" className="rounded-[6px] border border-[#F3C5C0] bg-[#FDF2F1] px-4 py-3 text-center font-sans text-[13px] leading-relaxed text-[#B42318]">
                {formSummary}
              </div>
            )}
            <CoSubmit busy={submitting} busyLabel={isCardPay ? "Пренасочване към плащане..." : "Обработване..."}>
              {isCardPay ? `Плати ${eurBg(grandTotal)}` : `Завърши поръчката · ${eurBg(grandTotal)}`}
            </CoSubmit>
            <CoLegal>
              С поръчката приемате условията за{" "}
              <a href="/policies/shipping" target="_blank" rel="noopener noreferrer" className={coLegalLink}>Доставка</a> и{" "}
              <a href="/policies/returns" target="_blank" rel="noopener noreferrer" className={coLegalLink}>Връщане</a> и{" "}
              <a href="/policies/privacy" target="_blank" rel="noopener noreferrer" className={coLegalLink}>Политиката за поверителност</a>.
            </CoLegal>
          </div>

          <CoTrust
            points={isCardPay
              ? [warrantyLine, "30 дни замяна*"]
              : [warrantyLine, "30 дни замяна*", "Преглед преди плащане"]}
            note="* За стоки на редовна цена."
            links={[
              { href: "/policies/shipping", label: "Доставка" },
              { href: "/policies/returns", label: "Връщане" },
              { href: "/policies/privacy", label: "Поверителност" },
            ]}
          />
        </div>
      )}
      {dupPrompt && (
        <div role="dialog" aria-modal="true" aria-labelledby="bg-dup-title" className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-[420px] rounded-[10px] bg-white p-6 shadow-xl">
            <h3 id="bg-dup-title" className="font-serif text-xl text-navy">Вече имате поръчка</h3>
            <p className="mt-3 font-sans text-sm leading-relaxed text-ink-soft">
              Вече имате поръчка <span className="font-semibold text-navy">#{dupPrompt.ref}</span> за този продукт{dupWhen ? <> от <span className="font-semibold text-navy">{dupWhen}</span></> : null}. Искате ли да направите втора поръчка?
            </p>
            <div className="mt-5 flex flex-col gap-2.5">
              <button type="button" onClick={keepOnlyExisting} className="h-12 w-full bg-navy px-4 font-sans text-[13px] font-semibold uppercase tracking-[0.12em] text-white hover:bg-[#1A3A6B]">
                Не, имам само тази
              </button>
              <button type="button" disabled={submitting} onClick={() => handleSubmit(null, true)} className="h-12 w-full border border-border bg-white px-4 font-sans text-[13px] font-semibold uppercase tracking-[0.12em] text-navy hover:bg-[#FAFAF8] disabled:opacity-60">
                {submitting ? "Обработване..." : "Да, нова поръчка"}
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

