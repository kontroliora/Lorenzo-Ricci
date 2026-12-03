import { unstable_cache } from "next/cache";
import type { EcontCity, EcontPlaceName } from "./econt-address";

// Econt's nomenclatures for door delivery (owner, 04.12.2026): the places Econt serves now, and the streets / quarters of one place.
// Public (no login), from the LIVE Econt (demo.econt.com has every village of the country, even the ones live has stopped).
// Cut down to what lib/econt-address.ts compares and cached: places for 6 h, streets / quarters for a day per place. A broken
// answer is never cached; null = Econt did not answer (the label then tries the address as free text).

const BASE = "https://ee.econt.com/services/Nomenclatures/NomenclaturesService";
const H = 3600;

async function call<T>(method: string, body: unknown, timeoutMs = 20_000): Promise<T> {
  const r = await fetch(`${BASE}.${method}.json`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`Econt ${method} HTTP ${r.status}`);
  return (await r.json()) as T;
}

type RawCity = { id?: number; name?: string; nameEn?: string; postCode?: string; regionName?: string; country?: { code3?: string } };
async function fetchCities(): Promise<EcontCity[]> {
  const d = await call<{ cities?: RawCity[] }>("getCities", { countryCode: "BGR" }, 30_000);
  const out = (d.cities ?? []).filter((c) => c.id && c.name && (c.country?.code3 ?? "BGR") === "BGR")
    .map((c) => ({ i: c.id!, n: c.name!.trim(), e: (c.nameEn ?? "").trim(), p: String(c.postCode ?? "").trim(), r: (c.regionName ?? "").trim() }));
  if (out.length < 300) throw new Error(`Econt getCities returned only ${out.length} places`);
  return out;
}
const cachedCities = unstable_cache(fetchCities, ["econt-cities-bg-v1"], { revalidate: 6 * H });
let lastCities: EcontCity[] | null = null;
export async function getEcontCities(): Promise<EcontCity[] | null> {
  try { lastCities = await cachedCities(); } catch (e) { console.error("[econt-nomenclature] cities:", e instanceof Error ? e.message : e); }
  return lastCities;
}

type RawName = { name?: string; nameEn?: string };
const slim = (l: RawName[] | undefined): EcontPlaceName[] => (l ?? []).filter((x) => x.name).map((x) => ({ n: x.name!.trim(), e: (x.nameEn ?? "").trim() }));
const cachedStreets = unstable_cache(async (cityId: number) => slim((await call<{ streets?: RawName[] }>("getStreets", { cityID: cityId })).streets), ["econt-streets-v1"], { revalidate: 24 * H });
const cachedQuarters = unstable_cache(async (cityId: number) => slim((await call<{ quarters?: RawName[] }>("getQuarters", { cityID: cityId })).quarters), ["econt-quarters-v1"], { revalidate: 24 * H });

/** The streets and quarters of one Econt place ([] when Econt has none or does not answer). */
export async function getPlaceNames(cityId: number): Promise<{ streets: EcontPlaceName[]; quarters: EcontPlaceName[] }> {
  const [streets, quarters] = await Promise.all([
    cachedStreets(cityId).catch((e) => { console.error("[econt-nomenclature] streets", cityId, e instanceof Error ? e.message : e); return [] as EcontPlaceName[]; }),
    cachedQuarters(cityId).catch((e) => { console.error("[econt-nomenclature] quarters", cityId, e instanceof Error ? e.message : e); return [] as EcontPlaceName[]; }),
  ]);
  return { streets, quarters };
}
