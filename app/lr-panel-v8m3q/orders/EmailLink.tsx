"use client";
// A customer's e-mail on a panel card, written only in the browser (07.12.2026). Cloudflare's "Email Obfuscation" rewrites every
// e-mail address in the server HTML into "[email protected]" + a /cdn-cgi/ link; React then finds different text than it rendered
// and throws hydration error #418 in the console. Rendered after mount, the address never appears in the server HTML.
import { useEffect, useState, type CSSProperties } from "react";

export function EmailLink({ email, style }: { email: string; style?: CSSProperties }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <a href={ready ? `mailto:${email}` : undefined} style={style}>
      ✉ {ready ? email : "…"}
    </a>
  );
}
