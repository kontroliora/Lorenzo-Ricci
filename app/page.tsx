import { Hero } from "@/components/home/Hero";
import { PromoHero } from "@/components/home/PromoHero";
import { XmasHero } from "@/components/home/XmasHero";
import { XMAS_PROMO } from "@/lib/xmas-promo";
import { TrustBar } from "@/components/home/TrustBar";
import { heroJewel } from "@/lib/hero";
import { FeaturedWatches } from "@/components/home/FeaturedWatches";
import { WalletsSection } from "@/components/home/WalletsSection";
import { MilanoAvorioFlagship } from "@/components/home/MilanoAvorioFlagship";
import { JewellerySection } from "@/components/home/JewellerySection";
import { NewCollectionSection } from "@/components/home/NewCollectionSection";
import { homeCollectionPicks } from "@/lib/new-collection";
import { EditorialJewellery } from "@/components/home/EditorialJewellery";
import { BrandValues } from "@/components/home/BrandValues";
import { TestimonialsSection } from "@/components/home/TestimonialsSection";
import { getProductBySlug, products } from "@/lib/products";
import { SaleBanner } from "@/components/home/SaleBanner";
import { campaignLabel, maxDiscountRounded } from "@/lib/sale-campaign";
import { getPriceOverrides, applyOverride, applyOverrides } from "@/lib/price-overrides";
import { SHELF } from "@/lib/storefront";
import { getSoldOutSlugs } from "@/lib/sold-out";
import { getApprovedReviewCounts } from "@/lib/user-reviews-server";
import { displayRating, displayReviewCount } from "@/lib/user-reviews";
import { getSiteReviews, statsOf, homeReviews } from "@/lib/site-reviews";
import { ReviewsLine } from "@/components/reviews/ReviewsLine";
// import { InstagramSection } from "@/components/home/InstagramSection";

// Durable price overrides (supabase/product_price_overrides.sql, read via
// lib/price-overrides.ts) for the Milano Avorio flagship section below — page
// stays statically generated; the admin discount route calls revalidatePath("/")
// on every write.
//
// Note: FeaturedWatches and WalletsSection (rendered below) are "use client" and
// call getWatches()/getProductBySlug themselves in the browser bundle — like
// ProductInfo's sibling-swatch lookup, they're outside this merge point and keep
// showing the plain catalog price. Only the Milano Avorio flagship (fed a `product`
// prop from here) picks up an override on the homepage.

// The sale banner's label follows the date and its percentage the live prices / stock. Rebuilt hourly; a sell-out
// (lib/stock-pages.ts), a price change (admin discount route) and a campaign phase switch (/api/cron/campaign-phase)
// rebuild it at once.
export const revalidate = 3600;

export default async function HomePage() {
  const overrides = await getPriceOverrides();
  const rawMilanoAvorio = getProductBySlug("bag-milano-avorio");
  const milanoAvorio = rawMilanoAvorio ? applyOverride(rawMilanoAvorio, overrides) : undefined;

  // Sold-out products are left out of the home sections (stock-driven; their own pages still say "Изчерпан")
  const soldOut = await getSoldOutSlugs();
  // Hero: never a sold-out product - both slides are picked from live stock (lib/hero.ts).
  const soldOutSet = new Set(soldOut);

  // Sale banner (lib/sale-campaign.ts): biggest live discount among buyable products, rounded down to 5%, and the
  // campaign phase of today (Europe/Sofia). No discount, or a date outside every phase -> no banner.
  const salePct = maxDiscountRounded(applyOverrides(products, overrides), new Set(soldOut));
  const saleLabel = campaignLabel();

  // "Дамска колекция" (the 2026 collection): one row of 4 in the shop and in stock, showcase order (lib/new-collection.ts).
  const newPieces = homeCollectionPicks(applyOverrides(products, overrides), new Set(soldOut));
  // Card badge here mirrors each piece's own title badge (owner, 21.11.2026), not the real average (always "4.8") - see
  // lib/user-reviews.ts displayRating / displayReviewCount.
  const realNewPiecesReviewCounts = await getApprovedReviewCounts(newPieces.map((p) => p.slug));
  const newPiecesReviewCounts: Record<string, { count: number; avg: number }> = {};
  for (const p of newPieces) {
    const r = realNewPiecesReviewCounts[p.slug];
    if (r) newPiecesReviewCounts[p.slug] = { count: displayReviewCount(p.slug, r.count), avg: displayRating(p.slug) };
  }

  // Hero: one slide, "Дамска колекция", with the photos of a necklace + bracelet pair that is in stock (lib/hero.ts).
  const jewel = heroJewel(soldOutSet);

  // Rating + count (hero line, trust bar, reviews section): the one site-wide source, lib/site-reviews.ts.
  const siteReviews = await getSiteReviews();
  const reviewStats = siteReviews && siteReviews.length ? statsOf(siteReviews) : null;

  return (
    <>
      {/* Last-sale hero (lib/promo-phases.ts): the women's collection photo with the last-sale texts */}
      {/* XMAS_PROMO=true (lib/xmas-promo.ts): the Christmas hero; off = the last-sale hero as before */}
      {XMAS_PROMO ? <XmasHero /> : <PromoHero fallback={<Hero jewel={jewel} />} />}
      <ReviewsLine stats={reviewStats} />
      <TrustBar />
      {saleLabel && salePct >= 5 && <SaleBanner label={saleLabel} pct={salePct} />}
      {/* The new collection is the main campaign: right under the hero and the sale bar, above the watches and leather */}
      <NewCollectionSection pieces={newPieces} reviewCounts={newPiecesReviewCounts} />
      {/* "Какво казват клиентите" right after "Дамска колекция" (owner, 23.11.2026): photos first, button to /otzivi */}
      {siteReviews && <TestimonialsSection reviews={homeReviews(siteReviews)} stats={reviewStats} />}
      {/* Hidden collections (lib/storefront.ts SHELF): their home sections are not drawn; switch the flag back on to restore them */}
      {SHELF.watches && <FeaturedWatches soldOut={soldOut} />}
      {SHELF.leather && <WalletsSection soldOut={soldOut} />}
      {SHELF.leather && milanoAvorio && <MilanoAvorioFlagship product={milanoAvorio} />}
      {SHELF.jewelleryClassic && <JewellerySection />}
      <EditorialJewellery />
      <BrandValues />
      {/* <InstagramSection /> */}
    </>
  );
}
