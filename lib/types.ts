export type ProductCategory = "watches" | "jewellery" | "wallets" | "cardholders" | "bags";
export type JewellerySubcategory = "bracelet" | "necklace";

export interface ProductImage {
  src: string;
  alt: string;
}

export interface ProductSpec {
  label: string;
  value: string;
}

export interface Product {
  id: string;
  slug: string;
  sku: string;
  name: string;
  category: ProductCategory;
  subcategory?: JewellerySubcategory;
  metal?: "gold" | "silver"; // jewellery colour; "silver" skips the gold-plating block (JewelleryDescription). Unset = gold.
  hidden?: boolean; // true = not on the shop at all (no listing, no page, not orderable); only the admin inventory sees it.
  // Used for products prepared ahead of launch (lib/new-collection.ts NEW_COLLECTION_LIVE).
  price: number;
  roPriceEur?: number; // the EUR amount the Romanian lei price is made from, when it must differ from `price` (lib/ro/config.ts ronOf)
  originalPrice?: number; // crossed-out prior price during a sale — MUST be the lowest price of the
  // previous 30 days (EU Omnibus rule). Setting it puts the product "on sale" (lib/price.ts
  // isOnSale): no set (bundle) or promo-code discount applies on top of it.
  currency: string;
  priceAED?: number; // optional Dubai price — shown to AE visitors instead of the EUR base
  priceRON?: number; // optional Romania price — shown to RO visitors instead of the EUR base

  description: string;
  tabDescription?: string[];   // multi-paragraph "ОПИСАНИЕ" tab copy; falls back to `description`
  descriptionSections?: { heading: string; body: string | string[] }[]; // quiet-heading prose
  // sections for the "ОПИСАНИЕ" tab — takes precedence over tabDescription, which takes
  // precedence over `description`. `body` as string[] renders one paragraph per entry; each
  // paragraph supports **bold** spans. See ProductInfo.tsx.
  materialNote?: string;
  crocodileSpecies?: string; // e.g. "нилски крокодил (Crocodylus niloticus)" — set ONLY once confirmed
  // from that product's own CITES permit. Leave unset otherwise; components must
  // never fall back to a default/assumed species (LeatherDescription renders
  // neutral "крокодилска кожа" wording when this is unset).
  citesPermitNumber?: string; // TODO: fill in from each product's own CITES export/re-export
  // permit once available. Left empty on every product for now — not yet rendered anywhere.
  descriptionImage?: ProductImage; // per-product macro shot for the shared LeatherDescription
  // ("Автентичност и Структура") block — no fallback: when unset, the media column is omitted.
  hideLeatherDescription?: boolean; // skip the shared "Автентичност и Структура" block entirely —
  // for a product whose own descriptionSections already cover CITES/craft/texture in full and
  // would otherwise repeat it right below.
  shortDescription: string;
  specs: ProductSpec[];
  // BG jewellery: the main size in one short line, under the piece's name ("Дължина 16,5–21,5 см, регулируема"). Built from the
  // catalogue's size data (lib/new-collection-products.ts COLLECTION_SIZES, lib/products.ts); unset / "" = no line.
  sizeLine?: string;
  features: string[];
  // "Детайли" rows under the bullets (2026 collection); a row with an empty value is not shown.
  details?: ProductSpec[];
  // A neutral line under "Детайли" ("Доставя се в кутия LORENZO RICCI").
  deliveryNote?: string;
  images: ProductImage[];
  coverImage: ProductImage;
  badge?: string;
  inStock: boolean;
  stock?: number;
  warranty: string;
  commercial_warranty_text?: string; // optional extra commercial-warranty copy per product — unused; the site-wide 5-year commercial guarantee lives in the `warranty` string
  descriptionImages?: ProductImage[];
  descriptionVideo?: string;
  quoteVideo?: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  /** A clutch's free cardholder, chosen for each unit (at most `quantity`, lib/gifts.ts). Display + /api/order only. */
  giftSlugs?: string[];
}

export interface CheckoutData {
  name: string;
  phone: string;
  city: string;
  courier: "econt" | "home";
  officeAddress: string;
  notes?: string;
}

export interface Review {
  id: string;
  productSlug: string;
  author: string;
  rating: number;
  title?: string;
  body?: string;
  imageUrl?: string;
  date: string;
}

export interface SalesNotification {
  city: string;
  product: string;
  minutesAgo: number;
}
