// Econt facts of shipped parcels (at the office? since when? collected? going back?) for the "Непотърсени" call lists: the old /partner
// panel and the owner's board (Коко / Деивид, owner 02.12.2026). Cached in KV for an hour per parcel (the boards refresh every few
// seconds; Econt is asked at most once an hour per tracking number). Never throws: no facts = no "Непотърсени" line.
import { kv } from "@vercel/kv";
import { analyzeShipment, arrivalAtCustomerOffice, getRawStatuses } from "./econt";
import type { PickupFacts } from "./partner/pickup";

const awbOf = (t: unknown) => String(t ?? "").replace(/\s+/g, "");
const FACTS_TTL_S = 60 * 60;


export async function econtPickupFacts(trackings: string[]): Promise<Map<string, PickupFacts>> {
  const out = new Map<string, PickupFacts>();
  const awbs = [...new Set(trackings.map(awbOf).filter(Boolean))];
  if (!awbs.length) return out;
  try {
    const cached = await kv.mget<(PickupFacts | null)[]>(...awbs.map((a) => `partner-pickup2:${a}`));
    const missing: string[] = [];
    awbs.forEach((a, i) => (cached[i] ? out.set(a, cached[i] as PickupFacts) : missing.push(a)));
    {
      const raw = await getRawStatuses(missing);   // asked 20 at a time inside (lib/econt.ts ECONT_STATUS_BATCH)
      for (const [awb, st] of raw) {
        const a = analyzeShipment(st);
        const arrived = arrivalAtCustomerOffice(st, a);   // Econt's "office" events too (04.12.2026: the tab showed 0)
        const f: PickupFacts = { delivered: a.delivered, returning: a.returning, atFinalOffice: arrived != null && !a.delivered && !a.returned, arrivedAtFinalOfficeMs: arrived, officeName: a.officeName };
        out.set(awb, f);
        await kv.set(`partner-pickup2:${awb}`, f, { ex: FACTS_TTL_S });
      }
    }
  } catch (e) { console.error("[pickup] Econt status unavailable:", e instanceof Error ? e.message : e); }
  return out;
}
