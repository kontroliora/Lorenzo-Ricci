import { getRawStatuses } from "@/lib/econt";
import { isMainSite } from "@/lib/source-site";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { shipmentsByAwb } from "@/lib/shipments";

/** The OTHER parcel of a two-parcel order (lib/shipments.ts, 01.12.2026): its number + status, or "not sent yet". Never its lines. */
async function siblingParcel(awb: string): Promise<{ awb: string | null; status: string } | null> {
  try {
    const r = await shipmentsByAwb(supabaseAdmin(), awb);
    if (!r || r.shipments.length < 2) return null;
    const other = r.shipments.find((s) => s.tracking_number !== awb && s.econt_shipment_number !== awb && s.status !== "cancelled");
    if (!other) return null;
    const word: Record<string, string> = { pending: "подготвя се за изпращане", shipped: "изпратена", delivered: "доставена", returning: "връща се", returned: "върната", restocked: "върната" };
    return { awb: other.status === "pending" ? null : other.tracking_number ?? null, status: word[other.status] ?? other.status };
  } catch { return null; }
}

/** The waybill belongs to an order of ANOTHER storefront (CHRONOBG): never shown on lorenzo-ricci.com. */
async function isOtherStoreAwb(awb: string): Promise<boolean> {
  if (!/^\d{6,20}$/.test(awb)) return false;   // digits only: the value goes into a PostgREST filter
  const sb = supabaseAdmin();
  const [o, p] = await Promise.all([
    sb.from("orders").select("source_site").or(`tracking_number.eq.${awb},econt_shipment_number.eq.${awb}`).limit(5),
    shipmentsByAwb(sb, awb).catch(() => null),
  ]);
  const rows = (o.data ?? []) as { source_site?: string | null }[];
  if (rows.some((r) => !isMainSite(r))) return true;
  if (p) {
    const { data } = await sb.from("orders").select("source_site").eq("id", p.orderId).maybeSingle();
    if (data && !isMainSite(data as { source_site?: string | null })) return true;
  }
  return false;
}

export const dynamic = "force-dynamic";
export const metadata = { title: "Проследяване на пратка · Lorenzo Ricci", robots: "noindex" };

type RawEvent = { destinationType?: string; destinationDetails?: string; officeName?: string; time?: number };

function sofia(ms?: number): string {
  if (!ms) return "";
  return new Intl.DateTimeFormat("bg-BG", {
    timeZone: "Europe/Sofia", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(new Date(ms));
}

const NAVY = "#0a0e1f";

function Shell({ children }: { children: React.ReactNode }) {
  // No logo header here - the site layout's header already shows the brand.
  // Just a clean title + gold rule + content, with breathing room below the
  // real header so nothing jams up.
  return (
    <div style={{ padding: "130px 16px 72px", fontFamily: "Arial, Helvetica, sans-serif" }}>
      <div style={{ maxWidth: 600, margin: "0 auto", background: "#fff", boxShadow: "0 2px 24px rgba(15,12,8,.09)", padding: "38px 40px 44px" }}>
        <p style={{ margin: 0, fontSize: 12, letterSpacing: ".24em", textTransform: "uppercase", color: NAVY, textAlign: "center" }}>Проследяване на пратка</p>
        <div style={{ height: 2, width: 56, margin: "18px auto 0", background: "linear-gradient(to right,#b8944a,#d4af6a,#e8c878,#d4af6a,#b8944a)" }} />
        <div style={{ paddingTop: 30 }}>{children}</div>
      </div>
    </div>
  );
}

export default async function TrackPage({ params }: { params: Promise<{ awb: string }> }) {
  const { awb } = await params;
  const clean = decodeURIComponent(awb).replace(/\s+/g, "");

  let status: Record<string, unknown> | null = null;
  let econtDown = false;
  try {
    // Lorenzo Ricci's tracking page shows ONLY Lorenzo Ricci's parcels (owner, 02.12.2026): a CHRONOBG waybill (its own Econt
    // account, its own customers) is never looked up or shown here - it gets the same "no information" answer as an unknown number.
    if (!(await isOtherStoreAwb(clean))) {
      const map = await getRawStatuses([clean]);
      status = (map.get(clean) as Record<string, unknown>) ?? null;
    }
  } catch (e) {
    console.error("[track] Econt API failed for", clean, e);
    econtDown = true;
  }

  if (!status) {
    // Our copy of the data is missing (Econt API down, or not yet known to it): send the customer to Econt's own page for this AWB.
    const econtUrl = `https://www.econt.com/services/track-shipment/${encodeURIComponent(clean)}`;
    return (
      <Shell>
        <p style={{ fontFamily: "Georgia, serif", fontSize: 20, color: NAVY, margin: "0 0 10px" }}>Пратка {clean}</p>
        <p style={{ color: "#666", fontSize: 14, lineHeight: 1.7, margin: 0 }}>
          {econtDown
            ? "В момента не можем да заредим статуса на пратката. Можете да я проследите директно на сайта на Еконт."
            : "Все още няма информация за тази пратка. Ако току-що е изпратена, проверете отново след няколко часа или я проследете директно на сайта на Еконт."}
        </p>
        <a href={econtUrl} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: 22, background: NAVY, color: "#fff", fontSize: 11, letterSpacing: ".22em", textTransform: "uppercase", textDecoration: "none", padding: "14px 32px" }}>
          Проследете в Еконт
        </a>
        <p style={{ color: "#999", fontSize: 13, lineHeight: 1.7, margin: "22px 0 0" }}>При въпроси ни пишете на info@lorenzo-ricci.com.</p>
      </Shell>
    );
  }

  const sibling = await siblingParcel(clean);
  const events = (Array.isArray(status.trackingEvents) ? status.trackingEvents : []) as RawEvent[];
  const shortStatus = String(status.shortDeliveryStatus ?? "В обработка");
  const delivered = status.deliveryTime != null;
  const timeline = [...events].reverse().filter((e) => e.destinationType !== "prepared" || events.length === 1);

  return (
    <Shell>
      <p style={{ fontSize: 11, letterSpacing: ".22em", textTransform: "uppercase", color: "#888", margin: "0 0 6px" }}>Тракинг номер</p>
      <p style={{ fontFamily: "Georgia, serif", fontSize: 22, color: NAVY, margin: "0 0 22px" }}>{clean}</p>

      <div style={{ background: delivered ? "#eef4ee" : "#f4f1ea", border: `1px solid ${delivered ? "#cfe0cf" : "#e8dfc8"}`, padding: "16px 20px", marginBottom: 30 }}>
        <p style={{ margin: 0, fontSize: 11, letterSpacing: ".18em", textTransform: "uppercase", color: "#888" }}>Текущ статус</p>
        <p style={{ margin: "4px 0 0", fontSize: 17, color: NAVY, fontFamily: "Georgia, serif" }}>{shortStatus}</p>
      </div>

      {sibling && (
        <div data-testid="track-sibling" style={{ border: "1px solid #e8dfc8", background: "#faf7f1", padding: "14px 18px", marginBottom: 30, fontSize: 14, color: "#444", lineHeight: 1.6 }}>
          <p style={{ margin: 0, fontFamily: "Georgia, serif", fontSize: 16, color: NAVY }}>Поръчката Ви е в 2 отделни пратки</p>
          <p style={{ margin: "6px 0 0" }}>
            Другата пратка: {sibling.awb ? <a href={`/track/${encodeURIComponent(sibling.awb)}`} style={{ color: NAVY }}>{sibling.awb}</a> : "още няма номер"} · {sibling.status}
          </p>
        </div>
      )}

      <p style={{ fontSize: 11, letterSpacing: ".22em", textTransform: "uppercase", color: "#888", margin: "0 0 16px" }}>История</p>
      <div>
        {timeline.map((e, i) => (
          <div key={i} style={{ display: "flex", gap: 14, paddingBottom: i === timeline.length - 1 ? 0 : 18 }}>
            <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "center" }}>
              <span style={{ width: 9, height: 9, borderRadius: "50%", background: i === 0 ? "#b8944a" : "#d8d0c2", marginTop: 5 }} />
              {i !== timeline.length - 1 && <span style={{ width: 1, flex: 1, background: "#e8dfc8", marginTop: 3 }} />}
            </div>
            <div style={{ paddingBottom: 2 }}>
              <p style={{ margin: 0, fontSize: 12, color: "#a8a09a" }}>{sofia(e.time)}</p>
              <p style={{ margin: "2px 0 0", fontSize: 14, color: i === 0 ? NAVY : "#555", lineHeight: 1.5 }}>
                {e.destinationDetails ?? ""}{e.officeName ? ` · ${e.officeName}` : ""}
              </p>
            </div>
          </div>
        ))}
      </div>

      <p style={{ marginTop: 32, paddingTop: 22, borderTop: "1px solid #e8dfc8", fontSize: 11, color: "#b0a898", textAlign: "center", lineHeight: 1.8 }}>
        Lorenzo Ricci · info@lorenzo-ricci.com
      </p>
    </Shell>
  );
}
