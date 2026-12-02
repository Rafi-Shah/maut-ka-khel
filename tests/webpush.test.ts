import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidJwt,
  encryptWebPushPayload
} from "../supabase/functions/_shared/webpush.ts";

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error("Assertion failed: " + msg);
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, len: number): Promise<Uint8Array<ArrayBuffer>> {
  const prk = await hmacSha256(salt, ikm);
  const t1 = await hmacSha256(prk, concatBytes(info, new Uint8Array([0x01])));
  return new Uint8Array(t1.slice(0, len));
}

Deno.test("VAPID JWT signs and verifies with P-256 public key", async () => {
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const jwkPriv = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));

  const vapidPublicKey = base64UrlEncode(rawPub);
  const vapidPrivateKey = jwkPriv.d!;

  const jwt = await createVapidJwt("https://fcm.googleapis.com", {
    subject: "mailto:test@example.com",
    publicKey: vapidPublicKey,
    privateKey: vapidPrivateKey
  });

  const parts = jwt.split(".");
  assert(parts.length === 3, "JWT must have 3 segments");

  const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
  assert(header.alg === "ES256" && header.typ === "JWT", "Header mismatch");
  assert(payload.aud === "https://fcm.googleapis.com", "Audience mismatch");
  assert(payload.sub === "mailto:test@example.com", "Subject mismatch");

  const verifyKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwkPriv.x, y: jwkPriv.y, ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    verifyKey,
    base64UrlDecode(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  assert(valid, "JWT ES256 signature failed verification");
});

Deno.test("RFC 8291 aes128gcm payload encrypts and decrypts cleanly", async () => {
  const uaKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", uaKp.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));

  const original = JSON.stringify({
    title: "Daily Routine Reminder",
    body: "Your assignment deadline is in 1 hour!",
    data: { url: "/?task=42", taskId: 42 }
  });

  const encrypted = await encryptWebPushPayload(
    original,
    base64UrlEncode(uaPublic),
    base64UrlEncode(authSecret)
  );

  // Parse aes128gcm header
  const salt = encrypted.slice(0, 16);
  const rs = new DataView(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength).getUint32(16, false);
  const idlen = encrypted[20];
  assert(rs === 4096, "Record size mismatch");
  assert(idlen === 65, "Key ID length mismatch");
  const asPublic = encrypted.slice(21, 21 + idlen);
  const ciphertext = encrypted.slice(21 + idlen);

  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaKp.privateKey, 256)
  );

  const enc = new TextEncoder();
  const info = concatBytes(enc.encode("WebPush: info\x00"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\x00"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\x00"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["decrypt"]);
  const decryptedPadded = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aesKey, ciphertext)
  );

  assert(decryptedPadded[decryptedPadded.length - 1] === 0x02, "Expected 0x02 record delimiter");
  const decrypted = new TextDecoder().decode(decryptedPadded.slice(0, -1));
  assert(decrypted === original, "Decrypted payload does not match original");
});
