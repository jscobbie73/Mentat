import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_KEYS_URL = "https://appleid.apple.com/auth/keys";

export interface AppleClaims {
  sub: string;
  email: string;
}

type AppleKey = JsonWebKey & { kid: string };
type KeyLoader = () => Promise<AppleKey[]>;

async function fetchAppleKeys(): Promise<AppleKey[]> {
  const res = await fetch(APPLE_KEYS_URL);
  if (!res.ok) {
    throw new Error(`Apple key request failed: ${res.status}`);
  }
  const body = (await res.json()) as { keys: AppleKey[] };
  return body.keys;
}

function decodePart(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(part, "base64url").toString("utf8"),
    );
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Check an Apple identity token's signature, issuer, audience and expiry.
 * Returns the claims we use, or null when the token can't be trusted.
 * Throws only when Apple's public keys can't be fetched.
 */
export async function verifyAppleToken(
  token: string,
  clientId: string,
  loadKeys: KeyLoader = fetchAppleKeys,
): Promise<AppleClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [rawHeader, rawPayload, rawSignature] = parts;

  const header = decodePart(rawHeader);
  const claims = decodePart(rawPayload);
  if (!header || !claims || header.alg !== "RS256") return null;

  const key = (await loadKeys()).find((k) => k.kid === header.kid);
  if (!key) return null;

  const signed = verify(
    "RSA-SHA256",
    Buffer.from(`${rawHeader}.${rawPayload}`),
    createPublicKey({ key, format: "jwk" }),
    Buffer.from(rawSignature, "base64url"),
  );
  if (!signed) return null;

  const { iss, aud, exp, sub, email, email_verified: emailVerified } = claims;
  if (iss !== APPLE_ISSUER || aud !== clientId) return null;
  if (typeof exp !== "number" || exp * 1000 <= Date.now()) return null;
  if (typeof sub !== "string" || typeof email !== "string") return null;
  // Apple sends this as a boolean or a string
  if (emailVerified !== true && emailVerified !== "true") return null;

  return { sub, email };
}
