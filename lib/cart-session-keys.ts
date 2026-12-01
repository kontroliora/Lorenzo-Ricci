// sessionStorage keys of the saved cart id (cart_sessions.session_id), one per site so a Bulgarian cart id is never written as a
// Romanian cart in the same tab. The restore pages (/vazstanovi, /ro/restabilire) put the ORIGINAL id back under these keys.
export const BG_CART_SESSION_KEY = "lr_cart_session";
export const RO_CART_SESSION_KEY = "lr_ro_cart_session";
