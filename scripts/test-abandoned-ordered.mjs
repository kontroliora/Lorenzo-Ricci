// npm run test:carts - the recovery e-mail guard (lib/abandoned-carts.ts sessionsWithOrders). A cart is skipped when the same e-mail or
// the same phone (any format) has an order created at or after (cart start - 48 h); a NEW cart started more than 48 h after the last
// order still gets the reminder. Case of 30.11.2026: Мартин Петров, LR-RVDV8RNF, ordered on 29.11 22:30 and got "Вашата количка ви
// очаква" on 30.11. Pure logic, no database. Node >= 22.18 runs the .ts import directly.
import assert from "node:assert/strict";
import { sessionsWithOrders, ordersNeededSince, selectAbandoned, ORDER_BEFORE_CART_H } from "../lib/abandoned-carts.ts";

const H = 3_600_000;
const T = Date.parse("2026-12-01T10:00:00Z");           // the carts below start at T
const at = (offsetH) => new Date(T + offsetH * H).toISOString();

// 1. Martin: the cart in the other tab started 2 min BEFORE the order -> skipped (same e-mail / same phone in other formats).
{
  const orders = [{ email: "martin.petrov@example.com", phone: "0888 123 456", created_at: at(0.03) }];
  const sessions = [
    { session_id: "same-email", email: "Martin.Petrov@example.com", phone: null, created_at: at(0) },
    { session_id: "same-phone", email: "new@example.com", phone: "+359888123456", created_at: at(0) },
    { session_id: "phone-00359", email: null, phone: "00359888123456", created_at: at(0) },
    { session_id: "stranger", email: "stranger@example.com", phone: "0899 999 999", created_at: at(0) },
    { session_id: "short-phone", email: null, phone: "123", created_at: at(0) },
  ];
  const hit = sessionsWithOrders(sessions, orders);
  assert.deepEqual([...hit].sort(), ["phone-00359", "same-email", "same-phone"]);
}

// 2. Order 13 h BEFORE the cart (inside the 48 h) -> skipped.
{
  const hit = sessionsWithOrders(
    [{ session_id: "c13", email: "a@example.com", phone: null, created_at: at(0) }],
    [{ email: "a@example.com", phone: null, created_at: at(-13) }],
  );
  assert.ok(hit.has("c13"), "an order 13 h before the cart counts: no reminder");
}

// 3. Order 5 days BEFORE the cart (a new cart) -> the reminder IS sent.
{
  const hit = sessionsWithOrders(
    [{ session_id: "c5d", email: "a@example.com", phone: "0877 000 111", created_at: at(0) }],
    [{ email: "a@example.com", phone: "0877000111", created_at: at(-5 * 24) }],
  );
  assert.ok(!hit.has("c5d"), "an order 5 days before the cart does not block the reminder for the new cart");
}

// 4. The 48 h edge, and the newest order is what counts.
{
  const s = [{ session_id: "edge", email: "e@example.com", phone: null, created_at: at(0) }];
  assert.ok(sessionsWithOrders(s, [{ email: "e@example.com", created_at: at(-ORDER_BEFORE_CART_H) }]).has("edge"), "exactly 48 h before: skipped");
  assert.ok(!sessionsWithOrders(s, [{ email: "e@example.com", created_at: at(-ORDER_BEFORE_CART_H - 0.01) }]).has("edge"), "just over 48 h: sent");
  assert.ok(sessionsWithOrders(s, [
    { email: "e@example.com", created_at: at(-10 * 24) },
    { email: "e@example.com", created_at: at(-1) },
  ]).has("edge"), "an old and a recent order: the recent one counts");
}

// 5. A cart without a start time is covered by any order (safe side); no orders -> nobody skipped.
{
  assert.ok(sessionsWithOrders([{ session_id: "x", email: "a@example.com" }], [{ email: "a@example.com", created_at: at(-24 * 30) }]).has("x"));
  assert.equal(sessionsWithOrders([{ session_id: "y", email: "a@example.com", created_at: at(0) }], []).size, 0);
}

// 7. Unpaid card attempts are not orders (owner, 01.12.2026); a paid card, and every cash-on-delivery status, still are.
{
  const s = [{ session_id: "c", email: "card@example.com", phone: null, created_at: at(0) }];
  const o = (extra) => [{ email: "card@example.com", created_at: at(-2), ...extra }];
  assert.ok(!sessionsWithOrders(s, o({ payment_method: "card", status: "cancelled", payment_status: "expired" })).has("c"), "expired card payment: reminder sent");
  assert.ok(!sessionsWithOrders(s, o({ payment_method: "card", status: "cancelled", payment_status: "failed" })).has("c"), "failed card payment: reminder sent");
  assert.ok(!sessionsWithOrders(s, o({ payment_method: "card", status: "cancelled", payment_status: "unpaid" })).has("c"), "cancelled card without money: reminder sent");
  assert.ok(sessionsWithOrders(s, o({ payment_method: "card", status: "confirmed", payment_status: "paid" })).has("c"), "paid card: skipped");
  assert.ok(sessionsWithOrders(s, o({ payment_method: "card", status: "cancelled", payment_status: "paid", stripe_payment_intent: "pi_1" })).has("c"), "cancelled but paid: skipped");
  assert.ok(sessionsWithOrders(s, o({ payment_method: "cod", status: "cancelled", payment_status: "unpaid" })).has("c"), "cancelled cash on delivery still counts");
  assert.ok(sessionsWithOrders(s, o({ payment_method: "card", status: "pending_payment", payment_status: "pending" })).has("c"), "an open card payment still counts");
  // expired attempt + a later paid card -> the paid one counts
  assert.ok(sessionsWithOrders(s, [...o({ payment_method: "card", status: "cancelled", payment_status: "expired" }), { email: "card@example.com", created_at: at(-1), payment_method: "card", status: "confirmed", payment_status: "paid" }]).has("c"));
}

// 8. Panel "Изоставени колички" (selectAbandoned): the same countsAsOrderForCart. Unpaid card attempts keep the cart in the list with
//    the badge (cardFailedAt); a paid card, an open card payment and a cancelled cash-on-delivery order take it off the list.
{
  const now = T + 3 * H;
  const cart = (id, phone) => ({ id, phone, email: null, subtotal: 120, status: "pending", created_at: at(0), updated_at: at(0.5), items: [] });
  const ord = (phone, extra) => ({ phone, email: null, created_at: at(1), ...extra });
  const rows = [
    cart("expired", "0888 000 001"), cart("failed", "0888 000 002"), cart("cancelled-unpaid", "0888 000 003"),
    cart("paid", "0888 000 004"), cart("open", "0888 000 005"), cart("cod-cancelled", "0888 000 006"), cart("no-order", "0888 000 007"),
  ];
  const orders = [
    ord("0888000001", { payment_method: "card", status: "cancelled", payment_status: "expired" }),
    ord("+359888000002", { payment_method: "card", status: "cancelled", payment_status: "failed" }),
    ord("0888000003", { payment_method: "card", status: "cancelled", payment_status: "unpaid" }),
    ord("0888000004", { payment_method: "card", status: "confirmed", payment_status: "paid" }),
    ord("0888000005", { payment_method: "card", status: "pending_payment", payment_status: "pending" }),
    ord("0888000006", { payment_method: "cod", status: "cancelled", payment_status: "unpaid" }),
  ];
  const list = selectAbandoned(rows, orders, now);
  const ids = list.map((c) => c.id).sort();
  assert.deepEqual(ids, ["cancelled-unpaid", "expired", "failed", "no-order"], "unpaid card attempts stay in the call list; real orders leave it");
  for (const id of ["expired", "failed", "cancelled-unpaid"]) assert.equal(list.find((c) => c.id === id).cardFailedAt, at(1), `${id}: badge`);
  assert.equal(list.find((c) => c.id === "no-order").cardFailedAt, null, "no attempt: no badge");
  // An attempt from BEFORE the cart started is not this cart's failed payment.
  assert.equal(selectAbandoned([cart("old-attempt", "0888 000 008")], [{ phone: "0888000008", created_at: at(-5), payment_method: "card", status: "cancelled", payment_status: "expired" }], now)[0].cardFailedAt, null);
}

// 6. The orders read starts 48 h before the oldest cart.
assert.equal(ordersNeededSince([{ session_id: "a", created_at: at(0) }, { session_id: "b", created_at: at(-24) }]), T - 24 * H - 48 * H);
assert.equal(ordersNeededSince([{ session_id: "a" }]), null);

console.log("ok - order since cart-48 h skips the reminder (13 h before: skipped), a new cart 5 days after an order gets it; expired card -> sent, paid card -> skipped; panel list: unpaid card attempts listed with the badge");
