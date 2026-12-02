#!/usr/bin/env node
/**
 * Generates a fresh P-256 VAPID keypair (base64url encoded) using Node's built-in crypto.
 * Usage: node scripts/generate-vapid-keys.mjs
 */
import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pubJwk = publicKey.export({ format: 'jwk' });
const privJwk = privateKey.export({ format: 'jwk' });

function b64uToBuf(str) {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

function bufToB64u(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const x = b64uToBuf(pubJwk.x);
const y = b64uToBuf(pubJwk.y);
const d = b64uToBuf(privJwk.d);

const uncompressedPub = Buffer.concat([Buffer.from([0x04]), x, y]);

console.log('VAPID_PUBLIC_KEY=' + bufToB64u(uncompressedPub));
console.log('VAPID_PRIVATE_KEY=' + bufToB64u(d));
