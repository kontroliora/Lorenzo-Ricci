import { partnerOrLogin } from "../session";
import { PartnerHeader } from "../PartnerHeader";
import { PartnerOrders } from "../PartnerOrders";

export const dynamic = "force-dynamic";

// The partner's full order list with his marks (Обадено / Потвърдено / ...). Was /partner until 01.12.2026; /partner is now
// "За пращане днес". Links from e-mails and the bell (/partner?order=LR-...) are sent here.
export default async function PartnerOrdersPage() {
  await partnerOrLogin();
  return (<><PartnerHeader active="orders" /><PartnerOrders /></>);
}
