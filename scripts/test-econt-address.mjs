// npm run test:address - door addresses -> Econt's nomenclatures (owner, 04.12.2026). Pure: no Econt, no database.
// The three addresses the owner named (Таня Борисова, Мехрибан, Алберто Христов), Емил Калчев's broken e-mail, typo rules.
import assert from "node:assert";
import { resolveCity, parseAddress, addressShapes, matchPlaceName, validEmail, editDistance, SUSPENDED, ADDRESS_ERROR, BAD_EMAIL } from "../lib/econt-address.ts";
import { buildLabel, pregledProblem, pregledIgnored, PREGLED_SINCE } from "../lib/econt-shipping-core.ts";
import { findProblems, labelErrorTask } from "../lib/shipment-guard.ts";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

// a slice of Econt's live list (ids and post codes as Econt has them, 04.12.2026); Ахтопол / Дерманци / Трън are NOT served now
const cities = [
  { i: 47, n: "Шумен", e: "Shumen", p: "9700", r: "Шумен" },
  { i: 26639, n: "Тимарево", e: "Timarevo", p: "9785", r: "Шумен" },
  { i: 38, n: "Севлиево", e: "Sevlievo", p: "5400", r: "Габрово" },
  { i: 35, n: "Русе", e: "Ruse", p: "7000", r: "Русе" },
  { i: 41, n: "София", e: "Sofia", p: "1000", r: "София" },
  { i: 196, n: "Крън", e: "Kran", p: "6140", r: "Стара Загора" },
  { i: 23259, n: "Главиница", e: "Glavinitsa", p: "7630", r: "Силистра" },
  { i: 46, n: "Чирпан", e: "Chirpan", p: "6200", r: "Стара Загора" },
  { i: 24000, n: "Държава", e: "Darzhava", p: "6262", r: "Стара Загора" },
  { i: 33, n: "Пловдив", e: "Plovdiv", p: "4000", r: "Пловдив" },
];
const city = (o) => { const r = resolveCity(o, cities); return r.city ? `${r.city.n}:${r.how}` : `?${r.name}`; };

// ── the place ──
eq(city({ city: "Шумен", post_code: "9800", address: "бул.Мадара 27,вх.2,сп.13" }), "Шумен:name", "Таня: Шумен (the wrong post code 9800 does not matter)");
eq(city({ city: "Шумен", post_code: "9785", address: "Тимарево" }), "Тимарево:village", "Мехрибан: the village in the address wins over Шумен (post code 9785)");
eq(city({ city: "Дерманци", post_code: "5780", address: "ул. Георги Раковски 22" }), "?Дерманци", "Алберто: Дерманци is not served now -> by name");
eq(city({ city: "Севлеиво", post_code: "5400", address: "ул Хотолич 14" }), "Севлиево:typo", "a swapped letter + the same post code");
eq(city({ city: "Русе", post_code: "1001", address: "Ул.”зайчар” 21" }), "Русе:name", "Емил: Русе, the wrong post code 1001 ignored");
eq(city({ city: "Трън ", post_code: "2460", address: "Ул тако Пеев 9" }), "?Трън", "Трън is never Крън (another post code)");
eq(city({ city: "с.Планиница", post_code: "8565", address: "УлДунав45" }), "?Планиница", "Планиница is never Главиница");
eq(city({ city: "Sofiq", post_code: "1517", address: "Кв Христо Ботев ул 514" }), "София:name", "Latin with q = я");
eq(city({ city: "Plovdiv", post_code: "4000", address: "Trakia, 21" }), "Пловдив:name", "Latin name");
eq(city({ city: "Чирпан", post_code: "6200", address: "С.Държава" }), "Държава:village", "\"с. Име\" in the address, same region");
eq(city({ city: "гр.Раднево ул.Здравец 10", post_code: "6260", address: "x" }), "?Раднево", "a street typed into the city field is cut off");
eq(city({ city: "Шумен", post_code: "9700", address: "ул. Тимарево 5" }), "Шумен:name", "a STREET named like a village is a street");
ok(editDistance("севлеиво", "севлиево") === 1, "a swap is one typo");

// ── street, number, entrance ──
const p1 = parseAddress("бул.Мадара 27,вх.2,сп.13", "Шумен");
eq([p1.kind, p1.name, p1.num, p1.rest], ["street", "Мадара", "27", "вх.2,сп.13"], "Таня: бул. Мадара 27, rest вх/ап");
const p2 = parseAddress("ул. Георги Раковски 22", "Дерманци");
eq([p2.name, p2.num], ["Георги Раковски", "22"], "Алберто: street + number");
eq(parseAddress("кв.Тракия ул.Люлебургас 3,ап.19, ет.4").quarter, "Тракия", "quarter before the street");
// "Жека" = "ж.к." said out loud (31.12.2026): Econt knows the quarter, but refused the free text. Made-up address.
const zk = parseAddress("Жека изток блок 99 вход а", "Ботевград");
eq([zk.kind, zk.name], ["quarter", "изток"], "Жека = ж.к.");
eq(addressShapes(zk, [], [{ n: "ж.к. Саранск" }, { n: "ж.к. Изток" }], "Ботевград")[0], { quarter: "ж.к. Изток", other: "блок 99 вход а" }, "Жека изток -> Econt's ж.к. Изток");
eq(parseAddress("жека Тракия ул.Люлебургас 3").quarter, "Тракия", "жека before a street");
eq(parseAddress("ул. Жеков 5").kind, "street", "a word that only starts like it stays a street");
eq(parseAddress("Ул. 3020 ном.34 Вх.А").num, "34", "a street that is a number");
eq(parseAddress("ул. Марица 4, Winbet").num, "4", "a word after the number is not a letter of it");
eq(parseAddress("улКлокотница 55").name, "Клокотница", "ул glued to the name");
eq(parseAddress("Русе ул.Рига 35", "Русе").name, "Рига", "the city written again in front");

// ── Econt's names ──
const streets = [{ n: "бул. Мадара" }, { n: "ул. Мадарски конник" }, { n: "ул. Зайчар" }, { n: "бул. Княгиня Мария Луиза" }, { n: "ул. Васил Левски" }, { n: "ул. Генерал Михаил Кутузов" }];
eq(matchPlaceName("Мадара", streets)?.n, "бул. Мадара", "exact");
eq(matchPlaceName("зайчар", streets)?.n, "ул. Зайчар", "case and quotes");
eq(matchPlaceName("КН Мария Луиза", streets)?.n, "бул. Княгиня Мария Луиза", "abbreviation");
eq(matchPlaceName("В. Левски", streets)?.n, "ул. Васил Левски", "initial");
eq(matchPlaceName("Ген.Михаил Кутузов", streets)?.n, "ул. Генерал Михаил Кутузов", "Ген. = Генерал");
eq(matchPlaceName("Несъществуваща", streets), null, "no street -> null, never a guess");
eq(matchPlaceName("Хотолич", [{ n: "кв. Хоталич" }, { n: "кв. Изток" }])?.n, "кв. Хоталич", "a typo in a quarter");

// ── the shapes, best first ──
const sh1 = addressShapes(p1, streets, [], "Шумен");
eq(sh1[0], { street: "бул. Мадара", num: "27", other: "вх.2,сп.13" }, "Таня: Econt street + number + вх/ап");
ok(sh1.some((s) => s.other && !s.street), "Таня: free text is still among the shapes");
const sh2 = addressShapes(p2, [], [], "Дерманци");
ok(sh2.length >= 2 && sh2.every((s) => s.other || s.quarter), "Алберто: no street list -> free text shapes (never a refusal on our side)");
eq(sh2[0], { other: "Георги Раковски 22" }, "free text without \"ул.\" first (Econt refuses \"ул X\" it does not know)");
const sh3 = addressShapes(parseAddress("Тимарево", "Тимарево"), [], [], "Тимарево");
eq(sh3[0], { other: "Тимарево" }, "Мехрибан: a village without streets -> its name as text");
const sh4 = addressShapes(parseAddress("ул Хотолич 14", "Севлиево"), [], [{ n: "кв. Хоталич" }], "Севлиево");
eq(sh4[0].quarter, "кв. Хоталич", "a typed street that is a quarter in Econt");

eq(addressShapes(parseAddress("Мусала", "Плевен"), [{ n: "ул. Мусала" }], [], "Плевен")[0], { street: "ул. Мусала", num: "б.н." }, "a known street without a number -> б.н.");
ok(!addressShapes(parseAddress("Тимарево", "Тимарево"), [{ n: "ул. Тимарево" }], [], "Тимарево").some((x) => x.street), "the village's own name is not its street");
const dr = resolveCity({ city: "Selo draganovo", post_code: "5137", address: "x" }, cities);
eq([dr.name, dr.post], ["Драганово", "5137"], "an unknown Latin village: Cyrillic name + typed post code");

// ── the label ──
const sender = { client: { name: "Лоренцо Ричи ЕООД", phones: ["+359883300067"] }, agent: { name: "Д. В.", phones: ["+359883300067"] }, officeCode: "4640" };
const order = { id: 1, order_ref: "T-1", status: "confirmed", name: "Емил Калчев", phone: "0888111222", email: "kalchevemil22@gmail", city: "Русе", post_code: "1001", address: "Ул.”зайчар” 21", courier: "home", shipping_method: "Доставка чрез Еконт до адрес", items: [{ slug: "x", quantity: 1 }], total: 60, payment_method: "cod", source_site: "lorenzo-ricci" };
const b = buildLabel(order, sender, () => "jewelry", null, { city: { id: 35 }, shape: { street: "ул. Зайчар", num: "21" } });
ok(!("error" in b), "Емил's label builds");
ok(!("email" in b.label.receiverClient), "Емил: the broken e-mail is not sent");
eq(b.label.receiverAddress, { city: { country: { code3: "BGR" }, id: 35 }, street: "ул. Зайчар", num: "21" }, "the city by Econt id, no typed post code");
const raw = buildLabel(order, sender, () => "jewelry", null, null);
ok(!("postCode" in raw.label.receiverAddress.city), "even the plain fallback never sends the typed post code");
ok("email" in buildLabel({ ...order, email: "ivan@abv.bg" }, sender, () => "jewelry", null, null).label.receiverClient, "a valid e-mail still goes");
eq([validEmail("kalchevemil22@gmail"), validEmail("a b@abv.bg"), validEmail("x@abv.bg")], [null, null, "x@abv.bg"], "validEmail");

// ── Econt's answers ──
ok(SUSPENDED.test("Еконт: Приемът е временно преустановен."), "suspended");
ok(ADDRESS_ERROR.test("Еконт: получател: Несъответствие между населено място и пощенски код."), "post code = address error");
ok(ADDRESS_ERROR.test("Моля, проверете изписването на улицата."), "street = address error");
ok(!ADDRESS_ERROR.test("Еконт: получател: Невалиден e-mail") && BAD_EMAIL.test("Еконт: получател: Невалиден e-mail"), "e-mail is its own case");
ok(!ADDRESS_ERROR.test("Еконт: Приемът е временно преустановен."), "suspended is never retried with another address shape");
ok(/офис/.test(labelErrorTask("Еконт: Приемът е временно преустановен.")), "staff task text for a suspended place");

// ── guard check 11: 24 h of tries -> task for Деивид ──
const now = Date.parse("2026-12-05T12:00:00Z");
const gOrder = { id: 1838, order_ref: "LR-VPB2WYAL", name: "Алберто Христов", phone: "0888111222", status: "confirmed", created_at: "2026-12-03T08:00:00Z", items: [{ slug: "lumen-gold-necklace", name: "Колие Lumen Gold", quantity: 1, price: 52, currency: "€" }], subtotal: 52, shipping_cost: 5, total: 57 };
const gParcel = (err) => ({ id: 1907, order_id: 1838, ship_group: "partner", status: "pending", econt_label_status: "error", cod_amount: 57, shipping_amount: 5, econt_label_error: err });
const probs = (err) => findProblems({ now, waybills: [], statuses: new Map(), orders: [gOrder], parcels: [gParcel(err)], confirmedAt: new Map([[1838, now - 30 * 3_600_000]]) });
const gave = probs("Еконт: Приемът е временно преустановен: Еконт временно не приема пратки за Дерманци. 24 ч нови опити без успех: звънни на клиента да избере офис на Еконт.");
const p11 = gave.find((p) => p.check === 11);
ok(p11 && p11.task?.person === "Деивид" && /Звънни на клиента да избере офис на Еконт/.test(p11.task.text), "check 11 gives Деивид the call task");
ok(!probs("Еконт: Приемът е временно преустановен: ... Нов опит автоматично на всеки 2 ч за 24 ч (опит 3 от 13).").some((p) => p.check === 11), "no task while the tries go on");

// ── "Преглед" и "Тест" (owner 04.12.2026) ──
const pr = (o) => buildLabel({ ...order, ...o }, sender, () => "jewelry", null, { city: { id: 35 }, shape: { street: "ул. Зайчар", num: "21" } }).label;
const codL = pr({});
ok(codL.payAfterAccept === true && codL.payAfterTest === true, "COD label: Преглед + Тест");
ok(pregledProblem(codL, "lorenzo-ricci") === null, "COD label passes the final check");
const cardL = pr({ payment_method: "card", payment_status: "paid", stripe_payment_intent: "pi_1" });
ok(cardL.payAfterAccept === true && cardL.payAfterTest === true && !cardL.services?.cdAmount && cardL.services?.smsNotification === true, "card / Revolut label: Преглед + Тест, no COD (rule 1)");
const zeroL = pr({ total: 0, subtotal: 0, shipping_cost: 0, cod_override: 0 });
ok(zeroL.payAfterAccept === true && zeroL.payAfterTest === true && !zeroL.services?.cdAmount && zeroL.services?.smsNotification === true, "€0 рекламация: Преглед + Тест, no COD");
const noTestCard = { ...cardL }; delete noTestCard.payAfterTest;
ok(/СТОП/.test(pregledProblem(noTestCard, "lorenzo-ricci") ?? ""), "card label without Тест is stopped");
ok(pregledProblem(cardL, "lorenzo-ricci") === null, "card label passes");
const bare = { ...codL }; delete bare.payAfterTest;
ok(/СТОП/.test(pregledProblem(bare, "lorenzo-ricci") ?? ""), "COD label without Тест is stopped");
const none = { ...codL }; delete none.payAfterAccept; delete none.payAfterTest;
ok(/СТОП/.test(pregledProblem(none, "lorenzo-ricci") ?? ""), "COD label without both is stopped");
ok(/Еконтомат/.test(pregledIgnored({ payAfterAcceptIgnored: "ignored for APS" }, codL, "lorenzo-ricci") ?? ""), "Econt dropped them (Еконтомат): COD stopped");
ok(pregledIgnored({ payAfterAcceptIgnored: null }, codL, "lorenzo-ricci") === null, "not dropped: fine");
ok(pregledIgnored({ payAfterAcceptIgnored: "x" }, cardL, "lorenzo-ricci", true) === null, "card to an Еконтомат: fine (owner 05.12.2026)");
ok(/Еконтомат/.test(pregledIgnored({ payAfterAcceptIgnored: "x" }, codL, "lorenzo-ricci", true) ?? ""), "money to collect: still refused");
const chr = buildLabel({ ...order, source_site: "chronobg", external_order_id: "C1", courier: "econt" }, sender, () => "jewelry", "1164").label;
ok(chr.payAfterAccept === undefined && pregledProblem(chr, "chronobg") === null, "CHRONOBG untouched");

// guard check 13
const g12 = (parcel) => findProblems({ now, waybills: [], statuses: new Map(), orders: [gOrder], parcels: [{ ...gParcel(null), econt_label_status: "created", econt_shipment_number: "1055319073275", ...parcel }], confirmedAt: new Map([[1838, now - 3_600_000]]) }).find((p) => p.check === 13);
const old12 = g12({ econt_label_pdf_url: "http://x", econt_label_created_at: new Date(PREGLED_SINCE - 3_600_000).toISOString() });
ok(old12 && old12.urgent && old12.task?.person === "Деивид", "check 13: an old panel label with COD is urgent");
ok(!g12({ econt_label_pdf_url: "http://x", econt_label_created_at: new Date(PREGLED_SINCE + 60_000).toISOString() }), "check 13: a new panel label is fine");
ok(/Провери в Еконт/.test(g12({ econt_label_pdf_url: null, econt_label_created_at: new Date(PREGLED_SINCE + 60_000).toISOString() })?.task?.text ?? ""), "check 13: a hand-typed waybill -> check it in Econt");
ok(!g12({ cod_amount: 0, econt_label_pdf_url: "http://x", econt_label_created_at: new Date(PREGLED_SINCE - 3_600_000).toISOString() }), "check 13: no COD -> nothing");

console.log(`test:address OK (${n} checks)`);
