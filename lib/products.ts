import type { Product } from "./types";
import { withOnePlusOnePrice } from "./one-plus-one";
import { NEW_COLLECTION_PRODUCTS } from "./new-collection-products";
import { CARDHOLDER_BOX_PHOTO } from "./velvet-box";
import { CROCODILE_CERTIFICATE_PHOTO } from "./certificate-photo";
import { onShelf } from "./storefront";

// Confirmed crocodile species (per CITES permit) - single source for both the
// specs "Вид" row and the LeatherDescription.tsx CITES bullet everywhere they're
// used below. citesPermitNumber (the per-product permit reference) is still
// pending - see Product.citesPermitNumber in lib/types.ts.
const SIAMESE_CROCODILE = "сиамски крокодил (Crocodylus siamensis)";
const NILE_CROCODILE = "нилски крокодил (Crocodylus niloticus)";

const catalog: Product[] = [
  // NOTE: prices below are the catalog prices. A running 1+1 group with a fixed price (lib/one-plus-one.ts, e.g. the
  // cardholders at €65) replaces price / originalPrice / badge of its products in `products` at the end of this file.
  // ─── WATCHES ────────────────────────────────────────────────────────────────
  // Yachting collection - 3 dial colours of one design, placed first so they lead
  // the homepage watches section (FeaturedWatches renders getWatches() in array
  // order) and the /watches page. The original 3 watches are unchanged, just moved
  // below. Case size is the owner's measurement (2026-09-27); weight is pending (empty,
  // hidden row). Case material and dial construction aren't in `specs` - no confirmed
  // figures were given for those, and this file doesn't invent them.
  {
    id: "yachting-black",
    slug: "yachting-black",
    sku: "LR-YACHT-BLK",
    name: "Yachting Black",
    category: "watches",
    // Owner, 19.12.2026: €74 → €59. The struck price (€140) and the Romanian price (the lei of €74) stay as they were.
    price: 59,
    roPriceEur: 74,
    originalPrice: 140,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Търговска гаранция 5 години",
    shortDescription: "Италиански дизайн. Японска точност.",
    description:
      "Yachting Black е проектиран около изразително, монохромно присъствие, в което черният корпус, циферблат и каучукова каишка създават цялостна, прецизно балансирана визия.",
    tabDescription: [
      "Yachting Black е проектиран около изразително, монохромно присъствие, в което черният корпус, циферблат и каучукова каишка създават цялостна, прецизно балансирана визия.",
      "На циферблата компасната роза и градусовата скала придават характерен nautical акцент, без да нарушават изчистената му композиция. Релефната структура на каучуковата каишка допълва спортния характер на модела и осигурява плътно и комфортно прилягане на китката.",
      "В тъмни условия луминисцентните индекси и стрелки подчертават функционалността на часовника, като запазват ясната му визия и след настъпването на нощта.",
      "Моделът е завършен с гравиран компас YACHTING на задната част на корпуса и се представя в луксозен кожен ролер за часовник.",
    ],
    features: [
      "Лимитирана серия 100 броя — след изчерпване няма да бъде произвеждана отново",
      "Сапфирено кристално стъкло",
      "Високопрецизен японски кварцов механизъм",
      "Каучукова каишка с релефна структура",
      "Светещи индекси и стрелки",
      "Водоустойчивост до 50 метра",
    ],
    specs: [
      { label: "Размери", value: "44 × 53,7 × 12,8 мм" }, // owner, 2026-09-27: width × lug-to-lug × thickness
      { label: "Тегло", value: "" }, // empty → row hidden until the owner gives the weight
      { label: "Стъкло", value: "Сапфирено кристално стъкло" },
      { label: "Механизъм", value: "Японски кварцов механизъм" },
      { label: "Каишка", value: "Каучук с релефна структура" },
      { label: "Водоустойчивост", value: "5 ATM / 50 м" },
    ],
    coverImage: {
      src: `/Products/watches/Yachting Black/yachting-black-hronograf-preden-izgled-v2.webp`,
      alt: "Lorenzo Ricci Yachting Black луксозен часовник - компасен циферблат, сапфирено стъкло",
    },
    images: [
      { src: `/Products/watches/Yachting Black/yachting-black-hronograf-preden-izgled-v2.webp`, alt: "Lorenzo Ricci Yachting Black - преден изглед, компасна роза и градусова скала" },
      { src: `/Products/watches/Yachting Black/yachting-black-lume-noshten-rejim-v2.webp`,        alt: "Lorenzo Ricci Yachting Black нощен режим - светещи индекси и стрелки" },
      { src: `/Products/watches/Yachting Black/yachting-black-nova.webp`,                         alt: "Lorenzo Ricci Yachting Black на китката - лайфстайл изглед, лимитирана серия" },
      { src: `/Products/watches/Yachting Black/yachting-black-nova-2.webp`,                         alt: "Lorenzo Ricci Yachting Black - страничен изглед, лимитирана серия" },
      { src: `/Products/watches/Yachting Black/yachting-black-zadna-strana-v2.webp`,              alt: "Lorenzo Ricci Yachting Black - задна страна на корпуса, гравиран компас YACHTING" },
      { src: `/Products/watches/Yachting Black/yachting-black-kutiya-otvorena.webp`,           alt: "Lorenzo Ricci Yachting Black в луксозна кутия за пътуване" },
      { src: `/Products/watches/Yachting Black/yachting-black-kutiya-otvorena-detail.webp`,    alt: "Lorenzo Ricci Yachting Black - луксозна кутия за пътуване, друг ъгъл" },
    ],
  },
  {
    id: "yachting-blue",
    slug: "yachting-blue",
    sku: "LR-YACHT-BLU",
    name: "Yachting Blue",
    category: "watches",
    // Owner, 19.12.2026: €74 → €59. The struck price (€140) and the Romanian price (the lei of €74) stay as they were.
    price: 59,
    roPriceEur: 74,
    originalPrice: 140,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Търговска гаранция 5 години",
    shortDescription: "Италиански дизайн. Японска точност.",
    description:
      "Дълбокият син циферблат придава на часовника характерна визуална дълбочина, подчертана от контраста с черния корпус и синята каучукова каишка. Релефната ѝ структура следва линията на китката и съчетава спортно излъчване с прецизно завършен дизайн.",
    tabDescription: [
      "Дълбокият син циферблат придава на часовника характерна визуална дълбочина, подчертана от контраста с черния корпус и синята каучукова каишка. Релефната ѝ структура следва линията на китката и съчетава спортно излъчване с прецизно завършен дизайн.",
      "В тъмни условия индексите и стрелките се отличават с ясно изразена луминисценция, която запазва четливостта на циферблата без да нарушава неговата изчистена композиция.",
      "Часовникът е представен в луксозен кожен ролер за часовник, създаден за съхранение и пренасяне с необходимото внимание към всеки детайл.",
    ],
    features: [
      "Лимитирана серия 100 броя — след изчерпване няма да бъде произвеждана отново",
      "Сапфирено кристално стъкло",
      "Високопрецизен японски кварцов механизъм",
      "Каучукова каишка с релефна структура",
      "Светещи индекси и стрелки",
      "Водоустойчивост до 50 метра",
    ],
    specs: [
      { label: "Размери", value: "44 × 53,7 × 12,8 мм" }, // owner, 2026-09-27: width × lug-to-lug × thickness
      { label: "Тегло", value: "" }, // empty → row hidden until the owner gives the weight
      { label: "Стъкло", value: "Сапфирено кристално стъкло" },
      { label: "Механизъм", value: "Японски кварцов механизъм" },
      { label: "Каишка", value: "Каучук с релефна структура" },
      { label: "Водоустойчивост", value: "5 ATM / 50 м" },
    ],
    coverImage: {
      src: `/Products/watches/Yachting Blue/yachting-blue-hronograf-preden-izgled-v2.webp`,
      alt: "Lorenzo Ricci Yachting Blue луксозен часовник - синьо, компасен циферблат, сапфирено стъкло",
    },
    images: [
      { src: `/Products/watches/Yachting Blue/yachting-blue-hronograf-preden-izgled-v2.webp`, alt: "Lorenzo Ricci Yachting Blue - преден изглед, компасна роза и градусова скала" },
      { src: `/Products/watches/Yachting Blue/yachting-blue-lume-noshten-rejim-v3.webp`,       alt: "Lorenzo Ricci Yachting Blue нощен режим - светещи индекси и стрелки" },
      { src: `/Products/watches/Yachting Blue/yachting-blue-nova.webp`,                        alt: "Lorenzo Ricci Yachting Blue на китката - лайфстайл изглед, лимитирана серия" },
      { src: `/Products/watches/Yachting Blue/yachting-blue-nova-2.webp`,                        alt: "Lorenzo Ricci Yachting Blue - страничен изглед, лимитирана серия" },
            { src: `/Products/watches/Yachting Blue/yachting-blue-zadna-strana-v2.webp`,             alt: "Lorenzo Ricci Yachting Blue - задна страна на корпуса, гравиран компас YACHTING" },
      { src: `/Products/watches/Yachting Blue/yachting-blue-kutiya-otvorena.webp`,          alt: "Lorenzo Ricci Yachting Blue в луксозен кожен ролер за часовник" },
      { src: `/Products/watches/Yachting Blue/yachting-blue-kaishka-kopchalka.webp`,        alt: "Lorenzo Ricci Yachting Blue - закопчалка, детайл на каучуковата каишка" },
    ],
  },
  {
    id: "yachting-white",
    slug: "yachting-white",
    sku: "LR-YACHT-WHT",
    name: "Yachting White",
    category: "watches",
    // Owner, 19.12.2026: €74 → €59. The struck price (€140) and the Romanian price (the lei of €74) stay as they were.
    price: 59,
    roPriceEur: 74,
    originalPrice: 140,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Търговска гаранция 5 години",
    shortDescription: "Италиански дизайн. Японска точност.",
    description:
      "Yachting White интерпретира морската естетика в по-светла и графична композиция, изградена около чисто бяло покритие с контрастен черен акцент по каишката.",
    tabDescription: [
      "Yachting White интерпретира морската естетика в по-светла и графична композиция, изградена около чисто бяло покритие с контрастен черен акцент по каишката.",
      "Компасната роза и градусовата скала оформят характерния облик на циферблата, а релефната каучукова каишка следва линията на китката с меко и плътно прилягане. Контрастът между бялото и черното придава на модела ясно изразено присъствие, без излишна визуална тежест.",
      "Луминисцентните индекси и стрелки осигуряват отчетливост при слаба осветеност, като допълват функционалния характер на часовника.",
      "На гърба на корпуса е поставен гравиран компас YACHTING, а часовникът се предлага в луксозен кожен ролер за часовник.",
    ],
    features: [
      "Лимитирана серия 100 броя — след изчерпване няма да бъде произвеждана отново",
      "Сапфирено кристално стъкло",
      "Високопрецизен японски кварцов механизъм",
      "Каучукова каишка с релефна структура",
      "Светещи индекси и стрелки",
      "Водоустойчивост до 50 метра",
    ],
    specs: [
      { label: "Размери", value: "44 × 53,7 × 12,8 мм" }, // owner, 2026-09-27: width × lug-to-lug × thickness
      { label: "Тегло", value: "" }, // empty → row hidden until the owner gives the weight
      { label: "Стъкло", value: "Сапфирено кристално стъкло" },
      { label: "Механизъм", value: "Японски кварцов механизъм" },
      { label: "Каишка", value: "Каучук с релефна структура" },
      { label: "Водоустойчивост", value: "5 ATM / 50 м" },
    ],
    coverImage: {
      src: `/Products/watches/Yachting White/yachting-white-hronograf-preden-izgled-v2.webp`,
      alt: "Lorenzo Ricci Yachting White луксозен часовник - бял корпус, компасен циферблат, сапфирено стъкло",
    },
    images: [
      { src: `/Products/watches/Yachting White/yachting-white-hronograf-preden-izgled-v2.webp`, alt: "Lorenzo Ricci Yachting White - преден изглед, компасна роза и градусова скала" },
{ src: `/Products/watches/Yachting White/yachting-white-lume-noshten-rejim-v3.webp`,       alt: "Lorenzo Ricci Yachting White нощен режим - светещи индекси и стрелки" },
      { src: `/Products/watches/Yachting White/yachting-white-nova-wrist.webp`,                    alt: "Lorenzo Ricci Yachting White на китката - лайфстайл изглед, лимитирана серия" },
      { src: `/Products/watches/Yachting White/yachting-white-nova.webp`,                         alt: "Lorenzo Ricci Yachting White - страничен изглед, лимитирана серия" },
            { src: `/Products/watches/Yachting White/yachting-white-zadna-strana-v2.webp`,             alt: "Lorenzo Ricci Yachting White - задна страна на корпуса, гравиран компас YACHTING" },
      { src: `/Products/watches/Yachting White/yachting-white-kutiya-otvorena.webp`,          alt: "Lorenzo Ricci Yachting White в луксозна кутия за пътуване" },
      { src: `/Products/watches/Yachting White/yachting-white-kaishka-kopchalka.webp`,        alt: "Lorenzo Ricci Yachting White - закопчалка, детайл на каучуковата каишка" },
    ],
  },
  {
    id: "chrono-black",
    slug: "chrono-black",
    sku: "LR-CHRONO-BLK",
    name: "Chrono Black",
    category: "watches",
    // 14.11.2026 (owner): sold out, back to the plain €279 - no sale, no struck price, no sale badge.
    price: 279,
    currency: "€",
    inStock: true,
    warranty: "Търговска гаранция 5 години",
    shortDescription: "Италиански дизайн. Японска точност.",
    description:
      "Chrono Black въплъщава мощта на нощта в изчистен хронограф. Корпусът от премиум неръждаема стомана 316L, частично скелетизираният многослоен циферблат и сапфиреното кристално стъкло създават часовник, който изразява характер без усилие. Хипоалергенната силиконова каишка осигурява комфорт при продължително носене.",
    tabDescription: [
      "Черно на черно: корпус, циферблат и каишка в един тон. Стоманата 316L устоява на удари и корозия, сапфиреното стъкло на драскотини, а силиконовата каишка остава удобна с часове.",
      "Стои еднакво добре под риза и с тениска, а 5 ATM водоустойчивост поемат дъжд и плуване по повърхността. Пристига в луксозна кутия, с 5 години търговска гаранция.",
    ],
    features: [
      "Край на серията — последни налични бройки",
      "Сапфирен кристал - изключителна яснота и защита от надраскване",
      "Японски кварцов механизъм - прецизен и надежден",
      "Водоустойчивост 5 ATM / 50 м",
      "316L неръждаема стомана - хипоалергенна, нержавяваща",
      "Хронограф с многофункционален циферблат",
      "Хипоалергенна дишаща силиконова каишка",
    ],
    specs: [
      { label: "Корпус", value: "Премиум неръждаема стомана 316L" },
      { label: "Размери", value: "43 мм × 50 мм × 16 мм" },
      { label: "Стъкло", value: "Сапфирен кристал" },
      { label: "Механизъм", value: "Японски кварцов хронограф" },
      { label: "Циферблат", value: "Частично скелетизиран, многослоен" },
      { label: "Каишка", value: "Хипоалергенен силикон" },
      { label: "Водоустойчивост", value: "5 ATM / 50 м" },
    ],
    coverImage: {
      src: `/Products/watches/Chrono Black/chrono-black-hronograf-preden-izgled.webp`,
      alt: "Lorenzo Ricci Chrono Black луксозен хронограф - преден изглед, 316L стомана сапфирен кристал",
    },
    images: [
      { src: `/Products/watches/Chrono Black/chrono-black-hronograf-preden-izgled.webp`,  alt: "Lorenzo Ricci Chrono Black хронограф - преден изглед, японски кварцов механизъм" },
      { src: `/Products/watches/Chrono Black/chrono-black-lume-noshten-rejim.webp`,        alt: "Lorenzo Ricci Chrono Black нощен режим - светещи маркери lume, циферблат детайл" },
      { src: `/Products/watches/Chrono Black/chrono-black-lifestyle.webp`,                 alt: "Lorenzo Ricci Chrono Black - лайфстайл снимка, луксозен мъжки часовник" },
      { src: `/Products/watches/Chrono Black/chrono-black-zadna-strana.webp`,              alt: "Lorenzo Ricci Chrono Black - задна страна на корпуса 316L неръждаема стомана" },
      { src: `/Products/watches/Chrono Black/chrono-black-stranicen-izgled.webp`,          alt: "Lorenzo Ricci Chrono Black - страничен изглед, водоустойчивост 5 ATM" },
      { src: `/Products/watches/Chrono Black/chrono-black-kutiya-otvorena.webp`,           alt: "Lorenzo Ricci Chrono Black в луксозна кутия - подаръчна опаковка отворена" },
      { src: `/Products/watches/Chrono Black/chrono-black-kutiya-zatvorena.webp`,          alt: "Lorenzo Ricci Chrono Black затворена подаръчна кутия" },
      { src: `/Products/watches/Chrono Black/chrono-black-skeletiziran-tsiferbat.webp`,    alt: "Lorenzo Ricci Chrono Black - детайл на хронографа, скелетизиран циферблат" },
    ],
    descriptionImages: [
      { src: `/Products/watches/Chrono Black/description/chrono-black-editorial.webp`, alt: "Lorenzo Ricci Chrono Black - лайфстайл editorial, луксозен хронограф" },
      { src: `/Products/watches/Chrono Black/chrono-black-lifestyle.webp`,             alt: "Lorenzo Ricci Chrono Black - lifestyle снимка на китката" },
    ],
    quoteVideo: "/chrono-black-quote.mp4",
  },
  {
    id: "golden-eclipse",
    slug: "golden-eclipse",
    sku: "LR-MIDNIGHT-ECL",
    name: "Golden Eclipse",
    category: "watches",
    // 07.12.2026 (owner): €119, struck €279 shown.
    price: 119,
    originalPrice: 279,
    currency: "€",
    inStock: true,
    warranty: "Търговска гаранция 5 години",
    shortDescription: "Италиански дизайн. Японска точност.",
    description:
      "Golden Eclipse е ода към слънцето - великолепен хронограф, създаден за тези, които носят успеха си на китката. Позлатеният корпус от стомана 316L, скелетизираният циферблат и сапфиреното стъкло съставят силует с незаменимо присъствие. Изтънчен италиански дизайн и майсторска изработка, в която всеки детайл има значение.",
    tabDescription: [
      "Позлатата хваща светлината и я връща, часовник, който се забелязва пръв. Основата е стомана 316L в топъл златист тон, а скелетизираният циферблат под сапфирено стъкло отваря поглед към механиката.",
      "Осезаема тежест на китката, силиконова каишка за комфорт, 5 ATM водоустойчивост. За вечерята, снимката, срещата. Пристига в луксозна кутия, с 5 години търговска гаранция.",
    ],
    features: [
      "Край на серията — последни налични бройки",
      "Сапфирен кристал - изключителна яснота и защита от надраскване",
      "Японски кварцов механизъм - прецизен и надежден",
      "Водоустойчивост 5 ATM / 50 м",
      "316L неръждаема стомана - хипоалергенна, нержавяваща",
      "Хронограф с многофункционален циферблат",
      "Хипоалергенна дишаща силиконова каишка",
    ],
    specs: [
      { label: "Корпус", value: "Премиум неръждаема стомана 316L" },
      { label: "Размери", value: "43 мм × 50 мм × 16 мм" },
      { label: "Стъкло", value: "Сапфирен кристал" },
      { label: "Механизъм", value: "Японски кварцов хронограф" },
      { label: "Циферблат", value: "Частично скелетизиран, многослоен" },
      { label: "Каишка", value: "Хипоалергенен силикон" },
      { label: "Водоустойчивост", value: "5 ATM / 50 м" },
    ],
    coverImage: {
      src: `/Products/watches/Golden Eclipse/golden-eclipse-hronograf-preden-izgled.webp`,
      alt: "Lorenzo Ricci Golden Eclipse луксозен хронограф - позлатен корпус 316L стомана сапфирен кристал",
    },
    images: [
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-hronograf-preden-izgled.webp`, alt: "Lorenzo Ricci Golden Eclipse хронограф - преден изглед, позлатен корпус 18K PVD" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-lume-noshten-rejim.webp`,      alt: "Lorenzo Ricci Golden Eclipse нощен режим - светещи маркери lume, скелетизиран циферблат" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-na-ruka.webp`,                 alt: "Lorenzo Ricci Golden Eclipse на ръка - позлатен хронограф, лайфстайл изглед" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-lifestyle-2.webp`,             alt: "Lorenzo Ricci Golden Eclipse - лайфстайл снимка, италиански дизайн" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-pozlaten-tsiferbat.webp`,      alt: "Lorenzo Ricci Golden Eclipse - детайл на позлатения циферблат 18K PVD" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-zadna-strana.webp`,            alt: "Lorenzo Ricci Golden Eclipse - задна страна на корпуса, 316L неръждаема стомана" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-stranicen-izgled.webp`,        alt: "Lorenzo Ricci Golden Eclipse - страничен изглед, водоустойчивост 5 ATM" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-kaishka-kopchalka.webp`,       alt: "Lorenzo Ricci Golden Eclipse - закопчалка, хипоалергенна силиконова каишка" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-kutiya-otvorena.webp`,         alt: "Lorenzo Ricci Golden Eclipse в луксозна кутия - подаръчна опаковка отворена" },
      { src: `/Products/watches/Golden Eclipse/golden-eclipse-kutiya-zatvorena.webp`,        alt: "Lorenzo Ricci Golden Eclipse затворена подаръчна кутия" },
    ],
    descriptionImages: [
      { src: `/Products/watches/Golden Eclipse/description/golden-eclipse-editorial-1.webp`, alt: "Lorenzo Ricci Golden Eclipse - editorial лайфстайл, позлатен хронограф" },
      { src: `/Products/watches/Golden Eclipse/description/golden-eclipse-editorial-2.webp`, alt: "Lorenzo Ricci Golden Eclipse - луксозен детайл на позлатения циферблат" },
    ],
    quoteVideo: "/golden-eclipse-quote.mp4",
  },
  {
    id: "polar-frost",
    slug: "polar-frost",
    sku: "LR-POLAR-FROST",
    name: "Polar Frost",
    category: "watches",
    // 01.12.2026 (owner): back to the plain €279 - no struck price, no sale badge (sold out).
    price: 279,
    currency: "€",
    inStock: true,
    warranty: "Търговска гаранция 5 години",
    shortDescription: "Италиански дизайн. Японска точност.",
    description:
      "Polar Frost носи хладната увереност на арктическата синева. Прецизно изработеният корпус от стомана 316L, сапфиреното кристално стъкло и хронографът с многослоен циферблат правят от Polar Frost часовник за хора с ясен вкус. Водоустойчивост 5 ATM - спокойствие за всяко приключение.",
    tabDescription: [
      "Арктическо синьо, което се мени със светлината: ярко на слънце, дълбоко на закрито. Многослоен, частично скелетизиран циферблат под драскоустойчиво сапфирено стъкло, в корпус от стомана 316L с присъствие.",
      "Силиконовата каишка ляга удобно, а 5 ATM поемат дъжд, пот и плуване по повърхността. Синьото се съчетава лесно: с деним денем, с тъмно сако вечер. Пристига в луксозна кутия, с 5 години търговска гаранция.",
    ],
    features: [
      "Край на серията — последни налични бройки",
      "Сапфирен кристал - изключителна яснота и защита от надраскване",
      "Японски кварцов механизъм - прецизен и надежден",
      "Водоустойчивост 5 ATM / 50 м",
      "316L неръждаема стомана - хипоалергенна, нержавяваща",
      "Хронограф с многофункционален циферблат",
      "Хипоалергенна дишаща силиконова каишка",
    ],
    specs: [
      { label: "Корпус", value: "Премиум неръждаема стомана 316L" },
      { label: "Размери", value: "43 мм × 50 мм × 16 мм" },
      { label: "Стъкло", value: "Сапфирен кристал" },
      { label: "Механизъм", value: "Японски кварцов хронограф" },
      { label: "Циферблат", value: "Частично скелетизиран, многослоен" },
      { label: "Каишка", value: "Хипоалергенен силикон" },
      { label: "Водоустойчивост", value: "5 ATM / 50 м" },
    ],
    coverImage: {
      src: `/Products/watches/Polar Frost/polar-frost-hronograf-preden-izgled.webp`,
      alt: "Lorenzo Ricci Polar Frost луксозен хронограф - синя арктическа версия, сапфирен кристал",
    },
    images: [
      { src: `/Products/watches/Polar Frost/polar-frost-hronograf-preden-izgled.webp`, alt: "Lorenzo Ricci Polar Frost хронограф - преден изглед, арктическо синьо" },
      { src: `/Products/watches/Polar Frost/polar-frost-lume-noshten-rejim.webp`,      alt: "Lorenzo Ricci Polar Frost нощен режим lume - светещи маркери, арктически дизайн" },
      { src: `/Products/watches/Polar Frost/polar-frost-lifestyle-1.webp`,             alt: "Lorenzo Ricci Polar Frost - лайфстайл снимка, луксозен мъжки часовник" },
      { src: `/Products/watches/Polar Frost/polar-frost-lifestyle-2.webp`,             alt: "Lorenzo Ricci Polar Frost - лайфстайл снимка, италиански дизайн" },
      { src: `/Products/watches/Polar Frost/polar-frost-zadna-strana.webp`,            alt: "Lorenzo Ricci Polar Frost - задна страна на корпуса, 316L неръждаема стомана" },
      { src: `/Products/watches/Polar Frost/polar-frost-stranicen-izgled.webp`,        alt: "Lorenzo Ricci Polar Frost - страничен изглед, водоустойчивост 5 ATM" },
      { src: `/Products/watches/Polar Frost/polar-frost-kaishka-kopchalka.webp`,       alt: "Lorenzo Ricci Polar Frost - закопчалка, хипоалергенна силиконова каишка" },
      { src: `/Products/watches/Polar Frost/polar-frost-kutiya-otvorena.webp`,         alt: "Lorenzo Ricci Polar Frost в луксозна кутия - подаръчна опаковка отворена" },
      { src: `/Products/watches/Polar Frost/polar-frost-kutiya-zatvorena.webp`,        alt: "Lorenzo Ricci Polar Frost затворена подаръчна кутия" },
    ],
    descriptionImages: [
      { src: `/Products/watches/Polar Frost/description/polar-frost-editorial-1.webp`, alt: "Lorenzo Ricci Polar Frost - editorial лайфстайл, арктически хронограф" },
      { src: `/Products/watches/Polar Frost/description/polar-frost-editorial-2.webp`, alt: "Lorenzo Ricci Polar Frost - детайл на синия циферблат, арктическа колекция" },
    ],
    descriptionVideo: "/polar-frost-description.mp4",
  },

  // ─── JEWELLERY ───────────────────────────────────────────────────────────────
  {
    id: "bracelet-diamante-cross",
    slug: "bracelet-diamante-cross",
    sku: "GR-DIAMANTE-CROSS",
    name: "Гривна Diamante Cross",
    category: "jewellery",
    subcategory: "bracelet",
    // Early sale 2026-10-31: €39 → €29. originalPrice = €39 (regular price, pre-autumn-sale; EU Omnibus note: was at €32 in the 30 days prior).
    price: 29,
    originalPrice: 39,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Блясък, който не натежава",
    description:
      "Циркониевият кръст лови светлината при всяко движение. Фин детайл, който грее, без да натежава на ръката. Тънка и лека, ляга еднакво добре на дамска и на мъжка китка. Носи я сама или до часовника. Блясък, не обем.",
    features: [
      "Кристален кръст в центъра",
      "Изящна тенис верига",
      "Регулируема 18-22 см",
      "Унисекс дизайн",
    ],
    sizeLine: "Дължина 18–22 см, регулируема", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Дължина", value: "18 + 4 см (регулируема)" },
      { label: "Печат", value: "750 IT" },
      { label: "Пол", value: "Унисекс" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/bracelet Diamante Cross/grivna-diamante-cross-18k-pvd-preden-izgled.webp`,
      alt: "Гривна Diamante Cross Lorenzo Ricci - 18K PVD позлата, циркониев кръст, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/bracelet Diamante Cross/grivna-diamante-cross-18k-pvd-preden-izgled.webp`, alt: "Гривна Diamante Cross Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/bracelet Diamante Cross/grivna-diamante-cross-detal-tsirkoniev-krast.webp`, alt: "Гривна Diamante Cross - детайл на циркониевия кръст, луксозна гривна" },
      { src: `/Products/jewellery/bracelet Diamante Cross/grivna-diamante-cross-lifestyle.webp`,               alt: "Гривна Diamante Cross - лайфстайл снимка, носена на китката" },
      { src: `/Products/jewellery/bracelet Diamante Cross/grivna-diamante-cross-stranicen-izgled.webp`,        alt: "Гривна Diamante Cross - страничен изглед, дебелина и детайл на закопчалката" },
      { src: `/Products/jewellery/bracelet Diamante Cross/grivna-diamante-cross-kutiya.webp`,                  alt: "Гривна Diamante Cross в подаръчна кутия Lorenzo Ricci" },
    ],
  },
  {
    id: "bracelet-milano-forte",
    slug: "bracelet-milano-forte",
    sku: "GR-FORTE",
    name: "Гривна Milano Forte",
    category: "jewellery",
    subcategory: "bracelet",
    // Early sale 2026-10-31 (Havana restock): €49 → €29. stock=4 set in wallet_inventory.
    price: 29,
    originalPrice: 49,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Осем милиметра присъствие",
    description:
      "Тежи осезаемо на китката, щом щракне закопчалката. Осем милиметра плетка, която присъства, без да се натрапва. До часовника печели контекст, самостоятелно държи вниманието. Плътно PVD покритие с 18K позлата, без компромиси.",
    features: [
      "Масивна плетка 8 мм",
      "Изразителна тежест",
      "Дължина 20 см",
      "Миланска изработка",
    ],
    sizeLine: "Дължина 20 см · ширина 8 мм", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Ширина", value: "8 мм" },
      { label: "Дължина", value: "20 см" },
      { label: "Печат", value: "750 IT" },
      { label: "Пол", value: "Унисекс" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/Bracelet Milano Forte/grivna-milano-forte-18k-pvd-preden-izgled.webp`,
      alt: "Гривна Milano Forte Lorenzo Ricci - масивна 8мм 18K PVD позлата, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/Bracelet Milano Forte/grivna-milano-forte-18k-pvd-preden-izgled.webp`, alt: "Гривна Milano Forte Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/Bracelet Milano Forte/grivna-milano-forte-lifestyle.webp`,              alt: "Гривна Milano Forte - лайфстайл снимка, носена на китката" },
      { src: `/Products/jewellery/Bracelet Milano Forte/grivna-milano-forte-detal-pletka-8mm.webp`,       alt: "Гривна Milano Forte - детайл на плетката, ширина 8мм" },
      { src: `/Products/jewellery/Bracelet Milano Forte/grivna-milano-forte-kopchalka.webp`,              alt: "Гривна Milano Forte - детайл на закопчалката, 750 IT печат" },
      { src: `/Products/jewellery/Bracelet Milano Forte/grivna-milano-forte-kutiya.webp`,                 alt: "Гривна Milano Forte в подаръчна кутия Lorenzo Ricci" },
    ],
  },
  {
    id: "bracelet-milano-twist",
    slug: "bracelet-milano-twist",
    sku: "GR-MILANO-TWIST",
    name: "Гривна Milano Twist",
    category: "jewellery",
    subcategory: "bracelet",
    // Early sale 2026-10-31: €44 → €29.
    price: 24, // 22.11.2026 (owner): €29 → €24, struck price unchanged.
    originalPrice: 44,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Спирала от светлина",
    description:
      "Усуканата плетка пречупва светлината в спирала при всяко движение. По-фина от масивните модели, но със същия златен характер. Носи се самостоятелно или в комбинация с още. Шест милиметра сдържан блясък.",
    features: [
      "Усукана плетка 6 мм",
      "Плавна игра на светлината",
      "Дължина 22 см",
      "Ежедневна елегантност",
    ],
    sizeLine: "Дължина 22 см · дебелина 6 мм", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Дебелина", value: "6 мм" },
      { label: "Дължина", value: "22 см" },
      { label: "Печат", value: "750 IT" },
      { label: "Пол", value: "Унисекс" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/Bracelet Milano Twist/grivna-milano-twist-18k-pvd-preden-izgled.webp`,
      alt: "Гривна Milano Twist Lorenzo Ricci - усукана плетка 18K PVD позлата, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/Bracelet Milano Twist/grivna-milano-twist-18k-pvd-preden-izgled.webp`, alt: "Гривна Milano Twist Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/Bracelet Milano Twist/grivna-milano-twist-lifestyle.webp`,               alt: "Гривна Milano Twist - лайфстайл снимка, носена на китката" },
      { src: `/Products/jewellery/Bracelet Milano Twist/grivna-milano-twist-detal-usukana-pletka.webp`,    alt: "Гривна Milano Twist - детайл на усуканата плетка, италиански дизайн" },
      { src: `/Products/jewellery/Bracelet Milano Twist/grivna-milano-twist-kopchalka.webp`,               alt: "Гривна Milano Twist - детайл на закопчалката, 750 IT печат" },
      { src: `/Products/jewellery/Bracelet Milano Twist/grivna-milano-twist-kutiya.webp`,                  alt: "Гривна Milano Twist в подаръчна кутия Lorenzo Ricci" },
    ],
  },
  {
    id: "bracelet-signature",
    slug: "bracelet-signature",
    sku: "GR-SIGNATURE",
    name: "Гривна Signature",
    category: "jewellery",
    subcategory: "bracelet",
    // Early sale 2026-10-31: €55 → €35.
    price: 24, // 22.11.2026 (owner): €35 → €24, struck price unchanged.
    originalPrice: 55,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Твоят подпис на китката",
    description:
      "Гривната, която остава на китката. Т-закопчалката щраква сигурно, шестте милиметра лягат изчистено под ръкава и стоят еднакво уверено с риза и с тениска. Ежедневен спътник, който не се сваля.",
    features: [
      "Curb плетка 6 мм",
      "Кръст-висулка като акцент",
      "Т-закопчалка",
      "Дължина 22 см",
    ],
    sizeLine: "Дължина 22 см · ширина 6 мм", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Ширина", value: "6 мм" },
      { label: "Дължина", value: "22 см" },
      { label: "Печат", value: "750 IT" },
      { label: "Пол", value: "Унисекс" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/Bracelet Signature/grivna-signature-18k-pvd-preden-izgled.webp`,
      alt: "Гривна Signature Lorenzo Ricci - класическа 6мм 18K PVD позлата, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/Bracelet Signature/grivna-signature-18k-pvd-preden-izgled.webp`, alt: "Гривна Signature Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/Bracelet Signature/grivna-signature-lifestyle.webp`,              alt: "Гривна Signature - лайфстайл снимка, носена на китката" },
      { src: `/Products/jewellery/Bracelet Signature/grivna-signature-detal-pletka-6mm.webp`,       alt: "Гривна Signature - детайл на плетката, ширина 6мм" },
      { src: `/Products/jewellery/Bracelet Signature/grivna-signature-kopchalka.webp`,              alt: "Гривна Signature - детайл на закопчалката, 750 IT печат" },
      { src: `/Products/jewellery/Bracelet Signature/grivna-signature-kutiya.webp`,                 alt: "Гривна Signature в подаръчна кутия Lorenzo Ricci" },
    ],
  },
  {
    id: "necklace-aurelius",
    slug: "necklace-aurelius",
    sku: "KO-AURELIUS-CROSS",
    name: "Колие Aurelius Cross",
    category: "jewellery",
    subcategory: "necklace",
    // 08.11.2026 (owner, explicit decision after being told of the EU Omnibus 30-day rule): back to €33.60 with €42 struck,
    // like the other discounted jewellery (sale badge, "Спестявате", cart, cross-sell).
    price: 29, // 22.11.2026 (owner): €33.6 → €29, struck price unchanged.
    originalPrice: 42,
    badge: "Последни бройки",
    currency: "€",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Дух на вечния Рим",
    description:
      "Кръст с премерени пропорции и спокойна геометрия, вдъхновен от античната традиция. Три милиметра верига носи тежестта с лекота и остава дискретна под яката. Символ, който говори тихо, но с ясна убеденост.",
    features: [
      "Кръст 3.7 см с чисти пропорции",
      "Верижка 3 мм",
      "Дължина 60 см",
      "Унисекс силует",
    ],
    sizeLine: "Верижка 60 см · кръст 3,7 × 2 см", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Размер на кръста", value: "3.7 × 2 см" },
      { label: "Дебелина", value: "3 мм" },
      { label: "Дължина на верижката", value: "60 см" },
      { label: "Печат", value: "750 IT" },
      { label: "Пол", value: "Унисекс" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/Necklace Aurelius Cross/kolie-aurelius-cross-18k-pvd-preden-izgled.webp`,
      alt: "Колие Aurelius Cross Lorenzo Ricci - 18K PVD позлата, кръст 3.7×2см, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/Necklace Aurelius Cross/kolie-aurelius-cross-18k-pvd-preden-izgled.webp`, alt: "Колие Aurelius Cross Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/Necklace Aurelius Cross/kolie-aurelius-cross-detal-krast.webp`,            alt: "Колие Aurelius Cross - детайл на кръста, размери 3.7×2см, дебелина 3мм" },
      { src: `/Products/jewellery/Necklace Aurelius Cross/kolie-aurelius-cross-lifestyle.webp`,               alt: "Колие Aurelius Cross - лайфстайл снимка, носено на шия" },
      { src: `/Products/jewellery/Necklace Aurelius Cross/kolie-aurelius-cross-verizka-60cm.webp`,            alt: "Колие Aurelius Cross - детайл на верижката, дължина 60см" },
      { src: `/Products/jewellery/Necklace Aurelius Cross/kolie-aurelius-cross-karabiner.webp`,               alt: "Колие Aurelius Cross - детайл на карабинера, 750 IT печат" },
      { src: `/Products/jewellery/Necklace Aurelius Cross/kolie-aurelius-cross-kutiya.webp`,                  alt: "Колие Aurelius Cross в подаръчна кутия Lorenzo Ricci" },
    ],
  },
  {
    id: "necklace-grande-imperiale",
    slug: "necklace-grande-imperiale",
    sku: "KO-GRANDE-IMPERIALE",
    name: "Колие Grande Imperiale",
    category: "jewellery",
    subcategory: "necklace",
    // Early sale 2026-10-31: €62 → €32 (was €37 autumn sale). originalPrice = €62 (regular price; EU Omnibus note: was at €37 in the 30 days prior).
    price: 24, // 22.11.2026 (owner): €32 → €24, struck price unchanged.
    originalPrice: 62,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Влиза преди теб",
    description:
      "Осем и половина сантиметра кръст с внушителна, но овладяна форма. Grande Imperiale носи размах без показност, а чистите линии превръщат обема в достойнство. За онзи, който предпочита да остави присъствието да говори вместо него.",
    features: [
      "Внушителен кръст 8.5 см",
      "Верига 3 мм",
      "Дължина 60 см",
      "Изразителен акцент",
    ],
    sizeLine: "Верижка 60 см · кръст 8,5 × 5 см", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Размер на кръста", value: "8.5 × 5 см" },
      { label: "Ширина на верижката", value: "3 мм" },
      { label: "Дължина на верижката", value: "60 см" },
      { label: "Печат", value: "750 IT" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/Necklace Grande Imperiale /kolie-grande-imperiale-18k-pvd-preden-izgled.webp`,
      alt: "Колие Grande Imperiale Lorenzo Ricci - масивен кръст 8.5×5см, 18K PVD позлата, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/Necklace Grande Imperiale /kolie-grande-imperiale-18k-pvd-preden-izgled.webp`, alt: "Колие Grande Imperiale Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/Necklace Grande Imperiale /kolie-grande-imperiale-detal-masiven-krast.webp`,    alt: "Колие Grande Imperiale - детайл на масивния кръст, размери 8.5×5см" },
      { src: `/Products/jewellery/Necklace Grande Imperiale /kolie-grande-imperiale-lifestyle.webp`,               alt: "Колие Grande Imperiale - лайфстайл снимка, носено на шия" },
      { src: `/Products/jewellery/Necklace Grande Imperiale /kolie-grande-imperiale-verizka-60cm.webp`,            alt: "Колие Grande Imperiale - детайл на верижката 3мм, дължина 60см" },
      { src: `/Products/jewellery/Necklace Grande Imperiale /kolie-grande-imperiale-kutiya.webp`,                  alt: "Колие Grande Imperiale в подаръчна кутия Lorenzo Ricci" },
    ],
  },
  {
    id: "necklace-milano-forte",
    slug: "necklace-milano-forte",
    sku: "LA-MILANO-FORTE",
    name: "Колие Milano Forte",
    category: "jewellery",
    subcategory: "necklace",
    // Early sale 2026-10-31 (Havana restock): €55 → €29. stock=3 set in wallet_inventory.
    price: 29,
    originalPrice: 55,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Тежестта на Милано",
    description:
      "Плътна миланска плетка с осем милиметра ширина и осезаема тежест, която се усеща при всяко движение. Веригата държи формата и характера си без компромис. Уверено присъствие, което не се нуждае от обяснение.",
    features: [
      "Плътна верига 8 мм",
      "Изразителна тежест",
      "Дължина 55 см",
      "Миланска плетка",
    ],
    sizeLine: "Дължина 55 см · ширина 8 мм", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Ширина", value: "8 мм" },
      { label: "Дължина на верижката", value: "55 см" },
      { label: "Печат", value: "750 IT" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/Necklace Milano Forte/kolie-milano-forte-18k-pvd-preden-izgled.webp`,
      alt: "Колие Milano Forte Lorenzo Ricci - масивна плетена верижка, 18K PVD позлата, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/Necklace Milano Forte/kolie-milano-forte-18k-pvd-preden-izgled.webp`, alt: "Колие Milano Forte Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/Necklace Milano Forte/kolie-milano-forte-lifestyle.webp`,              alt: "Колие Milano Forte - лайфстайл снимка, носено на шия" },
      { src: `/Products/jewellery/Necklace Milano Forte/kolie-milano-forte-detal-masivna-pletka.webp`,   alt: "Колие Milano Forte - детайл на масивната плетена верижка" },
      { src: `/Products/jewellery/Necklace Milano Forte/kolie-milano-forte-karabiner.webp`,              alt: "Колие Milano Forte - детайл на карабинера, 750 IT печат" },
      { src: `/Products/jewellery/Necklace Milano Forte/kolie-milano-forte-kutiya.webp`,                 alt: "Колие Milano Forte в подаръчна кутия Lorenzo Ricci" },
    ],
  },
  {
    id: "necklace-milano-twist",
    slug: "necklace-milano-twist",
    sku: "KO-MILANO-TWIST",
    name: "Колие Milano Twist",
    category: "jewellery",
    subcategory: "necklace",
    // Early sale 2026-10-31: €51 → €29 (was €32 autumn sale). originalPrice = €51 (regular price; EU Omnibus note: was at €32 in the 30 days prior).
    price: 24, // 22.11.2026 (owner): €29 → €24, struck price unchanged.
    originalPrice: 51,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    warranty: "Доживотна гаранция",
    shortDescription: "Въже Gold",
    description:
      "Усукана верига, чиято спираловидна плетка улавя и пречупва светлината в движение. По-фина от масивните модели, но със същата дълбочина на златото. Носи се самостоятелно или като основа за подбрана висулка.",
    features: [
      "Усукана верига 6 мм",
      "Плавна игра на светлината",
      "Дължина 55 см",
      "Самостоятелно или с висулка",
    ],
    sizeLine: "Дължина 55 см · ширина 6 мм", // the main size under the name (from the rows below)
    specs: [
      { label: "Материал", value: "316L неръждаема стомана с 18K PVD покритие" },
      { label: "Покритие", value: "4-слойно 18K PVD златно" },
      { label: "Ширина", value: "6 мм" },
      { label: "Дължина на верижката", value: "55 см" },
      { label: "Печат", value: "750 IT" },
      { label: "Цвят", value: "Златен" },
    ],
    coverImage: {
      src: `/Products/jewellery/Necklace Milano Twist/kolie-milano-twist-18k-pvd-preden-izgled.webp`,
      alt: "Колие Milano Twist Lorenzo Ricci - усукана верижка 6мм, 18K PVD позлата, 316L стомана",
    },
    images: [
      { src: `/Products/jewellery/Necklace Milano Twist/kolie-milano-twist-18k-pvd-preden-izgled.webp`, alt: "Колие Milano Twist Lorenzo Ricci - продуктова снимка бял фон, PVD покритие с 18K позлата" },
      { src: `/Products/jewellery/Necklace Milano Twist/kolie-milano-twist-lifestyle.webp`,               alt: "Колие Milano Twist - лайфстайл снимка, носено на шия" },
      { src: `/Products/jewellery/Necklace Milano Twist/kolie-milano-twist-detal-usukana-verizka.webp`,   alt: "Колие Milano Twist - детайл на усуканата верижка, ширина 6мм" },
      { src: `/Products/jewellery/Necklace Milano Twist/kolie-milano-twist-karabiner-55cm.webp`,          alt: "Колие Milano Twist - детайл на карабинера, дължина 55см" },
      { src: `/Products/jewellery/Necklace Milano Twist/kolie-milano-twist-blizak-plan.webp`,             alt: "Колие Milano Twist - близък план на плетката, 750 IT печат" },
      { src: `/Products/jewellery/Necklace Milano Twist/kolie-milano-twist-kutiya.webp`,                  alt: "Колие Milano Twist в подаръчна кутия Lorenzo Ricci" },
    ],
  },

  // ─── WALLETS ────────────────────────────────────────────────────────────────
  {
    id: "wallet-alabastro",
    slug: "wallet-alabastro",
    sku: "WLT-ALA",
    name: 'Lorenzo Ricci "Alabastro"',
    category: "wallets",
    // Early sale 2026-10-30: €178 → €139. originalPrice = €178.
    price: 134,
    originalPrice: 178,
    priceAED: 1200,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    stock: 5,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Бял портфейл от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "CITES сертифициран произход №: 25VN4174/S",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "CITES №", value: "25VN4174/S" },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Бял (Alabastro)" },
    ],
    coverImage: { src: `/Products/wallets/Alabastro/portfeil-alabastro-byal-krokodiilska-kozha.webp`, alt: 'Lorenzo Ricci Alabastro бял портфейл крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Alabastro/portfeil-alabastro-byal-krokodiilska-kozha.webp`,         alt: 'Lorenzo Ricci Alabastro бял портфейл крокодилска кожа - продуктова снимка' },
      { src: `/Products/wallets/Alabastro/portfeil-alabastro-detal-krokodiilska-tekstura.webp`,      alt: 'Lorenzo Ricci Alabastro - детайл на крокодилската текстура' },
      { src: `/Products/wallets/Alabastro/portfeil-alabastro-otvoren-vatreshnost.webp`,              alt: 'Lorenzo Ricci Alabastro - отворен портфейл, вътрешност с джобове за карти' },
      { src: `/Products/wallets/Alabastro/portfeil-alabastro-rachna-izrabotka.webp`,                 alt: 'Lorenzo Ricci Alabastro - детайл на ръчната изработка, прецизни шевове' },
      { src: `/Products/wallets/Alabastro/portfeil-alabastro-kutiya-sertifikat.webp`,                alt: 'Lorenzo Ricci Alabastro в луксозна кутия с Сертификат за автентичност CITES' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "wallet-rubino",
    slug: "wallet-rubino",
    sku: "WLT-RUB",
    name: 'Lorenzo Ricci "Rubino"',
    category: "wallets",
    // Discount removed 2026-11-15 (owner): plain €178, no crossed-out price - same as Smeraldo.
    price: 173,
    priceAED: 1200,
    currency: "€",
    // Sold out 2026-11-11 (owner): off switch - page stays live, not buyable, OutOfStock in JSON-LD / Meta catalogue.
    badge: "Изчерпан",
    inStock: false,
    stock: 0,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Червен портфейл от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "CITES сертифициран произход №: 25VN4174/S",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "CITES №", value: "25VN4174/S" },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Рубинено червен (Rubino)" },
    ],
    coverImage: { src: `/Products/wallets/Rubino/portfeil-rubino-cherven-krokodiilska-kozha.webp`, alt: 'Lorenzo Ricci Rubino червен портфейл крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Rubino/portfeil-rubino-cherven-krokodiilska-kozha.webp`,        alt: 'Lorenzo Ricci Rubino червен портфейл крокодилска кожа - продуктова снимка' },
      { src: `/Products/wallets/Rubino/portfeil-rubino-detal-krokodiilska-tekstura.webp`,        alt: 'Lorenzo Ricci Rubino - детайл на крокодилската текстура, рубинено червено' },
      { src: `/Products/wallets/Rubino/portfeil-rubino-otvoren-vatreshnost.webp`,                alt: 'Lorenzo Ricci Rubino - отворен портфейл, вътрешност с джобове за карти' },
      { src: `/Products/wallets/Rubino/portfeil-rubino-rachna-izrabotka.webp`,                   alt: 'Lorenzo Ricci Rubino - детайл на ръчната изработка, прецизни шевове' },
      { src: `/Products/wallets/Rubino/portfeil-rubino-kutiya-sertifikat.webp`,                  alt: 'Lorenzo Ricci Rubino в луксозна кутия с Сертификат за автентичност CITES' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "wallet-smeraldo",
    slug: "wallet-smeraldo",
    sku: "WLT-SME",
    name: 'Lorenzo Ricci "Smeraldo"',
    category: "wallets",
    price: 173,
    priceAED: 1200,
    currency: "€",
    badge: "Изчерпан",
    inStock: false,
    stock: 0,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Зелен портфейл от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "CITES сертифициран произход №: 25VN4174/S",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "CITES №", value: "25VN4174/S" },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Изумруденозелен (Smeraldo)" },
    ],
    coverImage: { src: `/Products/wallets/Smeraldo/portfeil-smeraldo-zelen-krokodiilska-kozha.webp`, alt: 'Lorenzo Ricci Smeraldo зелен портфейл крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Smeraldo/portfeil-smeraldo-zelen-krokodiilska-kozha.webp`,        alt: 'Lorenzo Ricci Smeraldo зелен портфейл крокодилска кожа - продуктова снимка' },
      { src: `/Products/wallets/Smeraldo/portfeil-smeraldo-detal-krokodiilska-tekstura.webp`,      alt: 'Lorenzo Ricci Smeraldo - детайл на крокодилската текстура, изумруденозелено' },
      { src: `/Products/wallets/Smeraldo/portfeil-smeraldo-otvoren-vatreshnost.webp`,              alt: 'Lorenzo Ricci Smeraldo - отворен портфейл, вътрешност с джобове за карти' },
      { src: `/Products/wallets/Smeraldo/portfeil-smeraldo-rachna-izrabotka.webp`,                 alt: 'Lorenzo Ricci Smeraldo - детайл на ръчната изработка, прецизни шевове' },
      { src: `/Products/wallets/Smeraldo/portfeil-smeraldo-kutiya-sertifikat.webp`,                alt: 'Lorenzo Ricci Smeraldo в луксозна кутия с Сертификат за автентичност CITES' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },

  // ─── CARDHOLDERS ────────────────────────────────────────────────────────────
  {
    id: "cardholder-ambra",
    slug: "cardholder-ambra",
    sku: "CRD-AMB",
    name: 'Lorenzo Ricci "Ambra"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €39. originalPrice = €65.
    price: 39,
    originalPrice: 65,
    priceAED: 500,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    stock: 10,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Оранжев портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "CITES сертифициран произход №: 25VN4174/S",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "CITES №", value: "25VN4174/S" },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Кехлибарено оранжев (Ambra)" },
    ],
    coverImage: { src: `/Products/wallets/Ambra/kardholder-ambra-oranjev-krokodiilska-kozha.webp`, alt: 'Lorenzo Ricci Ambra оранжев кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Ambra/kardholder-ambra-oranjev-krokodiilska-kozha.webp`,      alt: 'Lorenzo Ricci Ambra оранжев кардхолдър крокодилска кожа - продуктова снимка' },
      { src: `/Products/wallets/Ambra/kardholder-ambra-detal-krokodiilska-tekstura.webp`,     alt: 'Lorenzo Ricci Ambra - детайл на крокодилската текстура, кехлибарено оранжево' },
      { src: `/Products/wallets/Ambra/kardholder-ambra-lifestyle.webp`,                       alt: 'Lorenzo Ricci Ambra кардхолдър - лайфстайл снимка, ежедневна употреба' },
      { src: `/Products/wallets/Ambra/kardholder-ambra-kutiya-sertifikat.webp`,               alt: 'Lorenzo Ricci Ambra в луксозна кутия с Сертификат за автентичност CITES' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "cardholder-bianco",
    slug: "cardholder-bianco",
    sku: "CRD-BIA",
    name: 'Lorenzo Ricci "Bianco"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €34. originalPrice = €65.
    price: 34,
    originalPrice: 65,
    priceAED: 500,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    stock: 88,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Бял портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Всеки портфейл за карти Bianco е от различна кожа. Всички са бели, но големината и шарката на люспите се различават видимо, така че вашият екземпляр може да не изглежда точно като на снимките.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "CITES сертифициран произход №: 25VN4174/S",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "CITES №", value: "25VN4174/S" },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Бял (Bianco)" },
    ],
    coverImage: { src: `/Products/wallets/Bianco/kardholder-bianco-byal-krokodiilska-kozha.webp`, alt: 'Lorenzo Ricci Bianco бял кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Bianco/kardholder-bianco-byal-krokodiilska-kozha.webp`,       alt: 'Lorenzo Ricci Bianco бял кардхолдър крокодилска кожа - продуктова снимка' },
      { src: `/Products/wallets/Bianco/kardholder-bianco-lifestyle-marble.webp`,               alt: 'Lorenzo Ricci Bianco бял кардхолдър крокодилска кожа - мраморна повърхност' },
      { src: `/Products/wallets/Bianco/kardholder-bianco-lifestyle.webp`,                      alt: 'Lorenzo Ricci Bianco кардхолдър - лайфстайл снимка, ежедневна употреба' },
      { src: `/Products/wallets/Bianco/kardholder-bianco-kutiya-sertifikat.webp`,              alt: 'Lorenzo Ricci Bianco в луксозна кутия с Сертификат за автентичност CITES' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "cardholder-valentina",
    slug: "cardholder-valentina",
    sku: "CRD-VAL",
    name: 'Lorenzo Ricci "Valentina"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €34. originalPrice = €65.
    price: 34,
    originalPrice: 65,
    badge: "Последни бройки",
    priceAED: 500,
    currency: "€",
    inStock: true,
    stock: 19,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Розов портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "CITES сертифициран произход №: 25VN4174/S",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "CITES №", value: "25VN4174/S" },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Розов (Valentina)" },
    ],
    coverImage: { src: `/Products/wallets/Valentina/kardholder-valentina-rozov-krokodiilska-kozha.webp`, alt: 'Lorenzo Ricci Valentina розов кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Valentina/kardholder-valentina-rozov-krokodiilska-kozha.webp`,      alt: 'Lorenzo Ricci Valentina розов кардхолдър крокодилска кожа - продуктова снимка' },
      { src: `/Products/wallets/Valentina/kardholder-valentina-detal-krokodiilska-tekstura.webp`,    alt: 'Lorenzo Ricci Valentina - детайл на крокодилската текстура, розов цвят' },
      { src: `/Products/wallets/Valentina/kardholder-valentina-lifestyle.webp`,                      alt: 'Lorenzo Ricci Valentina кардхолдър - лайфстайл снимка, ежедневна употреба' },
      { src: `/Products/wallets/Valentina/kardholder-valentina-kutiya-sertifikat.webp`,              alt: 'Lorenzo Ricci Valentina в луксозна кутия с Сертификат за автентичност CITES' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "cardholder-zaffiro",
    slug: "cardholder-zaffiro",
    sku: "CRD-ZAF",
    name: 'Lorenzo Ricci "Zaffiro"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €39. originalPrice = €65.
    price: 39,
    originalPrice: 65,
    priceAED: 500,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    stock: 15,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Тъмносин портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "CITES сертифициран произход №: 25VN4174/S",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "CITES №", value: "25VN4174/S" },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Сапфирено син (Zaffiro)" },
    ],
    coverImage: { src: `/Products/wallets/Zaffiro/kardholder-zaffiro-sinen-krokodiilska-kozha.webp`, alt: 'Lorenzo Ricci Zaffiro тъмносин кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Zaffiro/kardholder-zaffiro-sinen-krokodiilska-kozha.webp`,       alt: 'Lorenzo Ricci Zaffiro тъмносин кардхолдър крокодилска кожа - продуктова снимка' },
      { src: `/Products/wallets/Zaffiro/kardholder-zaffiro-detal-krokodiilska-tekstura.webp`,     alt: 'Lorenzo Ricci Zaffiro - детайл на крокодилската текстура, сапфирено синьо' },
      { src: `/Products/wallets/Zaffiro/kardholder-zaffiro-lifestyle.webp`,                       alt: 'Lorenzo Ricci Zaffiro кардхолдър - лайфстайл снимка, ежедневна употреба' },
      { src: `/Products/wallets/Zaffiro/kardholder-zaffiro-kutiya-sertifikat.webp`,               alt: 'Lorenzo Ricci Zaffiro в луксозна кутия с Сертификат за автентичност CITES' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },

  // New cardholder batch (added 2026-09-27). Owner's decisions: gallery = front then back;
  // NO CITES permit number (25VN4174/S is not claimed for this batch); no AED price
  // (Bulgaria only); €65 like the others; no description video (the "Автентичност и
  // Структура" block renders text-only). Counts from the owner 2026-09-27: Onice 46,
  // Giada 27, Cremisi 38, Perla 3, Topazio 23 (rows in wallet_inventory_restock_2026-09-27.sql).
  {
    id: "cardholder-onice",
    slug: "cardholder-onice",
    sku: "CRD-ONI",
    name: 'Lorenzo Ricci "Onice"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €34. originalPrice = €65.
    price: 34,
    originalPrice: 65,
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 46,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Черен портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Черен (Onice)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    coverImage: { src: `/Products/wallets/Onice/kardholder-onice-cheren-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Onice черен кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Onice/kardholder-onice-cheren-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Onice черен кардхолдър крокодилска кожа - преден изглед' },
      { src: `/Products/wallets/Onice/kardholder-onice-zaden-izgled.webp`, alt: 'Lorenzo Ricci Onice - заден изглед, отделения за карти' },
      { src: CARDHOLDER_BOX_PHOTO, alt: 'Lorenzo Ricci Onice - луксозна кутия LORENZO RICCI' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "cardholder-giada",
    slug: "cardholder-giada",
    sku: "CRD-GIA",
    name: 'Lorenzo Ricci "Giada"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €34. originalPrice = €65.
    price: 34,
    originalPrice: 65,
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 27,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Тъмнозелен портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Тъмнозелен (Giada)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    coverImage: { src: `/Products/wallets/Giada/kardholder-giada-zelen-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Giada тъмнозелен кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Giada/kardholder-giada-zelen-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Giada тъмнозелен кардхолдър крокодилска кожа - преден изглед' },
      { src: `/Products/wallets/Giada/kardholder-giada-zaden-izgled.webp`, alt: 'Lorenzo Ricci Giada - заден изглед, отделения за карти' },
      { src: CARDHOLDER_BOX_PHOTO, alt: 'Lorenzo Ricci Giada - луксозна кутия LORENZO RICCI' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "cardholder-cremisi",
    slug: "cardholder-cremisi",
    sku: "CRD-CRE",
    name: 'Lorenzo Ricci "Cremisi"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €34. originalPrice = €65.
    price: 34,
    originalPrice: 65,
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 38,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Червен портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Червен (Cremisi)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    // Gallery replaced 2026-11-03 with the new red batch (front, back, lifestyle).
    coverImage: { src: `/Products/wallets/Cremisi/kardholder-cremisi-cherven-krokodilska-kozha-v2.webp`, alt: 'Lorenzo Ricci Cremisi червен кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Cremisi/kardholder-cremisi-cherven-krokodilska-kozha-v2.webp`, alt: 'Lorenzo Ricci Cremisi червен кардхолдър крокодилска кожа - преден изглед' },
      { src: `/Products/wallets/Cremisi/kardholder-cremisi-zaden-izgled-v2.webp`, alt: 'Lorenzo Ricci Cremisi - заден изглед, отделения за карти' },
      { src: `/Products/wallets/Cremisi/kardholder-cremisi-lifestyle-v2.webp`, alt: 'Lorenzo Ricci Cremisi червен кардхолдър - лайфстайл снимка' },
      { src: CARDHOLDER_BOX_PHOTO, alt: 'Lorenzo Ricci Cremisi - луксозна кутия LORENZO RICCI' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "cardholder-perla",
    slug: "cardholder-perla",
    sku: "CRD-PER",
    name: 'Lorenzo Ricci "Perla"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €39. originalPrice = €65.
    price: 39,
    originalPrice: 65,
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    stock: 3,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Сив портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Сив (Perla)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    coverImage: { src: `/Products/wallets/Perla/kardholder-perla-siv-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Perla сив кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Perla/kardholder-perla-siv-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Perla сив кардхолдър крокодилска кожа - преден изглед' },
      { src: `/Products/wallets/Perla/kardholder-perla-zaden-izgled.webp`, alt: 'Lorenzo Ricci Perla - заден изглед, отделения за карти' },
      { src: CARDHOLDER_BOX_PHOTO, alt: 'Lorenzo Ricci Perla - луксозна кутия LORENZO RICCI' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "cardholder-topazio",
    slug: "cardholder-topazio",
    sku: "CRD-TOP",
    name: 'Lorenzo Ricci "Topazio"',
    category: "cardholders",
    // Early sale 2026-10-30: €65 → €34. originalPrice = €65.
    price: 34,
    originalPrice: 65,
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 23,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Жълт портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Жълт (Topazio)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    coverImage: { src: `/Products/wallets/Topazio/kardholder-topazio-zhalt-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Topazio жълт кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Topazio/kardholder-topazio-zhalt-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Topazio жълт кардхолдър крокодилска кожа - преден изглед' },
      { src: `/Products/wallets/Topazio/kardholder-topazio-zaden-izgled.webp`, alt: 'Lorenzo Ricci Topazio - заден изглед, отделения за карти' },
      { src: CARDHOLDER_BOX_PHOTO, alt: 'Lorenzo Ricci Topazio - луксозна кутия LORENZO RICCI' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  // Added 2026-11-03. Same rules as the 2026-09-27 batch: NO CITES permit number, no AED price, gallery front first.
  // €39 (struck €65), unlike the €34 of the other cardholders (owner, 2026-11-03). Stock 30 (wallet_inventory_marina_2026-11-03.sql).
  {
    id: "cardholder-marina",
    slug: "cardholder-marina",
    sku: "CRD-MAR",
    name: 'Lorenzo Ricci "Marina"',
    category: "cardholders",
    price: 39,
    originalPrice: 65,
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 30,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Син портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Син (Marina)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    coverImage: { src: `/Products/wallets/Marina/kardholder-marina-sin-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Marina син кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Marina/kardholder-marina-sin-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Marina син кардхолдър крокодилска кожа - преден изглед' },
      { src: `/Products/wallets/Marina/kardholder-marina-zaden-izgled.webp`, alt: 'Lorenzo Ricci Marina - заден изглед, отделения за карти' },
      { src: `/Products/wallets/Marina/kardholder-marina-lifestyle.webp`, alt: 'Lorenzo Ricci Marina син кардхолдър - лайфстайл снимка' },
      { src: CARDHOLDER_BOX_PHOTO, alt: 'Lorenzo Ricci Marina - луксозна кутия LORENZO RICCI' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  // Added 2026-11-03. Creamy white, large belly scales - a separate model from Bianco. Same rules as Marina:
  // NO CITES permit number, no AED price, €39 (struck €65), gallery front first.
  // Stock 30 (wallet_inventory_panna_2026-11-03.sql).
  {
    id: "cardholder-panna",
    slug: "cardholder-panna",
    sku: "CRD-PAN",
    name: 'Lorenzo Ricci "Panna"',
    category: "cardholders",
    price: 39,
    originalPrice: 65,
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 30,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Кремаво бял портфейл за карти от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Съчетаваме суровата елегантност на автентичната кожа от сиамски крокодил (Crocodylus siamensis) с прецизна градска функционалност за тези, които ценят строгата индивидуалност.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "100% естествена крокодилска кожа",
      "Ръчна изработка - всяко изделие е уникално",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Кремаво бял (Panna)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    coverImage: { src: `/Products/wallets/Panna/kardholder-panna-kremavo-byal-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Panna кремаво бял кардхолдър крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/wallets/Panna/kardholder-panna-kremavo-byal-krokodilska-kozha.webp`, alt: 'Lorenzo Ricci Panna кремаво бял кардхолдър крокодилска кожа - преден изглед' },
      { src: `/Products/wallets/Panna/kardholder-panna-zaden-izgled.webp`, alt: 'Lorenzo Ricci Panna - заден изглед, отделения за карти' },
      { src: `/Products/wallets/Panna/kardholder-panna-lifestyle.webp`, alt: 'Lorenzo Ricci Panna кремаво бял кардхолдър - лайфстайл снимка' },
      { src: CARDHOLDER_BOX_PHOTO, alt: 'Lorenzo Ricci Panna - луксозна кутия LORENZO RICCI' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  // ─── BAGS ───────────────────────────────────────────────────────────────────
  // TODO (owed by owner before this section is publish-ready):
  //   - Milano Avorio: lining material (still dropped from specs entirely until confirmed -
  //     not shown as a placeholder). Dimensions confirmed 2026-09-14, now in specs.
  //   - Milano Avorio gallery (2026-09-13): 10 of 11 numbered source files are in, in the
  //     owner's numeric order (3, 4, 5, 8, 10 centre-cropped to square, off by only 1.9-5.4%
  //     pre-crop). File 11 is still missing from the source folder entirely - never
  //     re-supplied after the original (raw, unprocessed) version was flagged two rounds ago.
  //   - Milano Avorio descriptionImage: unset (see comment on the product entry) - none
  //     of the 10 current gallery photos is a genuine macro shot of the leather itself.
  //     No generic fallback - its media column is simply omitted until the owner shoots one.
  //   - Clutch stock counts: confirmed by the owner 2026-09-27 (Torino 5, Verona 5,
  //     Toscana 2, Portofino 5, Capri 3; Milano Avorio 1) - the rows are in
  //     supabase/wallet_inventory_bags.sql, which the owner runs in the SQL editor.
  //   - Clutch dimensions (all five): not measured yet. The "Размери" value stays ""
  //     and ProductInfo hides empty spec values, so customers never see a placeholder
  //     row. Fill it in only with the owner's real measurements.
  //   - Toscana: owner to provide a replacement for gallery slot 5 (see note on its
  //     images array below) - the supplied file wasn't square and was skipped
  //   - descriptionImage (macro texture shot for "Автентичност и Структура"): Torino,
  //     Verona, Toscana, and Portofino each have their own now (2026-09-24, from the
  //     owner's "under product" photos), and so does Capri (added 2026-09-25). Milano Avorio's stays unset - no genuine
  //     macro shot exists yet (see above) - and LeatherDescription no longer falls
  //     back to a generic image, so its media column is simply omitted.
  {
    id: "bag-milano-avorio",
    slug: "bag-milano-avorio",
    sku: "BAG-MILANO-AVORIO",
    name: 'Lorenzo Ricci "Milano Avorio"',
    category: "bags",
    price: 4000,
    currency: "€",
    badge: "Единствен екземпляр",
    crocodileSpecies: NILE_CROCODILE,
    inStock: true,
    stock: 1,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    hideLeatherDescription: true, // its own descriptionSections below already cover
    // CITES, craft and texture in full - the shared "Автентичност и Структура" block
    // right after would just repeat it (owner, 2026-09-28)
    shortDescription: "Голям сак от нилски крокодил с индивидуален рисунък на люспите",
    // Short `description` feeds the meta/OG tag only (sliced to 160 chars) - the tab copy
    // customers actually read is `descriptionSections` below. Kept deliberately plain: no
    // occasion language, no durability claim beyond what's confirmed.
    description: 'Milano Avorio е изработен от кожа на нилски крокодил (Crocodylus niloticus) с финиш Himalaya. Всяка кожа има собствен рисунък на люспите.',
    // Verbatim per owner (2026-09-28) — do not reword. Pasted text, unchanged.
    descriptionSections: [
      {
        heading: "Единствен екземпляр · 1 от 1",
        body: [
          "**Milano Avorio е създаден само веднъж.**",
          "Това е един-единствен екземпляр, произведен в ограничение от точно **1 бройка**. Втори сак от същата комбинация между форма, нилска крокодилска кожа, естествен рисунък и Himalaya финиш няма да бъде произведен.",
          "В основата му стои **Crocodylus niloticus**, превърнат чрез Himalaya обработка в материал с изключително характерен светъл градиент. Himalaya е сред най-престижните и трудоемки финиши в света на луксозните екзотични кожи, ценен заради сложния преход между светла слонова кост и по-дълбок естествен тон, който подчертава релефа на всяка отделна люспа.",
          "Тук няма два еднакви рисунъка. Разположението, формата и естественият релеф на люспите принадлежат на конкретната кожа и правят този екземпляр невъзможен за идентично повторение.",
        ],
      },
      {
        heading: "Himalaya: финиш, превърнал се в символ на лукса",
        body: [
          "Himalaya не е просто цвят. Това е сложен финиш, при който светлата повърхност постепенно преминава към по-дълбок естествен тон, следвайки структурата на самата кожа.",
          "Резултатът е деликатен градиент в нюанси на слонова кост и естествена патина, който се развива различно върху всяка кожа. Именно тази комбинация между изключителна селекция на материала и трудоемка обработка превръща Himalaya в един от най-разпознаваемите символи на върховия сегмент при екзотичните изделия.",
        ],
      },
      {
        heading: "Кожа с естествена идентичност",
        body: [
          "Milano Avorio е изработен от **100% естествена кожа на нилски крокодил (Crocodylus niloticus)**.",
          "Люспите не са шаблон, а естествено формиран рисунък. Всяка част от кожата има собствен ритъм, релеф и разположение, което остава видимо в крайния продукт.",
          "Това е причината екземплярът да бъде **1 от 1**, а не част от серийно ограничение.",
        ],
      },
      {
        heading: "Изработка",
        body: [
          "Формата е изградена така, че да остави кожата в центъра на вниманието. Чистият силует позволява естественият рисунък на крокодила и Himalaya градиентът да определят характера на сака.",
          "Всеки детайл е завършен с внимание към материала и конструкцията, като финалният резултат запазва естествения релеф на кожата и прецизността на ръчната изработка.",
        ],
      },
      {
        heading: "Интериор",
        body: [
          "Интериорът е структуриран с едно основно отделение, вътрешен джоб за малки предмети и отделно пространство за телефон.",
          "Разпределението е функционално, но запазва чистия характер на конструкцията без излишни прегради.",
        ],
      },
      {
        heading: "Автентичност и произход",
        body: [
          "Кожата е придружена от **CITES документация**, удостоверяваща нейния законен произход и вида на използвания материал.",
          "Към Milano Avorio се предоставя и **поименен сертификат за автентичност**, който идентифицира конкретния екземпляр.",
          "**Един екземпляр. Една кожа. Един рисунък.\n1 от 1.**",
        ],
      },
    ],
    features: [
      "Материал: Crocodylus niloticus, най-рядката крокодилска кожа в света",
      "100% естествена крокодилска кожа",
      "Himalaya finish - контраст между слонова кост и естествена патина",
      "Индивидуален рисунък на люспите за всяка кожа",
      "Сериен номер LR-CR-9403",
      "Ръчна изработка от майстор кожар",
    ],
    // Rewritten 2026-09-13 per owner: Подплата omitted entirely (no verified lining material
    // yet) rather than shown as an UNVERIFIED placeholder. Размери added 2026-09-14, owner-
    // confirmed exact measurements. Вид/Сериен №/Изработка dropped from this table (folded
    // into Материал, or still visible via `features` above) to keep the list short. Finish +
    // zip + handles given directly by the owner as final spec content - not pending verification.
    specs: [
      { label: "Материал", value: `${NILE_CROCODILE}, Himalaya финиш` },
      { label: "Размери", value: "45 см (Дължина) × 22 см (Широчина) × 27 см (Височина)" },
      { label: "Цвят", value: "Слонова кост (Avorio)" },
      { label: "Вътрешност", value: "Основно отделение, вътрешен джоб, джоб за телефон" },
      { label: "Закопчаване", value: "Цип YKK" },
      { label: "Дръжки", value: "Две горни дръжки и подвижна раменна дръжка" },
    ],
    // descriptionImage intentionally unset - none of the 10 gallery photos is a genuine
    // macro shot of the leather itself (closest is the certificate/tag close-up, which is about
    // the fabric label, not the hornback texture). LeatherDescription no longer falls back to a
    // generic image when this is unset - its media column is simply omitted until a real texture
    // macro is supplied. See BAGS-section TODO above.
    coverImage: { src: `/Products/bags/Milano Avorio/sak-milano-avorio-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Milano Avorio сак от крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Milano Avorio сак - продуктова снимка, преден изглед' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-lifestyle-nosene-na-ramo.webp`,         alt: 'Lorenzo Ricci Milano Avorio - лайфстайл снимка, носене на рамо' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-detal-etiket-i-emblema.webp`,           alt: 'Lorenzo Ricci Milano Avorio - детайл на щампования надпис LORENZO RICCI и закачения етикет' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-tristranichen-izgled.webp`,             alt: 'Lorenzo Ricci Milano Avorio - триизмерен изглед под ъгъл' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-strani-profil.webp`,                    alt: 'Lorenzo Ricci Milano Avorio - страничен профил, халка за раменната дръжка' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-detal-drazhki.webp`,                    alt: 'Lorenzo Ricci Milano Avorio - детайл на дръжките' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-dolna-chast-krachenca.webp`,            alt: 'Lorenzo Ricci Milano Avorio - долна част с предпазни краченца' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-vatreshnost-etiket.webp`,               alt: 'Lorenzo Ricci Milano Avorio - вътрешност с етикет LORENZO RICCI' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-sertifikat-nilski-krokodil.webp`,       alt: 'Lorenzo Ricci Milano Avorio - етикет за автентичност, Genuine Crocodile Leather, Himalaya Finish' },
      { src: `/Products/bags/Milano Avorio/sak-milano-avorio-vatreshen-djob-detal.webp`,             alt: 'Lorenzo Ricci Milano Avorio - детайл на вътрешен джоб' },
    ],
  },
  {
    id: "clutch-torino",
    slug: "clutch-torino",
    sku: "CLU-TORINO",
    name: 'Lorenzo Ricci "Torino"',
    category: "bags",
    // Early sale 2026-10-30: €749 → €299. originalPrice = €749.
    price: 749, // 22.12.2026 (owner): promo removed, back to the full price €749 (no struck price).
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 5,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Черен вечерен клъч от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Клъчът съчетава компактна градска функционалност с автентичната текстура на крокодилска кожа - аксесоар за вечер, който не се нуждае от повече от себе си.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "Лимитирана серия - след изчерпване няма да бъде произвеждана отново",
      "100% естествена крокодилска кожа",
      "Релефна ивица от естествени костни плочки, характерна за гръбната част на кожата",
      "Плавно движещ се метален цип, вграден дискретно в силуета на клъча",
      "Основно отделение и вътрешен джоб, подредени да поберат най-необходимото",
      "Компактен формат за вечер",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Нощно черен (Torino)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    descriptionImage: { src: `/Products/bags/Torino/klych-torino-varhu-kozhata.webp`, alt: 'Lorenzo Ricci Torino - детайл на крокодилската текстура' },
    coverImage: { src: `/Products/bags/Torino/klych-torino-cherna-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Torino черен клъч крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/bags/Torino/klych-torino-cherna-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Torino клъч - продуктова снимка, преден изглед' },
      { src: `/Products/bags/Torino/klych-torino-strancen-izgled.webp`,                          alt: 'Lorenzo Ricci Torino - страничен изглед' },
      { src: `/Products/bags/Torino/klych-torino-otvoren-vatreshnost-etiket.webp`,                alt: 'Lorenzo Ricci Torino - отворен клъч, вътрешност с марков етикет' },
      { src: `/Products/bags/Torino/klych-torino-vatreshnost-zakopchalka.webp`,                   alt: 'Lorenzo Ricci Torino - вътрешност, детайл на закопчалката' },
      { src: `/Products/bags/Torino/klych-torino-detal-tekstura.webp`,                            alt: 'Lorenzo Ricci Torino - детайл на крокодилската текстура' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "clutch-verona",
    slug: "clutch-verona",
    sku: "CLU-VERONA",
    name: 'Lorenzo Ricci "Verona"',
    category: "bags",
    // Early sale 2026-10-30: €749 → €299. originalPrice = €749.
    price: 749, // 22.12.2026 (owner): promo removed, back to the full price €749 (no struck price).
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 5,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Бордо вечерен клъч от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Клъчът съчетава компактна градска функционалност с автентичната текстура на крокодилска кожа - аксесоар за вечер, който не се нуждае от повече от себе си.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "Лимитирана серия - след изчерпване няма да бъде произвеждана отново",
      "100% естествена крокодилска кожа",
      "Релефна ивица от естествени костни плочки, характерна за гръбната част на кожата",
      "Плавно движещ се метален цип, вграден дискретно в силуета на клъча",
      "Основно отделение и вътрешен джоб, подредени да поберат най-необходимото",
      "Компактен формат за вечер",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Бордо червен (Verona)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    descriptionImage: { src: `/Products/bags/Verona/klych-verona-detal-tekstura.webp`, alt: 'Lorenzo Ricci Verona - детайл на крокодилската текстура' },
    coverImage: { src: `/Products/bags/Verona/klych-verona-cherven-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Verona бордо клъч крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/bags/Verona/klych-verona-cherven-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Verona клъч - продуктова снимка, преден изглед' },
      { src: `/Products/bags/Verona/klych-verona-strancen-izgled.webp`,                            alt: 'Lorenzo Ricci Verona - страничен изглед' },
      { src: `/Products/bags/Verona/klych-verona-otvoren-vatreshnost-etiket.webp`,                 alt: 'Lorenzo Ricci Verona - отворен клъч, вътрешност с марков етикет' },
      { src: `/Products/bags/Verona/klych-verona-vatreshnost-detal.webp`,                          alt: 'Lorenzo Ricci Verona - детайл на вътрешността' },
      { src: `/Products/bags/Verona/klych-verona-detal-logo.webp`,                                 alt: 'Lorenzo Ricci Verona - детайл на логото' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "clutch-toscana",
    slug: "clutch-toscana",
    sku: "CLU-TOSCANA",
    name: 'Lorenzo Ricci "Toscana"',
    category: "bags",
    // 2026-10-31: raised to €349; 2026-11-15 (owner): back to €299 like every evening clutch.
    price: 749, // 22.12.2026 (owner): promo removed, back to the full price €749 (no struck price).
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    stock: 2,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Тъмнозелен вечерен клъч от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Клъчът съчетава компактна градска функционалност с автентичната текстура на крокодилска кожа - аксесоар за вечер, който не се нуждае от повече от себе си.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "Лимитирана серия - след изчерпване няма да бъде произвеждана отново",
      "100% естествена крокодилска кожа",
      "Релефна ивица от естествени костни плочки, характерна за гръбната част на кожата",
      "Плавно движещ се метален цип, вграден дискретно в силуета на клъча",
      "Основно отделение и вътрешен джоб, подредени да поберат най-необходимото",
      "Компактен формат за вечер",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Тъмнозелен (Toscana)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    descriptionImage: { src: `/Products/bags/Toscana/klych-toscana-detal-tekstura.webp`, alt: 'Lorenzo Ricci Toscana - детайл на крокодилската текстура' },
    coverImage: { src: `/Products/bags/Toscana/klych-toscana-zelen-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Toscana тъмнозелен клъч крокодилска кожа - преден изглед' },
    // Slot 5 from the owner's numbered set was excluded (not square, still a raw
    // uncropped camera photo - see chat) - gallery currently skips straight from
    // detail #4 to #6, five images total. TODO: owner to provide a replacement.
    images: [
      { src: `/Products/bags/Toscana/klych-toscana-zelen-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Toscana клъч - продуктова снимка, преден изглед' },
      { src: `/Products/bags/Toscana/klych-toscana-strancen-izgled.webp`,                          alt: 'Lorenzo Ricci Toscana - страничен изглед' },
      { src: `/Products/bags/Toscana/klych-toscana-detal-predna-strana.webp`,                      alt: 'Lorenzo Ricci Toscana - детайл на лицевата част' },
      { src: `/Products/bags/Toscana/klych-toscana-zakopchalka-detal.webp`,                        alt: 'Lorenzo Ricci Toscana - детайл на закопчалката' },
      { src: `/Products/bags/Toscana/klych-toscana-otvoren-vatreshnost-etiket.webp`,               alt: 'Lorenzo Ricci Toscana - отворен клъч, вътрешност с марков етикет' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "clutch-portofino",
    slug: "clutch-portofino",
    sku: "CLU-PORTOFINO",
    name: 'Lorenzo Ricci "Portofino"',
    category: "bags",
    // Early sale 2026-10-30: €749 → €299. originalPrice = €749.
    price: 749, // 22.12.2026 (owner): promo removed, back to the full price €749 (no struck price).
    currency: "€",
    inStock: true,
    badge: "Последни бройки",
    stock: 5,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Кремав вечерен клъч от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Клъчът съчетава компактна градска функционалност с автентичната текстура на крокодилска кожа - аксесоар за вечер, който не се нуждае от повече от себе си.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "Лимитирана серия - след изчерпване няма да бъде произвеждана отново",
      "100% естествена крокодилска кожа",
      "Релефна ивица от естествени костни плочки, характерна за гръбната част на кожата",
      "Плавно движещ се метален цип, вграден дискретно в силуета на клъча",
      "Основно отделение и вътрешен джоб, подредени да поберат най-необходимото",
      "Компактен формат за вечер",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Кремав (Portofino)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    descriptionImage: { src: `/Products/bags/Portofino/klych-portofino-detal-tekstura.webp`, alt: 'Lorenzo Ricci Portofino - детайл на крокодилската текстура' },
    coverImage: { src: `/Products/bags/Portofino/klych-portofino-krem-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Portofino кремав клъч крокодилска кожа - преден изглед' },
    // "zakopchalka-detal" slide pulled - the bag occupies too small a band of the
    // square frame (lying-flat side-on shot, ~21% frame height). File is still on
    // disk (klych-portofino-zakopchalka-detal.webp), just not referenced here.
    images: [
      { src: `/Products/bags/Portofino/klych-portofino-krem-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Portofino клъч - продуктова снимка, преден изглед' },
      { src: `/Products/bags/Portofino/klych-portofino-strancen-izgled.webp`,                         alt: 'Lorenzo Ricci Portofino - страничен изглед' },
      { src: `/Products/bags/Portofino/klych-portofino-drazhka-detal.webp`,                           alt: 'Lorenzo Ricci Portofino - детайл на дръжката' },
      { src: `/Products/bags/Portofino/klych-portofino-otvoren-vatreshnost.webp`,                     alt: 'Lorenzo Ricci Portofino - отворен клъч, вътрешност' },
      { src: `/Products/bags/Portofino/klych-portofino-otvoren-vatreshnost-etiket.webp`,              alt: 'Lorenzo Ricci Portofino - вътрешност с марков етикет' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
  {
    id: "clutch-capri",
    slug: "clutch-capri",
    sku: "CLU-CAPRI",
    name: 'Lorenzo Ricci "Capri"',
    category: "bags",
    // 2026-10-31: raised to €349; 2026-11-15 (owner): back to €299 like every evening clutch.
    price: 749, // 22.12.2026 (owner): promo removed, back to the full price €749 (no struck price).
    currency: "€",
    badge: "Последни бройки",
    inStock: true,
    stock: 3,
    warranty: "", // leather: no warranty is offered (owner, 2026-09-27)
    shortDescription: "Тъмносин вечерен клъч от крокодилска кожа",
    description: 'Всяко изделие от линията на Lorenzo Ricci е израз на безкомпромисен лукс. Клъчът съчетава компактна градска функционалност с автентичната текстура на крокодилска кожа - аксесоар за вечер, който не се нуждае от повече от себе си.',
    materialNote: 'Изработено от истинска крокодилска кожа. Тъй като всяка кожа е уникална, шарките и текстурата може да се различават леко от показаните на снимките - това е естествена характеристика на автентичната крокодилска кожа и придава на всяко изделие неповторим характер.',
    crocodileSpecies: SIAMESE_CROCODILE,
    features: [
      "Лимитирана серия - след изчерпване няма да бъде произвеждана отново",
      "100% естествена крокодилска кожа",
      "Релефна ивица от естествени костни плочки, характерна за гръбната част на кожата",
      "Плавно движещ се метален цип, вграден дискретно в силуета на клъча",
      "Основно отделение и вътрешен джоб, подредени да поберат най-необходимото",
      "Компактен формат за вечер",
    ],
    specs: [
      { label: "Материал", value: "100% Крокодилска кожа" },
      { label: "Вид", value: SIAMESE_CROCODILE },
      { label: "Изработка", value: "Ръчна" },
      { label: "Цвят", value: "Тъмносин (Capri)" },
      { label: "Размери", value: "" }, // empty → row hidden until the owner gives real measurements
    ],
    descriptionImage: { src: `/Products/bags/Capri/klych-capri-varhu-kozhata.webp`, alt: 'Lorenzo Ricci Capri - клъчът върху тъмносиня крокодилска кожа' },
    coverImage: { src: `/Products/bags/Capri/klych-capri-sin-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Capri тъмносин клъч крокодилска кожа - преден изглед' },
    images: [
      { src: `/Products/bags/Capri/klych-capri-sin-krokodilska-kozha-preden-izgled.webp`, alt: 'Lorenzo Ricci Capri клъч - продуктова снимка, преден изглед' },
      { src: `/Products/bags/Capri/klych-capri-zaden-izgled.webp`,                        alt: 'Lorenzo Ricci Capri - заден изглед, релефни костни плочки' },
      { src: `/Products/bags/Capri/klych-capri-otvoren-vatreshnost-etiket.webp`,          alt: 'Lorenzo Ricci Capri - отворен клъч, вътрешност с марков етикет' },
      { src: `/Products/bags/Capri/klych-capri-etiket-siamski-krokodil.webp`,             alt: 'Lorenzo Ricci Capri - етикет Genuine Crocodile Leather, Crocodylus siamensis' },
      CROCODILE_CERTIFICATE_PHOTO, // always last (owner, 2026-11-22)
    ],
  },
];

/** Every product, including the hidden ones (prepared ahead of launch) - for the admin inventory only. */
export const allProducts: Product[] = [...catalog, ...NEW_COLLECTION_PRODUCTS].map(withOnePlusOnePrice);

/**
 * The shop's catalog: hidden products are left out everywhere (listings, pages, sitemap, sets, order checks); catalog prices,
 * except products of a running 1+1 group with a fixed price (lib/one-plus-one.ts).
 * Besides the pre-launch `hidden` flag, a product whose collection is switched off (lib/storefront.ts SHELF) is left out too: that
 * is how the watches, the leather goods and the older jewellery range are off the public shop while staying in `allProducts`.
 */
export const products: Product[] = allProducts.filter((p) => !p.hidden && onShelf(p));

export function getProductBySlug(slug: string): Product | undefined {
  return products.find((p) => p.slug === slug);
}

/**
 * Any product of the catalogue, ON the shop window or not (a hidden collection, a pre-launch piece). For the admin panel and for
 * anything that reads an OLD order (names, photos): an order placed for a product that is now off the shelf must still show it.
 * Never use it to decide what the public shop shows or sells - that is `products` / getProductBySlug().
 */
export function getCatalogProductBySlug(slug: string): Product | undefined {
  return allProducts.find((p) => p.slug === slug);
}

export function getWatches(): Product[] {
  return products.filter((p) => p.category === "watches");
}

export function getJewellery(): Product[] {
  return products.filter((p) => p.category === "jewellery");
}

export function getBracelets(): Product[] {
  return products.filter((p) => p.subcategory === "bracelet");
}

export function getNecklaces(): Product[] {
  return products.filter((p) => p.subcategory === "necklace");
}

export function getRelatedProducts(product: Product, limit = 4, exclude?: ReadonlySet<string>): Product[] {
  return products
    .filter((p) => p.id !== product.id && p.category === product.category && !exclude?.has(p.slug))
    .slice(0, limit);
}
