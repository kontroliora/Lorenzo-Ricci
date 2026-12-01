/**
 * redistribute-bracelet-photos.mjs
 * Redistributes already-uploaded bracelet photos evenly across all 6 bracelet slugs.
 */
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function loadEnv() {
  const raw = fs.readFileSync(path.join(ROOT, ".env.local"), "utf-8");
  const env = {};
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 0) continue;
    env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

const BRACELET_SLUGS = [
  "bracelet-verdis-gold",
  "bracelet-verdis-silver",
  "bracelet-lumen-gold",
  "bracelet-lumen-silver",
  "bracelet-noctis-gold",
  "bracelet-noctis-silver",
];

async function main() {
  const env = loadEnv();
  const supabase = createClient(
    env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } },
  );

  // Collect all uploaded photo paths from reviews that already have them
  const { data: withPhotos } = await supabase
    .from("reviews")
    .select("id, product_slug, images")
    .in("product_slug", BRACELET_SLUGS)
    .eq("status", "approved")
    .not("images", "eq", "{}");

  const uploadedPaths = (withPhotos ?? []).flatMap((r) => r.images ?? []);
  console.log(`Found ${uploadedPaths.length} uploaded photo paths`);

  // Clear all photo assignments first
  const { error: clearErr } = await supabase
    .from("reviews")
    .update({ images: [] })
    .in("product_slug", BRACELET_SLUGS)
    .eq("status", "approved");
  if (clearErr) throw new Error("Clear failed: " + clearErr.message);
  console.log("Cleared all photo assignments");

  // Fetch full-text reviews (with body) for each slug separately
  const reviewsBySlug = {};
  for (const slug of BRACELET_SLUGS) {
    const { data } = await supabase
      .from("reviews")
      .select("id")
      .eq("product_slug", slug)
      .eq("status", "approved")
      .not("body", "is", null)
      .order("created_at", { ascending: false })
      .limit(50);
    reviewsBySlug[slug] = (data ?? []).map((r) => r.id);
  }

  // Distribute photos round-robin across slugs
  // e.g. 32 photos / 6 slugs ≈ 5-6 per slug
  const photosPerSlug = Math.ceil(uploadedPaths.length / BRACELET_SLUGS.length);
  let photoIdx = 0;
  let totalUpdated = 0;

  for (const slug of BRACELET_SLUGS) {
    const reviewIds = reviewsBySlug[slug];
    const slugPhotos = uploadedPaths.slice(photoIdx, photoIdx + photosPerSlug);
    photoIdx += photosPerSlug;

    for (let i = 0; i < slugPhotos.length && i < reviewIds.length; i++) {
      const { error } = await supabase
        .from("reviews")
        .update({ images: [slugPhotos[i]] })
        .eq("id", reviewIds[i]);
      if (!error) totalUpdated++;
    }
    console.log(`  ${slug}: ${Math.min(slugPhotos.length, reviewIds.length)} photos assigned`);
  }

  console.log(`\n✓ Redistributed ${totalUpdated} photo assignments across all 6 slugs`);

  // Verification
  const { data: stats } = await supabase
    .from("reviews")
    .select("product_slug, images")
    .in("product_slug", BRACELET_SLUGS)
    .eq("status", "approved");

  const bySlug = {};
  for (const r of stats ?? []) {
    if (!bySlug[r.product_slug]) bySlug[r.product_slug] = { total: 0, withPhoto: 0 };
    bySlug[r.product_slug].total++;
    if (r.images && r.images.length > 0) bySlug[r.product_slug].withPhoto++;
  }

  console.log("\nproduct_slug".padEnd(28) + "total".padStart(7) + "with_photo".padStart(12));
  console.log("-".repeat(50));
  for (const [slug, s] of Object.entries(bySlug)) {
    console.log(slug.padEnd(28) + String(s.total).padStart(7) + String(s.withPhoto).padStart(12));
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
