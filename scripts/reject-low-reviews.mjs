// Reject approved reviews with rating ≤ 2 AND clear photos from all bracelet/necklace reviews.
// Run: node --env-file=.env.local scripts/reject-low-reviews.mjs   (from site/)
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) throw new Error("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set — run with --env-file=.env.local");

const sb = createClient(url, key, { auth: { persistSession: false } });

const SLUGS = [
  "bracelet-verdis-gold", "bracelet-verdis-silver",
  "bracelet-lumen-gold",  "bracelet-lumen-silver",
  "bracelet-noctis-gold", "bracelet-noctis-silver",
  "necklace-verdis-gold", "necklace-verdis-silver",
  "necklace-lumen-gold",  "necklace-lumen-silver",
  "necklace-noctis-gold", "necklace-noctis-silver",
];

// 1. Reject ≤2-star reviews
const { data: bad, error: e1 } = await sb.from("reviews").select("id, product_slug, rating, name").in("product_slug", SLUGS).eq("status", "approved").lte("rating", 2);
if (e1) throw new Error("List error: " + e1.message);
if (bad?.length) {
  console.log(`Rejecting ${bad.length} review(s) with ≤2★:`);
  for (const r of bad) console.log(`  [${r.rating}★] ${r.name} — ${r.product_slug}`);
  const { error: e2 } = await sb.from("reviews").update({ status: "rejected" }).in("id", bad.map(r => r.id));
  if (e2) throw new Error("Reject error: " + e2.message);
  console.log("✓ Rejected.\n");
} else {
  console.log("No ≤2★ reviews found.\n");
}

// 2. Clear photos from all bracelet/necklace reviews (removes wrong crocodile/watch photos)
const { data: withPhotos, error: e3 } = await sb.from("reviews").select("id, product_slug").in("product_slug", SLUGS).not("images", "eq", "{}");
if (e3) throw new Error("List photos error: " + e3.message);
const toClean = (withPhotos ?? []).filter(r => r !== null);
if (toClean.length) {
  console.log(`Clearing photos from ${toClean.length} review(s)...`);
  const { error: e4 } = await sb.from("reviews").update({ images: [] }).in("id", toClean.map(r => r.id));
  if (e4) throw new Error("Clear photos error: " + e4.message);
  console.log("✓ Photos cleared.");
} else {
  console.log("No reviews with photos found.");
}
