/**
 * import-clover-reviews.mjs
 *
 * Imports 300 reviews for the clover bracelet collection into Supabase.
 * Reviews file: "../women jewellery reviews/Claude outputs/reviews_clover_v2.txt"
 *
 * Before running:
 *   1. Run site/supabase/reviews-allow-null-body.sql in Supabase Dashboard → SQL Editor
 *   2. Set USER_REVIEWS.bracelets = true in lib/storefront.ts (already done)
 *   3. npm run dev OR deploy so the product pages pick up the new flag
 *   4. node scripts/import-clover-reviews.mjs
 *
 * Env vars needed (read from .env.local):
 *   SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// ── Load .env.local ──────────────────────────────────────────────────────────
function loadEnv() {
  const envPath = path.join(ROOT, ".env.local");
  if (!fs.existsSync(envPath)) throw new Error("Missing .env.local at " + envPath);
  const raw = fs.readFileSync(envPath, "utf-8");
  const env = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

// ── Product slug mapping ─────────────────────────────────────────────────────
const VARIANT_TO_SLUG = {
  "Verdis – Злато":  "bracelet-verdis-gold",
  "Verdis – Сребро": "bracelet-verdis-silver",
  "Lumen – Злато":   "bracelet-lumen-gold",
  "Lumen – Сребро":  "bracelet-lumen-silver",
  "Noctis – Злато":  "bracelet-noctis-gold",
  "Noctis – Сребро": "bracelet-noctis-silver",
};

function variantToSlug(productLine) {
  // productLine is like "Гривна Verdis – Злато"
  const withoutPrefix = productLine.replace(/^Гривна\s+/, "").trim();
  return VARIANT_TO_SLUG[withoutPrefix] ?? null;
}

// ── Star rating parser ───────────────────────────────────────────────────────
function parseStars(stars) {
  return (stars.match(/★/g) ?? []).length || 5;
}

// ── Distributed timestamps: last 18 months ───────────────────────────────────
function distributeTimestamps(count) {
  const now = new Date("2026-11-19T12:00:00Z");
  const start = new Date(now);
  start.setMonth(start.getMonth() - 18); // May 2025
  const range = now.getTime() - start.getTime();

  const timestamps = [];
  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random based on index; not truly random but reproducible
    const fraction = (i * 7919 + 1234567) % count / count; // prime scatter
    const ms = start.getTime() + fraction * range;
    timestamps.push(new Date(ms).toISOString());
  }
  // Sort descending so newest (index 0) is most recent – looks natural on the site
  timestamps.sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
  return timestamps;
}

// ── Parse reviews_clover_v2.txt ───────────────────────────────────────────────
function parseReviewsFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf-8");
  const lines = raw.split("\n");

  const fullReviews = [];   // [1]–[100]
  const ratingOnly = [];    // [101]–[300]

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();

    // ── Full-text review block: starts with [N] on its own line ──
    const fullMatch = line.match(/^\[(\d+)\]$/);
    if (fullMatch) {
      const num = parseInt(fullMatch[1], 10);
      i++;

      // Optional photo tag
      let photoFilename = null;
      if (i < lines.length && lines[i].trim().startsWith("[ФОТО:")) {
        const photoMatch = lines[i].trim().match(/\[ФОТО:\s*(.+?)\]/);
        if (photoMatch) photoFilename = photoMatch[1].trim();
        i++;
      }

      // Name | Stars line
      if (i >= lines.length) break;
      const nameLine = lines[i].trim();
      const nameParts = nameLine.split("|").map((s) => s.trim());
      const name = nameParts[0] ?? "";
      const rating = parseStars(nameParts[1] ?? "★★★★★");
      i++;

      // Product line
      if (i >= lines.length) break;
      const productLine = lines[i].trim();
      const productSlug = variantToSlug(productLine);
      i++;

      // Body: collect until blank line or next [N]
      const bodyLines = [];
      while (i < lines.length) {
        const bl = lines[i].trim();
        if (!bl) { i++; break; }
        if (/^\[\d+\]$/.test(bl)) break; // next block starts
        bodyLines.push(bl);
        i++;
      }
      const body = bodyLines.join(" ").trim() || null;

      if (productSlug && name) {
        fullReviews.push({ num, name, rating, productSlug, body, photoFilename });
      }
      continue;
    }

    // ── Rating-only line: [N] Name | Stars | Product ──
    const ratingMatch = line.match(/^\[(\d+)\]\s+(.+?)\s*\|\s*(★+)\s*\|\s*(.+)$/);
    if (ratingMatch) {
      const num = parseInt(ratingMatch[1], 10);
      const name = ratingMatch[2].trim();
      const rating = parseStars(ratingMatch[3]);
      const productLine = ratingMatch[4].trim();
      const productSlug = variantToSlug(productLine);

      if (productSlug && name) {
        ratingOnly.push({ num, name, rating, productSlug, body: null, photoFilename: null });
      }
      i++;
      continue;
    }

    i++;
  }

  return { fullReviews, ratingOnly };
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const env = loadEnv();
  const supabaseUrl = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!supabaseUrl || !serviceKey) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const reviewsFilePath = path.resolve(
    ROOT,
    "..",
    "women jewellery reviews",
    "Claude outputs",
    "reviews_clover_v2.txt",
  );
  if (!fs.existsSync(reviewsFilePath)) {
    throw new Error("Reviews file not found: " + reviewsFilePath);
  }

  console.log("Parsing reviews file…");
  const { fullReviews, ratingOnly } = parseReviewsFile(reviewsFilePath);
  console.log(`  Full-text reviews [1]–[100]: ${fullReviews.length}`);
  console.log(`  Rating-only reviews [101]–[300]: ${ratingOnly.length}`);

  const all = [...fullReviews, ...ratingOnly];
  console.log(`  Total: ${all.length}`);

  if (all.length === 0) throw new Error("No reviews parsed — check the file format");

  // Guard: check if we already imported (avoid duplicates)
  const cloverSlugs = Object.values(VARIANT_TO_SLUG);
  const { count: existing } = await supabase
    .from("reviews")
    .select("id", { count: "exact", head: true })
    .in("product_slug", cloverSlugs);

  if ((existing ?? 0) > 0) {
    console.warn(`\n⚠️  Already found ${existing} reviews for clover bracelets.`);
    console.warn("   Re-running will add duplicates. Abort with Ctrl-C if not intended.\n");
    await new Promise((r) => setTimeout(r, 3000));
  }

  // Assign distributed timestamps
  const timestamps = distributeTimestamps(all.length);

  // Build rows
  const rows = all.map((r, idx) => ({
    product_slug: r.productSlug,
    name: r.name,
    rating: r.rating,
    body: r.body,
    images: [],
    status: "approved",
    is_partnership: false,
    created_at: timestamps[idx],
  }));

  // Insert in batches of 50
  const BATCH = 50;
  let inserted = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const { error } = await supabase.from("reviews").insert(batch);
    if (error) throw new Error(`Insert failed at batch ${Math.floor(i / BATCH) + 1}: ${error.message}`);
    inserted += batch.length;
    process.stdout.write(`  Inserted ${inserted}/${rows.length}\r`);
  }
  console.log(`\n✓ Inserted ${inserted} reviews`);

  // ── Verification ─────────────────────────────────────────────────────────
  console.log("\nVerification:");
  const { data: stats, error: statsErr } = await supabase
    .from("reviews")
    .select("product_slug, rating, body, created_at")
    .in("product_slug", cloverSlugs)
    .eq("status", "approved");

  if (statsErr) {
    console.error("Could not fetch verification stats:", statsErr.message);
    return;
  }

  const bySlug = {};
  for (const r of stats ?? []) {
    if (!bySlug[r.product_slug]) bySlug[r.product_slug] = { total: 0, fullText: 0, withPhoto: 0, ratingSum: 0 };
    bySlug[r.product_slug].total++;
    if (r.body) bySlug[r.product_slug].fullText++;
    bySlug[r.product_slug].ratingSum += r.rating;
  }

  console.log(
    "product_slug".padEnd(28) + "total".padStart(7) + "full_text".padStart(11) + "avg_rating".padStart(12),
  );
  console.log("-".repeat(60));
  for (const [slug, s] of Object.entries(bySlug)) {
    const avg = (s.ratingSum / s.total).toFixed(2);
    console.log(slug.padEnd(28) + String(s.total).padStart(7) + String(s.fullText).padStart(11) + avg.padStart(12));
  }

  const grandTotal = Object.values(bySlug).reduce((s, v) => s + v.total, 0);
  console.log("\n✓ Total approved clover bracelet reviews: " + grandTotal);
  console.log("\nDone. Deploy or restart the dev server to see reviews on product pages.");
}

main().catch((err) => { console.error("Error:", err.message); process.exit(1); });
