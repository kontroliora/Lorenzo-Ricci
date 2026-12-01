// The other colours / metals of the same product, for the panel's order form ("Създай подобна": Злато -> Черно).
// Pure (no React, no server imports). The shop's swatch rows live in components/product/ProductInfo.tsx and
// components/ro/product/RoProductInfo.tsx; this follows the same grouping:
//   watches     - the two families below (the original trio, the Yachting trio), never across them
//   wallets / cardholders / clutches - every product of that category is a colour of the same model
//                 (the one-off Milano Avorio bag has no siblings)
//   jewellery   - the 2026 collection's gold / silver twin (lib/new-collection.ts collectionSwatches)
import { allProducts } from "./products";
import { collectionSwatches } from "./new-collection";
import type { Product } from "./types";

const WATCH_FAMILIES: string[][] = [
  ["chrono-black", "golden-eclipse", "polar-frost"],
  ["yachting-black", "yachting-blue", "yachting-white"],
];
const ONE_OFF_BAG = "bag-milano-avorio";

/** Every variant of this product, itself included, in catalogue order. Just [itself] when it comes in one version only. */
export function variantsOf(slug: string): Product[] {
  const me = allProducts.find((p) => p.slug === slug);
  if (!me) return [];
  let slugs: string[] = [];
  if (me.category === "watches") slugs = WATCH_FAMILIES.find((f) => f.includes(slug)) ?? [];
  else if (me.category === "wallets" || me.category === "cardholders") slugs = allProducts.filter((p) => p.category === me.category).map((p) => p.slug);
  else if (me.category === "bags" && slug !== ONE_OFF_BAG) slugs = allProducts.filter((p) => p.category === "bags" && p.slug !== ONE_OFF_BAG).map((p) => p.slug);
  else if (me.category === "jewellery") slugs = collectionSwatches(slug, "bg").map((s) => s.slug);
  const list = allProducts.filter((p) => slugs.includes(p.slug));
  return list.some((p) => p.slug === slug) ? list : [me, ...list];
}
