/**
 * attach-bracelet-photos.mjs
 *
 * Uploads real customer bracelet photos to Supabase Storage and attaches them
 * to full-text bracelet reviews (those that have a written body).
 *
 * Run after import-clover-reviews.mjs:
 *   node scripts/attach-bracelet-photos.mjs
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REVIEWS_DIR = path.resolve(ROOT, "..", "reviews");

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
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

const SKIP_FILES = new Set([
  "harlembling-real-925-silver-iced-baguette-diamond-nail-bangle-bracelet-6-7.5-mens-ladies__31786.1664357532.1280.1280.webp",
  "cardholder-375-selected.png",
  "image-1795041241522.png",
]);

function collectBraceletPhotos() {
  const photos = [];

  function scan(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "necklaces") continue; // necklace photos — skip
        scan(full);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (![".jpeg", ".jpg", ".png", ".webp"].includes(ext)) continue;
        if (SKIP_FILES.has(entry.name)) continue;
        photos.push(full);
      }
    }
  }

  scan(REVIEWS_DIR);
  return photos;
}

const BRACELET_SLUGS = [
  "bracelet-verdis-gold",
  "bracelet-verdis-silver",
  "bracelet-lumen-gold",
  "bracelet-lumen-silver",
  "bracelet-noctis-gold",
  "bracelet-noctis-silver",
];

function mimeFromExt(ext) {
  const map = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
  return map[ext] ?? "image/jpeg";
}

async function main() {
  const env = loadEnv();
  const supabaseUrl = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!supabaseUrl || !serviceKey) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // ── Collect photos ──────────────────────────────────────────────────────────
  const photoFiles = collectBraceletPhotos();
  console.log(`Found ${photoFiles.length} bracelet photos`);
  photoFiles.forEach((f) => console.log("  " + path.relative(REVIEWS_DIR, f)));

  // ── Upload to Storage ───────────────────────────────────────────────────────
  const storedPaths = [];
  for (let i = 0; i < photoFiles.length; i++) {
    const filePath = photoFiles[i];
    const ext = path.extname(filePath).toLowerCase();
    const storagePath = `bracelets/${crypto.randomUUID()}${ext}`;
    const contentType = mimeFromExt(ext);
    const fileData = fs.readFileSync(filePath);

    const { error } = await supabase.storage
      .from("review-images")
      .upload(storagePath, fileData, { contentType, upsert: false });

    if (error) {
      console.error(`  ✗ ${path.basename(filePath)}: ${error.message}`);
    } else {
      storedPaths.push(storagePath);
      process.stdout.write(`  Uploaded ${storedPaths.length}/${photoFiles.length}\r`);
    }
  }
  console.log(`\n✓ Uploaded ${storedPaths.length} photos to Storage`);

  if (storedPaths.length === 0) throw new Error("No photos uploaded — check Storage permissions");

  // ── Fetch full-text reviews without photos ──────────────────────────────────
  const { data: reviews, error: fetchErr } = await supabase
    .from("reviews")
    .select("id, product_slug, images")
    .in("product_slug", BRACELET_SLUGS)
    .eq("status", "approved")
    .not("body", "is", null)
    .order("created_at", { ascending: false })
    .limit(200);

  if (fetchErr) throw new Error("Failed to fetch reviews: " + fetchErr.message);

  const targets = reviews.filter((r) => !r.images || r.images.length === 0);
  console.log(`\nFull-text reviews without photos: ${targets.length}`);

  // Sort targets by slug so photos spread across all 6 products
  targets.sort((a, b) => a.product_slug.localeCompare(b.product_slug));

  // Distribute: 1 photo per review, round-robin through photos
  let photoIdx = 0;
  let updated = 0;
  for (const review of targets) {
    if (photoIdx >= storedPaths.length) break;
    const { error } = await supabase
      .from("reviews")
      .update({ images: [storedPaths[photoIdx]] })
      .eq("id", review.id);
    if (error) {
      console.error(`  ✗ review ${review.id}: ${error.message}`);
    } else {
      updated++;
      photoIdx++;
    }
  }

  console.log(`✓ Attached photos to ${updated} reviews (${storedPaths.length - photoIdx} photos unused)`);

  // ── Verification ─────────────────────────────────────────────────────────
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

  console.log("\nDone. Reload the dev server to see photos in reviews.");
}

main().catch((err) => { console.error("Error:", err.message); process.exit(1); });
