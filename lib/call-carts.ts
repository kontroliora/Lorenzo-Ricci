// "ИЗОСТАВЕНИ КОЛИЧКИ" at the bottom of "За пращане днес" (owner, 02.12.2026): the carts Коко and Деивид phone. Pure (no server
// imports): the card component and the tests read the same helpers. The list itself = lib/abandoned-carts.ts selectAbandoned (phone,
// newest per phone, 7 days, no later order, not closed), split like the orders board (lib/staff-scope.ts cartInScope: mixed = Коко). Never the customer's e-mail.
import { phoneCore, type CartCallState } from "./abandoned-carts";

export type CallCartView = {
  id: string;
  name: string;
  phone: string;
  tel: string;                     // "+359888123456" for the tel: link
  items: { name: string; qty: number; price: number }[];
  subtotal: number;
  leftAt: string;                  // when the customer left the checkout
  state: CartCallState | null;
  attempts: number;                // "не вдига" so far
  lastCallAt: string | null;
  callBy: string | null;
};
export type CallCartApi = {
  list: () => Promise<CallCartView[]>;
  call: (id: string, outcome: CartCallState) => Promise<{ ok: boolean; message: string }>;
};

/** "+359888123456" (a Bulgarian number written any way); anything else: its digits as typed. */
export function telOf(phone: string): string {
  const core = phoneCore(phone);
  if (core.length === 9 && /^[89]/.test(core)) return `+359${core}`;
  return phone.replace(/[^\d+]/g, "");
}

/** What to say on the phone. Never "потвърждавате ли поръчката": there is NO order. */
export function callScript(items: { name: string }[]): string {
  const names = [...new Set(items.map((i) => i.name))];
  const what = names.length === 0 ? "наши продукти" : names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} и ${names[names.length - 1]}`;
  return `Здравейте, обаждам се от Lorenzo Ricci. Видяхме, че сте разглеждали ${what}, но поръчката не е завършена. Мога ли да помогна да я направим сега по телефона?`;
}

/** The text "Направи поръчка" copies (the order form cannot be pre-filled from these screens). */
export function orderDraftText(c: Pick<CallCartView, "name" | "phone" | "items" | "subtotal">): string {
  return [
    `Име: ${c.name || "—"}`,
    `Телефон: ${telOf(c.phone)}`,
    ...c.items.map((i) => `${i.name}${i.qty > 1 ? ` × ${i.qty}` : ""} · €${(i.price * i.qty).toFixed(2)}`),
    `Количка: €${c.subtotal.toFixed(2)} (без доставка)`,
  ].join("\n");
}

/** "преди 3 ч" / "преди 25 мин" / "преди 2 дни" */
export function agoShort(nowMs: number, iso: string): string {
  const min = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (min < 60) return `преди ${min} мин`;
  const h = Math.floor(min / 60);
  return h < 24 ? `преди ${h} ч` : `преди ${Math.floor(h / 24)} ${Math.floor(h / 24) === 1 ? "ден" : "дни"}`;
}
