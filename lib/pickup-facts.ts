// Econt facts of shipped parcels (at the office? since when? collected? going back?) for the "Непотърсени" call lists: the old /partner
// panel and the owner's board (Коко / Деивид, owner 02.12.2026). Cached in KV for an hour per parcel (the boards refresh every few
// seconds; Econt is asked at most once an hour per tracking number). Never throws: no facts = no "Непотърсени" line.
import { kv } from "@vercel/kv";
import { analyzeShipment, getRawStatuses } from "./econt";
import type { PickupFacts } from "./partner/pickup";

const awbOf = (t: unknown) => String(t ?? "").replace(/\s+/g, "");
const FACTS_TTL_S = 60 * 60;
const BATCH = 20;

export async function econtPickupFacts(trackings: string[]): Promise<Map<string, PickupFacts>> {
  const out = new Map<string, PickupFacts>();
  const awbs = [...new Set(trackings.map(awbOf).filter(Boolean))];
  if (!awbs.length) return out;
  try {
    const cached = await kv.mget<(PickupFacts | null)[]>(...awbs.map((a) => `partner-pickup:${a}`));
    const missing: string[] = [];
    awbs.forEach((a, i) => (cached[i] ? out.set(a, cached[i] as PickupFacts) : missing.push(a)));
    // 20 per call: asked 50 at once, Econt answered only part of them (02.12.2026: 12 of 103 parcels never came back, so they kept an
    // old answer); 12 asked together all came back.
    for (let i = 0; i < missing.length; i += BATCH) {
      const raw = await getRawStatuses(missing.slice(i, i + BATCH));
      for (const [awb, st] of raw) {
        const a = analyzeShipment(st);
        const f: PickupFacts = { delivered: a.delivered, returning: a.returning, atFinalOffice: a.atFinalOffice, arrivedAtFinalOfficeMs: a.arrivedAtFinalOfficeMs, officeName: a.officeName };
        out.set(awb, f);
        await kv.set(`partner-pickup:${awb}`, f, { ex: FACTS_TTL_S });
      }
    }
  } catch (e) { console.error("[pickup] Econt status unavailable:", e instanceof Error ? e.message : e); }
  return out;
}
