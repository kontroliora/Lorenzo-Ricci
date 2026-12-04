import { NextResponse } from "next/server";
import { BUILD_ID } from "@/lib/build-version";

export const dynamic = "force-dynamic";

// Which build answers this request (public, nothing secret). The panel asks it every 60 s (components/admin/VersionWatch.tsx) and
// every label creation asks it server-side (lib/latest-build.ts).
export function GET() {
  return NextResponse.json({ build: BUILD_ID, node: process.version }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
