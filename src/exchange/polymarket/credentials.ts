// Polymarket US API keys come only from the environment: POLYMARKET_KEY_ID and
// POLYMARKET_SECRET_KEY (replaces edart-api's KALSHI_API_KEY_ID and
// KALSHI_PRIVATE_KEY). Never log, print or pass them anywhere else.

export type Credentials = { keyId: string; secretKey: string };

export function credentialsFromEnv(env: NodeJS.ProcessEnv = process.env): Credentials | null {
  const keyId = env["POLYMARKET_KEY_ID"]?.trim();
  const secretKey = env["POLYMARKET_SECRET_KEY"]?.trim();
  return keyId && secretKey ? { keyId, secretKey } : null;
}
