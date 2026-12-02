/**
 * Standards-compliant Web Push implementation for Deno / Supabase Edge Runtime.
 * Implements RFC 8292 (VAPID ES256 JWT) and RFC 8291 / RFC 8188 (aes128gcm)
 * using native Web Crypto API and fetch().
 */

export interface PushSubscriptionRecord {
  id?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export interface PushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  requireInteraction?: boolean;
  timestamp?: number;
  data?: {
    url?: string;
    taskId?: number | string | null;
    notificationId?: string | null;
    type?: string | null;
  };
}

export interface PushSendResult {
  ok: boolean;
  status: number;
  shouldRemoveSubscription: boolean;
  retryable: boolean;
  error?: string;
}

const textEncoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

async function hmacSha256(
  keyBytes: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return new Uint8Array(sig);
}

async function hkdfExtractAndExpand(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number
): Promise<Uint8Array<ArrayBuffer>> {
  const prk = await hmacSha256(salt, ikm);
  const t1 = await hmacSha256(prk, concatBytes(info, new Uint8Array([0x01])));
  return new Uint8Array(t1.slice(0, length));
}

export async function createVapidJwt(
  audience: string,
  vapid: VapidConfig,
  ttlSeconds = 12 * 3600
): Promise<string> {
  const pubBytes = base64UrlDecode(vapid.publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error("Invalid VAPID public key format (expected 65-byte uncompressed P-256 key)");
  }

  const privBytes = base64UrlDecode(vapid.privateKey);
  if (privBytes.length !== 32) {
    throw new Error("Invalid VAPID private key format (expected 32-byte P-256 scalar)");
  }

  const header = { typ: "JWT", alg: "ES256" };
  const exp = Math.floor(Date.now() / 1000) + Math.min(Math.max(ttlSeconds, 60), 24 * 3600);
  const payload = {
    aud: audience,
    exp,
    sub: vapid.subject
  };

  const signingInput =
    base64UrlEncode(textEncoder.encode(JSON.stringify(header))) +
    "." +
    base64UrlEncode(textEncoder.encode(JSON.stringify(payload)));

  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: base64UrlEncode(pubBytes.slice(1, 33)),
    y: base64UrlEncode(pubBytes.slice(33, 65)),
    d: base64UrlEncode(privBytes),
    ext: true
  };

  const signingKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    textEncoder.encode(signingInput)
  );

  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function encryptWebPushPayload(
  payloadText: string,
  p256dhBase64Url: string,
  authBase64Url: string
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = base64UrlDecode(p256dhBase64Url);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Invalid subscription p256dh key");
  }

  const authSecret = base64UrlDecode(authBase64Url);
  if (authSecret.length !== 16) {
    throw new Error("Invalid subscription auth secret");
  }

  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  const asKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );

  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaKey },
      asKeyPair.privateKey,
      256
    )
  );

  // RFC 8291 section 3.3: Derive IKM from auth_secret and shared ECDH secret
  const webPushInfo = concatBytes(
    textEncoder.encode("WebPush: info\x00"),
    uaPublic,
    asPublic
  );
  const ikm = await hkdfExtractAndExpand(authSecret, ecdhSecret, webPushInfo, 32);

  // RFC 8188: Derive CEK (16 bytes) and Nonce (12 bytes) using random 16-byte salt
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const cek = await hkdfExtractAndExpand(
    salt,
    ikm,
    textEncoder.encode("Content-Encoding: aes128gcm\x00"),
    16
  );
  const nonce = await hkdfExtractAndExpand(
    salt,
    ikm,
    textEncoder.encode("Content-Encoding: nonce\x00"),
    12
  );

  // Single final record delimiter 0x02 (RFC 8188 section 2)
  const plaintext = concatBytes(textEncoder.encode(payloadText), new Uint8Array([0x02]));

  const aesKey = await crypto.subtle.importKey(
    "raw",
    cek,
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      aesKey,
      plaintext
    )
  );

  // Header: salt (16) || rs (4, uint32 BE) || idlen (1 = 65) || asPublic (65)
  const recordSize = 4096;
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, recordSize, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);

  return concatBytes(header, ciphertext);
}

export async function sendWebPush(
  subscription: PushSubscriptionRecord,
  payload: PushPayload,
  vapid: VapidConfig,
  ttlSeconds = 86400
): Promise<PushSendResult> {
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(subscription.endpoint);
  } catch {
    return {
      ok: false,
      status: 400,
      shouldRemoveSubscription: true,
      retryable: false,
      error: "Invalid push endpoint URL"
    };
  }

  if (endpointUrl.protocol !== "https:") {
    return {
      ok: false,
      status: 400,
      shouldRemoveSubscription: true,
      retryable: false,
      error: "Push endpoint must use HTTPS"
    };
  }

  try {
    const jwt = await createVapidJwt(endpointUrl.origin, vapid);
    const bodyBytes = await encryptWebPushPayload(
      JSON.stringify(payload),
      subscription.p256dh,
      subscription.auth
    );

    const response = await fetch(endpointUrl.toString(), {
      method: "POST",
      headers: {
        "Authorization": `vapid t=${jwt}, k=${vapid.publicKey}`,
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        "TTL": String(ttlSeconds),
        "Urgency": "high"
      },
      body: bodyBytes
    });

    if (response.ok) {
      return {
        ok: true,
        status: response.status,
        shouldRemoveSubscription: false,
        retryable: false
      };
    }

    const responseText = await response.text().catch(() => "");
    // 404 Not Found / 410 Gone => subscription is expired or unsubscribed
    if (response.status === 404 || response.status === 410) {
      return {
        ok: false,
        status: response.status,
        shouldRemoveSubscription: true,
        retryable: false,
        error: `Subscription expired or invalid (${response.status})`
      };
    }

    // 429 Too Many Requests / 5xx => transient push service error, retry later
    const retryable = response.status === 429 || response.status >= 500;
    return {
      ok: false,
      status: response.status,
      shouldRemoveSubscription: false,
      retryable,
      error: `Push service HTTP ${response.status}: ${responseText.slice(0, 200)}`
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      shouldRemoveSubscription: false,
      retryable: true,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
