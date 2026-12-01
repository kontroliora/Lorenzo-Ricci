// One-off fix: several review photos were uploaded as raw camera originals (up to ~4.9MB JPEGs) instead of going through
// prepareReviewImage's resize step, so a phone loading the pooled women's-jewellery reviews section (which shows these
// as 80-96px thumbnails) had to pull tens of MB of images and images failed to load on weaker connections.
// Re-encodes every review image over SIZE_THRESHOLD to a WebP capped at 1600px (same policy as lib/user-reviews-server.ts
// prepareReviewImage: q85, rotate() for EXIF orientation), uploads it under a new random name in the same folder, repoints
// the review row at it, then deletes the old oversized object.
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { randomUUID } from "crypto";

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) throw new Error("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set");
const sb = createClient(url, key, { auth: { persistSession: false } });

const BUCKET = "review-images";
const SIZE_THRESHOLD = 400 * 1024; // webp copies from prepareReviewImage are well under this; raw camera originals are not

const WOMENS_SLUGS = [
  "bracelet-verdis-gold", "bracelet-verdis-silver", "bracelet-lumen-gold", "bracelet-lumen-silver",
  "bracelet-noctis-gold", "bracelet-noctis-silver", "bracelet-linea-gold", "bracelet-linea-silver",
  "bracelet-solaris-gold", "bracelet-solaris-silver", "bracelet-spira-gold", "bracelet-spira-silver",
  "necklace-verdis-gold", "necklace-verdis-silver", "necklace-lumen-gold", "necklace-lumen-silver",
  "necklace-noctis-gold", "necklace-noctis-silver",
];

console.log("1. Fetching reviews with photos under the 18 women's-collection slugs...");
const { data: rows, error: selErr } = await sb
  .from("reviews")
  .select("id, product_slug, images")
  .in("product_slug", WOMENS_SLUGS)
  .eq("status", "approved")
  .limit(3000);
if (selErr) throw new Error(selErr.message);
const withPhotos = (rows ?? []).filter((r) => r.images && r.images.length);
console.log(`   ${withPhotos.length} reviews have a photo.`);

let shrunk = 0, skipped = 0, failed = 0;

for (const row of withPhotos) {
  const newImages = [];
  for (const path of row.images) {
    const { data: fileBlob, error: dlErr } = await sb.storage.from(BUCKET).download(path);
    if (dlErr) { console.log(`   FAIL download ${path}: ${dlErr.message}`); failed++; newImages.push(path); continue; }
    const buf = Buffer.from(await fileBlob.arrayBuffer());
    if (buf.length <= SIZE_THRESHOLD) { skipped++; newImages.push(path); continue; }

    try {
      const out = await sharp(buf, { limitInputPixels: 80_000_000 })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer();
      const folder = path.split("/")[0]; // "bracelets" or "necklaces"
      const newPath = `${folder}/${randomUUID()}.webp`;
      const { error: upErr } = await sb.storage.from(BUCKET).upload(newPath, out, { contentType: "image/webp", upsert: false });
      if (upErr) throw new Error(upErr.message);
      newImages.push(newPath);
      console.log(`   shrunk ${path} (${(buf.length / 1024).toFixed(0)}KB) -> ${newPath} (${(out.length / 1024).toFixed(0)}KB)`);
      shrunk++;
      // old object removed only after the DB row is safely repointed, below
      row._oldPaths = row._oldPaths ?? [];
      row._oldPaths.push(path);
    } catch (e) {
      console.log(`   FAIL resize ${path}: ${e instanceof Error ? e.message : e}`);
      failed++;
      newImages.push(path);
    }
  }
  if (row._oldPaths?.length) {
    const { error: updErr } = await sb.from("reviews").update({ images: newImages }).eq("id", row.id);
    if (updErr) { console.log(`   FAIL db update ${row.id}: ${updErr.message}`); continue; }
    const { error: rmErr } = await sb.storage.from(BUCKET).remove(row._oldPaths);
    if (rmErr) console.log(`   (old file cleanup failed for ${row.id}, harmless: ${rmErr.message})`);
  }
}

console.log(`\nDone. shrunk=${shrunk} skipped(already small)=${skipped} failed=${failed}`);
