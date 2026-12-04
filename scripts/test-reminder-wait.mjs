// npm run test:reminder - who is "really waiting at the office" for the "пратката ви чака" e-mail (lib/econt.ts waitingAtOffice).
// Pure: sample Econt statuses, no network.
import assert from "node:assert";
import { analyzeShipment, waitingAtOffice } from "../lib/econt.ts";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("  ✓", m); };
const D = 86_400_000, T0 = Date.parse("2026-11-28T08:00:00Z");
const ev = (type, code, d) => ({ destinationType: type, officeCode: code, time: T0 + d * D, officeName: code === "1164" ? "Княжево" : "Хъб" });
const base = (events, extra = {}) => ({ sendTime: T0, receiverDeliveryType: "office", receiverOfficeCode: "1164", trackingEvents: events, ...extra });
const w = (raw) => waitingAtOffice(raw, analyzeShipment(raw));

// Econt's newer events say "office" (not in_delivery_office): still waiting
let r = w(base([ev("prepared", null, -1), ev("office", "9999", 0), ev("office", "1164", 1)]));
ok(r && r.officeCode === "1164" && r.sinceMs === T0 + D, "new 'office' event at the customer's office = waiting since arrival");
// the classic event type still works
ok(w(base([ev("office", "9999", 0), ev("in_delivery_office", "1164", 1)])), "classic in_delivery_office = waiting");
// collected by the customer
ok(!w(base([ev("office", "1164", 1), ev("client", "1164", 3)])), "handed to the customer = not waiting");
ok(!w(base([ev("office", "1164", 1)], { deliveryTime: T0 + 3 * D })), "deliveryTime set = not waiting");
ok(!w(base([ev("office", "1164", 1)], { cdCollectedTime: T0 + 3 * D })), "COD collected = not waiting");
// going back
ok(!w(base([ev("office", "1164", 1), ev("is_returning_to_sender", "1164", 8)])), "returning to sender = not waiting");
ok(!w(base([ev("office", "1164", 1)], { shortDeliveryStatus: "Върната" })), "'Върната' = not waiting");
// moved on from the office (redirected / back at a hub)
ok(!w(base([ev("office", "1164", 1), ev("office", "9999", 4)])), "latest event at another office = not waiting");
ok(w(base([ev("office", "1164", 1), { destinationType: "notification", officeCode: null, time: T0 + 2 * D }, ev("office", "1164", 3)])), "later notices / events at the same office = still waiting");
// still travelling
ok(!w(base([ev("office", "9999", 0)])), "never reached the customer's office = not waiting");
ok(!w(base([])), "no events = not waiting");

console.log(`\n${n} tests passed`);
