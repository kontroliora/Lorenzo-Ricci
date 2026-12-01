// "За пращане днес" is now the "За изпълнение" status of Поръчки (owner, 02.12.2026): the separate page is gone. Old links (e-mails,
// bookmarks) land there. The server actions next to this file (./actions.ts) stay: the board uses them, scoped by the session.
import { redirect } from "next/navigation";

export default function ShipTodayMoved() {
  redirect("/lr-panel-v8m3q/orders?status=to_fulfil");
}
