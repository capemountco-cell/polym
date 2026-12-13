// Ported unchanged from edart-api. A read-only viewer token for a future status
// feed: a reader may use the full app token (POLYM_APP_TOKEN) or a view-only one
// (POLYM_VIEW_TOKEN). Never accept the view-only token anywhere that places,
// cancels or changes anything.

/** Constant-time string compare; false for an empty token. */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++)
    diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

/** Whether `token` may read: the full app token, or the viewer token (32+ characters, so a short or unset one never matches). */
export function canView(
  token: string,
  env: { appToken?: string | undefined; viewToken?: string | undefined },
): boolean {
  if (env.appToken && safeEqual(token, env.appToken)) return true;
  if (env.viewToken && env.viewToken.length >= 32 && safeEqual(token, env.viewToken)) return true;
  return false;
}
