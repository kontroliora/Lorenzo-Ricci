// npm run test:carts - the recovery e-mail guard (lib/abandoned-carts.ts sessionsWithOrders): a cart whose customer already ordered
// (same e-mail or same phone in any format) is skipped. Case of 30.11.2026: Мартин Петров, LR-RVDV8RNF, ordered on 29.11 22:30 and
// got "Вашата количка ви очаква" on 30.11. Pure logic, no database. Node >= 22.18 runs the .ts import directly.
import assert from "node:assert/strict";
import { sessionsWithOrders } from "../lib/abandoned-carts.ts";

const orders = [
  { email: "martin.petrov@example.com", phone: "0888 123 456" },   // LR-RVDV8RNF, phone typed with spaces
  { email: null, phone: "+359 877 000 111" },
  { email: "  Other@Example.com ", phone: "" },
];

const sessions = [
  { session_id: "s-martin-email", email: "Martin.Petrov@example.com", phone: null },  // same e-mail, other case
  { session_id: "s-martin-phone", email: "new@example.com", phone: "+359888123456" }, // same phone, other format
  { session_id: "s-phone-00359",  email: null, phone: "00359877000111" },
  { session_id: "s-email-trim",   email: "other@example.com", phone: null },
  { session_id: "s-stranger",     email: "stranger@example.com", phone: "0899 999 999" },
  { session_id: "s-short-phone",  email: null, phone: "123" },                        // never matches on a too-short phone
];

const hit = sessionsWithOrders(sessions, orders);
assert.deepEqual([...hit].sort(), ["s-email-trim", "s-martin-email", "s-martin-phone", "s-phone-00359"]);
assert.ok(!hit.has("s-stranger"), "a customer without an order still gets the reminder");
assert.ok(!hit.has("s-short-phone"));
assert.equal(sessionsWithOrders(sessions, []).size, 0, "no orders -> nobody skipped");
assert.equal(sessionsWithOrders([], orders).size, 0);

console.log(`ok - ${hit.size} carts of customers who ordered are skipped, the stranger's cart is kept`);
