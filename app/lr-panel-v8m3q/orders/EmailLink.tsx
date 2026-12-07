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

/** Free text that may hold an e-mail (an address field, a note): the "@" in its own element, so Cloudflare's scanner never sees an
 *  address in one text run and leaves the HTML alone (same HTML on the server and in the browser = no hydration error). */
export function NoObf({ text }: { text: string }) {
  if (!text.includes("@")) return <>{text}</>;
  const parts = text.split("@");
  return <>{parts.map((p, i) => (i === 0 ? p : <span key={i}><span>@</span>{p}</span>))}</>;
}
