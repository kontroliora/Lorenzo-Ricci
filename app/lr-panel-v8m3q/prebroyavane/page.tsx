import { redirect } from "next/navigation";
import { COLLECTION_PIECES } from "@/lib/new-collection";
import { getCatalogProductBySlug } from "@/lib/products";
import { canUseCountSheet } from "./actions";
import { CountSheet, type SheetRow } from "./CountSheet";

export const dynamic = "force-dynamic";

// Лист за преброяване - the women's collection, every piece by metal (Злато / Сребро): name, code, photo, an empty box for the number.
// The system's expected count is deliberately NOT shown (owner 12.12.2026): the count must be what is on the shelf.
export default async function CountSheetPage() {
  const who = await canUseCountSheet();
  if (!who.ok) redirect("/lr-panel-v8m3q/orders");
  const rows: SheetRow[] = COLLECTION_PIECES.map((p) => {
    const prod = getCatalogProductBySlug(p.slug);
    return { slug: p.slug, name: prod?.name ?? p.slug, sku: prod?.sku ?? "", img: prod?.coverImage.src ?? "" };
  });
  return (
    <div style={{ minHeight: "100vh", background: "#0a0e1f", color: "#fff", fontFamily: "system-ui, sans-serif" }}>
      <main style={{ maxWidth: 560, margin: "0 auto", padding: "18px 16px 120px" }}>
        <h1 style={{ fontSize: 20, margin: "4px 0 4px", fontFamily: "Georgia, serif" }}>Лист за преброяване</h1>
        <p style={{ fontSize: 13, color: "rgba(255,255,255,0.55)", margin: "0 0 16px", lineHeight: 1.45 }}>
          Дамска колекция. Преброй всяко бижу <b>на рафта</b> (без пакетираните за изпращане) и напиши бройката. Празно поле = не е броено.
        </p>
        <CountSheet rows={rows} />
      </main>
    </div>
  );
}
