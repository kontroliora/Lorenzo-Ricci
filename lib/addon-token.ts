import { createHmac, timingSafeEqual } from "node:crypto";
import { POST_PURCHASE_TOKEN_MINUTES } from "./post-purchase";

// The post-purchase offer's proof that the browser asking to add to an order is the one that placed it (lib/post-purchase.ts):
//   <base64url(JSON {r: orderRef, e: expiryMs})>.<base64url(HMAC-SHA256("addon:" + payload))>
// Given by /api/order with a cash-on-delivery success, checked by /api/order-addon. Secret: ORDER_CONFIRM_SECRET, else CRON_SECRET
// (the same as the confirm links). No secret -> no token -> no offer (fails closed). Server only.

const secret = () => (process.env.ORDER_CONFIRM_SECRET || process.env.CRON_SECRET || "").trim();
const sign = (payload: string, s: string) => createHmac("sha256", s).update("addon:" + payload).digest("base64url");

export function addonToken(orderRef: string, now = Date.now()): string | null {
  const s = secret();
  if (!s || !orderRef) return null;
  const payload = Buffer.from(JSON.stringify({ r: orderRef, e: now + POST_PURCHASE_TOKEN_MINUTES * 60_000 }), "utf8").toString("base64url");
  return `${payload}.${sign(payload, s)}`;
}

export type AddonClaim = { ok: true; orderRef: string } | { ok: false; reason: "invalid" | "expired" };

export function verifyAddonToken(token: unknown, now = Date.now()): AddonClaim {
  const s = secret();
  const raw = String(token ?? "");
  const dot = raw.indexOf(".");
  if (!s || dot < 1) return { ok: false, reason: "invalid" };
  const payload = raw.slice(0, dot);
  const a = Buffer.from(sign(payload, s));
  const b = Buffer.from(raw.slice(dot + 1));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "invalid" };
  let body: { r?: unknown; e?: unknown };
  try { body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return { ok: false, reason: "invalid" }; }
  const orderRef = typeof body.r === "string" ? body.r : "";
  const expiresAt = Number(body.e);
  if (!orderRef || !Number.isFinite(expiresAt)) return { ok: false, reason: "invalid" };
  if (now > expiresAt) return { ok: false, reason: "expired" };
  return { ok: true, orderRef };
}
