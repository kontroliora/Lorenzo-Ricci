"use client";
import { useState, useTransition, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { BoardMovesContext, withMove, type BoardMove } from "./board-moves";
import { OrderCard } from "./OrderCard";
import { NekorektenHealthButton } from "./RiskUi";
import { GroupedOrderCard } from "./GroupedOrderCard";
import { CreateOrderForm } from "./CreateOrderForm";
import { MatchPanel } from "./MatchPanel";
import { LiveRefresh, LabelToolbar } from "./BoardLive";
import { SendersPanel } from "./SendersPanel";
import { AbandonedCartsView } from "./AbandonedCarts";
import { cartSection, type AbandonedCart } from "@/lib/abandoned-carts";
import type { StuckSummary } from "@/lib/checkout-events";
import { ShipBlock, CartsBlock, type ShipBlockData } from "./ShipBlock";
import { StaffTasks } from "@/components/admin/StaffTasks";
import { PickupPanel, pickupRowsOf, pickupCount } from "./PickupPanel";
import { FiltersButton, StatusBar, ActiveChips, FilteredEmpty, activeChips, NO_FILTERS, parseBoardQuery, writeBoardQuery, type BoardFilters, type Tab, type View, type StatusItem } from "./FiltersButton";
import { checkEcontStatuses } from "./actions";
import { loadFullOrders } from "./light-actions";
import type { AdminOrder, CustomerHistory, StatusLogRow } from "@/lib/orders";
import { orderMatches, phoneCore } from "@/lib/order-search";
import { boardStatus, isReturn, isPendingPayment, isUnpaidCardAttempt, matchesPayment, hasComplaint, complaintAmountOf, isOpenComplaint } from "@/lib/order-status";
import { isCard } from "@/lib/payments";
import { isRoOrder, marketOf, type Market } from "@/lib/market";
import { buildDuplicateGroups, countsForDuplicates } from "@/lib/duplicate-orders";
import { riskLevel, normPhone, type CustomerRisk } from "@/lib/customer-risk-shared";
import { isAutoPending, DEFAULT_AUTO_CONFIRM_START, AUTO_CONFIRM_ON } from "@/lib/auto-confirm-rules";
import { callPlan, compareCalls, type CallColor } from "@/lib/call-plan";
import { isFakeMarkRow } from "@/lib/fake-reason";

const TABS: { key: Tab; label: string; accent: string; fg: string; bg: string }[] = [
  { key: "new",       label: "За обаждане",   accent: "#FAC775", fg: "#FAC775", bg: "rgba(250,199,117,0.14)" },
  { key: "confirmed", label: "За изпълнение", accent: "#97C459", fg: "#97C459", bg: "rgba(151,196,89,0.14)" },
  { key: "shipped",   label: "Изпратени",     accent: "#5DCAA5", fg: "#5DCAA5", bg: "rgba(93,202,165,0.14)" },
  { key: "completed", label: "Завършени",     accent: "#85B7EB", fg: "#85B7EB", bg: "rgba(133,183,235,0.14)" },
  { key: "returned",  label: "Върнати",       accent: "#F0997B", fg: "#F0997B", bg: "rgba(240,153,123,0.14)" },
  { key: "cancelled", label: "Отказани",      accent: "#F09595", fg: "#F09595", bg: "rgba(240,149,149,0.14)" },
  { key: "complaints", label: "Рекламации",   accent: "#C9A7F5", fg: "#C9A7F5", bg: "rgba(201,167,245,0.14)" },
];

function inTab(o: AdminOrder, tab: Tab | "all"): boolean {
  if (tab === "all") return true;
  // Коко + a mixed order still to be called: Деивид's call - not in his "За обаждане" (it stays in Всички and in the search)
  if (tab === "new" && o.staff_part?.viewOnly) return false;
  // Waits for the automatic confirmation (owner 07.12.2026): not in anybody's "За обаждане" - under "Чакат авто-потвърждение".
  // "Спри авто" brings it back here at once.
  if (tab === "new" && isAutoPending(o)) return false;
  // The "Върнати" tab holds both return sub-statuses (returning / restocked) +
  // the legacy value, so returns never vanish after the split.
  if (tab === "returned") return isReturn(o.status);
  // Рекламации: a DELIVERED parcel the customer sent back. Not a status of its
  // own — the order keeps the one it had (normally `completed`) and shows here
  // as well, so "Завършени" never silently loses a parcel.
  if (tab === "complaints") return hasComplaint(o);
  return o.status === tab;
}

// --- Search: lib/order-search.ts (client-side; every loaded order, all statuses) ---

// --- Group same-customer NEW orders (visual only; DB rows stay separate) ---
// Same normalized phone, and each order within 24h of the previous → one cluster.
const DAY_MS = 24 * 3_600_000;
function groupByCustomer(orders: AdminOrder[], cmp?: (a: AdminOrder, b: AdminOrder) => number): AdminOrder[][] {
  const buckets = new Map<string, AdminOrder[]>();
  const noPhone: AdminOrder[][] = [];
  for (const o of orders) {
    const core = phoneCore(o.phone ?? "");
    const key = core ? `${marketOf(o)}:${core}` : ""; // a Bulgarian and a Romanian order are never merged into one card
    // A card order is never merged either: its courier-collects amount differs from a cash-on-delivery one. Romanian orders (card only)
    // are never merged: each shows its own paid / НЕПЛАТЕНА state.
    if (!key || isCard(o) || isRoOrder(o) || o.staff_part?.viewOnly) { noPhone.push([o]); continue; }
    const b = buckets.get(key);
    if (b) b.push(o); else buckets.set(key, [o]);
  }
  const groups: AdminOrder[][] = [];
  for (const arr of buckets.values()) {
    if (arr.length === 1) { groups.push(arr); continue; }
    const sorted = [...arr].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    let cluster: AdminOrder[] = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      if (new Date(sorted[i].created_at).getTime() - new Date(sorted[i - 1].created_at).getTime() <= DAY_MS) cluster.push(sorted[i]);
      else { groups.push(cluster); cluster = [sorted[i]]; }
    }
    groups.push(cluster);
  }
  const all = [...groups, ...noPhone];
  const newest = (g: AdminOrder[]) => Math.max(...g.map((o) => new Date(o.created_at).getTime()));
  // newest group first; with `cmp` (the call schedule, lib/call-plan.ts) by the group's most urgent order
  const head = (g: AdminOrder[]) => [...g].sort(cmp!)[0];
  all.sort(cmp ? (a, b) => cmp(head(a), head(b)) : (a, b) => newest(b) - newest(a));
  return all;
}
// Identical delivery destination? (courier + city + address, normalized)
function addressKey(o: AdminOrder): string {
  return [o.courier ?? "", o.city ?? "", o.address ?? ""].map((s) => s.trim().toLowerCase().replace(/\s+/g, " ")).join("|");
}
function sameAddress(g: AdminOrder[]): boolean {
  const k = addressKey(g[0]);
  return g.every((o) => addressKey(o) === k);
}

type MarketFilter = "all" | Market;

export function OrdersBoard({
  orders: ordersPage, histories, log: logPage, nowMs, query: urlQuery = {}, carts = [], stuck = null, stripeKey = "none", role = "employee", staffGroup = null, ship = [], labelsMode = "off", risk = {}, extConfigured = false, autoStart = DEFAULT_AUTO_CONFIRM_START, initialQuery = "", loadedSince = null,
}: {
  orders: AdminOrder[];
  histories: Record<string, CustomerHistory>;
  log: Record<number, StatusLogRow[]>;
  nowMs: number;
  query?: Record<string, string | undefined>;   // the page's search params: status + filters survive a refresh / shared link
  loadedSince?: string | null;   // the board holds only orders since this time (newest 1000): an older one is searched on the server
  initialQuery?: string;   // ?order=LR-XXXX (the "Отвори в панела" button of Коко's e-mail): the search starts with that order
  carts?: AbandonedCart[];   // saved carts with a phone and no order (Bulgaria): the "Изоставени колички" view
  stuck?: StuckSummary | null;            // where customers got stuck in the checkout in the last 24 h (table checkout_events), shown with the carts
  stripeKey?: "live" | "test" | "none";   // mode of the site's Stripe key (not the key): what a card order's cancel will do
  role?: string;   // 'owner' | 'employee' | 'fulfillment'
  staffGroup?: "koko" | "womens_jewelry" | null;   // fulfillment: whose orders (lib/staff-scope.ts); the page already cut the list to them
  ship?: ShipBlockData[];   // "За изпълнение" packing view + call carts, per sender group (staff: his only)
  labelsMode?: "off" | "demo" | "live";   // Econt labels from the panel (lib/econt-shipping.ts): off = no label UI at all
  risk?: Record<string, CustomerRisk>;   // некоректни клиенти, keyed by the order's phone as stored (lib/customer-risk.ts)
  extConfigured?: boolean;
  autoStart?: string;                    // AUTO_CONFIRM_START: orders before it are "Стара – ръчно" (never auto-confirmed)
}) {
  // A PAID card order needs no confirmation call: it is shown under "За изпълнение" (also when its row still says "new"), never under "За обаждане".
  // Just-moved orders (board-moves.tsx): shown under their new status at once, until the fresh page brings the order back.
  const router = useRouter();
  // Panel speed (owner 07.12.2026): closed orders older than 3 days come LIGHT (lib/board-orders.ts: enough for every counter and filter).
  // Their full data (items, address, parcels, history) is loaded once, when a tab that lists them or the search is opened.
  const [fullOf, setFullOf] = useState<Map<number, AdminOrder>>(() => new Map());
  const [extraLog, setExtraLog] = useState<Record<number, StatusLogRow[]>>({});
  const asked = useRef<Set<number>>(new Set());
  const ordersRaw = ordersPage.map((o) => (o.light ? fullOf.get(o.id) ?? o : o));
  const log: Record<number, StatusLogRow[]> = { ...extraLog, ...logPage };
  const [moves, setMoves] = useState<Map<number, BoardMove>>(() => new Map());
  const onMoved = useCallback((list: BoardMove[]) => {
    if (list.length) setMoves((m) => { const n = new Map(m); for (const x of list) n.set(x.id, x); return n; });
    router.refresh();
  }, [router]);
  const orders = ordersRaw.map((o) => boardStatus(withMove(o, moves)));
  // Where the board opens (owner 02.12.2026; a ?status= in the URL wins): Коко -> "За изпълнение"; Деивид -> "За обаждане" when he has
  // new orders to call, else "За изпълнение"; everyone else -> "За обаждане".
  const hasNewToCall = ordersRaw.some((o) => o.status === "new" && !o.excluded_from_stock && !o.staff_part?.viewOnly);
  const defaultView: View = staffGroup === "koko" ? "confirmed" : staffGroup === "womens_jewelry" ? (hasNewToCall ? "new" : "confirmed") : "new";
  const [initial] = useState(() => parseBoardQuery(urlQuery, defaultView));
  const [view, setView] = useState<View>(initial.view);
  const [filters, setFilters] = useState<BoardFilters>(initial.filters);
  useEffect(() => { writeBoardQuery(view, filters); }, [view, filters]);
  const market = "all" as MarketFilter;   // no country filter in the panel (owner, 02.12.2026); the per-order market logic stays
  const source = filters.source;
  const payMethod = filters.method, payState = filters.state;
  const dupOnly = filters.dup;          // "Повторни": only orders that have a repeat order of the same customer within 72 h
  const riskOnly = filters.risk;        // "Некоректни": only orders of a НЕКОРЕКТЕН customer
  const partnerOnly = filters.partner;  // "От партньора": only orders the partner marked on /partner
  const over24 = filters.over24;        // "Над 24 ч": set by the first summary card
  const [showDead, setShowDead] = useState(false);
  const riskOf = (o: AdminOrder) => (o.phone ? risk[o.phone] : undefined);
  const isBad = (o: AdminOrder) => riskLevel(riskOf(o)) === "bad";
  // "Не вдига" pressed (owner 09.12.2026: "поръчката изчезва"): 4 s "Преместена в „Звъннато днес · утре“ (N)" + a jump to that section
  const [movedRefs, setMovedRefs] = useState<string[] | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      const refs = ((e as CustomEvent<{ refs?: string[] }>).detail?.refs ?? []).filter(Boolean);
      setMovedRefs(refs);
      if (t) clearTimeout(t);
      t = setTimeout(() => setMovedRefs(null), 4000);
    };
    window.addEventListener("lr-noanswer", on);
    return () => { window.removeEventListener("lr-noanswer", on); if (t) clearTimeout(t); };
  }, []);
  const toCalledToday = () => document.getElementById("called-today")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const [notice, setNotice] = useState(""); // an action's warning (e.g. the Romanian e-mail did not go out) must outlive the card that raised it
  const [showCreate, setShowCreate] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  // Older than the loaded orders (search-actions.ts): asked 400 ms after the typing stops; same rules, same scope (Коко / Деивид).
  const [older, setOlder] = useState<{ q: string; rows: AdminOrder[] } | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (!loadedSince || q.length < 3) { setOlder(null); return; }
    let live = true;
    const t = setTimeout(() => { fetch(`/lr-panel-v8m3q/orders/older-search?q=${encodeURIComponent(q)}&before=${encodeURIComponent(loadedSince)}`, { cache: "no-store" }).then((r) => r.json() as Promise<{ rows?: AdminOrder[] }>).then(({ rows = [] }) => { if (live) setOlder({ q, rows: rows.map(boardStatus) }); }).catch(() => { if (live) setOlder({ q, rows: [] }); }); }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [query, loadedSince]);
  const [splitGroups, setSplitGroups] = useState<Set<string>>(new Set());
  // the tabs / views that list closed orders, and any search: load the light ones in full (once each)
  const needFull = ["all", "completed", "returned", "cancelled", "complaints", "fake", "pending"].includes(view) || query.trim().length > 0;
  const [loadingFull, setLoadingFull] = useState(false);
  useEffect(() => {
    if (!needFull) return;
    const ids = ordersPage.filter((o) => o.light && !asked.current.has(o.id)).map((o) => o.id);
    if (!ids.length) return;
    for (const id of ids) asked.current.add(id);
    let live = true;
    setLoadingFull(true);
    loadFullOrders(ids)
      .then((r) => {
        if (!live) return;
        setFullOf((m) => { const n = new Map(m); for (const o of r.orders) n.set(o.id, o); return n; });
        setExtraLog((l) => ({ ...l, ...r.log }));
      })
      .catch(() => { for (const id of ids) asked.current.delete(id); })   // try again on the next change
      .finally(() => { if (live) setLoadingFull(false); });
    return () => { live = false; };
  }, [needFull, ordersPage]);

  // Live clock — ticks so the call-window banner + per-order timers update
  // without a manual refresh. Seeds from the server value (no hydration
  // mismatch), then switches to the client clock on mount.
  const [now, setNow] = useState(nowMs);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const autoStartMs = Date.parse(autoStart);
  const ageH = (o: AdminOrder) => (now - new Date(o.created_at).getTime()) / 3_600_000;

  // International "soft decline" waitlist orders never enter the normal queue —
  // they live in the separate "Международни" panel view. One filter here keeps them
  // out of every tab, counter and search at once (same pattern as excluded_from_stock).
  // Romanian orders are also stored with is_international (so no Bulgarian automation touches them) but they DO belong in this list.
  const notLead = (o: AdminOrder) => !o.is_international || isRoOrder(o);
  const inMarket = (o: AdminOrder) => market === "all" || marketOf(o) === market;
  const inSource = (o: AdminOrder) => {
    if (source === "all") return true;
    if (source === "chronobg") return (o.source_site ?? "lorenzo-ricci") === "chronobg";
    return (o.source_site ?? "lorenzo-ricci") !== "chronobg"; // "lr"
  };
  const live = orders.filter((o) => !o.excluded_from_stock && notLead(o) && inMarket(o) && inSource(o));
  const hasChronobg = orders.some((o) => o.source_site === "chronobg");
  // Unpaid card attempts (status pending_payment, or cancelled with payment_status expired/failed) are NOT orders: they stay out of
  // every fulfilment tab, counter and search, and are shown only under the "Чакат плащане" chip.
  const openAttempts = live.filter(isPendingPayment);
  const deadAttempts = live.filter((o) => isUnpaidCardAttempt(o) && !isPendingPayment(o));
  const salesOrders = live.filter((o) => !isUnpaidCardAttempt(o));
  // Repeat orders (lib/duplicate-orders.ts): computed from every loaded order of every market (the market filter only hides cards, it never
  // changes who counts as a repeat). Cancelled, "не е дубликат", fake and unpaid card attempts do not count.
  const dup = buildDuplicateGroups(orders as never, { eligible: (o) => countsForDuplicates(o) && notLead(o as AdminOrder) && !isUnpaidCardAttempt(o as AdminOrder) });
  const dupCount = salesOrders.filter((o) => dup.byId.has(o.id)).length;
  // Same customer, another OPEN order (за обаждане / за изпълнение), at any distance in time (owner 07.12.2026): every role that sees
  // both - Коко / Деивид included - may remove one of them as a duplicate (after "Сигурни ли сте?"). The 72 h strip above is unchanged.
  const openByPhone = new Map<string, AdminOrder[]>();
  for (const o of orders as AdminOrder[]) {
    if ((o.status !== "new" && o.status !== "confirmed") || isPendingPayment(o) || isUnpaidCardAttempt(o) || o.excluded_from_stock) continue;
    const k = normPhone(o.phone);
    if (k) openByPhone.set(k, [...(openByPhone.get(k) ?? []), o]);
  }
  const siblingsOf = (o: AdminOrder): AdminOrder[] => (openByPhone.get(normPhone(o.phone) ?? "") ?? []).filter((x) => x.id !== o.id);
  // The payment filters combine with the tabs, the summary counters and the search.
  const pickedByFilters = (o: AdminOrder) => matchesPayment(o, payMethod, payState) && (!partnerOnly || !!o.partner_mark) && (!dupOnly || dup.byId.has(o.id)) && (!riskOnly || isBad(o)) && (!over24 || ageH(o) > 24);
  const real = salesOrders.filter(pickedByFilters);
  const badCount = salesOrders.filter(isBad).length;
  const markedCount = salesOrders.filter((o) => !!o.partner_mark).length;
  // "Фалшиви": every order marked fake/test, newest mark first (the time comes from order_status_log; without it, the order date).
  const markedAtMs = (o: AdminOrder) => {
    const row = [...(log[o.id] ?? [])].reverse().find(isFakeMarkRow);
    return new Date(row?.changed_at ?? o.created_at).getTime();
  };
  const fake = orders.filter((o) => o.excluded_from_stock && inMarket(o)).sort((a, b) => markedAtMs(b) - markedAtMs(a));
  const fakeRecent = fake.filter((o) => now - markedAtMs(o) <= 14 * 86_400_000).length;
  // Abandoned carts are Bulgarian: the view is not offered under the Romania filter. Коко / Деивид get only HIS carts (the page cut them).
  const cartsAllowed = market !== "ro";
  const shownView: View = view === "carts" && !cartsAllowed ? defaultView : view;
  const cartsOpen = shownView === "carts";
  const showFake = shownView === "fake";
  const showPending = shownView === "pending";
  // "Непотърсени (в офиса)": parcels at the customer's Econt office since day 3+, the longest-waiting first (the page set o.pickups)
  const showPickup = shownView === "pickup";
  // Авто-потвърждение (owner 07.12.2026): the orders waiting for it (soonest first), and the old ones (before the start) still to call
  const showAuto = shownView === "autowait";
  const autoWaiting = salesOrders.filter((o) => isAutoPending(o)).sort((a, b) => Date.parse(a.auto_confirm_at ?? "") - Date.parse(b.auto_confirm_at ?? ""));
  const oldToCall = AUTO_CONFIRM_ON ? salesOrders.filter((o) => inTab(o, "new") && Date.parse(o.created_at) < autoStartMs).length : 0;
  // "Непотърсени" (owner 08.12.2026): one row per waiting PARCEL, СПЕШНИ (day 5+) first (PickupPanel.tsx)
  const pickupRows = pickupRowsOf(salesOrders);
  const pickupUrgent = pickupRows.filter((r) => r.p.info.day >= 5).length;
  const otherView = cartsOpen || showFake || showPending || showPickup || showAuto;
  const tab: Tab | "all" = otherView ? "all" : (shownView as Tab | "all");
  const cartsRecent = carts.filter((c) => cartSection(c.updatedAt, now) === "recent").length;
  const cartsMissed = carts.filter((c) => cartSection(c.updatedAt, now) === "missed").length;

  // Tab counters always show the full number, whatever the filters (owner, 01.12.2026).
  const count = (t: Tab | "all") => salesOrders.filter((o) => inTab(o, t)).length;
  const stuckCount = salesOrders.filter((o) => inTab(o, "new") && ageH(o) > 24).length;


  const tabOrders = real.filter((o) => inTab(o, tab));
  // "За обаждане" (owner 08.12.2026, lib/call-plan.ts): one call a day, 3 in all. FINAL order (owner, for everybody): new (NEWEST on
  // top), 🔴 missed (+ ⚠ 3/3 decide right after), 🟡 call today, ⏳ called today (next one another day). "3+ дни" stay red in place.
  const planOf = (o: AdminOrder) => callPlan(o.call_attempts ?? 0, o.created_at, (o.call_attempt_times ?? []).filter(Boolean), now, o.last_attempt_at);
  const bySchedule = (a: AdminOrder, b: AdminOrder) => compareCalls({ plan: planOf(a), createdMs: Date.parse(a.created_at) }, { plan: planOf(b), createdMs: Date.parse(b.created_at) });
  const callSection = (c: CallColor) => tabOrders.filter((o) => planOf(o).color === c).sort(bySchedule);
  const callRed = callSection("red"), callYellow = callSection("yellow"), callDecide = callSection("decide"), fresh = callSection("new"), callGrey = callSection("grey");

  // Search overrides the tab view — a flat, all-status result list over EVERY loaded order (lib/orders.ts getOrders, up to 1000),
  // never the already-filtered `real`: a search must never be silently narrowed by whatever market / payment / "С отметка от
  // партньора" / "Само повторни" chip happens to still be active from earlier in the session (found 22.11.2026 - a women's
  // jewellery order existed in the DB but was invisible to both name and address search because "partnerOnly" was on).
  // 01.12.2026: the filters DO narrow a search now - never silently: the yellow bar above the list names them and "Покажи всички"
  // clears filters and search together. Market / shop and the Фалшиви / колички views still never narrow a search.
  const searching = query.trim().length > 0;
  const allMatches = searching ? orders.filter((o) => orderMatches(o, query)) : [];
  const matches = allMatches.filter(pickedByFilters);
  const loadedIds = new Set(orders.map((o) => o.id));
  const olderRows = searching && older?.q === query.trim() ? older.rows.filter((o) => !loadedIds.has(o.id) && pickedByFilters(o)) : [];
  const olderPending = searching && !!loadedSince && query.trim().length >= 3 && older?.q !== query.trim();

  const cartsShown = cartsRecent + cartsMissed;
  const shownNow = searching ? matches.length
    : otherView ? (showFake ? fake.length : 0) + (showPending ? openAttempts.length : 0) + (cartsOpen ? cartsShown : 0) + (showPickup ? pickupRows.length : 0) + (showAuto ? autoWaiting.length : 0)
    : tabOrders.length;
  // Y = what the same view holds with no filter: every order (search), the whole tab, or - for the "Още" lists, which the
  // payment / mark filters never narrow - those lists themselves.
  const totalNow = searching ? salesOrders.length : otherView ? shownNow : count(tab);

  // Status bar (owner, 02.12.2026): single-select; counters always show the full number, whatever the filters.
  // With a filter on, the ACTIVE tab shows "12 / 67" (narrowed / full); the other tabs keep the full number.
  const filtering = activeChips(filters).length > 0;
  const narrowed = (k: View) => (filtering && !otherView && k === shownView ? tabOrders.length : undefined);
  const statusItems: StatusItem[] = [
    { key: "all", label: "Всички", count: count("all"), shown: narrowed("all") },
    ...TABS.map((t): StatusItem => ({
      key: t.key, label: t.label, count: count(t.key), shown: narrowed(t.key),
      tone: t.key === "new" ? "warn" : t.key === "complaints" && count(t.key) > 0 ? "alert" : undefined,
    })),
    ...(AUTO_CONFIRM_ON ? [{ key: "autowait" as View, label: "Чакат авто-потвърждение", count: autoWaiting.length }] : []),
    { key: "pickup", label: "Непотърсени", count: pickupCount(pickupRows), tone: pickupUrgent > 0 ? "alert" : pickupRows.length > 0 ? "warn" : undefined },
    // owner, 04.12.2026: abandoned carts are a big tab of their own (were under "Още"), for Коко / Деивид too (only theirs)
    ...(cartsAllowed ? [{ key: "carts" as View, label: "Изоставени колички", count: `${cartsRecent}${cartsMissed > 0 ? ` (+${cartsMissed})` : ""}`, tone: cartsRecent > 0 ? "warn" as const : undefined }] : []),
  ];
  // Коко / Деивид (owner 08.12.2026, "опрости"): in the bar, in this order: За обаждане · За изпълнение · Непотърсени · Изоставени
  // колички · Изпратени · Отказани. Everything else under "Още ▾".
  const STAFF_BAR: View[] = ["new", "confirmed", "pickup", "carts", "shipped", "cancelled"];
  const staffBar = role === "fulfillment";
  const barItems = staffBar ? STAFF_BAR.map((k) => statusItems.find((i) => i.key === k)).filter((i): i is StatusItem => !!i) : statusItems;
  const clearFilters = () => setFilters(NO_FILTERS);
  // 0 orders BECAUSE of the filters (the tab / search has orders without them): its own empty state, never "няма поръчки".
  const tabLabel = shownView === "all" ? "Всички" : TABS.find((t) => t.key === shownView)?.label ?? "";
  const filteredOut = filtering && (searching ? matches.length === 0 && allMatches.length > 0 : !otherView && tabOrders.length === 0);
  const moreItems: StatusItem[] = [
    ...(staffBar ? statusItems.filter((i) => !STAFF_BAR.includes(i.key)) : []),
    { key: "pending", label: "Чакат плащане", count: openAttempts.length },
    { key: "fake", label: "Фалшиви", count: fake.length },
  ];
  // "N дубликата за проверка" (top line of Коко / Деивид): customers with 2+ open orders on this board
  const dupCustomers = [...openByPhone.values()].filter((l) => l.length > 1).length;
  // A summary card = a status (+ "Над 24 ч" for the first one, shown as a chip).
  const openFromCard = (v: View, onlyOld = false) => { setQuery(""); setView(v); if (onlyOld) setFilters((f) => ({ ...f, over24: true })); };

  const card = (o: AdminOrder) => o.light ? (
    <div key={o.id} style={{ border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 12, padding: "14px 18px", color: "rgba(255,255,255,0.55)", fontSize: 13 }}>
      {o.name ?? "—"} · {o.order_ref ?? `#${o.id}`} · {loadingFull ? "зарежда се…" : "не се зареди – обнови страницата"}
    </div>
  ) : (
    <OrderCard key={o.id} order={o} history={o.phone ? histories[o.phone] : undefined} log={log[o.id]} now={now} onNotice={setNotice} stripeKey={stripeKey} dup={dup.byId.get(o.id)} onFocusOrder={setQuery} labelsMode={labelsMode} risk={riskOf(o)} role={role} staffGroup={staffGroup} extConfigured={extConfigured} siblings={siblingsOf(o)} autoStartMs={autoStartMs} />
  );

  // Render a same-customer cluster: single → normal card; 2+ identical address →
  // merged card; 2+ different addresses → auto-split with a note; manually split
  // → separate cards.
  const renderGroup = (g: AdminOrder[]) => {
    if (g.length === 1) return card(g[0]);
    const key = g.map((o) => o.id).sort((a, b) => a - b).join("-");
    const sorted = [...g].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const last = sorted[sorted.length - 1];

    if (!sameAddress(g)) {
      return (
        <div key={key} className="flex flex-col gap-4">
          <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(250,199,117,0.08)", border: "0.5px solid rgba(250,199,117,0.3)", borderRadius: 10, padding: "9px 14px" }}>
            <span style={{ color: "#FAC775", fontSize: 13 }} aria-hidden>⚠</span>
            <span style={{ color: "rgba(255,255,255,0.75)", fontSize: 12 }}>Един телефон, различни адреси — потвърди поотделно</span>
          </div>
          {sorted.map(card)}
        </div>
      );
    }
    if (splitGroups.has(key)) {
      return <div key={key} className="flex flex-col gap-4">{sorted.map(card)}</div>;
    }
    return (
      <GroupedOrderCard
        key={key}
        orders={g}
        history={last.phone ? histories[last.phone] : undefined}
        onNotice={setNotice}
        dup={g.map((o) => dup.byId.get(o.id)).find(Boolean)}
        onFocusOrder={setQuery}
        risk={riskOf(last)}
        role={role}
        extConfigured={extConfigured}
        autoStartMs={autoStartMs}
        onSplit={() => setSplitGroups((s) => { const next = new Set(s); next.add(key); return next; })}
      />
    );
  };

  return (
    <BoardMovesContext.Provider value={onMoved}>
    <>
      {/* Call-window timer — always visible; guidance only, no penalty */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4">
        {role === "fulfillment" && <div style={{ marginBottom: 10 }}><StaffTasks line={{ name: staffGroup === "womens_jewelry" ? "Деивид" : "Коко", dupCount: dupCustomers, pickupUrgent, onOpenTab: (v) => { setQuery(""); setView(v as View); } }} /></div>}
        <CallInstructions open={role !== "fulfillment"} lateCount={salesOrders.filter((o) => inTab(o, "new") && !o.staff_part?.viewOnly && planOf(o).red).length} />
        <div style={{ marginTop: 6, textAlign: "right" }}><LiveRefresh /></div>
      </div>

      {notice && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-3" style={{ position: "sticky", top: 56, zIndex: 20 }}>
          <div role="alert" style={{ display: "flex", alignItems: "flex-start", gap: 10, background: "#3a2a08", border: "0.5px solid rgba(250,199,117,0.6)", borderRadius: 10, padding: "10px 14px" }}>
            <span style={{ color: "#FAC775", fontSize: 13 }} aria-hidden>⚠</span>
            <span style={{ flex: 1, color: "#FAC775", fontSize: 12, lineHeight: 1.5 }}>{notice}</span>
            <button onClick={() => setNotice("")} aria-label="Затвори" style={{ background: "none", border: "none", color: "rgba(250,199,117,0.7)", fontSize: 16, cursor: "pointer", padding: 0, lineHeight: 1 }}>×</button>
          </div>
        </div>
      )}

      {/* Звънни: пратки чакат в Еконт, 3-ти и 5-ти ден (owner 07.12.2026): its own block on top, not inside "За обаждане" */}

      {/* Summary counters (counts only, no money) — hidden while searching; Коко / Деивид see them for HIS orders (the page cut the list) */}
      {!searching && role !== "fulfillment" && (
        <div className="border-b border-white/6">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3.5 flex gap-2.5 items-stretch flex-wrap">
            <Chip onClick={() => openFromCard("new", true)} count={stuckCount}    title="Над 24 часа"   sub="заседнали · обработи спешно" accent="#A32D2D"                  fg="#F09595" bg="rgba(163,45,45,0.16)" strong />
            <Chip onClick={() => openFromCard("new")}       count={count("new")}       title="Непотвърдени"  sub="за обаждане"                accent="rgba(255,255,255,0.12)" fg="#FAC775" />
            <Chip onClick={() => openFromCard("confirmed")} count={count("confirmed")} title="За изпълнение" sub="чакат пакетиране"           accent="rgba(255,255,255,0.12)" fg="#97C459" />
            <span className="ml-auto self-center text-white/25 text-[11px] hidden sm:block">клик = отвори статуса</span>
          </div>
        </div>
      )}

      {/* Row 1: search · Филтри · + Създай поръчка. Row 2: status bar (hidden while searching). Row 3: active filters as chips. */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4">
        <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
          <div style={{ flex: 1, minWidth: 0 }}><SearchBox value={query} onChange={setQuery} count={matches.length + olderRows.length} searching={searching} /></div>
          <FiltersButton value={filters} onChange={setFilters} showSource={hasChronobg}
            counts={{ partner: markedCount, dup: dupCount, risk: badCount }} />
          <button type="button" onClick={() => setShowCreate(true)} aria-label="Създай поръчка" data-testid="create-order"
            style={{ flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 6, background: "#0F6E56", color: "#fff", border: "none", borderRadius: 10, padding: "0 14px", minHeight: 42, fontSize: 13, fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap" }}>
            <span style={{ fontSize: 16, lineHeight: 1 }}>+</span><span className="hidden sm:inline">Създай поръчка</span>
          </button>
        </div>

        {role === "owner" && extConfigured && <div className="mt-2"><NekorektenHealthButton /></div>}

        {!searching && <StatusBar items={barItems} more={moreItems} value={shownView} onChange={setView} />}
        <ActiveChips filters={filters} onChange={setFilters} shown={shownNow} total={totalNow}
        />
      </div>

      {/* Content */}
      <main className="max-w-5xl mx-auto px-6 py-6 flex flex-col gap-4">
        {searching ? (
          <>
            <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12 }}>
              {olderPending && matches.length === 0 ? "Търся" : <>{matches.length + olderRows.length} {matches.length + olderRows.length === 1 ? "резултат" : "резултата"}</>} за „{query.trim()}"
              {" · "}<span style={{ color: "rgba(255,255,255,0.35)" }}>всички статуси</span>
            </div>
            {filteredOut
              ? <FilteredEmpty unfiltered={allMatches.length} where="за това търсене" onClear={clearFilters} />
              : matches.length === 0 && !olderRows.length
              ? <Empty text={olderPending ? "Търся и в по-старите поръчки…" : "Няма поръчки за това търсене. Пробвай друго име, телефон, номер или продукт."} />
              : matches.map(card)}
            {!filteredOut && olderRows.length > 0 && (<>
              <SectionHeader label={`По-стари поръчки · ${olderRows.length}`} color="rgba(255,255,255,0.55)" />
              {olderRows.map(card)}
            </>)}
          </>
        ) : (
          <>
            {filteredOut ? (
              <FilteredEmpty unfiltered={count(tab)} where={`в „${tabLabel}“`} onClear={clearFilters} />
            ) : otherView ? (
              <>
              {cartsOpen && <AbandonedCartsView carts={carts} now={now} onNotice={setNotice} stuck={stuck} staff={role === "fulfillment"} />}
              {showFake && (
              <>
                <SectionHeader label={`Фалшиви · ${fake.length}`} color="#D3D1C7" />
                <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, margin: 0 }}>
                  Маркирани като фалшиви/тестови: скрити са от всички подтабове{role === "fulfillment" ? "" : ", от оборота"} и от наличността (статусът им не е променян).
                  Ако е станало по грешка, натисни „Върни“ - поръчката се връща в същия подтаб, а действието се записва в историята.
                  {fake.length > 0 && <> За последните 14 дни: <span style={{ color: "#fff" }}>{fakeRecent}</span>.</>}
                </p>
                {fake.length === 0
                  ? <Empty text="Няма маркирани като фалшиви." />
                  : fake.map(card)}
              </>)}
              {showAuto && (<>
                <SectionHeader label={`Чакат авто-потвърждение · ${autoWaiting.length}`} color="#97C459" />
                <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, margin: 0 }}>
                  Чисти в Nekorekten.com и по всички условия: потвърждават се сами след изчакването (товарителницата се прави както при „Потвърди“).
                  Не се звънят. „Спри авто“ връща поръчката в „За обаждане“ веднага.
                </p>
                {autoWaiting.length === 0
                  ? <Empty text="Няма поръчки, които чакат авто-потвърждение." />
                  : autoWaiting.map(card)}
              </>)}
              {showPickup && (<>
                <SectionHeader label={`Непотърсени · ${pickupCount(pickupRows)}`} color="#F0997B" />
                <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, margin: 0 }}>
                  Пратката чака клиента в офиса на Еконт. Ден 3: обаждане 1/2. Ден 5: спешно, обаждане 2/2. Ден 7: последен шанс (връща се на другия ден).
                  След всяко обаждане натисни „Звъннах“ и избери какво каза клиентът.
                </p>
                <PickupPanel rows={pickupRows} now={now} onOpen={setQuery} />
              </>)}
              {showPending && (<>
                <SectionHeader label={`Чакат плащане · ${openAttempts.length}`} color="#FAC775" />
                <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, margin: 0 }}>
                  Незавършени плащания с карта. Не са поръчки: не се звъни и не се изпраща. Наличността е резервирана и се връща автоматично, ако клиентът не плати.
                </p>
                {openAttempts.length === 0
                  ? <Empty text="Няма чакащи плащания." />
                  : openAttempts.map(card)}
                {deadAttempts.length > 0 && (
                  <div className="mt-2 pt-3 border-t border-white/6">
                    <button
                      onClick={() => setShowDead((v) => !v)}
                      style={{ background: "none", border: "none", color: "rgba(255,255,255,0.4)", fontSize: 12, cursor: "pointer", padding: 0 }}
                    >
                      {showDead ? "▾" : "▸"} {deadAttempts.length} изтекли / неуспешни плащания (не са поръчки)
                    </button>
                    {showDead && <div className="flex flex-col gap-4 mt-3">{deadAttempts.map(card)}</div>}
                  </div>
                )}
              </>)}
              </>
            ) : tab === "new" ? (
              <>
                {oldToCall > 0 && (
                  <div data-testid="old-to-call" style={{ color: "rgba(255,255,255,0.6)", fontSize: 12.5, background: "rgba(255,255,255,0.04)", border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "7px 12px" }}>
                    Стари за обаждане (преди авто-потвърждението): <b style={{ color: "#fff" }}>{oldToCall}</b>
                  </div>
                )}
                {callGrey.length > 0 && (
                  <button type="button" data-testid="called-today-link" onClick={toCalledToday}
                    style={{ alignSelf: "flex-start", background: "rgba(255,255,255,0.06)", border: "0.5px solid rgba(255,255,255,0.25)", color: "rgba(255,255,255,0.85)", borderRadius: 20, padding: "5px 12px", fontSize: 12.5, cursor: "pointer" }}>
                    ⏳ Звъннато днес · следващо утре: <b style={{ color: "#fff" }}>{callGrey.length}</b> ↓ най-долу
                  </button>
                )}
                <SectionHeader label={`Нови · за първо обаждане (${fresh.length})`} />
                {fresh.length === 0
                  ? <Empty text="Няма нови поръчки за първо обаждане." />
                  : groupByCustomer(fresh, bySchedule).map(renderGroup)}
                {callRed.length > 0 && (
                  <>
                    <SectionHeader label={`🔴 Пропуснати обаждания (${callRed.length})`} color="#F09595" />
                    {groupByCustomer(callRed, bySchedule).map(renderGroup)}
                  </>
                )}
                {callDecide.length > 0 && (
                  <>
                    <SectionHeader label={`⚠ 3/3 опита · реши: Отказва или звънни пак (${callDecide.length})`} color="#F5C27A" />
                    {groupByCustomer(callDecide, bySchedule).map(renderGroup)}
                  </>
                )}
                {callYellow.length > 0 && (
                  <>
                    <SectionHeader label={`🟡 Звънни днес (${callYellow.length})`} color="#FAC775" />
                    {groupByCustomer(callYellow, bySchedule).map(renderGroup)}
                  </>
                )}
                {callGrey.length > 0 && (
                  <>
                    {/* a clear title (owner 09.12.2026): the cards land here after „Не вдига“; open, never folded */}
                    <div id="called-today" data-testid="called-today" style={{ scrollMarginTop: 80, marginTop: 10, padding: "9px 14px", borderRadius: 10, background: "rgba(255,255,255,0.06)", border: "0.5px solid rgba(255,255,255,0.22)", color: "#fff", fontSize: 14, fontWeight: 600 }}>
                      ⏳ Звъннато днес · следващо обаждане утре <span style={{ marginLeft: 6, background: "rgba(255,255,255,0.14)", borderRadius: 20, padding: "1px 9px", fontSize: 12.5 }}>{callGrey.length}</span>
                      <span style={{ display: "block", fontWeight: 400, fontSize: 12, color: "rgba(255,255,255,0.55)", marginTop: 2 }}>Тук отиват поръчките след „Не вдига“. Утре се връщат горе в „Звънни днес“.</span>
                    </div>
                    {groupByCustomer(callGrey, bySchedule).map(renderGroup)}
                  </>
                )}
                {/* abandoned carts to call, at the very bottom (owner 02.12.2026; also under "Още ▾ → Изоставени колички") */}
                {market !== "ro" && ship.length > 0 && role !== "fulfillment" && <CartsBlock blocks={ship} />}
              </>
            ) : tab === "confirmed" ? (
              <>
                {/* the packing view (was "За пращане днес"): create labels / print / handed over + the parcels of the day */}
                {market !== "ro" && ship.length > 0 && <ShipBlock blocks={ship} owner={role === "owner"} />}
                {market !== "ro" && role === "owner" && <SendersPanel />}
                {market !== "ro" && labelsMode !== "off" && role !== "fulfillment" && <LabelToolbar mode={labelsMode} />}
                {/* "Намери ръчно направени товарителници в Еконт" sits under the steps 1-2-3 (ShipBlock); here only when there is no packing view */}
                {market !== "ro" && ship.length === 0 && <MatchPanel />}
                {/* the full order cards (cancel, history ...): the owner only. Коко / Деивид get what they need (phone, notes) on the parcel
                    itself, and still reach a full card through the search (owner, 02.12.2026). */}
                {role !== "fulfillment" && (
                <details data-testid="fulfil-cards" style={{ marginTop: 4 }}>
                  <summary style={{ cursor: "pointer", color: "rgba(255,255,255,0.6)", fontSize: 13, padding: "6px 0" }}>Карти на поръчките за изпълнение ({tabOrders.length})</summary>
                  <div className="flex flex-col gap-4" style={{ marginTop: 10 }}>
                    {tabOrders.length === 0 ? <Empty text="Няма поръчки за изпълнение." /> : tabOrders.map(card)}
                  </div>
                </details>
                )}
              </>
            ) : tab === "shipped" ? (
              <>
                {market !== "ro" && role !== "fulfillment" && <EcontCheck />}
                {tabOrders.length === 0
                  ? <Empty text="Няма изпратени пратки." />
                  : tabOrders.map(card)}
              </>
            ) : tab === "returned" ? (
              <>
                <ReturnsSummary orders={tabOrders} dispatched={count("shipped") + count("completed") + tabOrders.length} />
                {tabOrders.length === 0
                  ? <Empty text="Няма върнати пратки." />
                  : tabOrders.map(card)}
              </>
            ) : tab === "complaints" ? (
              <>
                <ComplaintsSummary orders={tabOrders} delivered={count("completed")} money={role !== "fulfillment"} />
                {tabOrders.length === 0
                  ? <Empty text="Няма рекламации. Завеждат се от бутона „⚠ Рекламация“ върху завършена поръчка." />
                  : tabOrders.map(card)}
              </>
            ) : (
              <>
                {tabOrders.length === 0
                  ? <Empty text="Няма поръчки в този подтаб." />
                  : tabOrders.map(card)}
              </>
            )}
          </>
        )}
      </main>

      {movedRefs && (() => {
        const inGrey = callGrey.filter((o) => movedRefs.includes(String(o.order_ref ?? o.id))).length;
        const n = callGrey.length + Math.max(0, movedRefs.length - inGrey);   // the page refresh may not have moved it yet
        return (
          <div role="status" data-testid="noanswer-toast" style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: 22, zIndex: 60, display: "flex", alignItems: "center", gap: 12, background: "#1d2440", border: "1px solid rgba(255,255,255,0.3)", color: "#fff", borderRadius: 999, padding: "10px 16px", fontSize: 14, boxShadow: "0 10px 30px rgba(0,0,0,0.5)", maxWidth: "calc(100vw - 24px)" }}>
            <span>✓ {movedRefs.length === 1 ? movedRefs[0] : `${movedRefs.length} поръчки`}: преместена в „Звъннато днес · утре“ ({n})</span>
            <button type="button" onClick={() => { toCalledToday(); setMovedRefs(null); }} style={{ background: "#fff", color: "#0a0e1f", border: "none", borderRadius: 999, padding: "4px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>Виж ↓</button>
          </div>
        );
      })()}
      {showCreate && <CreateOrderForm onClose={() => setShowCreate(false)} onlyNewCollection={staffGroup === "womens_jewelry"} staff={role === "fulfillment"} />}
    </>
    </BoardMovesContext.Provider>
  );
}

function SearchBox({
  value, onChange, count, searching,
}: {
  value: string; onChange: (v: string) => void; count: number; searching: boolean;
}) {
  return (
    <div
      style={{
        display: "flex", alignItems: "center", gap: 8,
        background: "rgba(255,255,255,0.05)",
        border: `0.5px solid ${searching ? "rgba(133,183,235,0.4)" : "rgba(255,255,255,0.15)"}`,
        borderRadius: 10, padding: "9px 14px",
      }}
    >
      <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 16, lineHeight: 1 }} aria-hidden>⌕</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Търси по име, телефон, имейл, номер или продукт…"
        aria-label="Търси в поръчките"
        style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: "#fff", fontSize: 14 }}
      />
      {searching && (
        <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 12, whiteSpace: "nowrap" }}>{count}</span>
      )}
      {value && (
        <button
          onClick={() => onChange("")}
          aria-label="Изчисти търсенето"
          style={{ background: "none", border: "none", color: "rgba(255,255,255,0.45)", fontSize: 18, cursor: "pointer", padding: 0, lineHeight: 1 }}
        >
          ×
        </button>
      )}
    </div>
  );
}

// The instruction for Коко / Деивид (owner 07.12.2026): always on top of the orders page, open by default, can be folded.
function CallInstructions({ lateCount, open = true }: { lateCount: number; open?: boolean }) {
  const step = { margin: "2px 0", color: "rgba(255,255,255,0.85)" } as const;
  return (
    <details open={open} data-testid="call-instructions" style={{ background: "rgba(250,199,117,0.07)", border: "1px solid rgba(250,199,117,0.45)", borderRadius: 12, padding: "10px 16px" }}>
      <summary style={{ cursor: "pointer", color: "#FAC775", fontSize: 13, fontWeight: 700, letterSpacing: "0.06em" }}>
        КАК ПОТВЪРЖДАВАМЕ ПОРЪЧКИ
        {lateCount > 0 && <span style={{ marginLeft: 10, background: "#A32D2D", color: "#fff", borderRadius: 20, padding: "2px 9px", fontSize: 11.5, letterSpacing: 0 }}>🔴 {lateCount} {lateCount === 1 ? "закъсняла" : "закъснели"}</span>}
      </summary>
      <ol style={{ margin: "8px 0 2px", paddingLeft: 20, fontSize: 13, lineHeight: 1.5 }}>
        <li style={step}>Звъниш още в деня, в който е дошла поръчката (09:00–19:00; поръчка след 19:00 или в неделя → на следващия работен ден).</li>
        <li style={step}>Не вдига → ЗАДЪЛЖИТЕЛНО натискаш „Не вдига“. Това е опит 1/3.</li>
        <li style={step}>На следващия ден звъниш пак (опит 2/3), на по-следващия — последен опит (3/3). По един опит на ден; в неделя не се звъни.</li>
        <li style={step}>След 3/3: решаваш — „Отказана“ (само на ръка) или звъниш пак.</li>
      </ol>
      <div style={{ fontSize: 13, color: "#C0DD97", margin: "4px 0 2px" }}>Вдигне и потвърди → натискаш „Потвърди“.</div>
      <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.45)", marginTop: 6 }}>
        🔴 червено = пропуснато обаждане · 🟡 жълто = звънни днес · ⏳ сиво = звъннато днес, следващото е утре. „Не вдига“ се брои само веднъж на ден.
      </div>
    </details>
  );
}

function SectionHeader({ label, color }: { label: string; color?: string }) {
  return (
    <div style={{ color: color ?? "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase", marginTop: 2 }}>
      {label}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-white/40 text-sm text-center py-12">{text}</p>;
}

function EcontCheck() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const run = () => start(async () => {
    setMsg("");
    const r = await checkEcontStatuses();
    setMsg(r.message);
  });
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", background: "rgba(93,202,165,0.08)", border: "0.5px solid rgba(93,202,165,0.3)", borderRadius: 10, padding: "12px 16px" }}>
      <button
        disabled={pending}
        onClick={run}
        style={{ display: "inline-flex", alignItems: "center", gap: 7, background: "#0F6E56", color: "#fff", border: "none", fontSize: 12, padding: "8px 16px", borderRadius: 8, fontWeight: 500, cursor: "pointer", opacity: pending ? 0.6 : 1 }}
      >
        {pending ? "Проверявам…" : "↻ Провери статуса от Еконт сега"}
      </button>
      <span style={{ color: "rgba(255,255,255,0.55)", fontSize: 12 }}>
        {msg || "Доставените от Еконт автоматично стават завършени."}
      </span>
    </div>
  );
}

function ReturnsSummary({ orders, dispatched }: { orders: AdminOrder[]; dispatched: number }) {
  const total = orders.length;
  const uncollected  = orders.filter((o) => o.return_kind === "uncollected").length;
  const refused      = orders.filter((o) => o.return_kind === "refused").length;
  const unclassified = total - uncollected - refused;
  // returning (or the legacy value) = not yet physically in hand · restocked = received, stock +1.
  const awaiting  = orders.filter((o) => o.status === "returning" || o.status === "returned").length;
  const restocked = orders.filter((o) => o.status === "restocked").length;
  const rate            = dispatched > 0 ? Math.round((total / dispatched) * 100) : 0;
  const uncollectedRate = dispatched > 0 ? Math.round((uncollected / dispatched) * 100) : 0;
  return (
    <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center", background: "rgba(240,153,123,0.08)", border: "0.5px solid rgba(240,153,123,0.3)", borderRadius: 10, padding: "12px 16px", fontSize: 13 }}>
      <span style={{ color: "rgba(255,255,255,0.75)" }}>Върнати: <b style={{ color: "#F0997B" }}>{total}</b></span>
      <span style={{ color: "#F0997B" }}>↩ Непотърсени: <b>{uncollected}</b>{dispatched > 0 && <span style={{ color: "rgba(255,255,255,0.4)" }}> (~{uncollectedRate}% · твоя загуба)</span>}</span>
      <span style={{ color: "rgba(255,255,255,0.7)" }}>Върнати след преглед: <b>{refused}</b></span>
      {unclassified > 0 && <span style={{ color: "rgba(255,255,255,0.4)" }}>некласифицирани: {unclassified}</span>}
      {awaiting > 0 && <span style={{ color: "#FAC775" }}>⏳ чакат взимане: <b>{awaiting}</b></span>}
      {restocked > 0 && <span style={{ color: "#97C459" }}>✓ в наличност: <b>{restocked}</b></span>}
      <span style={{ color: "rgba(255,255,255,0.5)" }}>общо връщания ~{rate}% <span style={{ color: "rgba(255,255,255,0.3)" }}>от изпратените</span></span>
    </div>
  );
}

// Рекламации (supabase/orders_complaints.sql): how many delivered parcels came
// back and how much money left the turnover with them. Bulgarian orders are in
// euro and Romanian ones in lei, so the sums are kept apart — never added up.
// money: false for Коко / Деивид (no turnover figures for them, owner 02.12.2026)
function ComplaintsSummary({ orders, delivered, money = true }: { orders: AdminOrder[]; delivered: number; money?: boolean }) {
  const total = orders.length;
  const open = orders.filter(isOpenComplaint).length;
  const rejected = orders.filter((o) => o.complaint_state === "rejected").length;
  const awaitingGoods = orders.filter((o) => !o.complaint_restocked_at && o.complaint_state !== "rejected").length;
  const bgMoney = orders.filter((o) => !isRoOrder(o)).reduce((s, o) => s + complaintAmountOf(o), 0);
  const roMoney = orders.filter((o) => isRoOrder(o)).reduce((s, o) => s + complaintAmountOf(o), 0);
  const rate = delivered > 0 ? Math.round((total / delivered) * 1000) / 10 : 0;
  return (
    <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center", background: "rgba(201,167,245,0.08)", border: "0.5px solid rgba(201,167,245,0.3)", borderRadius: 10, padding: "12px 16px", fontSize: 13 }}>
      <span style={{ color: "rgba(255,255,255,0.75)" }}>Рекламации: <b style={{ color: "#C9A7F5" }}>{total}</b></span>
      {open > 0 && <span style={{ color: "#FAC775" }}>⏳ отворени: <b>{open}</b></span>}
      {awaitingGoods > 0 && <span style={{ color: "rgba(255,255,255,0.6)" }}>чакат стоката: <b>{awaitingGoods}</b></span>}
      {rejected > 0 && <span style={{ color: "rgba(255,255,255,0.45)" }}>неприети: <b>{rejected}</b></span>}
      {money && bgMoney > 0 && <span style={{ color: "#C9A7F5" }}>извадени от оборота: <b>€{bgMoney.toFixed(2)}</b></span>}
      {money && roMoney > 0 && <span style={{ color: "#C9A7F5" }}>🇷🇴 <b>{Math.round(roMoney).toLocaleString("ro-RO")} lei</b></span>}
      {delivered > 0 && <span style={{ color: "rgba(255,255,255,0.5)" }}>~{rate}% <span style={{ color: "rgba(255,255,255,0.3)" }}>от доставените</span></span>}
    </div>
  );
}

function Chip({
  count, title, sub, accent, fg, bg, strong, onClick,
}: {
  count: number; title: string; sub: string; accent: string; fg: string; bg?: string; strong?: boolean; onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "flex", alignItems: "center", gap: 11,
        background: bg ?? "rgba(255,255,255,0.03)",
        border: `0.5px solid ${accent}`,
        borderRadius: 10, padding: "10px 16px", cursor: "pointer",
      }}
    >
      <span style={{ fontFamily: "monospace", fontSize: 22, fontWeight: 500, color: count > 0 ? fg : "rgba(255,255,255,0.3)", lineHeight: 1 }}>{count}</span>
      <span style={{ textAlign: "left", lineHeight: 1.2 }}>
        <span style={{ display: "block", color: strong ? fg : "rgba(255,255,255,0.75)", fontSize: 11, fontWeight: strong ? 500 : 400, textTransform: "uppercase", letterSpacing: "0.08em" }}>{title}</span>
        <span style={{ display: "block", color: "rgba(255,255,255,0.35)", fontSize: 10 }}>{sub}</span>
      </span>
    </button>
  );
}
